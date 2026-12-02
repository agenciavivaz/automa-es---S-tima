/**
 * Bloco JavaScript do DataCrazy — Relatório semanal do board da Sétima.
 *
 * Cole este código no bloco "Código JavaScript" da automação
 * "Board Sétima · Relatório semanal" (ver AGENTE_BOARD_SETIMA.md).
 * O bloco JS NÃO é exposto pelo MCP do DataCrazy: gatilho, condições,
 * requisição HTTP e mensagem dão para criar por API, o bloco de código não —
 * por isso ele mora aqui no repositório e é colado à mão no editor.
 *
 * Espelho fiel de relatorio_board_setima.py: as mesmas contas, os mesmos
 * domínios e o mesmo texto de saída. Se uma regra de cálculo mudar em um,
 * tem de mudar no outro.
 *
 * Ambiente disponível no bloco: fetch(), async/await, session.getValue/setValue,
 * session.getAdditionalValue/setAdditionalValue, session.datasources[...].
 * Sem bibliotecas externas. Retorna { sucesso, erro, ... }.
 *
 * Variáveis esperadas na sessão (set pelos blocos anteriores ou pela automação):
 *   odoo_base   — ex.: https://grupo-setima.odoo.com   (SEM /odoo no fim)
 *   odoo_db     — grupo-setima
 *   odoo_key    — chave de API do Odoo
 *   dias        — tamanho da janela, padrão 7
 */

// --- Equipes (crm.team) ----------------------------------------------------
const TEAM_PIPELINE_SETIMA = 4; // único com expected_revenue preenchido
const TEAM_ABM_SETIMA = 20;

// mail.activity.type: toques de cadência do ABM e rotinas semanais
const TIPOS_TOQUE_ABM = [25, 26, 27, 28, 29, 30];
const TIPOS_ROTINA_SEMANAL = [34, 51];
const PREFIXOS_ALERTA = ["[Comitê]", "[Comite]", "[Oportunidade]"];

const base = String(session.getValue("odoo_base") || "https://grupo-setima.odoo.com")
  .replace(/\/+$/, "")
  .replace(/\/odoo$/, "");
const db = session.getValue("odoo_db") || "grupo-setima";
// A chave do Odoo entra AQUI, direto no código. O bloco "Mapeamento de campo" do
// DataCrazy NÃO cria parâmetro de sessão novo: ele só escreve em campo que já
// existe, e inventar um nome devolve "Parameter service for parameter odoo_key
// was not implemented", abortando a automação antes deste bloco.
const key = session.getValue("odoo_key") || "COLE_AQUI_A_CHAVE_DE_API_DO_ODOO"; // vem do bloco "Definir campo" anterior
const dias = Number(session.getValue("dias") || 7);

async function odoo(modelo, metodo, corpo) {
  const resp = await fetch(`${base}/json/2/${modelo}/${metodo}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
      "X-Odoo-Database": db,
    },
    body: JSON.stringify(corpo),
  });
  if (!resp.ok) {
    throw new Error(`Odoo ${modelo}.${metodo} devolveu ${resp.status}: ${(await resp.text()).slice(0, 300)}`);
  }
  return resp.json();
}

async function agrupar(modelo, domain, groupby, soma) {
  const linhas = await odoo(modelo, "read_group", {
    domain,
    fields: soma ? [`${soma}:sum`] : [],
    groupby: [groupby],
  });
  return linhas.map((l) => {
    let rotulo = l[groupby];
    if (Array.isArray(rotulo)) rotulo = rotulo[1];
    else if (rotulo === false) rotulo = "(sem)";
    return { rotulo, qtd: l[`${groupby}_count`] || 0, valor: soma ? l[soma] || 0 : 0 };
  });
}

function contar(linhas, campo) {
  return linhas.reduce((t, l) => t + (l[campo] || 0), 0);
}

function brl(valor) {
  return "R$ " + String(Math.round(valor)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

function iso(d) {
  return d.toISOString().slice(0, 10);
}

function dia(isoStr) {
  const [, m, d] = isoStr.split("-");
  return `${d}/${m}`;
}

try {
  const hoje = new Date();
  const ate = new Date(hoje);
  ate.setDate(ate.getDate() + 1); // janela [desde, ate)
  const desde = new Date(ate);
  desde.setDate(desde.getDate() - dias);
  const dIni = iso(desde);
  const dFim = iso(ate);
  const dtIni = `${dIni} 00:00:00`;
  const dtFim = `${dFim} 00:00:00`;

  // --- dinheiro: só Pipeline Sétima ---------------------------------------
  const aberto = await agrupar(
    "crm.lead",
    [
      ["team_id", "=", TEAM_PIPELINE_SETIMA],
      ["active", "=", true],
      ["stage_id.is_won", "=", false],
    ],
    "stage_id",
    "expected_revenue"
  );
  const ganhos = await agrupar(
    "crm.lead",
    [
      ["team_id", "=", TEAM_PIPELINE_SETIMA],
      ["stage_id.is_won", "=", true],
      ["date_closed", ">=", dtIni],
      ["date_closed", "<", dtFim],
    ],
    "team_id",
    "expected_revenue"
  );
  const perdidos = await agrupar(
    "crm.lead",
    [
      ["team_id", "=", TEAM_PIPELINE_SETIMA],
      ["active", "=", false],
      ["date_closed", ">=", dtIni],
      ["date_closed", "<", dtFim],
    ],
    "lost_reason_id",
    "expected_revenue"
  );

  // --- entrada de demanda: contagem por equipe ----------------------------
  const novos = await agrupar(
    "crm.lead",
    [
      ["create_date", ">=", dtIni],
      ["create_date", "<", dtFim],
    ],
    "team_id"
  );

  // --- ABM Sétima: volume, nunca valor ------------------------------------
  const abmEstagios = await agrupar(
    "crm.lead",
    [
      ["team_id", "=", TEAM_ABM_SETIMA],
      ["active", "=", true],
    ],
    "stage_id"
  );
  const toques = await agrupar(
    "mail.activity",
    [
      ["res_model", "=", "crm.lead"],
      ["activity_type_id", "in", TIPOS_TOQUE_ABM],
    ],
    "activity_type_id"
  );
  const toquesAtrasados = await odoo("mail.activity", "search_count", {
    domain: [
      ["res_model", "=", "crm.lead"],
      ["activity_type_id", "in", TIPOS_TOQUE_ABM],
      ["date_deadline", "<", iso(hoje)],
    ],
  });
  const sinais = await agrupar(
    "x_abm_sinal",
    [
      ["x_data", ">=", dtIni],
      ["x_data", "<", dtFim],
    ],
    "x_tipo",
    "x_pontos"
  );

  // --- alertas [Comitê] / [Oportunidade] pendentes -------------------------
  const brutos = await odoo("mail.activity", "search_read", {
    domain: [["activity_type_id", "in", TIPOS_ROTINA_SEMANAL]],
    fields: ["summary", "date_deadline", "res_name", "user_id"],
    limit: 200,
  });
  const alertas = brutos
    .filter((a) => PREFIXOS_ALERTA.some((p) => (a.summary || "").startsWith(p)))
    .map((a) => ({
      resumo: a.summary,
      conta: a.res_name || "",
      prazo: a.date_deadline || "",
      tipo: a.summary.startsWith("[Oportunidade]") ? "oportunidade" : "comite",
    }))
    .sort((x, y) => (x.prazo < y.prazo ? -1 : 1));

  // --- texto ---------------------------------------------------------------
  const fimExibicao = new Date(ate);
  fimExibicao.setDate(fimExibicao.getDate() - 1);
  const abertoQtd = contar(aberto, "qtd");
  const abertoValor = contar(aberto, "valor");
  const ganhosQtd = contar(ganhos, "qtd");
  const ganhosValor = contar(ganhos, "valor");
  const perdidosQtd = contar(perdidos, "qtd");
  const perdidosValor = contar(perdidos, "valor");
  const contasAbm = contar(abmEstagios, "qtd");
  const toquesPendentes = contar(toques, "qtd");
  const sinaisQtd = contar(sinais, "qtd");
  const sinaisPontos = contar(sinais, "valor");

  const L = [`📊 *Sétima · ${dia(dIni)} a ${dia(iso(fimExibicao))}*`, ""];
  L.push("*Dinheiro — Pipeline Sétima*");
  L.push(`• Ganhos: ${ganhosQtd} negócios · ${brl(ganhosValor)}`);
  L.push(`• Perdidos: ${perdidosQtd} · ${brl(perdidosValor)}`);
  if (perdidos.length) {
    const maior = perdidos.reduce((a, b) => (b.valor > a.valor ? b : a));
    if (maior.valor > 0) L.push(`  maior motivo: ${maior.rotulo} (${maior.qtd} · ${brl(maior.valor)})`);
  }
  L.push(`• Em aberto: ${abertoQtd} negócios · ${brl(abertoValor)}`);
  aberto
    .slice()
    .sort((a, b) => b.valor - a.valor)
    .forEach((l) => {
      if (l.valor > 0) L.push(`  ${l.rotulo}: ${l.qtd} · ${brl(l.valor)}`);
    });

  L.push("");
  L.push("*Entrada de demanda (contagem)*");
  novos
    .slice()
    .sort((a, b) => b.qtd - a.qtd)
    .forEach((l) => L.push(`• ${l.rotulo}: ${l.qtd}`));

  L.push("");
  L.push("*ABM Sétima*");
  const estagios = abmEstagios
    .filter((l) => l.qtd)
    .map((l) => `${l.rotulo} ${l.qtd}`)
    .join(", ");
  L.push(`• Contas ativas: ${contasAbm} — ${estagios}`);
  L.push(`• Toques pendentes: ${toquesPendentes}${toquesAtrasados ? ` (${toquesAtrasados} atrasados)` : ""}`);
  L.push(`• Sinais na semana: ${sinaisQtd} (+${Math.round(sinaisPontos)} pts)`);

  if (alertas.length) {
    const comite = alertas.filter((a) => a.tipo === "comite").length;
    L.push("");
    L.push(`*Alertas abertos: ${alertas.length}*`);
    L.push(`• Comitê (mudança de liderança): ${comite}`);
    L.push(`• Oportunidade (pessoa nova na conta): ${alertas.length - comite}`);
    alertas.slice(0, 5).forEach((a) => {
      L.push(`  ${dia(a.prazo)} ${a.resumo}${a.conta ? ` — ${a.conta}` : ""}`);
    });
    if (alertas.length > 5) L.push(`  … e outros ${alertas.length - 5}`);
  }

  L.push("");
  L.push("_Valor só existe no Pipeline Sétima; os outros funis entram como contagem._");

  const texto = L.join("\n");
  session.setValue("relatorio_texto", texto);
  // Parâmetros do template da Meta (um número por parâmetro, sem quebra de linha)
  session.setValue("tpl_1", `${dia(dIni)} a ${dia(iso(fimExibicao))}`);
  session.setValue("tpl_2", `${ganhosQtd} ganhos · ${brl(ganhosValor)}`);
  session.setValue("tpl_3", `${abertoQtd} em aberto · ${brl(abertoValor)}`);
  session.setValue("tpl_4", `${contasAbm} contas ABM · ${alertas.length} alertas`);

  return { sucesso: true, relatorio_texto: texto, alertas: alertas.length };
} catch (e) {
  // Nunca estimar número: se o Odoo falhou, o board precisa saber que falhou.
  session.setValue(
    "relatorio_texto",
    "Não consegui ler os números do Odoo agora, então não vou estimar nada. " +
      "Me chame de novo em alguns minutos."
  );
  return { sucesso: false, erro: String(e && e.message ? e.message : e) };
}
