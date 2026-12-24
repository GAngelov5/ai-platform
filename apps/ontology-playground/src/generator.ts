import { addDays, eikCheckDigit } from "./expr.js";
import type { Json } from "./expr.js";
import type { SourceName } from "./metamodel.js";

/**
 * Synthetic source systems for the playground. Every company, person, number
 * and note here is made up. The data has the shape and the quality problems
 * the design describes: combined fields, Excel dates, SAP codes, near-duplicate
 * company names, customers only in SAP, ЕИК typos.
 *
 * Alongside the source records the generator keeps a ground truth, so the
 * competency questions are checked against what was generated, not against
 * what the ontology produced.
 */

export const DATASET_TODAY = "2026-12-15";

export interface SourceRecord {
  id: string;
  fields: { [field: string]: Json };
}

export interface SourceTable {
  source: SourceName;
  entity: string;
  base?: string;
  label: string;
  records: SourceRecord[];
}

export interface TruthOrg {
  name: string;
  eik: string | null;
  customerNo: string | null;
  region: string;
  branch: string;
  inAirtable: boolean;
  excluded: boolean;
  declaredStatus: string;
  lastVisit: string | null;
}
export interface TruthVisit {
  id: string;
  date: string;
  branch: string;
  orgName: string;
  nextStepDue: string | null;
  interests: { sku: string; category: string; level: string }[];
}
export interface Truth {
  today: string;
  orgs: TruthOrg[];
  visits: TruthVisit[];
  products: { sku: string; name: string; category: string }[];
  machines: { serial: string; sku: string; category: string; ownerName: string; deliveredOn: string; warrantyUntil: string }[];
  service: { orderNo: string; serial: string; openedOn: string }[];
  sales: { ownerName: string; soldOn: string }[];
  deals: { dealNo: string; orgName: string; stage: string }[];
  pos: { poNumber: string; expectedOn: string; status: string; received: boolean; dealNo: string | null }[];
  rebates: { rebateNo: string; deadline: string; status: string }[];
  invoices: { invoiceNo: string; status: string; dueOn: string; orgName: string; matched: boolean }[];
  payments: { paymentId: string; matched: boolean }[];
  /** Only the building-materials distributor has these. */
  build?: BuildTruth;
}

export interface BuildTruth {
  /** Customers by their canonical ERP code (a duplicate record merges into the first code). */
  orgs: { code: string; name: string; eik: string | null; creditLimitEur: number }[];
  invoices: { invoiceNo: string; code: string; open: boolean; dueOn: string; amountEur: number }[];
  projects: { name: string; contractorCode: string | null; startOn: string }[];
  deliveries: { deliveryNo: string; code: string; depot: string; promisedOn: string; deliveredOn: string | null }[];
}

export interface Dataset {
  customerId: string;
  scale: number;
  tables: SourceTable[];
  truth: Truth;
}

class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0;
  }
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }
  pick<T>(xs: readonly T[]): T {
    const x = xs[Math.floor(this.next() * xs.length)];
    if (x === undefined) throw new Error("pick from an empty list");
    return x;
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
}

const EXCEL_EPOCH = Date.UTC(1899, 11, 30);
const toExcel = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - EXCEL_EPOCH) / 86_400_000);
const toSap = (iso: string) => iso.replaceAll("-", "");
const pad = (n: number, w: number) => String(n).padStart(w, "0");

function makeEik(rng: Rng): string {
  const first8 = `${rng.int(1, 2)}${pad(rng.int(0, 9_999_999), 7)}`;
  return first8 + eikCheckDigit(first8);
}

const FIRST = ["Иван", "Георги", "Петър", "Димитър", "Николай", "Стоян", "Христо", "Тодор", "Васил", "Атанас", "Мария", "Елена", "Йорданка", "Десислава", "Красимир", "Пламен", "Румен", "Светослав", "Ангел", "Здравко"];
const LAST = ["Петров", "Георгиев", "Иванов", "Димитров", "Николов", "Стоянов", "Христов", "Тодоров", "Василев", "Атанасов", "Колев", "Илиев", "Марков", "Попов", "Кирилов", "Енчев", "Танев", "Русев", "Желев", "Ганчев"];

const SETTLEMENTS_AGRO: [string, string, string][] = [
  ["Пловдив", "4000", "Пловдив"], ["Асеновград", "4230", "Пловдив"], ["Брестник", "4202", "Пловдив"], ["Труд", "4199", "Пловдив"],
  ["Калояново", "4173", "Пловдив"], ["Съединение", "4190", "Пловдив"], ["Раковски", "4150", "Пловдив"], ["Стамболийски", "4210", "Пловдив"],
  ["Пазарджик", "4400", "Пазарджик"], ["Септември", "4490", "Пазарджик"], ["Панагюрище", "4500", "Пазарджик"], ["Пещера", "4550", "Пазарджик"],
  ["Хасково", "6300", "Хасково"], ["Димитровград", "6400", "Хасково"], ["Харманли", "6450", "Хасково"], ["Свиленград", "6500", "Хасково"], ["Тополовград", "6560", "Хасково"],
  ["Стара Загора", "6000", "Стара Загора"], ["Казанлък", "6100", "Стара Загора"], ["Чирпан", "6200", "Стара Загора"], ["Раднево", "6260", "Стара Загора"], ["Гълъбово", "6280", "Стара Загора"],
  ["Бургас", "8000", "Бургас"], ["Айтос", "8500", "Бургас"], ["Карнобат", "8400", "Бургас"], ["Поморие", "8200", "Бургас"], ["Средец", "8300", "Бургас"],
  ["Сливен", "8800", "Сливен"], ["Нова Загора", "8900", "Сливен"], ["Твърдица", "8890", "Сливен"],
  ["Ямбол", "8600", "Ямбол"], ["Елхово", "8700", "Ямбол"], ["Стралджа", "8680", "Ямбол"],
];
const BRANCH_OF_REGION = new Map([["Пловдив", "Пловдив"], ["Пазарджик", "Пазарджик"], ["Хасково", "Хасково"], ["Стара Загора", "Стара Загора"], ["Бургас", "Бургас"], ["Сливен", "Сливен"], ["Ямбол", "Сливен"]]);
const BRANCHES = ["Пловдив", "Пазарджик", "Хасково", "Стара Загора", "Бургас", "Сливен"];

interface Prod {
  sku: string;
  name: string;
  model: string;
  category: string;
  word: string;
  manufacturer: string;
  price: number;
}

const CATEGORY = {
  tractor: { code: "TRAC", word: "трактор", models: ["Т-90", "Т-120", "Т-160", "Т-210", "Т-260"], maker: ["Фелдтек"], price: 95_000 },
  combine: { code: "COMB", word: "комбайн", models: ["К-500", "К-650", "К-760", "К-880"], maker: ["Фелдтек"], price: 310_000 },
  baler: { code: "BALE", word: "балировач", models: ["Б-310", "Б-420", "Б-530", "БР-140"], maker: ["Фелдтек", "Терамакс"], price: 48_000 },
  "forage-harvester": { code: "FORH", word: "силажокомбайн", models: ["СК-850", "СК-980"], maker: ["Фелдтек"], price: 420_000 },
  seeder: { code: "SEED", word: "сеялка", models: ["С-300", "С-450", "С-600", "СП-8"], maker: ["Агромаш", "Нордплуг"], price: 36_000 },
  sprayer: { code: "SPRA", word: "пръскачка", models: ["П-2400", "П-3200", "П-4000"], maker: ["Агромаш", "Терамакс"], price: 41_000 },
  plough: { code: "PLOU", word: "плуг", models: ["ПЛ-4", "ПЛ-5", "ПЛ-6"], maker: ["Нордплуг"], price: 18_000 },
} as const;

const VENDORS = [
  { vendorNo: "V100", name: "Фелдтек ГмбХ", vatNo: "DE811234567", country: "DE", maker: "Фелдтек" },
  { vendorNo: "V200", name: "Терамакс С.п.А.", vatNo: "IT01234567890", country: "IT", maker: "Терамакс" },
  { vendorNo: "V300", name: "Нордплуг Сп. з о.о.", vatNo: "PL5213456789", country: "PL", maker: "Нордплуг" },
  { vendorNo: "V400", name: "Агромаш АД", vatNo: "BG203111110", country: "BG", maker: "Агромаш" },
  { vendorNo: "V500", name: "Хидравлика Трейд ООД", vatNo: "BG204222220", country: "BG", maker: "" },
];

const LEVEL_SENTENCES = {
  high: ["Иска оферта за {p} до края на месеца.", "Силен интерес към {p}, иска демонстрация на полето."],
  medium: ["Интересува се от {p} за следващия сезон.", "Пита за {p} и условията за лизинг."],
  low: ["Може би ще погледне {p} догодина.", "Евентуално {p}, но първо чака субсидията."],
  none: ["Няма интерес към {p} засега.", "Не се интересува от {p}, наскоро е купил."],
} as const;
const FILLER = [
  "Обсъдихме сервиза на старата машина.",
  "Клиентът се оплака от цената на резервните части.",
  "Посевите изглеждат добре, но валежите са малко.",
  "Синът му поема стопанството от догодина.",
  "Иска да мине техник за профилактика преди жътвата.",
  "Разказа, че съседите са купили нова техника.",
];
const NEXT_STEPS = ["Да изпратя оферта", "Демонстрация на полето", "Обаждане след жътвата", "Среща с управителя", "Да уточня лизинга"];
const LEVELS = ["high", "medium", "low", "none"] as const;
type Level = (typeof LEVELS)[number];

function levelOf(rng: Rng): Level {
  const r = rng.next();
  return r < 0.2 ? "high" : r < 0.6 ? "medium" : r < 0.8 ? "low" : "none";
}

function table(source: SourceName, entity: string, label: string, base?: string): SourceTable {
  const t: SourceTable = { source, entity, label, records: [] };
  if (base !== undefined) t.base = base;
  return t;
}

/** The machinery dealer: Airtable for the reps, SAP for the facts, registers for what was Excel. */
export function generateAgro(scale = 1, today = DATASET_TODAY): Dataset {
  const rng = new Rng(20_261_215);
  const n = (base: number) => Math.max(1, Math.round(base * scale));
  const truth: Truth = { today, orgs: [], visits: [], products: [], machines: [], service: [], sales: [], deals: [], pos: [], rebates: [], invoices: [], payments: [] };
  const BASE = "appAGRODEMO";
  const settlements = table("reference", "settlements", "ЕКАТТЕ (извадка)");
  const materials = table("sap", "material", "SAP · materials");
  const catalogue = table("register", "catalogue", "Регистър · каталог машини (псевдоними)");
  const reps = table("airtable", "Търговци", "Airtable · Търговци", BASE);
  const clients = table("airtable", "Клиенти", "Airtable · Клиенти", BASE);
  const customers = table("sap", "customer", "SAP · customers");
  const visits = table("airtable", "Търговски отчети", "Airtable · Търговски отчети", BASE);
  const deals = table("airtable", "Сделки", "Airtable · Сделки", BASE);
  const exclusions = table("airtable", "Изключения", "Airtable · Изключения", BASE);
  const sales = table("sap", "sale", "SAP · продажби на машини");
  const machines = table("sap", "machine", "SAP · machines");
  const service = table("sap", "serviceOrder", "SAP · сервизни поръчки");
  const vendors = table("sap", "vendor", "SAP · vendors");
  const pos = table("sap", "purchaseOrder", "SAP · поръчки към доставчици");
  const receipts = table("sap", "goodsReceipt", "SAP · приемане на стоки");
  const rebates = table("register", "rebates", "Регистър · отстъпки от доставчици (беше Excel)");
  const requests = table("register", "purchaseRequests", "Регистър · заявки за покупка");
  const invoices = table("sap", "invoice", "SAP · invoices");
  const payments = table("sap", "payment", "SAP · редове от банково извлечение");
  const matches = table("register", "paymentMatches", "Регистър · съпоставени плащания (беше „Справка постъпления“)");

  for (const [name, postcode, region] of SETTLEMENTS_AGRO) settlements.records.push({ id: name, fields: { name, postcode, region } });

  // Products
  const products: Prod[] = [];
  let skuNo = 4100;
  for (const [category, c] of Object.entries(CATEGORY)) {
    for (const model of c.models) {
      for (const maker of c.maker) {
        if (c.maker.length > 1 && rng.chance(0.4)) continue;
        const p: Prod = { sku: `M-${skuNo++}`, name: `${maker} ${model}`, model, category, word: c.word, manufacturer: maker, price: Math.round(c.price * (0.8 + rng.next() * 0.6)) };
        products.push(p);
        materials.records.push({ id: p.sku, fields: { material: p.sku, description: p.name.toUpperCase(), category: c.code, manufacturer: maker, listPrice: p.price } });
        catalogue.records.push({ id: p.sku, fields: { material: p.sku, aliases: `${model}|${model.replace("-", " ")}` } });
        truth.products.push({ sku: p.sku, name: p.name, category });
        break;
      }
    }
  }

  // Reps: five per branch; Иван Петров (the persona) in Пловдив.
  const repList: { id: string; name: string; branch: string }[] = [];
  let repNo = 0;
  for (const branch of BRANCHES) {
    for (let i = 0; i < 5; i++) {
      const name = branch === "Пловдив" && i === 0 ? "Иван Петров" : `${FIRST[(repNo * 7 + 3) % FIRST.length] ?? "Иван"} ${LAST[(repNo * 3 + 5) % LAST.length] ?? "Петров"}`;
      const id = `recR${pad(repNo, 4)}`;
      repList.push({ id, name, branch });
      reps.records.push({ id, fields: { Име: name, Клон: branch, "Служебен номер": `E${pad(1000 + repNo, 4)}` } });
      repNo++;
    }
  }

  // Organizations
  const PREFIX = ["Агро", "Земя", "Нива", "Поле", "Плодородие", "Тракия", "Марица", "Родопи", "Балкан", "Дунав", "Зелена долина", "Бряг", "Изгрев", "Житница"];
  const CORE = ["Север", "Юг", "Изток", "Запад", "Инвест", "Комерс", "Трейд", "Ферма", "Груп", "Агрикол", "2000", "БГ", "Плюс", "Консулт"];
  const FORMS = ["ООД", "ЕООД", "АД"];
  const used = new Set<string>();
  interface Org {
    name: string;
    eik: string | null;
    customerNo: string | null;
    settlement: string;
    region: string;
    branch: string;
    atId: string | null;
    inSap: boolean;
  }
  const orgs: Org[] = [];
  const special = ["Златно зърно ООД", "Златно зърно - Хасково ЕООД", "Златно зърно 2010 ООД", "Златно Зърно Агро АД", "ЕТ „Златно зърно - Петко Иванов“"];
  const orgCount = n(300);
  for (let i = 0; i < orgCount; i++) {
    let name: string;
    const r = rng.next();
    if (i < special.length) name = special[i] ?? "Златно зърно ООД";
    else if (r < 0.15) name = `ЗП ${rng.pick(FIRST)} ${rng.pick(LAST)}`;
    else if (r < 0.25) name = `ЕТ „${rng.pick(FIRST)} ${rng.pick(LAST)}“`;
    else name = `${rng.pick(PREFIX)} ${rng.pick(CORE)} ${rng.pick(FORMS)}`;
    let k = 2;
    const baseName = name;
    while (used.has(name)) name = `${baseName.replace(/ (ООД|ЕООД|АД)$/, "")} ${k++}${/ (ООД|ЕООД|АД)$/.exec(baseName)?.[0] ?? ""}`;
    used.add(name);
    const [settlement = "Пловдив", , region = "Пловдив"] = rng.pick(SETTLEMENTS_AGRO);
    const farmer = name.startsWith("ЗП ");
    const inSap = rng.chance(0.88);
    const onlySap = inSap && i >= special.length && rng.chance(0.03);
    orgs.push({
      name,
      eik: farmer ? null : makeEik(rng),
      customerNo: inSap ? `10${pad(i + 1, 4)}` : null,
      settlement,
      region,
      branch: BRANCH_OF_REGION.get(region) ?? "Пловдив",
      atId: onlySap ? null : `recC${pad(i, 5)}`,
      inSap,
    });
  }
  // A SAP-only near-duplicate without ЕИК: goes to the review queue with "Златно зърно" candidates.
  orgs.push({ name: "ЗЛАТНО ЗЪРНО ООД (Харманли)", eik: null, customerNo: "109001", settlement: "Харманли", region: "Хасково", branch: "Хасково", atId: null, inSap: true });

  const orgTruth = new Map<string, TruthOrg>();
  for (const o of orgs) {
    const t: TruthOrg = { name: o.name, eik: o.eik, customerNo: o.customerNo, region: o.region, branch: o.branch, inAirtable: o.atId !== null, excluded: false, declaredStatus: "нов", lastVisit: null };
    orgTruth.set(o.name, t);
    truth.orgs.push(t);
    if (o.inSap && o.customerNo !== null) {
      customers.records.push({
        id: o.customerNo,
        fields: { customerNo: o.customerNo, name: o.name, taxId: o.eik === null ? "" : rng.chance(0.5) ? `BG${o.eik}` : o.eik, street: `ул. ${rng.pick(LAST).replace(/ов$|ев$/, "")} ${rng.int(1, 80)}`, postcode: SETTLEMENTS_AGRO.find((s) => s[0] === o.settlement)?.[1] ?? "", city: o.settlement, blocked: false },
      });
    }
  }

  // Machines and sales (SAP)
  const sapOrgs = orgs.filter((o) => o.inSap && o.customerNo !== null);
  const machineList: { serial: string; prod: Prod; owner: Org; deliveredOn: string }[] = [];
  for (let i = 0; i < n(600); i++) {
    const prod = rng.pick(products);
    const owner = rng.pick(sapOrgs);
    const deliveredOn = addDays(today, -rng.int(20, 365 * 14));
    const warrantyUntil = addDays(deliveredOn, rng.chance(0.7) ? 730 : 1095);
    const serial = `SN${pad(100_000 + i, 6)}`;
    machineList.push({ serial, prod, owner, deliveredOn });
    machines.records.push({ id: `${prod.sku}/${serial}`, fields: { material: prod.sku, serialNo: serial, owner: owner.customerNo, deliveryDate: toSap(deliveredOn), warrantyEnd: toSap(warrantyUntil) } });
    truth.machines.push({ serial, sku: prod.sku, category: prod.category, ownerName: owner.name, deliveredOn, warrantyUntil });
    if (deliveredOn >= "2022-01-01") {
      const soldOn = addDays(deliveredOn, -rng.int(10, 40));
      const documentNo = `SO-${pad(70_000 + i, 6)}`;
      sales.records.push({ id: documentNo, fields: { documentNo, date: toSap(soldOn), customerNo: owner.customerNo, material: prod.sku, serialNo: rng.chance(0.9) ? serial : "", status: "C" } });
      truth.sales.push({ ownerName: owner.name, soldOn });
    }
  }
  const SHORT = ["Смяна на ремъци", "Профилактика преди жътва", "Теч на хидравлика", "Гаранционен ремонт на скоростна кутия", "Смяна на филтри", "Проверка на електрониката"];
  for (let i = 0; i < n(800); i++) {
    const m = rng.pick(machineList);
    const openedOn = addDays(today, -rng.int(1, 365 * 3));
    if (openedOn < m.deliveredOn) continue;
    const orderNo = `SV-${pad(50_000 + i, 6)}`;
    const kind = rng.pick(["ZW01", "ZR01", "ZR01", "ZI01"]);
    service.records.push({ id: orderNo, fields: { orderNo, serialNo: m.serial, material: m.prod.sku, customerNo: m.owner.customerNo, date: toSap(openedOn), type: kind, status: openedOn > addDays(today, -20) ? "OPEN" : "CLSD", shortText: rng.pick(SHORT) } });
    truth.service.push({ orderNo, serial: m.serial, openedOn });
  }

  // Airtable clients
  for (const o of orgs) {
    if (o.atId === null) continue;
    const t = orgTruth.get(o.name);
    const existing = truth.sales.some((s) => s.ownerName === o.name && s.soldOn >= addDays(today, -1095));
    const declared = rng.chance(0.15) ? (existing ? "нов" : "съществуващ") : existing ? "съществуващ" : "нов";
    if (t !== undefined) t.declaredStatus = declared;
    let eikText = o.eik ?? "";
    if (o.eik !== null && rng.chance(0.2)) eikText = `BG ${o.eik}`;
    if (o.eik !== null && o.customerNo !== null && rng.chance(0.02)) eikText = `${o.eik.slice(0, 8)}${(Number(o.eik.at(-1)) + 1) % 10}`;
    const atName = o.inSap && rng.chance(0.1) ? o.name.toUpperCase() : o.name;
    clients.records.push({
      id: o.atId,
      fields: {
        Фирма: atName,
        ЕИК: eikText,
        "Клиентски номер": o.customerNo !== null && rng.chance(0.95) ? o.customerNo : "",
        "Населено място": rng.pick([o.settlement, `с. ${o.settlement}`, `${o.settlement}, обл. ${o.region}`]),
        Телефон: `+359 88 ${pad(rng.int(0, 999), 3)} ${pad(rng.int(0, 9999), 4)}`,
        "Обработваема земя (ха)": String(rng.int(50, 5000)),
        Статус: declared,
      },
    });
  }
  const atOrgs = orgs.filter((o) => o.atId !== null);

  // Visits
  const productsByModel = products;
  for (let i = 0; i < n(3000); i++) {
    const rep = rng.pick(repList);
    const local = atOrgs.filter((o) => o.branch === rep.branch);
    const org = local.length > 0 && rng.chance(0.85) ? rng.pick(local) : rng.pick(atOrgs);
    const date = addDays(today, -rng.int(0, 540));
    const sentences: string[] = [];
    const interests: TruthVisit["interests"] = [];
    if (rng.chance(0.06)) {
      // The sentence a keyword reader gets wrong: one product refused, another wanted.
      const p1 = rng.pick(productsByModel);
      const p2 = rng.pick(productsByModel.filter((p) => p.sku !== p1.sku));
      sentences.push(`Не търси ${p1.word} ${p1.model}, но иска оферта за ${p2.word} ${p2.model}.`);
      interests.push({ sku: p1.sku, category: p1.category, level: "none" }, { sku: p2.sku, category: p2.category, level: "high" });
    } else if (rng.chance(0.75)) {
      for (let k = rng.chance(0.25) ? 2 : 1; k > 0; k--) {
        const p = rng.pick(productsByModel);
        if (interests.some((x) => x.sku === p.sku)) continue;
        const level = levelOf(rng);
        const mention = rng.chance(0.5) ? `${p.word} ${p.model}` : rng.chance(0.5) ? p.model : p.model.replace("-", " ");
        sentences.push(rng.pick(LEVEL_SENTENCES[level]).replace("{p}", mention));
        interests.push({ sku: p.sku, category: p.category, level });
      }
    }
    sentences.push(rng.pick(FILLER));
    if (rng.chance(0.4)) sentences.reverse();
    const hasNext = rng.chance(0.4);
    const due = hasNext ? addDays(date, rng.int(7, 45)) : null;
    const id = `recV${pad(i, 6)}`;
    visits.records.push({
      id,
      fields: {
        Дата: toExcel(date),
        Име: `${rep.branch} / ${rep.name}`,
        Клиент: [org.atId ?? ""],
        Канал: rng.chance(0.006) ? "Имейл" : rng.chance(0.8) ? "На място" : "По телефона",
        Бележки: sentences.join(" "),
        "Следваща стъпка": hasNext ? rng.pick(NEXT_STEPS) : "",
        Срок: due === null ? "" : toExcel(due),
        "Relentix ID": "",
      },
    });
    truth.visits.push({ id, date, branch: rep.branch, orgName: org.name, nextStepDue: due, interests });
    const t = orgTruth.get(org.name);
    if (t !== undefined && (t.lastVisit === null || date > t.lastVisit)) t.lastVisit = date;
  }

  // Route exclusions
  for (const o of atOrgs.slice(0, n(12))) {
    const t = orgTruth.get(o.name);
    if (t !== undefined) t.excluded = true;
    exclusions.records.push({ id: `recX${pad(exclusions.records.length, 5)}`, fields: { Клиент: [o.atId ?? ""], Причина: "Три поредни посещения без интерес", Дата: toExcel(addDays(today, -rng.int(5, 200))), "Relentix ID": "" } });
  }

  // Deals
  const STAGES = ["Лийд", "Оферта", "Преговори", "Спечелена", "Загубена"];
  const dealList: { dealNo: string; org: Org; prod: Prod; stage: string }[] = [];
  for (let i = 0; i < n(300); i++) {
    const org = rng.pick(atOrgs);
    const rep = repList.find((r) => r.branch === org.branch) ?? rng.pick(repList);
    const prod = rng.pick(products);
    const stage = rng.pick(STAGES);
    const dealNo = `D-${pad(2000 + i, 5)}`;
    dealList.push({ dealNo, org, prod, stage });
    deals.records.push({ id: `recD${pad(i, 5)}`, fields: { Номер: dealNo, Клиент: [org.atId ?? ""], Търговец: [rep.id], Материал: prod.sku, Етап: stage, Отворена: toExcel(addDays(today, -rng.int(5, 365))), "Очаквана стойност": String(Math.round(prod.price * (0.9 + rng.next() * 0.2))) } });
    truth.deals.push({ dealNo, orgName: org.name, stage });
  }

  // Procurement
  for (const v of VENDORS) vendors.records.push({ id: v.vendorNo, fields: { vendorNo: v.vendorNo, name: v.name, vatNo: v.vatNo, country: v.country } });
  const poList: { poNumber: string; vendorNo: string }[] = [];
  for (let i = 0; i < n(200); i++) {
    const prod = rng.pick(products);
    const vendor = VENDORS.find((v) => v.maker === prod.manufacturer) ?? VENDORS[0];
    if (vendor === undefined) continue;
    const orderedOn = addDays(today, -rng.int(1, 300));
    const expectedOn = addDays(orderedOn, rng.int(45, 150));
    const cancelled = rng.chance(0.03);
    const arrived = !cancelled && expectedOn < addDays(today, -10) && rng.chance(0.85);
    const status = cancelled ? "X" : arrived ? "R" : expectedOn < today ? rng.pick(["C", "S"]) : rng.pick(["B", "C", "S"]);
    const deal = rng.chance(0.4) ? dealList.find((d) => d.prod.sku === prod.sku && (d.stage === "Спечелена" || d.stage === "Преговори")) : undefined;
    const poNumber = `45${pad(100_000 + i, 8)}`;
    const qty = prod.category === "plough" || prod.category === "seeder" ? rng.int(1, 3) : 1;
    pos.records.push({ id: poNumber, fields: { poNumber, vendorNo: vendor.vendorNo, material: prod.sku, quantity: qty, orderDate: toSap(orderedOn), deliveryDate: toSap(expectedOn), status, netValue: Math.round(prod.price * 0.78 * qty), dealRef: deal?.dealNo ?? "" } });
    poList.push({ poNumber, vendorNo: vendor.vendorNo });
    if (arrived) {
      const receivedOn = addDays(expectedOn, rng.int(-10, 9));
      const receiptNo = `50${pad(100_000 + i, 8)}`;
      receipts.records.push({ id: receiptNo, fields: { receiptNo, poNumber, date: toSap(receivedOn < today ? receivedOn : today), serialNo: `SN${pad(800_000 + i, 6)}` } });
    }
    truth.pos.push({ poNumber, expectedOn, status: cancelled ? "cancelled" : arrived ? "received" : "open", received: arrived, dealNo: deal?.dealNo ?? null });
  }
  const PROGRAMMES = ["Ранна поръчка 2026", "Обемна отстъпка", "Демо машина", "Сезонна кампания"];
  for (let i = 0; i < n(30); i++) {
    const po = rng.pick(poList);
    const deadline = addDays(today, rng.int(-60, 120));
    const status = deadline >= today ? (rng.chance(0.85) ? "open" : "claimed") : rng.chance(0.5) ? "claimed" : "expired";
    const rebateNo = `RB-${pad(300 + i, 4)}`;
    rebates.records.push({ id: rebateNo, fields: { rebateNo, vendorNo: po.vendorNo, poNumber: po.poNumber, programme: rng.pick(PROGRAMMES), amount: rng.int(5, 80) * 100, deadline, status } });
    truth.rebates.push({ rebateNo, deadline, status });
  }

  // Finance
  let payNo = 0;
  for (let i = 0; i < n(500); i++) {
    const org = rng.pick(sapOrgs);
    const proforma = rng.chance(0.6);
    const invoiceNo = `${proforma ? "PF" : "F"}-2026-${pad(i + 1, 5)}`;
    const issuedOn = addDays(today, -rng.int(1, 300));
    const dueOn = addDays(issuedOn, rng.pick([14, 30]));
    const amount = rng.int(20, 400) * 100;
    const paid = rng.chance(0.8);
    const matchedInRegister = paid && rng.chance(0.8);
    const deal = dealList.find((d) => d.org.name === org.name);
    invoices.records.push({ id: invoiceNo, fields: { invoiceNo, type: proforma ? "PF" : "F", date: toSap(issuedOn), dueDate: toSap(dueOn), customerNo: org.customerNo, amount, status: matchedInRegister ? "P" : "O", dealRef: deal?.dealNo ?? "" } });
    truth.invoices.push({ invoiceNo, status: matchedInRegister ? "paid" : "open", dueOn, orgName: org.name, matched: matchedInRegister });
    if (paid) {
      const paymentId = `BS-${pad(++payNo, 6)}`;
      const bookedOn = addDays(issuedOn, rng.int(1, 40));
      const reference = rng.chance(0.6) ? `Плащане по ${proforma ? "проформа" : "фактура"} ${invoiceNo}` : rng.pick(["аванс за машина", "по договор", "доплащане", "плащане"]);
      payments.records.push({ id: paymentId, fields: { paymentId, bookingDate: toSap(bookedOn < today ? bookedOn : today), amount, reference, payerName: org.name.toUpperCase(), payerTaxId: org.eik === null ? "" : `BG${org.eik}` } });
      truth.payments.push({ paymentId, matched: matchedInRegister });
      if (matchedInRegister) matches.records.push({ id: paymentId, fields: { paymentId, invoiceNo, matchedBy: "Петър Николов", matchedOn: addDays(bookedOn, 1), note: "", idempotencyKey: "" } });
    }
  }
  for (let i = 0; i < n(20); i++) {
    const paymentId = `BS-${pad(++payNo, 6)}`;
    payments.records.push({ id: paymentId, fields: { paymentId, bookingDate: toSap(addDays(today, -rng.int(1, 60))), amount: rng.int(5, 90) * 100, reference: "плащане", payerName: `${rng.pick(FIRST)} ${rng.pick(LAST)}`.toUpperCase(), payerTaxId: "" } });
    truth.payments.push({ paymentId, matched: false });
  }

  return {
    customerId: "cust_agro",
    scale,
    tables: [settlements, materials, catalogue, reps, clients, customers, visits, deals, exclusions, sales, machines, service, vendors, pos, receipts, rebates, requests, invoices, payments, matches],
    truth,
  };
}

const SETTLEMENTS_FERT: [string, string, string][] = [
  ["Добрич", "9300", "Добрич"], ["Балчик", "9600", "Добрич"], ["Генерал Тошево", "9500", "Добрич"], ["Каварна", "9650", "Добрич"], ["Тервел", "9450", "Добрич"],
  ["Варна", "9000", "Варна"], ["Провадия", "9200", "Варна"], ["Девня", "9160", "Варна"],
  ["Шумен", "9700", "Шумен"], ["Нови пазар", "9900", "Шумен"], ["Русе", "7000", "Русе"], ["Бяла", "7100", "Русе"],
];
const FERT_PRODUCTS = [
  { code: "F-01", name: "Нитрофос 25", group: "Fertilizer", alias: "Нитрофос" },
  { code: "F-02", name: "Карбамид Екстра", group: "Fertilizer", alias: "карбамид" },
  { code: "F-03", name: "Амониева селитра 34", group: "Fertilizer", alias: "селитра" },
  { code: "F-04", name: "Комплексен NPK 15-15-15", group: "Fertilizer", alias: "NPK" },
  { code: "S-01", name: "Слънчо F1", group: "Seed", alias: "Слънчо" },
  { code: "S-02", name: "Зърнико 7", group: "Seed", alias: "Зърнико" },
  { code: "P-01", name: "Хербикон 480", group: "Crop protection", alias: "Хербикон" },
  { code: "P-02", name: "Фунгистоп Дуо", group: "Crop protection", alias: "Фунгистоп" },
];
const FERT_CATEGORY = new Map([["Fertilizer", "fertilizer"], ["Seed", "seed"], ["Crop protection", "crop-protection"]]);

/** The fertilizer distributor: the same field-sales pack, other field names, its own Crop type. */
export function generateFert(today = DATASET_TODAY): Dataset {
  const rng = new Rng(7_302);
  const truth: Truth = { today, orgs: [], visits: [], products: [], machines: [], service: [], sales: [], deals: [], pos: [], rebates: [], invoices: [], payments: [] };
  const BASE = "appFERTDEMO";
  const settlements: SourceTable = { source: "reference", entity: "settlements", label: "ЕКАТТЕ (извадка)", records: [] };
  const crops: SourceTable = { source: "reference", entity: "crops", label: "Култури", records: [] };
  const priceList: SourceTable = { source: "register", entity: "priceList", label: "Регистър · ценова листа", records: [] };
  const reps: SourceTable = { source: "airtable", entity: "Reps", base: BASE, label: "Airtable · Reps", records: [] };
  const accounts: SourceTable = { source: "airtable", entity: "Accounts", base: BASE, label: "Airtable · Accounts", records: [] };
  const visitLog: SourceTable = { source: "airtable", entity: "Visit log", base: BASE, label: "Airtable · Visit log", records: [] };
  for (const [name, postcode, region] of SETTLEMENTS_FERT) settlements.records.push({ id: name, fields: { name, postcode, region } });
  const CROPS = ["пшеница", "слънчоглед", "царевица", "рапица", "ечемик"];
  for (const c of CROPS) crops.records.push({ id: c, fields: { name: c } });
  for (const p of FERT_PRODUCTS) {
    priceList.records.push({ id: p.code, fields: { code: p.code, name: p.name, group: p.group, supplier: "Фертилис Импорт", aliases: p.alias } });
    truth.products.push({ sku: p.code, name: p.name, category: FERT_CATEGORY.get(p.group) ?? "fertilizer" });
  }
  const regions = ["Добрич", "Добрич", "Варна", "Варна", "Шумен", "Русе"];
  const repList = regions.map((region, i) => ({ id: `recFR${i}`, name: i === 0 ? "Георги Стоянов" : `${FIRST[(i * 5) % FIRST.length] ?? "Иван"} ${LAST[(i * 7) % LAST.length] ?? "Петров"}`, region }));
  for (const r of repList) reps.records.push({ id: r.id, fields: { Name: r.name, Region: r.region } });
  const accs: { id: string; name: string; region: string }[] = [];
  for (let i = 0; i < 80; i++) {
    const [town = "Добрич", , region = "Добрич"] = rng.pick(SETTLEMENTS_FERT);
    const name = `${rng.pick(["Добруджа", "Житница", "Черноморец", "Лудогорие", "Нива"])} ${rng.pick(["Агро", "Ферма", "Зърно", "Поле"])} ${i + 1} ООД`;
    const eik = makeEik(rng);
    accs.push({ id: `recFA${pad(i, 3)}`, name, region });
    accounts.records.push({ id: `recFA${pad(i, 3)}`, fields: { Name: name, "VAT ID": `BG${eik}`, Town: town, Phone: `+359 87 ${pad(rng.int(0, 999), 3)} ${pad(rng.int(0, 9999), 4)}`, Crops: CROPS.filter(() => rng.chance(0.4)) } });
    truth.orgs.push({ name, eik, customerNo: null, region, branch: region, inAirtable: true, excluded: false, declaredStatus: "", lastVisit: null });
  }
  for (let i = 0; i < 500; i++) {
    const rep = rng.pick(repList);
    const local = accs.filter((a) => a.region === rep.region);
    const acc = local.length > 0 ? rng.pick(local) : rng.pick(accs);
    const date = addDays(today, -rng.int(0, 365));
    const p = rng.pick(FERT_PRODUCTS);
    const level = levelOf(rng);
    const notes = `${rng.pick(LEVEL_SENTENCES[level]).replace("{p}", p.alias)} ${rng.pick(["Сеитбата върви добре.", "Чакат дъжд.", "Цените на зърното са ниски."])}`;
    const id = `recFV${pad(i, 4)}`;
    visitLog.records.push({ id, fields: { Date: date, Rep: [rep.id], "Rep region": [rep.region], Account: [acc.id], Notes: notes, "Follow-up": "", "Follow-up date": "" } });
    truth.visits.push({ id, date, branch: rep.region, orgName: acc.name, nextStepDue: null, interests: [{ sku: p.code, category: FERT_CATEGORY.get(p.group) ?? "fertilizer", level }] });
  }
  return { customerId: "cust_fert", scale: 1, tables: [settlements, crops, priceList, reps, accounts, visitLog], truth };
}

// ---------------------------------------------------------------------------
// The building-materials distributor: a business none of the packs was made for.
// ---------------------------------------------------------------------------

const SETTLEMENTS_BUILD: [string, string, string][] = [
  ["София", "1000", "София-град"], ["Пловдив", "4000", "Пловдив"], ["Варна", "9000", "Варна"], ["Бургас", "8000", "Бургас"],
  ["Стара Загора", "6000", "Стара Загора"], ["Русе", "7000", "Русе"], ["Плевен", "5800", "Плевен"], ["Благоевград", "2700", "Благоевград"],
  ["Перник", "2300", "Перник"], ["Пазарджик", "4400", "Пазарджик"], ["Асеновград", "4230", "Пловдив"], ["Несебър", "8230", "Бургас"],
];
/** City → the depot that serves it. */
const DEPOT_OF = new Map([
  ["София", "София"], ["Перник", "София"], ["Благоевград", "София"], ["Плевен", "София"],
  ["Пловдив", "Пловдив"], ["Асеновград", "Пловдив"], ["Пазарджик", "Пловдив"], ["Стара Загора", "Пловдив"],
  ["Варна", "Варна"], ["Русе", "Варна"], ["Бургас", "Бургас"], ["Несебър", "Бургас"],
]);
const BUILD_GROUPS = [
  { group: "Цимент", prefix: "CEM", names: ["Цимент CEM II 42,5 25 кг", "Цимент CEM I 52,5 25 кг", "Цимент бял 25 кг", "Лепило за плочки C1"] },
  { group: "Арматура", prefix: "ARM", names: ["Арматура Ф10 B500", "Арматура Ф12 B500", "Мрежа 15/15 Ф5", "Мрежа 20/20 Ф6"] },
  { group: "Изолация", prefix: "IZO", names: ["EPS 80 5 см", "XPS 3 см", "Минерална вата 10 см", "Хидроизолация SBS 4 мм"] },
  { group: "Гипсокартон", prefix: "GK", names: ["Гипсокартон 12,5 мм", "Профил CW 50", "Профил UW 50", "Шпакловка 20 кг"] },
  { group: "Плочки", prefix: "PL", names: ["Гранитогрес 60×60", "Фаянс 25×40", "Теракота 33×33"] },
  { group: "Дървен материал", prefix: "DM", names: ["Дъска иглолистна 25 мм", "Греда 10×10", "OSB 18 мм"] },
];
const COMPANY_A = ["Строй", "Монолит", "Градеж", "Бетон", "Конструкт", "Хоризонт", "Арка", "Основа", "Фасада", "Покрив", "Еко", "Триада", "Балкан", "Родопи", "Витоша", "Тракия", "Мега", "Профи"];
const COMPANY_B = ["Инвест", "Билд", "Груп", "Инженеринг", "Холдинг", "Проект", "Строй"];
const SUFFIX = ["ООД", "ЕООД", "АД"];
const PROJECT_KIND = ["Жилищна сграда", "Офис сграда", "Склад", "Хотел", "Еднофамилна къща", "Търговски център", "Училище — ремонт"];
const PHASES = ["Проектиране", "Груб строеж", "Довършителни работи"];
const toBg = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

/**
 * A building-materials distributor with four depots. A local ERP (customers with
 * credit limits, items, invoices, payments, deliveries, dates as dd.mm.yyyy) and
 * the sales team's Excel sheet of construction projects, whose contractors are
 * typed by hand. Quality problems: missing and mistyped ЕИК, a customer entered
 * twice under two codes, contractors who are not customers yet, late deliveries.
 */
export function generateBuild(today = DATASET_TODAY): Dataset {
  const rng = new Rng(41_017);
  const build: BuildTruth = { orgs: [], invoices: [], projects: [], deliveries: [] };
  const truth: Truth = { today, orgs: [], visits: [], products: [], machines: [], service: [], sales: [], deals: [], pos: [], rebates: [], invoices: [], payments: [], build };
  const settlements = table("reference", "settlements", "ЕКАТТЕ (извадка)");
  const customers = table("erp", "customers", "ERP · Клиенти");
  const items = table("erp", "items", "ERP · Артикули");
  const invoices = table("erp", "invoices", "ERP · Фактури");
  const payments = table("erp", "payments", "ERP · Плащания");
  const deliveries = table("erp", "deliveries", "ERP · Доставки");
  const projects = table("register", "projects", "Excel · Обекти (търговски отдел)");
  const matches = table("register", "paymentMatches", "Регистър · постъпления");

  for (const [name, postcode, region] of SETTLEMENTS_BUILD) settlements.records.push({ id: name, fields: { name, postcode, region } });
  const itemCodes: string[] = [];
  for (const g of BUILD_GROUPS) {
    g.names.forEach((name, i) => {
      const code = `${g.prefix}-${pad(i + 1, 3)}`;
      itemCodes.push(code);
      items.records.push({ id: code, fields: { code, name, group: g.group, unit: g.group === "Цимент" ? "чувал" : "бр.", price: rng.int(3, 90) } });
      truth.products.push({ sku: code, name, category: g.prefix });
    });
  }

  // Customers. One company is entered twice (same ЕИК, a second code): identity merges it.
  const orgs: { code: string; name: string; city: string; eik: string | null }[] = [];
  const usedNames = new Set<string>();
  // Names are unique without the legal form, so only the deliberate duplicate looks like one.
  const uniqueName = (b: readonly string[]): string => {
    for (let tries = 0; tries < 10_000; tries++) {
      const stem = `${rng.pick(COMPANY_A)} ${rng.pick(b)}`;
      if (usedNames.has(stem)) continue;
      usedNames.add(stem);
      return `${stem} ${rng.pick(SUFFIX)}`;
    }
    throw new Error("generator: ran out of company names");
  };
  while (orgs.length < 150) {
    const name = uniqueName([...COMPANY_B, "Монтаж", "Бау", "Системс", "Консулт"]);
    const code = `C${10_001 + orgs.length}`;
    const [city = "София"] = rng.pick(SETTLEMENTS_BUILD);
    const eik = makeEik(rng);
    const r = rng.next();
    const eikField = r < 0.08 ? "" : r < 0.11 ? `${eik.slice(0, 8)}${(Number(eik.slice(8)) + 1) % 10}` : rng.chance(0.5) ? `BG${eik}` : eik;
    const validEik = r < 0.11 ? null : eik;
    const creditLimitEur = rng.pick([5_000, 10_000, 20_000, 30_000, 50_000]);
    orgs.push({ code, name, city, eik: validEik });
    customers.records.push({ id: code, fields: { code, name, eik: eikField, city, creditLimit: creditLimitEur, paymentTerms: rng.pick([0, 15, 30, 45, 60]), salesperson: `${rng.pick(FIRST)} ${rng.pick(LAST)}` } });
    build.orgs.push({ code, name, eik: validEik, creditLimitEur });
  }
  const twin = orgs.find((o) => o.eik !== null);
  if (twin !== undefined) {
    customers.records.push({ id: "C19001", fields: { code: "C19001", name: twin.name.replace(/ (ООД|ЕООД|АД)$/, " - $1"), eik: twin.eik ?? "", city: twin.city, creditLimit: 5_000, paymentTerms: 0, salesperson: "" } });
  }
  const codeOf = (i: number) => (twin !== undefined && orgs[i]?.code === twin.code && rng.chance(0.3) ? "C19001" : (orgs[i]?.code ?? "C10001"));
  const canonical = (code: string) => (code === "C19001" && twin !== undefined ? twin.code : code);

  // Invoices: about a fifth still open, some of those overdue.
  for (let i = 0; i < 1_200; i++) {
    const oi = rng.int(0, orgs.length - 1);
    const code = codeOf(oi);
    const issued = addDays(today, -rng.int(0, 300));
    const dueOn = addDays(issued, rng.pick([15, 30, 45, 60]));
    const r = rng.next();
    const status = r < 0.03 ? "Анулирана" : dueOn > today ? (rng.chance(0.7) ? "Неплатена" : "Платена") : rng.chance(0.12) ? "Неплатена" : "Платена";
    const invoiceNo = `F${pad(2_000_000 + i, 10)}`;
    const amountEur = rng.int(200, 18_000);
    invoices.records.push({ id: invoiceNo, fields: { number: invoiceNo, customer: code, date: toBg(issued), due: toBg(dueOn), amount: amountEur, status } });
    build.invoices.push({ invoiceNo, code: canonical(code), open: status === "Неплатена", dueOn, amountEur });
    truth.invoices.push({ invoiceNo, status: status === "Неплатена" ? "open" : status === "Платена" ? "paid" : "cancelled", dueOn, orgName: orgs[oi]?.name ?? "", matched: false });
  }
  // Payments for some paid invoices; a third already matched in the register.
  const paid = build.invoices.filter((x) => !x.open).slice(0, 400);
  paid.forEach((inv, i) => {
    const org = orgs.find((o) => o.code === inv.code);
    const paymentId = `BS-${pad(i + 1, 6)}`;
    payments.records.push({ id: paymentId, fields: { id: paymentId, date: toBg(addDays(inv.dueOn, -rng.int(0, 10))), amount: inv.amountEur, payerName: (org?.name ?? "").toUpperCase(), payerEik: org?.eik ?? "", reference: `Плащане по ф-ра ${inv.invoiceNo}` } });
    const matched = i % 3 === 0;
    if (matched) matches.records.push({ id: `row${pad(i, 5)}`, fields: { paymentId, invoiceNo: inv.invoiceNo, matchedBy: "Росица Енчева", matchedOn: today, note: "", idempotencyKey: `seed-${paymentId}` } });
    truth.payments.push({ paymentId, matched });
  });

  // Deliveries over the last year. About one in six is late; a few promised ones are still open.
  for (let i = 0; i < 1_500; i++) {
    const oi = rng.int(0, orgs.length - 1);
    const org = orgs[oi];
    if (org === undefined) continue;
    // A third of the customers bought nothing in the last 150 days: they are the ones that drift away.
    const quiet = oi % 3 === 0;
    const promisedOn = addDays(today, quiet ? -rng.int(150, 365) : -rng.int(-10, 365));
    const late = rng.chance(0.17);
    const delay = late ? rng.int(1, 6) : 0;
    const deliveredOn = addDays(promisedOn, delay) > today ? null : addDays(promisedOn, delay);
    const deliveryNo = `DL-${pad(50_000 + i, 6)}`;
    const depot = DEPOT_OF.get(org.city) ?? "София";
    deliveries.records.push({ id: deliveryNo, fields: { number: deliveryNo, customer: codeOf(oi), depot, item: rng.pick(itemCodes), promised: toBg(promisedOn), delivered: deliveredOn === null ? "" : toBg(deliveredOn) } });
    build.deliveries.push({ deliveryNo, code: canonical(codeOf(oi)), depot, promisedOn, deliveredOn });
  }

  // The sales team's sheet of construction projects. 15% of contractors are not customers yet.
  for (let i = 0; i < 140; i++) {
    const prospect = rng.chance(0.15);
    const org = prospect ? undefined : rng.pick(orgs);
    const contractor = org?.name ?? uniqueName(["Девелопмънт", "Имоти", "Терем", "Резиденс", "Парк"]);
    const startOn = addDays(today, rng.int(-200, 120));
    const name = `${rng.pick(PROJECT_KIND)}, ${org?.city ?? rng.pick(SETTLEMENTS_BUILD)[0]} — ${pad(i + 1, 3)}`;
    projects.records.push({ id: `r${pad(i + 2, 3)}`, fields: { "Обект": name, "Изпълнител": contractor, "Град": org?.city ?? "", "Начало": toExcel(startOn), "Фаза": rng.pick(PHASES), "Прогноза EUR": rng.int(5, 400) * 1000 } });
    build.projects.push({ name, contractorCode: org?.code ?? null, startOn });
  }
  return { customerId: "cust_build", scale: 1, tables: [settlements, customers, items, invoices, payments, deliveries, projects, matches], truth };
}
