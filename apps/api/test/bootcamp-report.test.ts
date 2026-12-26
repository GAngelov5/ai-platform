/** The Markdown report and the "bootcamp-map@1" export, for both made-up companies and over HTTP. */
import { fileURLToPath } from "node:url";
import { BootcampMapExportSchema, calculatePlan, EMPTY_ADJUSTMENTS, exportBootcampMap, planNumber, type BootcampAnswers, type BootcampDetail, type BootcampLanguage, type MapEdit, type PlanAdjustments } from "@platform/contracts";
import { createRepositories, type Database } from "@platform/database";
import { createTestDatabase } from "@platform/database/testing";
import { seedFixtures } from "@platform/worker/seed";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildMap } from "../src/bootcamp-map.js";
import { problemsOf, writePlan } from "../src/bootcamp-plan.js";
import { bootcampReport, md } from "../src/bootcamp-report.js";
import { boot, finished, ScriptedModel, type Booted, type Client } from "./bootcamp-client.js";
import { bakery, furniture } from "./bootcamp-fixtures.js";
import { goodPlan, improvement, isAnalysis, type Fields } from "./bootcamp-replies.js";

const AT = new Date("2026-12-26T10:00:00Z");
const FURNITURE_PLAN = goodPlan({
  insights: [{ text: "Чертежите чакат.", refs: ["q17", "q9"] }],
  improvements: ["redo", "stock", "ask"].map((p) => improvement(`Подобрение ${p}`, { problem: `problem:${p}`, test: "Опитайте с един проект." })),
});

/** A finished bootcamp as the API returns it, and its report. */
async function reported(opts: { answers?: BootcampAnswers; language?: BootcampLanguage; plan?: Fields | null; adjustments?: PlanAdjustments; edits?: MapEdit[]; name?: string; outdated?: boolean } = {}) {
  const { answers = bakery(), language = "en", plan = goodPlan(), adjustments = EMPTY_ADJUSTMENTS, edits = [], name = "Orchard Bakery", outdated = false } = opts;
  const map = buildMap({ answers, language, edits });
  const content = plan === null ? null : await writePlan({ model: new ScriptedModel(() => JSON.stringify(plan)), answers, map, language });
  const bootcamp: BootcampDetail["bootcamp"] = { id: "x", name, language, position: "done", finished: true, planStatus: "ready", revision: 1, createdAt: "", updatedAt: "" };
  const text = bootcampReport({ bootcamp, map, reviews: [], problems: problemsOf({ answers, map }), plan: { status: plan === null ? "none" : "ready", error: null, content, adjustments, writtenAt: AT.toISOString(), outdated } }, AT);
  return { text, map, content };
}
const headings = (text: string) => text.split("\n").filter((l) => l.startsWith("## ")).map((l) => l.slice(3));

describe("the report", () => {
  it("has the map, the problems and the plan, in the page's order", async () => {
    const { text } = await reported();
    expect(text).toMatch(/^# Orchard Bakery\n\nBootcamp report, 26 December 2026\n/);
    expect(headings(text)).toEqual(["Business map", "The goal", "What the answers show", "Problems by hours lost", "Improvements, the best first", "The first 90 days", "What we still don't know"]);
    expect(text).toContain("- **Order**: written down: Date, Quantity; stages: New → Baked → Delivered; kept in Spreadsheets; kept correct by Office");
    expect(text).toContain("- One Customer places many Order");
    expect(text).toContain("In 90 days: No hotel would have to call us about a wrong box.");
    expect(text).toContain("From: Orders typed twice; Question 18");
    expect(text).toContain("Every question was answered.");
  });

  it("has the same numbers and order as the page, with the person's estimates", async () => {
    const adjustments: PlanAdjustments = { problems: { "problem:late": { hours: 5 } }, improvements: { improvement1: { effort: 40 } }, costPerHour: 20 };
    const { text, content } = await reported({ adjustments });
    if (content === null) throw new Error("no plan");
    const page = calculatePlan(content, adjustments);
    expect([...text.matchAll(/^### (\d+)\. (.*)$/gm)].map((m) => m[2])).toEqual(page.improvements.map((i) => i.improvement.title));
    expect([...text.matchAll(/^\d+\. \*\*(.*?)\*\*: ([\d,.]+) hours a month/gm)].map((m) => [m[1], m[2]])).toEqual(page.problems.map((p) => [p.problem.name, planNumber(p.hours ?? -1, "en")]));
    expect(text).toContain("3 a week × 52 ÷ 12 = 13 times a month; × 90 min × people: 2 ÷ 60 = 39 hours");
    expect(text).toContain("39 hours lost × 30–50% reduction = 11.7–19.5 hours a month · €234–€390 a month");
    expect(text).toContain("The hours were set by hand.");
    expect(text).toContain("Cost of one hour: €20");
  });

  it("is all in Bulgarian for a Bulgarian bootcamp", async () => {
    const { text } = await reported({ answers: furniture(), language: "bg", plan: FURNITURE_PLAN, name: "Мебели Дъб" });
    expect(headings(text)).toEqual(["Карта на бизнеса", "Целта", "Какво показват отговорите", "Проблеми по загубени часове", "Подобрения, най-доброто е първо", "Първите 90 дни", "Какво още не знаем"]);
    expect(text).toContain("26 декември 2026 г.");
    expect(text).toContain("Източник: Въпрос 17; Въпрос 9");
    // The rest of the Latin letters come from the client's own names and the scripted model.
    expect(text).not.toMatch(/hours|month|Question|undefined|\{\w+\}/);
  });

  it("says that the plan isn't written, and still has the map and the problems", async () => {
    const { text } = await reported({ plan: null });
    expect(headings(text)).toEqual(["Business map", "Problems by hours lost"]);
    expect(text).toContain("1. **Wrong order delivered**: 39 hours a month");
    expect(text.trimEnd()).toMatch(/\*\*The plan isn't written yet\.\*\*$/);
    const empty = await reported({ plan: null, answers: {} });
    expect(empty.text).toContain("There is nothing on the map yet.");
    expect(empty.text).toContain("No problems were named.");
  });

  it("says when the plan is outdated, and what is missing", async () => {
    const answers: BootcampAnswers = { ...bakery(), q21: { state: "skipped" } };
    const { text } = await reported({ answers, outdated: true });
    expect(text).toContain("An answer or the map changed after this plan was written, on 26 December 2026.");
    expect(text).toContain("Not enough data");
    expect(text).toContain("Missing: how often, minutes each time, people affected.");
    expect(text).toContain("- Question 21: For each: how often does it happen, how much time is lost each time, and for how many people? (skipped)");
  });

  it("can't be broken by typed text", async () => {
    const evil = "x\n\n# Title\n- item\n1. one\n```\n| a | b |\n<script>alert(1)</script> [link](http://a.b) **bold** _it_ {n}";
    const edits: MapEdit[] = [
      { op: "rename", id: "problem:wrong", name: evil },
      { op: "rename", id: "entity:order", name: evil },
      { op: "connect", id: "l9", from: "entity:order", to: "entity:order", verb: evil, fromMany: true, toMany: true },
    ];
    const plan = (text: string) => goodPlan({ improvements: [improvement(text, { change: text, risk: text, benefit: text, test: text, reduction_reason: text })], outline: { d30: [text], d60: [text], d90: [text] }, insights: [{ text, refs: ["q9"] }] });
    const texts = (t: string): BootcampAnswers => ({ ...bakery(), q4: { state: "answered", value: { choice: null, text: t } }, q27: { state: "answered", value: { text: t } } });
    const calm = await reported({ name: "x", answers: texts("x"), plan: plan("x"), edits: edits.map((e) => ("name" in e ? { ...e, name: "x" } : "verb" in e ? { ...e, verb: "x" } : e)) });
    const attacked = await reported({ name: evil, answers: texts(evil), plan: plan(evil), edits });
    const shape = (text: string) => text.split("\n").map((l) => /^(?:#+ |- |\d+\. | {2,}|\S?)/.exec(l)?.[0].trim() ?? "");
    expect(shape(attacked.text).length).toBe(shape(calm.text).length);
    expect(attacked.text.split("\n").filter((l) => /^(?:#|```|\||<)/.test(l)).length).toBe(calm.text.split("\n").filter((l) => l.startsWith("#")).length);
    expect(attacked.text).not.toMatch(/(?<!\\)[<`|]|(?<!\\)\[link/);
  });

  it("escapes what would start a list or a heading", () => {
    expect(["- a", "+ a", "1. a", "2) a", "# a", "a_b*c"].map(md)).toEqual([String.raw`\- a`, String.raw`\+ a`, String.raw`1\. a`, String.raw`2\) a`, String.raw`\# a`, String.raw`a\_b\*c`]);
  });
});

describe("bootcamp-map@1", () => {
  it.each([
    ["en", bakery()],
    ["bg", furniture()],
  ] as const)("has every item, field, stage and link of the map (%s)", (language, answers) => {
    const map = buildMap({ answers, language });
    const file = BootcampMapExportSchema.parse(JSON.parse(JSON.stringify(exportBootcampMap({ name: "x", language }, map, AT))));
    const items = [...file.entities, ...file.teams, ...file.systems, ...file.steps, ...file.problems];
    expect(new Set(items.map((i) => i.id))).toEqual(new Set(map.items.map((i) => i.id)));
    expect(items).toHaveLength(map.items.length);
    expect(file.links.map((l) => l.id)).toEqual(map.links.map((l) => l.id));
    expect(file.entities.flatMap((e) => [...e.fields, ...e.stages].map((d) => d.name))).toEqual(map.items.filter((i) => i.kind === "entity").flatMap((e) => [...e.fields, ...e.stages].map((d) => d.name)));
    expect(items.every((i) => i.confirmed && i.sources.length > 0)).toBe(true);
  });

  it("says what nobody confirmed, and where records are kept", () => {
    const map = buildMap({ answers: bakery(), language: "en", suggestions: [{ id: "team:s-1", kind: "team", name: "Owner", source: "q9" }] });
    const file = exportBootcampMap({ name: "x", language: "en" }, map, AT);
    expect(file.teams.find((t) => t.name === "Owner")).toEqual({ id: "team:s-1", name: "Owner", status: "suggested", confirmed: false, sources: ["q9"], mergedFrom: [], people: null });
    expect(file.entities.find((e) => e.name === "Customer")).toMatchObject({ confirmed: true, sources: expect.arrayContaining(["q10", "q11"]), recordSystemId: "system:acc", responsibleTeamId: "team:office", hasDuplicates: true });
  });

  it("refuses a link to nowhere", () => {
    const file = exportBootcampMap({ name: "x", language: "en" }, buildMap({ answers: bakery(), language: "en" }), AT);
    expect(BootcampMapExportSchema.safeParse({ ...file, teams: [] }).success).toBe(false);
  });
});

describe("the downloads", () => {
  let db: Database;
  let close: () => Promise<void>;
  let api: Booted;
  let alice: Client;
  let id: string;

  beforeAll(async () => {
    ({ db, close } = await createTestDatabase());
    await seedFixtures(db, fileURLToPath(new URL("../../../fixtures", import.meta.url)), "cust_demo");
    api = await boot(db, { model: new ScriptedModel((req) => (isAnalysis(req) ? "{}" : JSON.stringify(goodPlan()))) });
    alice = await api.as("alice");
    ({ id } = (await alice.req("POST", "/api/bootcamps", { name: "Пекарна \"Ор/х\"", language: "en" })).detail.bootcamp);
    await createRepositories(db).bootcamps.change("cust_demo", "alice", id, () => ({ answers: bakery() }));
  });
  afterAll(async () => {
    await finished(api);
    await api.app.close();
    await close();
  });

  it.each([
    ["report.md", "text/markdown; charset=utf-8"],
    ["map.json", "application/json; charset=utf-8"],
  ])("%s has a name and a type, and only its owner gets it", async (file, type) => {
    const res = await alice.req("GET", `/api/bootcamps/${id}/${file}`);
    expect([res.status, res.headers.get("content-type")]).toEqual([200, type]);
    expect(res.headers.get("content-disposition")).toBe(`attachment; filename="bootcamp-${file}"; filename*=UTF-8''${encodeURIComponent(`Пекарна Ор х - ${file}`)}`);
    expect((await (await api.as("bob")).req("GET", `/api/bootcamps/${id}/${file}`)).status).toBe(404);
  });

  it("the map validates against the format", async () => {
    const res = await alice.req("GET", `/api/bootcamps/${id}/map.json`);
    expect(BootcampMapExportSchema.parse(res.json).entities).toHaveLength(4);
  });
});
