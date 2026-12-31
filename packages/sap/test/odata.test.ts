import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DirectoryFileStore, type ListOptions, type SourcePage, type SourceRecord } from "@platform/records";
import { writeExtractDrop } from "@platform/records/testing";
import { DELTA_OVERLAP_MS, sapExtractReader, SapODataReader, type SapODataConfig, type SapODataReaderOptions } from "../src/index.js";
import { FakeSapOData } from "../src/testing.js";
import { bindings, catalog, syntheticExtractRows } from "./fixtures.js";

let sap: FakeSapOData;
beforeAll(async () => {
  sap = await new FakeSapOData().start();
});
afterAll(async () => {
  await sap.close();
});
beforeEach(() => {
  sap.requests.length = 0;
  sap.serverPaging = false;
  sap.auth = undefined;
  sap.delay("A_BusinessPartner", 0);
});

const NOW = new Date("2026-12-16T12:00:00Z");

/** Example dealer customizing: machine sales are order type ZMA with material group MACH; the owner is partner function ZO. */
const dealerConfig = (): SapODataConfig => ({
  baseUrl: sap.baseUrl,
  client: "100",
  salesOrg: "1000",
  overrides: {
    sale: { filter: "SalesOrderType eq 'ZMA'", itemWhere: { path: "to_Item/MaterialGroup", in: ["MACH"] } },
    machine: { fields: { ownerCustomerNo: "to_Partner/[PartnerFunction=ZO]/Partner" } },
  },
});

const reader = (opts: Partial<SapODataReaderOptions> = {}) =>
  new SapODataReader({ config: dealerConfig(), catalog, bindings, retryDelaysMs: [0, 0, 0], now: () => NOW, ...opts });

const withConfig = (change: Partial<SapODataConfig>, opts: Partial<SapODataReaderOptions> = {}) => reader({ config: { ...dealerConfig(), ...change }, ...opts });

async function listAll(r: SapODataReader, entity: string, since?: string) {
  const records: SourceRecord[] = [];
  const pages: SourcePage[] = [];
  let page: string | undefined;
  do {
    const opts: ListOptions = {};
    if (page !== undefined) opts.page = page;
    if (since !== undefined) opts.since = since;
    const p = await r.list(entity, opts);
    pages.push(p);
    records.push(...p.records);
    page = p.next;
  } while (page !== undefined);
  return { records, pages };
}

const lastParams = () => {
  const last = sap.requests.at(-1);
  if (last === undefined) throw new Error("no request");
  return last.params;
};

describe("sap-odata adapter (SPEC-03)", () => {
  it("lists business partners with a customer role, selecting only mapped properties", async () => {
    const page = await reader().list("customer");
    expect(page.complete).toBe(true);
    expect(page.records.map((c) => c.key)).toEqual(["100001", "100002", "100003", "100004"]);
    expect(page.records[0]?.fields).toEqual({
      customerNo: "100001",
      name: "Агро Харманли ЕООД",
      taxId: "123456789",
      vatId: "BG123456789",
      street: "ул. Възраждане",
      houseNo: "12",
      postcode: "6450",
      city: "Харманли",
      country: "BG",
      blocked: false,
      deleted: false,
      changedAt: "2026-11-02",
    });
    const p = lastParams();
    expect(p.get("$select")?.split(",").sort()).toEqual(
      [
        "BusinessPartnerFullName",
        "BusinessPartnerIsBlocked",
        "Customer",
        "LastChangeDate",
        "to_BusinessPartnerAddress/CityName",
        "to_BusinessPartnerAddress/Country",
        "to_BusinessPartnerAddress/HouseNumber",
        "to_BusinessPartnerAddress/PostalCode",
        "to_BusinessPartnerAddress/StreetName",
        "to_Customer/DeletionIndicator",
        "to_Customer/TaxNumber1",
        "to_Customer/VATRegistration",
      ].sort(),
    );
    expect(p.get("$expand")?.split(",").sort()).toEqual(["to_BusinessPartnerAddress", "to_Customer"]);
    expect(p.get("$filter")).toBe("Customer ne ''");
    expect(p.get("$orderby")).toBe("Customer");
    expect(p.get("sap-client")).toBe("100");
  });

  it("pages with $skip, and with server-driven __next links", async () => {
    const bySkip = await listAll(reader({ pageSize: 2 }), "customer");
    expect(bySkip.pages.map((p) => p.complete)).toEqual([false, false, true]);
    expect(bySkip.records).toHaveLength(4);
    expect(sap.requests.map((r) => r.params.get("$skip"))).toEqual(["0", "2", "4"]);

    sap.requests.length = 0;
    sap.serverPaging = true;
    const byNext = await listAll(reader({ pageSize: 3 }), "customer");
    expect(byNext.records.map((c) => c.key)).toEqual(["100001", "100002", "100003", "100004"]);
    expect(byNext.pages.at(-1)?.complete).toBe(true);
    expect(sap.requests[1]?.params.get("$skiptoken")).toBe("3");
  });

  it("reads machine sales only: one record per machine item, in the connection's sales organization", async () => {
    const { records } = await listAll(reader(), "sale");
    expect(records.map((s) => s.key)).toEqual(["1000/10", "1001/10"]);
    expect(records[0]?.fields).toMatchObject({ documentType: "ZMA", salesOrg: "1000", date: "2026-03-10", customerNo: "100001", material: "QUADRANT-4200", serialNo: null, changedAt: "2026-03-12T08:30:00.000Z" });
    const p = lastParams();
    expect(p.get("$filter")).toBe("(SalesOrderType eq 'ZMA') and (SalesOrganization eq '1000')");
    expect(p.get("$select")).not.toMatch(/Amount/);
    expect(p.get("$select")).toContain("to_Item/MaterialGroup");
  });

  it("will not read sales without the selection the pack requires", () => {
    expect(() => new SapODataReader({ config: { baseUrl: sap.baseUrl }, catalog, bindings })).toThrow(/SAP sale binding: set the machine-sale filter/);
  });

  it("refuses bindings for another catalog and overrides for unbound entities", () => {
    expect(() => new SapODataReader({ config: { baseUrl: sap.baseUrl }, catalog, bindings: { catalog: "other/sap", bindings: {} } })).toThrow(/are for other\/sap/);
    expect(() => withConfig({ overrides: { invoice: { filter: "x eq 'y'" } } })).toThrow(/Override for invoice/);
  });

  it("resolves the owner through a partner function", async () => {
    const { records } = await listAll(reader(), "machine");
    expect(records.map((m) => [m.key, m.fields.ownerCustomerNo])).toEqual([
      ["QUADRANT-4200/C4200-0001", "100001"],
      ["ARION-660/660123", "100004"],
    ]);
    const p = lastParams();
    expect(p.get("$select")?.split(",")).toEqual(expect.arrayContaining(["to_Partner/PartnerFunction", "to_Partner/Partner"]));
    expect(p.get("$select")).not.toMatch(/AcquisitionValue/);
  });

  it("reads service orders and drops SAP's open-ended dates", async () => {
    const { records } = await listAll(reader(), "serviceOrder");
    expect(records[1]?.fields).toMatchObject({ orderNo: "4000002", orderType: "SM02", equipmentNo: "10000002", startDate: "2026-12-10", endDate: null });
  });

  it("lists changes since a cursor, never as complete, with an overlap for clock skew", async () => {
    const page = await reader().list("customer", { since: "2026-12-10T08:00:00Z" });
    expect(page.records.map((c) => c.key)).toEqual(["100004"]);
    expect(page.complete).toBe(false);
    expect(page.cursor).toBe(new Date(NOW.getTime() - DELTA_OVERLAP_MS).toISOString());
    expect(lastParams().get("$filter")).toBe("(Customer ne '') and (LastChangeDate ge datetime'2026-12-10T00:00:00')");

    await reader().list("sale", { since: "2026-12-15T09:00:00Z" });
    expect(lastParams().get("$filter")).toContain("LastChangeDateTime ge datetimeoffset'2026-12-15T09:00:00Z'");
  });

  it("gives the same version as the extract for the same customer", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sap-extract-"));
    try {
      await writeExtractDrop(dir, catalog, syntheticExtractRows());
      const fromExtract = await sapExtractReader({ catalog, store: new DirectoryFileStore(dir) }).get("customer", ["100001"]);
      const fromOData = await reader().get("customer", ["100001"]);
      expect(fromOData[0]?.version).toBeDefined();
      expect(fromOData[0]?.version).toBe(fromExtract[0]?.version);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("refuses a binding override that maps a forbidden field", () => {
    expect(() => withConfig({ overrides: { sale: { filter: "SalesOrderType eq 'ZMA'", fields: { status: "to_Item/NetAmount" } } } })).toThrow(/must not read/);
  });
});

describe("sap-odata errors", () => {
  it("maps 401 and 403 to denied, naming the service", async () => {
    sap.failNext("A_BusinessPartner", 401);
    await expect(reader().list("customer")).rejects.toMatchObject({ kind: "denied", message: expect.stringMatching(/did not accept the credentials/) });
    sap.failNext("A_BusinessPartner", 403);
    await expect(reader().list("customer")).rejects.toMatchObject({ kind: "denied", message: expect.stringMatching(/lacks authorization for API_BUSINESS_PARTNER \(FAKE\/403: Injected 403\)/) });
  });

  it("checks basic credentials", async () => {
    sap.auth = { username: "RELENTIX_READ", password: "secret" };
    await expect(reader({ auth: { username: "RELENTIX_READ", password: "wrong" } }).list("customer")).rejects.toMatchObject({ kind: "denied" });
    const ok = await reader({ auth: { username: "RELENTIX_READ", password: "secret" } }).list("customer");
    expect(ok.records).toHaveLength(4);
  });

  it("maps 404 to an inactive service, which the customer has to fix", async () => {
    const r = withConfig({ overrides: { sale: { filter: "SalesOrderType eq 'ZMA'" }, serviceOrder: { service: "/sap/opu/odata/sap/API_SERVICE_ORDER_SRV", entitySet: "A_ServiceOrder" } } });
    await expect(r.list("serviceOrder")).rejects.toMatchObject({ kind: "invalid_input", message: expect.stringMatching(/API_SERVICE_ORDER_SRV or entity set A_ServiceOrder is not active/) });
  });

  it("retries 503 and succeeds, and gives up after three retries", async () => {
    sap.failNext("A_BusinessPartner", 503, 503);
    const page = await reader().list("customer");
    expect(page.records).toHaveLength(4);
    expect(sap.requests).toHaveLength(3);

    sap.requests.length = 0;
    sap.failNext("A_BusinessPartner", 503, 503, 503, 503);
    await expect(reader().list("customer")).rejects.toMatchObject({ kind: "unavailable" });
    expect(sap.requests).toHaveLength(4);
  });

  it("maps a timeout to unavailable", async () => {
    sap.delay("A_BusinessPartner", 300);
    await expect(reader({ timeoutMs: 50, retryDelaysMs: [] }).list("customer")).rejects.toMatchObject({ kind: "unavailable", message: expect.stringMatching(/timed out/) });
  });

  it("does not retry a rejected request", async () => {
    sap.failNext("A_BusinessPartner", 400);
    await expect(reader().list("customer")).rejects.toMatchObject({ kind: "invalid_input", message: expect.stringMatching(/run the connection check/) });
    expect(sap.requests).toHaveLength(1);
  });
});

describe("sap-odata spec and check", () => {
  it("describes its configuration as JSON Schema", () => {
    expect(reader().spec()).toMatchObject({ adapter: "sap-odata", config: { type: "object", required: ["baseUrl"], properties: { client: { pattern: String.raw`^\d{3}$` } } } });
  });

  it("passes when every bound entity answers, reading one row each", async () => {
    expect(await reader().check()).toEqual({
      ok: true,
      entities: ["customer", "sale", "machine", "serviceOrder"].map((entity) => ({ entity, ok: true })),
    });
    expect(sap.requests.map((r) => r.params.get("$top"))).toEqual(["1", "1", "1", "1"]);
  });

  it("names the entity and who has to act when one fails", async () => {
    sap.failNext("Equipment", 403);
    sap.failNext("MaintenanceOrder", 503, 503, 503, 503);
    const report = await reader().check();
    expect(report.ok).toBe(false);
    expect(report.entities).toEqual([
      { entity: "customer", ok: true },
      { entity: "sale", ok: true },
      { entity: "machine", ok: false, failure: "config", message: expect.stringMatching(/lacks authorization for API_EQUIPMENT/) },
      { entity: "serviceOrder", ok: false, failure: "system", message: expect.stringMatching(/unavailable/) },
    ]);
  });
});
