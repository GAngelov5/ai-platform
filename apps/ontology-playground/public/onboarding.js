// Onboarding a new business, as a process: business → questions → sources → model → mapping → value → reuse.
// Two modes: a guided walkthrough that builds the ontology stage by stage, and a workbench to change the
// questions and check them. Talks to /api/onboarding* in src/server.ts.

import { L, num, tr } from "./i18n.js";

const STAGES = [
  { id: "business", bg: "Бизнес", en: "Business" },
  { id: "questions", bg: "Въпроси", en: "Questions" },
  { id: "sources", bg: "Източници", en: "Sources" },
  { id: "model", bg: "Модел", en: "Model" },
  { id: "mapping", bg: "Съпоставяне", en: "Mapping" },
  { id: "value", bg: "Стойност", en: "Value" },
  { id: "reuse", bg: "Преизползване", en: "Reuse" },
];
const ORIGIN_COLORS = { core: "var(--core)", bg: "#0f7f86", "field-sales": "var(--field-sales)", products: "var(--products)", procurement: "var(--procurement)", finance: "var(--finance)" };
const colorOf = (o) => (o === null ? "var(--bad)" : (ORIGIN_COLORS[o] ?? "var(--customer)"));
const STATUS = {
  blocked: { bg: "блокиран", en: "blocked", cls: "warn" },
  "not-modelled": { bg: "няма модел", en: "not modelled", cls: "bad" },
  modelled: { bg: "моделиран", en: "modelled", cls: "" },
  pass: { bg: "отговорен", en: "answered", cls: "ok" },
  fail: { bg: "грешен отговор", en: "wrong answer", cls: "bad" },
};

const CSS = `
.ob-flow { display: flex; align-items: stretch; gap: 0; margin: 10px 0 14px; overflow-x: auto; }
.ob-stage { flex: 1 1 0; min-width: 118px; border: 1px solid var(--line); background: var(--panel); border-radius: 8px; padding: 8px 10px; cursor: pointer; text-align: left; font: inherit; color: var(--ink); }
.ob-stage .n { font-size: 11px; color: var(--muted); }
.ob-stage .t { font-weight: 600; }
.ob-stage .m { font-size: 12px; color: var(--muted); margin-top: 2px; }
.ob-stage.done { border-color: var(--ok); }
.ob-stage.done .n::after { content: " ✓"; color: var(--ok); }
.ob-stage.current { border-color: var(--accent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 25%, transparent); }
.ob-arrow { align-self: center; color: var(--muted); padding: 0 4px; }
.ob-bar { display: flex; height: 14px; border-radius: 7px; overflow: hidden; background: var(--bg); border: 1px solid var(--line); }
.ob-bar span { display: block; height: 100%; }
.ob-legend { display: flex; gap: 10px; flex-wrap: wrap; font-size: 12px; margin-top: 6px; }
.ob-narr { font-size: 14.5px; max-width: 900px; }
.ob-q { border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; margin: 6px 0; background: var(--panel); }
.ob-q .why { color: var(--muted); font-size: 12.5px; }
.ob-needs { display: flex; gap: 4px; flex-wrap: wrap; margin-top: 4px; }
.ob-need { font-size: 11px; padding: 1px 6px; border-radius: 9px; border: 1px solid; white-space: nowrap; font-family: var(--mono); }
.ob-mode { display: inline-flex; border: 1px solid var(--line); border-radius: 7px; overflow: hidden; }
.ob-mode button { border: 0; background: var(--panel); padding: 5px 12px; cursor: pointer; font: inherit; color: var(--muted); }
.ob-mode button.active { background: var(--accent); color: #fff; }
.ob-find.warn { border-left-color: var(--warn); background: color-mix(in srgb, var(--warn) 7%, transparent); }
`;

const O = { mode: "walk", d: null, sel: null, result: null };

const kpi = (v, l) => `<div class="kpi"><div class="v">${v}</div><div class="l">${l}</div></div>`;

function metrics(x) {
  const qs = x.questions;
  const answered = qs.filter((q) => q.status === "pass" && q.origin === "competency").length;
  const findings = x.sources.findings.filter((f) => f.severity === "warn").length;
  const records = x.sources.tables.reduce((a, t) => a + t.records, 0);
  return {
    business: `${x.business?.pains.length ?? 0} ${L("болки", "pains")} · ${x.business?.systems.length ?? 0} ${L("системи", "systems")}`,
    questions: `${qs.length} ${L("въпроса", "questions")} · ${qs.filter((q) => q.status === "blocked").length} ${L("блокирани", "blocked")}`,
    sources: `${num(records)} ${L("записа", "records")} · ${findings} ${L("сигнала", "findings")}`,
    model: `${x.model.provided}/${x.model.total} ${L("покрити", "covered")}`,
    mapping: `${x.mapping.mappings.length} ${L("съпоставяния", "mappings")}`,
    value: x.value.evals === null ? L("не е пускано", "not run") : `${answered}/${qs.filter((q) => q.query !== null && q.origin === "competency").length} ${L("отговорени", "answered")}`,
    reuse: x.model.total === 0 ? "–" : `${Math.round((100 * x.model.fromPacks) / x.model.total)}% ${L("от пакети", "from packs")}`,
  };
}

const syncRows = (esc, list) =>
  `<table><tr><th>${L("Съпоставяне", "Mapping")}</th><th class="num">${L("прочетени", "read")}</th><th class="num">${L("нови", "new")}</th><th class="num">${L("връзки", "links")}</th><th class="num">${L("без цел", "no target")}</th><th class="num">${L("преглед", "review")}</th></tr>
  ${list.map((m) => `<tr><td><code>${esc(m.id)}</code></td><td class="num">${num(m.read)}</td><td class="num">${num(m.created)}</td><td class="num">${num(m.links)}</td><td class="num">${m.pendingLinks || ""}</td><td class="num">${m.review || ""}</td></tr>`).join("")}</table>`;

function injectCss() {
  if (document.getElementById("ob-css") !== null) return;
  const s = document.createElement("style");
  s.id = "ob-css";
  s.textContent = CSS;
  document.head.append(s);
}

export async function viewOnboarding(main, ctx) {
  injectCss();
  const { S, get, post, busy, esc, chip } = ctx;
  if (S.c !== "cust_build" && O.d === null) {
    main.innerHTML = `<div class="note">${L("Демото за въвеждане е за новия клиент „Строймат Дистрибуция“. Превключвам към него…", "The onboarding demo is for the new customer “Stroymat Distribution”. Switching to it…")}</div>`;
  }
  if (S.c !== "cust_build") {
    S.c = "cust_build";
    localStorage.setItem("c", S.c);
    S.persona = null;
    await ctx.loadState();
  }
  O.d = await get(`/api/onboarding?c=${S.c}`);
  const d = O.d;

  const set = async (path, body) => {
    O.d = await post(path, { c: S.c, ...body });
    await ctx.loadState();
    draw();
  };
  const step = (n, stage) => set("/api/onboarding/step", stage === undefined ? { step: n } : { step: n, stage });

  // ------------------------------------------------------------------ helpers
  const needChip = (c) => `<span class="ob-need" style="border-color:${colorOf(c.origin)};color:${colorOf(c.origin)}" title="${esc(c.origin ?? L("липсва", "missing"))}">${esc(c.key)}${c.derived ? " ƒ" : ""}</span>`;
  const statusChip = (s, safety = false) => (safety && s === "pass" ? chip(L("спазено", "held"), "ok") : chip(L(STATUS[s].bg, STATUS[s].en), STATUS[s].cls));
  const personaName = (id) => d.personas.find((p) => p.id === id)?.name ?? id;



  function flow() {
    const m = metrics(d);
    return `<div class="ob-flow">${STAGES.map((s, i) => {
      const cls = O.mode === "walk" ? (i < d.step ? "done" : i === d.step ? "current" : "") : "";
      return `${i > 0 ? '<span class="ob-arrow">→</span>' : ""}<button class="ob-stage ${cls}" data-go="${i}"><div class="n">${i + 1}</div><div class="t">${L(s.bg, s.en)}</div><div class="m">${esc(m[s.id])}</div></button>`;
    }).join("")}</div>`;
  }

  function originBar() {
    const entries = Object.entries(d.model.byOrigin);
    const total = d.model.total || 1;
    return `<div class="ob-bar">${entries.map(([o, n]) => `<span style="width:${(100 * n) / total}%;background:${colorOf(o === "missing" ? null : o)}" title="${esc(o)}: ${n}"></span>`).join("")}</div>
      <div class="ob-legend">${entries.map(([o, n]) => `<span><span class="dot" style="background:${colorOf(o === "missing" ? null : o)}"></span>${esc(o === "missing" ? L("липсва", "missing") : o)} · ${n}</span>`).join("")}</div>`;
  }

  function questionCard(q, opts = {}) {
    const ev = q.eval;
    const evText = ev === null ? "" : q.safety ? ` · ${ev.pass ? L("спазено", "held") : L("нарушено", "broken")}` : ` · ${L("точност", "precision")} ${ev.precision ?? "–"} · ${L("пълнота", "recall")} ${ev.recall ?? "–"} · ${ev.got}/${ev.expected}`;
    return `<div class="ob-q">
      <div class="row"><strong>${esc(q.id)}</strong> ${statusChip(q.status, q.safety)} ${q.safety ? chip(L("сигурност", "safety"), "warn") : ""}
        <span>${esc(tr(q.question))}</span><span class="spacer"></span>
        <span class="muted small">${esc(personaName(q.owner))}${evText}</span></div>
      ${q.why === null ? "" : `<div class="why">${L("Защо", "Why")}: ${esc(tr(q.why))}</div>`}
      ${q.blocked === null ? "" : `<div class="note" style="margin:6px 0 0">${esc(tr(q.blocked))}</div>`}
      ${opts.needs === false || q.needs.length === 0 ? "" : `<div class="ob-needs">${q.needs.map(needChip).join("")}</div>`}
    </div>`;
  }

  // ------------------------------------------------------------------ walkthrough steps
  // Built on each draw: narration and actions depend on the current stage.
  const WALK = () => [
    {
      narr: L(
        "Нов клиент: дистрибутор на строителни материали. Започваме от бизнеса, не от данните: какво продават, какви системи имат и какво ги боли. Онтологията ще е толкова добра, колкото са въпросите, на които отговаря.",
        "A new customer: a building-materials distributor. Start from the business, not from the data: what they sell, which systems they run, what hurts. The ontology is only as good as the questions it answers.",
      ),
      action: { label: L("Започни от нулата", "Start from scratch"), run: () => step(1, "start"), note: L("Изчиства клиента: остават само ядрото, слоят „bg“ и справочните данни.", "Clears the customer: only core, the bg layer and reference data remain.") },
      body: () => {
        const b = d.business;
        if (b === null) return "";
        return `<div class="grid cols-2">
          <div class="panel"><h3 style="margin-top:0">${esc(tr(b.industry))}</h3><p>${esc(tr(b.summary))}</p>
            <h3>${L("Системи", "Systems")}</h3><table><tr><th>${L("Система", "System")}</th><th>${L("Таблици", "Tables")}</th><th></th></tr>
            ${b.systems.map((s) => `<tr><td><strong>${esc(s.name)}</strong></td><td><code>${esc(s.entities.join(", "))}</code></td><td class="muted small">${esc(tr(s.note))}</td></tr>`).join("")}</table></div>
          <div class="panel"><h3 style="margin-top:0">${L("Какво ги боли", "What hurts")}</h3><ol class="steps">${b.pains.map((p) => `<li>${esc(tr(p))}</li>`).join("")}</ol>
            <p class="muted small">${L("Всяка болка става поне един въпрос със собственик.", "Every pain becomes at least one question with an owner.")}</p></div></div>`;
      },
    },
    {
      narr: L(
        "Въпросите идват първи. Всеки има собственик и причина. Всеки се записва като заявка, за да може да се провери с данни. Заявката казва какъв модел трябва: типове, свойства и връзки.",
        "Questions come first. Each has an owner and a reason, and is written as a query so it can be checked against data. The query says what model it needs: types, properties, links.",
      ),
      body: () => `${d.questions.map((q) => questionCard(q)).join("")}
        <p class="muted small">${L("Цветът на всяко изискване показва слоя, който го дава; червено значи, че още липсва.", "Each requirement's colour shows the layer that provides it; red means it is still missing.")}</p>`,
    },
    {
      narr: L(
        "Преди модела проверяваме източниците. Колко са попълнени полетата, кое става за ключ, къде са дублите и мръсните ЕИК. Тези сигнали решават как ще се съпоставя.",
        "Before modelling, profile the sources: how full each field is, which could be a key, where the duplicates and broken ЕИК are. These findings decide how mapping will work.",
      ),
      body: () => `${d.sources.findings.map((f) => `<div class="note ob-find ${f.severity}"><code>${esc(f.table)}</code> ${esc(tr(f.text))}</div>`).join("")}
        <div class="grid cols-2" style="margin-top:10px">${d.sources.tables
          .map(
            (t) => `<div class="panel"><div class="row"><strong>${esc(t.label)}</strong><span class="muted small"><code>${esc(t.source)}/${esc(t.entity)}</code> · ${num(t.records)}</span></div>
          <div class="scroll" style="max-height:220px"><table><tr><th>${L("Поле", "Field")}</th><th class="num">${L("попълн.", "filled")}</th><th class="num">${L("различни", "distinct")}</th><th>${L("вид", "kind")}</th><th>${L("пример", "sample")}</th></tr>
          ${t.fields.map((f) => `<tr><td><code>${esc(f.field)}</code> ${f.keyCandidate ? chip(L("ключ?", "key?"), "ok") : ""}</td><td class="num">${Math.round(f.filled * 100)}%</td><td class="num">${num(f.distinct)}</td><td class="small">${esc(f.kind)}</td><td class="small muted">${esc(f.samples.join(" · ").slice(0, 60))}</td></tr>`).join("")}</table></div></div>`,
          )
          .join("")}</div>`,
    },
    {
      narr:
        d.stage === "start"
          ? L(
              "Моделът се извежда от въпросите. Днес е инсталирано само ядрото и „bg“: покриват малка част от нуждите. Първо преизползваме съществуващите пакети, после добавяме само каквото липсва.",
              "The model is derived from the questions. Only core and bg are installed: they cover a small part of what is needed. Reuse existing packs first, then add only what is missing.",
            )
          : d.stage === "packs"
            ? L(
                "Пакетите „field-sales“ и „finance“ дават фактури, плащания и сделки. Останалото (обекти, доставки, кредитни лимити) няма в нито един пакет. Долу е чернова, изведена от самите въпроси. Човек я довършва: ключове, етикети, кое е изчислимо, кой какво вижда.",
                "The field-sales and finance packs bring invoices, payments and deals. The rest (projects, deliveries, credit limits) is in no pack. Below is a draft derived from the questions. A person completes it: keys, labels, what is derived, who sees what.",
              )
            : L(
                "Разширението на клиента добавя Обект, Доставка и кредитния лимит. Всички изисквания са покрити. Доставките имат правило за редове: диспечерът вижда само своя склад. Лимитът е поверителен.",
                "The customer extension adds Project, Delivery and the credit limit. Every requirement is covered. Deliveries carry a row rule (a dispatcher sees only their depot); the credit limit is confidential.",
              ),
      action:
        d.stage === "start"
          ? { label: L("Инсталирай пакетите", "Install the packs"), run: () => step(3, "packs") }
          : d.stage === "packs"
            ? { label: L("Добави разширението на клиента", "Add the customer extension"), run: () => step(3, "model") }
            : null,
      body: () => `<div class="panel"><div class="row"><strong>${L("Покритие на изискванията", "Requirement coverage")}</strong><span class="muted small">${d.model.provided}/${d.model.total} · ${L("слоеве", "layers")}: ${d.layers.map((l) => esc(l.name)).join(" → ")}</span></div>${originBar()}</div>
        <div class="grid cols-2" style="margin-top:10px">
          <div class="panel"><table><tr><th>${L("Изискване", "Requirement")}</th><th>${L("Слой", "Layer")}</th><th>${L("Въпроси", "Questions")}</th></tr>
          ${d.model.needs.map((c) => `<tr><td><code>${esc(c.key)}</code>${c.derived ? ` ${chip(L("изчислимо", "derived"))}` : ""}</td><td><span class="dot" style="background:${colorOf(c.origin)}"></span>${esc(c.origin ?? L("липсва", "missing"))}</td><td class="small">${esc(c.questions.join(", "))}</td></tr>`).join("")}</table></div>
          <div class="panel">${
            d.model.draft === ""
              ? `<p class="muted">${L("Няма липсващи изисквания.", "Nothing is missing.")}</p><p><a data-open="schema">${L("Виж схемата →", "See the schema →")}</a></p>`
              : `<strong>${L("Чернова на разширението", "Draft extension")}</strong><pre>${esc(d.model.draft)}</pre><p class="muted small">${L("Типовете са изведени от условията: дата от „$today“, число от числова стойност.", "Types are inferred from the conditions: a date from “$today”, a number from a numeric value.")}</p>`
          }</div></div>`,
    },
    {
      narr: L(
        "Съпоставянето казва кое поле от кой източник кое свойство пълни и как се разпознава един и същ клиент: по код, после по ЕИК. Първо се пуска на сухо: какво би станало, без да се пише.",
        "Mapping says which source field fills which property, and how the same customer is recognised: by code, then by ЕИК. First a dry run: what would happen, without writing.",
      ),
      action:
        d.stage === "mapped"
          ? null
          : d.mapping.dryRun === null
            ? { label: L("Пусни на сухо", "Dry run"), run: () => set("/api/onboarding/dry-run", {}) }
            : { label: L("Активирай и синхронизирай", "Activate and sync"), run: () => step(4, "mapped") },
      body: () => {
        const dr = d.mapping.dryRun;
        const ls = d.mapping.lastSync;
        return `${dr === null ? "" : `<div class="panel"><strong>${L("Сухо пускане", "Dry run")}</strong>${syncRows(esc, dr)}</div>`}
          ${ls === null ? "" : `<div class="panel" style="margin-top:10px"><strong>${L("Последна синхронизация", "Last sync")}</strong> <span class="muted small">${num(ls.ms)} ms · ${num(ls.events.created + ls.events.updated + ls.events.tombstoned)} ${L("събития", "events")}</span>${syncRows(esc, ls.mappings)}</div>`}
          ${d.mapping.unfilled.length === 0 ? "" : `<div class="note bad">${L("Изисквания, които никое съпоставяне не пълни", "Requirements no mapping fills")}: ${d.mapping.unfilled.map((k) => `<code>${esc(k)}</code>`).join(", ")}</div>`}
          <p><a data-open="sources">${L("Виж и редактирай съпоставянията →", "See and edit the mappings →")}</a></p>`;
      },
    },
    {
      narr: L(
        "Сега въпросите се пускат срещу истинските данни. Всеки отговор се сверява с известната истина (точност и пълнота ≥ 0,9). Въпросите за сигурност трябва да откажат или да върнат празно. B4 чака промяна в метамодела: това също е резултат.",
        "Now the questions run against the real data. Each answer is checked against the known truth (precision and recall ≥ 0.9). The safety questions must refuse or return nothing. B4 waits for a metamodel change: that is a result too.",
      ),
      action: d.stage === "mapped" ? { label: d.value.evals === null ? L("Пусни въпросите", "Run the questions") : L("Пусни отново", "Run again"), run: () => set("/api/onboarding/evals", {}) } : null,
      body: () => {
        if (d.stage !== "mapped") return `<div class="note">${L("Първо завърши съпоставянето (стъпка 5).", "Finish mapping first (step 5).")}</div>`;
        const ins = new Map(d.value.insights.map((i) => [i.id, i]));
        return d.questions
          .map((q) => {
            const i = ins.get(q.id);
            const extra =
              i === undefined
                ? ""
                : `<div class="small" style="margin-top:4px"><strong>${num(i.rows)}</strong> ${L("резултата", "results")}${i.total === null ? "" : ` · Σ ${esc(i.total.property)} = ${num(i.total.sum)}`}: <span class="muted">${esc(i.sample.join(" · "))}</span> <a data-run="${esc(q.id)}">${L("пусни тук →", "run here →")}</a></div>`;
            return questionCard(q, { needs: false }).replace(/<\/div>\s*$/, `${extra}</div>`);
          })
          .join("");
      },
    },
    {
      narr: L(
        "Какво от това беше ново? Всичко, което не е червено, идва от слоеве, които вече имаме. Червеното е само на този клиент. Ако втори дистрибутор поиска Обект и Доставка, те минават в пакет „строителни материали“. Блокираният въпрос показва какво липсва в самия метамодел.",
        "How much of this was new? Everything that is not red comes from layers we already had; red belongs to this customer alone. When a second distributor needs Project and Delivery, they move into a “building materials” pack. The blocked question shows what the metamodel itself lacks.",
      ),
      body: () => {
        const own = d.model.needs.filter((c) => c.origin === d.customer.id);
        const ownTypes = [...new Set(own.filter((c) => c.need.kind === "type").map((c) => c.need.type))];
        const blocked = d.questions.filter((q) => q.status === "blocked");
        return `<div class="panel">${originBar()}</div>
          <div class="kpis" style="margin:12px 0">${kpi(`${Math.round((100 * d.model.fromPacks) / (d.model.total || 1))}%`, L("от изискванията идват от пакети", "of the requirements come from packs"))}${kpi(own.length, L("добавени само за клиента", "added for this customer"))}${kpi(ownTypes.length, L("нови типа — кандидати за пакет", "new types — pack candidates"))}${kpi(blocked.length, L("въпроса чакат метамодела", "questions wait for the metamodel"))}</div>
          <div class="grid cols-2">
            <div class="panel"><strong>${L("Кандидати за нов пакет", "Candidates for a new pack")}</strong><ul>${own.map((c) => `<li><code>${esc(c.key)}</code></li>`).join("")}</ul></div>
            <div class="panel"><strong>${L("Промени в метамодела", "Metamodel changes")}</strong>${blocked.map((q) => `<p><strong>${esc(q.id)}</strong> ${esc(tr(q.question))}</p><p class="muted small">${esc(tr(q.blocked))}</p>`).join("") || `<p class="muted">–</p>`}</div>
          </div>
          ${d.model.warnings.length === 0 ? "" : `<div class="note">${L("Предупреждения при сглобяването", "Assembly warnings")}: ${d.model.warnings.map(esc).join("; ")}</div>`}`;
      },
    },
  ];

  function walk() {
    const steps = WALK();
    const i = Math.min(d.step, steps.length - 1);
    const w = steps[i];
    const a = w.action ?? null;
    return `<div class="panel"><div class="row"><h3 style="margin:0">${i + 1}. ${L(STAGES[i].bg, STAGES[i].en)}</h3><span class="spacer"></span>
        <button class="btn" id="ob-prev" ${i === 0 ? "disabled" : ""}>← ${L("Назад", "Back")}</button>
        ${a === null ? "" : `<button class="btn primary" id="ob-act">${esc(a.label)}</button>`}
        <button class="btn" id="ob-next" ${i === steps.length - 1 ? "disabled" : ""}>${L("Напред", "Next")} →</button></div>
      <p class="ob-narr">${esc(w.narr)}</p>${a?.note === undefined ? "" : `<p class="muted small">${esc(a.note)}</p>`}</div>
      <div style="margin-top:12px">${w.body()}</div>`;
  }

  // ------------------------------------------------------------------ workbench
  function bench() {
    const qs = d.questions;
    const q = qs.find((x) => x.id === O.sel) ?? null;
    const editable = q === null || q.origin === "workbench";
    const personaOpts = (sel) => d.personas.map((p) => `<option value="${esc(p.id)}" ${p.id === sel ? "selected" : ""}>${esc(p.name)} — ${esc(tr(p.title))}</option>`).join("");
    const startQuery = { start: { type: "Organization", where: {} }, select: ["legalName"], limit: 50 };
    const r = O.result;
    return `<div class="grid cols-side">
      <div class="panel"><div class="row"><strong>${L("Въпроси", "Questions")}</strong><span class="spacer"></span><button class="btn" id="ob-new">+ ${L("Нов", "New")}</button></div>
        <div class="list" style="margin-top:6px">${qs.map((x) => `<button data-sel="${esc(x.id)}" class="${x.id === O.sel ? "active" : ""}"><strong>${esc(x.id)}</strong> ${statusChip(x.status, x.safety)}<br><span class="small">${esc(tr(x.question))}</span></button>`).join("")}</div>
        <p class="muted small">${L("B1–B6 са в competency.ts и се проверяват срещу истината. Новите живеят тук, докато сървърът работи.", "B1–B6 live in competency.ts and are checked against the truth. New ones live here while the server runs.")}</p>
      </div>
      <div class="panel">
        <div class="row"><strong>${q === null ? L("Нов въпрос", "New question") : esc(q.id)}</strong>${q === null ? "" : ` ${statusChip(q.status)} ${chip(q.origin)}`}<span class="spacer"></span>
          <a data-open="schema">${L("Схема →", "Schema →")}</a> <a data-open="sources">${L("Съпоставяния →", "Mappings →")}</a></div>
        <div class="grid cols-2" style="margin-top:8px">
          <label>${L("Въпрос (BG)", "Question (BG)")}<input id="ob-qbg" style="width:100%" value="${esc(q?.question.bg ?? "")}" ${editable ? "" : "readonly"}></label>
          <label>${L("Въпрос (EN)", "Question (EN)")}<input id="ob-qen" style="width:100%" value="${esc(q?.question.en ?? "")}" ${editable ? "" : "readonly"}></label>
        </div>
        <div class="row" style="margin-top:8px"><label>${L("Пита", "Asked by")} <select id="ob-persona" ${editable ? "" : "disabled"}>${personaOpts(q?.persona ?? d.personas[0]?.id)}</select></label>
          <label style="flex:1">${L("Защо", "Why")} <input id="ob-why" style="width:100%" value="${esc(q?.why === null || q === null ? "" : tr(q.why))}" ${editable ? "" : "readonly"}></label></div>
        <p class="small muted" style="margin:8px 0 2px">${L("Заявка (ObjectSet JSON)", "Query (ObjectSet JSON)")}</p>
        <textarea id="ob-query" rows="10" ${editable ? "" : "readonly"}>${esc(JSON.stringify(q?.query ?? startQuery, null, 2))}</textarea>
        <div class="row" style="margin-top:6px">
          ${q?.query === null ? "" : `<button class="btn primary" id="ob-run">${L("Пусни", "Run")}</button>`}
          ${editable ? `<button class="btn" id="ob-save">${L("Запази", "Save")}</button>` : `<button class="btn" id="ob-copy">${L("Копирай в нов", "Copy to new")}</button>`}
          ${q?.origin === "workbench" ? `<button class="btn" id="ob-accept" title="${esc(L("Записва днешния отговор като очакван; следващите пускания се сверяват с него.", "Saves today's answer as expected; later runs are checked against it."))}">${L("Приеми отговора за очакван", "Accept answer as expected")}</button><button class="btn danger" id="ob-del">${L("Изтрий", "Delete")}</button>` : ""}
        </div>
        ${q === null || q.needs.length === 0 ? "" : `<p class="small muted" style="margin:10px 0 2px">${L("Нужен модел", "Model needed")}</p><div class="ob-needs">${q.needs.map(needChip).join("")}</div>`}
        ${q === null || q.needs.every((c) => c.origin !== null) ? "" : `<div class="note bad">${L("Част от модела липсва. Чернова за разширението:", "Part of the model is missing. Draft extension:")}<pre>${esc(d.model.draft)}</pre></div>`}
        ${q === null || q.blocked === null ? "" : `<div class="note">${esc(tr(q.blocked))}</div>`}
        ${
          r === null || r.id !== O.sel
            ? ""
            : `<div style="margin-top:10px"><div class="row"><strong>${num(r.count)} ${L("резултата", "results")}</strong>
              ${r.check === null ? "" : `<span class="${r.check.pass ? "pass" : "fail"}">${r.check.pass ? L("съвпада с приетия отговор", "matches the accepted answer") : L("различен от приетия отговор", "differs from the accepted answer")} · P ${r.check.precision} · R ${r.check.recall}</span>`}
              ${r.rowRule === null ? "" : chip(L("правило за редове", "row rule"), "warn")}${r.hidden?.length ? chip(`${L("скрити", "hidden")}: ${r.hidden.join(", ")}`, "warn") : ""}</div>
            <div class="scroll" style="max-height:300px"><table><tr><th>${L("Обект", "Object")}</th><th>doc</th></tr>${r.rows.map((x) => `<tr><td>${esc(x.title)}</td><td class="small"><code>${esc(JSON.stringify(x.doc).slice(0, 180))}</code></td></tr>`).join("")}</table></div>
            <details><summary class="small muted">SQL</summary><pre>${esc(r.sql)}</pre></details></div>`
        }
        ${r?.error === undefined || r.id !== O.sel ? "" : `<div class="note bad">${esc(r.error)}</div>`}
      </div></div>`;
  }

  // ------------------------------------------------------------------ draw and wire
  function draw() {
    const x = O.d;
    Object.assign(d, x);
    main.innerHTML = `
      <div class="row"><h2 style="margin:0">${L("Въвеждане на нов бизнес", "Onboarding a new business")}</h2>
        <span class="muted small">${esc(d.customer.name)} · ${esc(d.customer.id)}</span><span class="spacer"></span>
        <div class="ob-mode"><button data-mode="walk" class="${O.mode === "walk" ? "active" : ""}">${L("Разходка", "Walkthrough")}</button><button data-mode="bench" class="${O.mode === "bench" ? "active" : ""}">${L("Работилница", "Workbench")}</button></div></div>
      <p class="muted">${L("Въпроси → източници → модел → съпоставяне → стойност → преизползване. Моделът се извежда от въпросите, не от таблиците.", "Questions → sources → model → mapping → value → reuse. The model is derived from the questions, not from the tables.")}</p>
      ${flow()}
      ${O.mode === "walk" ? walk() : bench()}`;
    wire();
  }

  function readEditor() {
    let query;
    try {
      query = JSON.parse($("#ob-query").value);
    } catch (error) {
      throw new Error(`${L("Заявката не е валиден JSON", "The query is not valid JSON")}: ${error.message}`, { cause: error });
    }
    const why = $("#ob-why").value.trim();
    const body = { question: { bg: $("#ob-qbg").value.trim(), en: $("#ob-qen").value.trim() }, persona: $("#ob-persona").value, query };
    if (body.question.bg === "" && body.question.en === "") throw new Error(L("Напиши въпроса.", "Write the question."));
    if (body.question.bg === "") body.question.bg = body.question.en;
    if (body.question.en === "") body.question.en = body.question.bg;
    if (why !== "") body.why = { bg: why, en: why };
    return body;
  }
  const $ = (s) => main.querySelector(s);
  const on = (sel, fn) => {
    const el = $(sel);
    if (el !== null) el.addEventListener("click", busy(el, fn));
  };

  function wire() {
    for (const b of main.querySelectorAll("[data-mode]"))
      b.addEventListener("click", () => {
        O.mode = b.dataset.mode;
        draw();
      });
    for (const b of main.querySelectorAll("[data-go]"))
      b.addEventListener(
        "click",
        busy(b, () => {
          O.mode = "walk";
          return step(Number(b.dataset.go));
        }),
      );
    for (const a of main.querySelectorAll("[data-open]")) a.addEventListener("click", () => ctx.openTab(a.dataset.open));
    for (const a of main.querySelectorAll("[data-run]"))
      a.addEventListener("click", () => {
        O.mode = "bench";
        O.sel = a.dataset.run;
        O.result = null;
        draw();
        $("#ob-run")?.click();
      });
    if (O.mode === "walk") {
      const steps = WALK();
      const i = Math.min(d.step, steps.length - 1);
      on("#ob-prev", () => step(i - 1));
      on("#ob-next", () => step(i + 1));
      const a = steps[i].action;
      if (a !== null && a !== undefined) on("#ob-act", a.run);
      return;
    }
    for (const b of main.querySelectorAll("[data-sel]"))
      b.addEventListener("click", () => {
        O.sel = b.dataset.sel;
        O.result = null;
        draw();
      });
    on("#ob-new", async () => {
      O.sel = null;
      O.result = null;
      draw();
    });
    on("#ob-copy", async () => {
      const body = readEditor();
      body.question = { bg: `${body.question.bg} (${L("копие", "copy")})`, en: `${body.question.en} (copy)` };
      const before = new Set(d.questions.map((q) => q.id));
      O.d = await post("/api/onboarding/question", { c: S.c, ...body });
      O.sel = O.d.questions.find((q) => !before.has(q.id))?.id ?? null;
      draw();
    });
    on("#ob-save", async () => {
      const body = readEditor();
      const before = new Set(d.questions.map((q) => q.id));
      if (O.sel !== null) body.id = O.sel;
      O.d = await post("/api/onboarding/question", { c: S.c, ...body });
      if (O.sel === null) O.sel = O.d.questions.find((q) => !before.has(q.id))?.id ?? null;
      O.result = null;
      draw();
    });
    on("#ob-run", async () => {
      try {
        O.result = { id: O.sel, ...(await post("/api/onboarding/run", { c: S.c, id: O.sel })) };
      } catch (error) {
        O.result = { id: O.sel, error: error.message, rows: [], count: 0, check: null, rowRule: null, hidden: [], sql: "" };
      }
      draw();
    });
    on("#ob-accept", async () => {
      O.d = await post("/api/onboarding/accept", { c: S.c, id: O.sel });
      O.result = { id: O.sel, ...(await post("/api/onboarding/run", { c: S.c, id: O.sel })) };
      draw();
    });
    on("#ob-del", async () => {
      O.d = await post("/api/onboarding/question", { c: S.c, id: O.sel, remove: true });
      O.sel = null;
      O.result = null;
      draw();
    });
  }

  draw();
}
