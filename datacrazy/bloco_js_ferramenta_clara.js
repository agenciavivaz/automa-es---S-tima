// Ferramenta "Odoo · Números da Sétima" — bloco de código da automação do DataCrazy.
// Devolve DADOS, não texto pronto: quem redige é a Clara.
// Mantido aqui para versionamento; é o mesmo código que está na automação.
// Parâmetros da ferramenta: desde (AAAA-MM-DD, opcional), escopo (opcional).
const base = String(session.getValue("odoo_base") || "https://grupo-setima.odoo.com").replace(/\/+$/, "").replace(/\/odoo$/, "");
const db = session.getValue("odoo_db") || "grupo-setima";
// A chave do Odoo entra AQUI, direto no código. O bloco "Mapeamento de campo" do
// DataCrazy NÃO cria parâmetro de sessão novo: ele só escreve em campo que já
// existe, e inventar um nome devolve "Parameter service for parameter odoo_key
// was not implemented", abortando a automação antes deste bloco.
const key = session.getValue("odoo_key") || "COLE_AQUI_A_CHAVE_DE_API_DO_ODOO";
const hoje = new Date().toISOString().slice(0, 10);
let desde = String(session.getValue("desde") || "").trim();
if (!/^\d{4}-\d{2}-\d{2}$/.test(desde)) {
  const d = new Date();
  d.setDate(d.getDate() - 30);
  desde = d.toISOString().slice(0, 10);
}
async function odoo(modelo, metodo, corpo) {
  const r = await fetch(`${base}/json/2/${modelo}/${metodo}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}`, "X-Odoo-Database": db },
    body: JSON.stringify(corpo),
  });
  if (!r.ok) throw new Error(`${modelo}.${metodo} ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
}
function grupo(linhas, chave, soma) {
  return linhas.map((l) => ({
    nome: Array.isArray(l[chave]) ? l[chave][1] : l[chave] === false ? "(sem)" : l[chave],
    qtd: l[`${chave}_count`] || 0,
    valor: soma ? Math.round(l[soma] || 0) : undefined,
  }));
}
try {
  const ini = `${desde} 00:00:00`;
  const aberto = await odoo("crm.lead", "read_group", {
    domain: [["team_id", "=", 4], ["active", "=", true], ["stage_id.is_won", "=", false]],
    fields: ["expected_revenue:sum"], groupby: ["stage_id"],
  });
  const ganhos = await odoo("crm.lead", "read_group", {
    domain: [["team_id", "=", 4], ["stage_id.is_won", "=", true], ["date_closed", ">=", ini]],
    fields: ["expected_revenue:sum"], groupby: ["team_id"],
  });
  const perdidos = await odoo("crm.lead", "read_group", {
    domain: [["team_id", "=", 4], ["active", "=", false], ["date_closed", ">=", ini]],
    fields: ["expected_revenue:sum"], groupby: ["lost_reason_id"],
  });
  const novos = await odoo("crm.lead", "read_group", {
    domain: [["create_date", ">=", ini]], fields: [], groupby: ["team_id"],
  });
  const abm = await odoo("crm.lead", "read_group", {
    domain: [["team_id", "=", 20], ["active", "=", true]], fields: [], groupby: ["stage_id"],
  });
  const alertasBrutos = await odoo("mail.activity", "search_read", {
    domain: [["activity_type_id", "in", [34, 51]]],
    fields: ["summary", "date_deadline", "res_name"], limit: 200,
  });
  const alertas = alertasBrutos
    .filter((a) => /^\[(Comitê|Comite|Oportunidade)\]/.test(a.summary || ""))
    .map((a) => ({ resumo: a.summary, conta: a.res_name || "", prazo: a.date_deadline || "" }));
  const soma = (ls, c) => ls.reduce((t, l) => t + (l[c] || 0), 0);
  const resultado = {
    fonte: "Odoo CRM da Sétima, consultado agora",
    consultado_em: hoje,
    janela: `de ${desde} até hoje`,
    regras_para_responder: [
      "Valor em reais só existe no funil Pipeline Sétima (team 4). Nas equipes ABM Setima, Inbound Sétima, Inbound BrandSpot e ABM BrandSpot o valor é sempre zero: fale em quantidade, nunca em R$.",
      "pipeline_aberto já exclui o estágio Ganho; não some com ganhos_periodo.",
      "Se algum número não estiver aqui, diga que não tem o dado. Nunca estime.",
    ],
    pipeline_setima: {
      aberto_por_estagio: grupo(aberto, "stage_id", "expected_revenue"),
      aberto_qtd: soma(aberto, "stage_id_count"),
      aberto_valor: Math.round(soma(aberto, "expected_revenue")),
      ganhos_qtd: soma(ganhos, "team_id_count"),
      ganhos_valor: Math.round(soma(ganhos, "expected_revenue")),
      perdidos_qtd: soma(perdidos, "lost_reason_id_count"),
      perdidos_valor: Math.round(soma(perdidos, "expected_revenue")),
      perdidos_por_motivo: grupo(perdidos, "lost_reason_id", "expected_revenue"),
    },
    novos_por_equipe: grupo(novos, "team_id"),
    abm_setima_por_estagio: grupo(abm, "stage_id"),
    alertas_abertos: { total: alertas.length, itens: alertas.slice(0, 10) },
  };
  session.setValue("resultado", JSON.stringify(resultado));
  return { sucesso: true };
} catch (e) {
  session.setValue(
    "resultado",
    JSON.stringify({ erro: true, mensagem: "A consulta ao Odoo falhou. Avise que não conseguiu consultar agora e NÃO estime nenhum número.", detalhe: String(e && e.message ? e.message : e) })
  );
  return { sucesso: false };
}
