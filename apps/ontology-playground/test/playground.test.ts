import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { ActionRefused, approve, gapCheck, propose, suggestMatches, tamper } from "../src/actions.js";
import { runEvals } from "../src/competency.js";
import { evaluate } from "../src/expr.js";
import type { Json } from "../src/expr.js";
import { generateAgro, generateBuild, generateFert } from "../src/generator.js";
import type { Dataset } from "../src/generator.js";
import { SchemaLoadError, loadCustomer, parseYaml } from "../src/loader.js";
import { CustomerSchemaFileSchema } from "../src/metamodel.js";
import { coverageOf, draftExtension, loadOnboarding, needsOf, profileSources, questionsOf, stageFiles } from "../src/onboarding.js";
import type { CustomerConfig, FileSource } from "../src/loader.js";
import { ObjectSetSchema, QueryRefused, runObjectSet, runSearch, viewerOf } from "../src/query.js";
import { ensureTenant, openStore, withTenant } from "../src/store.js";
import type { Db } from "../src/store.js";
import { extractInterests, productAliases, runSync } from "../src/sync.js";

const ROOT = join(import.meta.dirname, "..");
const disk: FileSource = { read: (p) => readFileSync(join(ROOT, p), "utf8") };
const ev = (src: string, fields: { [k: string]: Json } = {}) => evaluate(src, { vars: new Map<string, Json>([["fields", fields]]), valueMaps: { channel: { "На място": "field" } }, today: "2026-12-15" });

describe("expressions", () => {
  it("parses source formats", () => {
    expect(ev('excelSerialToDate(fields["Дата"])', { Дата: 46371 })).toBe("2026-12-15");
    expect(ev("sapDate(fields.d)", { d: "20261215" })).toBe("2026-12-15");
    expect(ev('splitRep("Пловдив / Иван Петров").name')).toBe("Иван Петров");
    expect(ev('parseSettlement("с. Брестник, обл. Пловдив")')).toBe("Брестник");
  });
  it("validates ЕИК check digits", () => {
    expect(ev('normalizeEik("BG 175074752")')).toBe("175074752");
    expect(ev('normalizeEik("175074753")')).toBeNull();
  });
  it("refuses an unmapped code instead of dropping it", () => {
    expect(() => ev('mapValue("channel", "Имейл")')).toThrow(/няма стойност/);
  });
});

describe("schema layering", () => {
  it("refuses a customer redefining a core property, with file and line", () => {
    const files: FileSource = {
      read: (p) => (p === "customers/agro/schema.yaml" ? disk.read(p).replace("      declaredStatus:", "      eik: { type: string }\n      declaredStatus:") : disk.read(p)),
    };
    try {
      loadCustomer(files, "customers/agro");
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(SchemaLoadError);
      expect(error instanceof SchemaLoadError ? error.problems[0]?.message : "").toMatch(/вече е дефинирано от core/);
    }
  });
  it("points YAML errors at a line", () => {
    const files: FileSource = { read: (p) => (p === "customers/agro/customer.yaml" ? disk.read(p).replace("syncOrder:", "syncOrder: [") : disk.read(p)) };
    expect(() => loadCustomer(files, "customers/agro")).toThrow(/customer\.yaml:\d+/);
  });
  it("refuses a crosswalk lookup into a source that does not map to the type", () => {
    const files: FileSource = {
      read: (p) => (p === "customers/agro/mappings.yaml" ? disk.read(p).replace("{ source: sap, entity: customer, sourceKey: 'fields", "{ source: sap, entity: vendor, sourceKey: 'fields") : disk.read(p)),
    };
    expect(() => loadCustomer(files, "customers/agro")).toThrow(/sap\/vendor към Organization/);
  });
  it("keeps system identifiers out of the core types", () => {
    const org = loadCustomer(disk, "customers/agro").schema.types.get("Organization");
    expect(org?.properties.has("eik")).toBe(true);
    expect(org?.properties.has("sapCustomerNo")).toBe(false);
  });
  it("keeps national and industry values out of core", () => {
    const agro = loadCustomer(disk, "customers/agro").schema;
    const fert = loadCustomer(disk, "customers/fert").schema;
    // Regions come from the bg pack, categories from each customer.
    expect(agro.codeLists.get("Region")).toHaveLength(28);
    expect(agro.codeLists.get("ProductCategory")).toContain("combine");
    expect(fert.codeLists.get("ProductCategory")).toEqual(["fertilizer", "seed", "crop-protection"]);
  });
  it("refuses write-back to SAP in the gap check", () => {
    const gaps = gapCheck(loadCustomer(disk, "customers/agro"));
    expect(gaps.find((g) => g.action === "confirmGoodsReceipt")?.status).toBe("refused");
    expect(gaps.filter((g) => g.status === "ok").map((g) => g.action)).toContain("matchPayment");
  });
});

describe("the interest extractor", () => {
  const aliases = productAliases([
    { pk: "t90", doc: { aliases: "Т-90|Т 90" } },
    { pk: "b420", doc: { aliases: "Б-420|Б 420" } },
  ]);
  const text = "Не търси трактор Т-90, но иска оферта за балировач Б-420.";
  it("fast reads one cue per sentence and gets the second product wrong", () => {
    expect(extractInterests(text, aliases, "fast").map((x) => x.level)).toEqual(["none", "none"]);
  });
  it("strong splits clauses", () => {
    expect(extractInterests(text, aliases, "strong").map((x) => [x.product, x.level])).toEqual([
      ["t90", "none"],
      ["b420", "high"],
    ]);
  });
});

describe("the ontology, end to end", () => {
  let db: Db;
  const configs = new Map<string, CustomerConfig>();
  const data = new Map<string, Dataset>();
  const agro = () => {
    const c = configs.get("cust_agro");
    const d = data.get("cust_agro");
    if (c === undefined || d === undefined) throw new Error("not booted");
    return { c, d };
  };

  beforeAll(async () => {
    db = await openStore();
    for (const [dir, d] of [
      ["customers/agro", generateAgro()],
      ["customers/fert", generateFert()],
      ["customers/build", generateBuild()],
    ] as const) {
      const c = loadCustomer(disk, dir);
      await ensureTenant(db, c.customer.id, c.schema);
      await runSync(db, c, d, { actor: "test", role: "strong" });
      configs.set(c.customer.id, c);
      data.set(c.customer.id, d);
    }
  }, 60_000);

  it("is idempotent: a second sync changes nothing", async () => {
    const { c, d } = agro();
    const r = await runSync(db, c, d, { actor: "test", role: "strong" });
    expect(r.events).toEqual({ created: 0, updated: 0, tombstoned: 0 });
  }, 30_000);

  it("answers every competency question with the strong extractor", async () => {
    const results = await runEvals(db, configs, data);
    expect(results.filter((r) => !r.pass).map((r) => `${r.id}: ${r.detail} P=${String(r.precision)} R=${String(r.recall)}`)).toEqual([]);
  }, 30_000);

  it("joins systems through the crosswalk of source keys", async () => {
    const { c, d } = agro();
    const rows = await withTenant(db, c.customer.id, async (tx) =>
      (
        await tx.query<{ source_key: string; pk: string; airtable: number; sales: number }>(`
          SELECT s.source_key, s.pk,
            (SELECT count(*)::int FROM ontology_source_records a WHERE a.pk = s.pk AND a.source = 'airtable') AS airtable,
            (SELECT count(*)::int FROM ontology_links l WHERE l.to_pk = s.pk AND l.link = 'to') AS sales
          FROM ontology_source_records s
          WHERE s.source = 'sap' AND s.entity = 'customer' AND s.state = 'active'`)
      ).rows,
    );
    // SAP and Airtable records of the same customer meet on one object, and SAP sales find it by SAP's key.
    expect(rows.filter((r) => r.airtable > 0).length).toBeGreaterThan(200);
    expect(rows.some((r) => r.sales > 0)).toBe(true);
    const one = rows.find((r) => r.sales > 0);
    if (one === undefined) throw new Error("no SAP customer with sales");
    // A person can still say "client 100154": search finds the object by any system's key.
    const found = await runSearch(db, c, viewerOf(c, "maria", d.truth.today), { text: one.source_key, type: "Organization" });
    expect(found.rows.map((r) => r.pk)).toContain(one.pk);
  });

  it("applies row rules and property visibility", async () => {
    const { c, d } = agro();
    const ivan = viewerOf(c, "ivan", d.truth.today);
    const burgas = await runObjectSet(db, c, ivan, { start: { type: "Visit", where: { branch: "Бургас" } } });
    expect(burgas.rows).toHaveLength(0);
    const elena = viewerOf(c, "elena", d.truth.today);
    const visits = await runObjectSet(db, c, elena, { start: { type: "Visit" }, limit: 3 });
    expect(visits.rows.every((r) => !("summary" in r.doc))).toBe(true);
    await expect(runObjectSet(db, c, elena, { start: { type: "Visit", where: { summary: { contains: "оферта" } } } })).rejects.toBeInstanceOf(QueryRefused);
    await expect(runObjectSet(db, c, viewerOf(c, "admin", d.truth.today), { start: { type: "Organization" } })).rejects.toBeInstanceOf(QueryRefused);
  });

  it("keeps tenants apart in Postgres, not only in the app", async () => {
    const n = await withTenant(db, "cust_agro", async (tx) => (await tx.query<{ n: number }>("SELECT count(*)::int AS n FROM ontology_objects WHERE customer_id = 'cust_fert'")).rows[0]?.n);
    expect(n).toBe(0);
    await expect(withTenant(db, "cust_agro", async (tx) => tx.query("DELETE FROM audit_log"))).rejects.toThrow();
  });

  it("writes back with an approved hash, reconciles a lost response, refuses a tampered proposal", async () => {
    const { c, d } = agro();
    const ivan = viewerOf(c, "ivan", d.truth.today);
    const org = (await runSearch(db, c, ivan, { text: "Златно зърно ООД", type: "Organization" })).rows[0]?.pk;
    expect(org).toBeDefined();
    const params = { organization: org ?? "", visitedOn: "2026-12-14", channel: "field", summary: "Иска оферта за Б-420." };
    const p = await propose(db, c, ivan, "recordVisit", params, d.truth.today);
    const ex = await approve(db, c, d, ivan, p.id, p.hash, "lost-response");
    expect(ex.proposal.state).toBe("succeeded");
    expect(ex.steps.map((s) => s.step)).toEqual(["approved", "write", "reconcile", "refresh"]);
    expect(ex.createdPk).toMatch(/^visit_/);

    const p2 = await propose(db, c, ivan, "recordVisit", params, d.truth.today);
    await tamper(db, c.customer.id, p2.id);
    await expect(approve(db, c, d, ivan, p2.id, p2.hash, "ok")).rejects.toBeInstanceOf(ActionRefused);
    await expect(propose(db, c, ivan, "recordVisit", { ...params, visitedOn: "2027-02-01" }, d.truth.today)).rejects.toThrow(/future/);
    await expect(propose(db, c, viewerOf(c, "stefan", d.truth.today), "confirmGoodsReceipt", {}, d.truth.today)).rejects.toThrow(/SAP/);
  }, 30_000);

  it("refreshes only what an action touched, and events name the changed properties", async () => {
    const { c, d } = agro();
    const petar = viewerOf(c, "petar", d.truth.today);
    const s = (await suggestMatches(db, c, petar)).find((x) => x.confidence === "high");
    expect(s).toBeDefined();
    if (s === undefined) return;
    const interests = async () => withTenant(db, c.customer.id, async (tx) => (await tx.query<{ h: string }>("SELECT string_agg(hash, ',' ORDER BY pk) AS h FROM ontology_objects WHERE type_id = 'Interest'")).rows[0]?.h);
    const before = await interests();
    const p = await propose(db, c, petar, "matchPayment", { payment: s.payment.pk, invoice: s.invoice.pk }, d.truth.today);
    await approve(db, c, d, petar, p.id, p.hash, "ok");
    expect(await interests()).toBe(before);
    const ev = await withTenant(db, c.customer.id, async (tx) => (await tx.query<{ changed: string[] }>("SELECT changed FROM ontology_events WHERE pk = $1 ORDER BY id DESC LIMIT 1", [s.invoice.pk])).rows[0]?.changed);
    expect(ev).toContain("matchedPayments");
  }, 30_000);
});

describe("onboarding a new business", () => {
  const dir = "customers/build";
  const at = (stage: "start" | "packs" | "model" | "mapped") => {
    const overlay = stageFiles(disk, dir, stage);
    return loadCustomer({ read: (p) => overlay.get(p) ?? disk.read(p) }, dir);
  };
  const coverage = (c: CustomerConfig) => {
    const qs = questionsOf(c, loadOnboarding(disk, dir), [], null);
    return qs.flatMap((q) => q.needs);
  };

  it("derives the model from the questions and shows what each layer provides", () => {
    const start = coverage(at("start"));
    const packs = coverage(at("packs"));
    const done = coverage(at("mapped"));
    const missing = (cs: typeof start) => new Set(cs.filter((c) => c.origin === null).map((c) => c.key));
    expect(missing(start).size).toBeGreaterThan(missing(packs).size);
    expect(missing(packs)).toContain("Delivery");
    expect(missing(packs)).not.toContain("Invoice.dueOn");
    expect(missing(done).size).toBe(0);
    expect(done.find((c) => c.key === "Invoice.dueOn")?.origin).toBe("finance");
    expect(done.find((c) => c.key === "Organization.lastDeliveryOn")?.derived).toBe(true);
  });

  it("keeps the blocked question out of the model and says why", () => {
    const qs = questionsOf(at("mapped"), loadOnboarding(disk, dir), [], null);
    const b4 = qs.find((q) => q.id === "B4");
    expect(b4?.status).toBe("blocked");
    expect(b4?.blocked?.en).toMatch(/metamodel/);
  });

  it("drafts a valid extension for what the packs do not have, with types from the conditions", () => {
    const c = at("packs");
    const needs = needsOf(ObjectSetSchema.parse({ start: { type: "Delivery", where: { promisedOn: { gte: "$today-30d" }, daysLate: { gt: 0 } } } }), c.schema);
    const missing = coverageOf(needs, c.schema).filter((x) => x.origin === null).map((x) => x.need);
    const draft = draftExtension("cust_build", missing, c.schema);
    const parsed = parseYaml("draft.yaml", draft, CustomerSchemaFileSchema);
    expect(parsed.types.Delivery?.properties.promisedOn?.type).toBe("date");
    expect(parsed.types.Delivery?.properties.daysLate?.type).toBe("number");
  });

  it("profiles the sources and finds the duplicate customer and the broken ЕИК", () => {
    const { findings, tables } = profileSources(generateBuild(), at("mapped"));
    const text = findings.map((f) => f.text.en).join("\n");
    expect(text).toMatch(/ \/ [^/]+ - (ООД|ЕООД|АД)\. Likely the same company twice/);
    expect(text).toMatch(/wrong check digit/);
    const customers = tables.find((t) => t.entity === "customers");
    expect(customers?.fields.find((f) => f.field === "code")?.keyCandidate).toBe(true);
    expect(customers?.fields.find((f) => f.field === "eik")?.usedBy).toContain("erp-customers");
  });
});
