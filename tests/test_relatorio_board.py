"""Testes do relatório do board — formatação, sem rede."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import json

from relatorio_board_setima import brl, dia, formatar, formatar_template

DADOS = {
    "janela": {"desde": "2026-11-26", "ate": "2026-12-03", "gerado_em": "2026-12-02T18:00:00"},
    "pipeline_setima": {
        "aberto": [
            {"rotulo": "Proposta", "qtd": 6, "valor": 675641.14},
            {"rotulo": "Fechamento", "qtd": 8, "valor": 658348.75},
            {"rotulo": "Qualificação", "qtd": 2, "valor": 0.0},
        ],
        "aberto_qtd": 16,
        "aberto_valor": 1333989.89,
        "ganhos_qtd": 17,
        "ganhos_valor": 2370820.30,
        "perdidos": [
            {"rotulo": "Optou por outra empresa", "qtd": 3, "valor": 210950.0},
            {"rotulo": "(sem)", "qtd": 4, "valor": 0.0},
        ],
        "perdidos_qtd": 7,
        "perdidos_valor": 210950.0,
    },
    "novos_por_equipe": [
        {"rotulo": "Pipeline Sétima", "qtd": 12, "valor": 0.0},
        {"rotulo": "ABM Setima", "qtd": 36, "valor": 0.0},
    ],
    "abm_setima": {
        "estagios": [
            {"rotulo": "Alvo", "qtd": 30, "valor": 0.0},
            {"rotulo": "Em cadência", "qtd": 2, "valor": 0.0},
            {"rotulo": "Nutrição", "qtd": 0, "valor": 0.0},
        ],
        "contas_ativas": 32,
        "toques_pendentes": 18,
        "toques_por_tipo": [],
        "toques_atrasados": 3,
        "sinais_qtd": 12,
        "sinais_pontos": 30.0,
    },
    "alertas": [
        {"resumo": "[Comitê] Influenciador-chave saiu – X", "conta": "Ford Brasil", "prazo": "2026-11-10", "responsavel": "Diego", "tipo": "comite"},
        {"resumo": "[Oportunidade] Y chegou à conta", "conta": "John Deere", "prazo": "2026-11-24", "responsavel": "Diego", "tipo": "oportunidade"},
    ],
}


def test_brl_usa_ponto_de_milhar_e_arredonda():
    assert brl(2370820.30) == "R$ 2.370.820"
    assert brl(0) == "R$ 0"
    assert brl(999.6) == "R$ 1.000"


def test_dia_vira_dia_mes():
    assert dia("2026-11-26") == "26/11"


def test_relatorio_mostra_valor_so_do_pipeline_setima():
    texto = formatar(DADOS)
    # o bloco de dinheiro é explicitamente do Pipeline Sétima
    assert "*Dinheiro — Pipeline Sétima*" in texto
    assert "17 negócios · R$ 2.370.820" in texto
    # nenhum valor em reais aparece ao lado das equipes de contagem
    linha_abm = [l for l in texto.splitlines() if "ABM Setima:" in l][0]
    assert "R$" not in linha_abm
    # e o rodapé avisa o board por que os outros funis não têm valor
    assert "Valor só existe no Pipeline Sétima" in texto


def test_relatorio_omite_estagio_sem_valor_e_sem_conta_vazia():
    texto = formatar(DADOS)
    assert "Qualificação" not in texto  # estágio com valor zero não polui
    assert "Nutrição" not in texto      # estágio ABM com zero conta não aparece


def test_janela_exibida_e_inclusiva():
    # a janela interna é [desde, ate), mas o board lê o último dia real
    assert "26/11 a 02/12" in formatar(DADOS)


def test_alertas_separam_comite_de_oportunidade():
    texto = formatar(DADOS)
    assert "*Alertas abertos: 2*" in texto
    assert "Comitê (mudança de liderança): 1" in texto
    assert "Oportunidade (pessoa nova na conta): 1" in texto


def test_template_tem_um_numero_por_parametro_sem_quebra_de_linha():
    params = json.loads(formatar_template(DADOS))
    assert set(params) == {"1", "2", "3", "4"}
    for valor in params.values():
        assert "\n" not in valor  # parâmetro de template da Meta não aceita quebra
        assert valor.strip()
