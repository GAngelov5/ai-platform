import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DirectoryFileStore } from "@platform/records";
import { writeExtractDrop } from "@platform/records/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sapExtractReader } from "../src/index.js";
import { catalog, syntheticExtractRows } from "./fixtures.js";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "sap-extract-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("SAP extract with the machinery-dealer catalog", () => {
  it("applies SAP's conventions: ALPHA-out keys, DATS dates, open-ended dates as null", async () => {
    await writeExtractDrop(dir, catalog, syntheticExtractRows());
    const r = sapExtractReader({ catalog, store: new DirectoryFileStore(dir) });
    expect((await r.list("customer")).records.map((c) => c.key)).toEqual(["100001", "100002", "100003", "100004"]);
    expect((await r.list("sale")).records.map((s) => [s.key, s.fields.serialNo])).toEqual([
      ["1000/10", "C4200-0001"],
      ["1001/10", null],
      ["1003/10", null],
    ]);
    expect((await r.list("machine")).records.map((m) => m.key)).toEqual(["QUADRANT-4200/C4200-0001", "ARION-660/660123"]);
    expect((await r.list("serviceOrder")).records[1]?.fields).toMatchObject({ orderNo: "4000002", startDate: "2026-12-10", endDate: null });
    expect((await r.check()).ok).toBe(true);
  });
});
