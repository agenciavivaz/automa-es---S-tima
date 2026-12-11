"""Funções puras do código do ir.cron "ABM · LinkedIn Ads → Mídia e sinais (diário)"."""
import datetime
import json
import pathlib

CODIGO = pathlib.Path(__file__).resolve().parent.parent / "odoo_server_actions" / "abm_linkedin_ads_diario.py"


def carregar():
    ns = {"env": None, "json": json, "datetime": datetime}
    exec(compile(CODIGO.read_text(encoding="utf-8"), str(CODIGO), "exec"), ns)
    return ns


def test_norm_nome_sem_unicodedata():
    ns = carregar()
    assert ns["norm_nome"]("Mercedes-Benz Caminhões e Ônibus") == "mercedes benz caminhoes e onibus"
    assert ns["norm_nome"]("  Citroën  do Brasil ") == "citroen do brasil"


def test_regua():
    ns = carregar()
    assert [ns["pontos_interacoes"](n) for n in (0, 1, 9, 10, 29, 30)] == [0, 5, 5, 10, 10, 15]
    assert [ns["pontos_exposicao"](f) for f in (1.9, 2, 3.9, 4, 9)] == [0, 5, 5, 10, 10]


def _conta(**kw):
    base = {"id": 1, "name": "Stellantis South America", "x_abm_linkedin_empresa": "Stellantis South America; Citroën do Brasil",
            "x_abm_midia_publico": 300, "x_abm_li_nivel": "Medium", "x_abm_li_nivel_data": datetime.date(2026, 12, 4)}
    base.update(kw)
    return base


def test_avaliar_conta_soma_paginas_e_teto():
    ns = carregar()
    por_nome = {"stellantis south america": [("1", "Stellantis South America")], "citroen do brasil": [("2", "Citroën do Brasil")]}
    e30 = {"1": {"totalEngagements": 25, "impressions": 2000, "videoViews": 10}, "2": {"totalEngagements": 6, "impressions": 100}}
    ecom = {"1": {"impressions": 1500}}
    av = ns["avaliar_conta"](_conta(), por_nome, e30, ecom, datetime.date(2026, 12, 11))
    assert av["inter"] == 15 and av["freq"] == 5.0 and av["exp"] == 10 and av["nivel"] == 10
    assert av["total"] == 30  # 10 + 15 + 10 = 35, teto 30
    assert "Páginas somadas" in av["detalhe"]


def test_nivel_expira_em_30_dias_e_sem_publico_nao_expoe():
    ns = carregar()
    por_nome = {"stellantis south america": [("1", "Stellantis South America")]}
    av = ns["avaliar_conta"](_conta(x_abm_midia_publico=0), por_nome, {"1": {"totalEngagements": 3}}, {"1": {"impressions": 9999}},
                             datetime.date(2027, 1, 10))
    assert av["nivel"] == 0 and av["exp"] == 0 and av["freq"] is None and av["total"] == 5


def test_conta_fora_do_relatorio():
    ns = carregar()
    assert ns["avaliar_conta"](_conta(), {}, {}, {}, datetime.date(2026, 12, 11)) is None
