/**
 * What people type into Bootcamp, and what the model writes about it, is in no log line and no audit
 * record: a marker goes into every free-text field, also while the model and the database fail (AC15).
 */
import { fileURLToPath } from "node:url";
import { ModelGatewayError } from "@platform/ai";
import { QUESTION_IDS, type BootcampDetail } from "@platform/contracts";
import { createRepositories, type Database } from "@platform/database";
import { createTestDatabase } from "@platform/database/testing";
import { seedFixtures } from "@platform/worker/seed";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { boot, finished, ScriptedModel, type Booted, type Client, type Reply } from "./bootcamp-client.js";
import { BAKERY_VALUES } from "./bootcamp-fixtures.js";
import { DRAFTS, goodPlan, isAnalysis, isPreparation, NOTES } from "./bootcamp-replies.js";

const MARKER = "SECRET-MARKER-8K2P";

/** Not free text: ids, and choices from a list. */
const FIXED = new Set([...JSON.stringify(BAKERY_VALUES).matchAll(/"id":"([^"]+)"/g)].map((m) => m[1]).concat("day", "week", "month", "quality", ...QUESTION_IDS));
const FIXED_KEYS = new Set(["question", "quote", "problem", "kind", "source"]);
/** The same data with the marker in every free text. */
const marked = <T>(value: T): string =>
  JSON.stringify(value, (key, v: unknown) => (typeof v === "string" && !FIXED.has(v) && !FIXED_KEYS.has(key) && !/^(?:problem|system|entity|team|step):/.test(v) ? `${v.slice(0, 30)} ${MARKER}` : v));

const modelAnswer = new ScriptedModel((req) => {
  if (isPreparation(req)) return marked({ answers: DRAFTS });
  if (isAnalysis(req)) return JSON.stringify({ follow_ups: [{ question: `Who is ${MARKER}?`, about: ["q9"] }], items: [{ kind: "team", name: `Owner ${MARKER}`, source: "q9" }] });
  return marked(goodPlan());
});

let db: Database;
let close: () => Promise<void>;
let api: Booted;
let alice: Client;
const model = new ScriptedModel(async (req) => (await modelAnswer.generate(req)).text);

beforeAll(async () => {
  ({ db, close } = await createTestDatabase());
  await seedFixtures(db, fileURLToPath(new URL("../../../fixtures", import.meta.url)), "cust_demo");
  api = await boot(db, { model });
  alice = await api.as("alice");
});
afterAll(async () => {
  await api.app.close();
  await close();
});

const read = async (id: string) => (await alice.req("GET", `/api/bootcamps/${id}`)).detail;
const ok = (r: Reply) => {
  expect(r.status, r.text).toBeLessThan(300);
  return r;
};

/** Neither the log nor the audit records hold the marker; both were written to. */
async function expectNoTrace() {
  expect(api.logged()).not.toBe("");
  expect(api.logged()).not.toContain(MARKER);
  const audit = await createRepositories(db).audit.list("cust_demo", 500);
  expect(audit.length).toBeGreaterThan(0);
  expect(JSON.stringify(audit)).not.toContain(MARKER);
}

/** A bootcamp with the marker in every field a person or the model can write. */
async function markedEverywhere(): Promise<BootcampDetail> {
  const { id } = ok(await alice.req("POST", "/api/bootcamps", { name: `Bakery ${MARKER}`, language: "en" })).detail.bootcamp;
  const path = `/api/bootcamps/${id}`;
  ok(await alice.req("POST", `${path}/preparation`, `${NOTES}\n${MARKER}`));
  await finished(api);
  const drafts = JSON.stringify((await read(id)).preparation.drafts);
  expect(drafts).toContain(MARKER);

  for (const question of QUESTION_IDS) {
    const { revision } = (await read(id)).bootcamp;
    const value: unknown = JSON.parse(marked(BAKERY_VALUES[question]));
    ok(await alice.req("PUT", `${path}/answers/${question}`, { revision, state: "answered", value }));
  }
  ok(await alice.req("POST", `${path}/stages/2/analysis`));
  await finished(api);
  const followUp = (await read(id)).reviews[1]?.followUps[0];
  expect(followUp?.question).toContain(MARKER);
  ok(await alice.req("PUT", `${path}/answers/${followUp?.id ?? ""}`, { revision: (await read(id)).bootcamp.revision, state: "answered", value: { text: MARKER } }));
  for (const edit of [
    { op: "add", id: "m-1", kind: "team", name: `New ${MARKER}` },
    { op: "rename", id: "team:office", name: `Office two ${MARKER}` },
    { op: "connect", id: "m-2", from: "team:m-1", to: "team:office", verb: `helps ${MARKER}`, fromMany: false, toMany: false },
  ]) {
    ok(await alice.req("PUT", `${path}/map`, { revision: (await read(id)).bootcamp.revision, edit }));
  }
  ok(await alice.req("POST", `${path}/plan`));
  await finished(api);
  return read(id);
}

describe("what is typed stays out of the log and the audit records", () => {
  it("in every field, while everything works", async () => {
    const d = await markedEverywhere();
    // The marker really is in every part.
    for (const question of QUESTION_IDS) {
      if (JSON.stringify(BAKERY_VALUES[question]) !== marked(BAKERY_VALUES[question])) expect(JSON.stringify(d.answers[question]), question).toContain(MARKER);
    }
    expect(d.plan.status).toBe("ready");
    for (const part of [d.bootcamp.name, d.plan.content?.insights, d.plan.content?.improvements, d.plan.content?.outline, d.map.items, d.map.links, d.answers.followUps]) expect(JSON.stringify(part)).toContain(MARKER);
    for (const file of ["report.md", "map.json"]) expect(ok(await alice.req("GET", `/api/bootcamps/${d.bootcamp.id}/${file}`)).text).toContain(MARKER);
    await expectNoTrace();
  });

  it("when a request is refused", async () => {
    const d = await markedEverywhere();
    const path = `/api/bootcamps/${d.bootcamp.id}`;
    const long = MARKER.repeat(3000);
    const { revision } = d.bootcamp;
    const refused = [
      await alice.req("POST", "/api/bootcamps", { name: long, language: "en" }),
      await alice.req("PUT", `${path}/answers/q1`, { revision, state: "answered", value: { text: long } }),
      await alice.req("PUT", `${path}/answers/q1`, { revision, state: "answered", value: { [MARKER]: MARKER } }),
      await alice.req("PUT", `${path}/answers/q1`, { revision: 1, state: "answered", value: { text: MARKER } }),
      await alice.req("PUT", `${path}/map`, { revision, edit: { op: "rename", id: "team:office", name: long } }),
      await alice.req("POST", `${path}/preparation`, long),
    ];
    for (const r of refused) expect([400, 409, 413]).toContain(r.status);
    await expectNoTrace();
  });

  it.each([
    ["can't be reached", () => { throw new ModelGatewayError("unavailable", `scripted: ${MARKER}`); }],
    ["fails in an unknown way", () => { throw new Error(`scripted: ${MARKER}`); }],
    ["answers with something else", () => `Sorry, ${MARKER} isn't clear.`],
  ])("when the model %s", async (_how, broken) => {
    const d = await markedEverywhere();
    const path = `/api/bootcamps/${d.bootcamp.id}`;
    // Notes are only sent to the model while there are open questions, so they need a bootcamp without answers.
    const { id: open } = ok(await alice.req("POST", "/api/bootcamps", { name: `Open ${MARKER}`, language: "en" })).detail.bootcamp;
    const works = model.reply;
    model.reply = broken;
    model.calls.length = 0;
    try {
      ok(await alice.req("POST", `/api/bootcamps/${open}/preparation`, `${NOTES}\n${MARKER} again`));
      await finished(api);
      expect(model.calls[0]?.messages[0]?.content).toContain(`${MARKER} again`);
      ok(await alice.req("PUT", `${path}/answers/q9`, { revision: d.bootcamp.revision, state: "answered", value: { text: `${MARKER} changed` } }));
      ok(await alice.req("POST", `${path}/stages/2/analysis`));
      ok(await alice.req("POST", `${path}/plan`));
      await finished(api);
    } finally {
      model.reply = works;
    }
    const after = await read(d.bootcamp.id);
    expect([(await read(open)).preparation.status, after.reviews[1]?.status, after.plan.status]).toEqual(["failed", "failed", "failed"]);
    await expectNoTrace();
  });

  it("when the database refuses every write, and names the row it refused", async () => {
    const d = await markedEverywhere();
    const path = `/api/bootcamps/${d.bootcamp.id}`;
    const { revision } = d.bootcamp;
    await db.execute("alter table bootcamps add constraint broken check (false) not valid");
    try {
      const failed = [
        await alice.req("POST", "/api/bootcamps", { name: MARKER, language: "en" }),
        await alice.req("PATCH", path, { revision, name: MARKER }),
        await alice.req("PUT", `${path}/answers/q1`, { revision, state: "answered", value: { text: MARKER } }),
        await alice.req("PUT", `${path}/map`, { revision, edit: { op: "rename", id: "team:office", name: MARKER } }),
        await alice.req("POST", `${path}/preparation`, MARKER),
        await alice.req("POST", `${path}/plan`),
      ];
      expect(failed.map((r) => r.status)).toEqual(failed.map(() => 500));
      for (const r of failed) expect(r.text).not.toContain(MARKER);
    } finally {
      await db.execute("alter table bootcamps drop constraint broken");
    }
    expect(api.logged()).toContain("Bootcamp storage failed");
    await expectNoTrace();
  });

  it("deleting removes the row with everything in it", async () => {
    const d = await markedEverywhere();
    const rows = async () => JSON.stringify(await db.execute(`select * from bootcamps where id = '${d.bootcamp.id}'`));
    expect(await rows()).toContain(MARKER);
    ok(await alice.req("DELETE", `/api/bootcamps/${d.bootcamp.id}`));
    expect(await rows()).not.toContain(d.bootcamp.id);
    expect((await alice.req("GET", `/api/bootcamps/${d.bootcamp.id}`)).status).toBe(404);
    await expectNoTrace();
  });
});
