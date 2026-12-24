import { z } from "zod";
import { clausesOf } from "./conditions.js";
import type { MacroContext } from "./conditions.js";
import type { Json } from "./expr.js";
import { ADMIN_GROUP, groupsOf } from "./loader.js";
import type { CustomerConfig, ResolvedProperty, ResolvedType } from "./loader.js";
import { ConditionSchema, IdentSchema } from "./metamodel.js";
import type { Where } from "./metamodel.js";
import { propExpr, withTenant } from "./store.js";
import type { Db } from "./store.js";

/**
 * The agent's query tools (M2): ontology.query (an ObjectSet), ontology.search
 * and ontology.get. An ObjectSet compiles to one SQL statement, a chain of
 * CTEs with a MATERIALIZED anchor. Permissions are applied while compiling:
 * the type must be visible, filters may not use hidden properties, row rules
 * are added to every set, and hidden properties are removed from the output.
 */

const WhereSchema = z.record(z.string(), ConditionSchema);

export interface Has {
  link: string;
  from?: string | undefined;
  where?: Where | undefined;
  not?: boolean | undefined;
  has?: Has[] | undefined;
}
const HasSchema: z.ZodType<Has> = z.lazy(() =>
  z.strictObject({
    link: IdentSchema,
    from: IdentSchema.optional(),
    where: WhereSchema.optional(),
    not: z.boolean().optional(),
    has: z.array(HasSchema).max(4).optional(),
  }),
);

export const ObjectSetSchema = z.strictObject({
  start: z.strictObject({ type: IdentSchema, where: WhereSchema.optional(), has: z.array(HasSchema).max(4).optional() }),
  steps: z
    .array(z.strictObject({ link: IdentSchema, from: IdentSchema.optional(), where: WhereSchema.optional(), has: z.array(HasSchema).max(4).optional() }))
    .max(4)
    .default([]),
  select: z.array(IdentSchema).optional(),
  orderBy: z.strictObject({ property: IdentSchema, dir: z.enum(["asc", "desc"]).default("asc") }).optional(),
  limit: z.number().int().min(1).max(200).default(50),
  count: z.boolean().default(false),
});
export type ObjectSet = z.infer<typeof ObjectSetSchema>;

export const SearchSchema = z.strictObject({ text: z.string().min(2), type: IdentSchema.optional(), limit: z.number().int().min(1).max(50).default(20) });
export const GetSchema = z.strictObject({ pk: z.string().min(3) });

export class QueryRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QueryRefused";
  }
}
export const isQueryRefused = (error: unknown): error is QueryRefused => error instanceof Error && error.name === "QueryRefused";

export interface Viewer {
  persona: string;
  name: string;
  groups: Set<string>;
  macros: MacroContext;
}

export function viewerOf(config: CustomerConfig, personaId: string, today: string): Viewer {
  const persona = config.customer.personas.find((p) => p.id === personaId);
  if (persona === undefined) throw new QueryRefused(`непозната персона ${personaId}`);
  return {
    persona: personaId,
    name: persona.name,
    groups: groupsOf(config, personaId),
    macros: { today, user: { name: persona.name, branches: persona.attributes.branches, regions: persona.attributes.regions } },
  };
}

const intersects = (a: Set<string>, b: Set<string>) => [...a].some((x) => b.has(x));

export function canSeeType(t: ResolvedType, v: Viewer): boolean {
  // platform.admin is in no type's visibleTo: admins run the platform, they do not read the content.
  return !t.visibleTo.has(ADMIN_GROUP) && intersects(t.visibleTo, v.groups);
}
export function canSeeProperty(p: ResolvedProperty, v: Viewer): boolean {
  return p.visibleTo === undefined || intersects(p.visibleTo, v.groups);
}
export function hiddenProperties(t: ResolvedType, v: Viewer): string[] {
  return [...t.properties.values()].flatMap((p) => (canSeeProperty(p, v) ? [] : [p.name]));
}

export interface Citation {
  pk: string;
  citation: string;
}
export interface QueryResult {
  sql: string;
  params: Json[];
  ms: number;
  rows: { pk: string; type: string; title: string; doc: { [k: string]: Json }; citation: string }[];
  count?: number;
  plan?: string;
  hidden: string[];
  rowRule: string | null;
}

interface Hop {
  other: ResolvedType;
  forward: boolean;
}
export interface CompiledQuery {
  sql: string;
  params: Json[];
  hidden: string[];
  notes: string[];
}

class Compiler {
  params: Json[] = [];
  notes: string[] = [];
  constructor(
    private config: CustomerConfig,
    private v: Viewer,
  ) {}
  p(value: Json): string {
    this.params.push(value);
    return `$${this.params.length}`;
  }
  type(name: string): ResolvedType {
    const t = this.config.schema.types.get(name);
    if (t === undefined) throw new QueryRefused(`непознат тип ${name}`);
    if (!canSeeType(t, this.v)) throw new QueryRefused(`типът ${name} не е видим за ${this.v.name} (групи: ${[...this.v.groups].join(", ") || "няма"})`);
    return t;
  }
  where(t: ResolvedType, alias: string, where: Where | undefined, system = false): string[] {
    const out: string[] = [];
    for (const [prop, cond] of Object.entries(where ?? {})) {
      const p = t.properties.get(prop);
      if (p === undefined) throw new QueryRefused(`${t.name} has no property ${prop}`);
      if (!system && !canSeeProperty(p, this.v)) throw new QueryRefused(`${t.name}.${prop} е с класификация ${p.classification} и не е видимо за ${this.v.name}; не може да се ползва и във филтър`);
      const col = propExpr(alias, prop, p.type);
      const { clauses, orMissing } = clausesOf(cond, this.v.macros);
      const parts: string[] = [];
      for (const c of clauses) {
        const val = (x: string | number | boolean) => this.p(p.type === "number" ? Number(x) : String(x));
        const one = Array.isArray(c.value) ? (c.value[0] ?? "") : c.value;
        switch (c.op) {
          case "eq":
            parts.push(`${col} = ${val(one)}`);
            break;
          case "ne":
            parts.push(`${col} IS DISTINCT FROM ${val(one)}`);
            break;
          case "in": {
            const list = Array.isArray(c.value) ? c.value : [c.value];
            parts.push(`${col} = ANY(${this.p(list.map((x) => (p.type === "number" ? Number(x) : String(x))))}::${p.type === "number" ? "numeric" : "text"}[])`);
            break;
          }
          case "lt":
            parts.push(`${col} < ${val(one)}`);
            break;
          case "lte":
            parts.push(`${col} <= ${val(one)}`);
            break;
          case "gt":
            parts.push(`${col} > ${val(one)}`);
            break;
          case "gte":
            parts.push(`${col} >= ${val(one)}`);
            break;
          case "contains":
            parts.push(`${col} ILIKE '%' || ${this.p(String(one))} || '%'`);
            break;
          case "exists":
            parts.push(one === true ? `${alias}.doc ? ${this.p(prop)}` : `NOT (${alias}.doc ? ${this.p(prop)})`);
            break;
          default: {
            const never: never = c.op;
            throw new QueryRefused(`непознат оператор ${String(never)}`);
          }
        }
      }
      if (parts.length === 0) continue;
      out.push(orMissing ? `(${parts.join(" AND ")} OR NOT (${alias}.doc ? ${this.p(prop)}))` : parts.join(" AND "));
    }
    return out;
  }
  /** The row rules: a group that sees the type without a rule sees every row. */
  rows(t: ResolvedType, alias: string): string[] {
    const granting = [...this.v.groups].filter((g) => t.visibleTo.has(g));
    const rules = t.rows.filter((r) => r.groups.some((g) => this.v.groups.has(g)));
    const unrestricted = granting.some((g) => !t.rows.some((r) => r.groups.includes(g)));
    if (unrestricted || rules.length === 0) return [];
    const ors = rules.map((r) => this.where(t, alias, r.where, true).join(" AND ") || "TRUE");
    this.notes.push(`${t.name}: ${rules.map((r) => JSON.stringify(r.where)).join(" OR ")}`);
    return [`(${ors.join(" OR ")})`];
  }
  base(t: ResolvedType, alias: string): string[] {
    return [`${alias}.customer_id = current_setting('app.customer_id')`, `${alias}.type_id = ${this.p(t.name)}`, `${alias}.tombstoned_at IS NULL`, ...this.rows(t, alias)];
  }
  has(t: ResolvedType, alias: string, list: Has[] | undefined, depth: number): string[] {
    if (list === undefined) return [];
    if (depth > 4) throw new QueryRefused("depth limit is 4");
    return list.map((h, i) => {
      const { other, forward } = this.hop(t, h.link, h.from);
      const a = `${alias}h${i}`;
      const l = `${a}l`;
      const join = forward ? `${l}.from_pk = ${alias}.pk AND ${a}.pk = ${l}.to_pk` : `${l}.to_pk = ${alias}.pk AND ${a}.pk = ${l}.from_pk AND ${l}.from_type = ${this.p(other.name)}`;
      const conds = [`${l}.link = ${this.p(h.link)}`, join, ...this.base(other, a), ...this.where(other, a, h.where), ...this.has(other, a, h.has, depth + 1)];
      return `${h.not === true ? "NOT " : ""}EXISTS (SELECT 1 FROM ontology_links ${l}, ontology_objects ${a} WHERE ${conds.join(" AND ")})`;
    });
  }
  hop(t: ResolvedType, link: string, from: string | undefined): Hop {
    if (from === undefined) {
      const l = t.links.get(link);
      if (l === undefined) throw new QueryRefused(`${t.name} няма връзка ${link}; за да следвате връзка към ${t.name}, задайте "from"`);
      return { other: this.type(l.to), forward: true };
    }
    const other = this.type(from);
    const l = other.links.get(link);
    if (l?.to !== t.name) throw new QueryRefused(`${from}.${link} не сочи към ${t.name}`);
    return { other, forward: false };
  }
}

const TITLE_PROPS = ["legalName", "name", "dealNo", "poNumber", "invoiceNo", "paymentId", "orderNo", "serialNo", "rebateNo", "requestNo", "documentNo", "receiptNo", "deliveryNo"];
export function titleOf(type: string, doc: { [k: string]: Json }): string {
  for (const p of TITLE_PROPS) {
    const v = doc[p];
    if (typeof v === "string") return v;
  }
  const date = doc.visitedOn ?? doc.recordedOn ?? doc.decidedOn;
  const extra = doc.level ?? doc.branch ?? doc.reason;
  return `${type}${typeof date === "string" ? ` ${date}` : ""}${typeof extra === "string" ? ` · ${extra}` : ""}`;
}

interface Row {
  pk: string;
  type_id: string;
  doc: { [k: string]: Json };
  synced_at: Date;
}
const citationOf = (r: Row) => `lv_${r.type_id}_${r.pk}@${r.synced_at.toISOString()}`;

export function compileObjectSet(config: CustomerConfig, v: Viewer, q: ObjectSet): CompiledQuery {
  const c = new Compiler(config, v);
  let t = c.type(q.start.type);
  const ctes: string[] = [];
  ctes.push(
    `s0 AS MATERIALIZED (\n  SELECT o.pk, o.type_id, o.doc, o.synced_at FROM ontology_objects o\n  WHERE ${[...c.base(t, "o"), ...c.where(t, "o", q.start.where), ...c.has(t, "o", q.start.has, 1)].join("\n    AND ")}\n)`,
  );
  q.steps.forEach((s, i) => {
    const { other, forward } = c.hop(t, s.link, s.from);
    const link = forward
      ? `SELECT l.to_pk FROM ontology_links l JOIN s${i} ON l.from_pk = s${i}.pk WHERE l.link = ${c.p(s.link)}`
      : `SELECT l.from_pk FROM ontology_links l JOIN s${i} ON l.to_pk = s${i}.pk WHERE l.link = ${c.p(s.link)} AND l.from_type = ${c.p(other.name)}`;
    t = other;
    ctes.push(
      `s${i + 1} AS (\n  SELECT o.pk, o.type_id, o.doc, o.synced_at FROM ontology_objects o\n  WHERE ${[...c.base(t, "o"), `o.pk IN (${link})`, ...c.where(t, "o", s.where), ...c.has(t, "o", s.has, i + 2)].join("\n    AND ")}\n)`,
    );
  });
  const last = `s${q.steps.length}`;
  const hidden = hiddenProperties(t, v);
  for (const p of q.select ?? []) {
    const def = t.properties.get(p);
    if (def === undefined) throw new QueryRefused(`${t.name} has no property ${p}`);
    if (!canSeeProperty(def, v)) throw new QueryRefused(`${t.name}.${p} е с класификация ${def.classification} и не е видимо за ${v.name}`);
  }
  let order = "r.pk";
  if (q.orderBy !== undefined) {
    const def = t.properties.get(q.orderBy.property);
    if (def === undefined || !canSeeProperty(def, v)) throw new QueryRefused(`не може да се сортира по ${q.orderBy.property}`);
    order = `${propExpr("r", def.name, def.type)} ${q.orderBy.dir} NULLS LAST, r.pk`;
  }
  const docExpr = q.select === undefined ? `r.doc - ${c.p(hidden)}::text[]` : `jsonb_strip_nulls(jsonb_build_object(${q.select.map((p) => `${c.p(p)}::text, r.doc->${c.p(p)}::text`).join(", ")}))`;
  const final = q.count ? `SELECT count(*)::int AS n FROM ${last} r` : `SELECT r.pk, r.type_id, ${docExpr} AS doc, r.synced_at FROM ${last} r\nORDER BY ${order}\nLIMIT ${q.limit}`;
  return { sql: `WITH ${ctes.join(",\n")}\n${final}`, params: c.params, hidden, notes: c.notes };
}

export async function runObjectSet(db: Db, config: CustomerConfig, v: Viewer, input: unknown, explain = false): Promise<QueryResult> {
  const parsed = ObjectSetSchema.safeParse(input);
  if (!parsed.success) throw new QueryRefused(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  const { sql, params, hidden, notes } = compileObjectSet(config, v, parsed.data);
  const t0 = performance.now();
  return withTenant(
    db,
    config.customer.id,
    async (tx) => {
      const result: QueryResult = { sql, params, ms: 0, rows: [], hidden, rowRule: notes.length === 0 ? null : notes.join("; ") };
      if (parsed.data.count) {
        const r = await tx.query<{ n: number }>(sql, params);
        result.count = r.rows[0]?.n ?? 0;
      } else {
        const r = await tx.query<Row>(sql, params);
        result.rows = r.rows.map((x) => ({ pk: x.pk, type: x.type_id, title: titleOf(x.type_id, x.doc), doc: x.doc, citation: citationOf(x) }));
      }
      result.ms = Math.round((performance.now() - t0) * 10) / 10;
      if (explain) {
        const plan = await tx.query<{ "QUERY PLAN": string }>(`EXPLAIN (ANALYZE, COSTS OFF, BUFFERS OFF) ${sql}`, params);
        result.plan = plan.rows.map((r) => r["QUERY PLAN"]).join("\n");
      }
      return result;
    },
    { readOnly: true, timeoutMs: 5000 },
  );
}

export async function runSearch(db: Db, config: CustomerConfig, v: Viewer, input: unknown): Promise<QueryResult> {
  const parsed = SearchSchema.safeParse(input);
  if (!parsed.success) throw new QueryRefused(parsed.error.issues.map((i) => i.message).join("; "));
  const c = new Compiler(config, v);
  const branches: string[] = [];
  for (const t of config.schema.types.values()) {
    if (parsed.data.type !== undefined && t.name !== parsed.data.type) continue;
    if (!canSeeType(t, v)) continue;
    const props = [...t.properties.values()].filter((p) => p.indexed && p.type === "string" && canSeeProperty(p, v));
    if (props.length === 0) continue;
    const text = c.p(parsed.data.text);
    branches.push(
      `(SELECT o.pk, o.type_id, o.doc - ${c.p(hiddenProperties(t, v))}::text[] AS doc, o.synced_at FROM ontology_objects o WHERE ${[...c.base(t, "o"), `(${[...props.map((p) => `${propExpr("o", p.name, p.type)} ILIKE '%' || ${text} || '%'`), `o.pk IN (SELECT s.pk FROM ontology_source_records s WHERE s.source_key = ${text} AND s.state = 'active')`].join(" OR ")})`].join(" AND ")} LIMIT ${parsed.data.limit})`,
    );
  }
  if (branches.length === 0) throw new QueryRefused(`за ${v.name} няма видимо съдържание за търсене`);
  const sql = `SELECT * FROM (\n${branches.join("\nUNION ALL\n")}\n) u\nLIMIT ${parsed.data.limit}`;
  const t0 = performance.now();
  return withTenant(
    db,
    config.customer.id,
    async (tx) => {
      const r = await tx.query<Row>(sql, c.params);
      return {
        sql,
        params: c.params,
        ms: Math.round((performance.now() - t0) * 10) / 10,
        rows: r.rows.map((x) => ({ pk: x.pk, type: x.type_id, title: titleOf(x.type_id, x.doc), doc: x.doc, citation: citationOf(x) })),
        hidden: [],
        rowRule: c.notes.length === 0 ? null : c.notes.join("; "),
      };
    },
    { readOnly: true, timeoutMs: 5000 },
  );
}

export interface GetResult {
  object: { pk: string; type: string; title: string; doc: { [k: string]: Json }; provenance: { [k: string]: Json }; citation: string; hidden: string[] };
  links: { direction: "out" | "in"; link: string; type: string; items: { pk: string; title: string }[]; total: number }[];
  sources: { mapping: string; source: string; entity: string; sourceKey: string; state: string }[];
}

export async function runGet(db: Db, config: CustomerConfig, v: Viewer, input: unknown): Promise<GetResult> {
  const parsed = GetSchema.safeParse(input);
  if (!parsed.success) throw new QueryRefused("give the pk of an object");
  return withTenant(
    db,
    config.customer.id,
    async (tx) => {
      const head = await tx.query<{ type_id: string }>("SELECT type_id FROM ontology_objects WHERE pk = $1 AND tombstoned_at IS NULL", [parsed.data.pk]);
      const typeName = head.rows[0]?.type_id;
      if (typeName === undefined) throw new QueryRefused("no such object");
      const c = new Compiler(config, v);
      const t = c.type(typeName);
      const hidden = hiddenProperties(t, v);
      const conds = [...c.base(t, "o"), `o.pk = ${c.p(parsed.data.pk)}`];
      const r = await tx.query<Row & { provenance: { [k: string]: Json } }>(`SELECT o.pk, o.type_id, o.doc - ${c.p(hidden)}::text[] AS doc, o.provenance, o.synced_at FROM ontology_objects o WHERE ${conds.join(" AND ")}`, c.params);
      const row = r.rows[0];
      if (row === undefined) throw new QueryRefused(`правило за редове скрива този ${typeName} от ${v.name}`);
      const provenance = Object.fromEntries(Object.entries(row.provenance).filter(([k]) => !hidden.includes(k)));
      const linkRows = await tx.query<{ direction: "out" | "in"; link: string; type: string; pk: string; doc: { [k: string]: Json } }>(
        `SELECT 'out' AS direction, l.link, l.to_type AS type, o.pk, o.doc FROM ontology_links l JOIN ontology_objects o ON o.pk = l.to_pk AND o.customer_id = l.customer_id WHERE l.from_pk = $1 AND o.tombstoned_at IS NULL
         UNION ALL
         SELECT 'in', l.link, l.from_type, o.pk, o.doc FROM ontology_links l JOIN ontology_objects o ON o.pk = l.from_pk AND o.customer_id = l.customer_id WHERE l.to_pk = $1 AND o.tombstoned_at IS NULL`,
        [parsed.data.pk],
      );
      const groups = new Map<string, GetResult["links"][number]>();
      for (const l of linkRows.rows) {
        const lt = config.schema.types.get(l.type);
        if (lt === undefined || !canSeeType(lt, v)) continue;
        const key = `${l.direction}|${l.link}|${l.type}`;
        const g = groups.get(key) ?? { direction: l.direction, link: l.link, type: l.type, items: [], total: 0 };
        g.total++;
        if (g.items.length < 12) g.items.push({ pk: l.pk, title: titleOf(l.type, l.doc) });
        groups.set(key, g);
      }
      const sources = await tx.query<{ mapping_id: string; source: string; entity: string; source_key: string; state: string }>(
        "SELECT mapping_id, source, entity, source_key, state FROM ontology_source_records WHERE pk = $1 ORDER BY mapping_id",
        [parsed.data.pk],
      );
      return {
        object: { pk: row.pk, type: row.type_id, title: titleOf(row.type_id, row.doc), doc: row.doc, provenance, citation: citationOf(row), hidden },
        links: [...groups.values()],
        sources: sources.rows.map((s) => ({ mapping: s.mapping_id, source: s.source, entity: s.entity, sourceKey: s.source_key, state: s.state })),
      };
    },
    { readOnly: true, timeoutMs: 5000 },
  );
}
