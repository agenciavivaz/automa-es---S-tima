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

Montagem no DataCrazy (o bloco JS **não** é exposto pelo MCP, então este
pedaço é manual):

1. Nova automação **"Board Sétima · Relatório semanal"**.
2. Gatilho `cron-job-trigger` — segunda, de manhã.
3. Bloco de código JavaScript: colar `datacrazy/bloco_js_relatorio_board.js`.
   Definir antes, na automação, `odoo_base` (`https://grupo-setima.odoo.com`,
   **sem** `/odoo`), `odoo_db` (`grupo-setima`), `odoo_key` e `dias` (7).
4. Condição `lead-has-tag-condition` → tag `BOARD-SETIMA`
   (`412613f5-f6ad-46a2-9d4f-b0083cfd6c97`).
5. Condição `conversation-window-is-open-condition` → ramo de texto livre
   (`${relatorio_texto}`) ou ramo de template (`${tpl_1}`…`${tpl_4}`).
6. **Ativar à mão**: automação criada por IA/API nasce desativada.

Interpolação nas automações é `${variavel}`.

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

### Fase 4 — agente de IA conversando sobre os números

Só depois das fases acima, e dependente da pendência do MCP abaixo.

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

- **Negativo já testado**: automação com `mcp-server-tool-trigger` **não**
  aparece na aba Externas (MCP) da Clara, mesmo criada, com a chave preenchida e
  ativa. A hipótese é que esse gatilho publique a automação no servidor MCP do
  próprio DataCrazy (`https://mcp.g1.datacrazy.io/api/mcp`), para clientes
  externos, e não para o agente nativo. Falta checar as telas
  Clara → Integrações e Configurações → Servidor MCP. Enquanto isso, a Fase 2 é
  o caminho que funciona.
- **Pegadinha do `mcp-server-tool-trigger`**: o esquema declara `parameters` como
  `string[]`, mas `["desde"]` é aceito e salvo **descartando o nome**, e aí
  `${desde}` nunca resolve. O formato que funciona é objeto:
  `[{"name":"desde","type":"string","required":true,"description":"..."}]`.
  Sempre reler com `flow_get` depois de criar.
- **Do usuário**: nomes e WhatsApp do board (para marcar com a tag); criar e
  aprovar o template na Meta; confirmar os demais eventos da Fase 3.
- **Credencial**: a chave do Odoo em uso é a operacional, que **escreve**.
  Trocar por um usuário somente leitura quando houver acesso de admin.
