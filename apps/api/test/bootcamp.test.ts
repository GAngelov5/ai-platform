/** Bootcamp over HTTP: real app, real migrations on in-process PostgreSQL, a scripted model. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { BootcampViewSchema } from "@platform/contracts";
import { createRepositories, type Database } from "@platform/database";
import { createTestDatabase } from "@platform/database/testing";
import { seedFixtures } from "@platform/worker/seed";
import { z } from "zod";
import { boot, reasonOf, type Booted, type Client } from "./bootcamp-client.js";

const FIXTURES_ROOT = fileURLToPath(new URL("../../../fixtures", import.meta.url));
const MARKER = "SECRET-MARKER-8K2P";

let db: Database;
let close: () => Promise<void>;
let api: Booted;

beforeAll(async () => {
  ({ db, close } = await createTestDatabase());
  await seedFixtures(db, FIXTURES_ROOT, "cust_demo");
  api = await boot(db);
});

afterAll(async () => {
  await api.app.close();
  await close();
});

const create = async (c: Client, name = "Bakery Ltd", language = "en") => {
  const r = await c.req("POST", "/api/bootcamps", { name, language });
  expect(r.status).toBe(201);
  return r.detail.bootcamp;
};

const put = (c: Client, id: string, question: string, body: { revision: number; state: string; value?: unknown; position?: string }) => c.req("PUT", `/api/bootcamps/${id}/answers/${question}`, body);

describe("starting, renaming and deleting a bootcamp", () => {
  it("creates one, lists it, reads it, renames it and deletes it", async () => {
    const alice = await api.as("alice");
    const made = await alice.req("POST", "/api/bootcamps", { name: "  Bakery Ltd ", language: "bg" });
    expect(made.status).toBe(201);
    const { bootcamp } = made.detail;
    expect(bootcamp).toMatchObject({ name: "Bakery Ltd", language: "bg", position: "prep", finished: false, planStatus: "none", revision: 1 });

    const list = await alice.req("GET", "/api/bootcamps");
    expect(z.array(BootcampViewSchema).parse(list.json).map((b) => b.id)).toContain(bootcamp.id);
    expect((await alice.req("GET", `/api/bootcamps/${bootcamp.id}`)).detail.bootcamp.name).toBe("Bakery Ltd");

    const renamed = await alice.req("PATCH", `/api/bootcamps/${bootcamp.id}`, { revision: 1, name: "Bakery & Sons" });
    expect(renamed.detail.bootcamp).toMatchObject({ name: "Bakery & Sons", revision: 2 });

    expect((await alice.req("DELETE", `/api/bootcamps/${bootcamp.id}`)).status).toBe(204);
    expect((await alice.req("GET", `/api/bootcamps/${bootcamp.id}`)).status).toBe(404);
    expect((await alice.req("DELETE", `/api/bootcamps/${bootcamp.id}`)).status).toBe(404);
  });

  it("lists where each plan is, without loading notes, answers, maps and plans", async () => {
    const alice = await api.as("alice");
    const b = await create(alice);
    const listed = async () => z.array(BootcampViewSchema).parse((await alice.req("GET", "/api/bootcamps")).json).find((x) => x.id === b.id)?.planStatus;
    const setPlan = (plan: { status: string; startedAt: string }) => db.execute(`update bootcamps set answers = '{}', plan = '${JSON.stringify(plan)}' where id = '${b.id}'`);
    expect(await listed()).toBe("none");
    await setPlan({ status: "pending", startedAt: new Date().toISOString() });
    expect(await listed()).toBe("pending");
    // Cut off by a restart long ago.
    await setPlan({ status: "pending", startedAt: "2020-01-01T00:00:00.000Z" });
    expect(await listed()).toBe("failed");
    await setPlan({ status: "ready", startedAt: "2020-01-01T00:00:00.000Z" });
    expect(await listed()).toBe("ready");

    const [row] = await createRepositories(db).bootcamps.listForOwner("cust_demo", "alice", 1);
    expect(Object.keys(row ?? {}).toSorted()).toEqual(["createdAt", "currentQuestion", "id", "language", "name", "planStartedAt", "planStatus", "revision", "status", "updatedAt"]);
    await alice.req("DELETE", `/api/bootcamps/${b.id}`);
  });

  it("refuses a save based on an old revision and keeps the newer one", async () => {
    const alice = await api.as("alice");
    const b = await create(alice);
    await alice.req("PATCH", `/api/bootcamps/${b.id}`, { revision: 1, name: "First tab" });
    const second = await alice.req("PATCH", `/api/bootcamps/${b.id}`, { revision: 1, name: "Second tab" });
    expect(second.status).toBe(409);
    expect(reasonOf(second)).toBe("bootcamp_conflict");
    expect((await alice.req("GET", `/api/bootcamps/${b.id}`)).detail.bootcamp.name).toBe("First tab");
  });

  it("moves to a question without counting it as a change", async () => {
    const alice = await api.as("alice");
    const b = await create(alice);
    const moved = await alice.req("PATCH", `/api/bootcamps/${b.id}`, { position: "q14" });
    expect(moved.detail.bootcamp).toMatchObject({ position: "q14", revision: 1 });
    expect((await alice.req("PATCH", `/api/bootcamps/${b.id}`, { position: "q28" })).status).toBe(400);
  });

  it("refuses an empty name, an unknown language and unknown fields", async () => {
    const alice = await api.as("alice");
    expect((await alice.req("POST", "/api/bootcamps", { name: "   ", language: "en" })).status).toBe(400);
    expect((await alice.req("POST", "/api/bootcamps", { name: "A", language: "de" })).status).toBe(400);
    expect((await alice.req("POST", "/api/bootcamps", { name: "A", language: "en", principalId: "bob" })).status).toBe(400);
  });
});

describe("answering questions", () => {
  it("saves, skips and marks as not known, and is all there when opened again", async () => {
    const alice = await api.as("alice");
    const b = await create(alice);
    const first = await put(alice, b.id, "q1", { revision: 1, state: "answered", value: { text: "Bread for hotels" }, position: "q2" });
    expect(first.status).toBe(200);
    expect(first.detail.bootcamp).toMatchObject({ position: "q2", revision: 2 });
    await put(alice, b.id, "q2", { revision: 2, state: "skipped", position: "q3" });
    await put(alice, b.id, "q3", { revision: 3, state: "unknown", position: "q4" });

    const later = await api.as("alice");
    const { detail } = await later.req("GET", `/api/bootcamps/${b.id}`);
    expect(detail.bootcamp.position).toBe("q4");
    expect(detail.answers).toEqual({ q1: { state: "answered", value: { text: "Bread for hotels" } }, q2: { state: "skipped" }, q3: { state: "unknown" } });
  });

  it("shows structured answers on the map straight away", async () => {
    const alice = await api.as("alice");
    const b = await create(alice, "Bakery", "bg");
    await put(alice, b.id, "q6", { revision: 1, state: "answered", value: { teams: [{ id: "o", name: "Офис", people: 3 }] } });
    await put(alice, b.id, "q7", { revision: 2, state: "answered", value: { items: [{ id: "e", name: "ERP" }] } });
    const { map } = (await put(alice, b.id, "q8", { revision: 3, state: "answered", value: { uses: [{ teamId: "o", systemId: "e" }] } })).detail;
    expect(map.items.map((i) => i.name)).toEqual(["Офис", "ERP"]);
    expect(map.links).toMatchObject([{ from: "team:o", to: "system:e", verb: "работи с" }]);
  });

  it("refuses a wrong type, an empty answer, an unknown question and an old revision, and keeps the answers", async () => {
    const alice = await api.as("alice");
    const b = await create(alice);
    await put(alice, b.id, "q1", { revision: 1, state: "answered", value: { text: "Bread" } });
    expect((await put(alice, b.id, "q1", { revision: 2, state: "answered", value: { items: [] } })).status).toBe(400);
    expect(reasonOf(await put(alice, b.id, "q1", { revision: 2, state: "answered", value: { text: "  " } }))).toBe("bootcamp_empty_answer");
    expect((await put(alice, b.id, "q28", { revision: 2, state: "skipped" })).status).toBe(404);
    expect((await put(alice, b.id, "q1", { revision: 1, state: "answered", value: { text: "Cakes" } })).status).toBe(409);
    expect((await alice.req("GET", `/api/bootcamps/${b.id}`)).detail.answers).toEqual({ q1: { state: "answered", value: { text: "Bread" } } });
  });

  it("takes a very long Bulgarian answer", async () => {
    const alice = await api.as("alice");
    const b = await create(alice);
    const causes = Array.from({ length: 7 }, (_, i) => ({ problemId: `p${i}`, why: "Щ".repeat(1500), tried: "Щ".repeat(1500) }));
    expect((await put(alice, b.id, "q23", { revision: 1, state: "answered", value: { causes } })).status).toBe(200);
  });

  it("answers 404 to another user and to an admin", async () => {
    const b = await create(await api.as("alice"));
    for (const other of ["bob", "dana"]) expect((await put(await api.as(other), b.id, "q1", { revision: 1, state: "skipped" })).status).toBe(404);
  });
});

describe("privacy", () => {
  it("answers 404 to another user and to an admin, and leaves the bootcamp alone", async () => {
    const alice = await api.as("alice");
    const b = await create(alice);
    for (const other of ["bob", "dana"]) {
      const c = await api.as(other);
      expect((await c.req("GET", `/api/bootcamps/${b.id}`)).status).toBe(404);
      expect((await c.req("PATCH", `/api/bootcamps/${b.id}`, { revision: 1, name: "Mine" })).status).toBe(404);
      expect((await c.req("DELETE", `/api/bootcamps/${b.id}`)).status).toBe(404);
      expect((await c.req("GET", "/api/bootcamps")).json).toEqual([]);
    }
    expect((await alice.req("GET", `/api/bootcamps/${b.id}`)).detail.bootcamp.name).toBe(b.name);
  });

  it("answers 404 for an id that isn't one", async () => {
    const alice = await api.as("alice");
    expect((await alice.req("GET", "/api/bootcamps/not-an-id")).status).toBe(404);
  });

  it("needs a signed-in user", async () => {
    expect((await fetch(`${api.base}/api/bootcamps`)).status).toBe(401);
  });

  it("writes no typed text to the log when the database fails, nor to the audit records", async () => {
    const alice = await api.as("alice");
    const b = await create(alice);
    await db.execute("alter table bootcamps add constraint no_marker check (name not like '%SECRET-MARKER%')");
    try {
      expect((await alice.req("POST", "/api/bootcamps", { name: MARKER, language: "en" })).status).toBe(500);
      expect((await alice.req("PATCH", `/api/bootcamps/${b.id}`, { revision: 1, name: MARKER })).status).toBe(500);
    } finally {
      await db.execute("alter table bootcamps drop constraint no_marker");
    }
    expect(api.logged()).toContain("Bootcamp storage failed");
    expect(api.logged()).not.toContain(MARKER);
    const audit = await createRepositories(db).audit.list("cust_demo", 500);
    expect(audit.some((r) => r.action === "bootcamp.created")).toBe(true);
    expect(JSON.stringify(audit)).not.toContain(b.name);
  });
});

describe("turning Bootcamp off", () => {
  it("is on by default, without a licence for it", async () => {
    const alice = await api.as("alice");
    expect((await alice.req("GET", "/api/config/public")).json).toMatchObject({ bootcampEnabled: true });
  });

  it("answers 404 on every route and says so in the public config", async () => {
    const off = await boot(db, { env: { BOOTCAMP_ENABLED: "false" } });
    try {
      const alice = await off.as("alice");
      expect((await alice.req("GET", "/api/config/public")).json).toMatchObject({ bootcampEnabled: false });
      expect((await alice.req("GET", "/api/bootcamps")).status).toBe(404);
      expect((await alice.req("POST", "/api/bootcamps", { name: "A", language: "en" })).status).toBe(404);
    } finally {
      await off.app.close();
    }
  });
});
