import { createHash, randomUUID } from "node:crypto";
import { matches } from "./conditions.js";
import { evaluate } from "./expr.js";
import type { Json } from "./expr.js";
import type { Dataset, SourceRecord, SourceTable } from "./generator.js";
import type { CustomerConfig, ResolvedProperty, ResolvedType } from "./loader.js";
import type { Mapping } from "./metamodel.js";
import { bulk, withTenant } from "./store.js";
import type { Db, Tx } from "./store.js";

/**
 * Sync (M8): source records → objects, in two phases. Phase one resolves
 * identity and merges properties (survivorship); phase two resolves links,
 * after every object exists. Then the model extractor, derived properties,
 * change events, and a write in one transaction (rolled back for a dry run).
 */

export type Doc = { [key: string]: Json };
export interface Prov {
  source: string;
  mapping: string;
  sourceKey: string;
}
interface Obj {
  pk: string;
  type: string;
  doc: Doc;
  provenance: { [prop: string]: Prov };
  hash: string;
  tombstoned: boolean;
  isNew: boolean;
}
interface SrcRec {
  mappingId: string;
  source: string;
  entity: string;
  sourceKey: string;
  pk: string | null;
  state: "active" | "review" | "quarantined" | "skipped" | "gone";
  hash: string;
  problem: string | null;
  candidates: string[] | null;
  resolution: string | null;
  touched: boolean;
}
export interface LinkRow {
  from_type: string;
  from_pk: string;
  link: string;
  to_type: string;
  to_pk: string;
  mapping_id: string;
  source_key: string;
}

export interface MappingReport {
  id: string;
  source: string;
  entity: string;
  type: string;
  read: number;
  created: number;
  updated: number;
  unchanged: number;
  review: number;
  quarantined: number;
  skipped: number;
  gone: number;
  links: number;
  pendingLinks: number;
  samples: { sourceKey: string; problem: string }[];
}
export interface SyncReport {
  runId: string;
  dryRun: boolean;
  ms: number;
  mappings: MappingReport[];
  extractor: { role: string; visits: number; interests: number; ms: number } | null;
  derived: { property: string; updated: number }[];
  events: { created: number; updated: number; tombstoned: number };
  tombstoned: number;
  notices: number;
}

export type ExtractorRole = "fast" | "strong";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export function canonical(v: Json | undefined): string {
  if (v === undefined) return "null";
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map((x) => canonical(x)).join(",")}]`;
  return `{${Object.entries(v)
    .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`)
    .join(",")}}`;
}
const docHash = (doc: Doc) => sha(canonical(doc)).slice(0, 16);
export const pkOf = (type: string, seed: string) => `${type.toLowerCase()}_${sha(seed).slice(0, 10)}`;

export function tableOf(data: Dataset, source: string, entity: string): SourceTable | undefined {
  return data.tables.find((t) => t.source === source && t.entity === entity);
}

const LEGAL_FORMS = new Set(["оод", "еоод", "ад", "ет", "зп", "ead", "ltd"]);
/** "ЗЛАТНО ЗЪРНО ООД (Харманли)" and "Златно зърно - Хасково ЕООД" share "златно зърно". */
function similarityKey(name: string): string {
  const tokens = name
    .toLowerCase()
    .replaceAll(/[„“"'()\-.,]/g, " ")
    .split(/\s+/)
    .filter((t) => t !== "" && !LEGAL_FORMS.has(t));
  return tokens.slice(0, 2).join(" ");
}

class Indexes {
  private byProp = new Map<string, Map<string, string>>();
  private similar = new Map<string, Map<string, Set<string>>>();
  constructor(private objects: Map<string, Obj>) {}
  private build(type: string, prop: string): Map<string, string> {
    const key = `${type}.${prop}`;
    let idx = this.byProp.get(key);
    if (idx === undefined) {
      idx = new Map();
      for (const o of this.objects.values()) {
        const v = o.doc[prop];
        if (o.type === type && !o.tombstoned && v !== undefined && v !== null) idx.set(String(v), o.pk);
      }
      this.byProp.set(key, idx);
    }
    return idx;
  }
  get(type: string, prop: string, value: Json): string | undefined {
    if (value === null) return undefined;
    return this.build(type, prop).get(String(value));
  }
  similarTo(type: string, prop: string, value: string): string[] {
    const key = `${type}.${prop}`;
    let idx = this.similar.get(key);
    if (idx === undefined) {
      idx = new Map();
      for (const o of this.objects.values()) {
        const v = o.doc[prop];
        if (o.type === type && !o.tombstoned && typeof v === "string") {
          const k = similarityKey(v);
          idx.set(k, (idx.get(k) ?? new Set()).add(o.pk));
        }
      }
      this.similar.set(key, idx);
    }
    return [...(idx.get(similarityKey(value)) ?? [])];
  }
  /** Keeps built indexes current when an object's property changes. */
  update(o: Obj, prop: string, before: Json | undefined) {
    const idx = this.byProp.get(`${o.type}.${prop}`);
    if (idx !== undefined) {
      if (before !== undefined && before !== null && idx.get(String(before)) === o.pk) idx.delete(String(before));
      const v = o.doc[prop];
      if (v !== undefined && v !== null) idx.set(String(v), o.pk);
    }
    const sim = this.similar.get(`${o.type}.${prop}`);
    const v = o.doc[prop];
    if (sim !== undefined && typeof v === "string") {
      const k = similarityKey(v);
      sim.set(k, (sim.get(k) ?? new Set()).add(o.pk));
    }
  }
}

interface Coerced {
  value: Json;
  problem?: string;
}

/** Coerces a mapped value to the property's type; returns a problem for a bad value. */
function coerce(p: ResolvedProperty, v: Json, codeLists: Map<string, string[]>): Coerced {
  if (v === null || v === "") return { value: null };
  switch (p.type) {
    case "number": {
      const n = typeof v === "number" ? v : Number(String(v).replace(",", "."));
      return Number.isFinite(n) ? { value: n } : { value: null, problem: `${p.name}: "${String(v)}" is not a number` };
    }
    case "date":
      return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? { value: v } : { value: null, problem: `${p.name}: "${JSON.stringify(v)}" is not a date` };
    case "boolean":
      return typeof v === "boolean" ? { value: v } : { value: v === "true" || v === 1 };
    case "code": {
      const s = String(v);
      const list = codeLists.get(p.list ?? "") ?? [];
      return list.includes(s) ? { value: s } : { value: null, problem: `${p.name}: „${s}“ не е в списъка с кодове ${p.list ?? "?"}` };
    }
    case "string":
      return { value: typeof v === "string" ? v : JSON.stringify(v) };
    default: {
      const never: never = p.type;
      throw new Error(`unknown property type ${String(never)}`);
    }
  }
}

// ---------------------------------------------------------------------------
// The interest extractor: a stand-in for the model role "fast" or "strong".
// ---------------------------------------------------------------------------

const CUES: [string, RegExp][] = [
  ["none", /не търси|няма интерес|не се интересува/i],
  ["high", /оферта|демонстрация|силен интерес/i],
  ["low", /може би|евентуално/i],
  ["medium", /интересува се|пита/i],
];
const levelOfText = (text: string): string => CUES.find(([, re]) => re.test(text))?.[0] ?? "low";
const escapeRe = (s: string) => s.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

export interface ProductAlias {
  pk: string;
  re: RegExp;
}
export function productAliases(products: { pk: string; doc: Doc }[]): ProductAlias[] {
  const out: ProductAlias[] = [];
  for (const p of products) {
    const aliases = String(p.doc.aliases ?? "")
      .split(/[|,]/)
      .map((a) => a.trim())
      .filter((a) => a !== "");
    if (aliases.length === 0) continue;
    out.push({ pk: p.pk, re: new RegExp(`(?<![\\p{L}\\p{N}])(?:${aliases.map(escapeRe).join("|")})(?![\\p{L}\\p{N}])`, "iu") });
  }
  return out;
}

/**
 * "fast" reads one cue per sentence; "strong" splits a sentence into clauses
 * at ", но" / ", а" first, so "Не търси X, но пита за Y" keeps Y.
 */
export function extractInterests(summary: string, aliases: ProductAlias[], role: ExtractorRole): { product: string; level: string; evidence: string }[] {
  const out: { product: string; level: string; evidence: string }[] = [];
  for (const sentence of summary.split(/(?<=[.!?])\s+/)) {
    const parts = role === "strong" ? sentence.split(/,\s*(?:но|а)\s+/) : [sentence];
    const sentenceLevel = levelOfText(sentence);
    for (const part of parts) {
      for (const a of aliases) {
        if (!a.re.test(part) || out.some((x) => x.product === a.pk)) continue;
        out.push({ product: a.pk, level: role === "strong" ? levelOfText(part) : sentenceLevel, evidence: sentence });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Loading state
// ---------------------------------------------------------------------------

interface ObjRow {
  pk: string;
  type_id: string;
  doc: Doc;
  provenance: { [prop: string]: Prov };
  hash: string;
  tombstoned: boolean;
}
interface SrcRow {
  mapping_id: string;
  source: string;
  entity: string;
  source_key: string;
  pk: string | null;
  state: SrcRec["state"];
  hash: string;
  problem: string | null;
  candidates: string[] | null;
  resolution: string | null;
}

async function loadState(tx: Tx) {
  const objects = new Map<string, Obj>();
  const rows = await tx.query<ObjRow>("SELECT pk, type_id, doc, provenance, hash, tombstoned_at IS NOT NULL AS tombstoned FROM ontology_objects");
  for (const r of rows.rows) objects.set(r.pk, { pk: r.pk, type: r.type_id, doc: r.doc, provenance: r.provenance, hash: r.hash, tombstoned: r.tombstoned, isNew: false });
  const srcs = new Map<string, SrcRec>();
  const srcRows = await tx.query<SrcRow>("SELECT mapping_id, source, entity, source_key, pk, state, hash, problem, candidates, resolution FROM ontology_source_records");
  for (const r of srcRows.rows) {
    srcs.set(`${r.mapping_id}|${r.source_key}`, {
      mappingId: r.mapping_id,
      source: r.source,
      entity: r.entity,
      sourceKey: r.source_key,
      pk: r.pk,
      state: r.state,
      hash: r.hash,
      problem: r.problem,
      candidates: r.candidates,
      resolution: r.resolution,
      touched: false,
    });
  }
  const links = (await tx.query<LinkRow>("SELECT from_type, from_pk, link, to_type, to_pk, mapping_id, source_key FROM ontology_links")).rows;
  return { objects, srcs, links };
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

export interface SyncOptions {
  /** Only these mappings (a targeted refresh after a write). Default: all, in syncOrder. */
  only?: string[];
  dryRun?: boolean;
  role?: ExtractorRole;
  actor: string;
}

/** Evaluates a mapping expression; an empty or failing value counts as no value. */
function evaluateOrNull(expr: string, ctx: Parameters<typeof evaluate>[1]): Json {
  try {
    const v = evaluate(expr, ctx);
    return v === "" ? null : v;
  } catch {
    return null;
  }
}

export async function runSync(db: Db, config: CustomerConfig, data: Dataset, opts: SyncOptions): Promise<SyncReport> {
  const started = performance.now();
  const runId = randomUUID().slice(0, 8);
  const { schema } = config;
  const today = data.truth.today;
  const role: ExtractorRole = opts.role ?? (config.customer.extractors[0]?.role === "strong" ? "strong" : "fast");
  const now = new Date().toISOString();
  try {
    return await withTenant(db, config.customer.id, async (tx) => {
      const { objects, srcs, links: existingLinks } = await loadState(tx);
      const initial = objects.size === 0;
      // A copy: later steps (derived properties) change docs in place, and events must still see what changed.
      const before = new Map([...objects].map(([pk, o]) => [pk, { hash: o.hash, tombstoned: o.tombstoned, doc: { ...o.doc } }]));
      const idx = new Indexes(objects);
      const order = config.customer.syncOrder.filter((id) => opts.only === undefined || opts.only.includes(id));
      const mappings = order.flatMap((id) => config.mappings.filter((m) => m.id === id));
      const reports = new Map<string, MappingReport>();
      const recordsOf = new Map<string, SourceRecord[]>();
      const bySourceKey = new Map<string, string>(); // source|entity|key → pk
      for (const s of srcs.values()) if (s.state === "active" && s.pk !== null) bySourceKey.set(`${s.source}|${s.entity}|${s.sourceKey}`, s.pk);

      // Phase one: objects.
      for (const m of mappings) {
        const type = schema.types.get(m.type);
        if (type === undefined) continue;
        const table = tableOf(data, m.source, m.from.entity);
        const records = table?.records ?? [];
        recordsOf.set(m.id, records);
        const rep: MappingReport = { id: m.id, source: m.source, entity: m.from.entity, type: m.type, read: records.length, created: 0, updated: 0, unchanged: 0, review: 0, quarantined: 0, skipped: 0, gone: 0, links: 0, pendingLinks: 0, samples: [] };
        reports.set(m.id, rep);
        const seen = new Set<string>();
        for (const rec of records) {
          const r = phaseOne(m, type, rec);
          if (r !== null) seen.add(r);
        }
        for (const s of srcs.values()) {
          if (s.mappingId === m.id && !seen.has(s.sourceKey) && s.state !== "gone") {
            s.state = "gone";
            s.touched = true;
            rep.gone++;
          }
        }
      }

      function phaseOne(m: Mapping, type: ResolvedType, rec: SourceRecord): string | null {
        const rep = reports.get(m.id);
        if (rep === undefined) return null;
        const ctx = { vars: new Map<string, Json>([["fields", rec.fields], ["id", rec.id], ["today", today]]), valueMaps: config.valueMaps, today };
        const problems: string[] = [];
        let sourceKey: string;
        try {
          const k = evaluate(m.sourceKey, ctx);
          sourceKey = k === null || k === "" ? rec.id : String(k);
        } catch (error) {
          sourceKey = rec.id;
          problems.push(error instanceof Error ? error.message : String(error));
        }
        const key = `${m.id}|${sourceKey}`;
        const recHash = sha(canonical(rec.fields)).slice(0, 16);
        const src: SrcRec = srcs.get(key) ?? { mappingId: m.id, source: m.source, entity: m.from.entity, sourceKey, pk: null, state: "active", hash: recHash, problem: null, candidates: null, resolution: null, touched: true };
        srcs.set(key, src);
        src.touched = true;
        src.hash = recHash;
        const props = new Map<string, Json>();
        for (const [p, expr] of Object.entries(m.properties)) {
          const def = type.properties.get(p);
          if (def === undefined) continue;
          try {
            const c = coerce(def, evaluate(expr, ctx), schema.codeLists);
            if (c.problem !== undefined) problems.push(c.problem);
            props.set(p, c.value);
          } catch (error) {
            problems.push(`${p}: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
        if (problems.length > 0) {
          src.state = "quarantined";
          src.problem = problems.join("; ");
          rep.quarantined++;
          if (rep.samples.length < 6) rep.samples.push({ sourceKey, problem: src.problem });
          return sourceKey;
        }

        // Identity.
        let pk: string | undefined;
        if (src.resolution !== null) pk = src.resolution === "new" ? pkOf(m.type, key) : src.resolution;
        if (pk === undefined && src.pk !== null && objects.has(src.pk)) pk = src.pk;
        const keyValues: Json[] = [];
        if (pk === undefined) {
          for (const k of m.identity.matchOn) {
            if ("key" in k) {
              const v = props.get(k.key) ?? null;
              keyValues.push(v);
              pk = idx.get(m.type, k.key, v);
            } else if ("source" in k) {
              // Another system's key for the same thing, e.g. the SAP customer number kept in Airtable.
              const v = evaluateOrNull(k.sourceKey, ctx);
              const hit = v === null ? undefined : bySourceKey.get(`${k.source}|${k.entity}|${String(v)}`);
              if (hit !== undefined && objects.get(hit)?.type === m.type) pk = hit;
            }
            if (pk !== undefined) break;
          }
        }
        if (pk === undefined) {
          const simProp = m.identity.reviewOnSimilar;
          const simValue = simProp === undefined ? null : (props.get(simProp) ?? null);
          const candidates = simProp !== undefined && typeof simValue === "string" && (keyValues[0] ?? null) === null ? idx.similarTo(m.type, simProp, simValue) : [];
          if (m.identity.onNoMatch === "skip") {
            src.state = "skipped";
            src.problem = "няма съответен обект; това съпоставяне само допълва съществуващи";
            rep.skipped++;
            return sourceKey;
          }
          if (m.identity.onNoMatch === "review" || candidates.length > 0) {
            src.state = "review";
            src.candidates = candidates;
            src.problem = candidates.length > 0 ? `няма ключ за съвпадение; прилича на ${candidates.length} съществуващ(и) обект(а)` : "няма съвпадение";
            src.pk = null;
            rep.review++;
            return sourceKey;
          }
          pk = pkOf(m.type, key);
        }
        let o = objects.get(pk);
        const createdNow = o === undefined;
        if (o === undefined) {
          o = { pk, type: m.type, doc: {}, provenance: {}, hash: "", tombstoned: false, isNew: true };
          objects.set(pk, o);
          rep.created++;
        }
        const revived = o.tombstoned;
        o.tombstoned = false;
        const beforeHash = docHash(o.doc);
        for (const [p, v] of props) {
          const prev = o.provenance[p];
          const rank: string[] = [...(m.survivorship[p] ?? [])];
          const pos = (s: string) => rank.indexOf(s);
          const mine = prev === undefined || prev.mapping === m.id;
          const wins = mine || prev.source === "derived" || (pos(m.source) !== -1 && (pos(prev.source) === -1 || pos(m.source) <= pos(prev.source)));
          if (!wins) continue;
          if (v === null) {
            if (mine && p in o.doc) {
              const old = o.doc[p];
              delete o.doc[p];
              delete o.provenance[p];
              idx.update(o, p, old);
            }
            continue;
          }
          const old = o.doc[p];
          o.doc[p] = v;
          o.provenance[p] = { source: m.source, mapping: m.id, sourceKey };
          if (old !== v) idx.update(o, p, old);
        }
        if (!createdNow) {
          if (docHash(o.doc) === beforeHash && !revived) rep.unchanged++;
          else rep.updated++;
        }
        src.pk = pk;
        src.state = "active";
        src.problem = null;
        src.candidates = null;
        bySourceKey.set(`${m.source}|${m.from.entity}|${sourceKey}`, pk);
        return sourceKey;
      }

      // Required properties are checked on the merged object: another source may supply them.
      for (const o of objects.values()) {
        if (o.tombstoned) continue;
        const t = schema.types.get(o.type);
        const missing = [...(t?.properties.values() ?? [])].filter((p) => p.required && p.derived === undefined && (o.doc[p.name] === undefined || o.doc[p.name] === null));
        if (missing.length === 0) continue;
        for (const s of srcs.values()) {
          if (s.pk !== o.pk || !s.touched || s.state !== "active") continue;
          s.state = "quarantined";
          s.problem = `required: ${missing.map((p) => p.name).join(", ")}`;
          const rep = reports.get(s.mappingId);
          if (rep !== undefined) {
            rep.quarantined++;
            if (o.isNew) rep.created--;
            if (rep.samples.length < 6) rep.samples.push({ sourceKey: s.sourceKey, problem: s.problem });
          }
        }
        if (o.isNew) objects.delete(o.pk);
      }

      // Objects no complete listing supports any more are tombstoned, never deleted. A record
      // that fails validation keeps its object's last good version: bad data is not a deletion.
      const owned = new Set<string>();
      for (const s of srcs.values()) if ((s.state === "active" || s.state === "quarantined") && s.pk !== null) owned.add(s.pk);
      let tombstoned = 0;
      const processedTypes = new Set(mappings.map((m) => m.type));
      for (const o of objects.values()) {
        if (!o.tombstoned && processedTypes.has(o.type) && o.provenance._extractor === undefined && !owned.has(o.pk)) {
          o.tombstoned = true;
          tombstoned++;
        }
      }

      // Phase two: links.
      const newLinks: LinkRow[] = [];
      for (const m of mappings) {
        const rep = reports.get(m.id);
        if (rep === undefined || Object.keys(m.links).length === 0) continue;
        for (const rec of recordsOf.get(m.id) ?? []) {
          const ctx = { vars: new Map<string, Json>([["fields", rec.fields], ["id", rec.id], ["today", today]]), valueMaps: config.valueMaps, today };
          let sk: string;
          try {
            const k = evaluate(m.sourceKey, ctx);
            sk = k === null || k === "" ? rec.id : String(k);
          } catch {
            continue;
          }
          const src = srcs.get(`${m.id}|${sk}`);
          if (src?.state !== "active" || src.pk === null) continue;
          const from = objects.get(src.pk);
          if (from === undefined || from.tombstoned) continue;
          for (const [linkName, spec] of Object.entries(m.links)) {
            const targets: (string | undefined)[] = [];
            let wanted = 0;
            try {
              if ("key" in spec.via) {
                for (const [prop, expr] of Object.entries(spec.via.key)) {
                  const v = evaluate(expr, ctx);
                  for (const x of Array.isArray(v) ? v : [v]) {
                    if (x === null || x === "") continue;
                    wanted++;
                    targets.push(idx.get(spec.type, prop, x));
                  }
                }
              } else {
                const v = evaluate(spec.via.sourceKey, ctx);
                if (v !== null && v !== "") {
                  wanted++;
                  targets.push(bySourceKey.get(`${spec.via.source}|${spec.via.entity}|${String(v)}`));
                }
              }
            } catch {
              continue;
            }
            for (const to of targets) {
              const target = to === undefined ? undefined : objects.get(to);
              if (target === undefined || target.tombstoned) {
                rep.pendingLinks++;
                continue;
              }
              newLinks.push({ from_type: from.type, from_pk: from.pk, link: linkName, to_type: target.type, to_pk: target.pk, mapping_id: m.id, source_key: sk });
              rep.links++;
            }
            if (wanted === 0) continue;
          }
        }
      }

      // The model extractor: interests from visit notes.
      let extractor: SyncReport["extractor"] = null;
      const ex = config.customer.extractors[0];
      const extractorLinks: LinkRow[] = [];
      // A targeted refresh (after an action) extracts again only if it re-read the extractor's input;
      // otherwise it keeps the interests and their links as they are.
      const extract = ex !== undefined && schema.types.has(ex.produces) && (opts.only === undefined || mappings.some((m) => m.type === ex.from));
      const allLinks = () => [...existingLinks.filter((l) => !mappings.some((m) => m.id === l.mapping_id) && !(extract && l.mapping_id === `extractor:${ex?.id ?? ""}`)), ...newLinks, ...extractorLinks];
      if (extract) {
        const t0 = performance.now();
        const products = [...objects.values()].filter((o) => o.type === "Product" && !o.tombstoned);
        const aliases = productAliases(products);
        const visitOrg = new Map<string, string>();
        for (const l of [...existingLinks.filter((l) => !mappings.some((m) => m.id === l.mapping_id)), ...newLinks]) if (l.from_type === ex.from && l.link === "at") visitOrg.set(l.from_pk, l.to_pk);
        const produced = new Set<string>();
        let visits = 0;
        for (const v of objects.values()) {
          if (v.type !== ex.from || v.tombstoned) continue;
          const text = v.doc[ex.property];
          if (typeof text !== "string") continue;
          visits++;
          for (const hit of extractInterests(text, aliases, role)) {
            const pk = pkOf(ex.produces, `${v.pk}|${hit.product}`);
            produced.add(pk);
            const doc = { level: hit.level, recordedOn: v.doc.visitedOn ?? today, evidence: hit.evidence };
            const prov: Prov = { source: "model", mapping: `extractor:${ex.id}`, sourceKey: v.pk };
            const provenance = { level: prov, recordedOn: prov, evidence: prov, _extractor: { source: `model:${role}`, mapping: ex.id, sourceKey: "prompt interests@v3" } };
            const o = objects.get(pk);
            if (o === undefined) objects.set(pk, { pk, type: ex.produces, doc, provenance, hash: "", tombstoned: false, isNew: true });
            else {
              o.doc = { ...o.doc, ...doc };
              o.provenance = { ...o.provenance, ...provenance };
              o.tombstoned = false;
            }
            const org = visitOrg.get(v.pk);
            const mk = (link: string, toType: string, to: string): LinkRow => ({ from_type: ex.produces, from_pk: pk, link, to_type: toType, to_pk: to, mapping_id: `extractor:${ex.id}`, source_key: v.pk });
            extractorLinks.push(mk("fromVisit", ex.from, v.pk), mk("forProduct", "Product", hit.product));
            if (org !== undefined) extractorLinks.push(mk("expressedBy", "Organization", org));
          }
        }
        for (const o of objects.values()) if (o.type === ex.produces && o.provenance._extractor !== undefined && !produced.has(o.pk) && !o.tombstoned) o.tombstoned = true;
        extractor = { role, visits, interests: produced.size, ms: Math.round(performance.now() - t0) };
      }

      // Derived properties, over the complete link set.
      const links = allLinks();
      const live = (pk: string) => {
        const o = objects.get(pk);
        return o !== undefined && !o.tombstoned ? o : undefined;
      };
      const incoming = new Map<string, LinkRow[]>();
      const outgoing = new Map<string, LinkRow[]>();
      for (const l of links) {
        const ik = `${l.to_pk}|${l.link}|${l.from_type}`;
        incoming.set(ik, [...(incoming.get(ik) ?? []), l]);
        const ok = `${l.from_pk}|${l.link}`;
        outgoing.set(ok, [...(outgoing.get(ok) ?? []), l]);
      }
      const derived: SyncReport["derived"] = [];
      for (const t of schema.types.values()) {
        for (const p of t.properties.values()) {
          const def = p.derived;
          if (def === undefined) continue;
          let updated = 0;
          for (const o of objects.values()) {
            if (o.type !== t.name || o.tombstoned) continue;
            const related = (def.over.from === undefined ? (outgoing.get(`${o.pk}|${def.over.link}`) ?? []).map((l) => live(l.to_pk)) : (incoming.get(`${o.pk}|${def.over.link}|${def.over.from}`) ?? []).map((l) => live(l.from_pk))).filter(
              (x): x is Obj => x !== undefined && matches(x.doc, def.where, { today }),
            );
            let value: Json;
            if (def.fn === "exists") value = related.length > 0;
            else if (def.fn === "count") value = related.length;
            else {
              const vals = related.map((x) => x.doc[def.property ?? ""]).filter((v): v is string | number => typeof v === "string" || typeof v === "number");
              value = vals.length === 0 ? null : vals.reduce((a, b) => (b > a ? b : a));
            }
            const old = o.doc[p.name];
            if (value === null) delete o.doc[p.name];
            else o.doc[p.name] = value;
            o.provenance[p.name] = { source: "derived", mapping: `${def.fn}(${def.over.from ?? t.name}.${def.over.link})`, sourceKey: "" };
            if (old !== (value ?? undefined)) updated++;
          }
          derived.push({ property: `${t.name}.${p.name}`, updated });
        }
      }

      // Diff, events and the write.
      const changedObjects: object[] = [];
      const events: object[] = [];
      const counts = { created: 0, updated: 0, tombstoned: 0 };
      const noticeRows: object[] = [];
      for (const o of objects.values()) {
        const h = docHash(o.doc);
        const was = before.get(o.pk);
        if (was !== undefined && was.hash === h && was.tombstoned === o.tombstoned) continue;
        o.hash = h;
        changedObjects.push({ customer_id: config.customer.id, type_id: o.type, pk: o.pk, doc: o.doc, provenance: o.provenance, hash: h, schema_version: schema.version, tombstoned: o.tombstoned });
        let kind: string;
        let changed: string[] = [];
        if (was === undefined) kind = "created";
        else if (o.tombstoned && !was.tombstoned) kind = "tombstoned";
        else {
          kind = "updated";
          changed = [...new Set([...Object.keys(o.doc), ...Object.keys(was.doc)])].filter((k) => canonical(o.doc[k]) !== canonical(was.doc[k]));
        }
        counts[kind === "created" ? "created" : kind === "tombstoned" ? "tombstoned" : "updated"]++;
        if (!initial) events.push({ customer_id: config.customer.id, run_id: runId, kind, type_id: o.type, pk: o.pk, changed });
        if (!initial && kind === "created" && o.type === "Interest" && o.doc.level === "high") {
          noticeRows.push({ customer_id: config.customer.id, groups: ["field-sales.manager"], text: `Записан висок интерес: ${String(o.doc.evidence ?? "")}`, pk: o.pk });
        }
      }
      await bulk(
        tx,
        (rs) => `INSERT INTO ontology_objects (customer_id, type_id, pk, doc, provenance, hash, synced_at, schema_version, tombstoned_at)
          SELECT customer_id, type_id, pk, doc, provenance, hash, now(), schema_version, CASE WHEN tombstoned THEN now() END
          FROM jsonb_to_recordset(${rs}) AS x(customer_id text, type_id text, pk text, doc jsonb, provenance jsonb, hash text, schema_version text, tombstoned boolean)
          ON CONFLICT (customer_id, pk) DO UPDATE SET doc = EXCLUDED.doc, provenance = EXCLUDED.provenance, hash = EXCLUDED.hash,
            synced_at = EXCLUDED.synced_at, schema_version = EXCLUDED.schema_version,
            tombstoned_at = CASE WHEN EXCLUDED.tombstoned_at IS NULL THEN NULL ELSE COALESCE(ontology_objects.tombstoned_at, EXCLUDED.tombstoned_at) END`,
        changedObjects,
      );
      const replaced = [...mappings.map((m) => m.id), ...(ex === undefined ? [] : [`extractor:${ex.id}`])];
      await tx.query("DELETE FROM ontology_links WHERE mapping_id = ANY($1::text[])", [replaced]);
      await bulk(
        tx,
        (rs) => `INSERT INTO ontology_links (customer_id, from_type, from_pk, link, to_type, to_pk, mapping_id, source_key)
          SELECT current_setting('app.customer_id'), from_type, from_pk, link, to_type, to_pk, mapping_id, source_key
          FROM jsonb_to_recordset(${rs}) AS x(from_type text, from_pk text, link text, to_type text, to_pk text, mapping_id text, source_key text)
          ON CONFLICT DO NOTHING`,
        [...newLinks, ...extractorLinks],
      );
      const srcRows = [...srcs.values()].flatMap((s) =>
        s.touched ? [{ mapping_id: s.mappingId, source: s.source, entity: s.entity, source_key: s.sourceKey, pk: s.pk, state: s.state, hash: s.hash, problem: s.problem, candidates: s.candidates, resolution: s.resolution }] : [],
      );
      await bulk(
        tx,
        (rs) => `INSERT INTO ontology_source_records (customer_id, mapping_id, source, entity, source_key, pk, state, hash, problem, candidates, resolution, seen_at)
          SELECT current_setting('app.customer_id'), mapping_id, source, entity, source_key, pk, state, hash, problem, candidates, resolution, now()
          FROM jsonb_to_recordset(${rs}) AS x(mapping_id text, source text, entity text, source_key text, pk text, state text, hash text, problem text, candidates jsonb, resolution text)
          ON CONFLICT (customer_id, mapping_id, source_key) DO UPDATE SET pk = EXCLUDED.pk, state = EXCLUDED.state, hash = EXCLUDED.hash,
            problem = EXCLUDED.problem, candidates = EXCLUDED.candidates, resolution = EXCLUDED.resolution, seen_at = EXCLUDED.seen_at`,
        srcRows,
      );
      await bulk(
        tx,
        (rs) => `INSERT INTO ontology_events (customer_id, run_id, kind, type_id, pk, changed)
          SELECT customer_id, run_id, kind, type_id, pk, changed FROM jsonb_to_recordset(${rs}) AS x(customer_id text, run_id text, kind text, type_id text, pk text, changed jsonb)`,
        events,
      );
      await bulk(
        tx,
        (rs) => `INSERT INTO notices (customer_id, groups, text, pk)
          SELECT customer_id, ARRAY(SELECT jsonb_array_elements_text(groups)), text, pk FROM jsonb_to_recordset(${rs}) AS x(customer_id text, groups jsonb, text text, pk text)`,
        noticeRows,
      );
      const report: SyncReport = {
        runId,
        dryRun: opts.dryRun === true,
        ms: Math.round(performance.now() - started),
        mappings: [...reports.values()],
        extractor,
        derived,
        events: counts,
        tombstoned,
        notices: noticeRows.length,
      };
      await tx.query("INSERT INTO audit_log (customer_id, actor, kind, detail) VALUES (current_setting('app.customer_id'), $1, $2, $3)", [
        opts.actor,
        opts.dryRun === true ? "sync.dry-run" : "sync.run",
        JSON.stringify({ runId, at: now, only: opts.only ?? "all", role, events: counts }),
      ]);
      // A dry run does every write, so constraints and triggers run, and then rolls back.
      if (opts.dryRun === true) await tx.rollback();
      return report;
    });
  } finally {
    if (opts.dryRun !== true) await db.exec(`ANALYZE ontology_objects_${config.customer.id}; ANALYZE ontology_links_${config.customer.id};`);
  }
}

/** Resolves a review item: create a new object, or merge into a candidate. The next sync applies it. */
export async function resolveReview(db: Db, customerId: string, mappingId: string, sourceKey: string, decision: string, actor: string): Promise<void> {
  await withTenant(db, customerId, async (tx) => {
    const r = await tx.query("UPDATE ontology_source_records SET resolution = $3 WHERE mapping_id = $1 AND source_key = $2 AND state = 'review'", [mappingId, sourceKey, decision]);
    if (r.affectedRows === 0) throw new Error("няма такъв елемент за преглед");
    await tx.query("INSERT INTO audit_log (customer_id, actor, kind, detail) VALUES (current_setting('app.customer_id'), $1, 'review.resolved', $2)", [actor, JSON.stringify({ mappingId, sourceKey, decision })]);
  });
}
