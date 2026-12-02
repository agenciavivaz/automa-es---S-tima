# Agente de IA do board — Datacrazy ⇄ Odoo (plano de construção)

Agente de WhatsApp cujo "cliente" é o **board da Sétima** (não o lead). Ele recebe
eventos do CRM Datacrazy, manda notificações e relatórios para contatos
selecionados e responde perguntas lendo o Datacrazy **e o Odoo**.

Status: plano validado contra a plataforma em 02/12/2026. Nada foi criado no
Datacrazy ainda (automações nascem desativadas quando criadas).

---

## 1. O achado que define a arquitetura

**Não é preciso middleware.** O Odoo 19 desta conta expõe o endpoint **JSON-2**,
que autentica só com header — sem login/sessão:

```
POST https://grupo-setima.odoo.com/json/2/<modelo>/<metodo>
Authorization: Bearer <ODOO_API_KEY>
X-Odoo-Database: grupo-setima
Content-Type: application/json
```

O bloco **Requisição HTTP (JSON)** das automações do Datacrazy manda método,
headers, body e query — logo, ele chama o Odoo **direto**. Testado nesta sessão:
`crm.team/search_read`, `crm.lead/search_count` e `crm.lead/read_group`
responderam 200 com os números reais (ver §5).

Consequência: sem servidor novo, sem Vercel, sem n8n no meio. O que seria o
middleware passa a ser o próprio bloco JavaScript da automação — que tem
`fetch()`, então ele mesmo chama o Odoo e monta o texto, sem nem precisar do
bloco HTTP.

> **Ressalva honesta sobre o que dá para automatizar daqui.** O bloco JavaScript
> existe no painel, mas **não é exposto por este MCP**: `flow_block_details`
> não o reconhece. Logo, eu crio por aqui gatilho, condição, requisição HTTP e
> mensagem, mas **não** o bloco de código. Por isso o código do bloco está
> pronto e testado no repositório (§8) para você colar uma vez no editor. Foi
> essa limitação, e não o Odoo, que definiu onde a formatação mora.

### Peças confirmadas no motor de automações

| Peça | Nome do bloco | Para que serve aqui |
|---|---|---|
| Gatilho agendado | `cron-job-trigger` | relatório diário/semanal |
| Gatilhos de evento | `business-won-trigger`, `business-entered-trigger`, `lead-created-trigger`, `lead-tag-added-trigger` | notificação na hora |
| Gatilho webhook | `json-http-request-trigger` | o Odoo (ou o GitHub Actions) empurra evento para o Datacrazy |
| HTTP de saída | `json-http-request-api` | ler o Odoo (method/headers/body/query, retry) |
| Código | bloco `javascript` | montar o texto em pt-BR; tem `fetch()`, `async/await`, `session.datasources[...]`, `session.getValue/setValue` |
| Ferramenta do agente | `mcp-server-tool-trigger` + `set-tool-result-action` | expor a automação como **ferramenta** com parâmetros nomeados |
| Mensagem | `whatsapp-send-template-message` / `send-text-message` | fora e dentro da janela de 24h |
| Janela | `conversation-window-is-open-condition` | decidir entre template e texto livre |

Conexão de WhatsApp já ativa: **Setima Inbound**, WhatsApp Cloud API,
`+55 11 93622-9128` (instância `6a314e30257789ba876415af`).

---

## 2. A restrição que mais muda o desenho: janela de 24h

WhatsApp Cloud API só permite texto livre dentro de **24h** desde a última
mensagem do contato. Fora disso, só **template aprovado** — e parâmetro de
template **não aceita quebra de linha**. Ou seja: **um relatório de várias
linhas não cabe num parâmetro de template.**

Daí o desenho em duas vias, que é o coração deste plano:

- **Via push (fora da janela):** template curto, com um parâmetro por número
  ("Sétima · {{1}} novos leads, {{2}} ganhos, R$ {{3}} no mês").
  O board responde qualquer coisa → abre a janela de 24h.
- **Via pull (dentro da janela):** aí sim texto livre, relatório inteiro,
  perguntas abertas. É aqui que o agente de IA brilha.

Por isso o template de notificação deve terminar com um convite
("responda *detalhe* para abrir o relatório completo"): ele não é só aviso, é o
que **abre a porta** para a conversa rica.

---

## 3. As três camadas, em ordem de construção

### Fase 1 — Push determinístico (sem IA, confiança alta)

```
cron-job-trigger (seg a sex, 8h)
  └─ json-http-request-api → Odoo /json/2/crm.lead/read_group   [datasource]
       └─ javascript → calcula e formata; session.setValue dos parâmetros
            └─ whatsapp-send-template-message → cada contato do board
```

Mais os gatilhos de evento (`business-won-trigger` etc.) para o aviso na hora.

**Como atingir N pessoas do board:** a sessão da automação é por lead. O padrão
da plataforma é disparo de template **por lead de uma lista/tag**. Então cada
membro do board entra no Datacrazy como **lead** com a tag `BOARD-SETIMA`
(e, se quiser, numa **lista** própria). O disparo percorre a lista.
WhatsApp Cloud API **não envia para grupo** — é 1:1 com cada conselheiro.

### Fase 2 — Pull determinístico (o board puxa, sem depender de IA)

```
message-received-trigger (conexão Setima Inbound, palavras: relatorio, receita, leads)
  └─ lead-has-tag-condition  BOARD-SETIMA ?   (não → encerra: blindagem)
       └─ json-http-request-api → Odoo
            └─ javascript → texto completo
                 └─ send-text-message (com botões: Leads | Receita | Pipeline)
```

Entrega 80% do valor com 20% do risco, e funciona mesmo se a IA estiver
desligada. **Recomendo subir Fase 1 e 2 primeiro.**

### Fase 3 — Agente de IA nativo (perguntas abertas)

Criar em **Agente de IA** (abaixo de Chat ao Vivo). Configuração recomendada
para este caso, que é o oposto do agente de vendas:

| Configuração | Valor recomendado | Por quê |
|---|---|---|
| Saudação automática | **desligada** | quem inicia é o board ou o template, não o agente |
| Modo somente leitura | **desligado** | ele precisa responder |
| Restrições | só assuntos de performance/CRM Sétima | impede virar SAC |
| Ferramentas internas | **só leitura** + *Enviar mensagem* + *Buscar ou criar conversa por telefone* | nunca dar criar/excluir/mover a um agente de relatório |
| Transferir para humano | ligado, para a conta da agência | pergunta fora do escopo cai em gente |
| Follow-up automático | **desligado** | board não deve ser perseguido |
| Estilo | formal, sem emoji, assinar nome | é reporte executivo |
| Instruções (prompt) | limite de 15.000 caracteres | ver §4 |
| Base de conhecimento | glossário de métricas, o que é cada funil, o que cada número significa | evita a IA inventar definição de "receita" |

**Dados do Datacrazy** (quantos leads entraram, negócios por etapa): o agente
já resolve com as Ferramentas Internas de consulta — é nativo.

**Dados do Odoo**: precisam de ponte. O caminho é a automação com
`mcp-server-tool-trigger` (parâmetros nomeados, ex. `periodo`, `equipe`) que
chama o Odoo e devolve com `set-tool-result-action`.

> ✅ **Confirmado no painel em 02/12/2026.** A tela de Ferramentas do agente
> tem três abas: **Nativas** (Finalizar conversa, Enviar mensagem),
> **Internas** (94 ferramentas do CRM, cada uma marcada *Leitura* ou *Ação*:
> Leads 15, Negócios 12, Atividades 11, Pipelines 7, Campos Adicionais 7,
> Automações 6, Produtos/Tags/Listas/Motivos de Perda 5 cada, Conversas 5,
> Departamentos 5, Atendentes 2, Conexões 2, Horários 2) e **Externas (MCP)** —
> "Configure ferramentas que o agente pode usar". Ou seja, o agente nativo
> **consome ferramentas externas**, e a ponte para o Odoo não é aposta.
>
> Isso simplifica o desenho: numa ferramenta, quem formata o texto é o próprio
> agente, que lê o JSON cru do Odoo e escreve em português. O bloco JavaScript
> deixa de ser necessário **para a parte de consulta** — ele continua útil só
> no relatório empurrado (Fase 1), onde não há IA no caminho.

---

## 4. Esqueleto do prompt do agente (Instruções)

```
Você é o agente de relatórios da Sétima. Seu interlocutor é o board da Sétima
(cliente), não um lead. Trate como reporte executivo: direto, numérico, sem venda.

ESCOPO: performance comercial e de marketing da Sétima — leads, negócios,
etapas, receita, pipeline, mídia. Fora disso, transfira para humano.

FONTES (nunca misture sem dizer qual é):
- Datacrazy: atendimento e funis de WhatsApp (leads, conversas, negócios por etapa).
- Odoo: fonte oficial de receita e pipeline (funil "Pipeline Sétima").
Sempre diga de onde veio o número e qual o período.

REGRAS:
- Nunca estime, arredonde para efeito ou preencha lacuna. Sem dado, diga que não tem.
- Valores em R$ com separador de milhar. Períodos explícitos ("1 a 2 de dezembro").
- Se a ferramenta falhar, diga que a consulta falhou — não responda de memória.
- Não fale de lead individual por nome sem o board pedir.
- Nunca prometa ação que você não executa.
```

---

## 5. Consultas ao Odoo já validadas (JSON-2, 02/12/2026)

Todas retornaram 200 nesta sessão. Equipes: **4 Pipeline Sétima**,
16 Inbound Sétima, 20 ABM Setima, 17 Inbound BrandSpot, 22 ABM BrandSpot.

**Leads novos no mês, por equipe** — `crm.lead/read_group`
```json
{"domain":[["create_date",">=","2026-12-01 00:00:00"]],"fields":["id"],"groupby":["team_id"]}
```
→ dezembro até dia 2: **11 leads** (10 em Pipeline Sétima, 1 em Inbound Sétima).

**Receita ganha no mês** — `crm.lead/read_group`
```json
{"domain":[["date_closed",">=","2026-12-01 00:00:00"],["stage_id.is_won","=",true]],
 "fields":["expected_revenue:sum","prorated_revenue:sum"],"groupby":["team_id"]}
```
→ **R$ 2.316.100,00** em 12 negócios (Pipeline Sétima). No ano: R$ 13.193.046,18 em 69.

**Pipeline aberto** — `crm.lead/read_group`
```json
{"domain":[["active","=",true],["probability","<",100],["probability",">",0]],
 "fields":["expected_revenue:sum"],"groupby":["team_id"]}
```
→ Pipeline Sétima: **R$ 1.434.883,33** em 32 negócios.

⚠️ **Achado que o board precisa saber:** `expected_revenue` é **zero** nas
equipes ABM Setima, Inbound Sétima e ABM BrandSpot. Só o funil **Pipeline
Sétima (4)** tem valor preenchido. Então "receita" e "pipeline em R$" só podem
sair do team 4; os funis de ABM e Inbound entram no relatório como **contagem**,
nunca como dinheiro — senão o relatório mostra R$ 0 e parece queda.

---

## 6. Segurança — decidir antes de criar a automação

O header `Authorization: Bearer <chave>` fica **salvo no corpo da automação** do
Datacrazy. Não use a chave operacional de hoje, que escreve no Odoo.

**Recomendação:** criar no Odoo um usuário de serviço dedicado,
`bot-board@…`, com acesso **somente leitura** a Vendas/CRM, e gerar a chave de
API dele (Configurações → Usuários → Preferências → Nova chave de API).
Assim, no pior caso, o que escapa lê relatório e não altera CRM.

Na Fase 2, a condição `lead-has-tag-condition BOARD-SETIMA` antes de qualquer
consulta é obrigatória: sem ela, qualquer pessoa que escrever "receita" no
WhatsApp da Sétima recebe o faturamento.

---

## 7. Ordem de execução

| # | Passo | Quem |
|---|---|---|
| 1 | Criar usuário Odoo somente leitura + chave de API | você (precisa de admin do Odoo) |
| 2 | Cadastrar o board como leads + tag `BOARD-SETIMA` | eu, com nome e WhatsApp de cada um |
| 3 | Criar o template de notificação na Meta e aprovar | você (aprovação leva horas) |
| 4 | Automação Fase 1 (cron → Odoo → template) | eu crio, nasce desativada; você revisa e ativa |
| 5 | Automação Fase 2 (palavra-chave → Odoo → texto + botões) | eu crio; você testa com um lead de teste |
| 6 | Automações de evento (ganho, etapa, lead novo) | eu crio, depois de você definir os eventos |
| 7 | Agente de IA: prompt, ferramentas internas, base de conhecimento | eu monto o conteúdo; a criação é na tela |
| 8 | Teste da ferramenta MCP → Odoo no agente | nós dois, empírico |

Toda automação criada por IA **nasce desativada** e a ativação é manual, no
editor — por desenho da plataforma. Alteração em automação **já ativa** vale na hora.


---

## 8. O que já está construído e testado (02/12/2026)

### `relatorio_board_setima.py`
Gera o relatório do board a partir do Odoo via JSON-2. Calcula semana fechada
(seg–dom), mês e ano. Rodado contra a base real nesta sessão.

```bash
python3 relatorio_board_setima.py                 # semana anterior
python3 relatorio_board_setima.py --json          # números + texto em JSON
python3 relatorio_board_setima.py --ref 2026-11-24
```

Serve para três coisas: validar as regras de cálculo, ser a especificação do
relatório, e ser o plano B de envio por GitHub Actions se um dia a automação
do Datacrazy sair do caminho.

### `datacrazy/bloco_js_relatorio_board.js`
O mesmo relatório, em JavaScript, pronto para colar num bloco `<>` JavaScript
da automação. Faz `fetch()` no Odoo, calcula, formata e grava:

- `session.setValue("relatorioBoard", …)` → texto completo, para `send-text-message`
- `session.setValue("boardLeadsSemana" | "boardGanhosSemana" | "boardReceitaSemana", …)`
  → valores soltos, de uma linha, para **parâmetros de template** do WhatsApp

Testado nesta sessão contra o Odoo real, com `session` simulado: saída
**idêntica** à da versão Python. Em caso de falha do Odoo ele grava um aviso
explícito em vez de número estimado — o board nunca recebe dado inventado.

Saída real da semana de 23/11 a 29/11:

```
*Sétima · Relatório do board*
Semana de 23/11 a 29/11

*Leads novos:* 43 na semana (67 no mês)
  · Pipeline Sétima: 2
  · Inbound Sétima: 5
  · ABM Sétima: 36

*Negócios ganhos:* 3 na semana · R$ 540.800,00
  · no mês: 31 negócios · R$ 3.910.929,40
  · no ano: R$ 13.193.046,18
*Perdidos na semana:* 13

*Pipeline aberto:* 32 negócios · R$ 1.434.883,33

*Ganhos da semana:*
  · 26/0149 - V02 - Almap - VWCO - Fenatran 2026 | Packshots — AlmapBBDO, Camila Vidal — R$ 357.500,00
  · 26/0126 - Almap - Still Terry Pantanal — AlmapBBDO — R$ 180.000,00
  · 26/0151 - VWCO - Vídeo Institucional – Versão Legendada em Espanhol — VWCO, Patricia Santos — R$ 3.300,00
```

⚠️ Antes de colar, troque `COLE_AQUI_A_CHAVE_DE_API_DO_ODOO` pela chave. Pela
sua decisão, é a chave operacional de hoje — que **escreve** no Odoo. Quando
houver admin disponível, troque por um usuário somente leitura (§6).

### Tag no Datacrazy
`BOARD-SETIMA` criada — id `412613f5-f6ad-46a2-9d4f-b0083cfd6c97`.
É a blindagem da Fase 2: sem ela, qualquer pessoa que escrever "receita" no
WhatsApp da Sétima recebe o faturamento.

---

## 9. Receita bloco a bloco das duas automações

IDs reais desta conta:
- instância WhatsApp **Setima Inbound**: `6a314e30257789ba876415af`
- tag **BOARD-SETIMA**: `412613f5-f6ad-46a2-9d4f-b0083cfd6c97`

### Fase 2 — "Board · Consulta por WhatsApp" (construir primeiro)

Dá para testar na hora, sem depender de aprovação de template da Meta, porque
quem fala primeiro é o board — a janela de 24h já está aberta.

| # | Bloco | Configuração |
|---|---|---|
| 1 | Gatilho **Mensagem recebida** | instância `Setima Inbound`; palavras-chave: `relatorio`, `relatório`, `receita`, `leads`, `pipeline`; tipo `contains`; inicializar sessão `only-if-finished` |
| 2 | Condição **Lead possui tag** | `BOARD-SETIMA` · **não** → encerrar sem responder (não revele que existe relatório) |
| 3 | **`<>` JavaScript** | colar `datacrazy/bloco_js_relatorio_board.js` |
| 4 | **Enviar mensagem de texto** | texto: `${relatorioBoard}` |

### Fase 1 — "Board · Relatório semanal" (depois do template aprovado)

| # | Bloco | Configuração |
|---|---|---|
| 1 | Gatilho **Agendamento (cron)** | segunda, manhã |
| 2 | Condição **Lead possui tag** | `BOARD-SETIMA` |
| 3 | **`<>` JavaScript** | o mesmo código |
| 4 | **Enviar template do WhatsApp** | template com 3 parâmetros: `${boardLeadsSemana}`, `${boardGanhosSemana}`, `${boardReceitaSemana}` |

Texto sugerido do template (uma linha por parâmetro, **sem** quebra de linha
dentro de parâmetro):

> Sétima · fechamento da semana: {{1}} leads novos, {{2}} negócios ganhos,
> {{3}} em receita. Responda *relatório* para o detalhe completo.

A última frase é o que abre a janela de 24h e habilita o texto livre da Fase 2.
As duas automações se encaixam: o template puxa o board para a conversa, a
Fase 2 entrega o relatório inteiro.

---

## 10. O que falta de você

1. **Nome e WhatsApp de cada membro do board.** Eu cadastro como lead com a tag
   `BOARD-SETIMA` e já dá para testar a Fase 2 ponta a ponta.
2. **Criar e aprovar o template** na Meta (leva horas; é o único item com fila).
3. **Quais eventos notificam na hora** — você escolheu "semanal + eventos", e os
   eventos ficaram para definir. Os gatilhos disponíveis: negócio ganho, negócio
   entrou numa etapa, negócio perdido, lead criado, tag adicionada ao lead.
   Minha sugestão de começo: **negócio ganho** (com valor e cliente) e
   **negócio perdido acima de um valor**. Dois avisos de verdade, sem ruído.


---

## 11. Ferramenta do agente já criada (02/12/2026)

**"Odoo · Números da Sétima (ferramenta do agente)"** — flow
`18993f34-0eb8-4113-85b0-28081d67acec`, grupo *Sucesso do Cliente*,
**desativada** (toda automação nasce assim).

Desenho — nenhum bloco de código:

| # | Bloco | Papel |
|---|---|---|
| 1 | Gatilho **Ferramenta MCP** | nome `odoo_numeros_setima`, parâmetro `desde` (AAAA-MM-DD, obrigatório) |
| 2 | **Requisição HTTP** | `POST /json/2/crm.lead/read_group` no Odoo, domínio usando `${desde}`, 1 retry · datasource `OdooLeads` |
| 3 | **Definir resultado da ferramenta** (sucesso) | devolve `${OdooLeads}` + a regra de que R$ só existe no team 4 |
| 4 | **Definir resultado da ferramenta** (erro) | manda o agente dizer que a consulta falhou e **não estimar** números |

O caminho de erro é o detalhe que importa: sem ele, um Odoo fora do ar vira
número inventado na frente do board.

### Pegadinha encontrada, que a documentação não mostra

O esquema do gatilho declara `parameters` como `string[]`. Mandar `["desde"]`
**é aceito e salvo sem erro**, mas o nome é descartado — fica
`{"type":"string","required":false,"description":""}`, um parâmetro sem nome, e
o `${desde}` nunca resolveria. O formato que funciona é objeto:

```json
"parameters": [{"name":"desde","type":"string","required":true,
                "description":"Data inicial no formato AAAA-MM-DD."}]
```

Corrigido e conferido relendo a automação. Vale para qualquer ferramenta nova.

### Para ligar (3 minutos no painel)

1. Abrir a automação e trocar `COLE_AQUI_A_CHAVE_DE_API_DO_ODOO` pela chave do
   Odoo no header `Authorization` (deixei o placeholder de propósito: a chave
   não passa por mim nem por log nenhum).
2. **Ativar** a automação.
3. Em **Clara → Ferramentas → Externas (MCP)**, vincular `odoo_numeros_setima`.
4. Testar em **Teste ao Vivo**: "quantos leads entraram em dezembro?".

Se a ferramenta aparecer na aba, a Fase 3 está provada e as consultas do board
passam a ser conversa aberta, sem palavra-chave.

---

## 12. API pública do Datacrazy — o que a chave destrava (02/12/2026)

Base: `https://api.g1.datacrazy.io` · auth `Authorization: Bearer <chave>`
(chave em Configurações → Chaves de API, exibida **uma única vez**).
Referência: `https://docs.datacrazy.io` · OpenAPI em
`https://api.datacrazy.io/v1/api/openapi/v1/json`.

**Enviar mensagem** — `POST /api/v1/conversations/{id}/messages`
```json
{ "body": "texto da mensagem", "isInternal": false, "scheduledDate": "2026-12-08T11:00:00.000Z" }
```
Aceita **texto multilinha** — aqui não vale a limitação de parâmetro de template.
Tem `scheduledDate` (agendamento nativo) e `isInternal` (anotação, não envia ao contato).

**Limites:** 60 req/min por rota; **conversas: 20 req/min**. Em 429 vem
`Retry-After`; headers `X-RateLimit-Limit/Remaining/Reset` em toda resposta.

**O que existe:** leads (CRUD), negócios (CRUD + mover/ganhar/perder/restaurar),
conversas (buscar, enviar, finalizar), tags, listas, produtos, atividades,
pipelines e etapas, motivos de perda, anexos, comentários, histórico,
atendientes, instâncias.
**O que NÃO existe:** endpoint de envio de **template** do WhatsApp. Template só
pelo bloco `whatsapp-send-template-message` da automação. Ou seja, a API resolve
tudo **dentro** da janela de 24h; fora dela, a automação continua obrigatória.

### Desenho refinado da Fase 1, só com primitivas confirmadas

Sem bloco JavaScript e sem adivinhar sintaxe de variável:

```
GitHub Actions (semanal)                    Datacrazy
  relatorio_board_setima.py
    ├─ lê o Odoo (JSON-2)
    ├─ calcula os números
    └─ POST no gatilho webhook  ────────►  automação "Board · Relatório semanal"
       (json-http-request-trigger)           └─ whatsapp-send-template-message
          payload: {leads, ganhos, receita}      (parâmetros vindos do payload)
                                                      │
                                              board responde qualquer coisa
                                                      │  (abre janela de 24h)
                                                      ▼
                                              POST /conversations/{id}/messages
                                              com o relatório inteiro, multilinha
```

Um agendador só (o Actions, que já roda as outras automações do repositório),
uma automação só, e o texto longo indo pela API, onde multilinha é permitido.

---

## 13. O desenho que substitui o servidor MCP (ideia do usuário, 02/12/2026)

Em vez de **dar uma ferramenta ao agente** (que exige servidor MCP externo),
**entregar o dado pronto** e só então passar a conversa para o agente redigir:

```
Mensagem recebida (conexão Setima Inbound, palavras-chave)
  └─ Lead possui tag BOARD-SETIMA ?  não → encerra em silêncio
       └─ Requisição HTTP (JSON) → Odoo: leads/mês, ganhos/mês, pipeline
            ├─ erro → avisa que a consulta falhou (sem estimar número)
            └─ anotação interna na conversa com os dados crus
                 └─ Transferir conversa → atendente "Clara"
```

**Por que funciona:** `attendant_list` mostra a Clara como atendente
(`b4a5aa12-b1e3-404f-8eb5-c1c1e4b45526`), então "invocar o agente" é o bloco
`change-conversation-attendant-action`. Nenhuma peça nova, nenhum host.

Isso **torna o caminho B (servidor MCP próprio) desnecessário** para o caso do
board: o agente não precisa de ferramenta de Odoo se os números já chegam
como contexto na conversa.

### Criada: `56dec047-2b4c-4fbf-8b73-b37894a5cdd6` (desativada)

"Board · Consulta (dados do Odoo → Clara responde)". Três requisições num bloco
só, agrupadas por equipe **e mês** (`groupby: team_id, create_date:month`), para
não depender de parâmetro de data — a Clara recorta o período que o board pediu.

Duas coisas para resolver no editor:

1. **Ligar as variáveis.** Na anotação interna ficaram marcadores
   `INSERIR_VARIAVEL_OdooLeadsMes`, `INSERIR_VARIAVEL_OdooGanhosMes` e
   `INSERIR_VARIAVEL_OdooPipeline`. Troque cada um usando o botão `{ }` do
   campo (Entrada de dados → o datasource correspondente). O seletor é a única
   forma confiável de inserir a referência; daqui eu não consigo.
2. **A chave do Odoo** nos três cabeçalhos `Authorization`.

### A hipótese que precisa de teste

Se a **anotação interna** entra ou não no contexto que a Clara lê (a config
"Mensagens consideradas no atendimento" fala em últimas N *mensagens*). Teste em
Teste ao Vivo. Se não entrar, o plano B é gravar os números em **campos
adicionais do lead** — a Clara tem 7 ferramentas internas de Campos Adicionais e
lê nativamente.

> O domínio usa `2026-01-01` fixo: trocar na virada do ano.
