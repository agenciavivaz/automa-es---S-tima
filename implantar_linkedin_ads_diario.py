#!/usr/bin/env python3
"""
Implanta/atualiza no Odoo o ir.cron "ABM · LinkedIn Ads → Mídia e sinais (diário)" com o código de
odoo_server_actions/abm_linkedin_ads_diario.py.

    python implantar_linkedin_ads_diario.py                 # atualiza o código do cron
    python implantar_linkedin_ads_diario.py --simular       # liga o modo simulação e roda agora (só escreve x_resultado)
    python implantar_linkedin_ads_diario.py --rodar         # desliga a simulação e roda agora

O cenário do Make "LinkedIn Ads Sétima → Odoo (ABM diário)" grava um lote por dia em x_abm_li_carga;
o cron roda de hora em hora e processa o lote mais novo ainda pendente.
"""
import argparse
import os
import pathlib
import re
import sys

from dotenv import load_dotenv

load_dotenv()
NOME = "ABM · LinkedIn Ads → Mídia e sinais (diário)"
CODIGO = pathlib.Path(__file__).resolve().parent / "odoo_server_actions" / "abm_linkedin_ads_diario.py"


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--simular", action="store_true")
    ap.add_argument("--rodar", action="store_true")
    args = ap.parse_args()
    os.environ["ODOO_URL"] = re.sub(r"/odoo$", "", os.environ.get("ODOO_URL", "").strip().rstrip("/"))
    from odoo.client import cliente_operacional

    odoo = cliente_operacional(somente_leitura=False)
    model_id = odoo.search("ir.model", [["model", "=", "x_abm_li_carga"]])[0]
    vals = {"name": NOME, "model_id": model_id, "state": "code", "code": CODIGO.read_text(encoding="utf-8"),
            "interval_number": 1, "interval_type": "hours", "active": True}
    ids = odoo.search("ir.cron", [["name", "=", NOME]])
    if ids:
        odoo.write("ir.cron", ids, vals)
        cron_id = ids[0]
    else:
        cron_id = odoo.create("ir.cron", [vals])
        cron_id = cron_id[0] if isinstance(cron_id, list) else cron_id
    print("cron", cron_id, "atualizado")
    if args.simular or args.rodar:
        odoo.call("ir.config_parameter", "set_param", {"key": "abm.li_diario.simular", "value": "1" if args.simular else "0"})
        odoo.call("ir.cron", "method_direct_trigger", {"ids": [cron_id]})
        ult = odoo.search_read("x_abm_li_carga", [["x_tipo", "=", "lote"]], ["x_name", "x_processado", "x_resultado"],
                               limit=1, order="id desc")
        for r in ult:
            print(r["x_name"], "processado" if r["x_processado"] else "pendente")
            print(r["x_resultado"])


if __name__ == "__main__":
    sys.exit(main())
