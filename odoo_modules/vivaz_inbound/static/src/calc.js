/** @odoo-module **/
// Relatório de resultados · Inbound Sétima (v2) — funções PURAS de cálculo.
//
// Nada aqui toca DOM, ORM ou serviços do Odoo: recebe os registros crus (data.js) e o
// período e devolve o "modelo de tela". O mesmo arquivo roda no navegador (Odoo) e no
// Node (inbound_v2/scripts/valores_dashboard.mjs), o que permite reconciliar cada número
// com consultas independentes ao CRM. Datas sempre em America/Sao_Paulo (RN6).
//
// Depende só do luxon global (o Odoo já carrega; no Node o script injeta).

export const TZ = "America/Sao_Paulo";
export const TEAM_ID = 16; // crm.team "Inbound Sétima" — RN1 (mesmo critério da v1)
const DT = () => globalThis.luxon.DateTime;

// ------------------------------------------------------------------ formatação pt-BR
const nbsp = / | /g;
export const fmtInt = (n) => Math.round(n || 0).toLocaleString("pt-BR");
export const fmtBrl = (v) =>
    "R$ " + Math.round(v || 0).toLocaleString("pt-BR", { maximumFractionDigits: 0 });
export function fmtBrlCurto(v) {
    const n = v || 0;
    if (Math.abs(n) >= 1e6) return `R$ ${(n / 1e6).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mi`;
    if (Math.abs(n) >= 1e3) return `R$ ${(n / 1e3).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil`;
    return fmtBrl(n);
}
export const pct = (a, b) => (b ? (a * 100) / b : 0);
export const fmtPct = (v) => `${(Math.round((v || 0) * 10) / 10).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
// percentual pequeno (CTR), onde 1 casa esconde a diferença entre 1,0% e 1,04%
export const fmtPct2 = (v) => `${(Math.round((v || 0) * 100) / 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;
export const fmtDate = (d) => (d ? d.setZone(TZ).toFormat("dd/MM/yyyy") : "—");
export function fmtHoras(h) {
    if (h === null || h === undefined) return "—";
    if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`;
    if (h < 48) return `${fmtInt(h)} h`;
    return `${fmtInt(h / 24)} d`;
}
export function fmtIntervalo(a, b) {
    if (!a) return `todo o histórico até ${b.toFormat("dd/MM/yyyy")}`;
    if (a.hasSame(b, "day")) return a.toFormat("dd/MM/yyyy");
    if (a.hasSame(b, "month")) return `${a.toFormat("dd")}–${b.toFormat("dd/MM/yyyy")}`;
    if (a.hasSame(b, "year")) return `${a.toFormat("dd/MM")}–${b.toFormat("dd/MM/yyyy")}`;
    return `${a.toFormat("dd/MM/yyyy")}–${b.toFormat("dd/MM/yyyy")}`;
}
export function fmtIntervaloCurto(a, b) {
    if (!a) return "todo o histórico";
    if (a.hasSame(b, "day")) return a.toFormat("dd/MM");
    if (a.hasSame(b, "month")) return `${a.toFormat("dd")}–${b.toFormat("dd/MM")}`;
    return `${a.toFormat("dd/MM")}–${b.toFormat("dd/MM")}`;
}
// Template com placeholders {chave}: o texto nunca é concatenado à mão (causa do B1).
export function tpl(modelo, vals) {
    return modelo
        .replace(/\{(\w+)\}/g, (_, k) => (vals[k] === undefined || vals[k] === null ? "" : String(vals[k])))
        .replace(nbsp, " ")
        .replace(/ {2,}/g, " ")
        .trim();
}
const sinal = (n) => (n > 0 ? `+${fmtInt(n)}` : n < 0 ? `–${fmtInt(-n)}` : "0");

// ------------------------------------------------------------------ período (RN4, RN6)
export const PRESETS = [
    { key: "this_month", label: "Este mês" },
    { key: "prev_month", label: "Mês anterior" },
    { key: "7d", label: "7 dias" },
    { key: "30d", label: "30 dias" },
    { key: "90d", label: "90 dias" },
    { key: "quarter", label: "Trimestre" },
    { key: "year", label: "Este ano" },
    { key: "all", label: "Tudo" },
    { key: "custom", label: "Personalizado" },
];

/** Período e período de comparação (mesma duração, imediatamente anterior — RN4). */
export function periodo(preset, fromIso, toIso, now) {
    const hoje = (now || DT().now()).setZone(TZ).startOf("day");
    let start = null;
    let end = hoje;
    if (preset === "7d") start = hoje.minus({ days: 6 });
    else if (preset === "30d") start = hoje.minus({ days: 29 });
    else if (preset === "90d") start = hoje.minus({ days: 89 });
    else if (preset === "this_month") start = hoje.startOf("month");
    else if (preset === "quarter") start = hoje.startOf("quarter");
    else if (preset === "year") start = hoje.startOf("year");
    else if (preset === "prev_month") {
        start = hoje.minus({ months: 1 }).startOf("month");
        end = start.endOf("month").startOf("day");
    } else if (preset === "custom") {
        start = fromIso ? DT().fromISO(fromIso, { zone: TZ }).startOf("day") : hoje.startOf("month");
        end = toIso ? DT().fromISO(toIso, { zone: TZ }).startOf("day") : hoje;
        if (end < start) [start, end] = [end, start];
    }
    end = end.endOf("day");
    let prevStart = null;
    let prevEnd = null;
    if (start) {
        if (preset === "this_month" || preset === "prev_month" || preset === "quarter" || preset === "year") {
            // calendário: mesmos dias do mês/trimestre/ano anterior (01–15/10 → 01–15/09)
            const unit = preset === "year" ? { years: 1 } : preset === "quarter" ? { months: 3 } : { months: 1 };
            prevStart = start.minus(unit);
            prevEnd = preset === "prev_month" ? prevStart.endOf("month") : end.minus(unit).endOf("day");
        } else {
            const dias = Math.round(end.startOf("day").diff(start, "days").days) + 1;
            prevEnd = start.minus({ days: 1 }).endOf("day");
            prevStart = start.minus({ days: dias });
        }
    }
    return {
        preset, start, end, prevStart, prevEnd,
        label: fmtIntervalo(start, end),
        labelCurto: fmtIntervaloCurto(start, end),
        prevLabel: prevStart ? fmtIntervalo(prevStart, prevEnd) : null,
        prevLabelCurto: prevStart ? fmtIntervaloCurto(prevStart, prevEnd) : null,
        dias: start ? Math.round(end.diff(start, "days").days) : null,
        terminaHoje: end.hasSame(hoje, "day"),
    };
}
/** Data local → string UTC do banco ("yyyy-MM-dd HH:mm:ss"). */
export const toUtcSql = (d) => d.toUTC().toFormat("yyyy-MM-dd HH:mm:ss");
export const fromUtcSql = (s) => (s ? DT().fromSQL(s, { zone: "utc" }).setZone(TZ) : null);
const fromDateStr = (s) => (s ? DT().fromISO(s, { zone: TZ }) : null);

// ------------------------------------------------------------------ domínios (RN1)
export const BASE_DOMAIN = [["team_id", "=", TEAM_ID], ["type", "=", "opportunity"], ["active", "in", [true, false]]];
/** Data de entrada do lead = criação no Pipedrive (migrados) senão criação no Odoo (v1). */
export function entradaDomain(a, b) {
    const rng = (f) => [...(a ? [[f, ">=", toUtcSql(a)]] : []), [f, "<=", toUtcSql(b)]];
    const pd = rng("x_pipedrive_add_time");
    const cd = rng("create_date");
    return [
        "|",
        ...Array(pd.length).fill("&"), ["x_pipedrive_add_time", "!=", false], ...pd,
        ...Array(cd.length).fill("&"), ["x_pipedrive_add_time", "=", false], ...cd,
    ];
}

// ------------------------------------------------------------------ texto / HTML
const ENTIDADES = { "&nbsp;": " ", "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&#x27;": "'" };
export function stripHtml(html) {
    return String(html || "")
        .replace(/<br\s*\/?>/gi, " ")
        .replace(/<\/(p|div|li)>/gi, " ")
        .replace(/<[^>]+>/g, "")
        .replace(/&[#\w]+;/g, (e) => ENTIDADES[e] ?? " ")
        .replace(/\s+/g, " ")
        .trim();
}
const RE_ESTRUTURADO = /cnpj|raz[ãa]o social|capital social|endere[çc]o|\bcep\b|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}|natureza jur[íi]dica|inscri[çc][ãa]o estadual/i;
export const isBlocoEstruturado = (t) => t.length > 120 && RE_ESTRUTURADO.test(t);

// ------------------------------------------------------------------ classificação das ações (RN5)
// Palavra-chave só separa tipos de MENSAGEM e nunca gera "Reunião": reunião exige evento de
// agenda ou atividade do tipo Reunião (dado estruturado).
export const TIPOS_ACAO = [
    { key: "whatsapp", label: "WhatsApp / DataCrazy", icon: "fa-whatsapp", color: "#047857", contato: true },
    { key: "email", label: "E-mail", icon: "fa-envelope-o", color: "#b45309", contato: true },
    { key: "ligacao", label: "Ligação", icon: "fa-phone", color: "#0e7490", contato: true },
    { key: "convite", label: "Convite para agendar", icon: "fa-calendar-plus-o", color: "#6d28d9", contato: true },
    { key: "reuniao", label: "Reunião agendada/realizada", icon: "fa-handshake-o", color: "#1d4ed8", contato: true },
    { key: "pesquisa", label: "Pesquisa / qualificação", icon: "fa-search", color: "#57534e", contato: false },
    { key: "outro", label: "Outros", icon: "fa-sticky-note-o", color: "#94a3b8", contato: false },
];
export const TIPO = Object.fromEntries(TIPOS_ACAO.map((t) => [t.key, t]));
const REGRAS_TEXTO = [
    ["convite", /agenda\b|agendar|agendamento|marcar(mos)?\b|marcamos|reuni[ãa]o|disponibilidade|\bmeet\b|invite/],
    ["whatsapp", /datacrazy|datacray|whats|wpp|\bzap\b|mensagem/],
    ["email", /e-?mail/],
    ["ligacao", /liga[çc]|ligu|telefon|api4com|caixa postal/],
    ["pesquisa", /site|cnpj|linkedin|capital social|pesquis|qualific|\bicp\b|raz[ãa]o social/],
];
export function classificarTexto(texto) {
    const t = (texto || "").toLowerCase();
    for (const [k, re] of REGRAS_TEXTO) if (re.test(t)) return k;
    return "outro";
}
// "Sem sucesso": mesmo critério da v1 (tentativa registrada sem resposta).
export const RE_SEM_SUCESSO = /tentativa|sem contato|n[ãa]o atend|sem resposta|inv[áa]lid/;

// ------------------------------------------------------------------ campanhas (apelidos, L8)
export const PALETA = ["#1d4ed8", "#b45309", "#047857", "#be185d", "#6d28d9", "#0e7490", "#4d7c0f", "#9a3412"];
export const COR_SEM = "#78716c";
export function apelidoAutomatico(nome) {
    const limpo = String(nome || "")
        .replace(/\[[^\]]*\]/g, " ")
        .replace(/^[\s\-–—|:]+|[\s\-–—|:]+$/g, "")
        .replace(/\s*[-–—]\s*/g, " – ")
        .replace(/\s+/g, " ")
        .trim();
    return limpo || String(nome || "").trim();
}
export function mapaCampanhas(apelidos) {
    const m = new Map();
    for (const a of apelidos || []) {
        if (a.x_name) m.set(a.x_name.trim(), { apelido: (a.x_apelido || "").trim() || apelidoAutomatico(a.x_name), cor: a.x_cor || null });
    }
    return m;
}

// ------------------------------------------------------------------ etapas
const norm = (s) =>
    String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
        .replace(/\b(setima|brandspot|abm)\b/g, "").replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim()
        .replace(/^leads$/, "lead");
/**
 * Etapa mais avançada alcançada = posição da etapa ATUAL no funil da equipe 16 (método da v1:
 * não usa histórico); ganho conta em todas. Etapas de outra equipe (ex.: "Oportunidade", de
 * leads migrados) são casadas pelo nome — na v1 elas caíam em "Lead" por engano.
 */
export function rankEtapas(stages) {
    const porId = new Map(stages.map((s, i) => [s.id, i]));
    const porNome = new Map(stages.map((s, i) => [norm(s.name), i]));
    return (stageTuple) => {
        if (!stageTuple) return 0;
        if (porId.has(stageTuple[0])) return porId.get(stageTuple[0]);
        return porNome.get(norm(stageTuple[1])) ?? 0;
    };
}
const idxNome = (stages, re, fb) => {
    const i = stages.findIndex((s) => re.test(norm(s.name)));
    return i >= 0 ? i : fb;
};

// ------------------------------------------------------------------ helpers
function rank(items, keyFn) {
    const m = new Map();
    for (const it of items) {
        const k = keyFn(it);
        m.set(k, (m.get(k) || 0) + 1);
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]), "pt-BR"));
}
export function mediana(arr) {
    if (!arr.length) return null;
    const s = [...arr].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
/** Delta com polaridade (§7.4): % só com base anterior ≥ 10; abaixo, absoluto e cor neutra. */
export function delta(cur, prev, { inverso = false, prevLabel = "" } = {}) {
    if (prev === null || prev === undefined) return null;
    const d = cur - prev;
    const usaPct = prev >= 10;
    const bom = inverso ? d < 0 : d > 0;
    return {
        valor: d,
        texto: usaPct && d !== 0 ? `${sinal(d)} (${d > 0 ? "+" : "–"}${fmtPct(Math.abs(pct(d, prev)))})` : sinal(d),
        seta: d > 0 ? "fa-arrow-up" : d < 0 ? "fa-arrow-down" : "fa-minus",
        classe: !usaPct || d === 0 ? "neutro" : bom ? "bom" : "ruim",
        tooltip: `${prevLabel}: ${typeof prev === "number" ? fmtInt(prev) : prev}`,
    };
}
const nomeLead = (l) => {
    if (!l) return "";
    const empresa = (l.partner_name || l.name || "").trim();
    const contato = (l.contact_name || "").trim();
    const partes = [empresa, contato].filter(Boolean);
    const unicas = partes.filter((p, i) => partes.findIndex((q) => q.toLowerCase() === p.toLowerCase()) === i);
    return unicas.join(" · ") || l.email_from || `#${l.id}`;
};
export { nomeLead };

// ------------------------------------------------------------------ cálculo principal
/**
 * @param raw  registros carregados por data.js
 * @param per  resultado de periodo()
 * @param opts { now, dim, logTipo, campSort }
 */
export function calcular(raw, per, opts = {}) {
    const now = (opts.now || DT().now()).setZone(TZ);
    const hoje = now.startOf("day");
    const { start, end, prevStart, prevEnd } = per;
    const inRange = (dt, a, b) => !!dt && (!a || dt >= a) && dt <= b;
    const stages = raw.stages;
    const nStages = stages.length;
    const rankOf = rankEtapas(stages);
    const iMql = idxNome(stages, /^mql/, 1);
    const iSql = idxNome(stages, /^sql/, Math.min(3, nStages - 1));
    const tagDC = new Set(raw.tagDataCrazy || []);
    const camp = mapaCampanhas(raw.apelidos);

    // ---------------- leads (coorte = entraram no período)
    const prep = (l) => {
        const entrada = fromUtcSql(l.x_pipedrive_add_time) || fromUtcSql(l.create_date);
        const won = l.won_status === "won";
        const lost = l.won_status === "lost";
        const campNome = l.campaign_id ? l.campaign_id[1] : "";
        const ap = campNome ? camp.get(campNome.trim()) : null;
        return {
            ...l, entrada, won, lost,
            aberto: !won && !lost && l.active !== false,
            reached: won ? nStages : rankOf(l.stage_id),
            campanha: campNome ? (ap ? ap.apelido : apelidoAutomatico(campNome)) : "Sem campanha",
            campanhaNome: campNome || "Sem campanha",
            campanhaCor: ap && ap.cor ? ap.cor : null,
            conjunto: l.x_meta_conjunto || "Sem conjunto",
            criativo: l.x_meta_anuncio || "Sem criativo",
            plataforma: l.source_id ? l.source_id[1] : "Sem origem",
            etapa: won ? "Ganho" : lost ? "Perdido" : (l.stage_id ? l.stage_id[1] : "Sem etapa"),
            datacrazy: (l.tag_ids || []).some((t) => tagDC.has(t)),
            titulo: nomeLead(l),
        };
    };
    const leadsById = new Map();
    for (const l of raw.leadsExtra || []) leadsById.set(l.id, prep(l));
    const leads = (raw.leads || []).map(prep).filter((l) => inRange(l.entrada, start, end));
    for (const l of leads) leadsById.set(l.id, l);
    const leadsPrev = prevStart ? (raw.leadsPrev || []).map(prep).filter((l) => inRange(l.entrada, prevStart, prevEnd)) : null;
    const cohortIds = new Set(leads.map((l) => l.id));
    const total = leads.length;
    const countReached = (arr, i) => arr.filter((l) => l.reached >= i).length;

    // ---------------- ações (notas/e-mails + atividades concluídas + eventos de agenda)
    const acoesAll = [];
    for (const m of raw.mensagens || []) {
        const texto = stripHtml(m.body) || (m.subject || "").trim();
        if (!texto) continue;
        const tipo = classificarTexto(texto);
        acoesAll.push({
            key: "m" + m.id, dt: fromUtcSql(m.date), leadId: m.res_id,
            autor: m.author_id ? m.author_id[1] : "—", tipo, texto,
            semSucesso: RE_SEM_SUCESSO.test(texto.toLowerCase()),
            origem: m.message_type === "email" ? "E-mail" : "Nota",
        });
    }
    const eventosDeAtividade = new Set();
    for (const a of raw.atividades || []) {
        if (a.calendar_event_id) eventosDeAtividade.add(a.calendar_event_id[0]);
        if (a.active || !a.date_done) continue;
        const texto = [a.activity_type_id && a.activity_type_id[1], a.summary, stripHtml(a.feedback), stripHtml(a.note)]
            .filter(Boolean).join(" · ");
        let tipo;
        if (a.activity_category === "meeting") tipo = "reuniao";
        else if (a.activity_category === "phonecall") tipo = "ligacao";
        else if (/mail/i.test(a.activity_type_id ? a.activity_type_id[1] : "")) tipo = "email";
        else tipo = classificarTexto(texto);
        acoesAll.push({
            key: "a" + a.id, dt: fromDateStr(a.date_done).set({ hour: 12 }), leadId: a.res_id,
            autor: a.user_id ? a.user_id[1] : "—", tipo, texto,
            semSucesso: RE_SEM_SUCESSO.test(texto.toLowerCase()), origem: "Atividade", atividade: true,
        });
    }
    for (const e of raw.eventos || []) {
        if (!e.opportunity_id) continue;
        acoesAll.push({
            key: "e" + e.id, dt: fromUtcSql(e.create_date), leadId: e.opportunity_id[0],
            autor: e.user_id ? e.user_id[1] : "—", tipo: "reuniao",
            texto: tpl("Reunião na agenda: {nome} · {quando}", { nome: e.name, quando: fromUtcSql(e.start).toFormat("dd/MM HH:mm") }),
            semSucesso: false, origem: "Agenda",
        });
    }
    acoesAll.sort((a, b) => b.dt - a.dt || (a.key < b.key ? 1 : -1));
    const acoes = acoesAll.filter((a) => inRange(a.dt, start, end));
    const acoesPrev = prevStart ? acoesAll.filter((a) => inRange(a.dt, prevStart, prevEnd)) : null;

    // ---------------- 1º contato (B8): primeiro toque de saída por pessoa ou automação de contato
    const ehContato = (a) => TIPO[a.tipo].contato || (a.atividade && a.tipo !== "pesquisa");
    const primeiro = new Map();
    for (const a of acoesAll) {
        if (!cohortIds.has(a.leadId) || !ehContato(a)) continue;
        const l = leadsById.get(a.leadId);
        if (!l.entrada || a.dt < l.entrada) continue;
        if (!primeiro.has(a.leadId) || a.dt < primeiro.get(a.leadId)) primeiro.set(a.leadId, a.dt);
    }
    const horas = leads.filter((l) => primeiro.has(l.id)).map((l) => primeiro.get(l.id).diff(l.entrada, "hours").hours);
    const medianaH = mediana(horas);
    const ate1 = horas.filter((h) => h <= 1).length;
    const ate24 = horas.filter((h) => h <= 24).length;
    const semContato = leads.filter((l) => !primeiro.has(l.id));
    const tocouAlgumaVez = new Set(acoesAll.filter((a) => ehContato(a)).map((a) => a.leadId));
    const semContatoNunca = leads.filter((l) => !tocouAlgumaVez.has(l.id));

    // ---------------- reuniões (RN5: só dado estruturado)
    const reunioesAgendadas = (a, b) => {
        let n = 0;
        for (const e of raw.eventos || []) if (inRange(fromUtcSql(e.create_date), a, b)) n++;
        for (const at of raw.atividades || []) {
            if (at.activity_category !== "meeting") continue;
            if (at.calendar_event_id) continue; // já contado pelo evento
            if (inRange(fromUtcSql(at.create_date), a, b)) n++;
        }
        return n;
    };
    const reunioesRealizadas = (a, b) => {
        let n = 0;
        for (const e of raw.eventos || []) {
            const s = fromUtcSql(e.start);
            if (e.active !== false && s <= now && inRange(s, a, b)) n++;
        }
        for (const at of raw.atividades || []) {
            if (at.activity_category !== "meeting" || at.active || !at.date_done) continue;
            if (at.calendar_event_id && (raw.eventos || []).some((e) => e.id === at.calendar_event_id[0])) continue;
            if (inRange(fromDateStr(at.date_done), a, b)) n++;
        }
        return n;
    };
    const reun = reunioesAgendadas(start, end);
    const reunReal = reunioesRealizadas(start, end);
    const reunPrev = prevStart ? reunioesAgendadas(prevStart, prevEnd) : null;

    // ---------------- funil (coorte)
    const funnelOf = (arr) => {
        const steps = stages.map((s, i) => ({ key: s.id, name: s.name, idx: i, count: countReached(arr, i) }));
        steps.push({ key: "won", name: "Ganho", idx: nStages, count: arr.filter((l) => l.won).length });
        return steps;
    };
    const metas = new Map((raw.metas || []).filter((m) => m.x_taxa_alvo).map((m) => [norm(m.x_etapa), m.x_taxa_alvo]));
    const fSteps = funnelOf(leads);
    // A meta é da passagem, não da etapa: só vale quando a etapa anterior no funil é mesmo a
    // origem que a meta pressupõe (MQL vem de Lead; Oportunidade vem de SQL). SQL vem de
    // Discovery, então a meta de SQL não é comparável linha a linha — ela aparece no rodapé
    // de metas do card, que soma as duas etapas.
    const ORIGEM_META = { mql: "lead", "oportunidade setima": "sql" };
    const funil = fSteps.map((s, i) => {
        const anterior = i ? fSteps[i - 1].count : null;
        const conv = anterior ? pct(s.count, anterior) : null;
        const origemOk = i > 0 && ORIGEM_META[norm(s.name)] === norm(fSteps[i - 1].name);
        const meta = origemOk ? metas.get(norm(s.name)) : undefined;
        return {
            ...s,
            width: total ? Math.max(s.count ? 2 : 0, pct(s.count, total)) : 0,
            pctTotal: fmtPct(pct(s.count, total)),
            conv: i === 0 || !anterior ? null : fmtPct(conv),
            convClasse: meta === undefined || conv === null ? "neutro" : conv >= meta ? "bom" : "ruim",
            convTitulo: meta === undefined ? "Conversão da etapa anterior (sem meta configurada)" : `Meta: ${fmtPct(meta)}`,
            metaTexto: meta === undefined ? "" : `meta ${fmtPct(meta)}`,
            zero: s.count === 0,
            perdidosAqui: s.key === "won" ? 0 : leads.filter((l) => l.lost && l.reached === i).length,
        };
    });
    // Metas do processo: as três passagens que a Sétima acompanha, ponta a ponta (a etapa
    // Discovery fica no meio do caminho entre MQL e SQL, por isso MQL→SQL é de duas etapas).
    const contaEtapa = (nome) => {
        const alvo = norm(nome);
        const st = fSteps.find((x) => norm(x.name) === alvo);
        return st ? st.count : null;
    };
    const CHAIN = [
        { key: "lead_mql", de: "Lead", para: "MQL", padrao: 22.5,
          nota: "Lead qualificado pelo marketing sobre o total que entrou." },
        { key: "mql_sql", de: "MQL", para: "SQL", padrao: 50,
          nota: "De MQL a SQL. Passa por Discovery: veja as duas etapas no funil ao lado." },
        { key: "sql_opp", de: "SQL", para: "Oportunidade Setima", padrao: 50,
          nota: "De SQL a oportunidade com proposta em jogo." },
    ];
    const metasFunil = CHAIN.map((c) => {
        const de = c.de === "Lead" ? total : contaEtapa(c.de);
        const para = contaEtapa(c.para);
        const real = de ? pct(para || 0, de) : null;
        const meta = metas.has(norm(c.para)) ? metas.get(norm(c.para)) : c.padrao;
        return {
            key: c.key, rotulo: `${c.de} → ${c.para === "Oportunidade Setima" ? "Oportunidade" : c.para}`,
            de: de || 0, para: para || 0,
            real: real === null ? "—" : fmtPct(real), realRaw: real,
            meta: fmtPct(meta), metaRaw: meta,
            // a barra mostra o real contra a meta (100% = meta batida)
            largura: real === null ? 0 : Math.min(100, (real * 100) / (meta || 1)),
            classe: real === null ? "neutro" : real >= meta ? "bom" : real >= meta * 0.8 ? "atencao" : "ruim",
            texto: real === null ? "sem base no período"
                : tpl("{p} de {d} {n}", { p: fmtInt(para || 0), d: fmtInt(de), n: c.de === "Lead" ? "leads" : c.de + "s" }),
            nota: c.nota,
        };
    });
    const funilNota = total && (per.dias === null ? false : per.dias < 29 || per.terminaHoje)
        ? "Leads recentes ainda em maturação; parte deles pode avançar nas próximas semanas."
        : "";

    // ---------------- saúde da base (leads do período, situação de hoje)
    const temProximaAtividade = new Set(
        (raw.atividades || []).filter((a) => a.active && fromDateStr(a.date_deadline) >= hoje).map((a) => a.res_id)
    );
    const abertos = leads.filter((l) => l.aberto);
    const parados = abertos.filter((l) => {
        const u = fromUtcSql(l.date_last_stage_update) || l.entrada;
        return u && now.diff(u, "days").days > 7 && !temProximaAtividade.has(l.id);
    });
    const semProxima = abertos.filter((l) => !temProximaAtividade.has(l.id));
    const perdidos = leads.filter((l) => l.lost);
    const motivos = rank(perdidos.filter((l) => l.lost_reason_id), (l) => l.lost_reason_id[1]);
    const situacao = rank(leads, (l) => l.etapa).map(([k, n]) => ({
        key: k, label: k, count: n,
        color: k === "Perdido" ? "#b91c1c" : k === "Ganho" ? "#047857"
            : ["#bfdbfe", "#60a5fa", "#2563eb", "#1e40af", "#172554"][Math.min(4, Math.max(0, stages.findIndex((s) => s.name === k)))],
    }));
    const amostra = (arr) => arr.slice(0, 5).map((l) => l.titulo).join(", ") + (arr.length > 5 ? "…" : "");
    const saude = [
        { key: "parados", label: "Parados há mais de 7 dias", hint: "abertos, sem mudar de etapa há 7+ dias e sem atividade futura", count: parados.length, ids: parados.map((l) => l.id), nomes: amostra(parados), classe: parados.length ? "atencao" : "" },
        { key: "sem_proxima", label: "Sem próxima atividade agendada", hint: "abertos sem atividade com prazo a partir de hoje", count: semProxima.length, ids: semProxima.map((l) => l.id), nomes: amostra(semProxima), classe: semProxima.length ? "atencao" : "" },
        { key: "sem_contato", label: "Sem nenhum contato registrado", hint: "nenhum WhatsApp, e-mail, ligação, convite, reunião ou atividade concluída", count: semContatoNunca.length, ids: semContatoNunca.map((l) => l.id), nomes: amostra(semContatoNunca), classe: semContatoNunca.length ? "atencao" : "" },
        { key: "perdidos", label: "Perdidos", hint: motivos.length ? tpl("motivo mais frequente: {m} ({n})", { m: motivos[0][0], n: motivos[0][1] }) : perdidos.length ? "motivo de perda não informado" : "", count: perdidos.length, ids: perdidos.map((l) => l.id), nomes: amostra(perdidos), classe: "" },
    ];

    // ---------------- KPIs (todos respeitam o filtro)
    const mql = countReached(leads, iMql);
    const sql = countReached(leads, iSql);
    const dl = (cur, prev, o = {}) => delta(cur, prev, { prevLabel: per.prevLabel, ...o });
    const kpis = [
        { key: "leads", icon: "fa-user-plus", label: "Leads", value: fmtInt(total), raw: total,
          sub: "novos no período", delta: dl(total, leadsPrev && leadsPrev.length),
          info: "Leads inbound (equipe Inbound Sétima, ativos e perdidos) com data de entrada no período. Entrada = criação no Pipedrive para migrados, senão criação no Odoo." },
        { key: "mql", icon: "fa-check", label: "MQL", value: fmtInt(mql), raw: mql,
          sub: tpl("{p} dos leads", { p: fmtPct(pct(mql, total)) }), delta: dl(mql, leadsPrev && countReached(leadsPrev, iMql)),
          info: "Leads do período cuja etapa atual é MQL ou posterior (ou ganhos). Critério de negócio: empresa que investe mais de R$ 100 mil/mês em marketing." },
        { key: "sql", icon: "fa-star", label: "SQL+", value: fmtInt(sql), raw: sql,
          sub: tpl("{p} dos MQLs", { p: fmtPct(pct(sql, mql)) }), delta: dl(sql, leadsPrev && countReached(leadsPrev, iSql)),
          info: "Leads do período cuja etapa atual é SQL, Oportunidade Sétima ou ganho." },
        { key: "reunioes", icon: "fa-handshake-o", label: "Reuniões", value: fmtInt(reun), raw: reun,
          sub: tpl("{n} realizadas", { n: fmtInt(reunReal) }), delta: dl(reun, reunPrev),
          info: "Só dado estruturado (RN5): eventos de agenda ligados a leads inbound ou atividades do tipo Reunião criados no período. Realizadas: evento já passado e não cancelado, ou atividade Reunião concluída. Mensagens pedindo agenda contam como “Convite para agendar”, não como reunião." },
        { key: "contato", icon: "fa-clock-o", label: "Tempo até 1º contato", value: fmtHoras(medianaH), raw: medianaH,
          sub: horas.length ? tpl("{p} em até 24 h", { p: fmtPct(pct(ate24, horas.length)) }) : "nenhum lead do período contatado",
          delta: null,
          info: "Mediana, em horas corridas (D1), entre a entrada do lead e o primeiro toque de saída: WhatsApp/DataCrazy, e-mail, ligação, convite, reunião ou atividade concluída. Notas de pesquisa/enriquecimento não contam." },
    ];
    if (prevStart) {
        const horasPrev = (() => {
            const pm = new Map();
            const prevIds = new Map((leadsPrev || []).map((l) => [l.id, l]));
            for (const a of acoesAll) {
                const l = prevIds.get(a.leadId);
                if (!l || !ehContato(a) || a.dt < l.entrada) continue;
                if (!pm.has(l.id) || a.dt < pm.get(l.id)) pm.set(l.id, a.dt);
            }
            return [...pm.entries()].map(([id, dt]) => dt.diff(prevIds.get(id).entrada, "hours").hours);
        })();
        const mp = mediana(horasPrev);
        if (mp !== null && medianaH !== null) {
            // polaridade inversa (menos horas = melhor); cor só com base anterior ≥ 10 contatados
            const d = Math.round(medianaH) - Math.round(mp);
            kpis[4].delta = {
                valor: d,
                texto: d === 0 ? "0 h" : `${d > 0 ? "+" : "–"}${fmtInt(Math.abs(d))} h`,
                seta: d > 0 ? "fa-arrow-up" : d < 0 ? "fa-arrow-down" : "fa-minus",
                classe: horasPrev.length < 10 || d === 0 ? "neutro" : d < 0 ? "bom" : "ruim",
                tooltip: `${per.prevLabel}: ${fmtHoras(mp)}`,
            };
        }
    }
    if (!prevStart) for (const k of kpis) k.delta = null;

    // ---------------- acumulado do processo (fixo — A5) + linha do período
    const contratos = (raw.contratos || [])
        .map((r) => ({ ...r, fechado: fromDateStr(r.x_studio_data_de_ganho) || fromUtcSql(r.date_closed), valor: r.expected_revenue || 0 }))
        .filter((c) => c.fechado);
    const desdeCfg = (raw.ajustes || {}).acumulado_desde;
    const desde = desdeCfg ? fromDateStr(desdeCfg) : contratos.length ? contratos.reduce((m, c) => (c.fechado < m ? c.fechado : m), contratos[0].fechado) : null;
    const validos = contratos.filter((c) => !desde || c.fechado >= desde.startOf("day")).sort((a, b) => b.fechado - a.fechado);
    const noPeriodo = validos.filter((c) => inRange(c.fechado, start, end));
    const receitaTotal = validos.reduce((t, c) => t + c.valor, 0);
    const receitaPeriodo = noPeriodo.reduce((t, c) => t + c.valor, 0);
    const conta = (d) => {
        const m = /^\s*\d+\/\d+\s*-\s*([^-]+?)\s*-/.exec(d.name || "");
        return (m ? m[1] : d.partner_id ? d.partner_id[1] : "").trim();
    };
    const acumulado = {
        desde: desde ? fmtDate(desde) : null,
        valor: fmtBrl(receitaTotal), valorRaw: receitaTotal,
        nContratos: validos.length,
        apoio: validos.length
            ? tpl("{n} {c} · ticket médio {t}", { n: fmtInt(validos.length), c: validos.length === 1 ? "contrato" : "contratos", t: fmtBrlCurto(receitaTotal / validos.length) })
            : "nenhum contrato marcado como “Originado no Inbound”",
        lista: validos.slice(0, 3).map((c) => ({
            id: c.id, nome: c.name, conta: conta(c), data: fmtDate(c.fechado), valor: fmtBrl(c.valor),
            novo: noPeriodo.some((x) => x.id === c.id),
        })),
        todosIds: validos.map((c) => c.id),
        periodoTexto: tpl("No período ({p}): {v} · {n} {c}", {
            p: per.labelCurto, v: fmtBrl(receitaPeriodo), n: fmtInt(noPeriodo.length), c: noPeriodo.length === 1 ? "contrato" : "contratos",
        }),
        periodoValorRaw: receitaPeriodo, periodoN: noPeriodo.length,
        contas: historicoContas(raw, validos, contratos, conta),
    };

    // ---------------- aquisição: entrada por dia/semana/mês e campanha
    const fonte = opts.serie === "mql" ? leads.filter((l) => l.reached >= iMql) : leads;
    const campRank = rank(leads, (l) => l.campanha);
    const coresUsadas = new Set();
    const campColor = new Map();
    for (const [k] of campRank) {
        const l = leads.find((x) => x.campanha === k);
        if (k === "Sem campanha") campColor.set(k, COR_SEM);
        else if (l.campanhaCor) { campColor.set(k, l.campanhaCor); coresUsadas.add(l.campanhaCor); }
    }
    let pi = 0;
    for (const [k] of campRank) {
        if (campColor.has(k)) continue;
        while (coresUsadas.has(PALETA[pi % PALETA.length]) && pi < PALETA.length * 2) pi++;
        campColor.set(k, PALETA[pi % PALETA.length]);
        coresUsadas.add(PALETA[pi % PALETA.length]);
        pi++;
    }
    const firstDt = start || (leads.length ? leads.reduce((m, l) => (l.entrada < m ? l.entrada : m), end) : end);
    const spanDias = Math.max(1, Math.round(end.diff(firstDt, "days").days));
    const unit = spanDias <= 45 ? "day" : spanDias <= 200 ? "week" : "month";
    const timeline = serie(fonte, (l) => l.entrada, (l) => l.campanha, campColor, firstDt, end, unit);
    const legendaCamp = rank(fonte, (l) => l.campanha).map(([k, n]) => ({
        key: k, label: k, count: n, color: campColor.get(k),
        nomeCompleto: [...new Set(leads.filter((l) => l.campanha === k).map((l) => l.campanhaNome))].join(" | "),
    }));

    // ---------------- resultado por dimensão (§7.6)
    const dimKey = opts.dim || "campanha";
    let linhas = rank(leads, (l) => l[dimKey]).map(([k, n]) => {
        const arr = leads.filter((l) => l[dimKey] === k);
        const m = countReached(arr, iMql);
        return {
            key: k, leads: n, share: fmtPct(pct(n, total)),
            mql: m, pctMql: fmtPct(pct(m, n)), pctMqlRaw: pct(m, n),
            sql: countReached(arr, iSql),
            ganhos: arr.filter((l) => l.won).length,
            perdidos: arr.filter((l) => l.lost).length,
            cor: dimKey === "campanha" ? campColor.get(k) : null,
            titulo: dimKey === "campanha" ? [...new Set(arr.map((l) => l.campanhaNome))].join(" | ") : k,
            ids: arr.map((l) => l.id),
        };
    });
    const sortKey = opts.sort || "leads";
    const sortDir = opts.sortDir === "asc" ? 1 : -1;
    const sortVal = (r) => (sortKey === "key" ? r.key : sortKey === "pctMql" ? r.pctMqlRaw : r[sortKey]);
    linhas.sort((a, b) => {
        const va = sortVal(a);
        const vb = sortVal(b);
        if (typeof va === "string") return sortDir * va.localeCompare(vb, "pt-BR");
        return sortDir * (va - vb) || b.leads - a.leads;
    });
    const maxL = Math.max(1, ...linhas.map((r) => r.leads));
    linhas.forEach((r) => (r.width = (r.leads * 100) / maxL));
    const totalLinha = {
        leads: total, mql, pctMql: fmtPct(pct(mql, total)), sql,
        ganhos: leads.filter((l) => l.won).length, perdidos: perdidos.length,
    };

    // ---------------- operação (B7, B9)
    const tocados = new Set(acoes.map((a) => a.leadId));
    const tocadosNovos = [...tocados].filter((id) => cohortIds.has(id)).length;
    const porTipo = TIPOS_ACAO.map((t) => ({
        ...t,
        total: acoes.filter((a) => a.tipo === t.key).length,
        semSucesso: acoes.filter((a) => a.tipo === t.key && a.semSucesso).length,
    }));
    const tipoColor = new Map(TIPOS_ACAO.map((t) => [t.key, t.color]));
    const timelineAcoes = serie(acoes, (a) => a.dt, (a) => a.tipo, tipoColor, firstDt, end, unit);
    const porPessoa = rank(acoes, (a) => a.autor).map(([k, n]) => ({ key: k, count: n, width: pct(n, Math.max(1, acoes.length)) }));
    const dcN = leads.filter((l) => l.datacrazy).length;
    const operacao = {
        tocados: tocados.size, tocadosNovos, tocadosAnteriores: tocados.size - tocadosNovos,
        tocadosTexto: tpl("{t} ({n} novos + {a} anteriores)", { t: fmtInt(tocados.size), n: fmtInt(tocadosNovos), a: fmtInt(tocados.size - tocadosNovos) }),
        toquesPorLead: tocados.size ? (acoes.length / tocados.size).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) : "—",
        cobertura: tpl("{n}/{t} enviados ao DataCrazy ({p})", { n: fmtInt(dcN), t: fmtInt(total), p: fmtPct(pct(dcN, total)) }),
        coberturaN: dcN,
        dist: { ate1: ate1, de1a24: ate24 - ate1, mais24: horas.length - ate24, semContato: semContato.length },
        totalAcoes: acoes.length,
        deltaAcoes: prevStart ? dl(acoes.length, acoesPrev.length) : null,
    };

    // ---------------- registro de atividades (A1): até 100 no período, paginação no cliente
    const LIMITE = 100;
    const filtroTipo = opts.logTipo || "all";
    const logFiltrado = acoes.filter((a) => filtroTipo === "all" || a.tipo === filtroTipo);
    const ontem = hoje.minus({ days: 1 });
    const log = logFiltrado.slice(0, LIMITE).map((a) => {
        const l = leadsById.get(a.leadId);
        const estruturado = isBlocoEstruturado(a.texto);
        const dia = a.dt.startOf("day");
        return {
            key: a.key, leadId: a.leadId, tipo: TIPO[a.tipo], semSucesso: a.semSucesso,
            titulo: l ? l.titulo : `Lead #${a.leadId}`, etapa: l ? l.etapa : "",
            resumo: estruturado ? "Dados da empresa registrados" : a.texto,
            completo: a.texto, longo: estruturado || a.texto.length > 160, estruturado,
            quando: a.dt.toFormat("dd/MM/yyyy HH:mm"), autor: a.autor, origem: a.origem,
            dia: dia.hasSame(hoje, "day") ? "Hoje" : dia.hasSame(ontem, "day") ? "Ontem" : dia.toFormat("dd/MM"),
        };
    });

    // última ação registrada por lead (alimenta a tabela "Em jogo")
    const ultimaAcao = new Map();
    for (const a of acoesAll) {
        const atual = ultimaAcao.get(a.leadId);
        if (!atual || a.dt > atual.dt) {
            ultimaAcao.set(a.leadId, { dt: a.dt, texto: a.texto, tipoLabel: TIPO[a.tipo].label });
        }
    }

    // ---------------- mídia paga × CRM (D3)
    const midia = calcularMidia(raw, per, {
        leads, leadsPrev, iMql, iSql, countReached, campColor,
        receitaPeriodo, receitaTotal, nContratos: validos.length,
        todosLeads: (raw.todosLeads || []).map((l) => ({
            entrada: fromUtcSql(l.x_pipedrive_add_time) || fromUtcSql(l.create_date),
            campanhaNome: l.campaign_id ? l.campaign_id[1] : "",
        })),
        frente: opts.frente,
    });

    // ---------------- criativos (D4) e pipeline aberto (D5)
    const criativos = calcularCriativos(raw, per, {
        leads, countReached, iMql, iSql, frente: midia.frente || opts.frente,
        campanhasFrente: midia.campanhasFrente || new Set(),
        dimCriativo: opts.dimCriativo,
    });
    const emJogo = calcularEmJogo(raw, { now, rankOf, iMql, ultimaAcao });

    // ---------------- faixa do topo: leitura em Z, tudo o que importa antes da rolagem
    const doMidia = (lista, chave) => (lista || []).find((x) => x.key === chave) || null;
    const invKpi = doMidia(midia.kpis, "investimento");
    const cplKpi = doMidia(midia.cruzamento, "cpl");
    const faixa = [
        ...kpis.map((k) => ({ ...k, destaque: k.key === "leads" })),
        ...(invKpi ? [{ key: "investimento", icon: "fa-money", label: "Investimento",
                        value: invKpi.value, sub: midia.frente, delta: invKpi.delta || null,
                        info: "Investimento em mídia no período, só da frente selecionada na seção Mídia." }] : []),
        ...(cplKpi ? [{ key: "cpl", icon: "fa-tag", label: "CPL no CRM",
                        value: cplKpi.value, sub: "investimento ÷ leads no CRM", delta: cplKpi.delta || null,
                        info: cplKpi.info }] : []),
        { key: "receita", icon: "fa-trophy", label: "Receita no período",
          value: fmtBrl(acumulado.periodoValorRaw || 0),
          sub: tpl("{n} contrato(s) com ganho no período", { n: fmtInt(acumulado.periodoN || 0) }),
          info: "Contratos originados no inbound com data de ganho dentro do período." },
    ];
    // chips da operação (a seção Operação saiu; o que era útil subiu para cá)
    const chips = [
        { key: "tocados", label: "Leads tocados", valor: operacao.tocadosTexto,
          info: "Leads inbound com pelo menos uma ação no período, de qualquer data de entrada." },
        { key: "toques", label: "Toques por lead", valor: operacao.toquesPorLead,
          info: "Ações registradas no período ÷ leads tocados." },
        { key: "automacao", label: "Cobertura da automação", valor: operacao.cobertura,
          info: "Leads do período com a tag DataCrazy (enviados ao WhatsApp pela integração)." },
        { key: "contato", label: "1º contato", info: "Distribuição do tempo até o primeiro toque de saída.",
          valor: tpl("≤1 h {a} · 1–24 h {b} · >24 h {c} · sem contato {d}", {
              a: fmtInt(operacao.dist.ate1), b: fmtInt(operacao.dist.de1a24),
              c: fmtInt(operacao.dist.mais24), d: fmtInt(operacao.dist.semContato) }) },
        { key: "emjogo", label: "Em jogo agora", info: "Leads abertos na equipe Inbound, hoje, fora do filtro de período.",
          valor: tpl("{n} abertos · {s} sem próxima atividade", { n: fmtInt(emJogo.total), s: fmtInt(emJogo.semProxima) }) },
    ];

    return {
        periodo: per, total, kpis, faixa, chips, midia, criativos, emJogo, acumulado, funil, metasFunil, funilNota, saude, situacao,
        donut: donut(situacao), timeline, legendaCamp, linhas, totalLinha, dimKey,
        operacao, porTipo, timelineAcoes, porPessoa, log, logTotal: logFiltrado.length, logLimite: LIMITE,
        // valores crus para reconciliação
        _rec: {
            leads: total, mql, sql, reunioes: reun, reunioesRealizadas: reunReal,
            perdidos: perdidos.length, ganhos: leads.filter((l) => l.won).length,
            mediana1oContatoHoras: medianaH, contatados: horas.length,
            datacrazy: dcN, acoes: acoes.length, leadsTocados: tocados.size,
            receitaAcumulada: receitaTotal, contratosAcumulados: validos.length,
            contas: acumulado.contas.map((k) => ({ conta: k.nome, propostas: k.nPropostas, fechado: k.fechadoRaw, aberto: k.abertoRaw, perdidas: k.nPerdido })),
            receitaPeriodo, contratosPeriodo: noPeriodo.length,
            funil: Object.fromEntries(fSteps.map((s) => [s.name, s.count])),
            leadsAnterior: leadsPrev ? leadsPrev.length : null,
            midia: midia.temDados ? midia._rec : null,
            criativos: criativos.temDados ? criativos._rec : null,
            emJogo: emJogo._rec,
            parados: parados.length, semProxima: semProxima.length, semContato: semContatoNunca.length,
        },
    };
}

/**
 * Histórico das contas originadas no inbound (A5+): todas as propostas da conta em qualquer
 * pipeline — ganhas, em aberto e perdidas —, para mostrar a expansão do cliente que o
 * inbound trouxe. Proposta = oportunidade da conta fora do pipeline Inbound e fora do card
 * de acompanhamento do ABM (data.js). Não muda com o filtro de período.
 */
export function historicoContas(raw, validos, contratos, contaDe) {
    const porId = new Map();
    for (const d of [...(raw.negociosConta || []), ...contratos]) if (!porId.has(d.id)) porId.set(d.id, d);
    const contas = new Map();
    for (const d of porId.values()) {
        const pid = d.partner_id ? d.partner_id[0] : 0;
        if (!contas.has(pid)) contas.set(pid, { id: pid, nome: d.partner_id ? d.partner_id[1] : contaDe(d), itens: [] });
        const status = d.won_status === "won" ? "ganho" : d.won_status === "lost" || d.active === false ? "perdido" : "aberto";
        const fechado = fromDateStr(d.x_studio_data_de_ganho) || fromUtcSql(d.date_closed);
        const data = status === "aberto" ? fromUtcSql(d.create_date) : fechado || fromUtcSql(d.create_date);
        contas.get(pid).itens.push({
            id: d.id, nome: d.name, status, valorRaw: d.expected_revenue || 0, data,
            etapa: d.stage_id ? d.stage_id[1] : "",
        });
    }
    const ordem = { aberto: 0, ganho: 1, perdido: 2 };
    const ROTULO = { aberto: "Em aberto", ganho: "Ganho", perdido: "Perdido" };
    const comContrato = new Set(validos.map((c) => (c.partner_id ? c.partner_id[0] : 0)));
    return [...contas.values()]
        .filter((k) => comContrato.has(k.id))
        .map((k) => {
            const soma = (st) => k.itens.filter((i) => i.status === st).reduce((t, i) => t + i.valorRaw, 0);
            const n = (st) => k.itens.filter((i) => i.status === st).length;
            const fechadoRaw = soma("ganho");
            const abertoRaw = soma("aberto");
            const nPropostas = k.itens.length;
            const nGanho = n("ganho");
            const nPerdido = n("perdido");
            const decididas = nGanho + nPerdido;
            return {
                id: k.id, nome: k.nome, nPropostas, nGanho, nAberto: n("aberto"), nPerdido,
                fechadoRaw, abertoRaw, potencialRaw: fechadoRaw + abertoRaw,
                fechado: fmtBrlCurto(fechadoRaw), aberto: fmtBrlCurto(abertoRaw),
                lblGanho: tpl("{n} {p}", { n: fmtInt(nGanho), p: nGanho === 1 ? "contrato" : "contratos" }),
                lblAberto: tpl("{n} {p}", { n: fmtInt(n("aberto")), p: n("aberto") === 1 ? "proposta" : "propostas" }),
                lblPerdido: nPerdido === 1 ? "proposta" : "propostas",
                titulo: tpl("Conta {c} · {n} {p} enviadas", { c: k.nome, n: fmtInt(nPropostas), p: nPropostas === 1 ? "proposta" : "propostas" }),
                resumo: tpl("Potencial da conta: {v} (fechado + em aberto){x}", {
                    v: fmtBrl(fechadoRaw + abertoRaw),
                    x: decididas ? ` · ${fmtInt(nGanho)} de ${fmtInt(decididas)} propostas decididas ganhas` : "",
                }),
                itens: k.itens
                    .sort((a, b) => ordem[a.status] - ordem[b.status] || (b.data && a.data ? b.data - a.data : 0))
                    .map((i) => ({
                        id: i.id, nome: i.nome, status: i.status, rotulo: ROTULO[i.status],
                        valor: i.valorRaw ? fmtBrl(i.valorRaw) : "valor não registrado",
                        meta: i.status === "aberto"
                            ? tpl("{e} · desde {d}", { e: i.etapa, d: fmtDate(i.data) })
                            : fmtDate(i.data),
                    })),
                todosIds: k.itens.map((i) => i.id),
            };
        })
        .sort((a, b) => b.potencialRaw - a.potencialRaw);
}

function serie(items, dtFn, keyFn, colorMap, from, end, unit) {
    const buckets = [];
    let cur = from.startOf(unit === "week" ? "week" : unit);
    while (cur <= end && buckets.length < 400) {
        buckets.push({ start: cur, end: cur.endOf(unit), by: {}, total: 0 });
        cur = cur.plus({ [unit + "s"]: 1 });
    }
    for (const it of items) {
        const dt = dtFn(it);
        const b = dt && buckets.find((x) => dt >= x.start && dt <= x.end);
        if (b) {
            const k = keyFn(it);
            b.by[k] = (b.by[k] || 0) + 1;
            b.total += 1;
        }
    }
    const max = Math.max(1, ...buckets.map((b) => b.total));
    const fmt = unit === "month" ? "MM/yy" : "dd/MM";
    const passo = Math.ceil(buckets.length / 10);
    return {
        unit: unit === "day" ? "por dia" : unit === "week" ? "por semana" : "por mês",
        max, hasData: buckets.some((b) => b.total),
        bars: buckets.map((b, i) => ({
            key: i, label: b.start.toFormat(fmt), showLabel: buckets.length <= 10 || i % passo === 0,
            total: b.total,
            title: `${b.start.toFormat("dd/MM")}${unit !== "day" ? "–" + b.end.toFormat("dd/MM") : ""}: ${b.total}` +
                Object.entries(b.by).map(([k, n]) => ` · ${k}: ${n}`).join(""),
            segs: Object.entries(b.by).map(([k, n]) => ({ key: k, height: (n * 100) / max, color: colorMap.get(k) || COR_SEM })),
        })),
    };
}

function donut(items) {
    const total = items.reduce((t, i) => t + i.count, 0);
    let acc = 0;
    return {
        total,
        segs: items.filter((i) => i.count).map((i) => {
            const len = (i.count * 100) / (total || 1);
            const seg = { key: i.key, color: i.color, dash: `${len} ${100 - len}`, offset: 25 - acc };
            acc += len;
            return seg;
        }),
    };
}

// ------------------------------------------------------------------ mídia paga (§D3)
// Uma linha por campanha e dia (modelo x_vivaz_inb_midia, carga do Meta Ads). O cruzamento
// com o CRM é por NOME da campanha: o lead traz o nome em campaign_id (UTM) e a linha de
// mídia traz o nome na plataforma. Comparação sem acento, sem caixa e sem espaços nas pontas.
export const normCamp = (s) =>
    String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

export const FRENTES = ["Sétima", "BrandSpot", "Outros"];

const moeda0 = (v) => `R$ ${fmtInt(v || 0)}`;
// custos unitários (CPL, CPM, CPC, CAC) com centavos: arredondar para o real esconde a diferença
const moeda2 = (v) => (v === null || v === undefined || !isFinite(v)
    ? "—"
    : `R$ ${Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const razao = (a, b) => (b ? a / b : null);
const fmtRazao = (v) => (v === null ? "—" : `${(Math.round(v * 10) / 10).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}×`);

/**
 * Bloco "Mídia" do relatório.
 * @param raw      registros de data.js (usa raw.midia)
 * @param per      período
 * @param ctx      { leads, leadsPrev, iMql, iSql, countReached, receitaPeriodo, receitaTotal,
 *                   nContratos, campColor, frente }
 */
export function calcularMidia(raw, per, ctx) {
    const linhasMidia = (raw.midia || []).map((m) => ({
        ...m, dt: fromDateStr(m.x_data), campNorm: normCamp(m.x_campanha),
        inv: m.x_investimento || 0,
    })).filter((m) => m.dt);
    const vazio = { temDados: false, frentes: [], campanhas: [], kpis: [], cruzamento: [], serie: null };
    if (!linhasMidia.length) return vazio;

    const { start, end, prevStart, prevEnd } = per;
    const dentro = (m, a, b) => (!a || m.dt >= a.startOf("day")) && m.dt <= b.endOf("day");
    const frentesTotais = FRENTES.map((f) => ({
        key: f, label: f,
        investimento: linhasMidia.filter((m) => m.x_frente === f).reduce((t, m) => t + m.inv, 0),
    })).filter((f) => f.investimento > 0);
    const frente = frentesTotais.some((f) => f.key === ctx.frente) ? ctx.frente
        : (frentesTotais[0] ? frentesTotais[0].key : "Sétima");
    const daFrente = (m) => frente === "Todas" || m.x_frente === frente;

    const soma = (arr) => arr.reduce((t, m) => ({
        inv: t.inv + m.inv, imp: t.imp + (m.x_impressoes || 0), cli: t.cli + (m.x_cliques || 0),
        link: t.link + (m.x_cliques_link || 0), lpv: t.lpv + (m.x_lpv || 0),
        leads: t.leads + (m.x_leads_plataforma || 0),
    }), { inv: 0, imp: 0, cli: 0, link: 0, lpv: 0, leads: 0 });

    const noPeriodo = linhasMidia.filter((m) => daFrente(m) && dentro(m, start, end));
    const noAnterior = prevStart ? linhasMidia.filter((m) => daFrente(m) && dentro(m, prevStart, prevEnd)) : null;
    const tudo = linhasMidia.filter(daFrente);
    const P = soma(noPeriodo);
    const A = noAnterior ? soma(noAnterior) : null;
    const T = soma(tudo);

    // ---- campanhas da frente e os leads do CRM que vieram delas
    const campanhasFrente = new Map(); // normalizado -> nome exibido
    for (const m of tudo) if (!campanhasFrente.has(m.campNorm)) campanhasFrente.set(m.campNorm, m.x_campanha);
    const leadsDaMidia = (ctx.leads || []).filter((l) => campanhasFrente.has(normCamp(l.campanhaNome)));
    const leadsPrevMidia = (ctx.leadsPrev || []).filter((l) => campanhasFrente.has(normCamp(l.campanhaNome)));
    const mqlN = ctx.countReached(leadsDaMidia, ctx.iMql);
    const sqlN = ctx.countReached(leadsDaMidia, ctx.iSql);

    const dl = (cur, prev, o = {}) => (A ? delta(cur, prev, { prevLabel: per.prevLabel, ...o }) : null);
    const ctr = razao(P.cli, P.imp);
    const kpis = [
        { key: "investimento", icon: "fa-money", label: "Investimento", value: moeda0(P.inv),
          sub: P.inv ? tpl("{d} dias com veiculação", { d: fmtInt(new Set(noPeriodo.map((m) => m.x_data)).size) }) : "sem veiculação no período",
          delta: dl(P.inv, A && A.inv),
          info: "Soma do valor gasto nas campanhas da frente selecionada, por dia, como a plataforma reporta." },
        { key: "impressoes", icon: "fa-eye", label: "Impressões", value: fmtInt(P.imp),
          sub: tpl("CPM {v}", { v: P.imp ? moeda2((P.inv / P.imp) * 1000) : "—" }), delta: dl(P.imp, A && A.imp),
          info: "Total de exibições dos anúncios no período. CPM = custo por mil impressões." },
        { key: "cliques", icon: "fa-mouse-pointer", label: "Cliques", value: fmtInt(P.cli),
          sub: tpl("CTR {c} · CPC {p}", { c: ctr === null ? "—" : fmtPct2(ctr * 100), p: P.cli ? moeda2(P.inv / P.cli) : "—" }),
          delta: dl(P.cli, A && A.cli),
          info: "Cliques em qualquer parte do anúncio. CTR = cliques ÷ impressões; CPC = investimento ÷ cliques." },
        { key: "leads_plataforma", icon: "fa-bullhorn", label: "Leads na plataforma", value: fmtInt(P.leads),
          sub: tpl("CPL {v}", { v: P.leads ? moeda2(P.inv / P.leads) : "—" }), delta: dl(P.leads, A && A.leads),
          info: "Leads que a plataforma atribui às campanhas (janela 1 dia de visualização / 7 dias de clique). Pode divergir do CRM: é a conversão vista pelo Meta, não o registro criado no Odoo." },
    ];

    const nL = leadsDaMidia.length;
    const cruzamento = [
        { key: "leads_crm", label: "Leads no CRM vindos de mídia", value: fmtInt(nL),
          sub: P.leads ? tpl("{p} do que a plataforma contou", { p: fmtPct(pct(nL, P.leads)) }) : "—",
          delta: A ? delta(nL, leadsPrevMidia.length, { prevLabel: per.prevLabel }) : null,
          info: "Leads do período (equipe Inbound Sétima, ativos e perdidos) cuja campanha de origem é uma das campanhas desta frente. O casamento é pelo nome da campanha (UTM × plataforma)." },
        { key: "cpl", label: "CPL no CRM", value: moeda2(razao(P.inv, nL)),
          sub: "investimento ÷ leads no CRM", info: "Custo por lead efetivamente registrado no CRM — a métrica que vale para a operação." },
        { key: "cpmql", label: "Custo por MQL", value: moeda2(razao(P.inv, mqlN)),
          sub: tpl("{n} MQL · {p} dos leads", { n: fmtInt(mqlN), p: fmtPct(pct(mqlN, nL)) }),
          info: "Investimento ÷ MQLs entre os leads de mídia do período." },
        { key: "cpsql", label: "Custo por SQL+", value: moeda2(razao(P.inv, sqlN)),
          sub: tpl("{n} SQL+ · {p} dos MQLs", { n: fmtInt(sqlN), p: fmtPct(pct(sqlN, mqlN)) }),
          info: "Investimento ÷ leads que chegaram a SQL ou além." },
        { key: "retorno", label: "Retorno no período", value: fmtRazao(razao(ctx.receitaPeriodo, P.inv)),
          sub: tpl("{r} de receita ÷ {i}", { r: fmtBrlCurto(ctx.receitaPeriodo), i: fmtBrlCurto(P.inv) }),
          info: "Receita dos contratos com data no período ÷ investimento do período. Contrato e mídia raramente caem no mesmo mês: o número do acumulado é o que mede o processo." },
    ];

    // ---- acumulado (não muda com o filtro), para falar de CAC e retorno de verdade
    const diasTudo = tudo.map((m) => m.x_data).sort();
    const acumulado = {
        investimento: moeda0(T.inv), investimentoRaw: T.inv,
        receita: fmtBrl(ctx.receitaTotal),
        retorno: fmtRazao(razao(ctx.receitaTotal, T.inv)),
        cac: moeda2(razao(T.inv, ctx.nContratos)),
        nContratos: ctx.nContratos,
        leadsPlataforma: T.leads,
        desde: diasTudo.length ? fmtDate(fromDateStr(diasTudo[0])) : "—",
        ate: diasTudo.length ? fmtDate(fromDateStr(diasTudo[diasTudo.length - 1])) : "—",
        texto: tpl("{i} investidos · {r} de receita · retorno {x}", {
            i: fmtBrlCurto(T.inv), r: fmtBrlCurto(ctx.receitaTotal), x: fmtRazao(razao(ctx.receitaTotal, T.inv)),
        }),
    };

    // ---- por campanha, no período
    const porCamp = new Map();
    for (const m of noPeriodo) {
        const r = porCamp.get(m.campNorm) || { key: m.campNorm, nome: m.x_campanha, inv: 0, imp: 0, cli: 0, leadsMeta: 0 };
        r.inv += m.inv; r.imp += m.x_impressoes || 0; r.cli += m.x_cliques || 0; r.leadsMeta += m.x_leads_plataforma || 0;
        porCamp.set(m.campNorm, r);
    }
    const campanhas = [...porCamp.values()].map((r) => {
        const arr = leadsDaMidia.filter((l) => normCamp(l.campanhaNome) === r.key);
        const m = ctx.countReached(arr, ctx.iMql);
        const s = ctx.countReached(arr, ctx.iSql);
        return {
            key: r.key, nome: r.nome, apelido: apelidoAutomatico(r.nome),
            cor: (ctx.campColor && ctx.campColor.get(apelidoAutomatico(r.nome))) || null,
            investimento: moeda0(r.inv), investimentoRaw: r.inv,
            impressoes: fmtInt(r.imp), cliques: fmtInt(r.cli),
            ctr: r.imp ? fmtPct2(pct(r.cli, r.imp)) : "—",
            cpm: r.imp ? moeda2((r.inv / r.imp) * 1000) : "—",
            leadsMeta: r.leadsMeta, leadsCrm: arr.length,
            cpl: moeda2(razao(r.inv, arr.length)),
            mql: m, custoMql: moeda2(razao(r.inv, m)), sql: s, custoSql: moeda2(razao(r.inv, s)),
            ids: arr.map((l) => l.id),
        };
    }).sort((a, b) => b.investimentoRaw - a.investimentoRaw);
    const maxInv = Math.max(1, ...campanhas.map((c) => c.investimentoRaw));
    campanhas.forEach((c) => (c.width = (c.investimentoRaw * 100) / maxInv));
    const totalCamp = {
        investimento: moeda0(P.inv), impressoes: fmtInt(P.imp), cliques: fmtInt(P.cli),
        ctr: P.imp ? fmtPct2(pct(P.cli, P.imp)) : "—", cpm: P.imp ? moeda2((P.inv / P.imp) * 1000) : "—",
        leadsMeta: P.leads, leadsCrm: nL, cpl: moeda2(razao(P.inv, nL)),
        mql: mqlN, custoMql: moeda2(razao(P.inv, mqlN)), sql: sqlN, custoSql: moeda2(razao(P.inv, sqlN)),
    };

    // ---- série mensal: investimento × leads no CRM × CPL (todo o período carregado)
    const porMes = new Map();
    const chaveMes = (dt) => dt.toFormat("yyyy-MM");
    for (const m of tudo) {
        const k = chaveMes(m.dt);
        const r = porMes.get(k) || { key: k, dt: m.dt.startOf("month"), inv: 0, leadsMeta: 0, leadsCrm: 0 };
        r.inv += m.inv; r.leadsMeta += m.x_leads_plataforma || 0;
        porMes.set(k, r);
    }
    for (const l of (ctx.todosLeads || [])) {
        if (!l.entrada || !campanhasFrente.has(normCamp(l.campanhaNome))) continue;
        const k = chaveMes(l.entrada);
        const r = porMes.get(k) || { key: k, dt: l.entrada.startOf("month"), inv: 0, leadsMeta: 0, leadsCrm: 0 };
        r.leadsCrm += 1;
        porMes.set(k, r);
    }
    const meses = [...porMes.values()].sort((a, b) => a.dt - b.dt);
    const maxMes = Math.max(1, ...meses.map((r) => r.inv));
    const serie = {
        hasData: meses.some((r) => r.inv > 0),
        bars: meses.map((r, i) => ({
            key: r.key, label: r.dt.toFormat("MM/yy"),
            showLabel: meses.length <= 14 || i % Math.ceil(meses.length / 12) === 0,
            height: (r.inv * 100) / maxMes,
            dentro: (!start || r.dt.endOf("month") >= start) && r.dt <= end,
            investimento: moeda0(r.inv), leadsCrm: r.leadsCrm, leadsMeta: r.leadsMeta,
            cpl: r.leadsCrm ? moeda2(r.inv / r.leadsCrm) : "—",
            title: `${r.dt.toFormat("MM/yyyy")}: ${moeda0(r.inv)} · ${r.leadsCrm} leads no CRM · ${r.leadsMeta} na plataforma`,
        })),
    };

    return {
        temDados: true, frente, campanhasFrente,
        frentes: frentesTotais.map((f) => ({ ...f, rotulo: `${f.label} · ${moeda0(f.investimento)}` })),
        kpis, cruzamento, acumulado, campanhas, totalCamp, serie,
        semVeiculacao: P.inv === 0,
        semLeadsCrm: P.inv > 0 && nL === 0,
        cobertura: tpl("mídia carregada de {a} a {b}", { a: acumulado.desde, b: acumulado.ate }),
        _rec: { investimento: P.inv, impressoes: P.imp, cliques: P.cli, leadsPlataforma: P.leads, leadsCrm: nL,
                mql: mqlN, sql: sqlN, investimentoAcumulado: T.inv },
    };
}

// ---------------------------------------------------------------- criativos (D4)
// Rastreamento de criativo: de qual anúncio veio cada lead. O lado do CRM é exato por dia
// (x_meta_anuncio no lead); o lado do investimento é mensal, porque o nível de anúncio por
// dia não cabe no snapshot — por isso o custo é sempre rotulado como "meses do período".
export function calcularCriativos(raw, per, ctx) {
    const { start, end } = per;
    const linhas = (raw.criativos || []).map((c) => ({
        ...c, dt: fromDateStr(c.x_data_ini), inv: c.x_investimento || 0,
        adNorm: normCamp(c.x_anuncio), cjNorm: normCamp(c.x_conjunto),
    })).filter((c) => c.dt);
    const daFrente = (c) => ctx.frente === "Todas" || c.x_frente === ctx.frente;
    // mês entra se qualquer dia dele cair no período
    const noPeriodo = linhas.filter((c) => daFrente(c)
        && (!start || c.dt.endOf("month") >= start) && c.dt.startOf("month") <= end);

    const dim = ctx.dimCriativo === "conjunto" ? "conjunto" : "criativo";
    const chaveMidia = (c) => (dim === "conjunto" ? c.cjNorm : c.adNorm);
    const chaveLead = (l) => normCamp(dim === "conjunto" ? l.conjunto : l.criativo);
    // leads do período que vieram de mídia desta frente (o casamento é pelo nome da campanha)
    const leadsMidia = (ctx.leads || []).filter((l) => ctx.campanhasFrente.has(normCamp(l.campanhaNome)));

    const mapa = new Map();
    const pega = (k, rotulo) => {
        if (!mapa.has(k)) {
            mapa.set(k, { key: k, rotulo, conjuntos: new Set(), campanhas: new Set(),
                          inv: 0, imp: 0, cli: 0, leadsMeta: 0, leads: [] });
        }
        return mapa.get(k);
    };
    for (const c of noPeriodo) {
        const r = pega(chaveMidia(c), dim === "conjunto" ? c.x_conjunto : c.x_anuncio);
        r.inv += c.inv; r.imp += c.x_impressoes || 0; r.cli += c.x_cliques || 0;
        r.leadsMeta += c.x_leads_plataforma || 0;
        if (c.x_conjunto) r.conjuntos.add(c.x_conjunto);
        if (c.x_campanha) r.campanhas.add(c.x_campanha);
    }
    for (const l of leadsMidia) {
        const rotulo = dim === "conjunto" ? l.conjunto : l.criativo;
        const r = pega(chaveLead(l), rotulo);
        r.leads.push(l);
        if (l.conjunto && l.conjunto !== "Sem conjunto") r.conjuntos.add(l.conjunto);
        if (l.campanhaNome && l.campanhaNome !== "Sem campanha") r.campanhas.add(l.campanhaNome);
    }

    const itens = [...mapa.values()].map((r) => {
        const mql = ctx.countReached(r.leads, ctx.iMql);
        const sql = ctx.countReached(r.leads, ctx.iSql);
        const ganhos = r.leads.filter((l) => l.won).length;
        const temInv = r.inv > 0;
        return {
            key: r.key, rotulo: r.rotulo || "—",
            conjunto: [...r.conjuntos].join(" · ") || "—",
            campanha: [...r.campanhas].map(apelidoAutomatico).join(" · ") || "—",
            investimento: temInv ? moeda0(r.inv) : "—", investimentoRaw: r.inv,
            impressoes: r.imp ? fmtInt(r.imp) : "—",
            cliques: r.cli ? fmtInt(r.cli) : "—",
            ctr: r.imp ? fmtPct2(pct(r.cli, r.imp)) : "—",
            leadsMeta: r.leadsMeta, leads: r.leads.length,
            cpl: temInv && r.leads.length ? moeda2(r.inv / r.leads.length) : "—",
            mql, pctMql: r.leads.length ? fmtPct(pct(mql, r.leads.length)) : "—",
            custoMql: temInv && mql ? moeda2(r.inv / mql) : "—",
            sql, ganhos,
            semCrm: temInv && r.leads.length === 0,
            semMidia: !temInv && r.leads.length > 0,
            ids: r.leads.map((l) => l.id),
        };
    }).filter((r) => r.investimentoRaw > 0 || r.leads > 0)
      .sort((a, b) => b.leads - a.leads || b.investimentoRaw - a.investimentoRaw);
    const maxL = Math.max(1, ...itens.map((r) => r.leads));
    itens.forEach((r) => (r.width = (r.leads * 100) / maxL));

    const tInv = itens.reduce((t, r) => t + r.investimentoRaw, 0);
    const tLeads = itens.reduce((t, r) => t + r.leads, 0);
    const tMql = itens.reduce((t, r) => t + r.mql, 0);
    const total = {
        investimento: tInv ? moeda0(tInv) : "—", leads: tLeads, mql: tMql,
        sql: itens.reduce((t, r) => t + r.sql, 0),
        ganhos: itens.reduce((t, r) => t + r.ganhos, 0),
        cpl: tInv && tLeads ? moeda2(tInv / tLeads) : "—",
        custoMql: tInv && tMql ? moeda2(tInv / tMql) : "—",
        pctMql: tLeads ? fmtPct(pct(tMql, tLeads)) : "—",
        impressoes: "—", cliques: "—", ctr: "—", leadsMeta: itens.reduce((t, r) => t + r.leadsMeta, 0),
    };
    const mesesDoPeriodo = [...new Set(noPeriodo.map((c) => c.x_mes))].sort();
    const desde = linhas.length ? linhas.map((c) => c.x_mes).sort()[0] : null;
    return {
        temDados: linhas.length > 0 || tLeads > 0,
        temMidia: linhas.length > 0,
        dim, itens, total,
        semLeads: itens.filter((r) => r.semCrm).length,
        nota: tpl("custo por {m}; o lado do CRM é exato por dia{d}", {
            m: mesesDoPeriodo.length === 1 ? "mês cheio (" + mesesDoPeriodo[0] + ")" : "mês cheio",
            d: desde ? " · mídia por criativo desde " + desde : "",
        }),
        _rec: { itens: itens.length, investimento: tInv, leads: tLeads, mql: tMql },
    };
}

// ---------------------------------------------------------------- em jogo (D5)
// Foto de hoje do pipeline aberto da equipe Inbound, por frente: etapa, dono, última ação
// registrada e a próxima atividade marcada. Não muda com o filtro de período — é o que
// está em jogo agora, que é o que a reunião de pipeline precisa ver.
export function calcularEmJogo(raw, ctx) {
    const abertos = raw.abertos || [];
    const hoje = (ctx.now || DT().now()).setZone(TZ).startOf("day");
    const frenteDaCampanha = (nome) => {
        const n = normCamp(nome);
        if (!n) return "Sem campanha";
        if (n.includes("brandspot")) return "BrandSpot";
        if (n.includes("setima")) return "Sétima";
        return "Outros";
    };
    const itens = abertos.map((l) => {
        const entrada = fromUtcSql(l.x_pipedrive_add_time) || fromUtcSql(l.create_date);
        const mudou = fromUtcSql(l.date_last_stage_update) || entrada;
        const ultima = ctx.ultimaAcao ? ctx.ultimaAcao.get(l.id) : null;
        const prazo = l.activity_date_deadline ? fromDateStr(l.activity_date_deadline) : null;
        const diasParado = mudou ? Math.floor(hoje.diff(mudou.startOf("day"), "days").days) : null;
        const diasSemAcao = ultima ? Math.floor(hoje.diff(ultima.dt.startOf("day"), "days").days) : null;
        const campNome = l.campaign_id ? l.campaign_id[1] : "";
        return {
            id: l.id, titulo: nomeLead(l),
            etapa: l.stage_id ? l.stage_id[1] : "Sem etapa",
            rank: ctx.rankOf ? ctx.rankOf(l.stage_id) : 0,
            frente: frenteDaCampanha(campNome),
            campanha: campNome ? apelidoAutomatico(campNome) : "Sem campanha",
            criativo: l.x_meta_anuncio || "—",
            dono: l.user_id ? l.user_id[1] : "Sem dono",
            valor: l.expected_revenue ? fmtBrl(l.expected_revenue) : "—",
            entrada: fmtDate(entrada),
            paradoDias: diasParado,
            parado: diasParado === null ? "—" : diasParado === 0 ? "hoje" : `${fmtInt(diasParado)} d`,
            paradoAlerta: diasParado !== null && diasParado > 7,
            ultima: ultima ? `${ultima.tipoLabel} · ${fmtDate(ultima.dt)}` : "sem ação registrada",
            ultimaTexto: ultima ? ultima.texto : "",
            semAcao: !ultima,
            semAcaoDias: diasSemAcao,
            proxima: prazo ? `${l.activity_summary || (l.activity_type_id ? l.activity_type_id[1] : "Atividade")} · ${fmtDate(prazo)}` : "sem próxima atividade",
            semProxima: !prazo,
            atrasada: prazo ? prazo < hoje : false,
        };
    }).sort((a, b) => b.rank - a.rank || (b.paradoDias || 0) - (a.paradoDias || 0));

    const porFrente = [];
    for (const f of [...FRENTES, "Sem campanha", "Outros"]) {
        const arr = itens.filter((i) => i.frente === f);
        if (arr.length) {
            porFrente.push({
                key: f, label: f, total: arr.length,
                mqlMais: arr.filter((i) => i.rank >= (ctx.iMql || 1)).length,
                semProxima: arr.filter((i) => i.semProxima).length,
            });
        }
    }
    return {
        temDados: itens.length > 0, itens, porFrente,
        total: itens.length,
        semProxima: itens.filter((i) => i.semProxima).length,
        parados: itens.filter((i) => i.paradoAlerta).length,
        _rec: { abertos: itens.length, semProxima: itens.filter((i) => i.semProxima).length },
    };
}
