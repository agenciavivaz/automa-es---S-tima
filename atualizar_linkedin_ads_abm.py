#!/usr/bin/env python3
"""
Relatório de empresas do LinkedIn (CSV do Campaign Manager) → sinais do ABM Sétima.

Uso (a partir da raiz do repositório):

    python atualizar_linkedin_ads_abm.py caminho/companies-export.csv            # simulação
    python atualizar_linkedin_ads_abm.py caminho/companies-export.csv --aplicar  # grava no Odoo

Para cada conta do ABM (crm.team 20, ativa, fora de Descartada/Cliente) o script
soma as páginas do LinkedIn listadas em "Nome no LinkedIn" (x_abm_linkedin_empresa,
separadas por ";") e grava UM sinal "li_ads_relatorio" (snapshot de 30 dias), no
mesmo padrão dos relatórios anteriores:

    Nível LinkedIn  Very Low +0 · Low +5 · Medium +10 · High +20 · Very High +25
                    (o mais alto entre as páginas da conta)
    Interações      engajamentos orgânicos + pagos: 1–9 → +5 · 10–29 → +10 · 30+ → +15
    Exposição       frequência de mídia da conta = impressões da JANELA DE 30 DIAS ÷ público estimado
                    na segmentação da campanha (x_abm_midia_publico, medido via Apollo × 1,76):
                    < 2× → +0 · 2–4× → +5 · ≥ 4× → +10 (acima de 8× é alerta de mídia, não muda o score).
                    Conta SEM público medido, ou fora do relatório demográfico, fica com exposição 0 —
                    decisão de 04/12/2026, que aposentou a regra antiga (impressões ÷ pessoas no comitê),
                    porque comitê pequeno inflava a exposição de conta fria (ex.: 120 impressões/pessoa).
                    As impressões da janela vêm de --demografico (export "Dados demográficos" do Campaign
                    Manager, bloco "Segmento do nome da empresa"), NÃO do export de empresas: este último
                    é acumulado desde o início das campanhas e inflaria a frequência (Scania 4,8× → 13,7×).
    Total           soma dos três, com teto de 30

O snapshot anterior da conta (li_ads_relatorio ativo) é desativado (x_ativo = False),
porque o relatório é uma foto da janela e não um evento acumulável. Contas que somam
0 ponto não recebem sinal. Nas contas com público medido, x_abm_midia_impressoes e
x_abm_midia_freq são atualizadas com os números deste relatório.

O score, a faixa, o tier e as automações (A2 engaja com 30, A4 avisa com 60, A13
expira o sinal em 30 dias) são do próprio Odoo: este script só grava sinais.
"""

import argparse
import csv
import datetime as dt
import logging
import os
import re
import sys
import unicodedata

from dotenv import load_dotenv

load_dotenv()
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger(__name__)

ABM_TEAM_ID = int(os.environ.get("ABM_TEAM_ID", "20"))
ESTAGIOS_FORA = [95, 96]  # Descartada e Cliente – expansão não recebem sinal
TETO = 30

NIVEL_PONTOS = {"very low": 0, "low": 5, "medium": 10, "high": 20, "very high": 25}
TIPO = "li_ads_relatorio"
ORIGEM = "linkedin_ads"


# ---------------------------------------------------------------------------
# Regras puras (testadas em tests/test_linkedin_ads_abm.py)
# ---------------------------------------------------------------------------

def norm_nome(valor):
    s = unicodedata.normalize("NFKD", valor or "").encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def inteiro(valor):
    v = (valor or "").strip().replace(".", "").replace(",", "")
    return int(v) if v.isdigit() else 0


def ler_csv(caminho):
    """Linhas do export de empresas, com os números já convertidos."""
    with open(caminho, newline="", encoding="utf-8-sig") as f:
        linhas = []
        for r in csv.DictReader(f):
            linhas.append({
                "nome": r["Company name"].strip(),
                "url": r["Company page URL"].strip(),
                "nivel": (r["Engagement level"] or "").strip().lower(),
                "imp_org": inteiro(r["Organic impressions"]),
                "eng_org": inteiro(r["Organic engagements"]),
                "imp_pago": inteiro(r["Paid impressions"]),
                "eng_pago": inteiro(r["Paid engagements"]),
                "cliques": inteiro(r["Paid clicks"]),
                "videos": inteiro(r["Paid video views"]),
            })
    return linhas


def pontos_nivel(nivel):
    return NIVEL_PONTOS.get((nivel or "").lower(), 0)


def pontos_interacoes(n):
    if n >= 30:
        return 15
    if n >= 10:
        return 10
    if n >= 1:
        return 5
    return 0


def ler_demografico(caminho):
    """Impressões por empresa na janela do relatório demográfico (bloco "Segmento do nome da empresa").

    O arquivo vem do Campaign Manager em UTF-16 separado por tabulação, com vários blocos empilhados;
    só o primeiro (empresas) interessa. Devolve {nome normalizado: impressões}.
    """
    with open(caminho, encoding="utf-16") as f:
        linhas = f.read().splitlines()
    por_nome, dentro = {}, False
    for linha in linhas:
        campos = [c.strip().strip('"') for c in linha.split("\t")]
        if campos and campos[0].startswith("Segmento do nome da empresa"):
            dentro = True
            continue
        if dentro:
            if not campos[0]:
                break
            por_nome[norm_nome(campos[0])] = inteiro(campos[1] if len(campos) > 1 else "")
    return por_nome


def pontos_exposicao(razao):
    if razao >= 4:
        return 10
    if razao >= 2:
        return 5
    return 0


def paginas_da_conta(conta):
    """Páginas do LinkedIn da conta: "Nome no LinkedIn" manda; senão, o nome da conta."""
    brutos = (conta.get("x_abm_linkedin_empresa") or "").split(";")
    chaves = [norm_nome(n) for n in brutos if norm_nome(n)] or [norm_nome(conta["name"])]
    return list(dict.fromkeys(chaves))


def agregar(conta, por_nome):
    """Soma as páginas do LinkedIn da conta. Devolve (agregado, páginas usadas)."""
    paginas = []
    for k in paginas_da_conta(conta):
        paginas.extend(por_nome.get(k, []))
    if not paginas:
        return None, []
    agg = {
        "imp": sum(p["imp_pago"] for p in paginas),
        "inter": sum(p["eng_org"] + p["eng_pago"] for p in paginas),
        "videos": sum(p["videos"] for p in paginas),
        "nivel": max((p["nivel"] for p in paginas), key=pontos_nivel),
    }
    return agg, [p["nome"] for p in paginas]


def estagio_id(conta):
    st = (conta or {}).get("stage_id")
    return st[0] if isinstance(st, (list, tuple)) and st else st


def impressoes_janela(conta, demografico):
    """Impressões da conta na janela do relatório demográfico, somando suas páginas do LinkedIn."""
    if not demografico:
        return None
    achadas = [demografico[k] for k in paginas_da_conta(conta) if k in demografico]
    return sum(achadas) if achadas else None


def frequencia_midia(conta, agg, demografico=None):
    """Frequência de mídia: impressões da janela de 30 dias ÷ público estimado na segmentação.

    Devolve None quando a conta não tem público medido (x_abm_midia_publico) ou não aparece no
    relatório demográfico — nos dois casos a exposição vale 0, porque não há denominador confiável.
    """
    publico = (conta or {}).get("x_abm_midia_publico") or 0
    if publico <= 0:
        return None
    imp = impressoes_janela(conta, demografico)
    if imp is None:
        return None
    return round(imp / publico, 1)


def avaliar(agg, comite, freq=None, imp_janela=None):
    """Pontuação do snapshot.

    freq = frequência de mídia da conta (impressões ÷ público estimado na segmentação). Sem público
    medido (freq None) a exposição é 0; `razao` segue calculada só para registro no log.
    """
    razao = round(agg["imp"] / max(comite, 1), 1)
    base = "frequencia" if freq is not None else "sem_medicao"
    pn, pi = pontos_nivel(agg["nivel"]), pontos_interacoes(agg["inter"])
    pe = pontos_exposicao(freq) if freq is not None else 0
    return {
        "razao": razao, "freq": freq, "base": base, "nivel": pn, "interacoes": pi, "exposicao": pe,
        "imp_janela": imp_janela, "total": min(pn + pi + pe, TETO),
    }


def detalhe(agg, av, comite, paginas):
    if av.get("base") == "frequencia":
        exposicao = ("Exposição: frequência de mídia %s× (%s impressões em 30 dias ÷ público estimado "
                     "na segmentação) (+%d)") % (av["freq"], av.get("imp_janela"), av["exposicao"])
    else:
        exposicao = "Exposição: 0 — conta sem público da segmentação medido (%d impressões)" % agg["imp"]
    texto = (
        "Nível LinkedIn: %s (+%d) · Interações: %d (+%d) · %s · Views de vídeo: %d · Total %d (teto %d)"
    ) % (agg["nivel"].title(), av["nivel"], agg["inter"], av["interacoes"], exposicao,
         agg["videos"], av["total"], TETO)
    if len(paginas) > 1:
        texto += " · Páginas somadas: " + ", ".join(paginas)
    return texto


def planejar(contas, linhas, hoje, demografico=None):
    """Decide sinais e exposição por conta. Devolve (itens, páginas do CSV sem conta)."""
    por_nome = {}
    for p in linhas:
        por_nome.setdefault(norm_nome(p["nome"]), []).append(p)
    usadas = set()
    itens = []
    for c in contas:
        comite = c.get("x_abm_comite_total") or 0
        agg, paginas = agregar(c, por_nome)
        usadas.update(norm_nome(n) for n in paginas)
        if not agg:
            itens.append({"conta": c, "agg": None, "av": None, "sinal": None, "exposicao": 0.0, "paginas": []})
            continue
        av = avaliar(agg, comite, frequencia_midia(c, agg, demografico), impressoes_janela(c, demografico))
        sinal = None
        if av["total"] > 0:
            sinal = {
                "x_name": "LinkedIn Ads 30 dias · relatório de %s" % hoje.isoformat(),
                "x_data": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d %H:%M:%S"),
                "x_lead_id": c["id"],
                "x_origem": ORIGEM,
                "x_tipo": TIPO,
                "x_pontos_custom": av["total"],
                "x_detalhe": detalhe(agg, av, comite, paginas),
                "x_ativo": True,
            }
        itens.append({"conta": c, "agg": agg, "av": av, "sinal": sinal, "exposicao": av["razao"],
                      "midia": {"x_abm_midia_impressoes": av["imp_janela"], "x_abm_midia_freq": av["freq"]}
                      if av["freq"] is not None else None, "paginas": paginas})
    sem_conta = [p["nome"] for p in linhas if norm_nome(p["nome"]) not in usadas]
    return itens, sem_conta


# ---------------------------------------------------------------------------
# Odoo
# ---------------------------------------------------------------------------

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("csv")
    ap.add_argument("--demografico", help="CSV 'Dados demográficos' do Campaign Manager (janela de 30 dias)")
    ap.add_argument("--periodo", default="", help='rótulo da janela do relatório, ex. "05/11–04/12/2026"')
    ap.add_argument("--aplicar", action="store_true", help="grava no Odoo (padrão: só simula)")
    args = ap.parse_args()

    url = os.environ.get("ODOO_URL", "").strip().rstrip("/")
    os.environ["ODOO_URL"] = re.sub(r"/odoo$", "", url)
    from odoo.client import cliente_operacional

    odoo = cliente_operacional(somente_leitura=not args.aplicar)
    contas = odoo.search_read(
        "crm.lead",
        [["team_id", "=", ABM_TEAM_ID], ["active", "=", True], ["stage_id", "not in", ESTAGIOS_FORA]],
        ["id", "name", "stage_id", "x_abm_linkedin_empresa", "x_abm_comite_total", "x_abm_score",
         "x_abm_midia_freq", "x_abm_midia_impressoes", "x_abm_midia_publico", "x_abm_midia_periodo"],
    )
    linhas = ler_csv(args.csv)
    demografico = ler_demografico(args.demografico) if args.demografico else None
    itens, sem_conta = planejar(contas, linhas, dt.date.today(), demografico)

    antigos = odoo.search_read(
        "x_abm_sinal",
        [["x_tipo", "=", TIPO], ["x_ativo", "=", True], ["x_lead_id", "in", [c["id"] for c in contas]]],
        ["id", "x_lead_id"],
    )
    log.info("%d contas ativas · %d páginas no CSV · %d sinal(is) novo(s) · %d snapshot(s) anterior(es) a desativar",
             len(contas), len(linhas), sum(1 for i in itens if i["sinal"]), len(antigos))
    for i in sorted(itens, key=lambda i: -(i["av"] or {"total": -1})["total"]):
        av = i["av"]
        log.info("%-38s %s", i["conta"]["name"],
                 "sem dados no relatório (exposição 0)" if not av else
                 "+%d  (nível %d · interações %d · exposição %d, %s)" % (
                     av["total"], av["nivel"], av["interacoes"], av["exposicao"],
                     "frequência %.1f×" % av["freq"] if av["base"] == "frequencia"
                     else "sem público medido, exposição 0"))
    if sem_conta:
        log.info("Páginas do CSV sem conta no ABM (ignoradas): %s", ", ".join(sem_conta))

    if not args.aplicar:
        log.info("SIMULAÇÃO: nada gravado. Use --aplicar para gravar.")
        return
    if antigos:
        odoo.write("x_abm_sinal", [a["id"] for a in antigos], {"x_ativo": False})
    novos = [i["sinal"] for i in itens if i["sinal"]]
    if novos:
        odoo.create("x_abm_sinal", novos)
    medidas = 0
    for i in itens:
        if not i.get("midia"):
            continue
        valores = dict(i["midia"])
        if args.periodo:
            valores["x_abm_midia_periodo"] = "LinkedIn Ads %s · público Apollo × 1,76" % args.periodo
        odoo.write("crm.lead", [i["conta"]["id"]], valores)
        medidas += 1
    log.info("Gravado: %d sinal(is) novos, %d antigos desativados, %d conta(s) com mídia atualizada.",
             len(novos), len(antigos), medidas)


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception:
        log.exception("Falha ao atualizar o LinkedIn Ads no ABM")
        sys.exit(1)
