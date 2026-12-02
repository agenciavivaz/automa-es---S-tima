#!/usr/bin/env python3
"""
Relatório do board da Sétima a partir do Odoo (endpoint JSON-2).

Calcula os números da semana fechada (seg–dom), do mês e do ano, e devolve
o texto pronto em pt-BR para envio no WhatsApp pelo CRM Datacrazy.

Uso:
    python3 relatorio_board_setima.py                 # semana anterior
    python3 relatorio_board_setima.py --json          # saída em JSON
    python3 relatorio_board_setima.py --ref 2026-11-24

Credenciais (mesmas das outras automações do repositório):
    ODOO_URL, ODOO_DB, ODOO_API_KEY

Por que JSON-2 e não XML-RPC: autentica só por header (Bearer + banco), sem
sessão, e é o que continua existindo no Odoo Online 21.1. É também o que o
bloco de requisição HTTP do Datacrazy consegue chamar direto.
"""

import argparse
import datetime as dt
import json
import os

import requests

# Equipes (crm.team) desta base. Dinheiro só existe no funil Pipeline Sétima:
# nos funis de ABM e Inbound o campo expected_revenue não é preenchido, então
# essas equipes entram no relatório como CONTAGEM, nunca como R$.
EQUIPES_SETIMA = {4: "Pipeline Sétima", 16: "Inbound Sétima", 20: "ABM Sétima"}
EQUIPE_RECEITA = 4

TIMEOUT = 40


class Odoo:
    """Cliente mínimo do JSON-2. A chave nunca é impressa nem logada."""

    def __init__(self, url=None, db=None, api_key=None):
        base = (url or os.environ.get("ODOO_URL", "")).strip().rstrip("/")
        if base.endswith("/odoo"):           # a URL do painel traz /odoo no fim
            base = base[: -len("/odoo")]
        self.base = base
        self.db = (db or os.environ.get("ODOO_DB", "")).strip()
        key = (api_key or os.environ.get("ODOO_API_KEY", "")).strip()
        if not (self.base and self.db and key):
            raise SystemExit("Defina ODOO_URL, ODOO_DB e ODOO_API_KEY.")
        self.headers = {
            "Authorization": f"Bearer {key}",
            "X-Odoo-Database": self.db,
            "Content-Type": "application/json",
        }

    def call(self, modelo, metodo, **kwargs):
        r = requests.post(
            f"{self.base}/json/2/{modelo}/{metodo}",
            headers=self.headers,
            json=kwargs,
            timeout=TIMEOUT,
        )
        if r.status_code >= 400:
            raise RuntimeError(f"Odoo {modelo}/{metodo} -> HTTP {r.status_code}: {r.text[:300]}")
        return r.json()


def semana_fechada(ref):
    """Segunda a domingo da última semana completa antes de `ref`."""
    segunda_desta = ref - dt.timedelta(days=ref.weekday())
    inicio = segunda_desta - dt.timedelta(days=7)
    return inicio, inicio + dt.timedelta(days=6)


def _d(data, fim=False):
    return f"{data.isoformat()} {'23:59:59' if fim else '00:00:00'}"


def _por_equipe(grupos, campo=None):
    saida = {}
    for g in grupos:
        tid = g["team_id"][0] if g.get("team_id") else None
        if tid in EQUIPES_SETIMA:
            saida[tid] = g.get(campo, 0.0) if campo else g.get("team_id_count", 0)
    return saida


def coletar(odoo, ini, fim):
    mes = ini.replace(day=1) if ini.day <= 7 else fim.replace(day=1)
    ano = fim.replace(month=1, day=1)

    novos_semana = _por_equipe(odoo.call(
        "crm.lead", "read_group",
        domain=[["create_date", ">=", _d(ini)], ["create_date", "<=", _d(fim, True)]],
        fields=["id"], groupby=["team_id"]))

    novos_mes = _por_equipe(odoo.call(
        "crm.lead", "read_group",
        domain=[["create_date", ">=", _d(mes)]], fields=["id"], groupby=["team_id"]))

    def ganhos(desde, ate=None):
        dom = [["date_closed", ">=", _d(desde)], ["stage_id.is_won", "=", True]]
        if ate:
            dom.append(["date_closed", "<=", _d(ate, True)])
        g = odoo.call("crm.lead", "read_group", domain=dom,
                      fields=["expected_revenue:sum"], groupby=["team_id"])
        return _por_equipe(g), _por_equipe(g, "expected_revenue")

    ganhos_semana_qtd, ganhos_semana_rs = ganhos(ini, fim)
    ganhos_mes_qtd, ganhos_mes_rs = ganhos(mes)
    _, ganhos_ano_rs = ganhos(ano)

    perdidos_semana = _por_equipe(odoo.call(
        "crm.lead", "read_group",
        domain=[["active", "=", False], ["probability", "=", 0],
                ["date_closed", ">=", _d(ini)], ["date_closed", "<=", _d(fim, True)]],
        fields=["id"], groupby=["team_id"]))

    pipe = odoo.call("crm.lead", "read_group",
                     domain=[["active", "=", True], ["probability", ">", 0], ["probability", "<", 100]],
                     fields=["expected_revenue:sum"], groupby=["team_id"])

    destaques = odoo.call(
        "crm.lead", "search_read",
        domain=[["stage_id.is_won", "=", True], ["team_id", "=", EQUIPE_RECEITA],
                ["date_closed", ">=", _d(ini)], ["date_closed", "<=", _d(fim, True)]],
        fields=["name", "partner_id", "expected_revenue"],
        order="expected_revenue desc", limit=5)

    return {
        "periodo": {"inicio": ini.isoformat(), "fim": fim.isoformat(),
                    "mes_desde": mes.isoformat(), "ano_desde": ano.isoformat()},
        "leads_novos_semana": novos_semana,
        "leads_novos_mes": novos_mes,
        "ganhos_semana_qtd": ganhos_semana_qtd,
        "ganhos_semana_rs": ganhos_semana_rs,
        "ganhos_mes_qtd": ganhos_mes_qtd,
        "ganhos_mes_rs": ganhos_mes_rs,
        "ganhos_ano_rs": ganhos_ano_rs,
        "perdidos_semana": perdidos_semana,
        "pipeline_aberto_qtd": _por_equipe(pipe),
        "pipeline_aberto_rs": _por_equipe(pipe, "expected_revenue"),
        "destaques": destaques,
    }


def brl(v):
    return "R$ " + f"{float(v or 0):,.2f}".replace(",", "¤").replace(".", ",").replace("¤", ".")


def _dm(iso):
    d = dt.date.fromisoformat(iso)
    return f"{d.day:02d}/{d.month:02d}"


def render(d):
    p = d["periodo"]
    total = lambda m: sum(m.values()) if m else 0
    l = [f"*Sétima · Relatório do board*", f"Semana de {_dm(p['inicio'])} a {_dm(p['fim'])}", ""]

    l.append(f"*Leads novos:* {total(d['leads_novos_semana'])} na semana "
             f"({total(d['leads_novos_mes'])} no mês)")
    for tid, nome in EQUIPES_SETIMA.items():
        n = d["leads_novos_semana"].get(tid, 0)
        if n:
            l.append(f"  · {nome}: {n}")

    l.append("")
    qtd_sem = total(d["ganhos_semana_qtd"])
    l.append(f"*Negócios ganhos:* {qtd_sem} na semana · "
             f"{brl(d['ganhos_semana_rs'].get(EQUIPE_RECEITA, 0))}")
    l.append(f"  · no mês: {total(d['ganhos_mes_qtd'])} negócios · "
             f"{brl(d['ganhos_mes_rs'].get(EQUIPE_RECEITA, 0))}")
    l.append(f"  · no ano: {brl(d['ganhos_ano_rs'].get(EQUIPE_RECEITA, 0))}")

    perdidos = total(d["perdidos_semana"])
    if perdidos:
        l.append(f"*Perdidos na semana:* {perdidos}")

    l.append("")
    l.append(f"*Pipeline aberto:* {d['pipeline_aberto_qtd'].get(EQUIPE_RECEITA, 0)} negócios · "
             f"{brl(d['pipeline_aberto_rs'].get(EQUIPE_RECEITA, 0))}")

    if d["destaques"]:
        l.append("")
        l.append("*Ganhos da semana:*")
        for n in d["destaques"]:
            cliente = n["partner_id"][1] if n.get("partner_id") else "sem cliente"
            l.append(f"  · {n['name']} — {cliente} — {brl(n['expected_revenue'])}")

    l.append("")
    l.append("_Fonte: Odoo, funil Pipeline Sétima. Valores em R$ só existem nesse "
             "funil; ABM e Inbound entram como contagem._")
    return "\n".join(l)


def main():
    ap = argparse.ArgumentParser(description="Relatório do board da Sétima (Odoo JSON-2).")
    ap.add_argument("--ref", help="Data de referência AAAA-MM-DD (padrão: hoje).")
    ap.add_argument("--json", action="store_true", help="Imprime os números em JSON.")
    a = ap.parse_args()

    ref = dt.date.fromisoformat(a.ref) if a.ref else dt.date.today()
    ini, fim = semana_fechada(ref)
    dados = coletar(Odoo(), ini, fim)
    texto = render(dados)
    if a.json:
        print(json.dumps({"dados": dados, "texto": texto}, ensure_ascii=False, indent=2))
    else:
        print(texto)


if __name__ == "__main__":
    main()
