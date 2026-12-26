/** Starting, storing, retrying and adjusting the plan, over HTTP with a scripted model. */
import { fileURLToPath } from "node:url";
import { FakeModelGateway, ModelGatewayError } from "@platform/ai";
import type { BootcampAnswers, BootcampDetail, PlanAdjustments, PlanView } from "@platform/contracts";
import { createRepositories, type Database } from "@platform/database";
import { createTestDatabase } from "@platform/database/testing";
import { seedFixtures } from "@platform/worker/seed";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { boot, finished, reasonOf, ScriptedModel, type Booted, type Client } from "./bootcamp-client.js";
import { bakery } from "./bootcamp-fixtures.js";
import { goodPlan, isAnalysis } from "./bootcamp-replies.js";

let db: Database;
let close: () => Promise<void>;
let api: Booted;
let alice: Client;
const planned = () => JSON.stringify(goodPlan());
/** What the model answers when it writes the plan. Reading the last stage, which comes first, finds nothing. */
const plan = new ScriptedModel(planned);
const model = new ScriptedModel(async (req) => (isAnalysis(req) ? "{}" : (await plan.generate(req)).text));
let release = () => {};

beforeAll(async () => {
  ({ db, close } = await createTestDatabase());
  await seedFixtures(db, fileURLToPath(new URL("../../../fixtures", import.meta.url)), "cust_demo");
  api = await boot(db, { model });
  alice = await api.as("alice");
});
afterEach(async () => {
  release();
  await finished(api);
  plan.reply = planned;
  plan.calls.length = 0;
});
afterAll(async () => {
  await api.app.close();
  await close();
});

/** A bootcamp with these answers in the database, waiting at question 27. */
async function atTheLastQuestion(answers: BootcampAnswers = { ...bakery(), q27: undefined }, client = alice): Promise<BootcampDetail> {
  const { bootcamp } = (await client.req("POST", "/api/bootcamps", { name: "Bakery", language: "en" })).detail;
  await createRepositories(db).bootcamps.change("cust_demo", "alice", bootcamp.id, () => ({ answers, currentQuestion: "q27" }));
  return (await client.req("GET", `/api/bootcamps/${bootcamp.id}`)).detail;
}
/** Answers question 27 and waits until the plan is being written, which is after the last stage was read. */
const finish = async (d: BootcampDetail, client = alice, body: { state: string; value?: { text: string } } = { state: "answered", value: { text: "No wrong boxes." } }) => {
  let now = (await client.req("PUT", `/api/bootcamps/${d.bootcamp.id}/answers/q27`, { revision: d.bootcamp.revision, position: "done", ...body })).detail;
  while (now.plan.status === "none") now = (await client.req("GET", `/api/bootcamps/${d.bootcamp.id}`)).detail;
  return now;
};
const read = async (d: BootcampDetail) => (await alice.req("GET", `/api/bootcamps/${d.bootcamp.id}`)).detail;
const planOf = (d: BootcampDetail): PlanView => d.plan;
const writeAgain = (d: BootcampDetail) => alice.req("POST", `/api/bootcamps/${d.bootcamp.id}/plan`);
const adjust = (d: BootcampDetail, adjustments: PlanAdjustments) => alice.req("PATCH", `/api/bootcamps/${d.bootcamp.id}/plan`, { revision: d.bootcamp.revision, writtenAt: planOf(d).writtenAt ?? "", adjustments });

/** Holds the model's answer back until `release` is called. */
function gate() {
  const waiting: (() => void)[] = [];
  let open = false;
  plan.reply = () =>
    open
      ? planned()
      : new Promise((resolve) => {
          waiting.push(() => resolve(planned()));
        });
  release = () => {
    open = true;
    for (const answer of waiting) answer();
  };
  return { release };
}

async function withPlan() {
  const d = await finish(await atTheLastQuestion());
  await finished(api);
  return read(d);
}

describe("the plan starts by itself", () => {
  it("when question 27 is answered, and is there when the model is done", async () => {
    const held = gate();
    const d = await finish(await atTheLastQuestion());
    expect(d.bootcamp).toMatchObject({ finished: true, planStatus: "pending", position: "done" });
    expect(planOf(d)).toMatchObject({ status: "pending", content: null, error: null });
    held.release();
    await finished(api);
    const after = await read(d);
    expect(planOf(after)).toMatchObject({ status: "ready", outdated: false, writtenAt: expect.any(String), content: { goal: { success: "No wrong boxes." } } });
    expect(planOf(after).content?.improvements.length).toBeGreaterThanOrEqual(3);
    // A finishing job isn't a person's change.
    expect(after.bootcamp.revision).toBe(d.bootcamp.revision);
  });

  it.each(["skipped", "unknown"])("when question 27 is %s", async (state) => {
    const d = await finish(await atTheLastQuestion(), alice, { state });
    await finished(api);
    expect(planOf(await read(d)).status).toBe("ready");
  });

  it("once, also when it is asked for at the same time or question 27 is answered again", async () => {
    const held = gate();
    const d = await finish(await atTheLastQuestion());
    const replies = await Promise.all([writeAgain(d), writeAgain(d)]);
    expect(replies.map((r) => r.status)).toEqual([202, 202]);
    await finish(d);
    held.release();
    await finished(api);
    expect(plan.calls).toHaveLength(1);
  });

  it("not before the end", async () => {
    const d = await atTheLastQuestion();
    expect(reasonOf(await writeAgain(d))).toBe("bootcamp_not_finished");
    expect(planOf(d).status).toBe("none");
  });

  it("is only written and adjusted by the owner", async () => {
    const d = await withPlan();
    const bob = await api.as("bob");
    expect((await bob.req("POST", `/api/bootcamps/${d.bootcamp.id}/plan`)).status).toBe(404);
    expect((await bob.req("PATCH", `/api/bootcamps/${d.bootcamp.id}/plan`, { revision: d.bootcamp.revision, writtenAt: planOf(d).writtenAt, adjustments: planOf(d).adjustments })).status).toBe(404);
  });
});

describe("when the model fails", () => {
  it.each([
    ["timeout", () => Promise.reject(new ModelGatewayError("timeout", "slow"))],
    ["unavailable", () => Promise.reject(new ModelGatewayError("unavailable", "down"))],
    ["unavailable", () => Promise.reject(new Error("anything else"))],
    ["unusable", () => "Sorry, I can't."],
  ])("the plan says why (%s), keeps the answers and can be tried again", async (error, reply) => {
    plan.reply = reply;
    const d = await finish(await atTheLastQuestion());
    await finished(api);
    const failed = await read(d);
    expect(planOf(failed)).toMatchObject({ status: "failed", error, content: null });
    expect(failed.answers).toEqual({ ...bakery(), q27: { state: "answered", value: { text: "No wrong boxes." } } });

    plan.reply = planned;
    const retried = await writeAgain(failed);
    expect(planOf(retried.detail)).toMatchObject({ status: "pending", error: null });
    await finished(api);
    expect(planOf(await read(d)).status).toBe("ready");
  });

  it("says that the development model can't write a plan, without asking it", async () => {
    const fake = new FakeModelGateway();
    const dev = await boot(db, { model: fake });
    try {
      const client = await dev.as("alice");
      const d = await finish(await atTheLastQuestion(undefined, client), client);
      expect(planOf(d)).toMatchObject({ status: "failed", error: "fake_model" });
      expect(fake.calls).toHaveLength(0);
    } finally {
      await dev.app.close();
    }
  });

  it("notices a job that a restart cut off, and starts again", async () => {
    const d = await withPlan();
    const cutOff = { status: "pending", error: null, startedAt: "2026-01-01T00:00:00.000Z", content: null, adjustments: { problems: {}, improvements: {}, costPerHour: null }, basis: null, writtenAt: null };
    await createRepositories(db).bootcamps.change("cust_demo", "alice", d.bootcamp.id, () => ({ plan: cutOff }));
    const found = await read(d);
    expect(planOf(found)).toMatchObject({ status: "failed", error: "interrupted" });
    expect(found.bootcamp.planStatus).toBe("failed");
    await writeAgain(d);
    await finished(api);
    expect(planOf(await read(d)).status).toBe("ready");
  });

  it("keeps the old plan when writing it again fails", async () => {
    const d = await withPlan();
    plan.reply = () => "nothing";
    await writeAgain(d);
    await finished(api);
    expect(planOf(await read(d))).toMatchObject({ status: "failed", error: "unusable", content: planOf(d).content });
  });

  it("doesn't mind that the bootcamp was deleted meanwhile", async () => {
    const held = gate();
    const d = await finish(await atTheLastQuestion());
    expect((await alice.req("DELETE", `/api/bootcamps/${d.bootcamp.id}`)).status).toBe(204);
    held.release();
    await finished(api);
    expect((await alice.req("GET", `/api/bootcamps/${d.bootcamp.id}`)).status).toBe(404);
  });
});

describe("adjusting the estimates", () => {
  const change: PlanAdjustments = { problems: { "problem:wrong": { hours: 12 } }, improvements: { improvement1: { effort: 4, confidence: 50 } }, costPerHour: 15 };

  it("is saved without the model, and isn't a change of the answers", async () => {
    const d = await withPlan();
    plan.calls.length = 0;
    const adjusted = await adjust(d, change);
    expect(adjusted.status).toBe(200);
    expect(planOf(adjusted.detail)).toMatchObject({ adjustments: change, outdated: false, status: "ready" });
    expect(planOf(await read(d)).adjustments).toEqual(change);
    expect(plan.calls).toHaveLength(0);
    expect(reasonOf(await adjust(d, change))).toBe("bootcamp_conflict");
  });

  it("is refused without a plan, or with values off the scales", async () => {
    expect(reasonOf(await adjust(await atTheLastQuestion(), change))).toBe("bootcamp_no_plan");
    const d = await withPlan();
    expect((await alice.req("PATCH", `/api/bootcamps/${d.bootcamp.id}/plan`, { revision: d.bootcamp.revision, writtenAt: planOf(d).writtenAt, adjustments: { ...change, improvements: { a: { confidence: 90 } } } })).status).toBe(400);
  });

  it("is refused for a plan that was written again since: its improvements are other ones", async () => {
    const old = await withPlan();
    await writeAgain(old);
    await finished(api);
    const now = await read(old);
    // Writing the plan isn't counted as a person's change, so the revision alone doesn't tell.
    expect(now.bootcamp.revision).toBe(old.bootcamp.revision);
    expect(reasonOf(await adjust(old, change))).toBe("bootcamp_conflict");
    expect(planOf(await read(old)).adjustments).toEqual({ problems: {}, improvements: {}, costPerHour: null });
    expect((await adjust(now, change)).status).toBe(200);
  });

  it("is replaced when the plan is written again", async () => {
    const d = (await adjust(await withPlan(), change)).detail;
    await writeAgain(d);
    await finished(api);
    expect(planOf(await read(d)).adjustments).toEqual({ problems: {}, improvements: {}, costPerHour: null });
  });
});

describe("an outdated plan", () => {
  it("is one whose answers changed since; moving around or putting the answer back isn't a change", async () => {
    const d = await withPlan();
    const answer = async (revision: number, text: string) => (await alice.req("PUT", `/api/bootcamps/${d.bootcamp.id}/answers/q9`, { revision, state: "answered", value: { text } })).detail;
    const moved = (await alice.req("PATCH", `/api/bootcamps/${d.bootcamp.id}`, { position: "q3" })).detail;
    expect(planOf(moved).outdated).toBe(false);
    const changed = await answer(moved.bootcamp.revision, "Nobody decides.");
    expect(planOf(changed)).toMatchObject({ outdated: true, status: "ready" });
    expect(planOf(await answer(changed.bootcamp.revision, "Elena, the owner. If she is out, everybody waits.")).outdated).toBe(false);
  });

  it("is also one whose answers changed while it was being written", async () => {
    const held = gate();
    const d = await finish(await atTheLastQuestion());
    await alice.req("PUT", `/api/bootcamps/${d.bootcamp.id}/answers/q9`, { revision: d.bootcamp.revision, state: "skipped" });
    held.release();
    await finished(api);
    expect(planOf(await read(d))).toMatchObject({ status: "ready", outdated: true });
  });
});

describe("the record of what happened", () => {
  it("has the outcome and the model, but nothing anyone wrote", async () => {
    plan.reply = () => "MODEL-SECRET";
    const answers: BootcampAnswers = { ...bakery(), q1: { state: "answered", value: { text: "ANSWER-SECRET" } }, q27: undefined };
    const d = await finish(await atTheLastQuestion(answers));
    await finished(api);
    const audit = (await createRepositories(db).audit.list("cust_demo", 500)).filter((e) => e.resourceId === d.bootcamp.id && e.action === "bootcamp.plan.written");
    expect(audit).toMatchObject([{ outcome: "error", detail: { model: "bootcamp-test", failure: "unusable" } }]);
    expect(JSON.stringify(audit) + api.logged()).not.toMatch(/MODEL-SECRET|ANSWER-SECRET/);
  });
});
