# LinkedIn Ads → ABM Sétima (diário)

Fluxo automático, sem planilha no caminho:

1. **Make** — cenário `LinkedIn Ads Sétima → Odoo (ABM diário)` (id 5101259), todo dia às 06:40 (Brasília).
   Chama a API do LinkedIn Ads (conexão 4906096) e grava **um** registro em `x_abm_li_carga`
   (conexão Odoo 4771244) com o JSON das respostas em base64. Blueprint em `make/linkedin_ads_odoo_diario.blueprint.json`.
   - diário por campanha (últimos 7 dias, para pegar correções tardias do LinkedIn)
   - empresas: 7 dias (painel) e 30 dias (todas as campanhas e só as de comitê, para o score)
   - nomes das empresas (`organizationsLookup`, até 700) e público (cargo, senioridade, função) de 30 dias por frente
2. **Odoo** — `ir.cron` `ABM · LinkedIn Ads → Mídia e sinais (diário)` (de hora em hora; só trabalha quando há lote
   pendente). Código em `abm_linkedin_ads_diario.py`; implantação com `python implantar_linkedin_ads_diario.py`
   (`--simular` grava só o resumo em `x_resultado`; `--rodar` processa de verdade).
   Atualiza `x_abm_midia_dia`, `x_abm_midia_empresa` (chaves `ult7|<org>`), `x_abm_midia_segmento` e os sinais
   `li_ads_relatorio` de cada conta do team 20, com a régua de 04/12/2026.

O **Nível LinkedIn** ("engagement level") não existe na API: vem de `crm.lead.x_abm_li_nivel`/`x_abm_li_nivel_data`
(último export do Campaign Manager) e só conta por 30 dias. As **Interações** agora são os engajamentos pagos dos
últimos 30 dias (a API não dá orgânico por empresa) — o export manual era acumulado desde setembro.

O resumo de cada processamento fica em `x_abm_li_carga.x_resultado`; cargas processadas são apagadas após 15 dias.
