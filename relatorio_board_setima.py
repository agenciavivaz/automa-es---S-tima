#!/usr/bin/env python3
"""
Relatório semanal do board da Sétima — números do Odoo CRM.

Fase 1 do agente do board (ver AGENTE_BOARD_SETIMA.md). Calcula o relatório
e imprime o texto pronto para o WhatsApp. Esta é a implementação de
REFERÊNCIA: o bloco JavaScript da automação do DataCrazy
(datacrazy/bloco_js_relatorio_board.js) reproduz exatamente estas mesmas
contas, e as duas saídas têm de bater.

Acesso ao Odoo por JSON-2 (Odoo 19), que é o único caminho disponível aqui:
    POST {base}/json/2/<modelo>/<metodo>
    Authorization: Bearer <ODOO_API_KEY>
    X-Odoo-Database: <ODOO_DB>
Sem login/sessão — por isso ODOO_USER não é necessário e o DataCrazy
consegue chamar o Odoo direto, sem middleware.

REGRA DE OURO DO RELATÓRIO: expected_revenue só está preenchido no funil
Pipeline Sétima (team 4). Nas equipes ABM Setima (20), Inbound Sétima (16),
Inbound BrandSpot (17) e ABM BrandSpot (22) o campo é zero — reportar valor
nesses funis mostraria R$ 0 e pareceria queda. Eles entram como CONTAGEM.

Uso:
    python3 relatorio_board_setima.py                 # últimos 7 dias
    python3 relatorio_board_setima.py --dias 30
    python3 relatorio_board_setima.py --desde 2026-11-01 --ate 2026-11-30
    python3 relatorio_board_setima.py --json           # números crus
    python3 relatorio_board_setima.py --template       # versão curta (fora da janela de 24h)
"""

import argparse
import json
import os
import urllib.error
import urllib.request
from datetime import date, datetime, timedelta

try:
    from dotenv import load_dotenv

    load_dotenv()
except ImportError:  # dotenv é opcional: no DataCrazy/Actions as vars já vêm do ambiente
    pass

# ---------------------------------------------------------------------------
# Equipes (crm.team)
# ---------------------------------------------------------------------------
TEAM_PIPELINE_SETIMA = 4   # único com expected_revenue preenchido
TEAM_INBOUND_SETIMA = 16
TEAM_INBOUND_BRANDSPOT = 17
TEAM_ABM_SETIMA = 20
TEAM_ABM_BRANDSPOT = 22

# mail.activity.type dos toques de cadência do ABM Sétima
TIPOS_TOQUE_ABM = [25, 26, 27, 28, 29, 30]
# mail.activity.type das rotinas semanais que carregam os alertas
# "[Comitê] ..." e "[Oportunidade] ..." gerados pelo sync com o Apollo
TIPOS_ROTINA_SEMANAL = [34, 51]
PREFIXOS_ALERTA = ("[Comitê]", "[Comite]", "[Oportunidade]")


# ---------------------------------------------------------------------------
# Cliente Odoo JSON-2
# ---------------------------------------------------------------------------
class Odoo:
    def __init__(self):
        base = os.environ["ODOO_URL"].rstrip("/")
        if base.endswith("/odoo"):  # ODOO_URL do ambiente traz /odoo no fim
            base = base[: -len("/odoo")]
        self.base = base
        self.db = os.environ["ODOO_DB"]
        self.key = os.environ["ODOO_API_KEY"]

    def call(self, modelo, metodo, **kwargs):
        req = urllib.request.Request(
            f"{self.base}/json/2/{modelo}/{metodo}",
            data=json.dumps(kwargs).encode(),
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {self.key}",
                "X-Odoo-Database": self.db,
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=90) as resp:
                return json.loads(resp.read())
        except urllib.error.HTTPError as exc:
            corpo = exc.read().decode("utf-8", "replace")[:500]
            raise RuntimeError(f"Odoo {modelo}.{metodo} falhou ({exc.code}): {corpo}") from exc

    def contar(self, modelo, domain):
        return self.call(modelo, "search_count", domain=domain)

    def agrupar(self, modelo, domain, groupby, soma=None):
        fields = [f"{soma}:sum"] if soma else []
        linhas = self.call(modelo, "read_group", domain=domain, fields=fields, groupby=[groupby])
        saida = []
        for linha in linhas:
            rotulo = linha.get(groupby)
            if isinstance(rotulo, list):  # many2one vem como [id, nome]
                rotulo = rotulo[1]
            elif rotulo is False:
                rotulo = "(sem)"
            saida.append(
                {
                    "rotulo": rotulo,
                    "qtd": linha.get(f"{groupby}_count", 0),
                    "valor": linha.get(soma) or 0.0 if soma else 0.0,
                }
            )
        return saida


# ---------------------------------------------------------------------------
# Coleta
# ---------------------------------------------------------------------------
def coletar(odoo, desde, ate):
    """desde/ate são date; a janela é [desde, ate) em data de fechamento/criação."""
    d_ini, d_fim = desde.isoformat(), ate.isoformat()
    dt_ini, dt_fim = f"{d_ini} 00:00:00", f"{d_fim} 00:00:00"

    # --- dinheiro: só Pipeline Sétima -------------------------------------
    aberto = odoo.agrupar(
        "crm.lead",
        [
            ["team_id", "=", TEAM_PIPELINE_SETIMA],
            ["active", "=", True],
            ["stage_id.is_won", "=", False],
        ],
        "stage_id",
        soma="expected_revenue",
    )
    ganhos = odoo.agrupar(
        "crm.lead",
        [
            ["team_id", "=", TEAM_PIPELINE_SETIMA],
            ["stage_id.is_won", "=", True],
            ["date_closed", ">=", dt_ini],
            ["date_closed", "<", dt_fim],
        ],
        "team_id",
        soma="expected_revenue",
    )
    perdidos = odoo.agrupar(
        "crm.lead",
        [
            ["team_id", "=", TEAM_PIPELINE_SETIMA],
            ["active", "=", False],
            ["date_closed", ">=", dt_ini],
            ["date_closed", "<", dt_fim],
        ],
        "lost_reason_id",
        soma="expected_revenue",
    )

    # --- entrada de demanda: contagem por equipe --------------------------
    novos = odoo.agrupar(
        "crm.lead",
        [["create_date", ">=", dt_ini], ["create_date", "<", dt_fim]],
        "team_id",
    )

    # --- ABM Sétima: volume, nunca valor ----------------------------------
    abm_estagios = odoo.agrupar(
        "crm.lead",
        [["team_id", "=", TEAM_ABM_SETIMA], ["active", "=", True]],
        "stage_id",
    )
    toques = odoo.agrupar(
        "mail.activity",
        [["res_model", "=", "crm.lead"], ["activity_type_id", "in", TIPOS_TOQUE_ABM]],
        "activity_type_id",
    )
    toques_atrasados = odoo.contar(
        "mail.activity",
        [
            ["res_model", "=", "crm.lead"],
            ["activity_type_id", "in", TIPOS_TOQUE_ABM],
            ["date_deadline", "<", date.today().isoformat()],
        ],
    )
    sinais = odoo.agrupar(
        "x_abm_sinal",
        [["x_data", ">=", dt_ini], ["x_data", "<", dt_fim]],
        "x_tipo",
        soma="x_pontos",
    )

    # --- alertas [Comitê] / [Oportunidade] pendentes -----------------------
    alertas = odoo.call(
        "mail.activity",
        "search_read",
        domain=[["activity_type_id", "in", TIPOS_ROTINA_SEMANAL]],
        fields=["summary", "date_deadline", "res_name", "user_id"],
        limit=200,
    )
    alertas = [
        {
            "resumo": a["summary"],
            "conta": a.get("res_name") or "",
            "prazo": a.get("date_deadline") or "",
            "responsavel": (a["user_id"] or [0, ""])[1] if a.get("user_id") else "",
            "tipo": "comite" if a["summary"].startswith(("[Comitê]", "[Comite]")) else "oportunidade",
        }
        for a in alertas
        if a.get("summary", "").startswith(PREFIXOS_ALERTA)
    ]
    alertas.sort(key=lambda a: a["prazo"])

    return {
        "janela": {"desde": d_ini, "ate": d_fim, "gerado_em": datetime.now().isoformat(timespec="seconds")},
        "pipeline_setima": {
            "aberto": aberto,
            "aberto_qtd": sum(l["qtd"] for l in aberto),
            "aberto_valor": sum(l["valor"] for l in aberto),
            "ganhos_qtd": sum(l["qtd"] for l in ganhos),
            "ganhos_valor": sum(l["valor"] for l in ganhos),
            "perdidos": perdidos,
            "perdidos_qtd": sum(l["qtd"] for l in perdidos),
            "perdidos_valor": sum(l["valor"] for l in perdidos),
        },
        "novos_por_equipe": novos,
        "abm_setima": {
            "estagios": abm_estagios,
            "contas_ativas": sum(l["qtd"] for l in abm_estagios),
            "toques_pendentes": sum(l["qtd"] for l in toques),
            "toques_por_tipo": toques,
            "toques_atrasados": toques_atrasados,
            "sinais_qtd": sum(l["qtd"] for l in sinais),
            "sinais_pontos": sum(l["valor"] for l in sinais),
        },
        "alertas": alertas,
    }


# ---------------------------------------------------------------------------
# Formatação
# ---------------------------------------------------------------------------
def brl(valor):
    inteiro = f"{round(valor):,}".replace(",", ".")
    return f"R$ {inteiro}"


def dia(iso):
    a, m, d = iso.split("-")
    return f"{d}/{m}"


def nome_equipe(rotulo):
    return rotulo


def formatar(dados):
    j, p, abm = dados["janela"], dados["pipeline_setima"], dados["abm_setima"]
    fim_exibicao = (date.fromisoformat(j["ate"]) - timedelta(days=1)).isoformat()
    L = [f"📊 *Sétima · {dia(j['desde'])} a {dia(fim_exibicao)}*", ""]

    L.append("*Dinheiro — Pipeline Sétima*")
    L.append(f"• Ganhos: {p['ganhos_qtd']} negócios · {brl(p['ganhos_valor'])}")
    L.append(f"• Perdidos: {p['perdidos_qtd']} · {brl(p['perdidos_valor'])}")
    if p["perdidos"]:
        maior = max(p["perdidos"], key=lambda l: l["valor"])
        if maior["valor"] > 0:
            L.append(f"  maior motivo: {maior['rotulo']} ({maior['qtd']} · {brl(maior['valor'])})")
    L.append(f"• Em aberto: {p['aberto_qtd']} negócios · {brl(p['aberto_valor'])}")
    for linha in sorted(p["aberto"], key=lambda l: -l["valor"]):
        if linha["valor"] > 0:
            L.append(f"  {linha['rotulo']}: {linha['qtd']} · {brl(linha['valor'])}")

    L.append("")
    L.append("*Entrada de demanda (contagem)*")
    for linha in sorted(dados["novos_por_equipe"], key=lambda l: -l["qtd"]):
        L.append(f"• {nome_equipe(linha['rotulo'])}: {linha['qtd']}")

    L.append("")
    L.append("*ABM Sétima*")
    estagios = ", ".join(
        f"{l['rotulo']} {l['qtd']}" for l in abm["estagios"] if l["qtd"]
    )
    L.append(f"• Contas ativas: {abm['contas_ativas']} — {estagios}")
    atraso = f" ({abm['toques_atrasados']} atrasados)" if abm["toques_atrasados"] else ""
    L.append(f"• Toques pendentes: {abm['toques_pendentes']}{atraso}")
    L.append(f"• Sinais na semana: {abm['sinais_qtd']} (+{round(abm['sinais_pontos'])} pts)")

    if dados["alertas"]:
        comite = [a for a in dados["alertas"] if a["tipo"] == "comite"]
        oport = [a for a in dados["alertas"] if a["tipo"] == "oportunidade"]
        L.append("")
        L.append(f"*Alertas abertos: {len(dados['alertas'])}*")
        L.append(f"• Comitê (mudança de liderança): {len(comite)}")
        L.append(f"• Oportunidade (pessoa nova na conta): {len(oport)}")
        for a in dados["alertas"][:5]:
            conta = f" — {a['conta']}" if a["conta"] else ""
            L.append(f"  {dia(a['prazo'])} {a['resumo']}{conta}")
        if len(dados["alertas"]) > 5:
            L.append(f"  … e outros {len(dados['alertas']) - 5}")

    L.append("")
    L.append("_Valor só existe no Pipeline Sétima; os outros funis entram como contagem._")
    return "\n".join(L)


def formatar_template(dados):
    """Versão de 4 parâmetros, para o template aprovado na Meta.

    Fora da janela de 24h do WhatsApp só sai template, e parâmetro de template
    NÃO aceita quebra de linha — por isso cada número vira um parâmetro de uma
    linha, e o texto convida a responder para abrir a janela e receber o
    relatório inteiro.
    """
    p, abm = dados["pipeline_setima"], dados["abm_setima"]
    return json.dumps(
        {
            "1": f"{dia(dados['janela']['desde'])} a {dia((date.fromisoformat(dados['janela']['ate']) - timedelta(days=1)).isoformat())}",
            "2": f"{p['ganhos_qtd']} ganhos · {brl(p['ganhos_valor'])}",
            "3": f"{p['aberto_qtd']} em aberto · {brl(p['aberto_valor'])}",
            "4": f"{abm['contas_ativas']} contas ABM · {len(dados['alertas'])} alertas",
        },
        ensure_ascii=False,
        indent=2,
    )


# ---------------------------------------------------------------------------
def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--dias", type=int, default=7, help="tamanho da janela (padrão 7)")
    ap.add_argument("--desde", help="início AAAA-MM-DD (sobrepõe --dias)")
    ap.add_argument("--ate", help="fim AAAA-MM-DD, inclusivo")
    ap.add_argument("--json", action="store_true", help="imprime os números crus")
    ap.add_argument("--template", action="store_true", help="imprime os parâmetros do template")
    args = ap.parse_args()

    ate = date.fromisoformat(args.ate) + timedelta(days=1) if args.ate else date.today() + timedelta(days=1)
    desde = date.fromisoformat(args.desde) if args.desde else ate - timedelta(days=args.dias + 1) + timedelta(days=1)

    dados = coletar(Odoo(), desde, ate)
    if args.json:
        print(json.dumps(dados, ensure_ascii=False, indent=2))
    elif args.template:
        print(formatar_template(dados))
    else:
        print(formatar(dados))


if __name__ == "__main__":
    main()
