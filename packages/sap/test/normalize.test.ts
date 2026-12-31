import { describe, expect, it } from "vitest";
import { alphaOut, sapDate, sapStamp } from "../src/index.js";

describe("SAP normalizers", () => {
  it.each([
    ["0000012345", "12345"],
    ["12345", "12345"],
    ["0000000000", "0"],
    ["C4200-0001", "C4200-0001"],
    ["  007A ", "007A"],
    ["", null],
    [null, null],
    [100001, "100001"],
  ])("ALPHA-out %j → %j", (input, expected) => {
    expect(alphaOut(input)).toBe(expected);
  });

  it.each([
    ["2026-12-16", "2026-12-16"],
    ["20261216", "2026-12-16"],
    ["16.12.2026", "2026-12-16"],
    ["/Date(1797379200000)/", "2026-12-16"],
    ["/Date(253402214400000)/", null],
    ["00000000", null],
    ["99991231", null],
    ["9999-12-31", null],
  ])("date %j → %j", (input, expected) => {
    expect(sapDate(input)).toBe(expected);
  });

  it("keeps OData date-times, and dates at UTC midnight as dates", () => {
    expect(sapStamp("/Date(1797416400000+0000)/")).toBe("2026-12-16T10:20:00.000Z");
    expect(sapStamp("/Date(1797379200000)/")).toBe("2026-12-16");
    expect(sapStamp("2026-12-16T10:20:00")).toBe("2026-12-16T10:20:00Z");
    expect(sapStamp("20261216")).toBe("2026-12-16");
    expect(sapStamp("00000000")).toBeNull();
  });
});
