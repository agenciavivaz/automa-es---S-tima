# Inbound Sétima · Relatório de resultados v2 (módulo importado no Odoo)

Revisão do Dashboard Inbound conforme o PRD v1.1. Mesmo mecanismo da v1 (`inbound_setima`):
tela OWL (`ir.actions.client`, tag `vivaz_inbound_dashboard_v2`) que lê o CRM ao vivo com a
sessão de quem vê. Substitui o dashboard da v1, cujo menu fica arquivado.

- **Menu:** CRM → Inbound Sétima → **Dashboard** (desde a F5; o menu da v1 foi arquivado).
- **Configurações** (só Administrador): página com comentários do analista, apelidos de
  campanha, metas por etapa e ajustes (`acumulado_desde`).
- **Código:** `static/src/calc.js` (cálculo puro, também usado na reconciliação),
  `data.js` (leituras), `dashboard.js/.xml/.scss` (tela), `config.js` (página de configurações).
- **SCSS:** o Odoo compila com libsass. Não use `min()`, `max()` nem `clamp()` (o deploy recusa).
- **Mídia paga (19.0.3.0.0):** a seção "Mídia paga × CRM" lê o modelo `x_vivaz_inb_midia` (uma
  linha por campanha e dia, vinda do Meta Ads) e cruza com o CRM pelo nome da campanha. Carga:
  `python inbound_v2/scripts/carregar_midia.py --aplicar`. Sem linhas carregadas, a seção
  simplesmente não aparece — o resto do relatório funciona igual.
- **Criativos (19.0.4.0.0):** a seção "Criativos" cruza `x_meta_anuncio` / `x_meta_conjunto` do
  lead com o modelo `x_vivaz_inb_criativo` (anúncio × mês). O custo é de mês cheio; o lado do
  CRM é exato por dia.
- **Em jogo (19.0.4.0.0):** foto do pipeline aberto da equipe Inbound (etapa, dono, última ação,
  próxima atividade). Não usa o filtro de período.

Deploy, backup, reconciliação e documentação: pasta `inbound_v2/` na raiz do repositório
(`ARQUITETURA.md`, `CHANGELOG.md`, `RECONCILIACAO.md`).

```bash
python inbound_v2/scripts/deploy_v2.py            # plano
python inbound_v2/scripts/deploy_v2.py --aplicar  # importa (idempotente)
python inbound_v2/scripts/reconciliar.py          # CRM × dashboard, diferença tolerada 0
python inbound_v2/scripts/carregar_midia.py --aplicar      # mídia por campanha e dia (idempotente)
python inbound_v2/scripts/carregar_criativos.py --aplicar  # mídia por anúncio e mês (criativos)
```
