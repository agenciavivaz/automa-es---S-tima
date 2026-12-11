# ABM Sétima · LinkedIn Ads diário (código do ir.cron "ABM · LinkedIn Ads → Mídia e sinais (diário)")
#
# Roda DENTRO do Odoo (safe_eval de ir.cron / ir.actions.server): sem import, sem re, sem atributos com "_".
# Fonte: x_abm_li_carga, gravado todo dia pelo cenário do Make "LinkedIn Ads Sétima → Odoo (ABM diário)"
# (um registro por execução, x_tipo='lote', x_payload = base64 de um JSON com as respostas da API do LinkedIn).
#
# O que faz com o lote mais recente ainda não processado:
#   1. x_abm_midia_dia       upsert dos últimos 7 dias por campanha       (chave "AAAA-MM-DD|id da campanha")
#   2. x_abm_midia_empresa   janela móvel de 7 dias por empresa           (chave "ult7|urn"; a janela anterior some)
#   3. x_abm_midia_segmento  público dos últimos 30 dias (cargo, senioridade, função) por frente (substitui o anterior)
#   4. x_abm_sinal           sinal li_ads_relatorio por conta (janela de 30 dias), mesma régua de 04/12/2026:
#        Nível LinkedIn  Very Low 0 · Low 5 · Medium 10 · High 20 · Very High 25 — a API não fornece o nível;
#                        vem de crm.lead.x_abm_li_nivel (último export do Campaign Manager) e vale por 30 dias
#        Interações      engajamentos pagos da conta em 30 dias (todas as campanhas): 1–9 +5 · 10–29 +10 · 30+ +15
#        Exposição       impressões das campanhas de comitê em 30 dias ÷ x_abm_midia_publico: <2× 0 · 2–4× +5 · ≥4× +10
#                        (conta sem público medido = 0)
#        Total           teto 30. Se o total não mudou, o sinal ativo só é renovado (x_data/x_detalhe);
#                        se mudou, o anterior é desativado e um novo é criado; total 0 desativa o anterior.
#      e atualiza x_abm_midia_impressoes / x_abm_midia_freq / x_abm_midia_periodo das contas com público medido.
#
# Parâmetro abm.li_diario.simular = '1' → calcula tudo e só escreve o resumo em x_resultado (nada mais é gravado).

TEAM_ID = 20
ESTAGIOS_FORA = [95, 96]
TETO = 30
NIVEL_PONTOS = {"very low": 0, "low": 5, "medium": 10, "high": 20, "very high": 25}
FRENTES = {"904675316": "comite", "907014956": "comite", "907279086": "comite", "907332366": "comite",
           "917108416": "educacao"}
COLUNAS_DIA = {
    "impressions": "x_impressoes", "clicks": "x_cliques", "landingPageClicks": "x_cliques_lp",
    "oneClickLeads": "x_leads_form", "oneClickLeadFormOpens": "x_aberturas_form",
    "externalWebsiteConversions": "x_conversoes", "totalEngagements": "x_engajamentos", "videoViews": "x_video_views",
    "approximateMemberReach": "x_alcance", "reactions": "x_reacoes", "comments": "x_comentarios",
    "shares": "x_compartilhamentos", "follows": "x_seguidores", "companyPageClicks": "x_cliques_pagina",
    "videoStarts": "x_video_inicios", "videoCompletions": "x_video_completos",
}
SENIORIDADE = {"1": "Não remunerado", "2": "Em treinamento", "3": "Júnior / entrada", "4": "Sênior (individual)",
               "5": "Gerente", "6": "Diretor", "7": "Vice-presidente", "8": "C-level", "9": "Sócio", "10": "Proprietário"}
FUNCAO = {"1": "Contabilidade", "2": "Administrativo", "3": "Artes e design", "4": "Desenvolvimento de negócios",
          "5": "Serviços comunitários", "6": "Consultoria", "7": "Educação", "8": "Engenharia", "9": "Empreendedorismo",
          "10": "Finanças", "11": "Saúde", "12": "Recursos humanos", "13": "Tecnologia da informação", "14": "Jurídico",
          "15": "Marketing", "16": "Mídia e comunicação", "17": "Militar e segurança", "18": "Operações",
          "19": "Gestão de produto", "20": "Programas e projetos", "21": "Compras", "22": "Qualidade",
          "23": "Imobiliário", "24": "Pesquisa", "25": "Vendas", "26": "Suporte"}
CARGO_PT = {
    "Brand Manager": "Gerente de marca", "Brand Specialist": "Especialista de marca", "Brand Analyst": "Analista de marca",
    "Commercial Director": "Diretor comercial", "Consultant": "Consultor", "Coordinator": "Coordenador",
    "Director": "Diretor", "Executive Director": "Diretor executivo", "Founder": "Fundador", "Co-Founder": "Cofundador",
    "Head of Marketing": "Head de marketing", "Head of Product": "Head de produto", "Intern": "Estagiário",
    "Manager": "Gerente", "Marketing Analyst": "Analista de marketing", "Marketing Coordinator": "Coordenador de marketing",
    "Marketing Director": "Diretor de marketing", "Marketing Manager": "Gerente de marketing",
    "Marketing Specialist": "Especialista de marketing", "Marketing Supervisor": "Supervisor de marketing",
    "Marketing Communications Manager": "Gerente de comunicação de marketing",
    "Marketing Communications Specialist": "Especialista em comunicação de marketing",
    "Digital Marketing Specialist": "Especialista em marketing digital", "Partner": "Sócio", "President": "Presidente",
    "Product Analyst": "Analista de produto", "Product Engineer": "Engenheiro de produto",
    "Product Manager": "Gerente de produto", "Product Marketing Manager": "Gerente de marketing de produto",
    "Product Marketing Analyst": "Analista de marketing de produto",
    "Product Marketing Specialist": "Especialista em marketing de produto", "Product Owner": "Product owner",
    "Product Specialist": "Especialista de produto", "Product Development Engineer": "Engenheiro de desenvolvimento de produto",
    "Product Development Manager": "Gerente de desenvolvimento de produto",
    "Product Development Specialist": "Especialista em desenvolvimento de produto",
    "Product Engineering Specialist": "Especialista em engenharia de produto", "Product Designer": "Designer de produto",
    "Senior Product Manager": "Gerente de produto sênior", "Lead Product Manager": "Gerente de produto líder",
    "Director of Product Management": "Diretor de produto", "Engineering Manager": "Gerente de engenharia",
    "Engineering Specialist": "Especialista de engenharia", "Project Manager": "Gerente de projetos",
    "Sales Consultant": "Consultor de vendas", "Sales Supervisor": "Supervisor de vendas", "Seller": "Vendedor",
    "Senior Analyst": "Analista sênior", "Senior Marketing Analyst": "Analista de marketing sênior",
    "Specialist": "Especialista", "Strategist": "Estrategista", "Supervisor": "Supervisor",
    "Trade Marketing Analyst": "Analista de trade marketing", "Trade Marketing Specialist": "Especialista de trade marketing",
    "Vice President": "Vice-presidente", "Professor": "Professor", "Teacher": "Professor (ensino básico)",
    "Coordinator of Marketing": "Coordenador de marketing", "Academic Coordinator": "Coordenador acadêmico",
    "Course Coordinator": "Coordenador de curso", "Education Coordinator": "Coordenador educacional",
    "Market Intelligence Analyst": "Analista de inteligência de mercado", "Communications Specialist": "Especialista em comunicação",
    "Communications Coordinator": "Coordenador de comunicação", "Board Member": "Membro do conselho", "Advisor": "Conselheiro",
}
CARGOS_POR_FRENTE = 40
ACENTOS = {"á": "a", "à": "a", "â": "a", "ã": "a", "ä": "a", "é": "e", "è": "e", "ê": "e", "ë": "e", "í": "i", "ì": "i",
           "î": "i", "ï": "i", "ó": "o", "ò": "o", "ô": "o", "õ": "o", "ö": "o", "ú": "u", "ù": "u", "û": "u", "ü": "u",
           "ç": "c", "ñ": "n"}


def norm_nome(valor):
    saida = []
    for ch in (valor or "").lower():
        ch = ACENTOS.get(ch, ch)
        saida.append(ch if (("a" <= ch <= "z") or ("0" <= ch <= "9")) else " ")
    return " ".join("".join(saida).split())


def numero(v):
    try:
        return float(v or 0)
    except Exception:
        return 0.0


def ultimo(urn):
    return str(urn or "").split(":")[-1]


def elementos(p, chave):
    d = (p.get(chave) or {}).get("dados") or {}
    return d.get("elements") or []


def paginas_da_conta(conta):
    chaves = [norm_nome(n) for n in (conta.get("x_abm_linkedin_empresa") or "").split(";") if norm_nome(n)]
    if not chaves:
        chaves = [norm_nome(conta.get("name"))]
    vistos = []
    for k in chaves:
        if k not in vistos:
            vistos.append(k)
    return vistos


# (o sandbox do Odoo proíbe closures: nada de lambda/generator que capture variável local)
def soma(dic, urns, chave):
    total = 0
    for u in urns:
        total += int(numero((dic.get(u) or {}).get(chave)))
    return total


def tem_alguma(dic, urns):
    for u in urns:
        if u in dic:
            return True
    return False


def menos_impressoes(e):
    return -numero(e.get("impressions"))


def pontos_interacoes(n):
    return 15 if n >= 30 else 10 if n >= 10 else 5 if n >= 1 else 0


def pontos_exposicao(freq):
    return 10 if freq >= 4 else 5 if freq >= 2 else 0


def nivel_valido(conta, hoje):
    nivel = (conta.get("x_abm_li_nivel") or "").strip()
    data = conta.get("x_abm_li_nivel_data")
    if not nivel or not data:
        return ""
    if (hoje - data).days > 30:
        return ""
    return nivel


def avaliar_conta(conta, por_nome, e30, ecom, hoje):
    """Agrega as páginas do LinkedIn da conta e devolve a avaliação (ou None se a conta não aparece)."""
    urns = []
    paginas = []
    for k in paginas_da_conta(conta):
        for u, nome in por_nome.get(k, []):
            if u not in urns:
                urns.append(u)
                paginas.append(nome)
    if not urns:
        return None
    inter = soma(e30, urns, "totalEngagements")
    videos = soma(e30, urns, "videoViews")
    imp30 = soma(e30, urns, "impressions")
    imp_com = soma(ecom, urns, "impressions") if tem_alguma(ecom, urns) else None
    publico = conta.get("x_abm_midia_publico") or 0
    freq = round(imp_com / publico, 1) if (publico > 0 and imp_com is not None) else None
    nivel = nivel_valido(conta, hoje)
    pn = NIVEL_PONTOS.get(nivel.lower(), 0)
    pi = pontos_interacoes(inter)
    pe = pontos_exposicao(freq) if freq is not None else 0
    total = min(pn + pi + pe, TETO)
    if freq is not None:
        txt_exp = "Exposição: frequência de mídia %s× (%d impressões do comitê em 30 dias ÷ público estimado na segmentação) (+%d)" % (freq, imp_com, pe)
    else:
        txt_exp = "Exposição: 0 — conta sem público da segmentação medido (%d impressões)" % imp30
    txt_nivel = ("Nível LinkedIn: %s (+%d, export do Campaign Manager de %s)" % (nivel, pn, conta.get("x_abm_li_nivel_data"))
                 if nivel else "Nível LinkedIn: sem export recente (+0)")
    detalhe = "%s · Interações: %d em 30 dias (+%d) · %s · Views de vídeo: %d · Total %d (teto %d) · fonte: API LinkedIn, atualização diária" % (
        txt_nivel, inter, pi, txt_exp, videos, total, TETO)
    if len(paginas) > 1:
        detalhe += " · Páginas somadas: " + ", ".join(paginas)
    return {"total": total, "detalhe": detalhe, "freq": freq, "imp_com": imp_com, "nivel": pn, "inter": pi, "exp": pe}


def processar(lote, simular):
    E = env
    p = json.loads(b64decode(lote.x_payload).decode("utf-8"))
    fim = lote.x_fim
    log_txt = []

    # nomes das empresas: busca do lote + nomes já conhecidos no Odoo
    nomes, urls = {}, {}
    for i in range(1, 10):
        res = ((p.get("organizacoes_%d" % i) or {}).get("dados") or {}).get("results") or {}
        for oid, org in res.items():
            nomes[str(oid)] = org.get("localizedName") or ""
            if org.get("vanityName"):
                urls[str(oid)] = "https://www.linkedin.com/company/%s" % org.get("vanityName")
    for r in E["x_abm_midia_empresa"].sudo().search_read([["x_name", "=like", "ult7|%"]], ["x_name", "x_empresa"]):
        oid = r["x_name"].split("|")[-1]
        if oid not in nomes and r["x_empresa"]:
            nomes[oid] = r["x_empresa"]

    contas = E["crm.lead"].sudo().search_read(
        [["team_id", "=", TEAM_ID], ["active", "=", True], ["stage_id", "not in", ESTAGIOS_FORA]],
        ["id", "name", "x_abm_linkedin_empresa", "x_abm_midia_publico", "x_abm_li_nivel", "x_abm_li_nivel_data"])
    idx_conta = {}
    for c in contas:
        for k in paginas_da_conta(c):
            if k not in idx_conta:
                idx_conta[k] = c["id"]

    # 1. diário por campanha
    campanhas = {}
    for c in elementos(p, "campanhas"):
        campanhas[str(c.get("id"))] = " ".join((c.get("name") or "").split())
    agora = datetime.datetime.now().strftime("%Y-%m-%d %H:%M")
    dia_vals = []
    for e in elementos(p, "campanha_dia"):
        s = (e.get("dateRange") or {}).get("start") or {}
        if not s:
            continue
        data = "%04d-%02d-%02d" % (s["year"], s["month"], s["day"])
        cid = ultimo((e.get("pivotValues") or [""])[0])
        v = {"x_name": "%s|%s" % (data, cid), "x_data": data, "x_campanha_id": cid,
             "x_campanha": campanhas.get(cid) or cid, "x_frente": FRENTES.get(cid, "outra"),
             "x_coletado_em": agora, "x_custo": round(numero(e.get("costInLocalCurrency")), 2)}
        for k, campo in COLUNAS_DIA.items():
            v[campo] = int(numero(e.get(k)))
        dia_vals.append(v)
    n_dia = upsert("x_abm_midia_dia", dia_vals, simular)
    log_txt.append("Diário por campanha: %d linha(s) (%d novas, %d atualizadas)" % (len(dia_vals), n_dia[0], n_dia[1]))

    # 2. empresas, janela móvel de 7 dias
    ini7 = (p.get("empresa_7d") or {}).get("ini")
    emp_vals = []
    for e in elementos(p, "empresa_7d"):
        imp, cli = int(numero(e.get("impressions"))), int(numero(e.get("clicks")))
        if imp < 20 and cli <= 0:
            continue
        oid = ultimo((e.get("pivotValues") or [""])[0])
        nome = nomes.get(oid) or ("Organização %s" % oid)
        emp_vals.append({"x_name": "ult7|%s" % oid, "x_periodo_inicio": ini7, "x_periodo_fim": fim,
                         "x_empresa_urn": urls.get(oid) or ("urn:li:organization:%s" % oid), "x_empresa": nome,
                         "x_impressoes": imp, "x_cliques": cli, "x_lead_id": idx_conta.get(norm_nome(nome), False)})
    if emp_vals:
        n_emp = upsert("x_abm_midia_empresa", emp_vals, simular)
        velhos = E["x_abm_midia_empresa"].sudo().search(
            [["x_name", "=like", "ult7|%"], ["x_name", "not in", [v["x_name"] for v in emp_vals]]])
        if not simular:
            velhos.unlink()
        log_txt.append("Empresas (7 dias %s→%s): %d (%d novas, %d atualizadas, %d saíram da janela)" % (
            ini7, fim, len(emp_vals), n_emp[0], n_emp[1], len(velhos)))

    # 3. público (cargo, senioridade, função), 30 dias
    seg_vals = []
    ini30 = lote.x_ini
    for frente in ("comite", "educacao"):
        titulos = ((p.get("titulos|%s" % frente) or {}).get("dados") or {}).get("results") or {}
        for dim in ("cargo", "senioridade", "funcao"):
            els = sorted(elementos(p, "segmento|%s|%s" % (frente, dim)), key=menos_impressoes)
            if dim == "cargo":
                els = els[:CARGOS_POR_FRENTE]
            for e in els:
                vid = ultimo((e.get("pivotValues") or [""])[0])
                if dim == "senioridade":
                    nome = SENIORIDADE.get(vid, "Senioridade %s" % vid)
                elif dim == "funcao":
                    nome = FUNCAO.get(vid, "Função %s" % vid)
                else:
                    t = titulos.get(vid) or {}
                    en = ((t.get("name") or {}).get("localized") or {}).get("en_US")
                    if not en:
                        continue
                    nome = CARGO_PT.get(en, en)
                seg_vals.append({"x_name": "%s|%s|%s|%s|%s" % (ini30, fim, frente, dim, vid), "x_periodo_inicio": ini30,
                                 "x_periodo_fim": fim, "x_frente": frente, "x_dimensao": dim, "x_valor_id": vid,
                                 "x_valor": nome, "x_impressoes": int(numero(e.get("impressions"))),
                                 "x_cliques": int(numero(e.get("clicks"))),
                                 "x_custo": round(numero(e.get("costInLocalCurrency")), 2)})
    if seg_vals:
        antigos = E["x_abm_midia_segmento"].sudo().search([["x_name", "not in", [v["x_name"] for v in seg_vals]]])
        if not simular:
            antigos.unlink()
        n_seg = upsert("x_abm_midia_segmento", seg_vals, simular)
        log_txt.append("Público 30 dias: %d linha(s) (%d substituídas)" % (len(seg_vals), len(antigos)))

    # 4. sinais li_ads_relatorio
    por_nome = {}
    e30, ecom = {}, {}
    for e in elementos(p, "empresa_30d"):
        oid = ultimo((e.get("pivotValues") or [""])[0])
        e30[oid] = e
    for e in elementos(p, "empresa_comite_30d"):
        oid = ultimo((e.get("pivotValues") or [""])[0])
        ecom[oid] = e
    for oid in set(list(e30.keys()) + list(ecom.keys())):
        nome = nomes.get(oid)
        if nome:
            por_nome.setdefault(norm_nome(nome), []).append((oid, nome))
    hoje = datetime.date.today()
    Sinal = E["x_abm_sinal"].sudo()
    ativos = {}
    for s in Sinal.search_read([["x_tipo", "=", "li_ads_relatorio"], ["x_ativo", "=", True],
                                ["x_lead_id", "in", [c["id"] for c in contas]]], ["id", "x_lead_id", "x_pontos_custom"]):
        ativos.setdefault(s["x_lead_id"][0], []).append(s)
    agora_utc = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    nome_sinal = "LinkedIn Ads 30 dias · %s a %s (diário)" % (ini30, fim)
    periodo = "LinkedIn Ads %s a %s (API, diário) · público Apollo × 1,76" % (ini30, fim)
    criados, renovados, desativados, medidas, linhas = 0, 0, 0, 0, []
    for c in contas:
        av = avaliar_conta(c, por_nome, e30, ecom, hoje)
        antigos = ativos.get(c["id"], [])
        total = av["total"] if av else 0
        if total > 0 and len(antigos) == 1 and (antigos[0]["x_pontos_custom"] or 0) == total:
            if not simular:
                Sinal.browse(antigos[0]["id"]).write({"x_name": nome_sinal, "x_data": agora_utc, "x_detalhe": av["detalhe"]})
            renovados += 1
        else:
            if antigos:
                if not simular:
                    Sinal.browse([s["id"] for s in antigos]).write({"x_ativo": False})
                desativados += len(antigos)
            if total > 0:
                if not simular:
                    Sinal.create({"x_name": nome_sinal, "x_data": agora_utc, "x_lead_id": c["id"], "x_origem": "linkedin_ads",
                                  "x_tipo": "li_ads_relatorio", "x_pontos_custom": total, "x_detalhe": av["detalhe"],
                                  "x_ativo": True})
                criados += 1
            antes = sum((s["x_pontos_custom"] or 0) for s in antigos)
            if antes != total:
                linhas.append("%s: %d → %d" % (c["name"], antes, total))
        if av and av["freq"] is not None:
            if not simular:
                E["crm.lead"].sudo().browse(c["id"]).write({"x_abm_midia_impressoes": av["imp_com"],
                                                            "x_abm_midia_freq": av["freq"], "x_abm_midia_periodo": periodo})
            medidas += 1
    log_txt.append("Sinais (%d contas): %d novos, %d renovados sem mudança, %d desativados; %d contas com frequência medida" % (
        len(contas), criados, renovados, desativados, medidas))
    if linhas:
        log_txt.append("Mudanças de pontos: " + "; ".join(sorted(linhas)))
    return "\n".join(log_txt)


def upsert(modelo, valores, simular):
    M = env[modelo].sudo()
    existentes = {}
    for r in M.search_read([["x_name", "in", [v["x_name"] for v in valores]]], ["x_name"]):
        existentes[r["x_name"]] = r["id"]
    novos, velhos = [], []
    for v in valores:
        if v["x_name"] in existentes:
            velhos.append(v)
        else:
            novos.append(v)
    if not simular:
        if novos:
            M.create(novos)
        for v in velhos:
            M.browse(existentes[v["x_name"]]).write(v)
    return (len(novos), len(velhos))


def executar():
    simular = env["ir.config_parameter"].sudo().get_param("abm.li_diario.simular") == "1"
    Carga = env["x_abm_li_carga"].sudo()
    pendentes = Carga.search([["x_tipo", "=", "lote"], ["x_processado", "=", False]], order="id desc")
    if not pendentes:
        return
    lote = pendentes[0]
    try:
        resumo = processar(lote, simular)
        if not simular:
            pendentes.write({"x_processado": True})
            (pendentes - lote).write({"x_resultado": "Substituído por um lote mais novo (%s)." % lote.x_name})
        lote.write({"x_resultado": ("SIMULAÇÃO — nada gravado.\n" if simular else "") + resumo})
        log("ABM LinkedIn diário: " + resumo.replace("\n", " | "), level="info")
    except Exception as erro:
        lote.write({"x_resultado": "ERRO: %s" % erro})
        log("ABM LinkedIn diário falhou: %s" % erro, level="error")
    # limpeza: cargas processadas com mais de 15 dias
    limite = (datetime.datetime.now() - datetime.timedelta(days=15)).strftime("%Y-%m-%d %H:%M:%S")
    Carga.search([["x_processado", "=", True], ["create_date", "<", limite]]).unlink()


if env:
    executar()
