import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { z } from "zod";
import { approve, gapCheck, isActionRefused, listProposals, propose, suggestMatches, tamper } from "./actions.js";
import { QUESTIONS, runEvals } from "./competency.js";
import type { EvalResult } from "./competency.js";
import type { Json } from "./expr.js";
import { generateAgro, generateBuild, generateFert } from "./generator.js";
import type { Dataset } from "./generator.js";
import { groupsOf, loadCustomer } from "./loader.js";
import type { CustomerConfig, FileSource, ResolvedSchema, SchemaLoadError } from "./loader.js";
import { MODEL_STAGES, draftExtension, loadOnboarding, mappingCoverage, profileSources, questionsOf, stageFiles, syncFindings } from "./onboarding.js";
import type { Coverage, ModelStage, WorkbenchQuestion } from "./onboarding.js";
import { ObjectSetSchema, canSeeProperty, canSeeType, isQueryRefused, runGet, runObjectSet, runSearch, viewerOf } from "./query.js";
import { TENANT_TABLES, ensureTenant, openStore, tenantDdl, withTenant } from "./store.js";
import { resolveReview, runSync } from "./sync.js";
import type { ExtractorRole, SyncReport } from "./sync.js";

/**
 * The playground server: an HTTP API over the ontology modules and a static
 * single-page UI. Everything is in memory; restarting starts over.
 */

const ROOT = join(import.meta.dirname, "..");
const PORT = Number(process.env.PORT ?? "4321");
const CUSTOMERS = [
  { id: "cust_agro", dir: "customers/agro" },
  { id: "cust_fert", dir: "customers/fert" },
  { id: "cust_build", dir: "customers/build" },
];

const overlay = new Map<string, string>();
const disk: FileSource = { read: (path) => readFileSync(join(ROOT, path), "utf8") };
const files: FileSource = {
  read: (path) => overlay.get(path) ?? readFileSync(join(ROOT, path), "utf8"),
};

interface Tenant {
  dir: string;
  config: CustomerConfig;
  data: Dataset;
  role: ExtractorRole;
  lastSync: SyncReport | null;
  scale: number;
  onboarding: OnboardingState;
}

interface Insight {
  id: string;
  rows: number;
  sample: string[];
  total: { property: string; sum: number } | null;
}
interface OnboardingState {
  stage: ModelStage;
  step: number;
  evals: EvalResult[] | null;
  insights: Insight[];
  dryRun: SyncReport | null;
  workbench: WorkbenchQuestion[];
}
const freshOnboarding = (): OnboardingState => ({ stage: "mapped", step: 0, evals: null, insights: [], dryRun: null, workbench: [] });

const db = await openStore();
const tenants = new Map<string, Tenant>();

function generate(id: string, scale: number): Dataset {
  if (id === "cust_agro") return generateAgro(scale);
  return id === "cust_build" ? generateBuild() : generateFert();
}

async function boot(): Promise<void> {
  for (const c of CUSTOMERS) {
    const config = loadCustomer(files, c.dir);
    await ensureTenant(db, c.id, config.schema);
    const t: Tenant = { dir: c.dir, config, data: generate(c.id, 1), role: "fast", lastSync: null, scale: 1, onboarding: freshOnboarding() };
    tenants.set(c.id, t);
    t.lastSync = await runSync(db, config, t.data, { actor: "system", role: t.role });
  }
}

function tenantOf(id: unknown): Tenant {
  const t = typeof id === "string" ? tenants.get(id) : undefined;
  if (t === undefined) throw new HttpError(404, `непознат клиент ${String(id)}`);
  return t;
}

interface ErrorExtra {
  cause?: string;
}
class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly extra: ErrorExtra = {},
  ) {
    super(message);
    this.name = "HttpError";
  }
}
const isHttpError = (error: unknown): error is HttpError => error instanceof Error && error.name === "HttpError";
const isSchemaLoadError = (error: unknown): error is SchemaLoadError => error instanceof Error && error.name === "SchemaLoadError";

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

function schemaView(s: ResolvedSchema) {
  return {
    version: s.version,
    layers: s.layers,
    groups: [...s.groups].map(([id, g]) => ({ id, label: g.label, origin: g.origin })),
    codeLists: Object.fromEntries(s.codeLists),
    warnings: s.warnings,
    types: [...s.types.values()].map((t) => ({
      name: t.name,
      kind: t.kind,
      label: t.label,
      description: t.description ?? null,
      key: t.key,
      origin: t.origin,
      extendedBy: t.extendedBy,
      visibleTo: [...t.visibleTo],
      rows: t.rows,
      properties: [...t.properties.values()].map((p) => ({
        name: p.name,
        type: p.type,
        list: p.list ?? null,
        indexed: p.indexed,
        required: p.required,
        classification: p.classification,
        visibleTo: p.visibleTo === undefined ? null : [...p.visibleTo],
        label: p.label,
        origin: p.origin,
        derived: p.derived ?? null,
      })),
      links: [...t.links.values()].map((l) => ({ name: l.name, to: l.to, label: l.label, origin: l.origin })),
    })),
    actions: [...s.actions.values()].map((a) => ({ name: a.name, label: a.label, description: a.description ?? null, groups: a.groups, origin: a.origin, parameters: a.parameters, preconditions: a.preconditions, effect: a.effect })),
  };
}

async function stateView(t: Tenant) {
  const counts = await withTenant(
    db,
    t.config.customer.id,
    async (tx) => {
      const types = await tx.query<{ type_id: string; n: number }>("SELECT type_id, count(*)::int AS n FROM ontology_objects WHERE tombstoned_at IS NULL GROUP BY 1");
      const states = await tx.query<{ state: string; n: number }>("SELECT state, count(*)::int AS n FROM ontology_source_records GROUP BY 1");
      const links = await tx.query<{ n: number }>("SELECT count(*)::int AS n FROM ontology_links");
      return { types: Object.fromEntries(types.rows.map((r) => [r.type_id, r.n])), sourceRecords: Object.fromEntries(states.rows.map((r) => [r.state, r.n])), links: links.rows[0]?.n ?? 0 };
    },
    { readOnly: true },
  );
  return {
    customers: [...tenants.values()].map((x) => ({ id: x.config.customer.id, name: x.config.customer.name, description: x.config.customer.description })),
    customer: { id: t.config.customer.id, name: t.config.customer.name, description: t.config.customer.description, extractors: t.config.customer.extractors },
    today: t.data.truth.today,
    scale: t.scale,
    role: t.role,
    personas: t.config.customer.personas.map((p) => ({ ...p, groups: [...groupsOf(t.config, p.id)] })),
    schema: schemaView(t.config.schema),
    mappings: t.config.mappings,
    bindings: t.config.bindings,
    gaps: gapCheck(t.config),
    lastSync: t.lastSync,
    counts,
    edited: [...overlay.keys()],
  };
}

function editableFiles(t: Tenant): { path: string; kind: string }[] {
  const packs = t.config.schema.layers.filter((l) => l.kind === "pack").map((l) => ({ path: `packs/${l.name}.yaml`, kind: "pack" }));
  return [...packs, ...["schema", "customer", "mappings", "bindings"].map((f) => ({ path: `${t.dir}/${f}.yaml`, kind: "customer" }))];
}

// ---------------------------------------------------------------------------
// Request bodies
// ---------------------------------------------------------------------------

const C = z.strictObject({ c: z.string() });
const Bodies = {
  schema: z.strictObject({ c: z.string(), path: z.string(), content: z.string(), activate: z.boolean().default(false) }),
  sync: z.strictObject({ c: z.string(), dryRun: z.boolean().default(false), role: z.enum(["fast", "strong"]).optional() }),
  sourceEdit: z.strictObject({ c: z.string(), source: z.string(), entity: z.string(), id: z.string(), fields: z.record(z.string(), z.json()).optional(), delete: z.boolean().optional() }),
  review: z.strictObject({ c: z.string(), mappingId: z.string(), sourceKey: z.string(), decision: z.string() }),
  query: z.strictObject({ c: z.string(), persona: z.string(), tool: z.enum(["query", "search", "get"]), input: z.json(), explain: z.boolean().default(false) }),
  propose: z.strictObject({ c: z.string(), persona: z.string(), action: z.string(), params: z.json() }),
  approve: z.strictObject({ c: z.string(), persona: z.string(), id: z.string(), hash: z.string(), simulate: z.enum(["ok", "lost-response"]).default("ok") }),
  tamper: z.strictObject({ c: z.string(), id: z.string() }),
  persona: z.strictObject({ c: z.string(), persona: z.string() }),
  evals: z.strictObject({ only: z.array(z.string()).optional() }),
  sql: z.strictObject({ c: z.string(), sql: z.string().max(4000) }),
  scale: z.strictObject({ factor: z.number().min(0.25).max(20), iterations: z.number().int().min(1).max(50).default(10) }),
};

const JsonBody = z.json();
type Body = z.infer<typeof JsonBody>;

async function readBody(req: IncomingMessage): Promise<Body> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  const text = Buffer.concat(chunks).toString("utf8");
  if (text === "") return {};
  try {
    return JsonBody.parse(JSON.parse(text));
  } catch (error) {
    throw new HttpError(400, "тялото на заявката не е JSON", { cause: String(error) });
  }
}

function parse<S extends z.ZodType>(schema: S, body: unknown): z.infer<S> {
  const r = schema.safeParse(body);
  if (!r.success) throw new HttpError(400, r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  return r.data;
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

async function validateSchema(t: Tenant, path: string, content: string) {
  const allowed = editableFiles(t).some((f) => f.path === path);
  if (!allowed) throw new HttpError(400, `${path} не е файл, който може да се редактира`);
  const trial: FileSource = { read: (p) => (p === path ? content : files.read(p)) };
  try {
    const config = loadCustomer(trial, t.dir);
    const before = t.config.schema;
    const added: string[] = [];
    for (const nt of config.schema.types.values()) {
      const ot = before.types.get(nt.name);
      if (ot === undefined) added.push(`type ${nt.name}`);
      else {
        for (const p of nt.properties.keys()) if (!ot.properties.has(p)) added.push(`${nt.name}.${p}`);
        for (const l of nt.links.keys()) if (!ot.links.has(l)) added.push(`${nt.name} —${l}→`);
      }
    }
    const removed = [...before.types.values()].flatMap((ot) => {
      const nt = config.schema.types.get(ot.name);
      return nt === undefined ? [`type ${ot.name}`] : [...ot.properties.keys()].flatMap((p) => (nt.properties.has(p) ? [] : [`${ot.name}.${p}`]));
    });
    const newDdl = tenantDdl(t.config.customer.id, config.schema).filter((s) => !tenantDdl(t.config.customer.id, before).includes(s));
    return { ok: true as const, config, version: config.schema.version, added, removed, ddl: newDdl, warnings: config.schema.warnings };
  } catch (error) {
    if (isSchemaLoadError(error)) return { ok: false as const, problems: error.problems };
    return { ok: false as const, problems: [{ file: path, path: "", message: error instanceof Error ? error.message : String(error) }] };
  }
}

async function benchmark(t: Tenant, iterations: number) {
  const qs = QUESTIONS.filter((q) => q.customer === t.config.customer.id && q.pack !== "safety");
  const out: { id: string; persona: string; rows: number; p50: number; p95: number; max: number }[] = [];
  for (const q of qs) {
    const v = viewerOf(t.config, q.persona, t.data.truth.today);
    const times: number[] = [];
    let rows = 0;
    for (let i = 0; i < iterations; i++) {
      const t0 = performance.now();
      const r = await runObjectSet(db, t.config, v, q.query);
      times.push(performance.now() - t0);
      rows = r.rows.length;
    }
    times.sort((a, b) => a - b);
    const at = (f: number) => Math.round((times[Math.min(times.length - 1, Math.floor(f * times.length))] ?? 0) * 10) / 10;
    out.push({ id: q.id, persona: q.persona, rows, p50: at(0.5), p95: at(0.95), max: at(1) });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Onboarding
// ---------------------------------------------------------------------------

/** Moves a customer to a walkthrough stage: its files become the stage's, the tenant reloads and syncs. */
async function applyStage(t: Tenant, stage: ModelStage): Promise<void> {
  const files4 = ["schema", "customer", "mappings", "bindings"].map((f) => `${t.dir}/${f}.yaml`);
  for (const f of files4) overlay.delete(f);
  for (const [path, content] of stageFiles(disk, t.dir, stage)) overlay.set(path, content);
  const config = loadCustomer(files, t.dir);
  await ensureTenant(db, config.customer.id, config.schema);
  if (stage === "start") {
    const id = config.customer.id;
    await db.exec(`TRUNCATE ${["ontology_events", "ontology_links", "ontology_source_records", "notices", "ontology_objects"].map((tb) => `${tb}_${id}`).join(", ")}`);
    t.onboarding.evals = null;
    t.onboarding.insights = [];
    t.onboarding.dryRun = null;
  }
  t.config = config;
  t.onboarding.stage = stage;
  t.lastSync = await runSync(db, config, t.data, { actor: `onboarding:${stage}`, role: t.role });
}

async function onboardingEvals(t: Tenant): Promise<void> {
  const id = t.config.customer.id;
  const ids = QUESTIONS.filter((q) => q.customer === id).map((q) => q.id);
  t.onboarding.evals = await runEvals(db, new Map([[id, t.config]]), new Map([[id, t.data]]), ids);
  const insights: Insight[] = [];
  for (const q of QUESTIONS) {
    if (q.customer !== id || q.pack === "safety") continue;
    try {
      const r = await runObjectSet(db, t.config, viewerOf(t.config, q.persona, t.data.truth.today), q.query);
      const numeric = [...t.config.schema.types.values()].flatMap((ty) => [...ty.properties.values()]).find((p) => p.type === "number" && r.rows.some((x) => typeof x.doc[p.name] === "number"));
      const sum = numeric === undefined ? 0 : r.rows.reduce((a, x) => a + (typeof x.doc[numeric.name] === "number" ? Number(x.doc[numeric.name]) : 0), 0);
      insights.push({ id: q.id, rows: r.rows.length, sample: r.rows.slice(0, 5).map((x) => x.title), total: numeric === undefined ? null : { property: numeric.name, sum } });
    } catch (error) {
      insights.push({ id: q.id, rows: 0, sample: [error instanceof Error ? error.message : String(error)], total: null });
    }
  }
  t.onboarding.insights = insights;
}

function onboardingView(t: Tenant) {
  const ob = loadOnboarding(disk, t.dir);
  const o = t.onboarding;
  const questions = questionsOf(t.config, ob, o.workbench, o.evals);
  // The model the questions need, across all of them.
  const needs = new Map<string, Coverage & { questions: string[] }>();
  for (const q of questions) for (const c of q.needs) needs.set(c.key, { ...c, questions: [...(needs.get(c.key)?.questions ?? []), q.id] });
  const all = [...needs.values()];
  const missing = all.filter((c) => c.origin === null);
  const byOrigin: { [origin: string]: number } = {};
  for (const c of all) byOrigin[c.origin ?? "missing"] = (byOrigin[c.origin ?? "missing"] ?? 0) + 1;
  const customerId = t.config.customer.id;
  const provided = all.length - missing.length;
  const fromPacks = all.filter((c) => c.origin !== null && c.origin !== customerId).length;
  const profile = profileSources(t.data, t.config);
  const mapCov = mappingCoverage(all, t.config);
  const unfilled = mapCov.filter((m) => m.by.length === 0 && !m.derived);
  const lastSync = t.lastSync;
  return {
    customer: { id: customerId, name: t.config.customer.name, description: t.config.customer.description },
    business: ob?.business ?? null,
    personas: t.config.customer.personas.map((p) => ({ id: p.id, name: p.name, title: p.title })),
    stage: o.stage,
    stages: MODEL_STAGES,
    step: o.step,
    layers: t.config.schema.layers.map((l) => ({ name: l.name, kind: l.kind, version: l.version })),
    questions,
    model: { needs: all, byOrigin, provided, total: all.length, fromPacks, draft: draftExtension(customerId, missing.map((c) => c.need), t.config.schema), warnings: t.config.schema.warnings },
    sources: { tables: profile.tables, findings: [...profile.findings, ...syncFindings(lastSync)] },
    mapping: {
      mappings: t.config.mappings.map((m) => ({ id: m.id, source: m.source, entity: m.from.entity, type: m.type, properties: Object.keys(m.properties), links: Object.keys(m.links) })),
      coverage: mapCov,
      unfilled: unfilled.map((m) => m.key),
      lastSync: lastSync === null ? null : { ms: lastSync.ms, events: lastSync.events, mappings: lastSync.mappings.map((m) => ({ id: m.id, read: m.read, created: m.created, updated: m.updated, review: m.review, quarantined: m.quarantined, links: m.links, pendingLinks: m.pendingLinks })) },
      dryRun: o.dryRun === null ? null : o.dryRun.mappings.map((m) => ({ id: m.id, read: m.read, created: m.created, review: m.review, quarantined: m.quarantined, links: m.links, pendingLinks: m.pendingLinks })),
    },
    value: { evals: o.evals, insights: o.insights },
  };
}

const ObBodies = {
  step: z.strictObject({ c: z.string(), step: z.number().int().min(0).max(20), stage: z.enum(MODEL_STAGES).optional() }),
  question: z.strictObject({
    c: z.string(),
    id: z.string().optional(),
    remove: z.boolean().optional(),
    question: z.strictObject({ en: z.string(), bg: z.string() }).optional(),
    persona: z.string().optional(),
    query: z.json().optional(),
    why: z.strictObject({ en: z.string(), bg: z.string() }).optional(),
  }),
  run: z.strictObject({ c: z.string(), id: z.string() }),
};

async function runWorkbench(t: Tenant, w: WorkbenchQuestion) {
  const r = await runObjectSet(db, t.config, viewerOf(t.config, w.persona, t.data.truth.today), w.query);
  const pks = r.rows.map((x) => x.pk);
  let check: { precision: number; recall: number; pass: boolean } | null = null;
  if (w.accepted !== null) {
    const want = new Set(w.accepted);
    const hit = pks.filter((p) => want.has(p)).length;
    const precision = pks.length === 0 ? (want.size === 0 ? 1 : 0) : hit / pks.length;
    const recall = want.size === 0 ? 1 : hit / want.size;
    check = { precision: Math.round(precision * 1000) / 1000, recall: Math.round(recall * 1000) / 1000, pass: precision >= 0.9 && recall >= 0.9 };
  }
  return { rows: r.rows.slice(0, 20), count: r.rows.length, hidden: r.hidden, rowRule: r.rowRule, sql: r.sql, check, pks };
}

const onboardingRoutes = {
  "GET /api/onboarding": async (_b: Body, url: URL) => onboardingView(tenantOf(url.searchParams.get("c"))),

  "POST /api/onboarding/step": async (body: Body) => {
    const b = parse(ObBodies.step, body);
    const t = tenantOf(b.c);
    if (b.stage !== undefined && b.stage !== t.onboarding.stage) await applyStage(t, b.stage);
    t.onboarding.step = b.step;
    return onboardingView(t);
  },

  "POST /api/onboarding/dry-run": async (body: Body) => {
    const t = tenantOf(parse(C, body).c);
    // The finished mappings, read without writing: what activating them would do.
    const finished = loadCustomer({ read: (p) => (p.startsWith(`${t.dir}/`) ? disk.read(p) : files.read(p)) }, t.dir);
    t.onboarding.dryRun = await runSync(db, finished, t.data, { dryRun: true, role: t.role, actor: "onboarding:dry-run" });
    return onboardingView(t);
  },

  "POST /api/onboarding/evals": async (body: Body) => {
    const t = tenantOf(parse(C, body).c);
    await onboardingEvals(t);
    return onboardingView(t);
  },

  "POST /api/onboarding/question": async (body: Body) => {
    const b = parse(ObBodies.question, body);
    const t = tenantOf(b.c);
    const list = t.onboarding.workbench;
    if (b.remove === true) {
      t.onboarding.workbench = list.filter((w) => w.id !== b.id);
      return onboardingView(t);
    }
    if (b.question === undefined || b.persona === undefined || b.query === undefined) throw new HttpError(400, "question, persona and query are required");
    viewerOf(t.config, b.persona, t.data.truth.today);
    const query = parse(ObjectSetSchema, b.query);
    const existing = list.find((w) => w.id === b.id);
    if (existing !== undefined) {
      existing.question = b.question;
      existing.persona = b.persona;
      existing.query = query;
      existing.why = b.why ?? existing.why;
      existing.accepted = null;
    } else {
      list.push({ id: `W${list.length + 1}`, question: b.question, persona: b.persona, query, why: b.why ?? { en: "Added in the workbench.", bg: "Добавен в работилницата." }, accepted: null });
    }
    return onboardingView(t);
  },

  "POST /api/onboarding/run": async (body: Body) => {
    const b = parse(ObBodies.run, body);
    const t = tenantOf(b.c);
    const w = t.onboarding.workbench.find((x) => x.id === b.id);
    if (w !== undefined) return runWorkbench(t, w);
    const q = QUESTIONS.find((x) => x.id === b.id && x.customer === t.config.customer.id);
    if (q === undefined) throw new HttpError(404, `no question ${b.id}`);
    const r = await runObjectSet(db, t.config, viewerOf(t.config, q.persona, t.data.truth.today), q.query);
    return { rows: r.rows.slice(0, 20), count: r.rows.length, hidden: r.hidden, rowRule: r.rowRule, sql: r.sql, check: null };
  },

  "POST /api/onboarding/accept": async (body: Body) => {
    const b = parse(ObBodies.run, body);
    const t = tenantOf(b.c);
    const w = t.onboarding.workbench.find((x) => x.id === b.id);
    if (w === undefined) throw new HttpError(404, `no workbench question ${b.id}`);
    w.accepted = (await runWorkbench(t, w)).pks;
    return onboardingView(t);
  },
};

type Handler = (body: Body, url: URL) => Promise<object>;

const routes = new Map(Object.entries({
  "GET /api/state": async (_b, url) => stateView(tenantOf(url.searchParams.get("c"))),

  "GET /api/files": async (_b, url) => {
    const t = tenantOf(url.searchParams.get("c"));
    return editableFiles(t).map((f) => ({ ...f, content: files.read(f.path), edited: overlay.has(f.path) }));
  },

  "POST /api/schema": async (body) => {
    const b = parse(Bodies.schema, body);
    const t = tenantOf(b.c);
    const r = await validateSchema(t, b.path, b.content);
    if (!r.ok || !b.activate) return r.ok ? { ...r, config: undefined } : r;
    overlay.set(b.path, b.content);
    // A pack is shared: reload every customer that installs it.
    for (const other of tenants.values()) {
      if (other !== t && !b.path.startsWith("packs/")) continue;
      try {
        const config = loadCustomer(files, other.dir);
        await ensureTenant(db, config.customer.id, config.schema);
        other.config = config;
        other.lastSync = await runSync(db, config, other.data, { actor: "schema-activate", role: other.role });
      } catch (error) {
        if (other === t) throw error;
      }
    }
    return { ...r, config: undefined, activated: true, sync: t.lastSync };
  },

  "POST /api/schema/reset": async (body) => {
    const b = parse(C, body);
    overlay.clear();
    for (const t of tenants.values()) {
      t.onboarding.stage = "mapped";
      t.config = loadCustomer(files, t.dir);
      t.lastSync = await runSync(db, t.config, t.data, { actor: "schema-reset", role: t.role });
    }
    return stateView(tenantOf(b.c));
  },

  "GET /api/ddl": async (_b, url) => {
    const t = tenantOf(url.searchParams.get("c"));
    const policies = await db.query<{ tablename: string; policyname: string; qual: string }>("SELECT tablename, policyname, qual FROM pg_policies ORDER BY tablename");
    return { ddl: tenantDdl(t.config.customer.id, t.config.schema), policies: policies.rows, tables: TENANT_TABLES };
  },

  "GET /api/sources": async (_b, url) => {
    const t = tenantOf(url.searchParams.get("c"));
    const offset = Number(url.searchParams.get("offset") ?? "0");
    const entity = url.searchParams.get("entity");
    const source = url.searchParams.get("source");
    const states = await withTenant(
      db,
      t.config.customer.id,
      async (tx) => (await tx.query<{ entity: string; source: string; state: string; n: number }>("SELECT source, entity, state, count(*)::int AS n FROM ontology_source_records GROUP BY 1, 2, 3")).rows,
      { readOnly: true },
    );
    return t.data.tables.map((tb) => ({
      source: tb.source,
      entity: tb.entity,
      base: tb.base ?? null,
      label: tb.label,
      count: tb.records.length,
      states: Object.fromEntries(states.filter((s) => s.source === tb.source && s.entity === tb.entity).map((s) => [s.state, s.n])),
      mappings: t.config.mappings.filter((m) => m.source === tb.source && m.from.entity === tb.entity).map((m) => m.id),
      records: tb.entity === entity && tb.source === source ? tb.records.slice(offset, offset + 50) : tb.records.slice(0, 8),
    }));
  },

  "POST /api/sources/edit": async (body) => {
    const b = parse(Bodies.sourceEdit, body);
    const t = tenantOf(b.c);
    const table = t.data.tables.find((x) => x.source === b.source && x.entity === b.entity);
    if (table === undefined) throw new HttpError(404, "няма такава таблица");
    const i = table.records.findIndex((r) => r.id === b.id);
    if (b.delete === true) {
      if (i < 0) throw new HttpError(404, "няма такъв запис");
      table.records.splice(i, 1);
    } else if (b.fields !== undefined) {
      const fields = { ...b.fields };
      if (i < 0) table.records.push({ id: b.id, fields });
      else table.records[i] = { id: b.id, fields };
    }
    return { ok: true, count: table.records.length };
  },

  "POST /api/sync": async (body) => {
    const b = parse(Bodies.sync, body);
    const t = tenantOf(b.c);
    if (b.role !== undefined) t.role = b.role;
    const r = await runSync(db, t.config, t.data, { dryRun: b.dryRun, role: t.role, actor: "playground" });
    if (!b.dryRun) t.lastSync = r;
    return r;
  },

  "GET /api/review": async (_b, url) => {
    const t = tenantOf(url.searchParams.get("c"));
    return withTenant(
      db,
      t.config.customer.id,
      async (tx) => {
        const items = await tx.query<{ mapping_id: string; source: string; entity: string; source_key: string; state: string; problem: string | null; candidates: string[] | null }>(
          "SELECT mapping_id, source, entity, source_key, state, problem, candidates FROM ontology_source_records WHERE state IN ('review', 'quarantined', 'skipped') ORDER BY state, mapping_id, source_key LIMIT 200",
        );
        const pks = [...new Set(items.rows.flatMap((r) => r.candidates ?? []))];
        const cands = await tx.query<{ pk: string; doc: { [k: string]: Json } }>("SELECT pk, doc FROM ontology_objects WHERE pk = ANY($1::text[])", [pks]);
        const byPk = new Map(cands.rows.map((r) => [r.pk, r.doc]));
        return items.rows.map((r) => {
          const table = t.data.tables.find((x) => x.source === r.source && x.entity === r.entity);
          const rec = table?.records.find((x) => x.id === r.source_key) ?? table?.records.find((x) => Object.values(x.fields).includes(r.source_key));
          return { ...r, record: rec ?? null, candidates: (r.candidates ?? []).map((pk) => ({ pk, doc: byPk.get(pk) ?? null })) };
        });
      },
      { readOnly: true },
    );
  },

  "POST /api/review": async (body) => {
    const b = parse(Bodies.review, body);
    const t = tenantOf(b.c);
    await resolveReview(db, t.config.customer.id, b.mappingId, b.sourceKey, b.decision, "playground");
    t.lastSync = await runSync(db, t.config, t.data, { role: t.role, actor: "playground" });
    return t.lastSync;
  },

  "POST /api/query": async (body) => {
    const b = parse(Bodies.query, body);
    const t = tenantOf(b.c);
    const v = viewerOf(t.config, b.persona, t.data.truth.today);
    if (b.tool === "query") return runObjectSet(db, t.config, v, b.input, b.explain);
    if (b.tool === "search") return runSearch(db, t.config, v, b.input);
    return runGet(db, t.config, v, b.input);
  },

  "GET /api/actions": async (_b, url) => {
    const t = tenantOf(url.searchParams.get("c"));
    return { gaps: gapCheck(t.config), proposals: await listProposals(db, t.config.customer.id) };
  },
  "POST /api/actions/propose": async (body) => {
    const b = parse(Bodies.propose, body);
    const t = tenantOf(b.c);
    return propose(db, t.config, viewerOf(t.config, b.persona, t.data.truth.today), b.action, b.params, t.data.truth.today);
  },
  "POST /api/actions/approve": async (body) => {
    const b = parse(Bodies.approve, body);
    const t = tenantOf(b.c);
    const r = await approve(db, t.config, t.data, viewerOf(t.config, b.persona, t.data.truth.today), b.id, b.hash, b.simulate);
    if (r.refresh !== null) t.lastSync = r.refresh;
    return r;
  },
  "POST /api/actions/tamper": async (body) => {
    const b = parse(Bodies.tamper, body);
    await tamper(db, tenantOf(b.c).config.customer.id, b.id);
    return { ok: true };
  },
  "POST /api/actions/suggest": async (body) => {
    const b = parse(Bodies.persona, body);
    const t = tenantOf(b.c);
    return suggestMatches(db, t.config, viewerOf(t.config, b.persona, t.data.truth.today));
  },

  "GET /api/evals": async () => QUESTIONS.map((q) => ({ id: q.id, pack: q.pack, customer: q.customer, persona: q.persona, question: q.question, query: q.query, expect: q.expect.kind })),
  "POST /api/evals": async (body) => {
    const b = parse(Bodies.evals, body);
    const configs = new Map([...tenants].map(([id, t]) => [id, t.config]));
    const data = new Map([...tenants].map(([id, t]) => [id, t.data]));
    return runEvals(db, configs, data, b.only);
  },

  "GET /api/events": async (_b, url) => {
    const t = tenantOf(url.searchParams.get("c"));
    return withTenant(
      db,
      t.config.customer.id,
      async (tx) => ({
        events: (await tx.query("SELECT id, at, run_id, kind, type_id, pk, changed FROM ontology_events ORDER BY id DESC LIMIT 150")).rows,
        audit: (await tx.query("SELECT id, at, actor, kind, detail FROM audit_log ORDER BY id DESC LIMIT 150")).rows,
        notices: (await tx.query("SELECT id, at, groups, text, pk FROM notices ORDER BY id DESC LIMIT 50")).rows,
      }),
      { readOnly: true },
    );
  },
  "POST /api/audit/tamper": async (body) => {
    const b = parse(C, body);
    try {
      await withTenant(db, tenantOf(b.c).config.customer.id, async (tx) => tx.query("DELETE FROM audit_log WHERE id = (SELECT min(id) FROM audit_log)"));
      return { refused: false, message: "изтриването мина (не трябваше)" };
    } catch (error) {
      return { refused: true, message: error instanceof Error ? error.message : String(error) };
    }
  },

  "GET /api/security": async (_b, url) => {
    const t = tenantOf(url.searchParams.get("c"));
    const personas = t.config.customer.personas.map((p) => {
      const v = viewerOf(t.config, p.id, t.data.truth.today);
      return {
        id: p.id,
        name: p.name,
        groups: [...v.groups],
        types: Object.fromEntries(
          [...t.config.schema.types.values()].map((ty) => {
            const visible = canSeeType(ty, v);
            const hidden = visible ? [...ty.properties.values()].flatMap((pr) => (canSeeProperty(pr, v) ? [] : [pr.name])) : [];
            const rowRule = visible && ty.rows.some((r) => r.groups.some((g) => v.groups.has(g))) && ![...v.groups].some((g) => ty.visibleTo.has(g) && !ty.rows.some((r) => r.groups.includes(g)));
            return [ty.name, { visible, hidden, rowRule }];
          }),
        ),
        actions: [...t.config.schema.actions.values()].flatMap((a) => (a.groups.some((g) => v.groups.has(g)) ? [a.name] : [])),
      };
    });
    return { personas, types: [...t.config.schema.types.keys()] };
  },
  "POST /api/sql": async (body) => {
    const b = parse(Bodies.sql, body);
    const t = tenantOf(b.c);
    try {
      return await withTenant(
        db,
        t.config.customer.id,
        async (tx) => {
          const r = await tx.query(b.sql);
          return { ok: true, fields: r.fields.map((f) => f.name), rows: r.rows.slice(0, 200), total: r.rows.length };
        },
        { readOnly: true, timeoutMs: 5000 },
      );
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  },

  "POST /api/scale": async (body) => {
    const b = parse(Bodies.scale, body);
    const t = tenantOf("cust_agro");
    const id = t.config.customer.id;
    const t0 = performance.now();
    t.data = generateAgro(b.factor);
    t.scale = b.factor;
    const genMs = Math.round(performance.now() - t0);
    // Wipe the tenant's partitions; the audit log is kept.
    await db.exec(`TRUNCATE ${["ontology_events", "ontology_links", "ontology_source_records", "notices", "ontology_objects"].map((tb) => `${tb}_${id}`).join(", ")}`);
    const sync = await runSync(db, t.config, t.data, { actor: "scale", role: t.role });
    t.lastSync = sync;
    const queries = await benchmark(t, b.iterations);
    const size = await db.query<{ objects: number; links: number; bytes: string }>(
      `SELECT (SELECT count(*)::int FROM ontology_objects_${id}) AS objects, (SELECT count(*)::int FROM ontology_links_${id}) AS links,
              pg_size_pretty(pg_total_relation_size('ontology_objects_${id}') + pg_total_relation_size('ontology_links_${id}')) AS bytes`,
    );
    return { factor: b.factor, generateMs: genMs, syncMs: sync.ms, size: size.rows[0] ?? null, queries };
  },
  ...onboardingRoutes,
} satisfies { [route: string]: Handler }));

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

const STATIC = new Map<string, readonly [string, string]>([
  ["/", ["public/index.html", "text/html; charset=utf-8"]],
  ["/app.js", ["public/app.js", "text/javascript; charset=utf-8"]],
  ["/i18n.js", ["public/i18n.js", "text/javascript; charset=utf-8"]],
  ["/onboarding.js", ["public/onboarding.js", "text/javascript; charset=utf-8"]],
  ["/style.css", ["public/style.css", "text/css; charset=utf-8"]],
]);

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://localhost");
  const file = STATIC.get(url.pathname);
  if (req.method === "GET" && file !== undefined) {
    res.writeHead(200, { "content-type": file[1], "cache-control": "no-store" });
    res.end(readFileSync(join(ROOT, file[0])));
    return;
  }
  const route = routes.get(`${req.method ?? "GET"} ${url.pathname}`);
  if (route === undefined) {
    send(res, 404, { error: "не е намерено" });
    return;
  }
  try {
    send(res, 200, await route(req.method === "POST" ? await readBody(req) : {}, url));
  } catch (error) {
    if (isHttpError(error)) send(res, error.status, { error: error.message, ...error.extra });
    else if (isQueryRefused(error)) send(res, 403, { error: error.message, refused: true });
    else if (isActionRefused(error)) send(res, error.status, { error: error.message, refused: true });
    else if (isSchemaLoadError(error)) send(res, 422, { error: error.message, problems: error.problems });
    else send(res, 500, { error: error instanceof Error ? error.message : String(error) });
  }
}

const started = performance.now();
process.stdout.write("Онтология — площадка: генерирам синтетични данни и синхронизирам клиентите…\n");
await boot();
createServer((req, res) => {
  void handle(req, res).catch((error: unknown) => {
    send(res, 500, { error: String(error) });
  });
}).listen(PORT, "127.0.0.1", () => {
  process.stdout.write(`Готово за ${Math.round(performance.now() - started)} ms → http://localhost:${PORT}\n`);
});
