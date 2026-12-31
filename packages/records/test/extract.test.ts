import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CsvExtractReader, DirectoryFileStore, parseCsv, type CsvExtractReaderOptions, type SourcePage, type SourceRecord } from "../src/index.js";
import { writeExtractDrop } from "../src/testing.js";
import { testCatalog, testRows } from "./fixtures.js";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "csv-extract-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const reader = (opts: Partial<CsvExtractReaderOptions> = {}) => new CsvExtractReader({ catalog: testCatalog, store: new DirectoryFileStore(dir), ...opts });
const drop = (opts: Parameters<typeof writeExtractDrop>[3] = {}) => writeExtractDrop(dir, testCatalog, testRows, opts);

async function listAll(r: CsvExtractReader, entity: string) {
  const records: SourceRecord[] = [];
  const pages: SourcePage[] = [];
  let page: string | undefined;
  do {
    const p = await r.list(entity, page === undefined ? {} : { page });
    pages.push(p);
    records.push(...p.records);
    page = p.next;
  } while (page !== undefined);
  return { records, pages };
}

describe("CSV", () => {
  it("parses quotes, escaped quotes, delimiters and line breaks inside cells, CRLF and a BOM", () => {
    expect(parseCsv('﻿a;b\r\n"x;1";"say ""hi"""\r\n"multi\nline";\r\n', ";")).toEqual([
      { line: 1, cells: ["a", "b"] },
      { line: 2, cells: ["x;1", 'say "hi"'] },
      { line: 3, cells: ["multi\nline", ""] },
    ]);
  });

  it("refuses an unclosed quote", () => {
    expect(() => parseCsv('a\n"open\n')).toThrow(/unclosed quote/);
  });
});

describe("csv-extract adapter (SPEC-02)", () => {
  it("lists every catalog entity of a drop as a full listing", async () => {
    await drop();
    const parties = await reader().list("party");
    expect(parties).toMatchObject({ complete: true, cursor: "2026-12-16T05:40:00Z", asOf: "2026-12-16T05:40:00Z", rejected: [] });
    expect(parties.records.map((p) => p.key)).toEqual(["P1", "P2", "P3", "P4"]);
    expect(parties.records[2]?.fields).toMatchObject({ name: 'Gamma, "Co"', active: true, changedAt: null });
    const lines = await reader().list("orderLine");
    expect(lines.records.map((l) => [l.key, l.fields.date])).toEqual([
      ["O1/10", "2026-03-10"],
      ["O1/20", "2026-03-10"],
    ]);
  });

  it("pages through a drop and marks only the last page complete", async () => {
    await drop();
    const { records, pages } = await listAll(reader({ pageSize: 3 }), "party");
    expect(pages.map((p) => p.complete)).toEqual([false, true]);
    expect(records).toHaveLength(4);
  });

  it("describes, gets by key, and has a spec", async () => {
    await drop();
    const r = reader();
    expect((await r.describe()).entities.map((e) => e.entity)).toEqual(["party", "orderLine"]);
    expect((await r.get("party", ["P4", "nope"])).map((p) => p.fields.name)).toEqual(["Delta"]);
    expect(r.spec()).toMatchObject({ adapter: "csv-extract", config: { type: "object", properties: { delimiter: { enum: [",", ";"] } } } });
  });

  it("is not ready without a manifest", async () => {
    await expect(reader().list("party")).rejects.toMatchObject({ kind: "unavailable", message: expect.stringMatching(/not ready/) });
  });

  it("refuses a file that does not match the manifest", async () => {
    await drop();
    await writeFile(join(dir, "party.csv"), "partyNo,name\r\nP9,Changed after the manifest\r\n");
    await expect(reader().list("party")).rejects.toMatchObject({ kind: "unavailable", message: expect.stringMatching(/does not match the manifest/) });
  });

  it("refuses a row count that differs from the manifest", async () => {
    await drop();
    const text = (await readFile(join(dir, "manifest.json"), "utf8")).replace(/"rows": 4/, '"rows": 5');
    await writeFile(join(dir, "manifest.json"), text);
    await expect(reader().list("party")).rejects.toMatchObject({ kind: "unavailable", message: expect.stringMatching(/has 4 rows, the manifest says 5/) });
  });

  it("refuses, not trims, a file with a column outside the catalog", async () => {
    await drop({ files: { orderLine: "orderNo,lineNo,netValue\r\nO1,10,125000.00\r\n" } });
    await expect(reader().list("orderLine")).rejects.toMatchObject({ kind: "invalid_input", message: expect.stringMatching(/outside the catalog: netValue/) });
  });

  it("reads ';' files with the export's own column names mapped to the catalog", async () => {
    await drop({ delimiter: ";", files: { party: '﻿KUNNR;NAME1;ORT01\r\nP9;"Ферма ""Слънце""; клон 2";"Стара\nЗагора"\r\n' } });
    const page = await reader({ config: { delimiter: ";", columns: { KUNNR: "partyNo", NAME1: "name", ORT01: "city" } } }).list("party");
    expect(page.records[0]?.fields).toMatchObject({ partyNo: "P9", name: 'Ферма "Слънце"; клон 2', city: "Стара\nЗагора", active: false });
  });

  it("quarantines bad rows with their line and reads the rest", async () => {
    await drop({ files: { orderLine: "orderNo,lineNo,date\r\nO1,10,20261201\r\nO1,20,2026/13/01\r\nO1,30,too,many\r\n" } });
    const page = await reader().list("orderLine");
    expect(page.records.map((r) => r.key)).toEqual(["O1/10"]);
    expect(page.rejected).toEqual([
      { entity: "orderLine", key: "O1/20", at: "line 3", reason: expect.stringMatching(/^date:/) },
      { entity: "orderLine", key: null, at: "line 4", reason: "expected 3 cells, found 4" },
    ]);
  });

  it("refuses a page token from an older drop", async () => {
    await drop();
    const first = await reader({ pageSize: 2 }).list("party");
    await drop({ createdAt: "2026-12-17T05:40:00Z" });
    await expect(reader({ pageSize: 2 }).list("party", { page: first.next ?? "" })).rejects.toMatchObject({ kind: "invalid_input", message: expect.stringMatching(/changed during the listing/) });
  });
});

describe("csv-extract check", () => {
  it("passes for a complete drop", async () => {
    await drop();
    expect(await reader().check()).toEqual({ ok: true, entities: [{ entity: "party", ok: true }, { entity: "orderLine", ok: true }] });
  });

  it("reports a missing drop as a system failure and a bad column as a config failure", async () => {
    expect(await reader().check()).toMatchObject({ ok: false, entities: [{ entity: "party", failure: "system" }, { entity: "orderLine", failure: "system" }] });
    await drop({ files: { orderLine: "orderNo,netValue\r\nO1,1\r\n" } });
    expect(await reader().check()).toMatchObject({
      ok: false,
      entities: [
        { entity: "party", ok: true },
        { entity: "orderLine", ok: false, failure: "config", message: expect.stringMatching(/netValue/) },
      ],
    });
  });
});
