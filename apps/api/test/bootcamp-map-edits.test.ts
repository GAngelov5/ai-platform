/** A person's edits of the map: what each one does, and that they outlive changed answers. */
import { fileURLToPath } from "node:url";
import { withAnswer, type BootcampAnswers, type BootcampMap, type MapEdit } from "@platform/contracts";
import type { Database } from "@platform/database";
import { createTestDatabase } from "@platform/database/testing";
import { seedFixtures } from "@platform/worker/seed";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withEdit } from "../src/bootcamp-map-edits.js";
import { buildMap } from "../src/bootcamp-map.js";
import { boot, reasonOf, type Booted, type Client } from "./bootcamp-client.js";
import { bakery } from "./bootcamp-fixtures.js";

const map = (edits: MapEdit[], answers: BootcampAnswers = bakery()) => buildMap({ answers, language: "en", edits });
const item = (m: BootcampMap, id: string) => m.items.find((i) => i.id === id);
const sentences = (m: BootcampMap) => m.links.map((l) => `${item(m, l.from)?.name} ${l.verb} ${item(m, l.to)?.name}`);
const edit = (...edits: MapEdit[]) => edits.reduce<MapEdit[]>(withEdit, []);

describe("each edit", () => {
  it("adds an item a person can connect and rename", () => {
    const m = map([
      { op: "add", kind: "entity", id: "route", name: "Route" },
      { op: "connect", id: "x1", from: "entity:route", to: "entity:order", verb: "has", fromMany: false, toMany: true },
      { op: "rename", id: "entity:route", name: "Delivery route" },
    ]);
    expect(item(m, "entity:route")).toMatchObject({ kind: "entity", name: "Delivery route", status: "confirmed", sources: [] });
    expect(m.links.find((l) => l.id === "relation/x1")).toMatchObject({ kind: "relation", verb: "has", toMany: true, status: "confirmed" });
    expect(sentences(m)).toContain("Delivery route has Order");
  });

  it("renames without losing what is attached", () => {
    const m = map([{ op: "rename", id: "entity:order", name: "Hotel order" }]);
    expect(item(m, "entity:order")).toMatchObject({ name: "Hotel order", status: "confirmed", systemId: "system:sheets", teamId: "team:office" });
    expect(item(m, "entity:order")?.stages).toHaveLength(3);
  });

  it("deletes an item with its connections, and disconnects two items", () => {
    const m = map([{ op: "delete", id: "system:sheets" }, { op: "disconnect", id: "uses/team:office/system:email" }]);
    expect(item(m, "system:sheets")).toBeUndefined();
    expect(m.links.some((l) => l.from === "system:sheets" || l.to === "system:sheets")).toBe(false);
    expect(item(m, "entity:order")?.systemId).toBeNull();
    expect(sentences(m)).not.toContain("Office uses Email");
    expect(item(m, "system:email")).toBeDefined();
  });

  it("confirms an item or a connection", () => {
    const m = map([{ op: "confirm", id: "entity:order" }, { op: "confirm", id: "relation/l1" }]);
    expect(item(m, "entity:order")?.status).toBe("confirmed");
    expect(m.links.find((l) => l.id === "relation/l1")?.status).toBe("confirmed");
  });
});

describe("merging", () => {
  it("combines fields, stages, connections, sources and marks", () => {
    const m = map([{ op: "merge", id: "entity:customer", into: "entity:order" }]);
    const order = item(m, "entity:order");
    expect(item(m, "entity:customer")).toBeUndefined();
    expect(order).toMatchObject({ name: "Order", status: "confirmed", marks: ["duplicates"], merged: ["entity:customer"] });
    expect(order?.fields.map((x) => x.name)).toEqual(["Date", "Quantity", "Name", "Address"]);
    expect(order?.sources).toEqual(expect.arrayContaining(["q10", "q13", "q15"]));
  });

  it("leaves no connection of the item with itself, and no two that say the same", () => {
    const m = map([{ op: "merge", id: "entity:customer", into: "entity:order" }, { op: "merge", id: "system:acc", into: "system:sheets" }]);
    // "Customer places Order" was between the two.
    expect(m.links.some((l) => l.from === l.to)).toBe(false);
    expect(new Set(sentences(m)).size).toBe(sentences(m).length);
    expect(sentences(m)).toEqual(expect.arrayContaining(["Office uses Spreadsheets", "Order is kept in Spreadsheets"]));
  });

  it("keeps a connection with itself that a person meant", () => {
    const answers = withAnswer(bakery(), "q14", "answered", { links: [{ id: "self", fromId: "order", fromMany: false, verb: "replaces", toId: "order", toMany: false }] });
    expect(sentences(map([{ op: "merge", id: "entity:product", into: "entity:order" }], answers))).toContain("Order replaces Order");
  });

  it("keeps the figures of a problem, and takes the other's when it has none", () => {
    expect(item(map([{ op: "merge", id: "problem:late", into: "problem:wrong" }]), "problem:wrong")?.figures?.minutes).toBe(90);
    const answers = withAnswer(bakery(), "q21", "answered", { figures: [{ problemId: "late", times: 1, per: "week", minutes: 60, people: 3 }] });
    expect(item(map([{ op: "merge", id: "problem:late", into: "problem:wrong" }], answers), "problem:wrong")?.figures?.minutes).toBe(60);
  });

  it("gives a problem added on the map the figures of question 21, also after a merge", () => {
    const add: MapEdit = { op: "add", kind: "problem", id: "zz", name: "Lost keys" };
    const figures = { times: 1, per: "week" as const, minutes: 60, people: 3 };
    const answers = withAnswer(bakery(), "q21", "answered", { figures: [{ problemId: "zz", ...figures }] });
    expect(item(map([add], answers), "problem:zz")).toMatchObject({ figures, sources: ["q21"] });
    expect(item(map([add, { op: "merge", id: "problem:zz", into: "problem:late" }], answers), "problem:late")?.figures).toEqual(figures);
    expect(item(map([add]), "problem:zz")).toMatchObject({ figures: null, sources: [] });
  });

  it("gives a problem that was suggested and kept its figures too", () => {
    const figures = { times: 2, per: "day" as const, minutes: 5, people: 1 };
    const answers = withAnswer(bakery(), "q21", "answered", { figures: [{ problemId: "s-1", ...figures }] });
    const m = buildMap({ answers, language: "en", edits: [{ op: "confirm", id: "problem:s-1" }], suggestions: [{ id: "problem:s-1", kind: "problem", name: "Lost keys", source: "q9" }] });
    expect(item(m, "problem:s-1")).toMatchObject({ figures, sources: ["q9", "q21"] });
  });

  it("works in a chain", () => {
    const m = map([{ op: "merge", id: "entity:customer", into: "entity:order" }, { op: "merge", id: "entity:order", into: "entity:product" }]);
    expect(item(m, "entity:product")?.merged).toEqual(["entity:order", "entity:customer"]);
    expect(m.items.filter((i) => i.kind === "entity").map((i) => i.id)).toEqual(["entity:product", "entity:invoice"]);
  });
});

describe("edits and changed answers", () => {
  const edits: MapEdit[] = [
    { op: "rename", id: "entity:order", name: "Hotel order" },
    { op: "delete", id: "system:email" },
    { op: "merge", id: "entity:invoice", into: "entity:product" },
    { op: "connect", id: "x1", from: "team:drivers", to: "entity:order", verb: "carry", fromMany: true, toMany: true },
  ];

  it("live side by side", () => {
    const changed = withAnswer(bakery(), "q10", "answered", { items: [{ id: "order", name: "Orders!" }, { id: "product", name: "Bread" }, { id: "invoice", name: "Bill" }, { id: "new", name: "Van" }] });
    const m = map(edits, changed);
    expect(m.items.filter((i) => i.kind === "entity").map((i) => i.name)).toEqual(["Hotel order", "Bread", "Van"]);
    expect(item(m, "system:email")).toBeUndefined();
    expect(sentences(m)).toContain("Drivers carry Hotel order");
  });

  it("wait while their item is gone, and count again when it is back", () => {
    const without = map(edits, withAnswer(bakery(), "q10", "skipped", undefined));
    expect(without.items.some((i) => i.kind === "entity")).toBe(false);
    expect(sentences(without).join()).not.toContain("carry");
    expect(sentences(map(edits))).toContain("Drivers carry Hotel order");
  });
});

describe("the list of edits stays short", () => {
  it("when the same item is renamed or confirmed again", () => {
    expect(edit({ op: "rename", id: "entity:a", name: "B" }, { op: "confirm", id: "entity:x" }, { op: "rename", id: "entity:a", name: "C" }, { op: "confirm", id: "entity:x" })).toEqual([
      { op: "confirm", id: "entity:x" },
      { op: "rename", id: "entity:a", name: "C" },
    ]);
  });

  it("when what was added is taken away again", () => {
    const add: MapEdit = { op: "add", kind: "team", id: "t", name: "T" };
    const connect: MapEdit = { op: "connect", id: "c", from: "team:t", to: "system:s", verb: "v", fromMany: true, toMany: true };
    expect(edit(add, connect, { op: "disconnect", id: "relation/c" })).toEqual([add]);
    expect(edit(add, connect, { op: "rename", id: "team:t", name: "U" }, { op: "delete", id: "team:t" })).toEqual([]);
  });
});

describe("over HTTP", () => {
  let db: Database;
  let close: () => Promise<void>;
  let api: Booted;
  let alice: Client;
  beforeAll(async () => {
    ({ db, close } = await createTestDatabase());
    await seedFixtures(db, fileURLToPath(new URL("../../../fixtures", import.meta.url)), "cust_demo");
    api = await boot(db);
    alice = await api.as("alice");
  });
  afterAll(async () => {
    await api.app.close();
    await close();
  });
  const start = async () => {
    const { bootcamp } = (await alice.req("POST", "/api/bootcamps", { name: "Bakery", language: "en" })).detail;
    return (await alice.req("PUT", `/api/bootcamps/${bootcamp.id}/answers/q10`, { revision: 1, state: "answered", value: { items: [{ id: "o", name: "Order" }, { id: "p", name: "Product" }] } })).detail.bootcamp;
  };
  const put = (id: string, revision: number, e: MapEdit, client = alice) => client.req("PUT", `/api/bootcamps/${id}/map`, { revision, edit: e });

  it("saves an edit and keeps it", async () => {
    const b = await start();
    const saved = await put(b.id, b.revision, { op: "rename", id: "entity:o", name: "Hotel order" });
    expect(saved.status).toBe(200);
    expect(saved.detail.bootcamp.revision).toBe(b.revision + 1);
    expect((await alice.req("GET", `/api/bootcamps/${b.id}`)).detail.map.items[0]).toMatchObject({ name: "Hotel order", status: "confirmed" });
  });

  it("refuses an old revision, and anyone else", async () => {
    const b = await start();
    await put(b.id, b.revision, { op: "delete", id: "entity:o" });
    const old = await put(b.id, b.revision, { op: "delete", id: "entity:p" });
    expect([old.status, reasonOf(old)]).toEqual([409, "bootcamp_conflict"]);
    expect((await put(b.id, b.revision + 1, { op: "delete", id: "entity:p" }, await api.as("bob"))).status).toBe(404);
  });

  it.each<[string, MapEdit]>([
    ["rename something unknown", { op: "rename", id: "entity:ghost", name: "x" }],
    ["delete something unknown", { op: "delete", id: "entity:ghost" }],
    ["confirm something unknown", { op: "confirm", id: "relation/ghost" }],
    ["disconnect something unknown", { op: "disconnect", id: "relation/ghost" }],
    ["merge into something unknown", { op: "merge", id: "entity:o", into: "entity:ghost" }],
    ["merge an item with itself", { op: "merge", id: "entity:o", into: "entity:o" }],
    ["connect to something unknown", { op: "connect", id: "c", from: "entity:o", to: "team:ghost", verb: "v", fromMany: true, toMany: true }],
    ["add with an id that is taken", { op: "add", kind: "entity", id: "o", name: "x" }],
  ])("refuses to %s", async (_, e) => {
    const b = await start();
    const r = await put(b.id, b.revision, e);
    expect([r.status, reasonOf(r)]).toEqual([400, "bootcamp_bad_edit"]);
  });

  it("refuses to merge two kinds, an empty name, and more than the map can hold", async () => {
    const b = await start();
    let revision = (await put(b.id, b.revision, { op: "add", kind: "team", id: "t", name: "Team" })).detail.bootcamp.revision;
    expect(reasonOf(await put(b.id, revision, { op: "merge", id: "team:t", into: "entity:o" }))).toBe("bootcamp_bad_edit");
    expect((await put(b.id, revision, { op: "rename", id: "team:t", name: "  " })).status).toBe(400);
    let last = await put(b.id, revision, { op: "add", kind: "team", id: "n0", name: "Team" });
    for (let i = 1; i < 320 && last.status === 200; i++) {
      ({ revision } = last.detail.bootcamp);
      last = await put(b.id, revision, { op: "add", kind: "team", id: `n${i}`, name: "Team" });
    }
    expect([last.status, reasonOf(last)]).toEqual([409, "bootcamp_map_full"]);
  });
});
