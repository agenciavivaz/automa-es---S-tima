"""Carrega a mídia paga (Meta Ads) no modelo x_vivaz_inb_midia do Odoo.

Fonte: `inbound_v2/dados/midia_meta.json` — recorte diário por campanha, coletado da
Graph API do Meta pelo conector Meta Ads. A carga é um *upsert* por `x_name`
("<id da campanha>|<data>"), então rodar duas vezes não duplica nada.

    python inbound_v2/scripts/carregar_midia.py            # plano (não escreve)
    python inbound_v2/scripts/carregar_midia.py --aplicar  # grava no Odoo

Enquanto a automação não existe, o fluxo é: atualizar o JSON (nova coleta) e rodar de novo.
O dashboard lê só este modelo; o CRM continua sendo lido ao vivo.
"""

import argparse
import json
import os
import sys

RAIZ = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if RAIZ not in sys.path:
    sys.path.insert(0, RAIZ)

from inbound_v2.scripts.conexao import cliente  # noqa: E402

MODELO = "x_vivaz_inb_midia"
ARQUIVO = os.path.join(RAIZ, "inbound_v2", "dados", "midia_meta.json")
CAMPOS = {
    "x_data": "data",
    "x_campanha": "campanha",
    "x_campanha_id": "campanha_id",
    "x_frente": "frente",
    "x_investimento": "investimento",
    "x_impressoes": "impressoes",
    "x_alcance": "alcance",
    "x_cliques": "cliques",
    "x_cliques_link": "cliques_link",
    "x_lpv": "lpv",
    "x_leads_plataforma": "leads_meta",
}
LOTE = 200


def linhas(origem=ARQUIVO):
    with open(origem, encoding="utf-8") as fh:
        doc = json.load(fh)
    saida = []
    for r in doc["dados"]:
        vals = {odoo: r[chave] for odoo, chave in CAMPOS.items()}
        vals["x_name"] = f"{r['campanha_id']}|{r['data']}"
        vals["x_plataforma"] = "Meta Ads"
        saida.append(vals)
    return doc["meta"], saida


def iguais(atual, novo):
    for k, v in novo.items():
        a = atual.get(k)
        if isinstance(v, float):
            if abs((a or 0.0) - v) > 0.005:
                return False
        elif (a or ("" if isinstance(v, str) else 0)) != v:
            return False
    return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--aplicar", action="store_true", help="grava no Odoo (sem isto, só mostra o plano)")
    ap.add_argument("--arquivo", default=ARQUIVO)
    args = ap.parse_args()

    meta, novas = linhas(args.arquivo)
    print(f"Fonte: {meta['fonte']} · conta {meta['conta']}")
    print(f"Período {meta['periodo']['de']} → {meta['periodo']['ate']} · {len(novas)} linhas no arquivo")

    cli = cliente(somente_leitura=not args.aplicar)
    atuais = cli.search_read_all(MODELO, [], ["x_name", *CAMPOS.keys(), "x_plataforma"])
    por_chave = {r["x_name"]: r for r in atuais}
    print(f"Já no Odoo: {len(atuais)} linhas")

    criar, atualizar = [], []
    for vals in novas:
        atual = por_chave.get(vals["x_name"])
        if atual is None:
            criar.append(vals)
        elif not iguais(atual, vals):
            atualizar.append((atual["id"], vals))
    sobrando = [r["id"] for chave, r in por_chave.items() if chave not in {v["x_name"] for v in novas}]

    print(f"Plano: criar {len(criar)} · atualizar {len(atualizar)} · sem mudança "
          f"{len(novas) - len(criar) - len(atualizar)} · no Odoo e fora do arquivo {len(sobrando)}")
    if not args.aplicar:
        print("Nada foi gravado (rode com --aplicar).")
        return 0

    for i in range(0, len(criar), LOTE):
        cli.create(MODELO, criar[i:i + LOTE])
        print(f"  criadas {min(i + LOTE, len(criar))}/{len(criar)}")
    for rid, vals in atualizar:
        cli.write(MODELO, [rid], {k: v for k, v in vals.items() if k != "x_name"})
    if atualizar:
        print(f"  atualizadas {len(atualizar)}")
    total = cli.search_count(MODELO, [])
    print(f"Fim: {total} linhas em {MODELO}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
