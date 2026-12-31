import { compileCatalog } from "../src/index.js";

/** A small generic catalog for the platform's own tests: no industry names. */
export const testCatalog = compileCatalog({
  catalog: "test/source",
  version: 1,
  entities: {
    party: {
      key: ["partyNo"],
      fields: {
        partyNo: { kind: "id", required: true },
        name: { kind: "text", required: true },
        city: { kind: "text" },
        country: { kind: "country" },
        active: { kind: "flag" },
        changedAt: { kind: "stamp" },
      },
    },
    orderLine: {
      key: ["orderNo", "lineNo"],
      fields: {
        orderNo: { kind: "id", required: true },
        lineNo: { kind: "id", required: true },
        date: { kind: "date", required: true },
        note: { kind: "longText" },
      },
    },
  },
});

export const testRows = {
  party: [
    { partyNo: "P1", name: "Alpha Ltd", city: "Sofia", country: "bg", active: "X", changedAt: "2026-12-01T10:00:00Z" },
    { partyNo: "P2", name: "Beta Farm", city: "Plovdiv", country: "BG", active: "", changedAt: "20261120" },
    { partyNo: "P3", name: "Gamma, \"Co\"", city: "Varna", country: "BG", active: "1", changedAt: "" },
    { partyNo: "P4", name: "Delta", city: "", country: "", active: "", changedAt: "" },
  ],
  orderLine: [
    { orderNo: "O1", lineNo: "10", date: "2026-03-10", note: "first" },
    { orderNo: "O1", lineNo: "20", date: "10.03.2026", note: "" },
  ],
};
