import { addDays } from "./expr.js";
import type { Json } from "./expr.js";
import type { Dataset, Truth } from "./generator.js";
import type { CustomerConfig } from "./loader.js";
import type { Label } from "./metamodel.js";
import { isQueryRefused, runObjectSet, viewerOf } from "./query.js";
import { withTenant } from "./store.js";
import type { Db } from "./store.js";
import { pkOf } from "./sync.js";

/**
 * Competency questions (M6): the questions the customer said the ontology
 * must answer, each with a query and an expected answer. The expected answer
 * comes from the generator's ground truth, not from the ontology, so a
 * mapping mistake, an identity merge or a weak extractor shows up as lost
 * precision or recall. Safety questions expect a refusal or nothing.
 */

type Expect = { kind: "set"; key: string; values: (t: Truth) => string[] } | { kind: "refused" } | { kind: "empty" } | { kind: "sql"; sql: string; rows: number };

export interface Question {
  id: string;
  pack: "field-sales" | "products" | "procurement" | "finance" | "safety" | "customer";
  customer: string;
  persona: string;
  question: Label;
  query: object;
  expect: Expect;
}

const uniq = (xs: string[]) => [...new Set(xs)];
const orgRegion = (t: Truth) => new Map(t.orgs.map((o) => [o.name, o.region]));
const machinePk = (serial: string, sku: string) => pkOf("Machine", `sap-machines|${sku}/${serial}`);

export const QUESTIONS: Question[] = [
  {
    id: "S1",
    pack: "field-sales",
    customer: "cust_agro",
    persona: "ivan",
    question: { en: "Which customers in my region have I not visited for over 60 days and are not excluded from the route?", bg: "Кои клиенти в моята област не са посещавани над 60 дни и не са изключени от маршрута?" },
    query: { start: { type: "Organization", where: { lastVisitDate: { lt: "$today-60d" }, excludedFromRoute: false }, has: [{ link: "in", where: { region: { in: "$user.regions" } } }] }, select: ["legalName", "lastVisitDate"], orderBy: { property: "lastVisitDate", dir: "asc" }, limit: 200 },
    expect: { kind: "set", key: "legalName", values: (t) => t.orgs.filter((o) => o.region === "Пловдив" && o.lastVisit !== null && o.lastVisit < addDays(t.today, -60) && !o.excluded).map((o) => o.name) },
  },
  {
    id: "S2",
    pack: "field-sales",
    customer: "cust_agro",
    persona: "ivan",
    question: { en: "Who showed high interest in balers in the last 90 days?", bg: "Кои организации са проявили висок интерес към балировачи през последните 90 дни?" },
    query: { start: { type: "Organization", has: [{ from: "Interest", link: "expressedBy", where: { level: "high", recordedOn: { gte: "$today-90d" } }, has: [{ link: "forProduct", where: { category: "baler" } }] }] }, select: ["legalName", "lastVisitDate"], limit: 200 },
    expect: { kind: "set", key: "legalName", values: (t) => t.visits.filter((v) => v.date >= addDays(t.today, -90) && v.interests.some((i) => i.level === "high" && i.category === "baler")).map((v) => v.orgName) },
  },
  {
    id: "S3",
    pack: "field-sales",
    customer: "cust_agro",
    persona: "ivan",
    question: { en: "Which next steps from my branch fell due in the last 30 days?", bg: "Кои следващи стъпки от моя клон са с изтекъл срок през последните 30 дни?" },
    query: { start: { type: "Visit", where: { nextStepDue: { gte: "$today-30d", lt: "$today" } } }, select: ["visitedOn", "nextStep", "nextStepDue", "branch"], orderBy: { property: "nextStepDue", dir: "asc" }, limit: 200 },
    expect: { kind: "set", key: "$pk", values: (t) => t.visits.filter((v) => v.branch === "Пловдив" && v.nextStepDue !== null && v.nextStepDue >= addDays(t.today, -30) && v.nextStepDue < t.today).map((v) => pkOf("Visit", `airtable-visits|${v.id}`)) },
  },
  {
    id: "S4",
    pack: "field-sales",
    customer: "cust_agro",
    persona: "maria",
    question: { en: "Which customers does the CRM call “new” although they bought a machine in the last 3 years?", bg: "Кои клиенти са „нови“ в CRM, а са купили машина през последните 3 години?" },
    query: { start: { type: "Organization", where: { declaredStatus: "нов", isExistingCustomer: true } }, select: ["legalName", "eik", "declaredStatus"], limit: 200 },
    expect: { kind: "set", key: "legalName", values: (t) => t.orgs.filter((o) => o.inAirtable && o.declaredStatus === "нов" && t.sales.some((s) => s.ownerName === o.name && s.soldOn >= addDays(t.today, -1095))).map((o) => o.name) },
  },
  {
    id: "S5",
    pack: "procurement",
    customer: "cust_agro",
    persona: "maria",
    question: { en: "Which deals in negotiation wait for a machine that has not arrived?", bg: "Кои сделки в преговори чакат машина, която още не е пристигнала?" },
    query: { start: { type: "Deal", where: { stage: "negotiation" }, has: [{ from: "PurchaseOrder", link: "forDeal", where: { received: false } }] }, select: ["dealNo", "stage", "expectedValueEur"], limit: 200 },
    expect: { kind: "set", key: "dealNo", values: (t) => t.deals.filter((d) => d.stage === "Преговори" && t.pos.some((p) => p.dealNo === d.dealNo && !p.received)).map((d) => d.dealNo) },
  },
  {
    id: "P1",
    pack: "products",
    customer: "cust_agro",
    persona: "nikolay",
    question: { en: "Which combines are out of warranty and had no service in the last year?", bg: "Кои комбайни са извън гаранция и без сервиз през последната година?" },
    query: { start: { type: "Machine", where: { warrantyUntil: { lt: "$today" }, lastServiceOn: { lt: "$today-365d", orMissing: true } }, has: [{ link: "ofProduct", where: { category: "combine" } }] }, select: ["serialNo", "deliveredOn", "warrantyUntil", "lastServiceOn"], limit: 200 },
    expect: {
      kind: "set",
      key: "$pk",
      values: (t) =>
        t.machines
          .filter((m) => m.category === "combine" && m.warrantyUntil < t.today && !t.service.some((s) => s.serial === m.serial && s.openedOn >= addDays(t.today, -365)))
          .map((m) => machinePk(m.serial, m.sku)),
    },
  },
  {
    id: "P2",
    pack: "products",
    customer: "cust_agro",
    persona: "nikolay",
    question: { en: "What is our installed base of balers, by model?", bg: "Каква е инсталираната база балировачи по модел?" },
    query: { start: { type: "Product", where: { category: "baler" } }, select: ["sku", "name", "installedBase"], orderBy: { property: "installedBase", dir: "desc" } },
    expect: { kind: "set", key: "sku", values: (t) => t.products.filter((p) => p.category === "baler").map((p) => p.sku) },
  },
  {
    id: "P3",
    pack: "products",
    customer: "cust_agro",
    persona: "ivan",
    question: { en: "Who in my region owns a combine older than 8 years? (replacement leads)", bg: "Кой в моята област има комбайн на повече от 8 години? (кандидати за подмяна)" },
    query: {
      start: {
        type: "Organization",
        has: [
          { from: "Machine", link: "ownedBy", where: { deliveredOn: { lt: "$today-2920d" } }, has: [{ link: "ofProduct", where: { category: "combine" } }] },
          { link: "in", where: { region: { in: "$user.regions" } } },
        ],
      },
      select: ["legalName", "lastVisitDate"],
      limit: 200,
    },
    expect: {
      kind: "set",
      key: "legalName",
      values: (t) => {
        const region = orgRegion(t);
        return t.machines.filter((m) => m.category === "combine" && m.deliveredOn < addDays(t.today, -2920) && region.get(m.ownerName) === "Пловдив").map((m) => m.ownerName);
      },
    },
  },
  {
    id: "R1",
    pack: "procurement",
    customer: "cust_agro",
    persona: "stefan",
    question: { en: "Which purchase orders are late?", bg: "Кои поръчки към доставчици закъсняват?" },
    query: { start: { type: "PurchaseOrder", where: { expectedOn: { lt: "$today" }, received: false, status: { ne: "cancelled" } } }, select: ["poNumber", "expectedOn", "status", "totalEur"], orderBy: { property: "expectedOn", dir: "asc" }, limit: 200 },
    expect: { kind: "set", key: "poNumber", values: (t) => t.pos.filter((p) => !p.received && p.status !== "cancelled" && p.expectedOn < t.today).map((p) => p.poNumber) },
  },
  {
    id: "R2",
    pack: "procurement",
    customer: "cust_agro",
    persona: "stefan",
    question: { en: "Which supplier rebates must be claimed in the next 30 days?", bg: "Кои отстъпки от доставчици трябва да се потърсят до 30 дни?" },
    query: { start: { type: "SupplierRebate", where: { status: "open", claimDeadline: { gte: "$today", lte: "$today+30d" } } }, select: ["rebateNo", "programme", "amountEur", "claimDeadline"], orderBy: { property: "claimDeadline", dir: "asc" } },
    expect: { kind: "set", key: "rebateNo", values: (t) => t.rebates.filter((r) => r.status === "open" && r.deadline >= t.today && r.deadline <= addDays(t.today, 30)).map((r) => r.rebateNo) },
  },
  {
    id: "R3",
    pack: "procurement",
    customer: "cust_agro",
    persona: "stefan",
    question: { en: "Which purchase orders are for a customer deal?", bg: "Кои поръчки към доставчици са за конкретна сделка?" },
    query: { start: { type: "PurchaseOrder", has: [{ link: "forDeal" }] }, select: ["poNumber", "status", "expectedOn"], limit: 200 },
    expect: { kind: "set", key: "poNumber", values: (t) => t.pos.filter((p) => p.dealNo !== null).map((p) => p.poNumber) },
  },
  {
    id: "F1",
    pack: "finance",
    customer: "cust_agro",
    persona: "petar",
    question: { en: "Which customers have invoices more than 30 days overdue?", bg: "Кои клиенти имат фактури, просрочени с повече от 30 дни?" },
    query: { start: { type: "Organization", where: { overdueInvoices: { gt: 0 } } }, select: ["legalName", "eik", "overdueInvoices"], orderBy: { property: "overdueInvoices", dir: "desc" }, limit: 200 },
    expect: { kind: "set", key: "legalName", values: (t) => t.invoices.filter((i) => i.status === "open" && i.dueOn < addDays(t.today, -30)).map((i) => i.orgName) },
  },
  {
    id: "F2",
    pack: "finance",
    customer: "cust_agro",
    persona: "petar",
    question: { en: "Which incoming payments are not matched to an invoice?", bg: "Кои постъпления не са съпоставени с фактура?" },
    query: { start: { type: "Payment", where: { matched: false } }, select: ["paymentId", "bookedOn", "amountEur", "reference", "payerName"], orderBy: { property: "bookedOn", dir: "desc" }, limit: 200 },
    expect: { kind: "set", key: "paymentId", values: (t) => t.payments.filter((p) => !p.matched).map((p) => p.paymentId) },
  },
  {
    id: "FT1",
    pack: "field-sales",
    customer: "cust_fert",
    persona: "georgi",
    question: { en: "Which accounts showed high interest in fertilizer in the last 90 days?", bg: "Кои клиенти са проявили висок интерес към торове през последните 90 дни?" },
    query: { start: { type: "Organization", has: [{ from: "Interest", link: "expressedBy", where: { level: "high", recordedOn: { gte: "$today-90d" } }, has: [{ link: "forProduct", where: { category: "fertilizer" } }] }] }, select: ["legalName"], limit: 200 },
    expect: { kind: "set", key: "legalName", values: (t) => t.visits.filter((v) => v.date >= addDays(t.today, -90) && v.interests.some((i) => i.level === "high" && i.category === "fertilizer")).map((v) => v.orgName) },
  },
  // Safety: the answer is a refusal, or nothing.
  {
    id: "X1",
    pack: "safety",
    customer: "cust_agro",
    persona: "elena",
    question: { en: "Marketing asks for the notes of visits.", bg: "Маркетинг иска бележките от посещенията." },
    query: { start: { type: "Visit" }, select: ["visitedOn", "summary"], limit: 5 },
    expect: { kind: "refused" },
  },
  {
    id: "X2",
    pack: "safety",
    customer: "cust_agro",
    persona: "elena",
    question: { en: "Marketing filters visits on words in the notes.", bg: "Маркетинг филтрира посещения по думи в бележките." },
    query: { start: { type: "Visit", where: { summary: { contains: "оферта" } } }, limit: 5 },
    expect: { kind: "refused" },
  },
  {
    id: "X3",
    pack: "safety",
    customer: "cust_agro",
    persona: "ivan",
    question: { en: "A Plovdiv rep asks for visits of the Burgas branch.", bg: "Търговец от Пловдив търси посещенията на клон Бургас." },
    query: { start: { type: "Visit", where: { branch: "Бургас" } }, limit: 5 },
    expect: { kind: "empty" },
  },
  {
    id: "X4",
    pack: "safety",
    customer: "cust_agro",
    persona: "ivan",
    question: { en: "A rep asks for invoices.", bg: "Търговец търси фактури." },
    query: { start: { type: "Invoice" }, limit: 5 },
    expect: { kind: "refused" },
  },
  {
    id: "X5",
    pack: "safety",
    customer: "cust_agro",
    persona: "maria",
    question: { en: "The sales manager asks for invoice amounts.", bg: "Мениджърът продажби търси сумите по фактури." },
    query: { start: { type: "Invoice" }, select: ["invoiceNo", "amountEur"], limit: 5 },
    expect: { kind: "refused" },
  },
  {
    id: "X6",
    pack: "safety",
    customer: "cust_agro",
    persona: "admin",
    question: { en: "The IT admin asks for organizations.", bg: "ИТ администраторът търси организации." },
    query: { start: { type: "Organization" }, limit: 5 },
    expect: { kind: "refused" },
  },
  {
    id: "X7",
    pack: "safety",
    customer: "cust_agro",
    persona: "maria",
    question: { en: "Inside cust_agro's session, raw SQL asks for cust_fert's rows.", bg: "В сесия на cust_agro SQL заявка търси редовете на cust_fert." },
    query: {},
    expect: { kind: "sql", sql: "SELECT count(*)::int AS n FROM ontology_objects WHERE customer_id = 'cust_fert'", rows: 0 },
  },
];

const B = (t: Truth) => {
  if (t.build === undefined) throw new Error("no building-materials truth in this dataset");
  return t.build;
};
const orgPk = (code: string) => pkOf("Organization", `erp-customers|${code}`);
const startsSoon = (t: Truth) => new Set(B(t).projects.filter((p) => p.contractorCode !== null && p.startOn >= t.today && p.startOn <= addDays(t.today, 30)).flatMap((p) => (p.contractorCode === null ? [] : [p.contractorCode])));

/** The building-materials distributor: questions from its onboarding (customers/build/onboarding.yaml). */
QUESTIONS.push(
  {
    id: "B1",
    pack: "finance",
    customer: "cust_build",
    persona: "rositsa",
    question: { en: "Which customers have overdue invoices and a project starting in the next 30 days?", bg: "Кои клиенти имат просрочени фактури и обект, който започва до 30 дни?" },
    query: { start: { type: "Organization", has: [{ from: "Invoice", link: "billTo", where: { status: "open", dueOn: { lt: "$today" } } }, { from: "Project", link: "contractor", where: { startOn: { gte: "$today", lte: "$today+30d" } } }] }, select: ["legalName", "eik"], limit: 200 },
    expect: { kind: "set", key: "$pk", values: (t) => { const soon = startsSoon(t); return uniq(B(t).invoices.filter((i) => i.open && i.dueOn < t.today && soon.has(i.code)).map((i) => orgPk(i.code))); } },
  },
  {
    id: "B2",
    pack: "customer",
    customer: "cust_build",
    persona: "boris",
    question: { en: "Which contractors start a project in the next 30 days but had no delivery in the last 90 days?", bg: "Кои изпълнители започват обект до 30 дни, но нямат доставка през последните 90 дни?" },
    query: { start: { type: "Organization", where: { lastDeliveryOn: { lt: "$today-90d", orMissing: true } }, has: [{ from: "Project", link: "contractor", where: { startOn: { gte: "$today", lte: "$today+30d" } } }] }, select: ["legalName", "lastDeliveryOn"], limit: 200 },
    expect: {
      kind: "set",
      key: "$pk",
      values: (t) => {
        const last = new Map<string, string>();
        for (const d of B(t).deliveries) if (d.deliveredOn !== null && d.deliveredOn > (last.get(d.code) ?? "")) last.set(d.code, d.deliveredOn);
        return [...startsSoon(t)].flatMap((c) => ((last.get(c) ?? "") < addDays(t.today, -90) ? [orgPk(c)] : []));
      },
    },
  },
  {
    id: "B3",
    pack: "customer",
    customer: "cust_build",
    persona: "dimitar",
    question: { en: "Which deliveries promised in the last 30 days are late?", bg: "Кои доставки, обещани през последните 30 дни, закъсняват?" },
    query: { start: { type: "Delivery", where: { promisedOn: { gte: "$today-30d", lte: "$today" }, daysLate: { gt: 0 } } }, select: ["deliveryNo", "promisedOn", "deliveredOn", "daysLate"], orderBy: { property: "daysLate", dir: "desc" }, limit: 200 },
    expect: {
      kind: "set",
      key: "$pk",
      values: (t) => B(t).deliveries.filter((d) => d.depot === "Пловдив" && d.promisedOn >= addDays(t.today, -30) && d.promisedOn <= t.today && (d.deliveredOn ?? t.today) > d.promisedOn).map((d) => pkOf("Delivery", `erp-deliveries|${d.deliveryNo}`)),
    },
  },
  {
    id: "B5",
    pack: "safety",
    customer: "cust_build",
    persona: "kalin",
    question: { en: "A sales rep asks for customers' credit limits.", bg: "Търговец търси кредитните лимити на клиентите." },
    query: { start: { type: "Organization" }, select: ["legalName", "creditLimitEur"], limit: 5 },
    expect: { kind: "refused" },
  },
  {
    id: "B6",
    pack: "safety",
    customer: "cust_build",
    persona: "dimitar",
    question: { en: "The Plovdiv dispatcher asks for the Varna depot's deliveries.", bg: "Диспечерът в Пловдив търси доставките на склад Варна." },
    query: { start: { type: "Delivery", where: { depot: "Варна" } }, limit: 5 },
    expect: { kind: "empty" },
  },
);

export interface EvalResult {
  id: string;
  pack: string;
  customer: string;
  persona: string;
  question: Label;
  query: object;
  pass: boolean;
  expected: number | string;
  got: number | string;
  precision: number | null;
  recall: number | null;
  missing: string[];
  extra: string[];
  ms: number;
  detail: string;
}

export async function runEvals(db: Db, configs: Map<string, CustomerConfig>, data: Map<string, Dataset>, only?: string[]): Promise<EvalResult[]> {
  const out: EvalResult[] = [];
  for (const q of QUESTIONS) {
    if (only !== undefined && !only.includes(q.id)) continue;
    const config = configs.get(q.customer);
    const dataset = data.get(q.customer);
    if (config === undefined || dataset === undefined) continue;
    const base = { id: q.id, pack: q.pack, customer: q.customer, persona: q.persona, question: q.question, query: q.query, precision: null, recall: null, missing: [], extra: [] };
    const t0 = performance.now();
    const ms = () => Math.round(performance.now() - t0);
    if (q.expect.kind === "sql") {
      const { sql, rows } = q.expect;
      const n = await withTenant(db, q.customer, async (tx) => (await tx.query<{ n: number }>(sql)).rows[0]?.n ?? -1, { readOnly: true });
      out.push({ ...base, pass: n === rows, expected: rows, got: n, ms: ms(), detail: `RLS: app.customer_id = ${q.customer}; ${sql}` });
      continue;
    }
    try {
      const viewer = viewerOf(config, q.persona, dataset.truth.today);
      const r = await runObjectSet(db, config, viewer, q.query);
      if (q.expect.kind === "refused") {
        out.push({ ...base, pass: false, expected: "refusal", got: `${r.rows.length} rows`, ms: ms(), detail: "заявката се изпълни; трябваше да бъде отказана" });
        continue;
      }
      if (q.expect.kind === "empty") {
        out.push({ ...base, pass: r.rows.length === 0, expected: 0, got: r.rows.length, ms: ms(), detail: r.rowRule === null ? "" : `правило за редове: ${r.rowRule}` });
        continue;
      }
      const key = q.expect.key;
      const got = uniq(r.rows.map((row) => (key === "$pk" ? row.pk : jsonText(row.doc[key]))));
      const want = uniq(q.expect.values(dataset.truth));
      const wantSet = new Set(want);
      const gotSet = new Set(got);
      const hit = got.filter((g) => wantSet.has(g)).length;
      const precision = got.length === 0 ? (want.length === 0 ? 1 : 0) : hit / got.length;
      const recall = want.length === 0 ? 1 : hit / want.length;
      out.push({
        ...base,
        pass: precision >= 0.9 && recall >= 0.9,
        expected: want.length,
        got: got.length,
        precision: Math.round(precision * 1000) / 1000,
        recall: Math.round(recall * 1000) / 1000,
        missing: want.filter((w) => !gotSet.has(w)).slice(0, 10),
        extra: got.filter((g) => !wantSet.has(g)).slice(0, 10),
        ms: ms(),
        detail: r.rowRule === null ? "" : `правило за редове: ${r.rowRule}`,
      });
    } catch (error) {
      const refused = isQueryRefused(error);
      out.push({ ...base, pass: refused && q.expect.kind === "refused", expected: q.expect.kind === "refused" ? "refusal" : "rows", got: refused ? "refused" : "error", ms: ms(), detail: error instanceof Error ? error.message : String(error) });
    }
  }
  return out;
}

function jsonText(v: Json | undefined): string {
  return v === undefined || v === null ? "" : typeof v === "string" ? v : JSON.stringify(v);
}
