import { describe, expect, it } from "vitest";
import { BootcampMapSchema, withAnswer, type BootcampMap } from "@platform/contracts";
import { buildMap } from "../src/bootcamp-map.js";
import { bakery, BAKERY_VALUES, furniture } from "./bootcamp-fixtures.js";

const item = (map: BootcampMap, id: string) => {
  const found = map.items.find((i) => i.id === id);
  if (found === undefined) throw new Error(`no ${id} on the map`);
  return found;
};
/** Links as sentences: "Customer places Order". */
const sentences = (map: BootcampMap) => map.links.map((l) => `${item(map, l.from).name} ${l.verb} ${item(map, l.to).name}`);

describe("the map from answers", () => {
  it("shows entities with their fields, stages, record system and responsible team", () => {
    const map = BootcampMapSchema.parse(buildMap({ answers: bakery(), language: "en" }));
    expect(map.items.map((i) => `${i.kind} ${i.name}`)).toEqual([
      "entity Customer", "entity Order", "entity Product", "entity Invoice",
      "team Office", "team Bakers", "team Drivers",
      "system Email", "system Spreadsheets", "system Accounting software",
      "step Take the order", "step Bake", "step Deliver", "step Send the invoice",
      "problem Wrong order delivered", "problem Orders found late", "problem Orders typed twice",
    ]);
    const order = item(map, "entity:order");
    expect(order).toMatchObject({ status: "answered", systemId: "system:sheets", teamId: "team:office" });
    expect(order.sources).toEqual(["q10", "q11", "q12", "q13"]);
    expect(order.fields.map((f) => f.name)).toEqual(["Date", "Quantity"]);
    expect(order.stages.map((s) => s.name)).toEqual(["New", "Baked", "Delivered"]);
    expect(item(map, "team:bakers").people).toBe(9);
  });

  it("connects things, teams, tools and steps", () => {
    const map = buildMap({ answers: bakery(), language: "en" });
    expect(sentences(map)).toEqual(
      expect.arrayContaining([
        "Customer places Order", "Order contains Product", "Office uses Email", "Order is kept in Spreadsheets",
        "Office keeps correct Order", "Bakers does Bake", "Bake works with Product", "Take the order then Bake",
      ]),
    );
    expect(map.links.find((l) => l.verb === "places")).toMatchObject({ fromMany: false, toMany: true, sources: ["q14"], status: "answered" });
  });

  it("marks where work waits, is typed twice, needs approval, and what has duplicates", () => {
    const map = buildMap({ answers: bakery(), language: "en" });
    expect(item(map, "step:take")).toMatchObject({ marks: ["waits", "retyped"], sources: ["q16", "q17", "q18"] });
    expect(item(map, "step:bill")).toMatchObject({ marks: ["retyped", "approval"], approver: "Elena" });
    expect(item(map, "entity:customer").marks).toEqual(["duplicates"]);
  });

  it("gives problems their description and figures; missing figures stay unknown", () => {
    const map = buildMap({ answers: furniture(), language: "bg" });
    expect(item(map, "problem:redo").figures).toEqual({ times: 6, per: "month", minutes: 240, people: 2 });
    expect(item(map, "problem:ask").figures).toBeNull();
    expect(sentences(map)).toEqual(expect.arrayContaining(["Клиент поръчва Проект", "Проект се пази в Хартия", "Търговци работи с CRM"]));
  });

  it("keeps an item's id and links when its name is corrected", () => {
    const items = BAKERY_VALUES.q10.items.map((i) => (i.id === "customer" ? { ...i, name: "Client" } : i));
    const map = buildMap({ answers: withAnswer(bakery(), "q10", "answered", { items }), language: "en" });
    expect(item(map, "entity:customer").name).toBe("Client");
    expect(sentences(map)).toContain("Client places Order");
  });

  it("removes everything attached to a removed item", () => {
    const answers = withAnswer(bakery(), "q10", "answered", { items: BAKERY_VALUES.q10.items.filter((i) => i.id !== "order") });
    const map = BootcampMapSchema.parse(buildMap({ answers, language: "en" }));
    const ids = new Set(map.items.map((i) => i.id));
    expect(ids.has("entity:order")).toBe(false);
    expect(map.links.every((l) => ids.has(l.from) && ids.has(l.to))).toBe(true);
    const skipped = buildMap({ answers: withAnswer(bakery(), "q6", "skipped", undefined), language: "en" });
    expect(item(skipped, "entity:order").teamId).toBeNull();
  });

  it("is the same map, in the same order, for the same answers", () => {
    expect(buildMap({ answers: bakery(), language: "en" })).toEqual(buildMap({ answers: structuredClone(bakery()), language: "en" }));
    expect(buildMap({ answers: {}, language: "en" })).toEqual({ items: [], links: [] });
  });
});
