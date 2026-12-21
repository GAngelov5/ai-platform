// The playground UI (in Bulgarian): plain JavaScript, no build step. Talks to the API in src/server.ts.

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (v) =>
  String(v ?? "").replaceAll(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const json = (v) => JSON.stringify(v, null, 2);
const PACK_COLORS = { core: "var(--core)", "field-sales": "var(--field-sales)", products: "var(--products)", procurement: "var(--procurement)", finance: "var(--finance)" };
const colorOf = (origin) => PACK_COLORS[origin] ?? "var(--customer)";

const S = { c: localStorage.getItem("c") ?? "cust_agro", persona: null, tab: "overview", state: null };

async function api(method, path, body) {
  const res = await fetch(path, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data.error ?? res.statusText);
    err.data = data;
    err.status = res.status;
    throw err;
  }
  return data;
}
const get = (path) => api("GET", path);
const post = (path, body) => api("POST", path, body);

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.add("hidden"), 3500);
}
function busy(btn, fn) {
  return async (...args) => {
    // innerHTML, not textContent: some buttons hold markup (the persona name in "Изпълни като").
    const label = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = "…";
    try {
      await fn(...args);
    } catch (error) {
      toast(error.message);
    } finally {
      btn.disabled = false;
      btn.innerHTML = label;
    }
  };
}
// Labels in the YAML carry { en, bg }; the UI shows Bulgarian and falls back to English.
const tr = (l) => (l === null || l === undefined ? "" : (l.bg ?? l.en ?? ""));
const label = (l) => esc(tr(l));
// Display names for enum values the API returns (states, kinds, classifications).
const WORDS = {
  active: "активен", review: "за преглед", quarantined: "карантина", gone: "изчезнал",
  proposed: "предложено", succeeded: "успешно", refused: "отказано", failed: "неуспешно", unknown: "неизвестно",
  created: "създаден", updated: "обновен", tombstoned: "изтрит",
  ok: "наред", "no-binding": "без връзка",
  approved: "одобрено", write: "запис", reconcile: "сверка", refresh: "опресняване",
  high: "висока", medium: "средна", low: "ниска",
  internal: "вътрешно", confidential: "поверително", pii: "лични данни",
  thing: "нещо", party: "страна", event: "събитие", document: "документ",
};
const word = (w) => WORDS[w] ?? w;
const chip = (text, cls = "") => `<span class="chip ${cls}">${esc(text)}</span>`;
const typeOf = (name) => S.state.schema.types.find((t) => t.name === name);

// ---------------------------------------------------------------------------
// Shell
// ---------------------------------------------------------------------------

async function loadState() {
  S.state = await get(`/api/state?c=${S.c}`);
  const cs = $("#customer");
  cs.innerHTML = S.state.customers.map((c) => `<option value="${c.id}" ${c.id === S.c ? "selected" : ""}>${esc(c.name)} (${c.id})</option>`).join("");
  const ps = S.state.personas;
  if (!ps.some((p) => p.id === S.persona)) S.persona = ps[0].id;
  $("#persona").innerHTML = ps.map((p) => `<option value="${p.id}" ${p.id === S.persona ? "selected" : ""}>${esc(p.name)} — ${esc(tr(p.title))}</option>`).join("");
  showGroups();
}
function persona() {
  return S.state.personas.find((p) => p.id === S.persona);
}
function showGroups() {
  const p = persona();
  $("#persona-groups").innerHTML = p.groups.map((g) => chip(g)).join("") + (p.attributes.branches.length ? chip(`клонове: ${p.attributes.branches.join(", ")}`) : "");
}

$("#customer").addEventListener("change", async (e) => {
  S.c = e.target.value;
  localStorage.setItem("c", S.c);
  S.persona = null;
  await loadState();
  void render();
});
$("#persona").addEventListener("change", (e) => {
  S.persona = e.target.value;
  showGroups();
  void render();
});
$("#tabs").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-tab]");
  if (!b) return;
  S.tab = b.dataset.tab;
  for (const x of document.querySelectorAll("#tabs button")) x.classList.toggle("active", x === b);
  closeDrawer();
  void render();
});

const VIEWS = {};
async function render() {
  const main = $("#main");
  try {
    await VIEWS[S.tab](main);
  } catch (error) {
    main.innerHTML = `<div class="note bad">${esc(error.message)}</div>`;
  }
}

function closeDrawer() {
  $("#drawer").classList.add("hidden");
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeDrawer();
});

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

VIEWS.overview = async (main) => {
  const st = S.state;
  const counts = st.counts.types;
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const sr = st.counts.sourceRecords;
  const ls = st.lastSync;
  main.innerHTML = `
    <h2>${esc(st.customer.name)} <span class="muted small">${st.customer.id} · „днес“ в данните = ${st.today}${st.scale !== 1 ? ` · мащаб ×${st.scale}` : ""}</span></h2>
    <p class="muted">${label(st.customer.description)}</p>
    <div class="kpis" style="margin:12px 0">
      <div class="kpi"><div class="v">${total.toLocaleString()}</div><div class="l">обекта</div></div>
      <div class="kpi"><div class="v">${st.counts.links.toLocaleString()}</div><div class="l">връзки</div></div>
      <div class="kpi"><div class="v">${st.schema.types.length}</div><div class="l">типа (схема ${st.schema.version})</div></div>
      <div class="kpi"><div class="v">${(sr.active ?? 0).toLocaleString()}</div><div class="l">активни записа от източници</div></div>
      <div class="kpi"><div class="v">${sr.review ?? 0}</div><div class="l">чакат преглед</div></div>
      <div class="kpi"><div class="v">${sr.quarantined ?? 0}</div><div class="l">в карантина</div></div>
      <div class="kpi"><div class="v">${ls ? ls.ms.toLocaleString() : "–"} ms</div><div class="l">последна синхронизация</div></div>
    </div>
    <div class="grid cols-2">
      <div class="panel">
        <h3 style="margin-top:0">Слоеве</h3>
        <p class="muted small">Всеки слой само добавя; никой не променя по-ранен слой. Слоят на клиента е YAML в <code>customers/${st.customer.id.replace("cust_", "")}/</code>.</p>
        <table><tr><th>Слой</th><th>Версия</th><th>Вид</th><th>Типове, които дефинира</th></tr>
        ${st.schema.layers
          .map((l) => {
            const own = st.schema.types.filter((t) => t.origin === l.name);
            return `<tr><td><span class="dot" style="background:${colorOf(l.kind === "customer" ? "customer" : l.name)}"></span>${label(l.label)}</td><td>${esc(l.version)}</td><td>${l.kind === "customer" ? "клиент" : l.kind === "pack" ? "пакет" : l.kind === "core" ? "ядро" : esc(l.kind)}</td><td>${own.map((t) => `<a data-type="${t.name}">${t.name}</a>`).join(", ") || '<span class="muted">само разширява</span>'}</td></tr>`;
          })
          .join("")}
        </table>
        ${st.schema.warnings.length ? `<div class="note">${st.schema.warnings.map(esc).join("<br>")}</div>` : ""}
        <h3>Опитайте</h3>
        <ol class="small">
          <li><b>Заявки</b> → изберете „S2“ като Иван (търговец): кой е проявил висок интерес към балировачи. После сменете на Елена (маркетинг) и поискайте бележките от посещения: отказ.</li>
          <li><b>Оценки</b> → пуснете всички. S2 пада с екстрактора <i>fast</i>; синхронизирайте отново със <i>strong</i> и минава.</li>
          <li><b>Действия</b> → като Иван запишете посещение. Одобрете го, или симулирайте изгубен отговор и вижте сверката, или първо го подправете.</li>
          <li><b>Действия</b> → като Петър (финанси) поискайте предложения за съпоставяне на плащания и одобрете едно; F2 се променя.</li>
          <li><b>Схема</b> → добавете свойство в <code>schema.yaml</code>, валидирайте (вижте новия DDL за индекс), активирайте.</li>
          <li><b>Източници</b> → редактирайте запис в Airtable (развалете дата), пуснете пробна синхронизация, вижте карантината; решете елемент за преглед.</li>
          <li><b>Сигурност</b> → пуснете SQL към друг клиент като ролята на приложението: 0 реда.</li>
        </ol>
      </div>
      <div class="panel">
        <h3 style="margin-top:0">Типове и връзки</h3>
        <div id="graph"></div>
        <p class="muted small">Цветът на възела = слоят, който е дефинирал типа. Кликнете тип, за да видите дефиницията му.</p>
      </div>
    </div>`;
  drawGraph($("#graph"), st.schema.types, counts);
  main.querySelectorAll("a[data-type]").forEach((a) => a.addEventListener("click", () => showType(a.dataset.type)));
};

function drawGraph(el, types, counts) {
  const W = 640;
  const H = 520;
  const cx = W / 2;
  const cy = H / 2;
  const order = ["core", "field-sales", "products", "procurement", "finance"];
  const sorted = [...types].sort((a, b) => (order.indexOf(a.origin) + 1 || 9) - (order.indexOf(b.origin) + 1 || 9));
  const pos = new Map();
  const core = sorted.filter((t) => t.origin === "core");
  const rest = sorted.filter((t) => t.origin !== "core");
  core.forEach((t, i) => pos.set(t.name, [cx + 85 * Math.cos((i / core.length) * 2 * Math.PI), cy + 85 * Math.sin((i / core.length) * 2 * Math.PI)]));
  rest.forEach((t, i) => pos.set(t.name, [cx + 225 * Math.cos((i / rest.length) * 2 * Math.PI - 1.2), cy + 215 * Math.sin((i / rest.length) * 2 * Math.PI - 1.2)]));
  let edges = "";
  for (const t of types)
    for (const l of t.links) {
      const a = pos.get(t.name);
      const b = pos.get(l.to);
      if (!a || !b) continue;
      edges += `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="var(--line)" stroke-width="1.2"><title>${t.name} —${l.name}→ ${l.to}</title></line>`;
    }
  let nodes = "";
  for (const t of types) {
    const [x, y] = pos.get(t.name);
    const n = counts[t.name] ?? 0;
    const r = 7 + Math.min(14, Math.sqrt(n) / 4);
    nodes += `<g style="cursor:pointer" data-type="${t.name}"><circle cx="${x}" cy="${y}" r="${r}" fill="${colorOf(t.origin)}" opacity="0.85"><title>${t.name}: ${n} обекта</title></circle><text x="${x}" y="${y + r + 12}" text-anchor="middle">${t.name}</text></g>`;
  }
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Граф на типовете">${edges}${nodes}</svg>`;
  el.querySelectorAll("g[data-type]").forEach((g) => g.addEventListener("click", () => showType(g.dataset.type)));
}

function typeDetail(t) {
  return `
    <div class="row"><h2 style="margin:0">${t.name}</h2>${chip(word(t.kind))}<span class="dot" style="background:${colorOf(t.origin)}"></span><span class="muted small">от ${esc(t.origin)}${t.extendedBy.length ? `, разширен от ${t.extendedBy.map(esc).join(", ")}` : ""}</span></div>
    <p>${label(t.label)}</p>${t.description ? `<p class="muted small">${label(t.description)}</p>` : ""}
    <div class="kv small"><span class="k">ключ</span><span>${t.key.join(", ") || "–"}</span><span class="k">видим за</span><span>${t.visibleTo.map((g) => chip(g)).join(" ") || chip("никого (затворено по подразбиране)", "bad")}</span>
    ${t.rows.length ? `<span class="k">правила за редове</span><span>${t.rows.map((r) => `<code>${esc(r.groups.join(", "))}: ${esc(JSON.stringify(r.where))}</code>`).join("<br>")}</span>` : ""}</div>
    <h3>Свойства</h3>
    <table><tr><th>Име</th><th>Тип</th><th>Класификация</th><th>Видимо за</th><th>От</th></tr>
    ${t.properties
      .map(
        (p) =>
          `<tr><td><b>${p.name}</b>${p.required ? " *" : ""}${p.indexed ? ' <span class="muted small">idx</span>' : ""}<br><span class="small muted">${esc(tr(p.label))}</span></td><td>${p.type}${p.list ? ` <span class="muted small">${p.list}</span>` : ""}${p.derived ? `<br><span class="small">${chip(`изчислимо: ${p.derived.fn}(${p.derived.over.from ?? t.name}.${p.derived.over.link}${p.derived.property ? `.${p.derived.property}` : ""})${p.derived.where ? " където " + JSON.stringify(p.derived.where) : ""}`, "warn")}</span>` : ""}</td><td>${p.classification === "internal" ? '<span class="muted">вътрешно</span>' : chip(word(p.classification), p.classification)}</td><td class="small">${p.visibleTo === null ? '<span class="muted">който вижда типа</span>' : p.visibleTo.map((g) => chip(g)).join(" ") || chip("никого", "bad")}</td><td class="small">${esc(p.origin)}</td></tr>`,
      )
      .join("")}</table>
    <h3>Връзки</h3>
    <table><tr><th>Връзка</th><th>Към</th><th>От</th></tr>${t.links.map((l) => `<tr><td>${l.name} <span class="muted small">${esc(tr(l.label))}</span></td><td><a data-type="${l.to}">${l.to}</a></td><td class="small">${esc(l.origin)}</td></tr>`).join("") || '<tr><td colspan="3" class="muted">няма</td></tr>'}</table>
    <h3>Входящи</h3>
    <p class="small">${S.state.schema.types.flatMap((o) => o.links.filter((l) => l.to === t.name).map((l) => `<a data-type="${o.name}">${o.name}</a>.${l.name}`)).join(", ") || '<span class="muted">няма</span>'}</p>`;
}

function showType(name) {
  const t = typeOf(name);
  if (!t) return;
  const d = $("#drawer");
  d.innerHTML = `<div class="row"><span class="spacer"></span><button class="btn" id="close">Затвори</button></div>${typeDetail(t)}`;
  d.classList.remove("hidden");
  $("#close", d).addEventListener("click", closeDrawer);
  d.querySelectorAll("a[data-type]").forEach((a) => a.addEventListener("click", () => showType(a.dataset.type)));
}

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

VIEWS.schema = async (main) => {
  const files = await get(`/api/files?c=${S.c}`);
  const types = S.state.schema.types;
  main.innerHTML = `
    <div class="grid cols-side">
      <div class="panel list" id="type-list" style="max-height:760px;overflow:auto">
        <h3 style="margin-top:0">Типове</h3>
        ${types.map((t) => `<button data-type="${t.name}"><span class="dot" style="background:${colorOf(t.origin)}"></span>${t.name} <span class="muted small">${S.state.counts.types[t.name] ?? 0}</span></button>`).join("")}
        <h3>Действия</h3>
        ${S.state.schema.actions.map((a) => `<div class="small" style="padding:3px 8px"><b>${a.name}</b> <span class="muted">${esc(a.origin)}</span></div>`).join("")}
      </div>
      <div class="grid">
        <div class="panel" id="type-detail"><p class="muted">Изберете тип.</p></div>
        <div class="panel">
          <div class="row"><h3 style="margin:0">Редакция на YAML</h3><span class="spacer"></span>
            <select id="file">${files.map((f) => `<option value="${f.path}">${f.path}${f.edited ? " (редактиран)" : ""}</option>`).join("")}</select></div>
          <p class="muted small">Валидацията пуска истинския loader: zod срещу метамодела, после правилата за слоеве (разширявай, не променяй), кръстосаните препратки и проверките на съпоставянията. Грешките сочат файл:ред:колона. Активирането създава индексите наново и синхронизира. Промените са само в паметта.</p>
          <textarea id="yaml" rows="22" spellcheck="false"></textarea>
          <div class="row" style="margin-top:6px">
            <button class="btn" id="validate">Валидирай</button>
            <button class="btn primary" id="activate">Активирай</button>
            <button class="btn" id="example">Вмъкни примерна промяна</button>
            <span class="spacer"></span>
            <button class="btn danger" id="reset">Отмени всички промени</button>
          </div>
          <div id="schema-result"></div>
        </div>
        <div class="panel"><h3 style="margin-top:0">Генериран DDL за този клиент</h3><div id="ddl" class="muted">…</div></div>
      </div>
    </div>`;
  const showT = (name) => {
    $("#type-detail").innerHTML = typeDetail(typeOf(name));
    $("#type-detail").querySelectorAll("a[data-type]").forEach((a) => a.addEventListener("click", () => showT(a.dataset.type)));
    main.querySelectorAll("#type-list button").forEach((b) => b.classList.toggle("active", b.dataset.type === name));
  };
  main.querySelectorAll("#type-list button").forEach((b) => b.addEventListener("click", () => showT(b.dataset.type)));
  showT(types.some((t) => t.name === "Organization") ? "Organization" : types[0].name);
  const byPath = new Map(files.map((f) => [f.path, f]));
  const load = () => ($("#yaml").value = byPath.get($("#file").value).content);
  $("#file").addEventListener("change", load);
  load();
  const show = (r) => {
    const el = $("#schema-result");
    if (!r.ok) {
      el.innerHTML = `<div class="note bad"><b>Невалидно.</b><br>${r.problems.map((p) => `<code>${esc(p.file)}${p.line ? `:${p.line}:${p.col}` : ""}</code> ${esc(p.path)} — ${esc(p.message)}`).join("<br>")}</div>`;
      return;
    }
    el.innerHTML = `<div class="note ok"><b>Валидно.</b> Версия на схемата ${esc(r.version)}.${r.activated ? " <b>Активирано и синхронизирано.</b>" : ""}</div>
      ${r.added.length ? `<p>Добавя: ${r.added.map((a) => chip(a, "ok")).join(" ")}</p>` : ""}
      ${r.removed.length ? `<p>Премахва: ${r.removed.map((a) => chip(a, "bad")).join(" ")}</p>` : ""}
      ${r.ddl.length ? `<p class="small muted">Нов DDL:</p><pre>${esc(r.ddl.join("\n"))}</pre>` : ""}
      ${r.warnings.length ? `<div class="note">${r.warnings.map(esc).join("<br>")}</div>` : ""}`;
  };
  $("#validate").addEventListener("click", busy($("#validate"), async () => show(await post("/api/schema", { c: S.c, path: $("#file").value, content: $("#yaml").value }))));
  $("#activate").addEventListener(
    "click",
    busy($("#activate"), async () => {
      const r = await post("/api/schema", { c: S.c, path: $("#file").value, content: $("#yaml").value, activate: true });
      show(r);
      if (r.activated) {
        await loadState();
        toast("Активирано. Индексите са създадени, данните са синхронизирани.");
      }
    }),
  );
  $("#reset").addEventListener(
    "click",
    busy($("#reset"), async () => {
      await post("/api/schema/reset", { c: S.c });
      await loadState();
      void render();
    }),
  );
  $("#example").addEventListener("click", () => {
    const path = `customers/${S.c.replace("cust_", "")}/schema.yaml`;
    $("#file").value = path;
    let text = byPath.get(path).content;
    if (S.c === "cust_agro" && !text.includes("irrigatedAreaHa")) {
      text = text.replace(
        "      declaredStatus:",
        "      irrigatedAreaHa: { type: number, indexed: true, label: { en: Irrigated area (ha), bg: Поливна площ (ха) } }\n      # Опитайте: променете реда отгоре да предефинира съществуващо свойство, напр. преименувайте irrigatedAreaHa на eik.\n      declaredStatus:",
      );
    } else if (!text.includes("hasIrrigation")) {
      text = text.replace("extend:\n  Organization:\n", "extend:\n  Organization:\n    properties:\n      hasIrrigation: { type: boolean, indexed: true, label: { en: Has irrigation, bg: Има напояване } }\n");
    }
    $("#yaml").value = text;
    toast("Примерът е вмъкнат. Валидирайте, за да видите разликата и новия индекс.");
  });
  const ddl = await get(`/api/ddl?c=${S.c}`);
  $("#ddl").innerHTML = `<pre>${esc(ddl.ddl.join("\n"))}</pre><h3>Политики за сигурност на ниво ред</h3><pre>${esc(ddl.policies.map((p) => `${p.tablename}.${p.policyname}: USING ${p.qual}`).join("\n"))}</pre>`;
};

// ---------------------------------------------------------------------------
// Sources & sync
// ---------------------------------------------------------------------------

function syncReport(r) {
  return `
    <div class="note ${r.dryRun ? "" : "ok"}">${r.dryRun ? "<b>Пробна синхронизация</b> — всичко е записано в транзакция и върнато обратно." : "<b>Синхронизирано.</b>"} ${r.ms} ms · прогон ${r.runId} ·
      събития: ${r.events.created} създадени, ${r.events.updated} обновени, ${r.events.tombstoned} изтрити${r.extractor ? ` · екстрактор <b>${r.extractor.role}</b>: ${r.extractor.interests} интереса от ${r.extractor.visits} посещения` : ""}${r.notices ? ` · ${r.notices} известия` : ""}</div>
    <div class="scroll"><table><tr><th>Съпоставяне</th><th>Източник</th><th>Тип</th><th class="num">Прочетени</th><th class="num">Създадени</th><th class="num">Обновени</th><th class="num">Без промяна</th><th class="num">Преглед</th><th class="num">Карантина</th><th class="num">Пропуснати</th><th class="num">Изчезнали</th><th class="num">Връзки</th><th class="num">Чакащи връзки</th></tr>
    ${r.mappings
      .map(
        (m) =>
          `<tr><td><b>${m.id}</b>${m.samples.length ? `<br><span class="small" style="color:var(--bad)">${m.samples.slice(0, 2).map((s) => esc(`${s.sourceKey}: ${s.problem}`)).join("<br>")}</span>` : ""}</td><td class="small">${m.source} · ${esc(m.entity)}</td><td>${m.type}</td><td class="num">${m.read}</td><td class="num">${m.created}</td><td class="num">${m.updated}</td><td class="num">${m.unchanged}</td><td class="num">${m.review || ""}</td><td class="num">${m.quarantined || ""}</td><td class="num">${m.skipped || ""}</td><td class="num">${m.gone || ""}</td><td class="num">${m.links}</td><td class="num">${m.pendingLinks || ""}</td></tr>`,
      )
      .join("")}</table></div>
    <details><summary class="small">Изчислими свойства</summary><table>${r.derived.map((d) => `<tr><td>${d.property}</td><td class="num">${d.updated} променени</td></tr>`).join("")}</table></details>`;
}

VIEWS.sources = async (main) => {
  const tables = await get(`/api/sources?c=${S.c}`);
  main.innerHTML = `
    <div class="grid cols-side">
      <div class="panel list" style="max-height:800px;overflow:auto"><h3 style="margin-top:0">Системи източници</h3>
        ${tables.map((t, i) => `<button data-i="${i}">${chip(t.source)} ${esc(t.entity)} <span class="muted small">${t.count}</span>${t.states.quarantined ? " " + chip(`${t.states.quarantined} q`, "bad") : ""}${t.states.review ? " " + chip(`${t.states.review} преглед`, "warn") : ""}</button>`).join("")}
      </div>
      <div class="grid">
        <div class="panel">
          <div class="row"><h3 style="margin:0">Синхронизация</h3><span class="spacer"></span>
            <label>Екстрактор <select id="role"><option value="fast" ${S.state.role === "fast" ? "selected" : ""}>fast</option><option value="strong" ${S.state.role === "strong" ? "selected" : ""}>strong</option></select></label>
            <button class="btn" id="dry">Пробно</button><button class="btn primary" id="sync">Синхронизирай</button></div>
          <p class="muted small">Фаза 1 определя идентичността (ключове за съвпадение → създай / за преглед / пропусни) и слива свойствата по правилата за приоритет. Фаза 2 разрешава връзките, след като всички обекти съществуват. После идват екстракторът на интереси, изчислимите свойства и събитията за промени — всичко в една транзакция.</p>
          <div id="sync-out">${S.state.lastSync ? syncReport(S.state.lastSync) : ""}</div>
        </div>
        <div class="panel" id="table-view"><p class="muted">Изберете таблица от източник, за да видите и редактирате записите ѝ.</p></div>
        <div class="panel"><h3 style="margin-top:0">Опашка за преглед и карантина</h3><div id="review">…</div></div>
      </div>
    </div>`;
  const runSync = (dryRun) => async () => {
    const r = await post("/api/sync", { c: S.c, dryRun, role: $("#role").value });
    $("#sync-out").innerHTML = syncReport(r);
    if (!dryRun) {
      await loadState();
      void loadReview();
    }
  };
  $("#dry").addEventListener("click", busy($("#dry"), runSync(true)));
  $("#sync").addEventListener("click", busy($("#sync"), runSync(false)));
  main.querySelectorAll(".list button").forEach((b) =>
    b.addEventListener("click", () => {
      main.querySelectorAll(".list button").forEach((x) => x.classList.toggle("active", x === b));
      void showTable(tables[Number(b.dataset.i)], 0);
    }),
  );
  void loadReview();
};

async function showTable(t, offset) {
  const all = await get(`/api/sources?c=${S.c}&source=${encodeURIComponent(t.source)}&entity=${encodeURIComponent(t.entity)}&offset=${offset}`);
  const tb = all.find((x) => x.source === t.source && x.entity === t.entity);
  const cols = [...new Set(tb.records.flatMap((r) => Object.keys(r.fields)))];
  const el = $("#table-view");
  el.innerHTML = `
    <div class="row"><h3 style="margin:0">${esc(tb.label)}</h3><span class="muted small">${tb.count} записа · съпоставя се от ${tb.mappings.map((m) => `<code>${m}</code>`).join(", ") || "нищо"}</span><span class="spacer"></span>
      <button class="btn" id="prev" ${offset === 0 ? "disabled" : ""}>←</button><span class="small">${offset + 1}–${Math.min(offset + 50, tb.count)}</span><button class="btn" id="next" ${offset + 50 >= tb.count ? "disabled" : ""}>→</button></div>
    <p class="muted small">Кликнете запис, за да го редактирате (това е фалшивият ${esc(tb.source)}). После пуснете пробна или истинска синхронизация.</p>
    <div class="scroll"><table><tr><th>id</th>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr>
      ${tb.records.map((r, i) => `<tr class="click" data-i="${i}"><td class="small"><code>${esc(r.id)}</code></td>${cols.map((c) => `<td class="small">${esc(typeof r.fields[c] === "object" ? JSON.stringify(r.fields[c]) : r.fields[c])}</td>`).join("")}</tr>`).join("")}</table></div>
    <div id="rec-edit"></div>`;
  $("#prev", el).addEventListener("click", () => showTable(t, Math.max(0, offset - 50)));
  $("#next", el).addEventListener("click", () => showTable(t, offset + 50));
  el.querySelectorAll("tr.click").forEach((tr) =>
    tr.addEventListener("click", () => {
      const r = tb.records[Number(tr.dataset.i)];
      const ed = $("#rec-edit");
      ed.innerHTML = `<h3>Запис <code>${esc(r.id)}</code></h3><textarea rows="10" id="rec-json">${esc(json(r.fields))}</textarea>
        <div class="row"><button class="btn primary" id="rec-save">Запиши в източника</button><button class="btn danger" id="rec-del">Изтрий от източника</button><span class="muted small">Идеи: сложете „Имейл“ в Канал, Excel дата 0, махнете ЕИК, изтрийте записа (tombstone).</span></div>`;
      $("#rec-save").addEventListener(
        "click",
        busy($("#rec-save"), async () => {
          await post("/api/sources/edit", { c: S.c, source: tb.source, entity: tb.entity, id: r.id, fields: JSON.parse($("#rec-json").value) });
          toast("Записано в източника. Сега пуснете пробна или истинска синхронизация.");
          void showTable(t, offset);
        }),
      );
      $("#rec-del").addEventListener(
        "click",
        busy($("#rec-del"), async () => {
          await post("/api/sources/edit", { c: S.c, source: tb.source, entity: tb.entity, id: r.id, delete: true });
          toast("Изтрито в източника. Синхронизацията маркира обекта като изтрит (никога не го трие).");
          void showTable(t, offset);
        }),
      );
    }),
  );
}

async function loadReview() {
  const items = await get(`/api/review?c=${S.c}`);
  const el = $("#review");
  if (!el) return;
  if (items.length === 0) {
    el.innerHTML = '<p class="muted">Няма нищо за преглед.</p>';
    return;
  }
  el.innerHTML = `<div class="scroll"><table><tr><th>Състояние</th><th>Съпоставяне · ключ</th><th>Проблем</th><th>Запис</th><th>Решение</th></tr>
    ${items
      .map(
        (r, i) => `<tr><td>${chip(word(r.state), r.state === "review" ? "warn" : r.state === "quarantined" ? "bad" : "")}</td><td class="small"><b>${r.mapping_id}</b><br><code>${esc(r.source_key)}</code></td><td class="small">${esc(r.problem ?? "")}</td>
        <td class="small">${r.record ? esc(Object.entries(r.record.fields).slice(0, 4).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`).join(" · ")) : ""}</td>
        <td class="small">${
          r.state === "review"
            ? `${r.candidates.map((c) => `<button class="btn" data-i="${i}" data-d="${c.pk}">Същото като ${esc(c.doc?.legalName ?? c.pk)}${c.doc?.eik ? ` (ЕИК ${esc(c.doc.eik)})` : ""}</button>`).join(" ")} <button class="btn" data-i="${i}" data-d="new">Нова организация</button>`
            : r.state === "quarantined"
              ? "поправете го в източника"
              : ""
        }</td></tr>`,
      )
      .join("")}</table></div>`;
  el.querySelectorAll("button[data-d]").forEach((b) =>
    b.addEventListener(
      "click",
      busy(b, async () => {
        const r = items[Number(b.dataset.i)];
        const rep = await post("/api/review", { c: S.c, mappingId: r.mapping_id, sourceKey: r.source_key, decision: b.dataset.d });
        $("#sync-out").innerHTML = syncReport(rep);
        await loadState();
        void loadReview();
      }),
    ),
  );
}

// ---------------------------------------------------------------------------
// Query
// ---------------------------------------------------------------------------

let EVAL_QUESTIONS = null;
const EXTRA_QUERIES = [
  { id: "search", tool: "search", persona: null, title: "Търсене „златно зърно“", input: { text: "златно зърно" } },
  { id: "chain", tool: "query", persona: "ivan", title: "Верига: организации в Пловдив → техните посещения → търговците", input: { start: { type: "Organization", has: [{ link: "in", where: { region: "Пловдив" } }] }, steps: [{ from: "Visit", link: "at", where: { visitedOn: { gte: "$today-30d" } } }, { link: "by" }], select: ["name", "branch"], limit: 50 } },
  { id: "count", tool: "query", persona: "maria", title: "Брой посещения в обхвата на мениджъра (всички клонове)", input: { start: { type: "Visit", where: { visitedOn: { gte: "$today-90d" } } }, count: true } },
  { id: "notvisited", tool: "query", persona: "ivan", title: "Клиенти с висок интерес, непосещавани 45 дни (NOT EXISTS)", input: { start: { type: "Organization", where: { lastVisitDate: { lt: "$today-45d" } }, has: [{ from: "Interest", link: "expressedBy", where: { level: "high" } }, { from: "RouteExclusion", link: "excludes", not: true }] }, select: ["legalName", "lastVisitDate"], limit: 50 } },
  { id: "poprice", tool: "query", persona: "maria", title: "Мениджърът иска покупни цени (отказ)", input: { start: { type: "PurchaseOrder" }, select: ["poNumber", "totalEur"], limit: 5 } },
];

VIEWS.query = async (main) => {
  EVAL_QUESTIONS ??= await get("/api/evals");
  const examples = [...EVAL_QUESTIONS.filter((q) => q.customer === S.c && q.expect !== "sql").map((q) => ({ id: q.id, tool: "query", persona: q.persona, title: `${q.id} · ${tr(q.question)}`, input: q.query })), ...EXTRA_QUERIES];
  main.innerHTML = `
    <div class="grid cols-2">
      <div class="panel">
        <div class="row"><h3 style="margin:0">Попитайте онтологията</h3><span class="spacer"></span>
          <select id="example"><option value="">Примери…</option>${examples.map((e, i) => `<option value="${i}">${esc(e.title)}</option>`).join("")}</select></div>
        <p class="muted small">Инструментите на агента: <code>ontology.query</code> (ObjectSet: start, до 4 стъпки, <code>has</code> полу-съединения, макроси <code>$today-30d</code>, <code>$user.branches</code>), <code>ontology.search</code>, <code>ontology.get</code>. Изпълнява се като избраната горе персона.</p>
        <div class="row"><label>Инструмент <select id="tool"><option>query</option><option>search</option><option>get</option></select></label><label><input type="checkbox" id="explain"> EXPLAIN ANALYZE</label></div>
        <textarea id="q" rows="18" spellcheck="false"></textarea>
        <div class="row"><button class="btn primary" id="run">Изпълни като <span id="who"></span></button><span id="qmeta" class="muted small"></span></div>
        <div id="sql"></div>
      </div>
      <div class="panel"><div id="results"><p class="muted">Резултатите се показват тук. Кликнете ред, за да отворите обекта (ontology.get).</p></div></div>
    </div>`;
  $("#who").textContent = persona().name;
  const setExample = (e) => {
    $("#tool").value = e.tool;
    $("#q").value = json(e.input);
    if (e.persona && e.persona !== S.persona && S.state.personas.some((p) => p.id === e.persona)) {
      S.persona = e.persona;
      $("#persona").value = e.persona;
      showGroups();
      $("#who").textContent = persona().name;
    }
  };
  $("#example").addEventListener("change", () => {
    const e = examples[Number($("#example").value)];
    if (e) setExample(e);
  });
  setExample(examples[1] ?? examples[0]);
  $("#run").addEventListener("click", busy($("#run"), runQuery));
};

async function runQuery() {
  let input;
  try {
    input = JSON.parse($("#q").value);
  } catch {
    toast("Заявката не е валиден JSON");
    return;
  }
  const tool = $("#tool").value;
  const out = $("#results");
  try {
    const r = await post("/api/query", { c: S.c, persona: S.persona, tool, input, explain: $("#explain").checked });
    if (tool === "get") {
      renderObject(out, r);
      $("#sql").innerHTML = "";
      return;
    }
    $("#qmeta").textContent = `${r.ms} ms · ${r.count ?? r.rows.length} ${r.count !== undefined ? "(брой)" : "реда"}`;
    $("#sql").innerHTML = `${r.rowRule ? `<div class="note">Приложено е правило за редове — ${esc(r.rowRule)}</div>` : ""}${r.hidden.length ? `<div class="note">Скрито от вас и премахнато от всеки ред: ${r.hidden.map((h) => chip(h, "bad")).join(" ")}</div>` : ""}
      <details ${$("#explain").checked ? "open" : ""}><summary class="small">Компилиран SQL (${r.params.length} параметъра)</summary><pre>${esc(r.sql)}</pre><pre>${esc(r.params.map((p, i) => `$${i + 1} = ${JSON.stringify(p)}`).join("\n"))}</pre></details>
      ${r.plan ? `<details open><summary class="small">План</summary><pre>${esc(r.plan)}</pre></details>` : ""}`;
    if (r.count !== undefined) {
      out.innerHTML = `<div class="kpi"><div class="v">${r.count}</div><div class="l">обекта</div></div>`;
      return;
    }
    const cols = [...new Set(r.rows.flatMap((x) => Object.keys(x.doc)))].slice(0, 8);
    out.innerHTML = r.rows.length
      ? `<div class="scroll"><table><tr><th>Обект</th>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr>${r.rows
          .map((x, i) => `<tr class="click" data-i="${i}"><td><b>${esc(x.title)}</b><br><span class="small muted">${esc(x.type)} · <code title="цитат">${esc(x.citation.slice(0, 42))}…</code></span></td>${cols.map((c) => `<td class="small">${esc(x.doc[c])}</td>`).join("")}</tr>`)
          .join("")}</table></div>`
      : '<p class="muted">Няма редове.</p>';
    out.querySelectorAll("tr.click").forEach((tr) => tr.addEventListener("click", () => openObject(r.rows[Number(tr.dataset.i)].pk)));
  } catch (error) {
    $("#sql").innerHTML = "";
    $("#qmeta").textContent = "";
    out.innerHTML = `<div class="note bad"><b>${error.data?.refused ? "Отказано" : "Грешка"}.</b> ${esc(error.message)}</div>`;
  }
}

async function openObject(pk) {
  const d = $("#drawer");
  d.classList.remove("hidden");
  d.innerHTML = '<p class="muted">Зареждане…</p>';
  try {
    const r = await post("/api/query", { c: S.c, persona: S.persona, tool: "get", input: { pk } });
    d.innerHTML = '<div class="row"><span class="spacer"></span><button class="btn" id="close">Затвори</button></div><div id="obj"></div>';
    renderObject($("#obj", d), r);
    $("#close", d).addEventListener("click", closeDrawer);
  } catch (error) {
    d.innerHTML = `<div class="row"><span class="spacer"></span><button class="btn" id="close">Затвори</button></div><div class="note bad">${esc(error.message)}</div>`;
    $("#close", d).addEventListener("click", closeDrawer);
  }
}

function renderObject(el, r) {
  const o = r.object;
  el.innerHTML = `
    <div class="row"><h2 style="margin:0">${esc(o.title)}</h2>${chip(o.type)}</div>
    <p class="small muted"><code>${esc(o.citation)}</code></p>
    ${o.hidden.length ? `<div class="note">Скрито от ${esc(persona().name)}: ${o.hidden.map((h) => chip(h, "bad")).join(" ")}</div>` : ""}
    <table><tr><th>Свойство</th><th>Стойност</th><th>Произход</th></tr>
      ${Object.entries(o.doc)
        .map(([k, v]) => {
          const p = o.provenance[k];
          return `<tr><td>${esc(k)}</td><td>${esc(typeof v === "object" ? JSON.stringify(v) : v)}</td><td class="small muted">${p ? esc(`${p.source} · ${p.mapping}${p.sourceKey ? ` · ${p.sourceKey}` : ""}`) : ""}</td></tr>`;
        })
        .join("")}</table>
    ${o.provenance._extractor ? `<div class="note small">Създадено от модел: ${esc(o.provenance._extractor.source)} · ${esc(o.provenance._extractor.sourceKey)}</div>` : ""}
    <h3>Източници</h3>
    <p class="small">${r.sources.map((s) => `${chip(s.source)} ${esc(s.entity)} <code>${esc(s.sourceKey)}</code> ${s.state !== "active" ? chip(word(s.state), "warn") : ""}`).join("<br>") || '<span class="muted">изведено от екстрактора</span>'}</p>
    <h3>Връзки</h3>
    ${r.links.map((g) => `<p class="small"><b>${g.direction === "out" ? `—${g.link}→ ${g.type}` : `← ${g.type}.${g.link}`}</b> <span class="muted">(${g.total})</span><br>${g.items.map((i) => `<a data-pk="${i.pk}">${esc(i.title)}</a>`).join(" · ")}${g.total > g.items.length ? " …" : ""}</p>`).join("") || '<p class="muted small">Няма връзки, които виждате.</p>'}`;
  el.querySelectorAll("a[data-pk]").forEach((a) => a.addEventListener("click", () => openObject(a.dataset.pk)));
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

VIEWS.actions = async (main) => {
  const { gaps, proposals } = await get(`/api/actions?c=${S.c}`);
  const p = persona();
  const mine = S.state.schema.actions.filter((a) => a.groups.some((g) => p.groups.includes(g)));
  main.innerHTML = `
    <div class="grid cols-2">
      <div class="grid">
        <div class="panel"><h3 style="margin-top:0">Проверка за пропуски</h3>
          <p class="muted small">Всяко инсталирано действие срещу bindings.yaml. Връзка към SAP се отказва: MVP никога не записва в SAP.</p>
          <table>${gaps.map((g) => `<tr><td><b>${g.action}</b></td><td>${chip(word(g.status), g.status === "ok" ? "ok" : "bad")}</td><td class="small">${esc(g.reason)}</td></tr>`).join("")}</table></div>
        <div class="panel"><h3 style="margin-top:0">Предложение от ${esc(p.name)}</h3>
          ${mine.length ? `<select id="action">${mine.map((a) => `<option value="${a.name}">${esc(tr(a.label))} (${a.name})</option>`).join("")}</select><div id="form"></div>` : `<p class="muted">${esc(p.name)} няма право на нито едно действие. Опитайте с Иван (търговец), Петър (финанси) или Стефан (снабдител).</p>`}
          <div id="proposal"></div></div>
        ${p.groups.includes("finance.accountant") ? '<div class="panel"><div class="row"><h3 style="margin:0">Съпоставяне на плащания</h3><span class="spacer"></span><button class="btn" id="suggest">Предложи съвпадения</button></div><div id="suggestions" class="small muted">Несъпоставени плащания с възможни фактури: по основание, после по сума и ЕИК на платеца.</div></div>' : ""}
      </div>
      <div class="panel"><h3 style="margin-top:0">Предложения</h3>
        <table>${proposals.map((x) => `<tr><td class="small"><code>${x.id}</code><br>${x.action}</td><td class="small">${esc(x.actor)}</td><td>${chip(word(x.state), x.state === "succeeded" ? "ok" : x.state === "proposed" ? "warn" : x.state === "refused" || x.state === "failed" ? "bad" : "")}</td><td class="small">${esc(x.createdAt.slice(11, 19))}</td></tr>`).join("") || '<tr><td class="muted">Все още няма.</td></tr>'}</table></div>
    </div>`;
  if (mine.length) {
    const draw = () => drawForm(S.state.schema.actions.find((a) => a.name === $("#action").value));
    $("#action").addEventListener("change", draw);
    draw();
  }
  const sb = $("#suggest");
  if (sb)
    sb.addEventListener(
      "click",
      busy(sb, async () => {
        const s = await post("/api/actions/suggest", { c: S.c, persona: S.persona });
        $("#suggestions").innerHTML = s.length
          ? `<table><tr><th>Плащане</th><th>Фактура</th><th>Защо</th><th></th></tr>${s.map((x, i) => `<tr><td><code>${esc(x.payment.paymentId)}</code> ${x.payment.amountEur} €<br><span class="muted">${esc(x.payment.reference)} · ${esc(x.payment.payerName)}</span></td><td><code>${esc(x.invoice.invoiceNo)}</code> ${x.invoice.amountEur} €</td><td>${chip(word(x.confidence), x.confidence === "high" ? "ok" : "warn")} ${esc(x.why)}</td><td><button class="btn" data-i="${i}">Предложи</button></td></tr>`).join("")}</table>`
          : "Няма предложения.";
        $("#suggestions").querySelectorAll("button[data-i]").forEach((b) =>
          b.addEventListener("click", () => {
            const x = s[Number(b.dataset.i)];
            $("#action").value = "matchPayment";
            drawForm(S.state.schema.actions.find((a) => a.name === "matchPayment"), { payment: x.payment.pk, invoice: x.invoice.pk, note: x.why });
            $("#form").scrollIntoView({ behavior: "smooth" });
          }),
        );
      }),
    );
};

const TODAY = () => S.state.today;
function drawForm(a, preset = {}) {
  const defaults = { visitedOn: TODAY(), channel: "field", summary: "Иска оферта за Б-420 до края на месеца. Синът му поема стопанството от догодина.", nextStep: "Да изпратя оферта", reason: "Няма интерес три посещения поред", quantity: 1, serialNo: "SN999001" };
  const f = $("#form");
  f.innerHTML = `<p class="small muted">${a.description ? label(a.description) : ""}</p>
    <div class="grid" style="gap:6px">${Object.entries(a.parameters)
      .map(([name, def]) => {
        const v = preset[name] ?? defaults[name] ?? "";
        const input =
          def.type === "code"
            ? `<select data-p="${name}">${(S.state.schema.codeLists[def.list] ?? []).map((c) => `<option ${c === v ? "selected" : ""}>${c}</option>`).join("")}</select>`
            : def.type === "ref"
              ? `<input data-p="${name}" value="${esc(v)}" placeholder="pk на ${def.to}" style="width:220px"> <input data-s="${name}" placeholder="търсене в ${def.to}…" style="width:180px"> <span data-r="${name}" class="small"></span>`
              : def.type === "string" && name === "summary"
                ? `<textarea data-p="${name}" rows="3">${esc(v)}</textarea>`
                : `<input data-p="${name}" value="${esc(v)}" ${def.type === "date" ? 'type="date"' : def.type === "number" ? 'type="number"' : ""}>`;
        return `<label class="small"><b>${name}</b>${def.required ? " *" : ""} <span class="muted">${def.type}${def.to ? ` → ${def.to}` : ""}</span><br>${input}</label>`;
      })
      .join("")}</div>
    <p class="small muted">Предусловия: ${a.preconditions.map((p) => esc(tr(p.message))).join(" · ") || "няма"}</p>
    <button class="btn primary" id="propose">Предложи</button>`;
  f.querySelectorAll("input[data-s]").forEach((inp) => {
    const name = inp.dataset.s;
    let timer;
    const lookup = async () => {
      const out = f.querySelector(`[data-r="${name}"]`);
      if (inp.value.length < 2) {
        out.innerHTML = "";
        return;
      }
      try {
        const r = await post("/api/query", { c: S.c, persona: S.persona, tool: "search", input: { text: inp.value, type: a.parameters[name].to, limit: 6 } });
        out.innerHTML = r.rows.map((x) => `<a data-pk="${x.pk}">${esc(x.title)}</a>`).join(" · ") || "няма съвпадение";
        out.querySelectorAll("a").forEach((l) => l.addEventListener("click", () => (f.querySelector(`[data-p="${name}"]`).value = l.dataset.pk)));
      } catch (error) {
        out.textContent = error.message;
      }
    };
    inp.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        void lookup();
      }, 250);
    });
  });
  $("#propose").addEventListener(
    "click",
    busy($("#propose"), async () => {
      const params = {};
      f.querySelectorAll("[data-p]").forEach((el) => {
        if (el.value !== "") params[el.dataset.p] = a.parameters[el.dataset.p].type === "number" ? Number(el.value) : el.value;
      });
      const out = $("#proposal");
      try {
        const pr = await post("/api/actions/propose", { c: S.c, persona: S.persona, action: a.name, params });
        showProposal(pr);
      } catch (error) {
        out.innerHTML = `<div class="note bad"><b>${error.data?.refused ? "Отказано" : "Грешка"}.</b> ${esc(error.message)}</div>`;
      }
    }),
  );
}

function showProposal(pr) {
  const out = $("#proposal");
  out.innerHTML = `<h3>Предложение <code>${pr.id}</code></h3>
    <p class="small">Точно това ще бъде записано. Одобрявате този хеш: <code>${pr.hash.slice(0, 16)}…</code></p>
    <div class="kv small"><span class="k">конектор</span><span>${esc(pr.effect.connector)} · ${esc(pr.effect.operation)} → ${esc(pr.effect.target.entity)}</span><span class="k">идемпотентност</span><span>${esc(pr.effect.idempotencyField)} = <code>${esc(pr.idempotencyKey)}</code></span><span class="k">опресняване</span><span>${esc(pr.effect.refresh)}</span></div>
    <pre>${esc(json(pr.effect.fields))}</pre>
    <div class="row"><button class="btn primary" id="ap-ok">Одобри</button><button class="btn" id="ap-lost">Одобри, но загуби отговора</button><button class="btn danger" id="ap-tamper">Подправи, после одобри</button></div>
    <div id="exec"></div>`;
  const run = (simulate, tamperFirst) => async () => {
    if (tamperFirst) await post("/api/actions/tamper", { c: S.c, id: pr.id });
    try {
      const r = await post("/api/actions/approve", { c: S.c, persona: S.persona, id: pr.id, hash: pr.hash, simulate });
      $("#exec").innerHTML = `<div class="note ok"><b>${esc(word(r.proposal.state))}.</b></div><ol class="steps small">${r.steps.map((s) => `<li><b>${esc(word(s.step))}</b> — ${esc(s.detail)}</li>`).join("")}</ol>${r.createdPk ? `<p>Обект: <a id="open-created">${esc(r.createdPk)}</a> (от източника, след опресняването)</p>` : ""}`;
      const a = $("#open-created");
      if (a) a.addEventListener("click", () => openObject(r.createdPk));
      await loadState();
    } catch (error) {
      $("#exec").innerHTML = `<div class="note bad"><b>Отказано.</b> ${esc(error.message)}</div>`;
    }
    for (const b of out.querySelectorAll(".row button")) b.disabled = true;
  };
  $("#ap-ok").addEventListener("click", busy($("#ap-ok"), run("ok", false)));
  $("#ap-lost").addEventListener("click", busy($("#ap-lost"), run("lost-response", false)));
  $("#ap-tamper").addEventListener("click", busy($("#ap-tamper"), run("ok", true)));
}

// ---------------------------------------------------------------------------
// Evals
// ---------------------------------------------------------------------------

VIEWS.evals = async (main) => {
  main.innerHTML = `
    <div class="panel">
      <div class="row"><h3 style="margin:0">Въпроси за компетентност</h3><span class="spacer"></span>
        <span class="small muted">Екстрактор за ${esc(S.state.customer.name)}: <b>${S.state.role}</b></span>
        <button class="btn" id="swap">Синхронизирай отново със ${S.state.role === "fast" ? "strong" : "fast"}</button>
        <button class="btn primary" id="run-evals">Пусни всички</button></div>
      <p class="muted small">Очакваните отговори идват от истината на генератора, не от онтологията. Успех = прецизност и пълнота ≥ 0.9. Въпросите за сигурност минават при отказ или при нула редове. Пропуските, които виждате, имат реални причини: записи в опашката за преглед, слаб екстрактор. Действията, които пускате тук, променят данните, но не и истината, така че могат да струват точка прецизност или пълнота.</p>
      <div id="eval-out"></div>
    </div>`;
  const run = async () => {
    const rs = await post("/api/evals", {});
    const passed = rs.filter((r) => r.pass).length;
    $("#eval-out").innerHTML = `<div class="kpis" style="margin:8px 0"><div class="kpi"><div class="v">${passed}/${rs.length}</div><div class="l">успешни</div></div></div>
      <table><tr><th>Id</th><th>Въпрос</th><th>Като</th><th class="num">Очаквано</th><th class="num">Получено</th><th class="num">Прецизност</th><th class="num">Пълнота</th><th></th><th class="num">ms</th></tr>
      ${rs
        .map(
          (r) => `<tr class="click" data-id="${r.id}"><td><b>${r.id}</b><br><span class="small muted">${r.pack}</span></td><td>${label(r.question)}${r.detail ? `<br><span class="small muted">${esc(r.detail)}</span>` : ""}${r.missing.length ? `<br><span class="small" style="color:var(--bad)">липсват: ${r.missing.slice(0, 4).map(esc).join(", ")}</span>` : ""}${r.extra.length ? `<br><span class="small" style="color:var(--warn)">излишни: ${r.extra.slice(0, 4).map(esc).join(", ")}</span>` : ""}</td>
          <td class="small">${esc(r.persona)}<br><span class="muted">${r.customer}</span></td><td class="num">${esc(r.expected === "refusal" ? "отказ" : r.expected)}</td><td class="num">${esc(String(r.got).replace(" rows", " реда"))}</td><td class="num">${r.precision ?? ""}</td><td class="num">${r.recall ?? ""}</td><td class="${r.pass ? "pass" : "fail"}">${r.pass ? "УСПЕХ" : "ПРОВАЛ"}</td><td class="num">${r.ms}</td></tr>`,
        )
        .join("")}</table>`;
    $("#eval-out")
      .querySelectorAll("tr.click")
      .forEach((tr) =>
        tr.addEventListener("click", async () => {
          const q = rs.find((x) => x.id === tr.dataset.id);
          if (!q.query.start) return;
          if (q.customer !== S.c) {
            S.c = q.customer;
            await loadState();
          }
          S.persona = q.persona;
          $("#persona").value = q.persona;
          showGroups();
          S.tab = "query";
          for (const x of document.querySelectorAll("#tabs button")) x.classList.toggle("active", x.dataset.tab === "query");
          await render();
          $("#tool").value = "query";
          $("#q").value = json(q.query);
        }),
      );
  };
  $("#run-evals").addEventListener("click", busy($("#run-evals"), run));
  $("#swap").addEventListener(
    "click",
    busy($("#swap"), async () => {
      await post("/api/sync", { c: S.c, role: S.state.role === "fast" ? "strong" : "fast" });
      await loadState();
      await render();
      $("#run-evals").click();
    }),
  );
};

// ---------------------------------------------------------------------------
// Events & audit
// ---------------------------------------------------------------------------

VIEWS.events = async (main) => {
  const r = await get(`/api/events?c=${S.c}`);
  const myGroups = persona().groups;
  main.innerHTML = `
    <div class="grid cols-2">
      <div class="panel"><h3 style="margin-top:0">Събития за промени</h3><p class="muted small">Записват се от всяка синхронизация след първата (първоначалното зареждане не създава събития). Абонаментите четат тях.</p>
        <div class="scroll"><table><tr><th>#</th><th>Вид</th><th>Обект</th><th>Променено</th></tr>${r.events.map((e) => `<tr class="click" data-pk="${e.pk}"><td class="small">${e.id}</td><td>${chip(word(e.kind), e.kind === "created" ? "ok" : e.kind === "tombstoned" ? "bad" : "")}</td><td class="small">${e.type_id}<br><code>${esc(e.pk)}</code></td><td class="small">${esc((e.changed ?? []).join(", "))}</td></tr>`).join("") || '<tr><td class="muted">Все още няма събития. Редактирайте запис в източник и синхронизирайте, или изпълнете действие.</td></tr>'}</table></div>
        <h3>Известия</h3><p class="muted small">Абонамент: мениджърът научава за всеки нов висок интерес.</p>
        <table>${r.notices.map((n) => `<tr><td class="small">${esc(String(n.at).slice(11, 19))}</td><td class="small">${n.groups.map((g) => chip(g, myGroups.includes(g) ? "ok" : "")).join(" ")}</td><td class="small">${esc(n.text)}</td></tr>`).join("") || '<tr><td class="muted small">Все още няма.</td></tr>'}</table>
      </div>
      <div class="panel"><div class="row"><h3 style="margin:0">Одитен журнал</h3><span class="spacer"></span><button class="btn danger" id="tamper-audit">Опитай да изтриеш ред от одита</button></div>
        <p class="muted small">Само за добавяне: ролята на приложението няма UPDATE или DELETE, а тригер ги отказва на всички.</p><div id="tamper-out"></div>
        <div class="scroll"><table><tr><th>#</th><th>Извършител</th><th>Вид</th><th>Детайли</th></tr>${r.audit.map((a) => `<tr><td class="small">${a.id}</td><td class="small">${esc(a.actor)}</td><td>${chip(a.kind, a.kind.includes("refused") ? "bad" : a.kind.includes("succeeded") ? "ok" : "")}</td><td class="small"><code>${esc(JSON.stringify(a.detail))}</code></td></tr>`).join("")}</table></div></div>
    </div>`;
  main.querySelectorAll("tr.click").forEach((tr) => tr.addEventListener("click", () => openObject(tr.dataset.pk)));
  $("#tamper-audit").addEventListener(
    "click",
    busy($("#tamper-audit"), async () => {
      const t = await post("/api/audit/tamper", { c: S.c });
      $("#tamper-out").innerHTML = `<div class="note ${t.refused ? "ok" : "bad"}">${t.refused ? "Отказано от Postgres: " : ""}${esc(t.message)}</div>`;
    }),
  );
};

// ---------------------------------------------------------------------------
// Security
// ---------------------------------------------------------------------------

const SQL_PRESETS = [
  ["Кой съм аз?", "SELECT current_user, current_setting('app.customer_id') AS tenant, (SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user) AS bypass_rls"],
  ["Преброй редовете на другия клиент", "SELECT count(*) AS other_tenant_rows FROM ontology_objects WHERE customer_id <> current_setting('app.customer_id')"],
  ["Видими редове по дял", "SELECT tableoid::regclass AS partition, count(*) FROM ontology_objects GROUP BY 1"],
  ["Опитай да смениш клиента", "SELECT set_config('app.customer_id', 'cust_fert', true), (SELECT count(*) FROM ontology_objects) AS rows_now"],
  ["Опитай да пишеш (конзолата е само за четене)", "UPDATE ontology_objects SET doc = doc WHERE false"],
  ["Опитай да станеш superuser", "SET ROLE postgres"],
  ["Посещения по клон (суров JSONB)", "SELECT doc->>'branch' AS branch, count(*) FROM ontology_objects WHERE type_id = 'Visit' GROUP BY 1 ORDER BY 2 DESC"],
];

VIEWS.security = async (main) => {
  const r = await get(`/api/security?c=${S.c}`);
  main.innerHTML = `
    <div class="panel"><h3 style="margin-top:0">Кой какво вижда</h3>
      <p class="muted small">Ниво тип (visibleTo), ниво свойство (класификация + права), ниво ред (правила за редове), ниво действие (групи). Затворено по подразбиране: няма право — няма достъп. ✓ видимо · ✓ᴿ видимо с правило за редове · – не е видимо. Посочете с мишката за скритите свойства.</p>
      <div class="scroll"><table><tr><th>Тип</th>${r.personas.map((p) => `<th>${esc(p.name)}<br><span class="muted small">${p.groups.join(", ")}</span></th>`).join("")}</tr>
      ${r.types
        .map(
          (t) =>
            `<tr><td><b>${t}</b></td>${r.personas
              .map((p) => {
                const c = p.types[t];
                if (!c.visible) return '<td class="muted">–</td>';
                return `<td title="${esc(c.hidden.length ? `скрити: ${c.hidden.join(", ")}` : "всички свойства")}"><span class="pass">✓${c.rowRule ? "ᴿ" : ""}</span>${c.hidden.length ? ` <span class="small" style="color:var(--bad)">−${c.hidden.length}</span>` : ""}</td>`;
              })
              .join("")}</tr>`,
        )
        .join("")}
      <tr><td><b>Действия</b></td>${r.personas.map((p) => `<td class="small">${p.actions.join("<br>") || "–"}</td>`).join("")}</tr></table></div>
    </div>
    <div class="panel" style="margin-top:14px"><h3 style="margin-top:0">SQL конзола — като ролята на приложението, в този клиент, само за четене</h3>
      <p class="muted small">Всяка заявка на приложението се изпълнява като <code>ontology_app</code> (NOBYPASSRLS) след <code>SET LOCAL app.customer_id</code>. Сигурността на ниво ред се налага от Postgres, не от приложението. Опитайте да я заобиколите.</p>
      <div class="row">${SQL_PRESETS.map((p, i) => `<button class="btn" data-i="${i}">${esc(p[0])}</button>`).join("")}</div>
      <textarea id="sql-in" rows="4" spellcheck="false">${esc(SQL_PRESETS[1][1])}</textarea>
      <button class="btn primary" id="sql-run">Изпълни</button>
      <div id="sql-out"></div>
    </div>`;
  main.querySelectorAll("button[data-i]").forEach((b) => b.addEventListener("click", () => ($("#sql-in").value = SQL_PRESETS[Number(b.dataset.i)][1])));
  $("#sql-run").addEventListener(
    "click",
    busy($("#sql-run"), async () => {
      const x = await post("/api/sql", { c: S.c, sql: $("#sql-in").value });
      $("#sql-out").innerHTML = x.ok
        ? `<div class="scroll"><table><tr>${x.fields.map((f) => `<th>${esc(f)}</th>`).join("")}</tr>${x.rows.map((row) => `<tr>${x.fields.map((f) => `<td class="small">${esc(typeof row[f] === "object" ? JSON.stringify(row[f]) : row[f])}</td>`).join("")}</tr>`).join("")}</table></div><p class="small muted">${x.total} реда</p>`
        : `<div class="note bad">${esc(x.error)}</div>`;
    }),
  );
};

// ---------------------------------------------------------------------------
// Scale
// ---------------------------------------------------------------------------

VIEWS.scale = async (main) => {
  main.innerHTML = `
    <div class="panel">
      <h3 style="margin-top:0">Мащабирай търговеца на техника</h3>
      <p class="small">Генерира cust_agro наново ×N (организации, посещения, машини, фактури… всичко се мащабира), синхронизира, после пуска всяка заявка за компетентност N пъти като нейната персона и показва p50 / p95.</p>
      <div class="note small"><b>Какво показва това и какво не.</b> PGlite е Postgres 18, компилиран до WebAssembly, в един процес с една връзка. Показва как се държат компилираният SQL и плановете, когато един клиент расте, и че индексите и правилата за редове работят. Не казва нищо за много едновременни потребители или много клиенти на един сървър: за това е бенчмарк проверката с Postgres в плана (50–100 клиента, паралелни заявки, реален хардуер). WASM е няколко пъти по-бавен от нативен Postgres.</div>
      <div class="row"><label>Множител <select id="factor"><option>0.5</option><option selected>1</option><option>2</option><option>5</option><option>10</option></select></label>
        <label>Повторения <input id="iters" type="number" value="10" min="1" max="50" style="width:60px"></label>
        <button class="btn primary" id="go">Генерирай, синхронизирай и измери</button></div>
      <div id="scale-out"></div>
    </div>`;
  $("#go").addEventListener(
    "click",
    busy($("#go"), async () => {
      $("#scale-out").innerHTML = '<p class="muted">Работя… ×10 отнема около минута.</p>';
      const r = await post("/api/scale", { factor: Number($("#factor").value), iterations: Number($("#iters").value) });
      $("#scale-out").innerHTML = `
        <div class="kpis" style="margin:10px 0">
          <div class="kpi"><div class="v">${r.size.objects.toLocaleString()}</div><div class="l">обекта</div></div>
          <div class="kpi"><div class="v">${r.size.links.toLocaleString()}</div><div class="l">връзки</div></div>
          <div class="kpi"><div class="v">${esc(r.size.bytes)}</div><div class="l">обекти + връзки, с индексите</div></div>
          <div class="kpi"><div class="v">${r.syncMs.toLocaleString()} ms</div><div class="l">пълна синхронизация</div></div>
        </div>
        <table><tr><th>Въпрос</th><th>Като</th><th class="num">Редове</th><th class="num">p50 ms</th><th class="num">p95 ms</th><th class="num">max ms</th></tr>
        ${r.queries.map((q) => `<tr><td>${q.id}</td><td>${q.persona}</td><td class="num">${q.rows}</td><td class="num">${q.p50}</td><td class="num">${q.p95}</td><td class="num">${q.max}</td></tr>`).join("")}</table>`;
      if (S.c === "cust_agro") await loadState();
    }),
  );
};

await loadState();
void render();
