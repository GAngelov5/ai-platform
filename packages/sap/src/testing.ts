import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { isJsonObject, type JsonObject, type JsonValue } from "@platform/records";

/**
 * Test helpers (SPEC-03): synthetic SAP seed data and a fake OData v2
 * service serving it. Packs render the same seeds as extract files for
 * their own tests. Synthetic only: no customer data ever goes into fixtures.
 */

const day = (iso: string) => `/Date(${Date.parse(`${iso}T00:00:00Z`)})/`;
const stamp = (iso: string) => `/Date(${Date.parse(iso)}+0000)/`;

export interface SeedCustomer {
  no: string;
  name: string;
  taxId?: string;
  vatId?: string;
  street: string;
  houseNo: string;
  postcode: string;
  city: string;
  deleted?: boolean;
  blocked?: boolean;
  changed: string;
}

export const SEED_CUSTOMERS: SeedCustomer[] = [
  { no: "0000100001", name: "Агро Харманли ЕООД", taxId: "123456789", vatId: "BG123456789", street: "ул. Възраждане", houseNo: "12", postcode: "6450", city: "Харманли", changed: "2026-11-02" },
  { no: "0000100002", name: "Иван Петров Иванов", street: "ул. Първа", houseNo: "3", postcode: "6473", city: "Тополово", changed: "2026-10-20" },
  { no: "0000100003", name: "Тракия Агро АД", taxId: "987654321", vatId: "BG987654321", street: "бул. България", houseNo: "101", postcode: "4000", city: "Пловдив", deleted: true, changed: "2026-09-01" },
  { no: "0000100004", name: "Добруджа Фарм ООД", taxId: "205551234", street: "ул. Дунав", houseNo: "7", postcode: "9300", city: "Добрич", blocked: true, changed: "2026-12-15" },
];

export interface SeedSale {
  doc: string;
  type: string;
  org: string;
  customer: string;
  date: string;
  status: string;
  changed: string;
  items: { item: string; material: string; group: string; serial?: string }[];
}

export const SEED_SALES: SeedSale[] = [
  { doc: "1000", type: "ZMA", org: "1000", customer: "100001", date: "2026-03-10", status: "C", changed: "2026-03-12T08:30:00Z", items: [ { item: "000010", material: "QUADRANT-4200", group: "MACH", serial: "C4200-0001" }, { item: "000020", material: "SP-1234", group: "SPARE" } ] },
  { doc: "1001", type: "ZMA", org: "1000", customer: "100004", date: "2026-12-14", status: "A", changed: "2026-12-15T10:00:00Z", items: [{ item: "000010", material: "ARION-660", group: "MACH" }] },
  { doc: "1002", type: "OR", org: "1000", customer: "100002", date: "2026-06-01", status: "C", changed: "2026-06-02T09:00:00Z", items: [{ item: "000010", material: "SP-9", group: "SPARE" }] },
  { doc: "1003", type: "ZMA", org: "2000", customer: "100002", date: "2026-07-07", status: "C", changed: "2026-07-08T09:00:00Z", items: [{ item: "000010", material: "JAGUAR-940", group: "MACH" }] },
];

export const SEED_MACHINES = [
  { equipment: "10000001", material: "QUADRANT-4200", serial: "C4200-0001", name: "Балопреса QUADRANT 4200", owner: "100001" },
  { equipment: "10000002", material: "ARION-660", serial: "000000000000660123", name: "Трактор ARION 660", owner: "100004" },
];

export const SEED_SERVICE_ORDERS = [
  { order: "4000001", type: "SM01", equipment: "10000001", start: "2026-10-01", end: "2026-10-02", text: "Смяна на възел за връзване" },
  { order: "4000002", type: "SM02", equipment: "10000002", start: "2026-12-10", end: "9999-12-31", text: "Гаранционен преглед" },
];

// ---------------------------------------------------------------- fake OData service

type ODataRow = JsonObject;

/** The synthetic data as S/4HANA's OData v2 APIs return it, by "service/entitySet". */
export function syntheticODataSets(): Map<string, ODataRow[]> {
  const root = "/sap/opu/odata/sap";
  const partners: ODataRow[] = SEED_CUSTOMERS.map((c, i) => ({
    BusinessPartner: String(1_000_000 + i),
    Customer: c.no,
    BusinessPartnerFullName: c.name,
    BusinessPartnerCategory: "2",
    BusinessPartnerIsBlocked: c.blocked === true,
    LastChangeDate: day(c.changed),
    to_Customer: { Customer: c.no, TaxNumber1: c.taxId ?? "", VATRegistration: c.vatId ?? "", DeletionIndicator: c.deleted === true, CreditLimitAmount: "50000.00" },
    to_BusinessPartnerAddress: { results: [{ StreetName: c.street, HouseNumber: c.houseNo, PostalCode: c.postcode, CityName: c.city, Country: "BG", EmailAddress: "x@example.test" }] },
  }));
  // A supplier: no customer role, filtered out by the binding.
  partners.push({ BusinessPartner: "2000001", Customer: "", BusinessPartnerFullName: "Доставчик ООД", BusinessPartnerIsBlocked: false, LastChangeDate: day("2026-12-01"), to_Customer: null, to_BusinessPartnerAddress: { results: [] } });

  const orders: ODataRow[] = SEED_SALES.map((s) => ({
    SalesOrder: s.doc,
    SalesOrderType: s.type,
    SalesOrganization: s.org,
    SoldToParty: s.customer,
    SalesOrderDate: day(s.date),
    OverallSDProcessStatus: s.status,
    LastChangeDateTime: stamp(s.changed),
    TotalNetAmount: "125000.00",
    to_Item: { results: s.items.map((i) => ({ SalesOrder: s.doc, SalesOrderItem: i.item, Material: i.material, MaterialGroup: i.group, NetAmount: "1.00" })) },
  }));

  const equipment: ODataRow[] = SEED_MACHINES.map((m) => ({
    Equipment: m.equipment,
    Material: m.material,
    SerialNumber: m.serial,
    EquipmentName: m.name,
    AcquisitionValue: "99000.00",
    to_Partner: { results: [ { PartnerFunction: "ZO", Partner: m.owner }, { PartnerFunction: "VW", Partner: "EMP001" } ] },
  }));

  const maintenance: ODataRow[] = SEED_SERVICE_ORDERS.map((o) => ({
    MaintenanceOrder: o.order,
    MaintenanceOrderType: o.type,
    Equipment: o.equipment,
    MaintOrdBasicStartDate: day(o.start),
    MaintOrdBasicEndDate: day(o.end),
    MaintenanceOrderDesc: o.text,
    TotalActualCost: "321.00",
  }));

  return new Map([
    [`${root}/API_BUSINESS_PARTNER/A_BusinessPartner`, partners],
    [`${root}/API_SALES_ORDER_SRV/A_SalesOrder`, orders],
    [`${root}/API_EQUIPMENT/Equipment`, equipment],
    [`${root}/API_MAINTENANCEORDER/MaintenanceOrder`, maintenance],
  ]);
}

// A small $filter evaluator: eq, ne, ge, gt, le, lt; and, or; parentheses; '…', datetime'…', datetimeoffset'…'.
type Token = { t: "(" } | { t: ")" } | { t: "word"; v: string } | { t: "lit"; v: string; time: boolean };

function tokenize(s: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i] ?? "";
    if (ch === " ") {
      i++;
    } else if (ch === "(" || ch === ")") {
      out.push({ t: ch });
      i++;
    } else {
      const typed = /^(datetimeoffset|datetime)?'/.exec(s.slice(i));
      if (typed) {
        i += typed[0].length;
        let v = "";
        while (i < s.length) {
          if (s[i] === "'" && s[i + 1] === "'") {
            v += "'";
            i += 2;
          } else if (s[i] === "'") {
            i++;
            break;
          } else {
            v += s[i] ?? "";
            i++;
          }
        }
        out.push({ t: "lit", v, time: typed[1] !== undefined });
      } else {
        const m = /^[A-Za-z0-9_/]+/.exec(s.slice(i));
        if (!m) throw new Error(`Bad $filter at ${s.slice(i)}`);
        out.push({ t: "word", v: m[0] });
        i += m[0].length;
      }
    }
  }
  return out;
}

const odataMs = (v: string) => {
  const m = /^\/Date\((-?\d+)/.exec(v);
  return m?.[1] === undefined ? Number.NaN : Number(m[1]);
};

function compare(op: string, left: unknown, lit: { v: string; time: boolean }): boolean {
  if (lit.time) {
    const l = typeof left === "string" ? odataMs(left) : Number.NaN;
    const r = Date.parse(/Z|[+-]\d{2}:\d{2}$/.test(lit.v) ? lit.v : `${lit.v}Z`);
    if (Number.isNaN(l)) return false;
    return op === "ge" ? l >= r : op === "gt" ? l > r : op === "le" ? l <= r : op === "lt" ? l < r : op === "eq" ? l === r : l !== r;
  }
  const l = typeof left === "string" ? left : typeof left === "number" || typeof left === "boolean" ? String(left) : "";
  return op === "eq" ? l === lit.v : op === "ne" ? l !== lit.v : op === "ge" ? l >= lit.v : op === "gt" ? l > lit.v : op === "le" ? l <= lit.v : l < lit.v;
}

function filterFn(expr: string): (row: ODataRow) => boolean {
  const tokens = tokenize(expr);
  let pos = 0;
  const peekWord = () => {
    const t = tokens[pos];
    return t?.t === "word" ? t.v : undefined;
  };
  const primary = (): ((r: ODataRow) => boolean) => {
    const t = tokens[pos++];
    if (t?.t === "(") {
      const inner = orExpr();
      if (tokens[pos++]?.t !== ")") throw new Error("Unclosed ( in $filter");
      return inner;
    }
    const op = tokens[pos++];
    const lit = tokens[pos++];
    if (t?.t !== "word" || op?.t !== "word" || lit?.t !== "lit") throw new Error(`Unsupported $filter ${expr}`);
    return (r) => compare(op.v, r[t.v], lit);
  };
  const andExpr = () => {
    let left = primary();
    while (peekWord() === "and") {
      pos++;
      const l = left;
      const right = primary();
      left = (r) => l(r) && right(r);
    }
    return left;
  };
  const orExpr = () => {
    let left = andExpr();
    while (peekWord() === "or") {
      pos++;
      const l = left;
      const right = andExpr();
      left = (r) => l(r) || right(r);
    }
    return left;
  };
  return orExpr();
}

const isRow = isJsonObject;

function project(row: ODataRow, select: string[] | null, expand: ReadonlySet<string>): ODataRow {
  const out: { [k: string]: JsonValue } = {};
  const top = new Set<string>();
  const nested = new Map<string, string[]>();
  for (const s of select ?? []) {
    const [head = "", ...rest] = s.split("/");
    if (rest.length === 0) top.add(head);
    else nested.set(head, [...(nested.get(head) ?? []), rest.join("/")]);
  }
  for (const [k, v] of Object.entries(row)) {
    if (expand.has(k)) continue;
    if (v !== undefined && (select === null ? !isRow(v) : top.has(k))) out[k] = v;
  }
  for (const nav of expand) {
    const sub = select === null ? null : (nested.get(nav) ?? null);
    const v = row[nav];
    if (v === null || v === undefined) out[nav] = null;
    else if (isRow(v) && Array.isArray(v.results)) out[nav] = { results: v.results.filter(isRow).map((i) => project(i, sub, new Set())) };
    else if (isRow(v)) out[nav] = project(v, sub, new Set());
  }
  return out;
}

interface ODataPage {
  results: ODataRow[];
  __next?: string;
}

/**
 * A local fake of SAP Gateway's OData v2 for the four default bindings
 * (SPEC-03). It enforces $select (properties not selected are not returned),
 * records every request, and fails on purpose when told to.
 */
export class FakeSapOData {
  server!: Server;
  baseUrl!: string;
  readonly sets = syntheticODataSets();
  readonly requests: { entitySet: string; params: URLSearchParams }[] = [];
  /** Return `__next` links (server-driven paging) instead of relying on $skip. */
  serverPaging = false;
  /** Required basic credentials; undefined accepts any request. */
  auth: { username: string; password: string } | undefined;
  private readonly failures = new Map<string, number[]>();
  private readonly delays = new Map<string, number>();

  async start(): Promise<this> {
    this.server = createServer((req, res) => {
      this.handle(req, res);
    });
    await new Promise<void>((resolve) => {
      this.server.listen(0, "127.0.0.1", resolve);
    });
    const address = this.server.address();
    if (address === null || typeof address === "string") throw new Error("Fake SAP did not bind a port");
    const port = (address satisfies AddressInfo).port;
    this.baseUrl = `http://127.0.0.1:${port}`;
    return this;
  }

  async close(): Promise<void> {
    await new Promise<void>((resolve) => {
      this.server.close(() => {
        resolve();
      });
      this.server.closeAllConnections();
    });
  }

  /** The next requests to an entity set answer with these statuses, in order. */
  failNext(entitySet: string, ...statuses: number[]): void {
    this.failures.set(entitySet, [...(this.failures.get(entitySet) ?? []), ...statuses]);
  }

  /** Delay every answer for an entity set (to provoke client timeouts). */
  delay(entitySet: string, ms: number): void {
    this.delays.set(entitySet, ms);
  }

  private handle(req: IncomingMessage, res: ServerResponse): void {
    const url = new URL(req.url ?? "/", this.baseUrl);
    const entitySet = url.pathname.split("/").at(-1) ?? "";
    this.requests.push({ entitySet, params: url.searchParams });
    const json = (status: number, body: unknown) => {
      const send = () => {
        if (!res.destroyed) res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
      };
      const wait = this.delays.get(entitySet) ?? 0;
      if (wait > 0) setTimeout(send, wait);
      else send();
    };
    const sapError = (status: number, code: string, message: string) => json(status, { error: { code, message: { lang: "en", value: message } } });

    if (this.auth !== undefined) {
      const expected = `Basic ${Buffer.from(`${this.auth.username}:${this.auth.password}`).toString("base64")}`;
      if (req.headers.authorization !== expected) {
        sapError(401, "/IWFND/CM_CONSUMER/401", "Logon failed");
        return;
      }
    }
    const queued = this.failures.get(entitySet);
    const failure = queued?.shift();
    if (failure !== undefined) {
      if (failure === 503) res.setHeader("retry-after", "0");
      sapError(failure, `FAKE/${failure}`, `Injected ${failure}`);
      return;
    }
    const rows = this.sets.get(url.pathname);
    if (rows === undefined) {
      sapError(404, "/IWFND/MED/170", `No service found for namespace, name ${url.pathname}`);
      return;
    }
    const p = url.searchParams;
    let filtered = rows;
    try {
      const filter = p.get("$filter");
      if (filter !== null) filtered = rows.filter(filterFn(filter));
    } catch (error) {
      sapError(400, "/IWBEP/CM_MGW_RT/022", error instanceof Error ? error.message : "Invalid $filter");
      return;
    }
    const select = p.get("$select")?.split(",").filter((s) => s !== "") ?? null;
    const expand = new Set(p.get("$expand")?.split(",").filter((s) => s !== "") ?? []);
    const skip = Number(p.get("$skiptoken") ?? p.get("$skip") ?? 0);
    const top = Number(p.get("$top") ?? filtered.length);
    const results = filtered.slice(skip, skip + top).map((r) => project(r, select, expand));
    const d: ODataPage = { results };
    if (this.serverPaging && skip + top < filtered.length) {
      const nextParams = new URLSearchParams(p);
      nextParams.delete("$skip");
      nextParams.set("$skiptoken", String(skip + top));
      d.__next = `${this.baseUrl}${url.pathname}?${nextParams.toString()}`;
    }
    json(200, { d });
  }
}
