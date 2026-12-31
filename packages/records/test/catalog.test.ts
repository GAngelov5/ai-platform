import { describe, expect, it } from "vitest";
import { buildRecord, compileCatalog, normDate, normFlag, normStamp } from "../src/index.js";
import { testCatalog } from "./fixtures.js";

const base = { catalog: "test/x", version: 1 };

describe("entity catalogs (SPEC-01)", () => {
  it("compiles entities, fields and keys from data", () => {
    expect(testCatalog.entityNames).toEqual(["party", "orderLine"]);
    expect(testCatalog.entity("orderLine").key).toEqual(["orderNo", "lineNo"]);
    expect(testCatalog.entity("party").fields.map((f) => f.name)).toEqual(["partyNo", "name", "city", "country", "active", "changedAt"]);
    expect(() => testCatalog.entity("invoice")).toThrow(/has no entity invoice/);
  });

  it("refuses a key field that is missing or optional", () => {
    expect(() => compileCatalog({ ...base, entities: { a: { key: ["id"], fields: { other: { kind: "text" } } } } })).toThrow(/key field a.id is not a field/);
    expect(() => compileCatalog({ ...base, entities: { a: { key: ["id"], fields: { id: { kind: "id" } } } } })).toThrow(/must be required/);
  });

  it("refuses a field the platform must not hold, and an unknown kind", () => {
    expect(() => compileCatalog({ ...base, entities: { a: { key: ["id"], fields: { id: { kind: "id", required: true }, netPrice: { kind: "text" } } } } })).toThrow(/a.netPrice is a field the platform must not hold/);
    expect(() => compileCatalog({ ...base, entities: { a: { key: ["id"], fields: { id: { kind: "money", required: true } } } } })).toThrow(/Invalid entity catalog/);
  });
});

describe("default normalizers", () => {
  it.each([
    ["2026-12-16", "2026-12-16"],
    ["20261216", "2026-12-16"],
    ["16.12.2026", "2026-12-16"],
    ["2026-12-16T10:00:00", "2026-12-16"],
    ["", null],
    ["2026/12/16", "2026/12/16"],
  ])("date %j → %j", (input, expected) => {
    expect(normDate(input)).toBe(expected);
  });

  it("keeps date-times and assumes UTC without a zone", () => {
    expect(normStamp("2026-12-16T10:20:00")).toBe("2026-12-16T10:20:00Z");
    expect(normStamp("2026-12-16T10:20:00+02:00")).toBe("2026-12-16T10:20:00+02:00");
    expect(normStamp("20261216")).toBe("2026-12-16");
  });

  it.each([
    ["X", true],
    [true, true],
    ["", false],
    [null, false],
    ["maybe", "maybe"],
  ])("flag %j → %j", (input, expected) => {
    expect(normFlag(input)).toBe(expected);
  });
});

describe("records", () => {
  const party = testCatalog.entity("party");
  const line = testCatalog.entity("orderLine");

  it("normalizes, validates and versions a record", () => {
    const r = buildRecord(party, { partyNo: " P1 ", name: "Alpha", country: "bg", active: "X" });
    expect(r).toMatchObject({ ok: true, record: { entity: "party", key: "P1", fields: { partyNo: "P1", name: "Alpha", city: null, country: "BG", active: true, changedAt: null } } });
    expect(r.ok && r.record.version).toMatch(/^std1:[a-f0-9]{64}$/);
  });

  it("joins composite keys", () => {
    const r = buildRecord(line, { orderNo: "O1", lineNo: "10", date: "20260310" });
    expect(r.ok && r.record.key).toBe("O1/10");
  });

  it("gives the same version for the same values in different formats", () => {
    const a = buildRecord(line, { orderNo: "O1", lineNo: "10", date: "20260310" });
    const b = buildRecord(line, { orderNo: "O1", lineNo: "10", date: "10.03.2026" });
    expect(a.ok && b.ok && a.record.version === b.record.version).toBe(true);
  });

  it("rejects a record without a key and one with a bad date", () => {
    expect(buildRecord(party, { name: "No number" })).toMatchObject({ ok: false, key: null });
    const bad = buildRecord(line, { orderNo: "O1", lineNo: "10", date: "2026/12/16" });
    expect(bad).toMatchObject({ ok: false, key: "O1/10" });
    expect(!bad.ok && bad.reason).toMatch(/^date:/);
  });

  it("refuses a field outside the catalog", () => {
    expect(() => buildRecord(line, { orderNo: "O1", netValue: "100" })).toThrow(/netValue is not a field of orderLine/);
  });
});
