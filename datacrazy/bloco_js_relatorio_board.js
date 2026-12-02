// ===========================================================================
// Datacrazy · bloco <> JavaScript — Relatório do board da Sétima
// ---------------------------------------------------------------------------
// Cole este código num bloco JavaScript da automação. Ele faz tudo sozinho:
// lê o Odoo pelo endpoint JSON-2, calcula os números da semana fechada e
// grava o texto pronto em session.setValue('relatorioBoard').
//
// O bloco seguinte deve ser "Enviar mensagem de texto" com o texto:
//     ${relatorioBoard}
//
// Equivalente exato de relatorio_board_setima.py (mesmas consultas, mesmo
// formato) — mantenha os dois em sintonia se mudar uma regra.
//
// ATENÇÃO: a chave do Odoo fica salva no corpo da automação. Troque por uma
// chave de usuário somente leitura quando houver admin do Odoo disponível.
// ===========================================================================

// ##CONFIG##
const ODOO_BASE = "https://grupo-setima.odoo.com";
const ODOO_DB   = "grupo-setima";
const ODOO_KEY  = "COLE_AQUI_A_CHAVE_DE_API_DO_ODOO";

// Dinheiro só existe no funil Pipeline Sétima (4). ABM e Inbound não
// preenchem expected_revenue, então entram só como contagem.
const EQUIPES = { 4: "Pipeline Sétima", 16: "Inbound Sétima", 20: "ABM Sétima" };
const EQUIPE_RECEITA = 4;

try {
  const odoo = async (modelo, metodo, corpo) => {
    const r = await fetch(`${ODOO_BASE}/json/2/${modelo}/${metodo}`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${ODOO_KEY}`,
        "X-Odoo-Database": ODOO_DB,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(corpo || {})
    });
    if (!r.ok) throw new Error(`Odoo ${modelo}/${metodo} HTTP ${r.status}`);
    return await r.json();
  };

  // ---- período: segunda a domingo da última semana completa ----------------
  const hoje = new Date();
  const diaSemana = (hoje.getDay() + 6) % 7;          // 0 = segunda
  const fim = new Date(hoje); fim.setDate(hoje.getDate() - diaSemana - 1);
  const ini = new Date(fim);  ini.setDate(fim.getDate() - 6);
  const iso = (d) => d.toISOString().slice(0, 10);
  const de  = (d) => `${iso(d)} 00:00:00`;
  const ate = (d) => `${iso(d)} 23:59:59`;
  const dm  = (d) => `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
  const mes = `${iso(fim).slice(0, 7)}-01 00:00:00`;
  const ano = `${iso(fim).slice(0, 4)}-01-01 00:00:00`;

  // ---- consultas ----------------------------------------------------------
  const grupo = (dom, campos) =>
    odoo("crm.lead", "read_group", { domain: dom, fields: campos, groupby: ["team_id"] });

  const soma = (grupos, campo) => {
    let total = 0; const porEquipe = {};
    (grupos || []).forEach((g) => {
      const tid = g.team_id ? g.team_id[0] : null;
      if (!EQUIPES[tid]) return;
      const v = campo ? (g[campo] || 0) : (g.team_id_count || 0);
      porEquipe[tid] = v; total += v;
    });
    return { total, porEquipe };
  };

  const [gNovosSem, gNovosMes, gGanhoSem, gGanhoMes, gGanhoAno, gPerdidos, gPipe] =
    await Promise.all([
      grupo([["create_date", ">=", de(ini)], ["create_date", "<=", ate(fim)]], ["id"]),
      grupo([["create_date", ">=", mes]], ["id"]),
      grupo([["stage_id.is_won", "=", true], ["date_closed", ">=", de(ini)], ["date_closed", "<=", ate(fim)]], ["expected_revenue:sum"]),
      grupo([["stage_id.is_won", "=", true], ["date_closed", ">=", mes]], ["expected_revenue:sum"]),
      grupo([["stage_id.is_won", "=", true], ["date_closed", ">=", ano]], ["expected_revenue:sum"]),
      grupo([["active", "=", false], ["probability", "=", 0], ["date_closed", ">=", de(ini)], ["date_closed", "<=", ate(fim)]], ["id"]),
      grupo([["active", "=", true], ["probability", ">", 0], ["probability", "<", 100]], ["expected_revenue:sum"])
    ]);

  const destaques = await odoo("crm.lead", "search_read", {
    domain: [["stage_id.is_won", "=", true], ["team_id", "=", EQUIPE_RECEITA],
             ["date_closed", ">=", de(ini)], ["date_closed", "<=", ate(fim)]],
    fields: ["name", "partner_id", "expected_revenue"],
    order: "expected_revenue desc", limit: 5
  });

  // ---- formatação ---------------------------------------------------------
  const brl = (v) => "R$ " + Number(v || 0).toLocaleString("pt-BR",
    { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const novosSem = soma(gNovosSem), novosMes = soma(gNovosMes);
  const ganhoSem = soma(gGanhoSem), ganhoMes = soma(gGanhoMes);
  const rsSem = soma(gGanhoSem, "expected_revenue").porEquipe[EQUIPE_RECEITA] || 0;
  const rsMes = soma(gGanhoMes, "expected_revenue").porEquipe[EQUIPE_RECEITA] || 0;
  const rsAno = soma(gGanhoAno, "expected_revenue").porEquipe[EQUIPE_RECEITA] || 0;
  const perdidos = soma(gPerdidos);
  const pipeQtd = soma(gPipe).porEquipe[EQUIPE_RECEITA] || 0;
  const pipeRs  = soma(gPipe, "expected_revenue").porEquipe[EQUIPE_RECEITA] || 0;

  const l = [];
  l.push("*Sétima · Relatório do board*");
  l.push(`Semana de ${dm(ini)} a ${dm(fim)}`);
  l.push("");
  l.push(`*Leads novos:* ${novosSem.total} na semana (${novosMes.total} no mês)`);
  Object.keys(EQUIPES).forEach((tid) => {
    const n = novosSem.porEquipe[tid];
    if (n) l.push(`  · ${EQUIPES[tid]}: ${n}`);
  });
  l.push("");
  l.push(`*Negócios ganhos:* ${ganhoSem.total} na semana · ${brl(rsSem)}`);
  l.push(`  · no mês: ${ganhoMes.total} negócios · ${brl(rsMes)}`);
  l.push(`  · no ano: ${brl(rsAno)}`);
  if (perdidos.total) l.push(`*Perdidos na semana:* ${perdidos.total}`);
  l.push("");
  l.push(`*Pipeline aberto:* ${pipeQtd} negócios · ${brl(pipeRs)}`);
  if ((destaques || []).length) {
    l.push("");
    l.push("*Ganhos da semana:*");
    destaques.forEach((n) => {
      const cliente = n.partner_id ? n.partner_id[1] : "sem cliente";
      l.push(`  · ${n.name} — ${cliente} — ${brl(n.expected_revenue)}`);
    });
  }
  l.push("");
  l.push("_Fonte: Odoo, funil Pipeline Sétima._");

  const texto = l.join("\n");
  await session.setValue("relatorioBoard", texto);

  // Números soltos, para usarem como parâmetros de template do WhatsApp
  // (parâmetro de template não aceita quebra de linha — por isso vão separados).
  await session.setValue("boardLeadsSemana", String(novosSem.total));
  await session.setValue("boardGanhosSemana", String(ganhoSem.total));
  await session.setValue("boardReceitaSemana", brl(rsSem));

  return { sucesso: true, erro: false, dados: { texto } };

} catch (error) {
  const aviso = "Não consegui ler o Odoo agora, então não vou mandar número "
              + "estimado. Tente de novo em alguns minutos.";
  await session.setValue("relatorioBoard", aviso);
  return { sucesso: false, erro: true, mensagem: error?.message || "falha ao gerar relatório" };
}
