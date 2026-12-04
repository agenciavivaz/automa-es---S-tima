#!/usr/bin/env python3
"""
Mídia do ABM Sétima a partir dos exports do Campaign Manager (carga manual).

Uso (a partir da raiz do repositório):

    python atualizar_midia_campaign_manager.py --demografico demo.csv --empresas companies-export.csv \
        --inicio 2026-11-05 --fim 2026-12-04            # simulação
    ... --aplicar                                        # grava no Odoo

Complementa atualizar_midia_abm.py, que lê a planilha do Make. Aqui a fonte são os dois exports que
se tira à mão do Campaign Manager quando a ponte Sheets → Odoo não rodou:

    --demografico  "Dados demográficos" (UTF-16, separado por tabulação). Traz a JANELA fechada do
                   relatório por empresa, cargo, nível de experiência e função. É a fonte das
                   impressões, porque é o único export com janela definida.
    --empresas     "companies-export" do Campaign Manager. Serve só para a URL da página de cada
                   empresa (identificador estável da linha); seus números são ACUMULADOS desde o
                   início das campanhas e por isso não entram aqui.

Grava dois modelos lidos pelo painel (seção "Mídia"), sempre por upsert na chave x_name:

    x_abm_midia_empresa    uma linha por período × empresa — SÓ empresas casadas com conta do ABM
                           Sétima (crm.team 20); o resto do relatório (educação, BrandSpot) é ignorado
    x_abm_midia_segmento   uma linha por período × frente × dimensão × valor (cargo, senioridade, função)
"""

import argparse
import logging
import os
import re
import sys
import unicodedata

from dotenv import load_dotenv

from atualizar_linkedin_ads_abm import ABM_TEAM_ID, inteiro, norm_nome, paginas_da_conta

load_dotenv()
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger(__name__)

FRENTE = "comite"
# Bloco do CSV demográfico → dimensão gravada em x_abm_midia_segmento.
BLOCOS = {
    "Segmento do cargo": "cargo",
    "Segmento do nível de experiência": "senioridade",
    "Segmento da função": "funcao",
    "Segmento do nome da empresa": "empresa",
}


def slug(valor):
    s = unicodedata.normalize("NFKD", valor or "").encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


def ler_blocos(caminho):
    """Blocos do export demográfico: {dimensão: [(valor, impressões, cliques)]}."""
    with open(caminho, encoding="utf-16") as f:
        linhas = f.read().splitlines()
    blocos, atual = {}, None
    for linha in linhas:
        campos = [c.strip().strip('"') for c in linha.split("\t")]
        cabecalho = BLOCOS.get(campos[0]) if campos else None
        if cabecalho:
            atual = cabecalho
            blocos[atual] = []
            continue
        if atual:
            if not campos[0]:
                atual = None
                continue
            blocos[atual].append((campos[0], inteiro(campos[1] if len(campos) > 1 else ""),
                                  inteiro(campos[3] if len(campos) > 3 else "")))
    return blocos


def ler_urls(caminho):
    """nome normalizado → URL da página do LinkedIn, do export de empresas."""
    import csv
    with open(caminho, newline="", encoding="utf-8-sig") as f:
        return {norm_nome(r["Company name"]): r["Company page URL"].strip() for r in csv.DictReader(f)}


def linhas_empresa(blocos, urls, idx, ini, fim):
    """Só empresas que casam com uma conta do ABM Sétima."""
    out = []
    for nome, imp, cliques in blocos.get("empresa", []):
        lead = idx.get(norm_nome(nome))
        if not lead:
            continue
        urn = urls.get(norm_nome(nome)) or slug(nome)
        out.append({
            "x_name": f"{ini}|{urn}", "x_periodo_inicio": ini, "x_periodo_fim": fim,
            "x_empresa_urn": urn, "x_empresa": nome,
            "x_impressoes": imp, "x_cliques": cliques, "x_lead_id": lead,
        })
    return out


def linhas_segmento(blocos, ini, fim):
    out = []
    for dimensao in ("cargo", "senioridade", "funcao"):
        for valor, imp, cliques in blocos.get(dimensao, []):
            out.append({
                "x_name": f"{ini}|{fim}|{FRENTE}|{dimensao}|{slug(valor)}",
                "x_periodo_inicio": ini, "x_periodo_fim": fim, "x_frente": FRENTE,
                "x_dimensao": dimensao, "x_valor_id": slug(valor), "x_valor": valor,
                "x_impressoes": imp, "x_cliques": cliques,
            })
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--demografico", required=True)
    ap.add_argument("--empresas", help="companies-export, só para a URL da página")
    ap.add_argument("--inicio", required=True, help="AAAA-MM-DD")
    ap.add_argument("--fim", required=True, help="AAAA-MM-DD")
    ap.add_argument("--aplicar", action="store_true", help="grava no Odoo (padrão: só simula)")
    args = ap.parse_args()

    url = os.environ.get("ODOO_URL", "").strip().rstrip("/")
    os.environ["ODOO_URL"] = re.sub(r"/odoo$", "", url)
    from atualizar_midia_abm import indice_contas, upsert
    from odoo.client import cliente_operacional

    odoo = cliente_operacional(somente_leitura=not args.aplicar)
    contas = odoo.search_read("crm.lead", [["team_id", "=", ABM_TEAM_ID], ["active", "=", True]],
                              ["id", "name", "x_abm_linkedin_empresa"])
    blocos = ler_blocos(args.demografico)
    urls = ler_urls(args.empresas) if args.empresas else {}
    empresas = linhas_empresa(blocos, urls, indice_contas(contas), args.inicio, args.fim)
    segmentos = linhas_segmento(blocos, args.inicio, args.fim)

    log.info("%s a %s · %d empresa(s) do ABM de %d no relatório · %d linha(s) de público",
             args.inicio, args.fim, len(empresas), len(blocos.get("empresa", [])), len(segmentos))
    for e in sorted(empresas, key=lambda e: -e["x_impressoes"]):
        log.info("  %-34s %6d impressões · %d clique(s)", e["x_empresa"][:34], e["x_impressoes"], e["x_cliques"])
    for d in ("cargo", "senioridade", "funcao"):
        n = sum(1 for s in segmentos if s["x_dimensao"] == d)
        log.info("  público %-12s %d valor(es)", d, n)

    nov_e, vel_e = upsert(odoo, "x_abm_midia_empresa", empresas, args.aplicar)
    nov_s, vel_s = upsert(odoo, "x_abm_midia_segmento", segmentos, args.aplicar)
    if not args.aplicar:
        log.info("SIMULAÇÃO: nada gravado (%d+%d novas, %d+%d atualizações). Use --aplicar.",
                 nov_e, nov_s, vel_e, vel_s)
        return
    log.info("Gravado: empresas %d nova(s)/%d atualizada(s) · público %d nova(s)/%d atualizada(s)",
             nov_e, vel_e, nov_s, vel_s)


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception:
        log.exception("Falha ao atualizar a mídia do ABM")
        sys.exit(1)
