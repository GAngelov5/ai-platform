import { stringify } from "yaml";
import { z } from "zod";
import { QUESTIONS } from "./competency.js";
import type { EvalResult } from "./competency.js";
import { FUNCTIONS } from "./expr.js";
import type { Json } from "./expr.js";
import type { Dataset } from "./generator.js";
import { parseYaml, resolveSchema } from "./loader.js";
import type { CustomerConfig, FileSource, ResolvedSchema } from "./loader.js";
import { BindingsFileSchema, CustomerFileSchema, CustomerSchemaFileSchema, LabelSchema, MappingsFileSchema, SourceNameSchema } from "./metamodel.js";
import type { Label, PropertyType } from "./metamodel.js";
import { ObjectSetSchema } from "./query.js";
import type { ObjectSet } from "./query.js";
import type { SyncReport } from "./sync.js";

/**
 * Onboarding a new business, as a process: business → questions → sources →
 * model → mapping → value → reuse. The model is derived from the questions:
 * every type, property and link a question's query touches is a requirement,
 * and each requirement is either provided by a layer (core, a pack, the
 * customer) or missing. Nothing here writes; the server applies stage files
 * as overlays and runs the sync.
 */

// ---------------------------------------------------------------------------
// The onboarding file (customers/<id>/onboarding.yaml), optional
// ---------------------------------------------------------------------------

export const OnboardingFileSchema = z.strictObject({
  business: z.strictObject({
    industry: LabelSchema,
    summary: LabelSchema,
    systems: z.array(z.strictObject({ name: z.string(), source: SourceNameSchema, entities: z.array(z.string()), note: LabelSchema })).default([]),
    pains: z.array(LabelSchema).default([]),
  }),
  questions: z
    .array(
      z.strictObject({
        id: z.string(),
        owner: z.string(),
        why: LabelSchema,
        /** Only for a question with no query yet (it is in no competency list). */
        question: LabelSchema.optional(),
        /** Why it cannot be answered with the current metamodel. */
        blocked: LabelSchema.optional(),
      }),
    )
    .default([]),
});
export type OnboardingFile = z.infer<typeof OnboardingFileSchema>;

export function loadOnboarding(files: FileSource, dir: string): OnboardingFile | null {
  let text: string;
  try {
    text = files.read(`${dir}/onboarding.yaml`);
  } catch {
    return null;
  }
  return parseYaml(`${dir}/onboarding.yaml`, text, OnboardingFileSchema);
}

// ---------------------------------------------------------------------------
// Requirements: what a question's query needs from the model
// ---------------------------------------------------------------------------

export interface Need {
  kind: "type" | "property" | "link";
  /** The type that holds it (for a link, the type the link starts from). */
  type: string;
  /** Property or link name; the type name for kind "type". */
  name: string;
  /** For a link: the type it points to, when the query says it. */
  to?: string;
  /** For a property: the value type the query's conditions imply. */
  valueType?: PropertyType;
}

export const needKey = (n: Need) => (n.kind === "type" ? n.type : n.kind === "property" ? `${n.type}.${n.name}` : `${n.type} —${n.name}→ ${n.to ?? "?"}`);

type Cond = ObjectSet["start"]["where"];
type HasItem = NonNullable<ObjectSet["start"]["has"]>[number];

function valueTypeOf(c: Json | undefined): PropertyType {
  const v = c !== null && typeof c === "object" && !Array.isArray(c) ? Object.entries(c).find(([k]) => k !== "orMissing" && k !== "exists")?.[1] : c;
  const one = Array.isArray(v) ? v[0] : v;
  if (typeof one === "number") return "number";
  if (typeof one === "boolean") return "boolean";
  if (typeof one === "string" && (/^\$today/.test(one) || /^\d{4}-\d{2}-\d{2}$/.test(one))) return "date";
  return "string";
}

/** The requirements of one ObjectSet query, resolving link targets through the schema where it can. */
export function needsOf(q: ObjectSet, schema: ResolvedSchema): Need[] {
  const out = new Map<string, Need>();
  const add = (n: Need) => {
    const k = needKey(n);
    if (!out.has(k)) out.set(k, n);
  };
  const props = (type: string, where: Cond) => {
    for (const [name, c] of Object.entries(where ?? {})) add({ kind: "property", type, name, valueType: valueTypeOf(c) });
  };
  // Returns the type reached by following one has-item or step from `type`.
  const follow = (type: string, link: string, from: string | undefined): string | undefined => {
    if (from !== undefined) {
      add({ kind: "type", type: from, name: from });
      add({ kind: "link", type: from, name: link, to: type });
      return from;
    }
    const to = schema.types.get(type)?.links.get(link)?.to;
    const n: Need = { kind: "link", type, name: link };
    if (to !== undefined) n.to = to;
    add(n);
    if (to !== undefined) add({ kind: "type", type: to, name: to });
    return to;
  };
  const walk = (type: string, has: HasItem[] | undefined) => {
    for (const h of has ?? []) {
      const next = follow(type, h.link, h.from);
      if (next === undefined) continue;
      props(next, h.where);
      walk(next, h.has);
    }
  };
  let current = q.start.type;
  add({ kind: "type", type: current, name: current });
  props(current, q.start.where);
  walk(current, q.start.has);
  for (const s of q.steps) {
    const next = follow(current, s.link, s.from);
    if (next === undefined) break;
    current = next;
    props(current, s.where);
    walk(current, s.has);
  }
  for (const p of [...(q.select ?? []), ...(q.orderBy === undefined ? [] : [q.orderBy.property])]) if (!out.has(`${current}.${p}`)) add({ kind: "property", type: current, name: p, valueType: "string" });
  return [...out.values()];
}

export interface Coverage {
  need: Need;
  key: string;
  /** The layer that provides it: core, a pack name, or the customer id; null when missing. */
  origin: string | null;
  derived: boolean;
}

export function coverageOf(needs: Need[], schema: ResolvedSchema): Coverage[] {
  return needs.map((need) => {
    const t = schema.types.get(need.type);
    let origin: string | null = null;
    let derived = false;
    if (t !== undefined) {
      if (need.kind === "type") origin = t.origin;
      else if (need.kind === "property") {
        const p = t.properties.get(need.name);
        if (p !== undefined) {
          origin = p.origin;
          derived = p.derived !== undefined;
        }
      } else {
        const l = t.links.get(need.name);
        if (l !== undefined && (need.to === undefined || l.to === need.to)) origin = l.origin;
      }
    }
    return { need, key: needKey(need), origin, derived };
  });
}

interface DraftSlot {
  properties: { [p: string]: { type: PropertyType } };
  links: { [l: string]: { to: string } };
}
interface DraftDoc {
  customer: string;
  extends: string[];
  types?: { [t: string]: DraftSlot & { kind: string; label: Label } };
  extend?: { [t: string]: DraftSlot };
}

/** A draft customer extension for what is missing. A person completes it: keys, derived rules, permissions. */
export function draftExtension(customerId: string, missing: Need[], schema: ResolvedSchema): string {
  if (missing.length === 0) return "";
  const types: { [t: string]: DraftSlot & { kind: string; label: Label } } = {};
  const extend: { [t: string]: DraftSlot } = {};
  const slot = (type: string) => {
    if (schema.types.has(type)) {
      extend[type] ??= { properties: {}, links: {} };
      return extend[type];
    }
    types[type] ??= { kind: "thing", label: { en: type, bg: type }, properties: {}, links: {} };
    return types[type];
  };
  for (const n of missing) {
    const s = slot(n.type);
    if (n.kind === "property") s.properties[n.name] = { type: n.valueType ?? "string" };
    if (n.kind === "link") s.links[n.name] = { to: n.to ?? "TODO" };
  }
  const packs = schema.layers.filter((l) => l.kind === "pack").map((l) => `${l.name}@${l.version.split(".")[0] ?? "1"}`);
  const doc: DraftDoc = { customer: customerId, extends: packs };
  if (Object.keys(types).length > 0) doc.types = types;
  if (Object.keys(extend).length > 0) doc.extend = extend;
  // Empty maps say nothing: drop them before writing.
  const body = stringify(doc).replaceAll(/^\s+(properties|links): \{\}\n/gm, "");
  return `# Draft from the questions. Complete it: keys, labels, which values are derived\n# (an aggregate over a link), and who may see what.\n${body}`;
}

// ---------------------------------------------------------------------------
// Source profiling
// ---------------------------------------------------------------------------

export interface FieldProfile {
  field: string;
  filled: number;
  distinct: number;
  kind: "number" | "date" | "text" | "list" | "empty";
  samples: string[];
  keyCandidate: boolean;
  usedBy: string[];
}
export interface TableProfile {
  source: string;
  entity: string;
  label: string;
  records: number;
  mappings: string[];
  fields: FieldProfile[];
}
export interface Finding {
  severity: "warn" | "info";
  table: string;
  text: Label;
}

const text = (v: Json | undefined) => (v === undefined || v === null ? "" : typeof v === "string" ? v : JSON.stringify(v));
const kindOf = (vals: Json[]): FieldProfile["kind"] => {
  const xs = vals.filter((v) => v !== "" && v !== null);
  if (xs.length === 0) return "empty";
  if (xs.every((v) => Array.isArray(v))) return "list";
  if (xs.every((v) => typeof v === "number")) return "number";
  if (xs.every((v) => typeof v === "string" && /^(\d{4}-\d{2}-\d{2}|\d{2}\.\d{2}\.\d{4}|\d{8})$/.test(v))) return "date";
  return "text";
};
const normName = (s: string) =>
  s
    .toLowerCase()
    .replaceAll(/["'„“”«»]/g, "")
    .replaceAll(/[\s.,-]+(еоод|оод|ад|ет|еад)$/g, "")
    .replaceAll(/[\s.,-]+/g, " ")
    .trim();

function fieldsUsed(expr: string): string[] {
  const out: string[] = [];
  for (const m of expr.matchAll(/fields\.([A-Za-z_][A-Za-z0-9_]*)|fields\["([^"]+)"\]/g)) out.push(m[1] ?? m[2] ?? "");
  return out;
}

export interface SourceProfile {
  tables: TableProfile[];
  findings: Finding[];
}

export function profileSources(data: Dataset, config: CustomerConfig): SourceProfile {
  const normalizeEik = FUNCTIONS.get("normalizeEik");
  const findings: Finding[] = [];
  const tables = data.tables.map((tb) => {
    const ms = config.mappings.filter((m) => m.source === tb.source && m.from.entity === tb.entity);
    const used = new Map<string, Set<string>>();
    for (const m of ms) {
      const exprs = [m.sourceKey, ...Object.values(m.properties), ...Object.values(m.links).flatMap((l) => ("key" in l.via ? Object.values(l.via.key) : [l.via.sourceKey]))];
      for (const e of exprs) for (const f of fieldsUsed(String(e))) used.set(f, (used.get(f) ?? new Set()).add(m.id));
    }
    const names = [...new Set(tb.records.flatMap((r) => Object.keys(r.fields)))];
    const n = tb.records.length;
    const label = `${tb.source}/${tb.entity}`;
    const fields = names.map((field) => {
      const vals = tb.records.map((r) => r.fields[field] ?? null);
      const filledVals = vals.filter((v) => v !== null && v !== "" && !(Array.isArray(v) && v.length === 0));
      const distinct = new Set(filledVals.map(text)).size;
      const f: FieldProfile = {
        field,
        filled: n === 0 ? 0 : filledVals.length / n,
        distinct,
        kind: kindOf(vals),
        samples: [...new Set(filledVals.map(text))].slice(0, 3),
        keyCandidate: n > 0 && filledVals.length === n && distinct === n,
        usedBy: [...(used.get(field) ?? [])],
      };
      // ЕИК-looking fields: count the values whose check digit fails.
      if (normalizeEik !== undefined && filledVals.length > 0 && filledVals.filter((v) => typeof v === "string" && /^(BG)?\d{9}(\d{4})?$/.test(v)).length > filledVals.length * 0.6) {
        const bad = filledVals.filter((v) => normalizeEik([v], { vars: new Map(), valueMaps: {}, today: data.truth.today }) === null).length;
        const missing = n - filledVals.length;
        if (bad + missing > 0)
          findings.push({ severity: "warn", table: label, text: { en: `${field}: ${missing} empty and ${bad} with a wrong check digit, of ${n}. These records cannot be matched by ЕИК.`, bg: `${field}: ${missing} празни и ${bad} с грешна контролна цифра от ${n}. Тези записи не могат да се съпоставят по ЕИК.` } });
      }
      // Name-like fields: values that differ only in quotes, case or the legal suffix.
      if (f.kind === "text" && distinct > n * 0.5 && n > 20) {
        const groups = new Map<string, Set<string>>();
        for (const v of filledVals) groups.set(normName(text(v)), (groups.get(normName(text(v))) ?? new Set()).add(text(v)));
        const dups = [...groups.values()].filter((g) => g.size > 1);
        const ex = dups[0];
        if (ex !== undefined) findings.push({ severity: "warn", table: label, text: { en: `${field}: ${dups.length} name(s) written in more than one way, e.g. ${[...ex].join(" / ")}. Likely the same company twice.`, bg: `${field}: ${dups.length} име(на), изписано(и) по повече от един начин, напр. ${[...ex].join(" / ")}. Вероятно същата фирма два пъти.` } });
      }
      return f;
    });
    if (ms.length === 0) findings.push({ severity: "info", table: label, text: { en: "No mapping reads this table yet.", bg: "Още нито едно съпоставяне не чете тази таблица." } });
    return { source: tb.source, entity: tb.entity, label: tb.label, records: n, mappings: ms.map((m) => m.id), fields };
  });
  return { tables, findings };
}

/** Findings only a sync can show: links whose target was not found, records sent to review. */
export function syncFindings(r: SyncReport | null): Finding[] {
  if (r === null) return [];
  return r.mappings.flatMap((m): Finding[] => {
    const out: Finding[] = [];
    const table = `${m.source}/${m.entity}`;
    if (m.pendingLinks > 0) out.push({ severity: "warn", table, text: { en: `${m.pendingLinks} link(s) from ${m.id} found no target. For a hand-typed name this usually means someone who is not in the master data yet.`, bg: `${m.pendingLinks} връзки от ${m.id} не намериха обект. При ръчно писано име това обикновено е някой, който още не е в основните данни.` } });
    if (m.review > 0) out.push({ severity: "warn", table, text: { en: `${m.review} record(s) of ${m.id} wait in the review queue.`, bg: `${m.review} записа от ${m.id} чакат в опашката за преглед.` } });
    if (m.read > m.created + m.updated + m.unchanged + m.review + m.quarantined + m.skipped) out.push({ severity: "info", table, text: { en: `${m.id}: some records merged into existing objects by a shared key.`, bg: `${m.id}: някои записи се сляха със съществуващи обекти по общ ключ.` } });
    return out;
  });
}

// ---------------------------------------------------------------------------
// Mapping coverage: which needed properties and links some mapping fills
// ---------------------------------------------------------------------------

export interface MappingCoverage {
  key: string;
  by: string[];
  derived: boolean;
}

export function mappingCoverage(cov: Coverage[], config: CustomerConfig): MappingCoverage[] {
  return cov.flatMap((c) => {
      if (c.origin === null) return [];
      const n = c.need;
      const by = config.mappings
        .filter((m) => m.type === n.type && (n.kind === "type" || (n.kind === "property" ? n.name in m.properties || Object.values(m.identity.matchOn).some((k) => "key" in k && k.key === n.name) : n.name in m.links)))
        .map((m) => m.id);
      return [{ key: c.key, by, derived: c.derived }];
    });
}

// ---------------------------------------------------------------------------
// Stages of the guided walkthrough, as file overlays
// ---------------------------------------------------------------------------

export const MODEL_STAGES = ["start", "packs", "model", "mapped"] as const;
export type ModelStage = (typeof MODEL_STAGES)[number];

/**
 * The customer's files at a stage, built from the files on disk (the finished
 * configuration): "start" has core and the country pack and only reference
 * data; "packs" installs the packs the customer extends; "model" adds the
 * customer's own extension; "mapped" is the finished configuration (no overlay).
 */
export function stageFiles(disk: FileSource, dir: string, stage: ModelStage): Map<string, string> {
  const out = new Map<string, string>();
  if (stage === "mapped") return out;
  const schemaPath = `${dir}/schema.yaml`;
  const target = parseYaml(schemaPath, disk.read(schemaPath), CustomerSchemaFileSchema);
  const base = new Set(["core", "bg"]);
  const ext = stage === "start" ? target.extends.filter((e) => base.has(e.split("@")[0] ?? "")) : target.extends;
  if (stage === "model") out.set(schemaPath, disk.read(schemaPath));
  else out.set(schemaPath, stringify({ customer: target.customer, extends: ext }));

  const mappingsPath = `${dir}/mappings.yaml`;
  const mf = parseYaml(mappingsPath, disk.read(mappingsPath), MappingsFileSchema);
  const reference = mf.mappings.filter((m) => m.source === "reference");
  out.set(mappingsPath, stringify({ valueMaps: mf.valueMaps, mappings: reference.map((m) => ({ ...m })) }));
  const bindingsPath = `${dir}/bindings.yaml`;
  parseYaml(bindingsPath, disk.read(bindingsPath), BindingsFileSchema);
  out.set(bindingsPath, "bindings: []\n");

  // Only groups the stage's schema defines; only mappings the stage has.
  const trial: FileSource = { read: (p) => out.get(p) ?? disk.read(p) };
  const schema = resolveSchema(trial, dir);
  const customerPath = `${dir}/customer.yaml`;
  const cf = parseYaml(customerPath, disk.read(customerPath), CustomerFileSchema);
  const groupMap = Object.fromEntries(Object.entries(cf.groupMap).map(([dg, gs]) => [dg, gs.filter((g) => schema.groups.has(g))]));
  const ids = new Set(reference.map((m) => m.id));
  out.set(customerPath, stringify({ ...cf, groupMap, syncOrder: cf.syncOrder.filter((id) => ids.has(id)) }));
  return out;
}

// ---------------------------------------------------------------------------
// Questions of one customer: competency questions, onboarding-only ones, and the workbench's
// ---------------------------------------------------------------------------

export interface WorkbenchQuestion {
  id: string;
  question: Label;
  persona: string;
  query: ObjectSet;
  why: Label;
  /** pks accepted as the expected answer; null until someone accepts one. */
  accepted: string[] | null;
}

export interface QuestionView {
  id: string;
  origin: "competency" | "onboarding" | "workbench";
  question: Label;
  persona: string;
  owner: string;
  why: Label | null;
  query: ObjectSet | null;
  blocked: Label | null;
  safety: boolean;
  needs: Coverage[];
  status: "blocked" | "not-modelled" | "modelled" | "pass" | "fail";
  eval: { pass: boolean; precision: number | null; recall: number | null; got: number | string; expected: number | string } | null;
}

export function questionsOf(config: CustomerConfig, onboarding: OnboardingFile | null, workbench: WorkbenchQuestion[], evals: EvalResult[] | null): QuestionView[] {
  const id = config.customer.id;
  const meta = new Map((onboarding?.questions ?? []).map((q) => [q.id, q]));
  const view = (origin: QuestionView["origin"], qid: string, question: Label, persona: string, raw: unknown, safety: boolean, why: Label | null, blocked: Label | null): QuestionView => {
    const parsed = raw === null ? null : ObjectSetSchema.safeParse(raw);
    const query = parsed?.success === true ? parsed.data : null;
    const needs = query === null ? [] : coverageOf(needsOf(query, config.schema), config.schema);
    const ev = evals?.find((e) => e.id === qid) ?? null;
    const modelled = needs.length > 0 && needs.every((c) => c.origin !== null);
    const status: QuestionView["status"] = blocked !== null ? "blocked" : !modelled ? "not-modelled" : ev === null ? "modelled" : ev.pass ? "pass" : "fail";
    return {
      id: qid,
      origin,
      question,
      persona,
      owner: meta.get(qid)?.owner ?? persona,
      why,
      query,
      blocked,
      safety,
      needs,
      status,
      eval: ev === null ? null : { pass: ev.pass, precision: ev.precision, recall: ev.recall, got: ev.got, expected: ev.expected },
    };
  };
  const out: QuestionView[] = [];
  for (const q of QUESTIONS) {
    if (q.customer !== id || q.expect.kind === "sql") continue;
    out.push(view("competency", q.id, q.question, q.persona, q.query, q.pack === "safety", meta.get(q.id)?.why ?? null, null));
  }
  for (const m of onboarding?.questions ?? []) {
    if (m.question === undefined || out.some((q) => q.id === m.id)) continue;
    out.push(view("onboarding", m.id, m.question, m.owner, null, false, m.why, m.blocked ?? { en: "Not written as a query yet.", bg: "Още не е написан като заявка." }));
  }
  for (const w of workbench) out.push(view("workbench", w.id, w.question, w.persona, w.query, false, w.why, null));
  return out;
}
