"""Regras do relatório LinkedIn Ads → sinais do ABM. Nenhum teste toca rede."""

import datetime as dt

import pytest

import atualizar_linkedin_ads_abm as li


def pagina(nome, nivel="very low", imp_org=0, eng_org=0, imp_pago=0, eng_pago=0, videos=0):
    return {"nome": nome, "url": "", "nivel": nivel, "imp_org": imp_org, "eng_org": eng_org,
            "imp_pago": imp_pago, "eng_pago": eng_pago, "cliques": 0, "videos": videos}


def conta(id_, nome, comite, linkedin=""):
    return {"id": id_, "name": nome, "x_abm_comite_total": comite, "x_abm_linkedin_empresa": linkedin}


@pytest.mark.parametrize("n,esperado", [(0, 0), (3, 5), (9, 5), (10, 10), (27, 10), (43, 15), (83, 15)])
def test_pontos_interacoes_batem_com_o_historico(n, esperado):
    assert li.pontos_interacoes(n) == esperado


@pytest.mark.parametrize("razao,esperado", [(0.3, 0), (1.7, 0), (2.0, 5), (3.9, 5), (4.0, 10), (147.9, 10)])
def test_pontos_exposicao_batem_com_o_historico(razao, esperado):
    assert li.pontos_exposicao(razao) == esperado


@pytest.mark.parametrize("nivel,esperado", [("Very Low", 0), ("low", 5), ("Medium", 10), ("high", 20), ("Very High", 25)])
def test_pontos_nivel(nivel, esperado):
    assert li.pontos_nivel(nivel) == esperado


def test_conta_sem_publico_medido_nao_pontua_exposicao():
    # CNH em 09/11 tinha 1775 impressões / 12 no comitê = 147,9 e ganhava +10 na regra antiga.
    # Desde 04/12 sem público medido a exposição é 0, e a conta pontua só por nível e interações.
    agg = {"imp": 1775, "inter": 10, "videos": 584, "nivel": "very low"}
    av = li.avaliar(agg, 12)
    assert (av["nivel"], av["interacoes"], av["exposicao"], av["base"], av["total"]) == (0, 10, 0, "sem_medicao", 10)


def test_teto_de_30_pontos():
    av = li.avaliar({"imp": 1000, "inter": 90, "videos": 0, "nivel": "very high"}, 10, 9.0)
    assert av["nivel"] + av["interacoes"] + av["exposicao"] == 50 and av["total"] == 30


def test_soma_paginas_da_conta_e_pega_o_maior_nivel():
    por_nome = {
        li.norm_nome("Scania Group"): [pagina("Scania Group", "low", 7, 8, 387, 7, 126)],
        li.norm_nome("Scania Brasil"): [pagina("Scania Brasil", "very low", 0, 0, 31, 0, 8)],
    }
    agg, usadas = li.agregar(conta(1, "Scania Group", 24, "Scania Group; Scania Latin America; Scania Brasil"), por_nome)
    assert usadas == ["Scania Group", "Scania Brasil"]
    assert agg == {"imp": 418, "inter": 15, "videos": 134, "nivel": "low"}


def test_conta_usa_o_proprio_nome_quando_nao_tem_nome_no_linkedin():
    por_nome = {li.norm_nome("Jacto"): [pagina("Jacto", imp_pago=100)]}
    agg, _ = li.agregar(conta(1, "Jacto", 9), por_nome)
    assert agg["imp"] == 100


def test_conta_fora_do_relatorio_nao_gera_sinal():
    itens, sem_conta = li.planejar([conta(1, "Sany Brasil", 2, "Sany Brasil")], [pagina("Outra")], dt.date(2026, 11, 13))
    assert itens[0]["sinal"] is None and itens[0]["exposicao"] == 0.0
    assert sem_conta == ["Outra"]


def test_planejar_grava_sinal_no_padrao_dos_relatorios_anteriores():
    linhas = [pagina("Toyota do Brasil", imp_pago=990, eng_pago=10, videos=341)]
    itens, _ = li.planejar([conta_medida(7, "Toyota do Brasil", 52, 81, "Toyota do Brasil")], linhas,
                           dt.date(2026, 11, 13), {li.norm_nome("Toyota do Brasil"): 634})
    s = itens[0]["sinal"]
    assert s["x_name"] == "LinkedIn Ads 30 dias · relatório de 2026-11-13"
    assert (s["x_tipo"], s["x_origem"], s["x_ativo"], s["x_lead_id"]) == ("li_ads_relatorio", "linkedin_ads", True, 7)
    assert s["x_pontos_custom"] == 20
    assert s["x_detalhe"] == ("Nível LinkedIn: Very Low (+0) · Interações: 10 (+10) · Exposição: frequência de "
                              "mídia 7.8× (634 impressões em 30 dias ÷ público estimado na segmentação) (+10) · "
                              "Views de vídeo: 341 · Total 20 (teto 30)")
    assert itens[0]["midia"] == {"x_abm_midia_impressoes": 634, "x_abm_midia_freq": 7.8}


def test_conta_sem_pontos_nao_recebe_sinal_nem_atualiza_midia():
    itens, _ = li.planejar([conta(1, "Jetour Brasil", 7, "Jetour")], [pagina("Jetour", imp_pago=11)], dt.date(2026, 11, 13))
    assert itens[0]["sinal"] is None and itens[0]["midia"] is None


def conta_medida(id_, nome, comite, publico, linkedin=""):
    c = conta(id_, nome, comite, linkedin)
    c.update({"x_abm_midia_publico": publico})
    return c


@pytest.mark.parametrize("freq,esperado", [(1.1, 0), (1.99, 0), (2.1, 5), (3.3, 5), (4.0, 10), (7.4, 10), (23.9, 10)])
def test_exposicao_usa_frequencia_de_midia_quando_medida(freq, esperado):
    # Ford 1,2× e GM 1,1× → 0; Jacto/Caterpillar 3,3× e Stara 2,1× → +5; ideal e saturando → +10
    av = li.avaliar({"imp": 5000, "inter": 0, "videos": 0, "nivel": "very low"}, 10, freq)
    assert (av["base"], av["exposicao"]) == ("frequencia", esperado)


def test_frequencia_sai_do_publico_medido_e_das_impressoes_da_janela():
    agg = {"imp": 1234, "inter": 0, "videos": 0, "nivel": "very low"}  # acumulado do export: não entra na conta
    demo = {li.norm_nome("General Motors"): 545}
    # GM em 05/11–04/12: 545 impressões de janela ÷ 476 pessoas na segmentação = 1,1×
    assert li.frequencia_midia(conta_medida(1, "General Motors", 53, 476), agg, demo) == 1.1
    # sem público medido, ou fora do relatório demográfico, não há denominador
    assert li.frequencia_midia(conta(1, "General Motors", 53, "General Motors"), agg, demo) is None
    assert li.frequencia_midia(conta_medida(1, "Audi do Brasil", 8, 21), agg, demo) is None
    assert li.frequencia_midia(conta_medida(1, "General Motors", 53, 476), agg, None) is None


def test_impressoes_da_janela_somam_as_paginas_da_conta():
    demo = {li.norm_nome("Scania Group"): 300, li.norm_nome("Scania Brasil"): 50}
    c = conta(1, "Scania Group", 24, "Scania Group; Scania Brasil")
    assert li.impressoes_janela(c, demo) == 350


def test_ler_demografico_le_so_o_bloco_de_empresas(tmp_path):
    arq = tmp_path / "demo.csv"
    arq.write_text(
        "Relatório de dados demográficos (em UTC)\n\n"
        "Segmento do nome da empresa\tImpressões\tPorcentagem\n"
        "Stellantis South America\t2059\t\"9,451%\"\n"
        "John Deere\t2006\t\"9,208%\"\n"
        "\t\t\n"
        "Segmento do setor da empresa\tImpressões\tPorcentagem\n"
        "Agricultura\t1852\t\"8,501%\"\n",
        encoding="utf-16")
    demo = li.ler_demografico(str(arq))
    assert demo == {li.norm_nome("Stellantis South America"): 2059, li.norm_nome("John Deere"): 2006}


def test_conta_sem_publico_medido_perde_a_exposicao_inflada_pelo_comite():
    # Facchini: 120 impressões / 1 no comitê dava +10 na regra antiga; agora fica em 0 e sem sinal.
    linhas = [pagina("Facchini", imp_pago=120)]
    itens, _ = li.planejar([conta(3, "Facchini", 1, "Facchini")], linhas, dt.date(2026, 12, 4))
    assert itens[0]["av"]["exposicao"] == 0 and itens[0]["sinal"] is None
    assert itens[0]["midia"] is None


@pytest.mark.parametrize("estagio,nome", [(88, "Aquecendo"), (87, "Alvo"), (89, "Engajada"), (90, "Em cadência")])
def test_estagio_nao_muda_mais_a_regra_de_exposicao(estagio, nome):
    # Antes, Engajada e Em cadência ficavam presas na regra do comitê; desde 04/12 a regra é única.
    c = conta_medida(5, "Marcopolo S.A.", 27, 400, "Marcopolo S.A.")
    c["stage_id"] = [estagio, nome]
    itens, _ = li.planejar([c], [pagina("Marcopolo S.A.", imp_pago=900)], dt.date(2026, 12, 4),
                           {li.norm_nome("Marcopolo S.A."): 440})
    av = itens[0]["av"]
    assert av["base"] == "frequencia" and av["exposicao"] == 0  # 440 / 400 = 1,1×
