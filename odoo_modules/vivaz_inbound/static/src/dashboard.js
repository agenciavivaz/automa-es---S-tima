/** @odoo-module **/
// Relatório de resultados · Inbound Sétima — v2 (CRM / Inbound Sétima / Dashboard v2).
// Mesmo mecanismo da v1: tela OWL (ir.actions.client) que lê o CRM ao vivo com a sessão de
// quem vê. Cálculo em calc.js (funções puras), leitura em data.js, renderização aqui.

import { Component, onMounted, onWillStart, onWillUnmount, useRef, useState } from "@odoo/owl";
import { registry } from "@web/core/registry";
import { useService } from "@web/core/utils/hooks";
import { router } from "@web/core/browser/router";
import { PRESETS, TZ, calcular, periodo, rankEtapas, toUtcSql } from "./calc";
import { carregar } from "./data";

const DIM_CRIATIVO = [
    { key: "criativo", label: "Por criativo" },
    { key: "conjunto", label: "Por conjunto" },
];
// Leitura em Z: o que decide vem primeiro (números do período), depois o funil com metas,
// depois a origem do resultado (mídia e criativo) e, no fim, o que está em jogo agora.
const SECOES = [
    { key: "resumo", label: "Resumo" },
    { key: "funil", label: "Funil e metas" },
    { key: "midia", label: "Mídia" },
    { key: "criativos", label: "Criativos" },
    { key: "pipeline", label: "Em jogo" },
];

export const GLOSSARIO = [
    ["Lead inbound", "Registro de crm.lead da equipe Inbound Sétima (id 16), tipo oportunidade, ativo ou perdido — mesmo critério da v1 (RN1)."],
    ["Leads no período", "Leads inbound com data de entrada no período: criação no Pipedrive (x_pipedrive_add_time) para migrados, senão criação no Odoo (create_date). Datas em America/Sao_Paulo."],
    ["MQL", "Lead do período cuja etapa atual é MQL ou posterior, ou ganho (método da v1: etapa atual, não o histórico). Critério de negócio: empresa que investe mais de R$ 100 mil/mês em marketing."],
    ["SQL+", "Lead do período na etapa SQL, Oportunidade Sétima ou ganho."],
    ["Taxa Lead→MQL", "MQL ÷ leads do período (mesma coorte)."],
    ["Reunião agendada", "Evento de agenda ligado a um lead inbound ou atividade do tipo Reunião, criado no período. Só dado estruturado (RN5)."],
    ["Reunião realizada", "Evento já passado e não cancelado, ou atividade Reunião concluída, no período."],
    ["Convite para agendar", "Mensagem/nota pedindo agenda. É uma tentativa: não conta como reunião."],
    ["Tempo até 1º contato", "Mediana, em horas corridas, entre a entrada do lead e o 1º toque de saída (WhatsApp/DataCrazy, e-mail, ligação, convite, reunião ou atividade concluída). Notas de pesquisa/enriquecimento não contam."],
    ["Receita acumulada do processo inbound", "Soma do valor esperado dos negócios ganhos marcados “Originado no Inbound”, em qualquer pipeline, desde a data de início configurada (padrão: 1º contrato). Não muda com o filtro."],
    ["Receita no período", "Mesmo critério, com data do contrato (Data de Ganho, senão data de fechamento do CRM) dentro do período."],
    ["Leads tocados", "Leads inbound com pelo menos uma ação no período, de qualquer data de entrada."],
    ["Sem sucesso", "Ação cujo texto indica tentativa sem resposta (tentativa, sem contato, não atende, sem resposta, inválido) — critério da v1."],
    ["Investimento", "Soma do valor gasto por dia nas campanhas da frente selecionada, como o Meta Ads reporta. Carregado no Odoo pelo modelo “Relatório Inbound · Mídia por dia”."],
    ["Leads na plataforma", "Conversões que o Meta atribui às campanhas (janela 1 dia de visualização / 7 dias de clique). Não é o mesmo que o lead registrado no CRM."],
    ["Leads no CRM vindos de mídia", "Leads do período cuja campanha de origem (UTM) casa, pelo nome, com uma campanha da frente selecionada."],
    ["CPL no CRM", "Investimento do período ÷ leads de mídia registrados no CRM no período."],
    ["Custo por MQL / SQL+", "Investimento do período ÷ MQLs (ou SQL+) entre os leads de mídia do período."],
    ["Retorno (ROAS)", "Receita ÷ investimento. No período usa a receita com data de contrato no período; no acumulado usa toda a receita originada no inbound sobre todo o investimento carregado."],
    ["CAC", "Investimento acumulado ÷ contratos ganhos originados no inbound."],
    ["Criativo", "Anúncio do Meta que originou o lead (campo “Anúncio” do lead, preenchido pela integração). O lado do CRM é exato por dia; o investimento por criativo é mensal, porque o nível de anúncio por dia não cabe no snapshot."],
    ["Conjunto de anúncios", "Agrupamento de segmentação dentro da campanha (campo “Conjunto” do lead)."],
    ["Metas do processo", "Lead→MQL, MQL→SQL e SQL→Oportunidade, comparadas com a meta configurada em Configurações › Metas por etapa. MQL→SQL passa por Discovery: as duas etapas aparecem separadas no funil."],
    ["Em jogo", "Leads abertos da equipe Inbound hoje (nem ganhos nem perdidos), com etapa, dono, última ação registrada e a próxima atividade marcada no Odoo. Não muda com o filtro de período."],
    ["Parado", "Dias desde a última mudança de etapa do lead aberto. Acima de 7 dias fica em vermelho."],
    ["Frente", "Separação das campanhas da conta de anúncios pelo nome: Sétima, BrandSpot e Outros. O relatório mostra a frente Sétima por padrão."],
    ["Histórico da conta", "Todas as propostas (oportunidades) das contas que fecharam contrato originado no inbound, em qualquer pipeline: ganhas, em aberto e perdidas. Ficam fora os leads do próprio Inbound e o card de acompanhamento da conta no ABM. Mostra a expansão do cliente que o inbound trouxe; não muda com o filtro."],
    ["Expansão de conta", "Propostas de expansão aparecem só no histórico da conta, dentro do card do acumulado. Não entram no funil, nos KPIs nem na receita acumulada sem a marcação “Originado no Inbound” (RN3)."],
];

export class VivazInboundDashboard extends Component {
    static template = "vivaz_inbound.Dashboard";
    static props = ["*"];

    setup() {
        this.orm = useService("orm");
        this.action = useService("action");
        this.presets = PRESETS;
        this.dimsCriativo = DIM_CRIATIVO;
        this.glossario = GLOSSARIO;
        this.root = useRef("root");
        const url = router.current || {};
        const presetOk = PRESETS.some((p) => p.key === url.period);
        this.state = useState({
            preset: presetOk ? url.period : "this_month",
            from: url.from || "",
            to: url.to || "",
            frente: url.frente || "Sétima",
            dimCriativo: "criativo",
            serie: "leads",
            loading: true,
            error: null,
            raw: null,
            per: null,
            glossarioAberto: false,
            secao: "resumo",
            imprimindo: false,
        });
        onWillStart(async () => {
            await this.load();
        });
        this._onScroll = () => this.spy();
        onMounted(() => this.root.el && this.root.el.addEventListener("scroll", this._onScroll, { passive: true }));
        onWillUnmount(() => this.root.el && this.root.el.removeEventListener("scroll", this._onScroll));
    }

    // ------------------------------------------------------------ estado na URL (§7.1)
    syncUrl() {
        const s = this.state;
        router.replaceState({
            period: s.preset,
            frente: s.frente,
            from: s.preset === "custom" ? s.from || undefined : undefined,
            to: s.preset === "custom" ? s.to || undefined : undefined,
        });
    }

    // -------------------------------------------------------------------- dados
    async load() {
        this.state.loading = true;
        this.state.error = null;
        try {
            const per = periodo(this.state.preset, this.state.from, this.state.to);
            const raw = await carregar(this.orm, per);
            raw.loadedAt = globalThis.luxon.DateTime.now().setZone(TZ);
            Object.assign(this.state, { raw, per });
            if (this.state.preset === "custom" && !this.state.from) {
                this.state.from = per.start.toISODate();
                this.state.to = per.end.toISODate();
            }
        } catch (e) {
            this.state.error = (e && (e.data?.message || e.message)) || String(e);
        } finally {
            this.state.loading = false;
            this.syncUrl();
        }
    }

    get relatorio() {
        if (!this.state.raw) return null;
        return calcular(this.state.raw, this.state.per, {
            serie: this.state.serie, frente: this.state.frente, dimCriativo: this.state.dimCriativo,
        });
    }

    get secoes() {
        return SECOES;
    }
    get atualizado() {
        return this.state.raw ? this.state.raw.loadedAt.toFormat("HH:mm") : "";
    }

    // ------------------------------------------------------------------ filtros
    async onPreset(key) {
        this.state.preset = key;
        if (key === "custom") {
            const per = this.state.per;
            this.state.from = this.state.from || (per && per.start ? per.start.toISODate() : "");
            this.state.to = this.state.to || (per ? per.end.toISODate() : "");
        }
        await this.load();
    }
    async onCustomDate(field, ev) {
        this.state[field] = ev.target.value;
        this.state.preset = "custom";
        if (this.state.from && this.state.to) await this.load();
    }
    setFrente(f) {
        this.state.frente = f;
        this.syncUrl();
    }
    setDimCriativo(key) {
        this.state.dimCriativo = key;
    }

    // ------------------------------------------------------------- navegação
    irPara(key) {
        const el = this.root.el && this.root.el.querySelector(`#vin_${key}`);
        if (el) {
            this.root.el.scrollTo({ top: el.offsetTop - 56, behavior: "smooth" });
            this.state.secao = key;
        }
    }
    spy() {
        const rootEl = this.root.el;
        if (!rootEl) return;
        let atual = this.secoes[0].key;
        for (const s of this.secoes) {
            const el = rootEl.querySelector(`#vin_${s.key}`);
            if (el && el.offsetTop - 80 <= rootEl.scrollTop) atual = s.key;
        }
        if (atual !== this.state.secao) this.state.secao = atual;
    }

    // ------------------------------------------------------------------- PDF (§7.10)
    async exportarPdf() {
        this.state.imprimindo = true;
        await new Promise((ok) => setTimeout(ok, 250));
        try {
            window.print();
        } finally {
            this.state.imprimindo = false;
        }
    }

    // ------------------------------------------------------------- abrir no Odoo
    abrirLeads(titulo, ids) {
        this.action.doAction({
            type: "ir.actions.act_window", name: titulo, res_model: "crm.lead",
            domain: [["id", "in", ids]], views: [[false, "list"], [false, "kanban"], [false, "form"]],
            context: { active_test: false }, target: "current",
        });
    }
    abrirLead(id) {
        this.action.doAction({
            type: "ir.actions.act_window", res_model: "crm.lead", res_id: id,
            views: [[false, "form"]], target: "current", context: { active_test: false },
        });
    }
    abrirKpi(key) {
        const r = this.relatorio;
        const per = this.state.per;
        const leads = this.state.raw.leads;
        const ids = (fn) => leads.filter(fn).map((l) => l.id);
        if (key === "leads") this.abrirLeads(`Leads · ${per.label}`, ids(() => true));
        else if (key === "mql" || key === "sql") {
            const nome = key === "mql" ? "MQL" : "SQL";
            const i = r.funil.findIndex((s) => s.name.toUpperCase().startsWith(nome));
            this.abrirStep(i);
        } else if (key === "reunioes") {
            this.action.doAction({
                type: "ir.actions.act_window", name: `Reuniões · ${per.label}`, res_model: "calendar.event",
                domain: [["opportunity_id", "in", this.state.raw.todosIds],
                    ...(per.start ? [["create_date", ">=", toUtcSql(per.start)]] : []), ["create_date", "<=", toUtcSql(per.end)]],
                views: [[false, "list"], [false, "form"]], target: "current",
            });
        } else if (key === "contato") {
            const h = r.saude.find((x) => x.key === "sem_contato");
            if (h && h.count) this.abrirLeads(`${h.label} · ${per.label}`, h.ids);
            else this.irPara("funil");
        } else if (key === "cpl" || key === "investimento") this.irPara("midia");
        else if (key === "receita") this.irPara("resumo");
    }
    abrirStep(i) {
        if (i < 0) return;
        const s = this.relatorio.funil[i];
        const { leads, stages } = this.state.raw; // leads = coorte do período (data.js)
        const rank = rankEtapas(stages);
        const ids = leads.filter((l) => (l.won_status === "won" ? stages.length : rank(l.stage_id)) >= s.idx && (s.key !== "won" || l.won_status === "won")).map((l) => l.id);
        this.abrirLeads(`${s.name}${s.key === "won" ? "" : "+"} · ${this.state.per.label}`, ids);
    }
    abrirCriativo(c) {
        if (!c.ids.length) return;
        this.abrirLeads(`${c.rotulo} · ${this.state.per.label}`, c.ids);
    }
    abrirAbertos() {
        const ids = (this.state.raw.abertos || []).map((l) => l.id);
        if (ids.length) this.abrirLeads("Em jogo · pipeline aberto do Inbound", ids);
    }
    abrirCampanha(c) {
        if (!c.ids.length) return;
        this.abrirLeads(`${c.apelido} · ${this.state.per.label}`, c.ids);
    }
    abrirConta(k) {
        this.abrirLeads(`Propostas · ${k.nome}`, k.todosIds);
    }
    abrirContratos(ids) {
        this.abrirLeads("Receita acumulada do processo inbound", ids);
    }
}

registry.category("actions").add("vivaz_inbound_dashboard_v2", VivazInboundDashboard);
