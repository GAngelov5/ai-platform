import { ConnectorError } from "@platform/connectors";
import {
  buildRecord,
  checkEntities,
  DEFAULT_FORBIDDEN_FIELDS,
  isJsonObject,
  retryAfterMs,
  sleep,
  Slots,
  withCause,
  type AdapterSpec,
  type CheckReport,
  type CompiledCatalog,
  type CompiledEntity,
  type ListOptions,
  type RawValue,
  type RecordReader,
  type RejectedRecord,
  type SourcePage,
  type SourceRecord,
  type SourceSchema,
} from "@platform/records";
import { z } from "zod";
import { applyOverride, ODataBindingOverrideSchema, parseODataBindings, type ODataBinding } from "./bindings.js";
import { SAP_NORMALIZERS } from "./normalize.js";

/**
 * The `sap-odata` adapter (SPEC-03): S/4HANA's released OData v2 APIs
 * through SAP Gateway. Reads only. Which entities exist comes from the
 * pack's catalog, how each is read from the pack's bindings plus the
 * connection's overrides; every request selects exactly the mapped
 * properties, nothing else.
 */

const CONNECTOR_ID = "sap";
/** A delta re-reads this much before the last run, for clock skew between SAP and the platform. */
export const DELTA_OVERLAP_MS = 10 * 60_000;

/** The connection's settings (SPEC-05). Credentials are not here: they are sealed and passed in. */
export const SapODataConfigSchema = z.strictObject({
  /** The Gateway, BTP app or public-cloud API host, with an optional path prefix. */
  baseUrl: z.url({ protocol: /^https?$/ }),
  /** SAP client (`sap-client`), for on-premise and private cloud. */
  client: z
    .string()
    .regex(/^\d{3}$/)
    .optional(),
  /** Sales organization: filters bindings that declare a scope. */
  salesOrg: z.string().min(1).max(4).optional(),
  /** Per entity: changes to the pack's bindings (customizing). */
  overrides: z.record(z.string(), ODataBindingOverrideSchema).default({}),
});
export type SapODataConfig = z.input<typeof SapODataConfigSchema>;

// ---------------------------------------------------------------- paths

type Step = { kind: "prop"; name: string } | { kind: "pick"; prop: string; value: string };

interface CompiledPath {
  /** Evaluated on the exploded item instead of the row. */
  onItem: boolean;
  steps: Step[];
}

interface ParsedPath {
  compiled: CompiledPath;
  select: string[];
  expand: string | null;
}

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const PICK = /^\[([A-Za-z_][A-Za-z0-9_]*)=([^\]]*)\]$/;

function parsePath(path: string, explode: string | undefined): ParsedPath {
  const segments = path.split("/");
  const onItem = explode !== undefined && segments[0] === explode && segments.length > 1;
  const navs: string[] = onItem && explode !== undefined ? [explode] : [];
  const steps: Step[] = [];
  const select: string[] = [];
  const rest = onItem ? segments.slice(1) : segments;
  rest.forEach((seg, i) => {
    const pick = PICK.exec(seg);
    if (pick?.[1] !== undefined && pick[2] !== undefined) {
      if (i === rest.length - 1) throw new Error(`OData path ${path} cannot end with a filter`);
      steps.push({ kind: "pick", prop: pick[1], value: pick[2] });
      select.push([...navs, pick[1]].join("/"));
      return;
    }
    if (!NAME.test(seg)) throw new Error(`Invalid OData path ${path}`);
    steps.push({ kind: "prop", name: seg });
    if (i === rest.length - 1) select.push([...navs, seg].join("/"));
    else navs.push(seg);
  });
  return { compiled: { onItem, steps }, select, expand: navs.length > 0 ? navs.join("/") : null };
}

/** OData v2 collections are `{ results: [...] }`; a to-one navigation is a plain object. */
function asCollection(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  if (isJsonObject(v)) {
    const results = v.results;
    return Array.isArray(results) ? results : [v];
  }
  return [];
}

function scalarText(v: unknown): string | null {
  return typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? String(v) : null;
}

function evaluate(value: unknown, steps: readonly Step[]): RawValue {
  let cur: unknown = value;
  for (const step of steps) {
    if (step.kind === "pick") {
      cur = asCollection(cur).find((item) => isJsonObject(item) && scalarText(item[step.prop]) === step.value);
      continue;
    }
    const first = asCollection(cur)[0];
    if (!isJsonObject(first)) return null;
    cur = first[step.name];
  }
  return typeof cur === "string" || typeof cur === "number" || typeof cur === "boolean" ? cur : null;
}

// ---------------------------------------------------------------- compiled bindings

interface CompiledBinding {
  entity: CompiledEntity;
  binding: ODataBinding;
  paths: { field: string; path: CompiledPath }[];
  itemWhere?: { path: CompiledPath; in: ReadonlySet<string> };
  select: string[];
  expand: string[];
  orderby: string[];
}

function compile(entity: CompiledEntity, binding: ODataBinding, forbidden: RegExp): CompiledBinding {
  const where = `SAP ${entity.name} binding`;
  for (const f of entity.fields) {
    if (f.required && binding.fields[f.name] === undefined) throw new Error(`${where}: required field ${f.name} is not mapped`);
  }
  if (binding.requireSelection !== undefined && binding.filter === undefined && binding.itemWhere === undefined) {
    throw new Error(`${where}: ${binding.requireSelection}`);
  }

  const select = new Set<string>();
  const expand = new Set<string>();
  const add = (p: string) => {
    if (forbidden.test(p)) throw new Error(`${where}: ${p} looks like a field the connector must not read`);
    const parsed = parsePath(p, binding.explode);
    for (const s of parsed.select) select.add(s);
    if (parsed.expand !== null) expand.add(parsed.expand);
    return parsed.compiled;
  };
  const paths: CompiledBinding["paths"] = [];
  for (const [field, p] of Object.entries(binding.fields)) {
    if (!entity.hasField(field)) throw new Error(`${where}: ${field} is not a field of ${entity.name}`);
    paths.push({ field, path: add(p) });
  }
  const out: CompiledBinding = { entity, binding, paths, select: [], expand: [], orderby: [] };
  if (binding.itemWhere !== undefined) out.itemWhere = { path: add(binding.itemWhere.path), in: new Set(binding.itemWhere.in) };
  if (binding.explode !== undefined) expand.add(binding.explode);
  // Ordered by the key's top-level properties, so that $skip paging is stable.
  out.orderby = entity.key.flatMap((k) => {
    const p = binding.fields[k];
    return p !== undefined && NAME.test(p) ? [p] : [];
  });
  out.select = [...select];
  out.expand = [...expand].filter((e) => ![...expand].some((other) => other !== e && other.startsWith(`${e}/`)));
  return out;
}

// ---------------------------------------------------------------- requests

const PageBodySchema = z.object({
  d: z.object({
    results: z.array(z.unknown()),
    __next: z.string().optional(),
  }),
});

const SapErrorSchema = z.object({
  error: z.object({
    code: z.string().optional(),
    message: z.union([z.string(), z.object({ value: z.string() })]).optional(),
  }),
});

const PageTokenSchema = z.strictObject({
  entity: z.string(),
  cursor: z.string(),
  seen: z.number().int().min(0),
  skip: z.number().int().min(0).optional(),
  next: z.string().optional(),
});
type PageToken = z.infer<typeof PageTokenSchema>;

const SinceSchema = z.union([z.iso.datetime({ offset: true }), z.iso.date()]);

interface RecordBatch {
  records: SourceRecord[];
  rejected: RejectedRecord[];
}

interface FetchedPage {
  rows: unknown[];
  next?: string;
}

type Attempt = ({ ok: true } & FetchedPage) | { ok: false; error: ConnectorError; retry: boolean; waitMs?: number };

async function sapErrorDetail(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return "";
  }
  const parsed = SapErrorSchema.safeParse(json);
  if (!parsed.success) return "";
  const { code, message } = parsed.data.error;
  const msg = typeof message === "string" ? message : message?.value;
  return [code, msg].filter((x): x is string => x !== undefined && x !== "").join(": ").slice(0, 200);
}

/** OData query values, percent-encoded (spaces as %20, which Gateway reads correctly). */
function query(params: [string, string][]): string {
  return params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
}

const quote = (v: string) => `'${v.replaceAll("'", "''")}'`;

function deltaLiteral(type: "datetime" | "datetimeoffset", since: string): string {
  if (type === "datetime") return `datetime'${since.slice(0, 10)}T00:00:00'`;
  return `datetimeoffset'${new Date(since).toISOString().replace(/\.\d{3}Z$/, "Z")}'`;
}

export interface SapODataReaderOptions {
  config: SapODataConfig;
  /** The pack's compiled catalog. */
  catalog: CompiledCatalog;
  /** The pack's bindings file (validated here). */
  bindings: unknown;
  /** Basic auth of the technical user. mTLS and BTP tokens come with SPEC-04. */
  auth?: { username: string; password: string };
  /** Field names the connector must never read; defaults to the platform list. */
  forbidden?: RegExp;
  fetchImpl?: typeof fetch;
  pageSize?: number;
  /** At most this many requests in flight (M15: two, agreed with the hosting partner). */
  maxInFlight?: number;
  timeoutMs?: number;
  /** Waits before retry 1, 2, 3 (default 1 s, 4 s, 16 s); Retry-After wins when SAP sends one. */
  retryDelaysMs?: number[];
  now?: () => Date;
}

export class SapODataReader implements RecordReader {
  readonly adapter = "sap-odata";
  private readonly base: URL;
  private readonly config: z.infer<typeof SapODataConfigSchema>;
  private readonly bound = new Map<string, CompiledBinding>();
  private readonly slots: Slots;

  constructor(private readonly opts: SapODataReaderOptions) {
    this.config = SapODataConfigSchema.parse(opts.config);
    this.base = new URL(this.config.baseUrl);
    const file = parseODataBindings(opts.bindings);
    if (file.catalog !== opts.catalog.name) throw new Error(`The OData bindings are for ${file.catalog}, the catalog is ${opts.catalog.name}`);
    for (const entity of Object.keys(this.config.overrides)) {
      if (file.bindings[entity] === undefined) throw new Error(`Override for ${entity}, which has no binding`);
    }
    for (const [entity, binding] of Object.entries(file.bindings)) {
      const compiled = compile(opts.catalog.entity(entity), applyOverride(binding, this.config.overrides[entity]), opts.forbidden ?? DEFAULT_FORBIDDEN_FIELDS);
      this.bound.set(entity, compiled);
    }
    this.slots = new Slots(opts.maxInFlight ?? 2);
  }

  spec(): AdapterSpec {
    return { adapter: this.adapter, title: "SAP S/4HANA (OData v2)", config: z.toJSONSchema(SapODataConfigSchema, { io: "input" }) };
  }

  /** The effective binding of an entity, after the connection's overrides. */
  binding(entity: string): ODataBinding {
    return this.compiled(entity).binding;
  }

  private compiled(entity: string): CompiledBinding {
    const b = this.bound.get(entity);
    if (b === undefined) throw new ConnectorError("invalid_input", `No SAP binding for ${entity}`, CONNECTOR_ID);
    return b;
  }

  private get pageSize(): number {
    return this.opts.pageSize ?? 500;
  }

  describe(): Promise<SourceSchema> {
    return Promise.resolve({
      adapter: this.adapter,
      catalog: this.opts.catalog.name,
      entities: [...this.bound.values()].map((b) => ({ entity: b.entity.name, fields: b.paths.map((p) => p.field) })),
    });
  }

  /** One small read per bound entity: names a missing service, authorization or property before a sync does. */
  check(opts: { signal?: AbortSignal } = {}): Promise<CheckReport> {
    return checkEntities([...this.bound.keys()], async (entity) => {
      const b = this.compiled(entity);
      await this.fetchPage(b, this.firstUrl(b, 0, undefined, 1), opts.signal);
    });
  }

  private entityUrl(b: CompiledBinding): string {
    const prefix = this.base.pathname.replace(/\/$/, "");
    return `${this.base.origin}${prefix}${b.binding.service}/${b.binding.entitySet}`;
  }

  private firstUrl(b: CompiledBinding, skip: number, since: string | undefined, top = this.pageSize): string {
    const filters: string[] = [];
    if (b.binding.filter !== undefined) filters.push(b.binding.filter);
    if (b.binding.scope !== undefined && this.config.salesOrg !== undefined) filters.push(`${b.binding.scope} eq ${quote(this.config.salesOrg)}`);
    if (since !== undefined && b.binding.delta !== undefined) filters.push(`${b.binding.delta.property} ge ${deltaLiteral(b.binding.delta.type, since)}`);
    const params: [string, string][] = [
      ["$format", "json"],
      ["$select", b.select.join(",")],
    ];
    if (b.expand.length > 0) params.push(["$expand", b.expand.join(",")]);
    if (filters.length > 0) params.push(["$filter", filters.length === 1 ? (filters[0] ?? "") : filters.map((f) => `(${f})`).join(" and ")]);
    if (b.orderby.length > 0) params.push(["$orderby", b.orderby.join(",")]);
    params.push(["$top", String(top)], ["$skip", String(skip)]);
    if (this.config.client !== undefined) params.push(["sap-client", this.config.client]);
    return `${this.entityUrl(b)}?${query(params)}`;
  }

  /** A server-driven next link, accepted only on the same host and entity set (no SSRF through `__next`). */
  private nextUrl(b: CompiledBinding, next: string): string {
    const u = new URL(next, this.entityUrl(b));
    const expected = new URL(this.entityUrl(b));
    if (u.origin !== expected.origin || u.pathname !== expected.pathname) {
      throw new ConnectorError("unavailable", `SAP returned a next link outside ${b.binding.entitySet}`, CONNECTOR_ID);
    }
    return u.toString();
  }

  private headers(): Headers {
    const h = new Headers({ accept: "application/json" });
    if (this.opts.auth !== undefined) {
      h.set("authorization", `Basic ${Buffer.from(`${this.opts.auth.username}:${this.opts.auth.password}`).toString("base64")}`);
    }
    return h;
  }

  private async attempt(b: CompiledBinding, url: string, signal: AbortSignal | undefined): Promise<Attempt> {
    const svc = b.binding.service.split("/").at(-1) ?? b.binding.service;
    await this.slots.acquire();
    try {
      const timeout = AbortSignal.timeout(this.opts.timeoutMs ?? 30_000);
      let res: Response;
      try {
        res = await (this.opts.fetchImpl ?? fetch)(url, { headers: this.headers(), signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      } catch (error) {
        if (signal?.aborted === true) throw error;
        const why = timeout.aborted ? "timed out" : "could not be reached";
        return { ok: false, retry: true, error: withCause(new ConnectorError("unavailable", `SAP ${svc} ${why}`, CONNECTOR_ID), error) };
      }
      if (res.ok) {
        let json: unknown;
        try {
          json = await res.json();
        } catch (error) {
          return { ok: false, retry: false, error: withCause(new ConnectorError("unavailable", `SAP ${svc} answered with invalid JSON`, CONNECTOR_ID), error) };
        }
        const page = PageBodySchema.safeParse(json);
        if (!page.success) return { ok: false, retry: false, error: new ConnectorError("unavailable", `SAP ${svc} answered with an unexpected OData shape`, CONNECTOR_ID) };
        const out: Attempt = { ok: true, rows: page.data.d.results };
        if (page.data.d.__next !== undefined) out.next = page.data.d.__next;
        return out;
      }
      const detail = await sapErrorDetail(res);
      const suffix = detail === "" ? "" : ` (${detail})`;
      const wait = retryAfterMs(res);
      const failed = (kind: ConnectorError["kind"], message: string, retry: boolean): Attempt => {
        const a: Attempt = { ok: false, retry, error: new ConnectorError(kind, `${message}${suffix}`, CONNECTOR_ID) };
        if (wait !== undefined) a.waitMs = wait;
        return a;
      };
      if (res.status === 401) return failed("denied", "SAP did not accept the credentials (certificate expired or user locked)", false);
      if (res.status === 403) return failed("denied", `The SAP technical user lacks authorization for ${svc}`, false);
      if (res.status === 404) return failed("invalid_input", `SAP service ${svc} or entity set ${b.binding.entitySet} is not active`, false);
      if (res.status === 429) return failed("throttled", `SAP ${svc} is throttling requests`, true);
      if (res.status === 503) return failed("unavailable", `SAP ${svc} is unavailable (503)`, true);
      if (res.status >= 500) return failed("unavailable", `SAP ${svc} failed (${res.status})`, true);
      return failed("invalid_input", `SAP ${svc} rejected the request (${res.status}); run the connection check`, false);
    } finally {
      this.slots.release();
    }
  }

  private async fetchPage(b: CompiledBinding, url: string, signal: AbortSignal | undefined): Promise<FetchedPage> {
    const delays = this.opts.retryDelaysMs ?? [1000, 4000, 16_000];
    for (let i = 0; ; i++) {
      const a = await this.attempt(b, url, signal);
      if (a.ok) return a.next === undefined ? { rows: a.rows } : { rows: a.rows, next: a.next };
      const delay = delays[i];
      if (!a.retry || delay === undefined) throw a.error;
      await sleep(a.waitMs ?? delay, signal);
    }
  }

  private decodeToken(entity: string, token: string): PageToken {
    let parsed: PageToken;
    try {
      parsed = PageTokenSchema.parse(JSON.parse(Buffer.from(token, "base64url").toString("utf8")));
    } catch (error) {
      throw withCause(new ConnectorError("invalid_input", "Invalid page token for SAP OData", CONNECTOR_ID), error);
    }
    if (parsed.entity !== entity) throw new ConnectorError("invalid_input", `The page token is for ${parsed.entity}, not ${entity}`, CONNECTOR_ID);
    return parsed;
  }

  private toRecords(b: CompiledBinding, rows: unknown[], seen: number): RecordBatch {
    const records: SourceRecord[] = [];
    const rejected: RejectedRecord[] = [];
    rows.forEach((row, i) => {
      let items: unknown[] = [undefined];
      if (b.binding.explode !== undefined) {
        items = asCollection(isJsonObject(row) ? row[b.binding.explode] : undefined);
        const where = b.itemWhere;
        if (where !== undefined) {
          items = items.filter((item) => {
            const v = evaluate(item, where.path.steps);
            return v !== null && where.in.has(String(v));
          });
        }
      }
      for (const item of items) {
        const raw: { [field: string]: RawValue } = {};
        for (const { field, path } of b.paths) raw[field] = evaluate(path.onItem ? item : row, path.steps);
        const built = buildRecord(b.entity, raw, SAP_NORMALIZERS);
        if (built.ok) records.push(built.record);
        else rejected.push({ entity: b.entity.name, key: built.key, at: `row ${seen + i + 1}`, reason: built.reason });
      }
    });
    return { records, rejected };
  }

  async list(entity: string, opts: ListOptions = {}): Promise<SourcePage> {
    const b = this.compiled(entity);
    const token = opts.page === undefined ? undefined : this.decodeToken(entity, opts.page);
    if (opts.since !== undefined && !SinceSchema.safeParse(opts.since).success) {
      throw new ConnectorError("invalid_input", "`since` must be an ISO date or date-time", CONNECTOR_ID);
    }
    // Without a delta property every listing is full, and may tombstone.
    const since = b.binding.delta === undefined ? undefined : opts.since;
    const now = (this.opts.now ?? (() => new Date()))();
    const cursor = token?.cursor ?? new Date(now.getTime() - DELTA_OVERLAP_MS).toISOString();
    const seen = token?.seen ?? 0;
    const skip = token?.skip ?? 0;
    const url = token?.next === undefined ? this.firstUrl(b, skip, since) : this.nextUrl(b, token.next);

    const { rows, next } = await this.fetchPage(b, url, opts.signal);
    const { records, rejected } = this.toRecords(b, rows, seen);

    let nextToken: PageToken | undefined;
    if (next !== undefined) nextToken = { entity, cursor, seen: seen + rows.length, next: this.nextUrl(b, next) };
    else if (token?.next === undefined && rows.length >= this.pageSize) nextToken = { entity, cursor, seen: seen + rows.length, skip: skip + rows.length };

    const page: SourcePage = { records, rejected, complete: since === undefined && nextToken === undefined, cursor, asOf: now.toISOString() };
    if (nextToken !== undefined) page.next = Buffer.from(JSON.stringify(nextToken)).toString("base64url");
    return page;
  }

  /**
   * Reads by listing. SAP keeps numeric keys with leading zeros internally,
   * so a key filter on the ALPHA-out form is not reliable; volumes are small.
   */
  async get(entity: string, keys: string[], opts: { signal?: AbortSignal } = {}): Promise<SourceRecord[]> {
    const wanted = new Set(keys);
    const out: SourceRecord[] = [];
    let page: string | undefined;
    do {
      const listOpts: ListOptions = {};
      if (page !== undefined) listOpts.page = page;
      if (opts.signal !== undefined) listOpts.signal = opts.signal;
      const p = await this.list(entity, listOpts);
      for (const r of p.records) if (wanted.has(r.key)) out.push(r);
      page = p.next;
    } while (page !== undefined && out.length < wanted.size);
    return out;
  }
}
