# Agente do board da Sétima (relatórios e notificações no WhatsApp)

Agente no DataCrazy cujo "cliente" **não é o lead, é o board da Sétima**: manda
relatório periódico e notificações de eventos no WhatsApp, e responde perguntas
sobre os números do Odoo — só para contatos marcados com a tag `BOARD-SETIMA`.

É o caminho inverso da integração que já existe. Hoje
`sincronizar_odoo_datacrazy.py` leva **lead novo do Odoo → card no DataCrazy**
(ver `INTEGRACAO_DATACRAZY.md`). Aqui o fluxo é **números do Odoo → WhatsApp do
board**.

## Por que no DataCrazy, e não no Odoo nem no GitHub Actions

| Capacidade | Odoo (ações automatizadas) | GitHub Actions | **DataCrazy** |
|---|---|---|---|
| Enviar WhatsApp | precisa de código + credencial Meta | idem | nativo |
| Saber se a janela de 24h está aberta | não sabe | não sabe | `conversation-window-is-open-condition` |
| Filtrar o destinatário por tag | não conhece a tag | precisa consultar a API | `lead-has-tag-condition` |
| Agendar o envio | `ir.cron` | cron do workflow | `cron-job-trigger` |
| Receber pergunta do board e responder | não | não | nativo (conversa) |
| Reagir a evento do Odoo na hora | nativo (gatilho on-write) | só por polling | precisa de webhook de entrada |

Conclusão: **relatório e conversa ficam no DataCrazy**; só os **eventos na hora**
nascem do lado do Odoo (ou do script do Apollo, ver Fase 3).

O DataCrazy chama o Odoo **direto**, sem middleware. O Odoo 19 desta base aceita
JSON-2 apenas com header:

```
POST {base}/json/2/<modelo>/<metodo>
Authorization: Bearer <ODOO_API_KEY>
X-Odoo-Database: grupo-setima
```

Sem login/sessão — por isso `ODOO_USER` não é necessário (e de fato não existe
no ambiente; XML-RPC falharia). Atenção: `ODOO_URL` do ambiente termina em
`/odoo`; tirar antes de montar a URL.

## Regras de cálculo que não podem ser esquecidas

1. **Valor em reais só existe no funil Pipeline Sétima (team 4).**
   `expected_revenue` é zero nas equipes ABM Setima (20), Inbound Sétima (16),
   Inbound BrandSpot (17) e ABM BrandSpot (22). Reportar valor nesses funis
   mostraria R$ 0 e pareceria queda — eles entram como **contagem**.
2. **O estágio "Ganho" (4) fica `active=True` para sempre no team 4** (769
   negócios, R$ 62 mi acumulados). Pipeline em aberto tem de excluir
   `stage_id.is_won = True`, senão o número vira o histórico inteiro.
3. **Negócio perdido tem `active=False`**, não um estágio de perda. Perdidos da
   semana: `active=False` + `date_closed` na janela.
4. **Atividade concluída desaparece de `mail.activity`.** Dá para contar toque
   *pendente* e *atrasado*, não toque *executado*.

## Janela de 24h do WhatsApp — isto desenha o produto

Fora da janela de 24h só sai **template aprovado na Meta**, e **parâmetro de
template não aceita quebra de linha** → um relatório multilinha NÃO cabe em
template. Desenho adotado:

```
cron semanal
   │
   ├─ janela aberta?  ──sim──► manda o relatório inteiro em texto livre
   │
   └──não──► manda o template curto (4 parâmetros, um número por linha)
             + convite a responder
                   │
                   ▼  o board responde qualquer coisa
             janela abre ──► manda o relatório inteiro
```

`relatorio_board_setima.py --template` imprime exatamente os 4 parâmetros.

## Fases

### Fase 1 — relatório periódico (feito neste commit)

- `relatorio_board_setima.py` — implementação de **referência** em Python,
  testada contra o Odoo real. Roda sozinha (útil para conferir número à mão,
  para rodar no GitHub Actions se um dia quiser, e como fonte da verdade das
  regras de cálculo).
- `datacrazy/bloco_js_relatorio_board.js` — o **mesmo cálculo** no bloco
  JavaScript da automação do DataCrazy. As duas saídas foram comparadas contra
  o Odoo real e são idênticas. **Se uma regra mudar em um, tem de mudar no
  outro.**
- `tests/test_relatorio_board.py` — garante que valor não vaza para funil de
  contagem e que o template não ganha quebra de linha.

Montagem no DataCrazy (o bloco de código **é** criável por API, ver abaixo):

1. Nova automação **"Board Sétima · Relatório semanal"**.
2. Gatilho `cron-job-trigger` — segunda, de manhã.
3. Bloco de código JavaScript: `datacrazy/bloco_js_relatorio_board.js`. A base
   (`https://grupo-setima.odoo.com`, **sem** `/odoo`), o banco
   (`grupo-setima`) e a janela (7 dias) já vêm como padrão no código. A chave do
   Odoo substitui o `COLE_AQUI_A_CHAVE_DE_API_DO_ODOO` dentro do próprio
   código — ver a armadilha do "Mapeamento de campo" nas pendências.
4. Condição `lead-has-tag-condition` → tag `BOARD-SETIMA`
   (`412613f5-f6ad-46a2-9d4f-b0083cfd6c97`).
5. Condição `conversation-window-is-open-condition` → ramo de texto livre
   (`${relatorio_texto}`) ou ramo de template (`${tpl_1}`…`${tpl_4}`).
6. **Ativar à mão**: automação criada por IA/API nasce desativada.

**Interpolação é `{variavel}`, com uma chave só — não `${variavel}`.** O editor
mostra `${...}` em alguns lugares, mas o catálogo de blocos é explícito: *"Text
options accept session values with `{parameterName}`"*. Foi por isso que a
primeira ferramenta do agente nunca funcionou: o corpo da requisição mandava
`${desde} 00:00:00` para o Odoo, que respondia HTTP 500
(`Invalid term '${desde}' in expression date`), e a automação caía no ramo de
erro — parecendo problema de credencial ou de MCP, quando era interpolação.

### Fase 2 — consulta por palavra-chave (pull)

O board pergunta, o agente responde. Determinístico, por palavra-chave/botão —
**não** depende de ferramenta de agente de IA, porque isso não funcionou (ver
"Pendências"). Mesmo bloco JS, só muda o gatilho (mensagem recebida) e o
parâmetro de janela: "semana", "mês", "ganhos", "abm", "alertas".

### Fase 3 — eventos na hora (push)

Primeiros eventos definidos: as atividades de **`[Comitê]`** e
**`[Oportunidade]`** que já existem no Odoo (`mail.activity` do tipo
`ABM · Rotina semanal`, id 34 / 51), criadas pelo
`sincronizar_apollo_comite_abm.py`:

- `[Comitê] Influenciador-chave saiu – <pessoa> – revisar comitê`
- `[Comitê] Nova liderança: <pessoa> – <cargo>`
- `[Oportunidade] <pessoa> (ex-<empresa>) chegou à conta – avaliar incluir no comitê`

**Atalho importante**: como essas atividades nascem de um script *deste
repositório*, o jeito mais simples de notificar na hora é o próprio
`sincronizar_apollo_comite_abm.py` chamar o webhook de entrada do DataCrazy
(`json-http-request-trigger`) no momento em que cria a atividade — sem ação
automatizada no Odoo e sem polling. A automação do DataCrazy recebe, confere a
tag `BOARD-SETIMA` e manda a mensagem.

Eventos a definir depois (ganho de negócio, perda acima de um valor, estagnação
do funil) seguem o mesmo webhook.

### Fase 4 — a Clara conversando sobre os números

Automação **"Odoo · Consultar números da Sétima (ferramenta da Clara)"**, flow
`b8bdf607-2b57-43b1-8f61-a3e2e9b1b20a`, criada inteira por API (gatilho de
ferramenta MCP + Definir campo + bloco de código + resultado), **inativa** até
a chave do Odoo ser colada no bloco Definir campo.

Ela devolve **dados estruturados**, não texto pronto: pipeline aberto por
estágio, ganhos e perdidos com motivos, entrada por equipe, ABM por estágio,
alertas abertos — e um campo `regras_para_responder` que vai junto com os
dados, para a Clara não inventar R$ onde não existe. Quem redige é a Clara.

As instruções para colar no campo **Instruções** da Clara estão em
`datacrazy/prompt_clara_board.md`. Elas começam delimitando que só valem para
contato com a tag `BOARD-SETIMA`, para não mexer no atendimento de leads.

Nome da ferramenta exposta: `consultar_odoo_setima`. Parâmetro: `desde`
(AAAA-MM-DD, opcional).

**Como a Clara enxerga a ferramenta.** O `mcp-server-tool-trigger` publica a
automação no servidor MCP do próprio DataCrazy. Para a Clara usá-la, registre
esse servidor como uma conexão em **Agentes de IA → Servidores MCP → Criar
Conexão MCP**:

| Campo | Valor |
|---|---|
| URL do Servidor | `https://mcp.g1.datacrazy.io/api/mcp` |
| Cabeçalho | `Authorization: Bearer <chave de Configurações → Chaves de API>` |

São duas credenciais diferentes e é fácil confundir: a chave do **Odoo** fica no
mapeamento `odoo_key` da automação; a chave do **DataCrazy** vai nesse
cabeçalho. Depois de salvar, a aba Ferramentas da conexão lista as 95
ferramentas (94 nativas do CRM + a nossa). Habilite para a Clara só a
`consultar_odoo_setima`: entre as nativas há escrita de verdade
(`business_move_stage`, `loss_reason_create`, `Deletar Lead`), que a Clara do
board não usa.

**Como a conversa chega até ela.** Falar no Teste ao Vivo não passa pela
conexão do WhatsApp; a conversa real precisa ser entregue a ela. A Clara está
cadastrada como **atendente** (userId `575afd5e-5a69-45ef-a011-908e3c0974a1`),
então quem faz isso é a automação **"Board Sétima · Entregar conversa para a
Clara"**, flow `82ae642c-b18c-47b0-88c6-715ae4eb33c9`: mensagem recebida na
conexão Setima Inbound → a lead tem a tag `BOARD-SETIMA`? → a conversa está sem
atendente? → entrega para a Clara.

O segundo teste existe para não tomar a conversa de volta de um humano que
entrou para intervir. E a condição da tag é o que impede a Clara de passar a
responder todo lead que escrever na instância.

Não é preciso o bloco **IA** do editor: ele é o add-on pago *Crazy AI*, e o
catálogo de blocos devolve zero blocos de IA para esta conta.

## Estado atual no DataCrazy

- Instância WhatsApp Cloud **"Setima Inbound"** `6a314e30257789ba876415af`
  (+55 11 93622-9128).
- Tag **`BOARD-SETIMA`** criada: `412613f5-f6ad-46a2-9d4f-b0083cfd6c97`.
- Agente de IA existente: **Clara**.
- Ferramenta **"Odoo · Números da Sétima (ferramenta do agente)"**, flow
  `18993f34-0eb8-4113-85b0-28081d67acec`, **desativada**, com a chave do Odoo
  como placeholder de propósito (credencial não passa por sessão nem por log).
- API pública do DataCrazy: `https://api.g1.datacrazy.io/api/v1/crm/` e
  `/api/v1/messaging/`. Paginação por `take`/`skip`, sem `count`: para quando o
  retorno for menor que o `take`.

## Pendências

- **Onde a ferramenta aparece**: o `mcp-server-tool-trigger` publica a
  automação no servidor MCP do próprio DataCrazy
  (`https://mcp.g1.datacrazy.io/api/mcp`) — confirmado, porque a ferramenta
  criada aparece para um cliente MCP externo. O que falta descobrir é como a
  **Clara** passa a enxergá-la: a aba Externas (MCP) dela continuou com 0
  ferramentas. Hipótese a testar na tela: registrar ali o próprio servidor MCP
  do DataCrazy, com uma Chave de API criada em Configurações → Chaves de API e
  Configurações → Servidor MCP habilitado.
- **Pegadinha do `mcp-server-tool-trigger`**: o esquema declara `parameters` como
  `string[]`, mas `["desde"]` é aceito e salvo **descartando o nome**. O formato
  que funciona é objeto:
  `[{"name":"desde","type":"string","required":true,"description":"..."}]`.
  Sempre reler com `flow_get` depois de criar.
- **O bloco de código É criável por API**, ao contrário do que se concluiu
  antes. `flow_block_details` não conhece o nome "javascript" porque é um
  *tipo* de bloco, não um plugin; `flow_create` aceita
  `{"type":"javascript","options":{...}}` e suas chaves válidas são
  `javascriptCode`, `timeout`, `datasourceName`, `datasourceColor`,
  `nextBlockId`, `errorNextBlockId`. O validador do `flow_create` lista as
  chaves válidas quando uma é desconhecida, e não salva nada — dá para
  descobrir formato por tentativa, sem risco.
- **"Mapeamento de campo" não cria parâmetro de sessão novo.** O
  `set-field-operation` só escreve em campo que já existe (campo do sistema,
  campo adicional, fonte de dados) — é o que o seletor "Campo de destino" pede.
  Inventar um nome é aceito na criação por API e passa na validação, mas em
  tempo de execução devolve
  `parameter-not-implemented: Parameter service for parameter <nome> was not
  implemented` e **aborta a automação naquele bloco**, antes de qualquer coisa
  depois dele. Foi o que segurou a ferramenta da Clara por horas, com todos os
  contadores em zero e sem erro visível no editor. Por isso a chave do Odoo vive
  dentro do código do bloco JavaScript, não num mapeamento.
- **Parâmetro de sessão do gatilho de ferramenta**: o seletor "Parâmetro de
  sessão" do `mcp-server-tool-trigger` deve ficar em **Nenhum**. Em "Conversa"
  (ou Lead/Negócio) o MCP é obrigado a mandar um id válido; no Teste ao Vivo ele
  manda `conv_default`/`lead_default`, que não existem, e o gatilho aborta antes
  do primeiro bloco. Na criação por API isso corresponde a `includeLeadId`,
  `includeBusinessId` e `includeConversationId` todos `false`.
- **O painel de Raciocínio da Clara é o melhor depurador**: a aba RESULTADO traz
  o retorno cru da ferramenta, com `lastErrorCode` e `lastErrorMessage` do
  DataCrazy. A linha CONFORMIDADE diz se alguma ferramenta foi de fato
  executada — foi ela que revelou que, numa das tentativas, a Clara tinha
  inventado a falha sem chamar nada.
- **Automação de diagnóstico** `bcd70e41-7c77-4a5b-8de5-ac9e37d4dfbd`
  ("Diagnóstico · Interpolação de parâmetro de ferramenta"): sem rede e sem
  credencial, devolve as cinco sintaxes de interpolação para conferir qual o
  motor resolve. Pode ser apagada depois de usada.
- **Do usuário**: nomes e WhatsApp do board (para marcar com a tag); criar e
  aprovar o template na Meta; confirmar os demais eventos da Fase 3.
- **Credencial**: a chave do Odoo em uso é a operacional, que **escreve**.
  Trocar por um usuário somente leitura quando houver acesso de admin.
