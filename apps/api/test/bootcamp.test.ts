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
