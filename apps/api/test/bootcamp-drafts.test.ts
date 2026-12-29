/** Drafting answers from notes: what the model's answer may contain, and the background job over HTTP. */
import { fileURLToPath } from "node:url";
import { FakeModelGateway, ModelGatewayError, type GenerateRequest } from "@platform/ai";
import { MAX_NOTES, withAnswer, type BootcampAnswers, type BootcampDetail } from "@platform/contracts";
import type { Database } from "@platform/database";
import { createTestDatabase } from "@platform/database/testing";
import { seedFixtures } from "@platform/worker/seed";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { draftAnswers, draftFromNotes } from "../src/bootcamp-drafts.js";
import { buildMap } from "../src/bootcamp-map.js";
import { boot, finished, reasonOf, ScriptedModel, type Booted, type Client } from "./bootcamp-client.js";
import { DRAFTS as ALL, goodPlan, isAnalysis, isPreparation, NOTES, type Fields } from "./bootcamp-replies.js";

const reply = (answers: readonly Fields[]) => () => JSON.stringify({ answers });

const draft = async (answers: readonly Fields[], opts: { answers?: BootcampAnswers; notes?: string } = {}) => {
  const model = new ScriptedModel(reply(answers));
  const have = opts.answers ?? {};
  const drafts = await draftFromNotes({ model, notes: opts.notes ?? NOTES, answers: have, language: "en" });
  return { model, drafts, answers: draftAnswers(drafts, have) };
};

const drafted = (d: BootcampDetail) => Object.keys(d.preparation.drafts);

describe("reading the model's drafts", () => {
  it("become answers that refer to each other", async () => {
    const { answers } = await draft(ALL);
    const [office, drivers] = answers.q6?.state === "answered" ? answers.q6.value.teams : [];
    const [email, book] = answers.q7?.state === "answered" ? answers.q7.value.items : [];
    const [customer, order] = answers.q10?.state === "answered" ? answers.q10.value.items : [];
    expect([office, drivers]).toMatchObject([{ name: "Office", people: 3 }, { name: "Drivers", people: null }]);
    expect(answers.q8).toMatchObject({ value: { uses: [{ teamId: office?.id, systemId: email?.id }] } });
    expect(answers.q11).toMatchObject({ value: { records: [{ thingId: order?.id, systemId: book?.id, teamId: office?.id }] } });
    expect(answers.q14).toMatchObject({ value: { links: [{ fromId: customer?.id, verb: "places", toId: order?.id, fromMany: false, toMany: true }] } });
  });

  it("need a quote that is in the notes, ignoring spacing", async () => {
    const quotes = ["sells   bread\nto hotels", "Sells bread to hotels", "bread to motels", "", "a", "Orchard Bakery sells bread to…"];
    const kept = await Promise.all(quotes.map(async (quote) => (await draft([{ question: "q1", quote, text: "Bread" }])).drafts.length));
    expect(kept).toEqual([1, 1, 0, 0, 0, 1]);
  });

  it("are only for stages 1 to 4", async () => {
    const quote = "Drivers lose the lists every week.";
    const { drafts, model } = await draft([{ question: "q20", quote, text: "Lists get lost" }, { question: "q21", quote }, { question: "q27", quote, text: "No losses" }, { question: "q99", quote }, { question: "q9", quote, text: "The drivers" }]);
    expect(drafts.map((d) => d.question)).toEqual(["q9"]);
    expect(model.calls[0]?.messages[0]?.content).not.toContain('"q20"');
  });

  it("hold no number that isn't in the notes", async () => {
    const quote = "from 12 wrong boxes to 3";
    const { answers } = await draft([{ question: "q5", quote, measure: "Wrong boxes", now: "12", target: "2" }, { question: "q3", quote, text: "80% of the income is bread" }]);
    expect(answers).toEqual({ q5: { state: "answered", value: { measure: "Wrong boxes", now: "12", target: "" } } });
  });

  it("aren't made for a question that was answered or skipped, and use the names in the answers", async () => {
    const have = withAnswer(withAnswer({}, "q6", "answered", { teams: [{ id: "t1", name: "Office", people: 4 }] }), "q7", "skipped", undefined);
    const { answers, model } = await draft(ALL, { answers: have });
    expect(answers.q6).toBeUndefined();
    expect(answers.q7).toBeUndefined();
    // No tool is known, so nothing can be said about who uses which.
    expect(answers.q8).toBeUndefined();
    expect(answers.q11).toMatchObject({ value: { records: [{ systemId: null, teamId: "t1" }] } });
    expect(model.calls[0]?.messages[0]?.content).toContain('"Office"');
  });

  it("follow a name the client corrects", async () => {
    const { drafts, answers } = await draft(ALL);
    const teams = answers.q6?.state === "answered" ? answers.q6.value.teams.map((t) => ({ ...t, name: t.name === "Office" ? "Front desk" : t.name })) : [];
    const after = draftAnswers(drafts, withAnswer({}, "q6", "answered", { teams }));
    expect(after.q11).toMatchObject({ value: { records: [{ teamId: teams[0]?.id }] } });
  });

  it("are suggested on the map; what the client said there stays a fact", async () => {
    const { drafts } = await draft([...ALL, { question: "q12", quote: "written in the order book", details: [{ thing: "Order", names: ["Date"] }] }, { question: "q15", quote: "written in the order book", items: ["Order"] }]);
    const have = withAnswer({}, "q10", "answered", { items: [{ id: "o", name: "Order" }] });
    const map = buildMap({ answers: have, drafts: draftAnswers(drafts, have), language: "en" });
    expect(map.items.find((i) => i.name === "Order")).toMatchObject({ status: "answered", fields: [{ name: "Date", status: "suggested" }], marks: [], systemId: null, teamId: null });
    expect(map.items.filter((i) => i.kind !== "entity").every((i) => i.status === "suggested")).toBe(true);
    expect(map.links.length).toBeGreaterThan(0);
    expect(map.links.every((l) => l.status === "suggested")).toBe(true);
  });
});

describe("preparation in the API", () => {
  let db: Database;
  let close: () => Promise<void>;
  let api: Booted;
  let alice: Client;
  let prepared: (req: GenerateRequest) => string | Promise<string> = reply(ALL);
  const model = new ScriptedModel((req) => {
    if (isAnalysis(req)) return "{}";
    return isPreparation(req) ? prepared(req) : JSON.stringify(goodPlan());
  });

  beforeAll(async () => {
    ({ db, close } = await createTestDatabase());
    await seedFixtures(db, fileURLToPath(new URL("../../../fixtures", import.meta.url)), "cust_demo");
    api = await boot(db, { model });
    alice = await api.as("alice");
  });
  afterEach(async () => {
    await finished(api);
    prepared = reply(ALL);
    model.calls.length = 0;
  });
  afterAll(async () => {
    await api.app.close();
    await close();
  });

  const create = async (client = alice) => (await client.req("POST", "/api/bootcamps", { name: "Bakery", language: "en" })).detail.bootcamp.id;
  const read = async (id: string) => (await alice.req("GET", `/api/bootcamps/${id}`)).detail;
  const prepare = (id: string, notes = NOTES, client = alice) => client.req("POST", `/api/bootcamps/${id}/preparation`, notes);
  const save = async (id: string, question: string, body: { state: string; value?: object }) => (await alice.req("PUT", `/api/bootcamps/${id}/answers/${question}`, { revision: (await read(id)).bootcamp.revision, ...body })).detail;
  const withDrafts = async () => {
    const id = await create();
    expect((await prepare(id)).detail.preparation).toMatchObject({ status: "pending", hasNotes: true, drafts: {} });
    await finished(api);
    return id;
  };

  it("drafts answers in the background, with the quotes; the answers stay empty", async () => {
    const d = await read(await withDrafts());
    expect(d.preparation).toMatchObject({ status: "ready", error: null, quotes: { q1: "sells bread to hotels" } });
    expect(drafted(d)).toEqual(["q1", "q6", "q7", "q8", "q10", "q11", "q14"]);
    expect(d.answers).toEqual({});
    expect(d.bootcamp.revision).toBe(1);
    expect(d.map.items.map((i) => i.status)).toEqual(d.map.items.map(() => "suggested"));
    expect((await alice.req("GET", `/api/bootcamps/${d.bootcamp.id}/preparation`)).json).toEqual({ notes: NOTES });
  });

  it("a draft can be confirmed, changed, skipped or cleared", async () => {
    const id = await withDrafts();
    const { drafts } = (await read(id)).preparation;
    const teams = drafts.q6?.state === "answered" ? drafts.q6.value : {};
    const confirmed = await save(id, "q6", { state: "answered", value: teams });
    expect(confirmed.map.items.filter((i) => i.kind === "team").map((i) => i.status)).toEqual(["answered", "answered"]);
    await save(id, "q1", { state: "answered", value: { text: "Bread and cakes" } });
    await save(id, "q7", { state: "skipped" });
    const cleared = await alice.req("DELETE", `/api/bootcamps/${id}/drafts/q10`);
    expect(cleared.status).toBe(200);
    // Without the things and tools, nothing is left that connects them.
    expect(drafted(cleared.detail)).toEqual([]);
    expect(Object.keys(cleared.detail.preparation.quotes)).toEqual([]);
    expect(Object.keys(cleared.detail.answers)).toEqual(["q1", "q6", "q7"]);
    expect((await alice.req("DELETE", `/api/bootcamps/${id}/drafts/nothing`)).status).toBe(404);
  });

  it("never replaces an answer given while the drafts were being written", async () => {
    let release: (() => void) | undefined;
    prepared = () =>
      new Promise((resolve) => {
        release = () => resolve(reply(ALL)());
      });
    const id = await create();
    await prepare(id);
    await save(id, "q1", { state: "answered", value: { text: "My own words" } });
    release?.();
    await finished(api);
    const d = await read(id);
    expect(d.answers.q1).toEqual({ state: "answered", value: { text: "My own words" } });
    expect(drafted(d)).not.toContain("q1");
  });

  it("new notes replace the old drafts, and a failure keeps them", async () => {
    const id = await withDrafts();
    prepared = () => Promise.reject(new ModelGatewayError("timeout", "slow"));
    await prepare(id, `${NOTES} More.`);
    await finished(api);
    const failed = await read(id);
    expect(failed.preparation).toMatchObject({ status: "failed", error: "timeout", hasNotes: true });
    expect(drafted(failed)).toHaveLength(7);
    expect((await alice.req("GET", `/api/bootcamps/${id}/preparation`)).json).toEqual({ notes: `${NOTES} More.` });

    prepared = reply(ALL.slice(0, 1));
    await prepare(id);
    await finished(api);
    expect(drafted(await read(id))).toEqual(["q1"]);
  });

  /** Holds every preparation until `release`. */
  const hold = () => {
    const held: (() => void)[] = [];
    prepared = () =>
      new Promise((resolve) => {
        held.push(() => resolve(reply(ALL)()));
      });
    return () => {
      prepared = reply(ALL);
      for (const go of held) go();
    };
  };

  it("refuses new notes while the earlier ones are read, also many at once, and asks the model once", async () => {
    const release = hold();
    const id = await create();
    const sent = await Promise.all(Array.from({ length: 5 }, (_, i) => prepare(id, `${NOTES} ${i}`)));
    expect(sent.map((r) => r.status).toSorted((a, b) => a - b)).toEqual([202, 409, 409, 409, 409]);
    expect(sent.flatMap((r) => (r.status === 409 ? [reasonOf(r)] : []))).toEqual(Array.from({ length: 4 }, () => "bootcamp_already_preparing"));
    release();
    await finished(api);
    expect(model.calls).toHaveLength(1);
    // The notes that were taken are the ones that stay; then new ones are welcome again.
    const taken = sent.findIndex((r) => r.status === 202);
    expect((await alice.req("GET", `/api/bootcamps/${id}/preparation`)).json).toEqual({ notes: `${NOTES} ${taken}` });
    expect((await prepare(id)).status).toBe(202);
  });

  it("notes can be sent again after a restart cut the reading off", async () => {
    const id = await withDrafts();
    await db.execute(`update bootcamps set preparation = preparation || '{"status":"pending","startedAt":"2020-01-01T00:00:00.000Z"}' where id = '${id}'`);
    expect((await read(id)).preparation).toMatchObject({ status: "failed", error: "interrupted" });
    expect((await prepare(id)).status).toBe(202);
    await finished(api);
    expect((await read(id)).preparation.status).toBe("ready");
  });

  it("lets one person's jobs ask the model 8 at a time; one more says busy, others aren't affected, and it can be tried again", async () => {
    const release = hold();
    const bob = await api.as("bob");
    const ids = await Promise.all(Array.from({ length: 9 }, () => create()));
    const sent = await Promise.all(ids.map((id) => prepare(id)));
    expect(sent.map((r) => r.status)).toEqual(ids.map(() => 202));
    const states = async () => (await Promise.all(ids.map(read))).map((d) => d.preparation);
    await expect.poll(async () => (await states()).filter((p) => p.status === "failed").map((p) => p.error)).toEqual(["busy"]);
    expect(model.calls).toHaveLength(8);
    const bobs = await create(bob);
    expect((await prepare(bobs, NOTES, bob)).status).toBe(202);
    await expect.poll(() => model.calls.length).toBe(9);
    release();
    await finished(api);

    const refused = ids[(await states()).findIndex((p) => p.status === "failed")] ?? "";
    expect((await read(refused)).preparation.hasNotes).toBe(true);
    await prepare(refused);
    await finished(api);
    expect((await states()).map((p) => p.status)).toEqual(ids.map(() => "ready"));
  });

  it("takes 50,000 Bulgarian characters, and no more", async () => {
    const id = await create();
    prepared = reply([]);
    const long = "Пекарна ".repeat(MAX_NOTES / 8);
    expect((await prepare(id, `${long.slice(0, -1)}а`)).status).toBe(202);
    for (const notes of [`${long}а`, long.repeat(4)]) {
      const refused = await prepare(id, notes);
      expect([refused.status, reasonOf(refused)]).toEqual([413, "bootcamp_notes_too_long"]);
      expect(refused.text).toContain("50,000");
    }
    expect(reasonOf(await prepare(id, "  \n "))).toBe("bootcamp_notes_empty");
  });

  it("belongs to the owner", async () => {
    const id = await withDrafts();
    const bob = await api.as("bob");
    expect((await prepare(id, NOTES, bob)).status).toBe(404);
    expect((await bob.req("GET", `/api/bootcamps/${id}/preparation`)).status).toBe(404);
    expect((await bob.req("DELETE", `/api/bootcamps/${id}/drafts/q1`)).status).toBe(404);
  });

  it("the plan lists what only has a draft, and isn't written from it", async () => {
    const id = await withDrafts();
    await save(id, "q20", { state: "answered", value: { problems: [{ id: "wrong", name: "Wrong boxes", description: "" }] } });
    await save(id, "q27", { state: "skipped" });
    await finished(api);
    const { content } = (await read(id)).plan;
    expect(content?.unknowns.filter((u) => u.reason === "draft").map((u) => u.source)).toEqual(["q1", "q6", "q7", "q8", "q10", "q11", "q14"]);
    const asked = model.calls.at(-1)?.messages[0]?.content ?? "";
    expect(asked).toContain("Wrong boxes");
    expect(asked).not.toMatch(/Bread for hotels|Order book/);
  });

  it("says that the development model can't draft, and keeps the notes", async () => {
    const dev = await boot(db, { model: new FakeModelGateway() });
    try {
      const client = await dev.as("alice");
      expect((await prepare(await create(client), NOTES, client)).detail.preparation).toMatchObject({ status: "failed", error: "fake_model", hasNotes: true });
    } finally {
      await dev.app.close();
    }
  });
});
