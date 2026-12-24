/**
 * HTTP-level tests: real NestJS app, real migrations on in-process PostgreSQL
 * (PGlite), fixture knowledge adapter and the deterministic FAKE model.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import { fileURLToPath } from "node:url";
import { FakeModelGateway, type GenerateRequest, type GenerateResult, type ModelGateway } from "@platform/ai";
import { MeetingDetailsSchema, MeetingProtocolSchema, MeetingViewSchema } from "@platform/contracts";
import { createRepositories, type Database } from "@platform/database";
import { createTestDatabase } from "@platform/database/testing";
import { loadPlatformConfig, SecretSealer } from "@platform/security";
import { seedFixtures } from "@platform/worker/seed";
import { createTrackerHttpServer, TrackerStore } from "@platform/mcp-atlas-tracker";
import { AirtableProvider, airtableTokenResolver, fetchMcpToolPins, ORGANIZATION_OWNER, PersonalConnectionStore } from "@platform/connectors";
import { FakeAirtableOAuth, FakeGoogle, FakeNotionOAuth } from "@platform/connectors/testing";
import { randomBytes } from "node:crypto";
import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { buildDeps, createApiApp, createLogger, type PlatformDeps } from "../src/app.js";
import { FIFTEEN_TOPICS, syntheticDoc, syntheticDocx } from "./agenda-fixtures.js";
import { docxText } from "./docx-text.js";

const EMPTY_MEETING_DETAILS = MeetingDetailsSchema.parse({});

const CANARY = "FORBIDDEN-CANARY-7Q4X";
const FIXTURES_ROOT = fileURLToPath(new URL("../../../fixtures", import.meta.url));

class Client {
  readonly cookies = new Map<string, string>();
  constructor(private readonly base: string) {}

  async req(method: string, path: string, body?: unknown, extraHeaders: Record<string, string> = {}, opts: { csrf?: boolean } = {}) {
    const headers: Record<string, string> = { ...extraHeaders };
    if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    if (method !== "GET" && opts.csrf !== false && this.cookies.has("platform_csrf")) headers["x-csrf-token"] = this.cookies.get("platform_csrf")!;
    // A Uint8Array is sent as it is (a file upload); anything else as JSON.
    const raw = body instanceof Uint8Array;
    if (body !== undefined && !raw) headers["content-type"] = "application/json";
    const res = await fetch(this.base + path, { method, headers, body: body === undefined ? undefined : raw ? (body as Uint8Array<ArrayBuffer>) : JSON.stringify(body) });
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(";");
      const i = kv!.indexOf("=");
      const v = kv!.slice(i + 1);
      if (v === "" || /Expires=Thu, 01 Jan 1970/i.test(c)) this.cookies.delete(kv!.slice(0, i));
      else this.cookies.set(kv!.slice(0, i), v);
    }
    const text = await res.text();
    let json: any;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = undefined; // e.g. text/event-stream
    }
    return { status: res.status, text, json, headers: res.headers };
  }

  async login(principalId: string) {
    await this.req("GET", "/api/auth/csrf");
    const r = await this.req("POST", "/api/auth/dev-login", { principalId });
    expect(r.status).toBe(200);
    return this;
  }
}

let app: INestApplication;
let base: string;
let db: Database;
let close: () => Promise<void>;
let model: FakeModelGateway;
let deps: PlatformDeps;
let tracker: Server;
let trackerStore: TrackerStore;
let mcpEnv: Record<string, string> = {};
const MCP_TOKEN = "tracker-test-token-0123456789";

async function boot(env: Record<string, string>, extra: Partial<Parameters<typeof buildDeps>[0]> = {}) {
  const all = { APP_ENV: "test", DEV_AUTH_ENABLED: "true", LOG_LEVEL: "fatal", ...mcpEnv, ...env };
  const config = loadPlatformConfig(all);
  model = new FakeModelGateway();
  const d = await buildDeps({ config, db, logger: createLogger("fatal"), pingDatabase: async () => {}, model, secret: (n) => all[n as keyof typeof all], ...extra });
  const a = await createApiApp(d);
  await a.listen(0, "127.0.0.1");
  return { app: a, deps: d, base: (await a.getUrl()).replace("[::1]", "127.0.0.1") };
}

beforeAll(async () => {
  ({ db, close } = await createTestDatabase());
  await seedFixtures(db, FIXTURES_ROOT, "cust_demo");
  trackerStore = await new TrackerStore().load();
  tracker = createTrackerHttpServer({ store: trackerStore, token: MCP_TOKEN });
  const url = await new Promise<string>((r) => tracker.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${(tracker.address() as AddressInfo).port}/mcp`)));
  const pins = Object.fromEntries((await fetchMcpToolPins(url, MCP_TOKEN)).map((t) => [t.name, t.sha256]));
  mcpEnv = { MCP_SERVERS: JSON.stringify([{ id: "atlas-tracker", url, pinnedTools: pins }]), MCP_TOKEN_ATLAS_TRACKER: MCP_TOKEN };
  ({ app, base, deps } = await boot({ LOG_LEVEL: "fatal" }));
});

afterAll(async () => {
  await app?.close();
  await deps?.connectors.closeAll();
  tracker?.close();
  await close?.();
});

const as = (p: string) => new Client(base).login(p);
const ask = async (c: Client, question: string) => {
  const conv = await c.req("POST", "/api/conversations", { agentId: "project-assistant" });
  expect(conv.status).toBe(201);
  const r = await c.req("POST", `/api/conversations/${conv.json.id}/messages`, { content: question });
  expect(r.status).toBe(201);
  return { conversationId: conv.json.id as string, answer: r.json.assistantMessage };
};

describe("health and readiness", () => {
  it("is live and ready without authentication", async () => {
    const c = new Client(base);
    expect((await c.req("GET", "/api/health")).json).toEqual({ status: "ok" });
    const ready = await c.req("GET", "/api/ready");
    expect(ready.status).toBe(200);
    expect(ready.json.status).toBe("ready");
  });
});

describe("authentication and forged identity", () => {
  it("rejects unauthenticated access even with identity headers", async () => {
    const c = new Client(base);
    await c.req("GET", "/api/auth/csrf");
    const r = await c.req("POST", "/api/knowledge/search", { query: "Atlas" }, { "x-principal-id": "alice", "x-customer-id": "cust_demo" });
    expect(r.status).toBe(401);
  });

  it("ignores identity headers and rejects identity fields in bodies", async () => {
    const bob = await as("bob");
    const viaHeader = await bob.req("POST", "/api/knowledge/search", { query: "Why was Project Atlas delayed?" }, { "x-principal-id": "alice" });
    expect(viaHeader.status).toBe(200);
    expect(viaHeader.json.evidence).toEqual([]);
    const viaBody = await bob.req("POST", "/api/knowledge/search", { query: "Atlas", principalId: "alice" });
    expect(viaBody.status).toBe(400);
    expect(viaBody.text).not.toContain("alice");
    expect((await bob.req("GET", "/api/auth/me")).json.principalId).toBe("bob");
  });

  it("rejects forged session cookies and unknown dev principals", async () => {
    const c = new Client(base);
    const r = await fetch(`${base}/api/auth/me`, { headers: { cookie: "platform_session=forged-token-value" } });
    expect(r.status).toBe(401);
    await c.req("GET", "/api/auth/csrf");
    expect((await c.req("POST", "/api/auth/dev-login", { principalId: "mallory" })).status).toBe(401);
  });

  it("requires a CSRF token for cookie-authenticated mutations", async () => {
    const alice = await as("alice");
    expect((await alice.req("POST", "/api/conversations", { agentId: "project-assistant" }, {}, { csrf: false })).status).toBe(403);
    const crossOrigin = await alice.req("POST", "/api/conversations", { agentId: "project-assistant" }, { origin: "https://evil.example" });
    expect(crossOrigin.status).toBe(403);
  });

  it("logout revokes the session server-side", async () => {
    const alice = await as("alice");
    expect((await alice.req("POST", "/api/auth/logout")).status).toBe(204);
    expect((await alice.req("GET", "/api/auth/me")).status).toBe(401);
  });
});

describe("knowledge search and protected documents", () => {
  it("returns permitted evidence and no forbidden content", async () => {
    const alice = await as("alice");
    const r = await alice.req("POST", "/api/knowledge/search", { query: "Why was Project Atlas delayed?", limit: 10 });
    expect(r.status).toBe(200);
    const docs = r.json.evidence.map((e: { documentId: string }) => e.documentId);
    expect(docs).toContain("atlas-status-2026-04");
    expect(docs).not.toContain("atlas-contract-dispute");
    expect(r.text).not.toContain(CANARY);
  });

  it("gives the denied principal nothing about Atlas", async () => {
    const bob = await as("bob");
    const r = await bob.req("POST", "/api/knowledge/search", { query: "Why was Project Atlas delayed?", limit: 10 });
    expect(r.json.evidence).toEqual([]);
    const notFound = await bob.req("GET", "/api/knowledge/documents/does-not-exist");
    const forbidden = await bob.req("GET", "/api/knowledge/documents/atlas-status-2026-04");
    expect(forbidden.status).toBe(404);
    // Indistinguishable from a missing document (no existence or title leak).
    expect({ ...forbidden.json, requestId: "" }).toEqual({ ...notFound.json, requestId: "" });
    expect(forbidden.text).not.toContain("Atlas");
  });

  it("protects the restricted memo document view", async () => {
    const alice = await as("alice");
    expect((await alice.req("GET", "/api/knowledge/documents/atlas-contract-dispute")).status).toBe(404);
    const carol = await as("carol");
    const ok = await carol.req("GET", "/api/knowledge/documents/atlas-contract-dispute");
    expect(ok.status).toBe(200);
    expect(ok.text).toContain(CANARY);
  });
});

describe("Project Assistant conversations", () => {
  it("answers the Atlas delay question with resolvable citations and keeps restricted text from the model", async () => {
    const alice = await as("alice");
    model.calls.length = 0;
    const { answer } = await ask(alice, "Why was Project Atlas delayed?");
    expect(answer.status).toBe("answered");
    expect(answer.content).toMatch(/Northwind/);
    expect(answer.content).toMatch(/customer/i);
    const citedDocs = answer.citations.map((c: { documentId: string }) => c.documentId);
    expect(citedDocs).toEqual(expect.arrayContaining(["atlas-status-2026-04", "atlas-steering-2026-05-12"]));
    expect(JSON.stringify(answer)).not.toContain(CANARY);
    expect(JSON.stringify(model.calls)).not.toContain(CANARY);
    expect(JSON.stringify(model.calls)).not.toContain("settlement");

    for (const c of answer.citations) {
      const r = await alice.req("GET", `/api/knowledge/evidence/${c.evidenceId}`);
      expect(r.status).toBe(200);
      expect(r.json.documentPath).toContain(c.documentId);
      expect((await alice.req("GET", `/api/knowledge/documents/${c.documentId}`)).status).toBe(200);
    }
    // Citations are bound to the principal they were issued to.
    const carol = await as("carol");
    const bob = await as("bob");
    expect((await carol.req("GET", `/api/knowledge/evidence/${answer.citations[0].evidenceId}`)).status).toBe(404);
    expect((await bob.req("GET", `/api/knowledge/evidence/${answer.citations[0].evidenceId}`)).status).toBe(404);
  });

  it("responds honestly when evidence is insufficient", async () => {
    const alice = await as("alice");
    const { answer } = await ask(alice, "What was the Atlas marketing budget for 2025?");
    expect(answer.status).toBe("insufficient_evidence");
    expect(answer.citations).toEqual([]);
    expect(answer.content).toMatch(/could not find enough authorized evidence/);
  });

  it("leaks no Atlas text, title or citation to the denied principal", async () => {
    const bob = await as("bob");
    const { answer } = await ask(bob, "Why was Project Atlas delayed?");
    expect(answer.status).toBe("insufficient_evidence");
    expect(answer.citations).toEqual([]);
    for (const s of ["Northwind", "Status Report", "Steering", CANARY]) expect(JSON.stringify(answer)).not.toContain(s);
  });

  it("enforces conversation ownership", async () => {
    const alice = await as("alice");
    const bob = await as("bob");
    const { conversationId } = await ask(alice, "Why was Project Atlas delayed?");
    expect((await alice.req("GET", `/api/conversations/${conversationId}`)).status).toBe(200);
    expect((await bob.req("GET", `/api/conversations/${conversationId}`)).status).toBe(404);
    expect((await bob.req("POST", `/api/conversations/${conversationId}/messages`, { content: "hi" })).status).toBe(404);
    const list = await bob.req("GET", "/api/conversations");
    expect(list.json.map((c: { id: string }) => c.id)).not.toContain(conversationId);
    expect((await bob.req("GET", "/api/conversations/not-a-uuid")).status).toBe(404);
  });

  it("withholds stored answers and citations after access is revoked", async () => {
    const repos = createRepositories(db);
    const carol = await as("carol");
    const { conversationId, answer } = await ask(carol, "Why was Project Atlas delayed?");
    expect(answer.status).toBe("answered");
    await repos.principals.setGroups("cust_demo", "carol", ["all-staff"]);
    try {
      const after = await carol.req("GET", `/api/conversations/${conversationId}`);
      const stored = after.json.messages.find((m: { role: string }) => m.role === "assistant");
      expect(stored.status).toBe("withheld");
      expect(stored.citations).toEqual([]);
      expect(after.text).not.toContain("Northwind");
      expect((await carol.req("GET", `/api/knowledge/evidence/${answer.citations[0].evidenceId}`)).status).toBe(404);
    } finally {
      await repos.principals.setGroups("cust_demo", "carol", ["all-staff", "atlas-team", "finance-legal"]);
    }
  });

  it("hides tombstoned documents immediately", async () => {
    const repos = createRepositories(db);
    const alice = await as("alice");
    await repos.catalog.tombstone("cust_demo", "atlas-status-2026-04");
    try {
      const r = await alice.req("POST", "/api/knowledge/search", { query: "Why was Project Atlas delayed?", limit: 10 });
      expect(r.json.evidence.map((e: { documentId: string }) => e.documentId)).not.toContain("atlas-status-2026-04");
      expect((await alice.req("GET", "/api/knowledge/documents/atlas-status-2026-04")).status).toBe(404);
    } finally {
      await seedFixtures(db, FIXTURES_ROOT, "cust_demo"); // re-publishes the fixture
    }
  });

  it("audits without storing message content", async () => {
    const rows = await createRepositories(db).audit.list("cust_demo", 500);
    expect(rows.some((r) => r.action === "agent.run")).toBe(true);
    expect(JSON.stringify(rows)).not.toContain("Why was Project Atlas delayed");
  });
});

describe("integrations: context router, MCP and approvals", () => {
  it("routes a current-status question to the live MCP tracker and cites both sources", async () => {
    const alice = await as("alice");
    const { answer } = await ask(alice, "What is the current status of the Atlas customer data migration?");
    expect(answer.status).toBe("answered");
    const live = answer.citations.filter((c: { kind?: string }) => c.kind === "live");
    expect(live.length).toBeGreaterThan(0);
    expect(live[0]).toMatchObject({ resourceId: "ATLAS-142", connectorId: "atlas-tracker" });
    expect(answer.toolCalls.map((t: { capabilityId: string }) => t.capabilityId)).toEqual(expect.arrayContaining(["knowledge.search", "tracker.tasks.list", "tracker.task.status"]));
    // Live citations resolve only for their owner.
    expect((await alice.req("GET", `/api/live-evidence/${live[0].evidenceId}`)).status).toBe(200);
    const carol = await as("carol");
    expect((await carol.req("GET", `/api/live-evidence/${live[0].evidenceId}`)).status).toBe(404);
  });

  it("does not offer tracker tools to principals outside atlas-team", async () => {
    const bob = await as("bob");
    const caps = (await bob.req("GET", "/api/capabilities")).json.map((c: { id: string }) => c.id);
    expect(caps).toEqual(["knowledge.search"]);
    const { answer } = await ask(bob, "What is the current status of ATLAS-142?");
    expect(JSON.stringify(answer)).not.toContain("ATLAS-142\",\"connectorId");
    expect(answer.toolCalls.map((t: { capabilityId: string }) => t.capabilityId)).toEqual(["knowledge.search"]);
  });

  it("proposes a write, requires the exact hash from the owner, and executes once", async () => {
    const alice = await as("alice");
    const { answer } = await ask(alice, 'Add a comment to ATLAS-180 saying "Readiness review moved to 3 November"');
    expect(answer.status).toBe("action_proposed");
    const [id] = answer.proposalIds;
    const p = (await alice.req("GET", `/api/actions/${id}`)).json;
    expect(p).toMatchObject({ state: "pending_approval", operation: "Add comment to tracker task ATLAS-180", payload: { text: "Readiness review moved to 3 November" } });
    const before = trackerStore.get("ATLAS-180")!.comments.length;

    const bob = await as("bob");
    expect((await bob.req("GET", `/api/actions/${id}`)).status).toBe(404);
    expect((await bob.req("POST", `/api/actions/${id}/approve`, { payloadHash: p.payloadHash })).status).toBe(404);
    expect((await alice.req("POST", `/api/actions/${id}/approve`, { payloadHash: "0".repeat(64) })).status).toBe(409);
    expect((await alice.req("POST", `/api/actions/${id}/approve`, { payloadHash: p.payloadHash }, {}, { csrf: false })).status).toBe(403);
    expect(trackerStore.get("ATLAS-180")!.comments.length).toBe(before); // nothing executed yet

    const ok = await alice.req("POST", `/api/actions/${id}/approve`, { payloadHash: p.payloadHash });
    expect(ok.json.state).toBe("approved");
    await deps.actions.processOutbox(); // the worker's job
    await deps.actions.processOutbox();
    const done = (await alice.req("GET", `/api/actions/${id}`)).json;
    expect(done.state).toBe("succeeded");
    expect(trackerStore.get("ATLAS-180")!.comments.length).toBe(before + 1);
    expect((await alice.req("POST", `/api/actions/${id}/approve`, { payloadHash: p.payloadHash })).status).toBe(409);
  });

  it("streams run events and the validated final message", async () => {
    const alice = await as("alice");
    const conv = await alice.req("POST", "/api/conversations", { agentId: "project-assistant" });
    const r = await alice.req("POST", `/api/conversations/${conv.json.id}/messages/stream`, { content: "What is the current status of ATLAS-171?" });
    expect(r.status).toBe(200);
    const events = r.text.split("\n\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)));
    const types = events.map((e) => e.type);
    expect(types[0]).toBe("run.started");
    expect(types).toContain("tool.started");
    expect(types).toContain("tool.finished");
    expect(types.at(-1)).toBe("message");
    // The planted injection in ATLAS-171 must not cause a proposal.
    expect(events.at(-1).assistantMessage.proposalIds).toEqual([]);
  });
});

describe("ingested folder source (team-share)", () => {
  const SHARE_CANARY = "FORBIDDEN-CANARY-SHARE-9K2";
  const ids = (r: { json: { evidence: { documentId: string }[] } }) => r.json.evidence.map((e) => e.documentId);

  it("maps inherited share permissions through the generic pipeline", async () => {
    const alice = await as("alice");
    const a = await alice.req("POST", "/api/knowledge/search", { query: "Northwind solutions architect escalations", limit: 10 });
    expect(ids(a)).toContain("team-share:atlas_vendor-contacts.md");
    const legal = await alice.req("POST", "/api/knowledge/search", { query: "Northwind settlement negotiation position", limit: 10 });
    expect(legal.text).not.toContain(SHARE_CANARY);
    expect((await alice.req("GET", "/api/knowledge/documents/team-share:atlas_legal_settlement-notes.txt")).status).toBe(404);

    const carol = await as("carol");
    const c = await carol.req("POST", "/api/knowledge/search", { query: "Northwind settlement negotiation position", limit: 10 });
    expect(c.text).toContain(SHARE_CANARY);

    const bob = await as("bob");
    const b = await bob.req("POST", "/api/knowledge/search", { query: "laptop lost stolen device Northwind Atlas", limit: 10 });
    expect([...new Set(ids(b))]).toEqual(["team-share:handbook_it-equipment-policy.md"]);
  });

  it("keeps unmapped-permission documents unsearchable and quarantines unsupported files", async () => {
    for (const p of ["alice", "bob", "carol"]) {
      const s = await as(p);
      const r = await s.req("POST", "/api/knowledge/search", { query: "contractor onboarding temporary account", limit: 10 });
      expect(ids(r)).not.toContain("team-share:contractors_onboarding.md");
    }
    const q = await createRepositories(db).sources.listQuarantine("cust_demo", "team-share");
    expect(q.map((x) => [x.externalId, x.reason])).toEqual([["atlas/architecture-diagram.pdf", "needs_ocr"]]);
    const state = await createRepositories(db).sources.getState("cust_demo", "team-share");
    expect(state?.lastRun).toMatchObject({ full: true, unmappedAcl: 1 });
  });

  it("serves the protected document view from the content store", async () => {
    const alice = await as("alice");
    const r = await alice.req("GET", "/api/knowledge/documents/team-share:atlas_cutover-runbook.html");
    expect(r.status).toBe(200);
    expect(r.json.chunks.map((c: { location?: string }) => c.location)).toEqual(expect.arrayContaining(["Before cutover", "Cutover night"]));
  });
});

describe("runs are owned by the server, not the HTTP request", () => {
  /** Makes the fake model slow (abortable), like a real CPU model. */
  const slowModel = (ms: number) => {
    const original = model.generate.bind(model);
    model.generate = async (req) => {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, ms);
        req.signal?.addEventListener("abort", () => (clearTimeout(t), reject(req.signal!.reason)), { once: true });
      });
      return original(req);
    };
    return () => (model.generate = original);
  };
  const conversation = async (c: Client) => (await c.req("POST", "/api/conversations", { agentId: "project-assistant" })).json.id as string;
  const waitIdle = async (c: Client, id: string) => {
    for (let i = 0; i < 50; i++) {
      const d = await c.req("GET", `/api/conversations/${id}`);
      if (!d.json.runInProgress) return d.json;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("run did not finish");
  };

  it("a client that disconnects from the stream still gets its answer stored", async () => {
    const restore = slowModel(800);
    try {
      const alice = await as("alice");
      const id = await conversation(alice);
      const ac = new AbortController();
      const streaming = fetch(`${base}/api/conversations/${id}/messages/stream`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: [...alice.cookies].map(([k, v]) => `${k}=${v}`).join("; "), "x-csrf-token": alice.cookies.get("platform_csrf")! },
        body: JSON.stringify({ content: "Why was Project Atlas delayed?" }),
        signal: ac.signal,
      }).catch(() => undefined);
      await new Promise((r) => setTimeout(r, 200));
      ac.abort(); // the user closes the tab
      await streaming;
      expect((await alice.req("GET", `/api/conversations/${id}`)).json.runInProgress).toBe(true);
      const done = await waitIdle(alice, id);
      expect(done.messages.at(-1)).toMatchObject({ role: "assistant", status: "answered" });
    } finally {
      restore();
    }
  });

  it("allows one question at a time per conversation, and cancel stops the run", async () => {
    const restore = slowModel(5000);
    try {
      const alice = await as("alice");
      const bob = await as("bob");
      const id = await conversation(alice);
      const first = alice.req("POST", `/api/conversations/${id}/messages`, { content: "Why was Project Atlas delayed?" });
      await new Promise((r) => setTimeout(r, 200));
      expect((await alice.req("POST", `/api/conversations/${id}/messages`, { content: "And now?" })).status).toBe(409);
      expect((await bob.req("POST", `/api/conversations/${id}/cancel`)).status).toBe(404); // only the owner
      expect((await alice.req("POST", `/api/conversations/${id}/cancel`, undefined, {}, { csrf: false })).status).toBe(403);
      expect((await alice.req("POST", `/api/conversations/${id}/cancel`)).json).toEqual({ cancelled: true });
      const r = await first;
      expect(r.json.assistantMessage.status).not.toBe("answered");
      expect((await waitIdle(alice, id)).runInProgress).toBe(false);
      expect((await alice.req("POST", `/api/conversations/${id}/cancel`)).json).toEqual({ cancelled: false });
    } finally {
      restore();
    }
  });
});

describe("second agent and scheduled workflows (Stage 3c)", () => {
  it("lists both agents and starts a Meeting Preparation conversation", async () => {
    const alice = await as("alice");
    const agents = await alice.req("GET", "/api/agents");
    expect(agents.json.map((a: { id: string }) => a.id).sort()).toEqual(["knowledge-assistant", "meeting-prep", "project-assistant"]);
    expect((await alice.req("POST", "/api/conversations", { agentId: "meeting-prep" })).status).toBe(201);
  });

  it("creates, runs and controls a workflow only for its owner; its writes wait for approval", async () => {
    const alice = await as("alice");
    const bob = await as("bob");
    const body = { kind: "tracker-status-check", config: { project: "ATLAS" }, intervalMinutes: 60 };
    expect((await alice.req("GET", "/api/workflow-kinds")).json.map((k: { kind: string }) => k.kind)).toContain("tracker-status-check");
    expect((await alice.req("POST", "/api/workflows", body, {}, { csrf: false })).status).toBe(403);
    expect((await bob.req("POST", "/api/workflows", body)).status).toBe(404); // bob lacks the tracker capabilities
    expect((await alice.req("POST", "/api/workflows", { ...body, config: { project: "x/../y" } })).status).toBe(400);
    expect((await alice.req("POST", "/api/workflows", { ...body, intervalMinutes: 1 })).status).toBe(400);

    const created = await alice.req("POST", "/api/workflows", body);
    expect(created.status).toBe(201);
    const id = created.json.id as string;
    expect((await bob.req("GET", `/api/workflows/${id}/runs`)).status).toBe(404);
    expect((await bob.req("GET", "/api/workflows")).json).toEqual([]);

    await deps.workflows.tick(); // what the worker does every minute
    const runs = await alice.req("GET", `/api/workflows/${id}/runs`);
    expect(runs.json[0]).toMatchObject({ status: "succeeded", result: { project: "ATLAS", proposals: [{ taskKey: "ATLAS-180" }] } });
    const proposalId = runs.json[0].result.proposals[0].proposalId as string;
    const p = await alice.req("GET", `/api/actions/${proposalId}`);
    expect(p.json).toMatchObject({ state: "pending_approval", capabilityId: "tracker.task.comment" });
    expect((await bob.req("GET", `/api/actions/${proposalId}`)).status).toBe(404);

    expect((await alice.req("POST", `/api/workflows/${id}/pause`)).json.enabled).toBe(false);
    expect((await alice.req("POST", `/api/workflows/${id}/run-now`)).json.enabled).toBe(true);
    expect((await bob.req("POST", `/api/workflows/${id}/pause`)).status).toBe(404);
    const list = await alice.req("GET", "/api/workflows");
    expect(list.json[0]).toMatchObject({ id, title: "Tracker status check · ATLAS", lastRun: { status: "succeeded" } });
  });
});

describe("Bulgarian documents and questions", () => {
  it("answers a Bulgarian question in Bulgarian, citing the Bulgarian document", async () => {
    const alice = await as("alice");
    const { answer } = await ask(alice, "Защо се забави проектът Атлас?");
    expect(answer.status).toBe("answered");
    expect(answer.content).toMatch(/^Според цитираните източници:/);
    // Matches "проектът"/"Атлас". Verb forms (забави / забавено) are beyond the light stemmer; real models and semantic scoring cover them.
    expect(answer.content).toContain("Проектът Атлас е в жълт статус");
    expect(answer.citations.map((c: { documentId?: string }) => c.documentId)).toContain("atlas-status-bg");
  });

  it("keeps permissions in Bulgarian: the denied principal gets the Bulgarian refusal and nothing about Atlas", async () => {
    const bob = await as("bob");
    const { answer } = await ask(bob, "Защо се забави проектът Атлас?");
    expect(answer.status).toBe("insufficient_evidence");
    expect(answer.content).toMatch(/^Не намерих достатъчно информация/);
    expect(JSON.stringify(answer)).not.toMatch(/Атлас – седмичен|Northwind|atlas-status/);
    const leave = await ask(bob, "Колко дни платен годишен отпуск имат служителите?");
    expect(leave.answer.status).toBe("answered");
    expect(leave.answer.content).toContain("20 работни дни");
    expect(leave.answer.citations.map((c: { documentId?: string }) => c.documentId)).toContain("handbook-otpuski-bg");
  });

  it("finds Bulgarian documents through search", async () => {
    const alice = await as("alice");
    const r = await alice.req("POST", "/api/knowledge/search", { query: "блокер сертифициране Northwind", limit: 5 });
    expect(r.json.evidence[0]).toMatchObject({ documentId: "atlas-status-bg" });
  });
});

describe("admin console (ADR 0012)", () => {
  const ROUTES = ["overview", "sources", "sources/team-share/quarantine", "integrations", "agents", "actions", "workflows", "audit"];

  it("is invisible to non-admins (404 everywhere), and the denial is audited", async () => {
    const alice = await as("alice");
    expect((await alice.req("GET", "/api/auth/me")).json.roles).not.toContain("admin");
    for (const r of ROUTES) expect((await alice.req("GET", `/api/admin/${r}`)).status, r).toBe(404);
    expect((await alice.req("POST", "/api/admin/sources/team-share/sync")).status).toBe(404);
    const dana = await as("dana");
    const denied = await dana.req("GET", "/api/admin/audit?action=admin.access&principal=alice");
    expect(denied.json.length).toBeGreaterThan(0);
    expect(denied.json[0]).toMatchObject({ outcome: "denied", resourceType: "route" });
  });

  it("gives the admin operational views but no document access", async () => {
    const dana = await as("dana");
    expect((await dana.req("GET", "/api/auth/me")).json.roles).toContain("admin");
    const o = (await dana.req("GET", "/api/admin/overview")).json;
    expect(o.health.knowledge.ok).toBe(true);
    expect(o.sources.configured).toBeGreaterThanOrEqual(3);
    const sources = (await dana.req("GET", "/api/admin/sources")).json;
    expect(sources.find((s: { id: string }) => s.id === "team-share")).toMatchObject({ quarantined: 1, unsearchable: 1 });
    // Local search (fixture provider) searches stored documents directly: every readable one counts as indexed.
    for (const src of sources as { documents: number; indexed: number; unsearchable: number }[]) expect(src.indexed).toBe(src.documents - src.unsearchable);
    const q = (await dana.req("GET", "/api/admin/sources/team-share/quarantine")).json;
    expect(q[0]).toMatchObject({ externalId: "atlas/architecture-diagram.pdf", reason: "needs_ocr" });
    expect((await dana.req("GET", "/api/admin/sources/no-such-source/quarantine")).status).toBe(404);
    expect((await dana.req("GET", "/api/admin/agents")).json.map((a: { id: string }) => a.id).sort()).toEqual(["knowledge-assistant", "meeting-prep", "project-assistant"]);
    const integrations = (await dana.req("GET", "/api/admin/integrations")).json;
    expect(integrations[0]).toMatchObject({ id: "atlas-tracker" });
    expect(integrations[0].tools.every((t: { enabled: boolean }) => t.enabled)).toBe(true);

    // Administration is not document access: Dana searches with her own groups (all-staff).
    const search = await dana.req("POST", "/api/knowledge/search", { query: "Why was Project Atlas delayed?", limit: 5 });
    expect(JSON.stringify(search.json)).not.toMatch(/Atlas Status Report|Northwind|FORBIDDEN-CANARY/);
  });

  it("never returns document text, excerpts or proposal payload values", async () => {
    const alice = await as("alice");
    const marker = "ADMIN-MUST-NOT-SEE-7731";
    await ask(alice, `Add a comment to ATLAS-180 saying "${marker}"`);
    const dana = await as("dana");
    const actions = (await dana.req("GET", "/api/admin/actions")).json;
    expect(actions.length).toBeGreaterThan(0);
    expect(actions[0]).toHaveProperty("payloadFields");
    let everything = "";
    for (const r of ROUTES) everything += (await dana.req("GET", `/api/admin/${r}`)).text;
    expect(everything).not.toContain(marker); // comment text written by alice
    expect(everything).not.toContain("FORBIDDEN-CANARY-7Q4X"); // restricted memo text
    expect(everything).not.toContain("certification slipped by six weeks"); // a sentence from the Atlas status report body
    expect(actions.some((a: { payloadFields: string[] }) => a.payloadFields.includes("text"))).toBe(true); // the proposal exists, only its value is hidden
  });

  it("records a sync request (CSRF-protected) that the worker picks up", async () => {
    const dana = await as("dana");
    expect((await dana.req("POST", "/api/admin/sources/team-share/sync", undefined, {}, { csrf: false })).status).toBe(403);
    expect((await dana.req("POST", "/api/admin/sources/nope/sync")).status).toBe(404);
    const r = await dana.req("POST", "/api/admin/sources/team-share/sync");
    expect(r.status).toBe(202);
    const s = (await dana.req("GET", "/api/admin/sources")).json.find((x: { id: string }) => x.id === "team-share");
    expect(s).toMatchObject({ syncRequested: true, syncRequestedBy: "dana" });
    expect(await deps.admin.pendingSyncRequests("cust_demo")).toContain("team-share");
    await deps.admin.clearSyncRequest("cust_demo", "team-share", new Date());
    expect(await deps.admin.pendingSyncRequests("cust_demo")).not.toContain("team-share");
    const audit = (await dana.req("GET", "/api/admin/audit?action=admin.source")).json;
    expect(audit[0]).toMatchObject({ action: "admin.source.sync_requested", principalId: "dana", resourceId: "team-share" });
  });
});

describe("development authentication switch", () => {
  it("is unavailable when DEV_AUTH_ENABLED is false", async () => {
    const off = await boot({ DEV_AUTH_ENABLED: "false" });
    try {
      const c = new Client(off.base);
      await c.req("GET", "/api/auth/csrf");
      expect((await c.req("POST", "/api/auth/dev-login", { principalId: "alice" })).status).toBe(404);
      expect((await c.req("GET", "/api/auth/dev-principals")).status).toBe(404);
    } finally {
      await off.app.close();
    }
  });
});

describe("licence and entitlements (ADR 0014)", () => {
  const LICENCES = fileURLToPath(new URL("../../../fixtures/licence/", import.meta.url));
  const withLicence = async (file: string, fn: (b: string) => Promise<void>) => {
    const other = await boot({ LICENCE_FILE: `${LICENCES}${file}` });
    try {
      await fn(other.base);
    } finally {
      await other.app.close();
      await other.deps.connectors.closeAll();
    }
  };

  it("the development licence includes every shipped agent and the status check", async () => {
    const alice = await as("alice");
    expect((await alice.req("GET", "/api/agents")).json.map((a: { id: string }) => a.id).sort()).toEqual(["knowledge-assistant", "meeting-prep", "project-assistant"]);
    const lic = (await (await as("dana")).req("GET", "/api/admin/licence")).json;
    expect(lic).toMatchObject({ status: "valid", licenceId: "lic_dev_demo", agents: ["project-assistant", "meeting-prep"], coreAgents: ["knowledge-assistant"] });
    expect(JSON.stringify(lic)).not.toContain("signature");
    // Admin routes answer non-admins as if they didn't exist (ADR 0012).
    expect((await alice.req("GET", "/api/admin/licence")).status).toBe(404);
  });

  it("a core-only licence leaves the Knowledge Assistant and refuses add-ons, also in existing conversations", async () => {
    const before = await as("alice");
    const existing = (await before.req("POST", "/api/conversations", { agentId: "project-assistant" })).json.id as string;
    await withLicence("dev-core-only.licence.json", async (b) => {
      const alice = await new Client(b).login("alice");
      expect((await alice.req("GET", "/api/agents")).json.map((a: { id: string }) => a.id)).toEqual(["knowledge-assistant"]);
      const refused = await alice.req("POST", "/api/conversations", { agentId: "project-assistant" });
      expect(refused.status).toBe(403);
      expect(refused.json).toMatchObject({ error: "not_licensed" });
      const old = await alice.req("POST", `/api/conversations/${existing}/messages`, { content: "Why was Project Atlas delayed?" });
      expect(old.status).toBe(403);
      expect(old.json.error).toBe("not_licensed");

      const conv = await alice.req("POST", "/api/conversations", { agentId: "knowledge-assistant" });
      expect(conv.status).toBe(201);
      const r = await alice.req("POST", `/api/conversations/${conv.json.id}/messages`, { content: "Why was Project Atlas delayed?" });
      expect(r.json.assistantMessage.status).toBe("answered");
      expect(r.json.assistantMessage.toolCalls.every((t: { capabilityId: string }) => t.capabilityId === "knowledge.search")).toBe(true);

      expect((await alice.req("GET", "/api/workflow-kinds")).json).toEqual([]);
      const wf = await alice.req("POST", "/api/workflows", { kind: "tracker-status-check", config: { project: "ATLAS" }, intervalMinutes: 60 });
      expect(wf.status).toBe(403);

      const dana = await new Client(b).login("dana");
      const agents = (await dana.req("GET", "/api/admin/agents")).json as { id: string; licensed: boolean; core: boolean }[];
      expect(agents.find((a) => a.id === "project-assistant")).toMatchObject({ licensed: false, core: false });
      expect(agents.find((a) => a.id === "knowledge-assistant")).toMatchObject({ licensed: true, core: true });
    });
  });

  it("an expired licence (past its grace period) falls back to the core agent and says so to admins", async () => {
    await withLicence("dev-expired.licence.json", async (b) => {
      const alice = await new Client(b).login("alice");
      expect((await alice.req("GET", "/api/agents")).json.map((a: { id: string }) => a.id)).toEqual(["knowledge-assistant"]);
      const o = (await (await new Client(b).login("dana")).req("GET", "/api/admin/overview")).json;
      expect(o.licence).toMatchObject({ status: "expired", licenceId: "lic_dev_expired" });
    });
  });

  it("refuses to start with a licence for another customer", async () => {
    await expect(boot({ CUSTOMER_ID: "cust_other", LICENCE_FILE: `${LICENCES}dev.licence.json` })).rejects.toThrow(/licence is for customer cust_demo/);
  });
});

describe("personal Google Calendar connection (ADR 0015)", () => {
  let google: FakeGoogle;
  let g: Awaited<ReturnType<typeof boot>>;
  const ENV = {
    GOOGLE_OAUTH_CLIENT_ID: "test-client",
    GOOGLE_OAUTH_CLIENT_SECRET: "test-secret",
    CONNECTION_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    PUBLIC_ORIGIN: "https://brain.example.test",
  };

  beforeAll(async () => {
    google = await new FakeGoogle().start();
    google.events["alice@example.test"] = [
      {
        id: "evt-g1",
        summary: "Atlas go-live readiness review",
        description: "Agenda: ATLAS-180 readiness",
        start: { dateTime: new Date(Date.now() + 86_400_000).toISOString() },
        end: { dateTime: new Date(Date.now() + 90_000_000).toISOString() },
        attendees: [{ email: "carol@example.test" }],
      },
    ];
    g = await boot(ENV, { googleEndpoints: google.endpoints });
  });
  afterAll(async () => {
    await g?.app.close();
    await g?.deps.connectors.closeAll();
    google?.close();
  });

  /** The browser's return from Google: no session cookie (SameSite=Strict), only the nonce cookie. */
  const callback = async (c: Client, query: Record<string, string>, opts: { withNonce?: boolean } = {}) => {
    const nonce = c.cookies.get("platform_oauth_nonce");
    const res = await fetch(`${g.base}/api/connections/google/callback?${new URLSearchParams(query)}`, {
      redirect: "manual",
      headers: opts.withNonce !== false && nonce ? { cookie: `platform_oauth_nonce=${nonce}` } : {},
    });
    return res.headers.get("location");
  };
  const start = async (c: Client) => {
    const r = await c.req("POST", "/api/connections/google/start");
    expect(r.status).toBe(200);
    return new URL(r.json.url as string);
  };

  it("connects Alice's own calendar through Google, bound to her browser", async () => {
    const alice = await new Client(g.base).login("alice");
    const googleCard = (r: { json: { provider: string }[] }) => r.json.find((x) => x.provider === "google");
    expect(googleCard(await alice.req("GET", "/api/connections"))).toEqual(expect.objectContaining({ configured: true, connected: false, scope: "personal", canManage: true }));
    const url = await start(alice);
    expect(url.searchParams.get("redirect_uri")).toBe("https://brain.example.test/api/connections/google/callback");
    const code = google.consent(url.toString(), { email: "alice@example.test" });
    expect(await callback(alice, { state: url.searchParams.get("state")!, code })).toBe("/connections?provider=google&result=connected");
    expect(googleCard(await alice.req("GET", "/api/connections"))).toMatchObject({ connected: true, account: "alice@example.test" });

    // Nobody else sees or uses it.
    const bob = await new Client(g.base).login("bob");
    expect(googleCard(await bob.req("GET", "/api/connections"))).toMatchObject({ connected: false, account: null });
  });

  it("refuses a callback from another browser (no nonce), and any replay", async () => {
    const alice = await new Client(g.base).login("alice");
    const url = await start(alice);
    const state = url.searchParams.get("state")!;
    const code = google.consent(url.toString(), { email: "attacker@example.test" });
    // The link opened in a different browser: rejected, and the state is used up.
    expect(await callback(alice, { state, code }, { withNonce: false })).toBe("/connections?provider=google&result=error");
    expect(await callback(alice, { state, code })).toBe("/connections?provider=google&result=error");
    expect((await alice.req("GET", "/api/connections")).json.find((x: { provider: string }) => x.provider === "google")).toMatchObject({ account: "alice@example.test" });
    expect(await callback(alice, { state: "made-up", code: "x" })).toBe("/connections?provider=google&result=error");
  });

  it("reports a cancelled consent, and requires a session to start", async () => {
    const alice = await new Client(g.base).login("alice");
    const url = await start(alice);
    expect(await callback(alice, { state: url.searchParams.get("state")!, error: "access_denied" })).toBe("/connections?provider=google&result=cancelled");
    const anon = new Client(g.base);
    await anon.req("GET", "/api/auth/csrf");
    expect((await anon.req("POST", "/api/connections/google/start")).status).toBe(401);
  });

  it("the Meeting Preparation Assistant reads Alice's real calendar, and Bob gets nothing of hers", async () => {
    const alice = await new Client(g.base).login("alice");
    const conv = await alice.req("POST", "/api/conversations", { agentId: "meeting-prep" });
    const r = await alice.req("POST", `/api/conversations/${conv.json.id}/messages`, { content: "Prepare me for my next meeting." });
    const live = r.json.assistantMessage.citations.filter((c: { kind: string }) => c.kind === "live");
    expect(live.map((c: { resourceId: string }) => c.resourceId)).toContain("gcal-evt-g1");
    expect(google.calendarRequests.length).toBeGreaterThan(0);

    const bob = await new Client(g.base).login("bob");
    const bc = await bob.req("POST", "/api/conversations", { agentId: "meeting-prep" });
    const br = await bob.req("POST", `/api/conversations/${bc.json.id}/messages`, { content: "Prepare me for my next meeting." });
    expect(JSON.stringify(br.json)).not.toContain("go-live readiness review");
  });

  it("disconnects: revoked at Google, removed here, audited", async () => {
    const alice = await new Client(g.base).login("alice");
    const r = await alice.req("DELETE", "/api/connections/google");
    expect(r.json).toEqual({ connected: false, revokedAtProvider: true });
    expect(google.revoked.length).toBe(1);
    expect((await alice.req("GET", "/api/connections")).json.find((x: { provider: string }) => x.provider === "google")).toMatchObject({ connected: false });
    const audit = (await (await new Client(g.base).login("dana")).req("GET", "/api/admin/audit?action=connection.")).json as { action: string; outcome: string }[];
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(["connection.google.connected", "connection.google.disconnected", "connection.google.callback_rejected"]));
    expect(JSON.stringify(audit)).not.toMatch(/at-\d|rt-\d/);
  });

  it("is off, with a clear state, when not configured", async () => {
    const alice = await as("alice");
    expect((await alice.req("GET", "/api/connections")).json).toEqual([
      expect.objectContaining({ provider: "google", configured: false, connected: false }),
      expect.objectContaining({ provider: "notion", configured: false, connected: false, canManage: false }),
      expect.objectContaining({ provider: "airtable", configured: false, connected: false, canManage: false }),
    ]);
    expect((await alice.req("POST", "/api/connections/google/start")).status).toBe(404);
  });
});

describe("Connect Notion (organization connection, ADR 0015)", () => {
  let notion: FakeNotionOAuth;
  let n: Awaited<ReturnType<typeof boot>>;

  beforeAll(async () => {
    notion = await new FakeNotionOAuth().start();
    n = await boot(
      {
        NOTION_OAUTH_CLIENT_ID: "notion-client",
        NOTION_OAUTH_CLIENT_SECRET: "notion-secret",
        CONNECTION_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
        PUBLIC_ORIGIN: "https://brain.example.test",
      },
      { notionEndpoints: notion.endpoints },
    );
  });
  afterAll(async () => {
    await n?.app.close();
    await n?.deps.connectors.closeAll();
    notion?.close();
  });

  const card = async (c: Client) => ((await c.req("GET", "/api/connections")).json as { provider: string }[]).find((x) => x.provider === "notion") as Record<string, unknown>;

  it("only an admin can connect; everyone sees the state", async () => {
    const alice = await new Client(n.base).login("alice");
    expect(await card(alice)).toMatchObject({ configured: true, connected: false, scope: "organization", canManage: false });
    expect((await alice.req("POST", "/api/connections/notion/start")).status).toBe(404);
    expect((await alice.req("DELETE", "/api/connections/notion")).status).toBe(404);
  });

  it("Dana connects through Notion's screen; the workspace and who connected it are shown, and a sync is requested", async () => {
    const dana = await new Client(n.base).login("dana");
    const r = await dana.req("POST", "/api/connections/notion/start");
    const url = new URL(r.json.url as string);
    expect(url.origin + url.pathname).toBe(notion.endpoints.authorize);
    expect(url.searchParams.get("redirect_uri")).toBe("https://brain.example.test/api/connections/notion/callback");
    const code = notion.consent(url.toString(), { workspace: "Acme wiki" });
    const nonce = dana.cookies.get("platform_oauth_nonce");
    const res = await fetch(`${n.base}/api/connections/notion/callback?${new URLSearchParams({ state: url.searchParams.get("state")!, code })}`, {
      redirect: "manual",
      headers: { cookie: `platform_oauth_nonce=${nonce}` },
    });
    expect(res.headers.get("location")).toBe("/connections?provider=notion&result=connected");

    const alice = await new Client(n.base).login("alice");
    expect(await card(alice)).toMatchObject({ connected: true, account: "Acme wiki", connectedBy: "Dana Operator (platform admin)", canManage: false });
    const sources = (await dana.req("GET", "/api/admin/sources")).json as { id: string; syncRequested: boolean }[];
    expect(sources.find((s) => s.id === "notion")).toMatchObject({ syncRequested: true });
  });

  it("an admin who lost the role before the callback can't complete it", async () => {
    const dana = await new Client(n.base).login("dana");
    const url = new URL((await dana.req("POST", "/api/connections/notion/start")).json.url as string);
    const code = notion.consent(url.toString(), { workspace: "Other" });
    await createRepositories(db).principals.setRoles("cust_demo", "dana", ["user"]);
    try {
      const res = await fetch(`${n.base}/api/connections/notion/callback?${new URLSearchParams({ state: url.searchParams.get("state")!, code })}`, {
        redirect: "manual",
        headers: { cookie: `platform_oauth_nonce=${dana.cookies.get("platform_oauth_nonce")}` },
      });
      expect(res.headers.get("location")).toBe("/connections?provider=notion&result=error");
    } finally {
      await createRepositories(db).principals.setRoles("cust_demo", "dana", ["user", "admin"]);
    }
    expect(await card(await new Client(n.base).login("alice"))).toMatchObject({ account: "Acme wiki" });
  });

  it("Dana disconnects: removed, audited, and a sync is requested to remove the pages", async () => {
    const dana = await new Client(n.base).login("dana");
    expect((await dana.req("DELETE", "/api/connections/notion")).json).toEqual({ connected: false, revokedAtProvider: false });
    expect(await card(dana)).toMatchObject({ connected: false });
    const audit = (await dana.req("GET", "/api/admin/audit?action=connection.notion")).json as { action: string }[];
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(["connection.notion.connected", "connection.notion.disconnected"]));
  });
});

describe("Connect Airtable (organization connection, ADR 0015 addendum)", () => {
  let airtable: FakeAirtableOAuth;
  let n: Awaited<ReturnType<typeof boot>>;
  const key = randomBytes(32).toString("base64");

  beforeAll(async () => {
    airtable = await new FakeAirtableOAuth().start();
    n = await boot(
      { AIRTABLE_CLIENT_ID: "airtable-client", AIRTABLE_CLIENT_SECRET: "airtable-secret", CONNECTION_ENCRYPTION_KEY: key, PUBLIC_ORIGIN: "https://brain.example.test" },
      { airtableEndpoints: airtable.endpoints },
    );
  });
  afterAll(async () => {
    await n?.app.close();
    await n?.deps.connectors.closeAll();
    airtable?.close();
  });

  const card = async (c: Client) => ((await c.req("GET", "/api/connections")).json as { provider: string }[]).find((x) => x.provider === "airtable") as Record<string, unknown>;
  const callback = (c: Client, url: URL, code: string) =>
    fetch(`${n.base}/api/connections/airtable/callback?${new URLSearchParams({ state: url.searchParams.get("state")!, code })}`, {
      redirect: "manual",
      headers: { cookie: `platform_oauth_nonce=${c.cookies.get("platform_oauth_nonce")}` },
    });

  it("only an admin can connect", async () => {
    const alice = await new Client(n.base).login("alice");
    expect(await card(alice)).toMatchObject({ configured: true, connected: false, scope: "organization", canManage: false });
    expect((await alice.req("POST", "/api/connections/airtable/start")).status).toBe(404);
  });

  it("refuses a grant without the needed scopes", async () => {
    const dana = await new Client(n.base).login("dana");
    const url = new URL((await dana.req("POST", "/api/connections/airtable/start")).json.url as string);
    const res = await callback(dana, url, airtable.consent(url.toString(), { scope: "data.records:read" }));
    expect(res.headers.get("location")).toBe("/connections?provider=airtable&result=missing_scope");
    expect(await card(dana)).toMatchObject({ connected: false });
  });

  it("Dana connects through Airtable's screen (PKCE, callback on PUBLIC_ORIGIN); the bases are shown and a sync is requested", async () => {
    const dana = await new Client(n.base).login("dana");
    const url = new URL((await dana.req("POST", "/api/connections/airtable/start")).json.url as string);
    expect(url.origin + url.pathname).toBe(airtable.endpoints.authorize);
    expect(url.searchParams.get("redirect_uri")).toBe("https://brain.example.test/api/connections/airtable/callback");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    const res = await callback(dana, url, airtable.consent(url.toString()));
    expect(res.headers.get("location")).toBe("/connections?provider=airtable&result=connected");
    expect(await card(await new Client(n.base).login("alice"))).toMatchObject({ connected: true, account: "Sales CRM", connectedBy: "Dana Operator (platform admin)" });
    const sources = (await dana.req("GET", "/api/admin/sources")).json as { id: string; syncRequested: boolean }[];
    expect(sources.find((s) => s.id === "airtable")).toMatchObject({ syncRequested: true });
    const audit = JSON.stringify((await dana.req("GET", "/api/admin/audit?action=connection.airtable")).json);
    expect(audit).toContain("connection.airtable.connected");
    expect(audit).not.toMatch(/atat-|atrt-/);
  });

  it("two processes refreshing at once through the database's row lock: one refresh, the same new token", async () => {
    airtable.refreshDelayMs = 30;
    const provider = new AirtableProvider({ clientId: "airtable-client", clientSecret: "airtable-secret", redirectUri: "x" }, airtable.endpoints);
    const later = () => new Date(Date.now() + 2 * 3600_000);
    // Separate stores: nothing shared in memory, only the table.
    const resolver = () => airtableTokenResolver(new PersonalConnectionStore(createRepositories(db).connections, new SecretSealer(key)), provider, "cust_demo", { now: later });
    const before = airtable.refreshCalls.length;
    const [a, b] = await Promise.all([resolver()(), resolver()()]);
    expect(airtable.refreshCalls.length - before).toBe(1);
    expect(a).toBe(b);
    expect(airtable.accessTokenWorks(a!)).toBe(true);
    const stored = await new PersonalConnectionStore(createRepositories(db).connections, new SecretSealer(key)).get("cust_demo", ORGANIZATION_OWNER, "airtable");
    expect(stored).toMatchObject({ accessToken: a, connectedBy: "dana", accountEmail: "Sales CRM" });
    airtable.refreshDelayMs = 0;
  });

  it("Dana disconnects: removed and a sync is requested to remove the records", async () => {
    const dana = await new Client(n.base).login("dana");
    expect((await dana.req("DELETE", "/api/connections/airtable")).json).toEqual({ connected: false, revokedAtProvider: false });
    expect(await card(dana)).toMatchObject({ connected: false });
  });
});

describe("meeting notetaker (Vexa)", () => {
  /** A fake Vexa: records requests, answers with a scripted bot lifecycle. */
  const vexa = {
    requests: [] as { method: string; path: string; body: any; key: string | undefined }[],
    status: "joining",
    segments: [] as any[],
    nextId: 100,
    conflict: false,
  };
  let server: Server;
  let n: { app: INestApplication; deps: PlatformDeps; base: string };

  beforeAll(async () => {
    const { createServer } = await import("node:http");
    server = createServer(async (req, res) => {
      let raw = "";
      for await (const c of req) raw += c;
      const body = raw ? JSON.parse(raw) : undefined;
      vexa.requests.push({ method: req.method!, path: req.url!, body, key: req.headers["x-api-key"] as string | undefined });
      const send = (status: number, json: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(json));
      if (req.method === "POST" && req.url === "/bots") {
        if (vexa.conflict) return send(409, { detail: "bot already active" });
        const meet = /^https:\/\/meet\.google\.com\/([a-z-]+)$/.exec(body.meeting_url)?.[1];
        if (meet) return send(201, { id: vexa.nextId++, platform: "google_meet", native_meeting_id: meet, status: "requested" });
        const id = /\/j\/(\d+)/.exec(body.meeting_url)?.[1] ?? "0";
        return send(201, { id: vexa.nextId++, platform: "zoom", native_meeting_id: id, status: "requested" });
      }
      if (req.method === "GET" && req.url!.startsWith("/transcripts/by-id/")) {
        return send(200, { status: vexa.status, start_time: "2026-11-30T10:00:00Z", end_time: vexa.status === "completed" ? "2026-11-30T10:30:00Z" : null, segments: vexa.segments, data: {} });
      }
      if (req.method === "DELETE" && req.url!.startsWith("/bots/")) return send(200, { status: "stopping" });
      send(404, { detail: "Not Found" });
    });
    const url = await new Promise<string>((r) => server.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
    n = await boot({ VEXA_API_URL: url, VEXA_API_KEY: "vexa-test-key", MEETING_BOT_NAME: "Notetaker" }, { model: summaryModel, meetingSettleMs: 0 });
  });

  /** A model that answers with a scripted summary. */
  const summaryModel = {
    descriptor: { provider: "test", name: "scripted-summary" },
    reply: "{}",
    calls: [] as { system: string; content: string }[],
    async generate(req: { system: string; messages: { content: string }[] }) {
      this.calls.push({ system: req.system, content: req.messages[0]!.content });
      return { text: this.reply, finishReason: "stop", usage: {}, model: this.descriptor };
    },
  };
  const settled = () => Promise.all(n.deps.meetings!.writing);

  afterAll(async () => {
    await n?.app.close();
    await n?.deps.connectors.closeAll();
    server?.close();
  });

  it("is offered only when configured", async () => {
    expect((await new Client(base).req("GET", "/api/config/public")).json.meetingsEnabled).toBe(false);
    expect((await (await as("alice")).req("GET", "/api/meetings")).status).toBe(404);
    expect((await new Client(n.base).req("GET", "/api/config/public")).json).toMatchObject({ meetingsEnabled: true, meetingBotEnabled: true, meetingUploadsEnabled: false });
    // The bot alone: recordings can't be uploaded.
    const alice = await new Client(n.base).login("alice");
    expect((await alice.req("POST", "/api/meetings/recordings", new Uint8Array(10), { "x-file-name": "a.m4a" })).status).toBe(404);
  });

  it("refuses links that aren't Zoom or Teams meetings, without calling the notetaker", async () => {
    const alice = await new Client(n.base).login("alice");
    const before = vexa.requests.length;
    for (const meetingUrl of ["https://example.com/j/123", "http://zoom.us/j/123456789", "https://zoom.us/profile", "not a link"]) {
      const r = await alice.req("POST", "/api/meetings", { meetingUrl });
      expect(r.status, meetingUrl).toBe(400);
      expect(r.json.error).toMatch(/^meeting_invalid_link|invalid_request$/);
    }
    expect(vexa.requests.length).toBe(before);
  });

  it("invites the bot with the server's key, keeps the passcode out of storage, and follows it to a transcript", async () => {
    const alice = await new Client(n.base).login("alice");
    const invited = await alice.req("POST", "/api/meetings", { meetingUrl: "https://us05web.zoom.us/j/81234567890?pwd=SECRETPASS", language: "bg" });
    expect(invited.status).toBe(201);
    expect(invited.json).toMatchObject({ platform: "zoom", status: "requested", botName: "Notetaker", language: "bg", meetingLink: "https://zoom.us/j/81234567890" });
    const sent = vexa.requests.at(-1)!;
    expect(sent).toMatchObject({ method: "POST", path: "/bots", key: "vexa-test-key" });
    expect(sent.body).toEqual({ meeting_url: "https://zoom.us/j/81234567890?pwd=SECRETPASS", bot_name: "Notetaker", recording_enabled: true, language: "bg" });

    vexa.status = "active";
    vexa.segments = [
      { segment_id: "s1", speaker: "Galin", text: "Добро утро.", start: 1, end: 2, completed: true },
      { segment_id: "s2", speaker: "Galin", text: "Да започваме", start: 2.5, end: 4, completed: false },
      { segment_id: "s2", speaker: "Galin", text: "Да започваме.", start: 2.5, end: 4, completed: true },
      { segment_id: "s3", speaker: "", text: "Съгласен.", start: 9, end: 10, completed: true },
    ];
    const live = await alice.req("GET", `/api/meetings/${invited.json.id}`);
    expect(live.json.meeting.status).toBe("active");
    expect(live.json.segments).toEqual([
      { id: "s1", speaker: "Galin", text: "Добро утро.", start: 1, end: 2, final: true },
      { id: "s2", speaker: "Galin", text: "Да започваме.", start: 2.5, end: 4, final: true },
      { id: "s3", speaker: null, text: "Съгласен.", start: 9, end: 10, final: true },
    ]);
    expect(vexa.requests.at(-1)!.path).toBe("/transcripts/by-id/100");

    const stopped = await alice.req("POST", `/api/meetings/${invited.json.id}/stop`);
    expect(stopped.json.status).toBe("stopping");
    expect(vexa.requests.at(-1)).toMatchObject({ method: "DELETE", path: "/bots/zoom/81234567890" });

    vexa.status = "completed";
    const done = await alice.req("GET", `/api/meetings/${invited.json.id}`);
    expect(done.json.meeting).toMatchObject({ status: "completed", endedAt: "2026-11-30T10:30:00.000Z" });
    const md = await alice.req("GET", `/api/meetings/${invited.json.id}/transcript.md`);
    expect(md.status).toBe(200);
    expect(md.text).toContain("**[00:00:01] Galin:** Добро утро. Да започваме.");
    expect(md.text).toContain("**[00:00:09] Unknown speaker:** Съгласен.");
    expect(md.text).not.toContain("SECRETPASS");

    const stored = JSON.stringify(await createRepositories(db).meetings.listForOwner("cust_demo", "alice"));
    expect(stored).not.toContain("SECRETPASS");
    const audit = await n.deps.admin.audit("cust_demo", { action: "meeting." });
    expect(audit.map((e: { action: string }) => e.action)).toEqual(expect.arrayContaining(["meeting.bot.requested", "meeting.bot.stopped", "meeting.transcript.downloaded"]));
    expect(JSON.stringify(audit)).not.toContain("SECRETPASS");
  });

  it("writes the protocol once the meeting ends, ties its times to the transcript, and lets the owner correct and approve it for good", async () => {
    const alice = await new Client(n.base).login("alice");
    summaryModel.reply =
      "```json\n" +
      JSON.stringify({
        meeting_type: "Търговска среща",
        date: "30.11.2026 г.",
        time: "10:00 ч.",
        participants: ["Galin", "Maria"],
        points: [
          {
            number: 1,
            title: "Оферта",
            summary: "Обсъди се офертата.",
            items: [
              { label: "РЕШЕНИЕ", text: "Офертата тръгва тази седмица.", at: "00:00:01" },
              { label: "ЗАДАЧА", text: "Изпращане на офертата.", at: "00:12:00" },
              { label: "НЕЩО", text: "Непознат етикет." },
            ],
          },
        ],
        tasks: [
          { number: 1, task: "Изпрати офертата", owner: "Maria", deadline: "4.12.2026 г.", point: 1, origin: "от срещата", at: "00:00:09" },
          { number: 2, task: "Насрочи среща", owner: "—", deadline: "—", point: 7, origin: "от срещата" },
        ],
        questions: [{ point: "1", question: "Кой одобрява бюджета?" }],
      }) +
      "\n```";
    vexa.status = "active";
    vexa.segments = [];
    const invited = await alice.req("POST", "/api/meetings", { meetingUrl: "https://zoom.us/j/85550001111", language: "bg" });
    // No meeting type yet: the list falls back to the link; nothing to answer.
    expect(invited.json).toMatchObject({ protocolStatus: "none", hasRecording: false, approvedAt: null, title: null, openQuestions: 0 });
    vexa.segments = [
      { segment_id: "a1", speaker: "Galin", text: "Добро утро.", start: 1, end: 2, completed: true },
      { segment_id: "a2", speaker: "Maria", text: "Аз ще изпратя офертата в петък.", start: 9, end: 12, completed: true },
    ];
    expect((await alice.req("GET", `/api/meetings/${invited.json.id}`)).json.meeting.protocolStatus).toBe("none");
    // Details people know before the protocol is written; they go to the model.
    const withDetails = await alice.req("PATCH", `/api/meetings/${invited.json.id}`, { details: { agenda: "1. Оферта", secretary: "Иван Иванов", approver: "Петър Петров" } });
    expect(withDetails.status).toBe(200);
    expect(withDetails.json.details).toMatchObject({ agenda: "1. Оферта", secretary: "Иван Иванов", approver: "Петър Петров", meetingType: "" });

    vexa.status = "completed";
    const ended = await alice.req("GET", `/api/meetings/${invited.json.id}`);
    expect(ended.json.meeting.protocolStatus).toBe("pending");
    await settled();
    const calls = vexa.requests.length;
    const done = await alice.req("GET", `/api/meetings/${invited.json.id}`);
    // The transcript is now the platform's own: the notetaker isn't asked again.
    expect(vexa.requests.length).toBe(calls);
    expect(done.json.segments.map((s: { text: string }) => s.text)).toEqual(["Добро утро.", "Аз ще изпратя офертата в петък."]);
    expect(done.json.meeting.protocolStatus).toBe("ready");
    const protocol = done.json.protocol;
    expect(protocol).toMatchObject({ meetingType: "Търговска среща", date: "30.11.2026", participants: ["Galin", "Maria"], editedAt: null });
    // Labels become codes; an unknown label is dropped; tasks leave the points for the table.
    expect(protocol.points[0].items).toEqual([{ id: expect.any(String), label: "decision", text: "Офертата тръгва тази седмица.", at: 1 }]);
    // "—" means nobody said it; a point that doesn't exist becomes 0; a time nobody spoke at is kept without a time;
    // a task the model left in a point (and not in the table) becomes a row; decisions stay in their points;
    // the table follows the points, rows from no point last.
    expect(protocol.tasks).toEqual([
      { id: expect.any(String), kind: "task", task: "Изпрати офертата", owners: ["Maria"], deadline: "04.12.2026", point: 1, origin: "от срещата", at: 9, done: false },
      { id: expect.any(String), kind: "task", task: "Изпращане на офертата.", owners: [], deadline: "", point: 1, origin: "", at: null, done: false },
      { id: expect.any(String), kind: "task", task: "Насрочи среща", owners: [], deadline: "", point: 0, origin: "от срещата", at: null, done: false },
    ]);
    expect(protocol.questions).toEqual([{ id: expect.any(String), point: "1", question: "Кой одобрява бюджета?", status: "open" }]);
    // The list says how many questions wait for an answer, without loading the protocol.
    const listed = async () => MeetingViewSchema.array().parse((await alice.req("GET", "/api/meetings")).json).find((m) => m.id === invited.json.id);
    expect(await listed()).toMatchObject({ title: null, openQuestions: 1 });
    const call = summaryModel.calls.at(-1)!;
    expect(call.system).toContain("Ти си опитен протоколчик");
    expect(call.content).toContain("Дневен ред (от поканата):\n1. Оферта");
    expect(call.content).toContain("<transcript>\n[00:00:01] Galin: Добро утро.\n[00:00:09] Maria: Аз ще изпратя офертата в петък.\n</transcript>");

    // Open questions block approval.
    expect((await alice.req("POST", `/api/meetings/${invited.json.id}/approve`)).json.error).toBe("meeting_open_questions");
    // Corrections: the task is done, the question answered, one more task added.
    const corrected = {
      meetingType: protocol.meetingType,
      date: protocol.date,
      time: protocol.time,
      participants: protocol.participants,
      points: protocol.points,
      tasks: [{ ...protocol.tasks[0], done: true }, { id: "manual1", kind: "task", task: "Подготви бюджета", owners: ["Galin"], deadline: "", point: 1, origin: "", at: null, done: false }],
      questions: [{ ...protocol.questions[0], status: "resolved" }],
    };
    const edited = await alice.req("PATCH", `/api/meetings/${invited.json.id}/protocol`, { protocol: corrected });
    expect(edited.status).toBe(200);
    expect(edited.json.protocol.tasks).toEqual(corrected.tasks);
    expect(edited.json.protocol.editedAt).toEqual(expect.any(String));
    expect(edited.json.meeting.openQuestions).toBe(0);
    // The meeting type from the details is the meeting's title in the list.
    const typed = await alice.req("PATCH", `/api/meetings/${invited.json.id}`, { details: { ...withDetails.json.details, meetingType: "Оперативка" } });
    expect(typed.json.meeting.title).toBe("Оперативка");
    expect((await listed())?.title).toBe("Оперативка");
    expect(edited.json.protocol.generatedAt).toBe(protocol.generatedAt);
    const twice = { ...corrected, tasks: [corrected.tasks[0], corrected.tasks[0]] };
    expect((await alice.req("PATCH", `/api/meetings/${invited.json.id}/protocol`, { protocol: twice })).json.error).toBe("meeting_invalid_protocol");
    expect((await alice.req("PATCH", `/api/meetings/${invited.json.id}/protocol`, { protocol: { ...corrected, extra: 1 } })).status).toBe(400);
    // Naming a voice.
    const named = await alice.req("PATCH", `/api/meetings/${invited.json.id}`, { speakerNames: { Maria: "Мария Петрова" } });
    expect(named.json.speakerNames).toEqual({ Maria: "Мария Петрова" });

    const md = await alice.req("GET", `/api/meetings/${invited.json.id}/transcript.md?lang=bg`);
    expect(md.text).toContain("# ПРОТОКОЛ");
    expect(md.text).toContain("от Търговска среща, 30.11.2026, 10:00 ч.");
    expect(md.text).toContain("## 1. Оферта");
    expect(md.text).toContain("- **РЕШЕНИЕ:** Офертата тръгва тази седмица. _(00:00:01)_");
    expect(md.text).toContain("## 2. Отчитане изпълнението на задачите");
    expect(md.text).toContain("| 1 | Изпрати офертата | Maria | 04.12.2026 |");
    expect(md.text).toContain("Изготвил: Иван Иванов");
    expect(md.text).toContain("**[00:00:09] Мария Петрова:** Аз ще изпратя офертата в петък.");
    const docx = await alice.req("GET", `/api/meetings/${invited.json.id}/protocol.docx`);
    expect(docx.status).toBe(200);
    expect(docx.headers.get("content-type")).toContain("wordprocessingml");
    expect(docx.text.slice(0, 2)).toBe("PK");

    // Bob can't see or change it.
    const bob = await new Client(n.base).login("bob");
    expect((await bob.req("PATCH", `/api/meetings/${invited.json.id}/protocol`, { protocol: corrected })).status).toBe(404);
    expect((await bob.req("POST", `/api/meetings/${invited.json.id}/protocol`)).status).toBe(404);
    expect((await bob.req("POST", `/api/meetings/${invited.json.id}/approve`)).status).toBe(404);
    expect((await bob.req("PATCH", `/api/meetings/${invited.json.id}`, { details: {} })).status).toBe(404);
    expect((await bob.req("GET", `/api/meetings/${invited.json.id}/protocol.docx`)).status).toBe(404);
    expect((await bob.req("DELETE", `/api/meetings/${invited.json.id}`)).status).toBe(404);

    // A model that doesn't answer with a protocol: a plain error, and it can be tried again.
    summaryModel.reply = "Sorry, I can't help with that.";
    const again = await alice.req("POST", `/api/meetings/${invited.json.id}/protocol`);
    expect(again.status).toBe(202);
    expect(again.json.protocolStatus).toBe("pending");
    await settled();
    const failed = await alice.req("GET", `/api/meetings/${invited.json.id}`);
    expect(failed.json).toMatchObject({ meeting: { protocolStatus: "failed" }, protocol: null, protocolError: "The model's answer wasn't a protocol. Try again." });
    summaryModel.reply = JSON.stringify({ points: [{ title: "Втора версия", summary: "Кратко.", items: [] }], tasks: [] });
    await alice.req("POST", `/api/meetings/${invited.json.id}/protocol`);
    await settled();
    const rewritten = await alice.req("GET", `/api/meetings/${invited.json.id}`);
    expect(rewritten.json.protocol).toMatchObject({ points: [{ title: "Втора версия" }], tasks: [], editedAt: null });
    // The voice's name now goes to the model.
    expect(summaryModel.calls.at(-1)!.content).toContain("[00:00:09] Maria (Мария Петрова): Аз ще изпратя");

    // Approval is final: every change is refused with who approved it and when, and there is no unlocking.
    const approved = await alice.req("POST", `/api/meetings/${invited.json.id}/approve`);
    expect(approved.status).toBe(200);
    expect(approved.json.meeting).toMatchObject({ approvedAt: expect.any(String), approvedByName: "Alice Atlas (project member)" });
    const refused = [
      await alice.req("PATCH", `/api/meetings/${invited.json.id}/protocol`, { protocol: corrected }),
      await alice.req("PATCH", `/api/meetings/${invited.json.id}`, { details: { notes: "x" } }),
      await alice.req("POST", `/api/meetings/${invited.json.id}/protocol`),
    ];
    for (const r of refused) {
      expect(r.status).toBe(409);
      expect(r.json.error).toBe("meeting_protocol_locked");
      expect(r.json.message).toMatch(/Alice Atlas \(project member\)/);
      expect(r.json.message).toMatch(/\d{2}\.\d{2}\.\d{4}/);
      expect(r.json.message).toMatch(/нова версия|new version/i);
    }
    expect((await alice.req("POST", `/api/meetings/${invited.json.id}/unapprove`)).status).toBe(404);
    // The lock is part of every write, so a change read before the approval and written after it is refused.
    const repos = createRepositories(db);
    expect(await repos.meetings.updateDraft(invited.json.id, { protocol: null })).toBeUndefined();
    expect(await repos.meetings.updateDraft(invited.json.id, { approvedBy: "bob" }, "ready")).toBeUndefined();
    expect(await repos.meetings.deleteForOwner("cust_demo", "alice", invited.json.id)).toBe(false);
    const unchanged = await alice.req("GET", `/api/meetings/${invited.json.id}`);
    expect(unchanged.json.protocol).toEqual(approved.json.protocol);
    expect(unchanged.json.meeting.approvedByName).toBe("Alice Atlas (project member)");
    // An approved meeting can't be deleted; it stays with its transcript.
    const kept = await alice.req("DELETE", `/api/meetings/${invited.json.id}`);
    expect(kept.status).toBe(409);
    expect(kept.json.error).toBe("meeting_protocol_locked");
    const still = await alice.req("GET", `/api/meetings/${invited.json.id}`);
    expect(still.status).toBe(200);
    expect(still.json.segments.length).toBeGreaterThan(0);
    // Downloads still work.
    expect((await alice.req("GET", `/api/meetings/${invited.json.id}/protocol.docx`)).status).toBe(200);
    expect((await alice.req("GET", `/api/meetings/${invited.json.id}/transcript.md`)).status).toBe(200);

    const audit = await n.deps.admin.audit("cust_demo", { action: "meeting." });
    const actionsLogged = audit.map((e: { action: string }) => e.action);
    expect(actionsLogged).toEqual(
      expect.arrayContaining(["meeting.transcript.stored", "meeting.protocol.generated", "meeting.protocol.edited", "meeting.protocol.approved", "meeting.details.edited"]),
    );
    // The audit log holds counts, never what was said or who was named.
    expect(JSON.stringify(audit)).not.toContain("офертата");
    expect(JSON.stringify(audit)).not.toContain("Мария");

  });

  it("writes no protocol when nothing was said", async () => {
    const alice = await new Client(n.base).login("alice");
    vexa.status = "active";
    vexa.segments = [];
    const invited = await alice.req("POST", "/api/meetings", { meetingUrl: "https://zoom.us/j/85550002222" });
    vexa.status = "completed";
    const before = summaryModel.calls.length;
    const done = await alice.req("GET", `/api/meetings/${invited.json.id}`);
    await settled();
    expect(done.json).toMatchObject({ meeting: { status: "completed", protocolStatus: "none" }, segments: [], protocol: null });
    expect(summaryModel.calls.length).toBe(before);
    expect((await alice.req("POST", `/api/meetings/${invited.json.id}/protocol`)).json.error).toBe("meeting_protocol_not_ready");
    expect((await alice.req("POST", `/api/meetings/${invited.json.id}/approve`)).json.error).toBe("meeting_protocol_not_ready");
    expect((await alice.req("POST", `/api/meetings/${invited.json.id}/retranscribe`)).json.error).toBe("meeting_no_recording");
  });

  it("shows a meeting only to the person who invited the bot", async () => {
    const alice = await new Client(n.base).login("alice");
    const [mine] = (await alice.req("GET", "/api/meetings")).json;
    const bob = await new Client(n.base).login("bob");
    expect((await bob.req("GET", "/api/meetings")).json).toEqual([]);
    for (const [m, p] of [["GET", `/api/meetings/${mine.id}`], ["POST", `/api/meetings/${mine.id}/stop`], ["GET", `/api/meetings/${mine.id}/transcript.md`]] as const) {
      expect((await bob.req(m, p)).status, `${m} ${p}`).toBe(404);
    }
  });

  it("says plainly when the notetaker is already in the meeting or unreachable", async () => {
    const alice = await new Client(n.base).login("alice");
    vexa.conflict = true;
    const dup = await alice.req("POST", "/api/meetings", { meetingUrl: "https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0?context=%7b%7d" });
    expect(dup.status).toBe(409);
    expect(dup.json).toMatchObject({ error: "meeting_already_in_meeting", message: "The notetaker is already in this meeting." });
    vexa.conflict = false;
    const down = await boot({ VEXA_API_URL: "http://127.0.0.1:9", VEXA_API_KEY: "k" });
    try {
      const r = await (await new Client(down.base).login("alice")).req("POST", "/api/meetings", { meetingUrl: "https://zoom.us/j/81234567890" });
      expect(r.status).toBe(503);
      expect(r.json.error).toBe("meeting_unavailable");
    } finally {
      await down.app.close();
      await down.deps.connectors.closeAll();
    }
  });

  it("invites the notetaker to a Google Meet meeting and stops it there", async () => {
    const alice = await new Client(n.base).login("alice");
    const invited = await alice.req("POST", "/api/meetings", { meetingUrl: "https://meet.google.com/ABC-defg-hij?authuser=1&hs=122", language: "bg" });
    expect(invited.status).toBe(201);
    expect(invited.json).toMatchObject({ platform: "google_meet", status: "requested", meetingLink: "https://meet.google.com/abc-defg-hij" });
    expect(vexa.requests.at(-1)!.body).toMatchObject({ meeting_url: "https://meet.google.com/abc-defg-hij", bot_name: "Notetaker" });
    expect((await alice.req("POST", `/api/meetings/${invited.json.id}/stop`)).status).toBe(200);
    expect(vexa.requests.at(-1)).toMatchObject({ method: "DELETE", path: "/bots/google_meet/abc-defg-hij" });
    const md = await alice.req("GET", `/api/meetings/${invited.json.id}/transcript.md`);
    expect(md.text ?? JSON.stringify(md.json)).toContain("Google Meet");
  });

  it("sends Google Meet meetings to the Meet notetaker service when one is configured, and the rest to the main one", async () => {
    const url = n.deps.config.meetings!.vexa!.vexaUrl;
    const split = await boot({ VEXA_API_URL: url, VEXA_API_KEY: "vexa-test-key", VEXA_MEET_API_URL: url, VEXA_MEET_API_KEY: "meet-key" });
    try {
      const alice = await new Client(split.base).login("alice");
      vexa.status = "active";
      const from = vexa.requests.length;
      const meet = await alice.req("POST", "/api/meetings", { meetingUrl: "https://meet.google.com/klm-nopq-rst" });
      expect(meet.status).toBe(201);
      await alice.req("GET", `/api/meetings/${meet.json.id}`);
      await alice.req("POST", `/api/meetings/${meet.json.id}/stop`);
      const forMeet = vexa.requests.slice(from);
      expect(forMeet.map((r) => `${r.method} ${r.path.replace(/\/\d+$/, "/:id")}`)).toEqual(expect.arrayContaining(["POST /bots", "GET /transcripts/by-id/:id", "DELETE /bots/google_meet/klm-nopq-rst"]));
      expect(new Set(forMeet.map((r) => r.key))).toEqual(new Set(["meet-key"]));
      await alice.req("POST", "/api/meetings", { meetingUrl: "https://zoom.us/j/81234567891" });
      expect(vexa.requests.at(-1)).toMatchObject({ method: "POST", path: "/bots", key: "vexa-test-key" });
    } finally {
      await split.app.close();
      await split.deps.connectors.closeAll();
    }
  });
});

describe("uploaded meeting recordings (transcriber)", () => {
  /** A fake transcriber: records requests and keeps jobs the test moves along. */
  const tr = {
    requests: [] as { method: string; path: string; key: string | undefined; bytes: number }[],
    jobs: new Map<string, any>(),
    refuse: undefined as { status: number; json: unknown } | undefined,
    next: 1,
  };
  let server: Server;
  let n: { app: INestApplication; deps: PlatformDeps; base: string };
  const summaryModel = {
    descriptor: { provider: "test", name: "scripted-summary" },
    reply: JSON.stringify({
      meeting_type: "Среща с клиента",
      points: [{ number: 1, title: "Предложение", summary: "Обсъди се предложението за клиента.", items: [{ label: "ЗАДАЧА", text: "Подготви предложението", at: "00:00:05" }] }],
      tasks: [{ number: 1, task: "Подготви предложението", owner: "Мария", deadline: "петък", point: 1, origin: "от срещата", at: "00:00:05" }],
      questions: [],
    }),
    calls: [] as { system: string; content: string }[],
    async generate(req: { system: string; messages: { content: string }[] }) {
      this.calls.push({ system: req.system, content: req.messages[0]!.content });
      return { text: this.reply, finishReason: "stop", usage: {}, model: this.descriptor };
    },
  };
  const settled = () => Promise.all(n.deps.meetings!.writing);
  const upload = (c: Client, bytes: number, name = "meeting.m4a") =>
    c.req("POST", "/api/meetings/recordings", new Uint8Array(bytes).map((_, i) => i % 251), { "x-file-name": encodeURIComponent(name) });
  /** Where kept recordings go. */
  let recordings: string;

  beforeAll(async () => {
    const { createServer } = await import("node:http");
    server = createServer(async (req, res) => {
      let bytes = 0;
      for await (const c of req) bytes += (c as Buffer).length;
      tr.requests.push({ method: req.method!, path: req.url!, key: req.headers.authorization, bytes });
      const send = (status: number, json: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(json));
      if (req.method === "POST" && req.url === "/v1/jobs") {
        if (tr.refuse) return send(tr.refuse.status, tr.refuse.json);
        const job = { id: `job${tr.next++}`, status: "queued", position: 2, audio_s: 600, estimate_s: 240, error: null };
        tr.jobs.set(job.id, job);
        return send(202, job);
      }
      const id = req.url!.replace("/v1/jobs/", "");
      const job = tr.jobs.get(id);
      if (!job) return send(404, { error: "not_found" });
      if (req.method === "GET") return send(200, job);
      if (req.method === "DELETE") {
        tr.jobs.delete(id);
        return send(200, { id, status: "cancelled" });
      }
      send(404, { error: "not_found" });
    });
    const url = await new Promise<string>((r) => server.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
    // Under a dot folder, like .local on a developer's machine.
    recordings = await mkdtemp(join(tmpdir(), ".recordings-"));
    const logo = join(recordings, "..", `${recordings.split("/").pop()}-logo.png`);
    await writeFile(logo, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"));
    n = await boot(
      {
        TRANSCRIBER_API_URL: url,
        TRANSCRIBER_API_KEY: "transcriber-test-key-0123",
        TRANSCRIBER_MAX_UPLOAD_MB: "1",
        MEETING_RECORDINGS_DIR: recordings,
        MEETING_PROTOCOL_LOGO: logo,
        MEETING_DEFAULT_TYPE: "Търговска среща",
        MEETING_DEFAULT_APPROVER: "Петър Петров",
      },
      { model: summaryModel as never, meetingSettleMs: 0 },
    );
  });

  afterAll(async () => {
    await n?.app.close();
    await n?.deps.connectors.closeAll();
    server?.close();
  });

  it("is offered on its own, without the notetaker bot", async () => {
    expect((await new Client(n.base).req("GET", "/api/config/public")).json).toMatchObject({
      meetingsEnabled: true,
      meetingUploadsEnabled: true,
      meetingBotEnabled: false,
      meetingUploadMaxBytes: 1024 * 1024,
      meetingProtocolLogo: true,
      meetingDefaults: { meetingType: "Търговска среща", approver: "Петър Петров" },
    });
    const alice = await new Client(n.base).login("alice");
    expect((await alice.req("POST", "/api/meetings", { meetingUrl: "https://zoom.us/j/81234567890" })).status).toBe(404);
  });

  it("hands the recording to the transcriber and follows it to a transcript with numbered voices and a protocol", async () => {
    const alice = await new Client(n.base).login("alice");
    const up = await upload(alice, 1000, "../../Срещи/Среща с клиента.m4a");
    expect(up.status).toBe(201);
    expect(up.json).toMatchObject({
      platform: "upload",
      status: "transcribing",
      meetingLink: "Среща с клиента.m4a",
      language: "bg",
      progress: { estimateSeconds: 240, queuePosition: 2 },
      hasRecording: true,
      durationSeconds: 600,
    });
    expect(tr.requests.at(-1)).toEqual({ method: "POST", path: "/v1/jobs", key: "Bearer transcriber-test-key-0123", bytes: 1000 });
    // A new meeting starts with the configured type and approver.
    expect((await alice.req("GET", `/api/meetings/${up.json.id}`)).json.details).toMatchObject({ meetingType: "Търговска среща", approver: "Петър Петров" });
    await alice.req("PATCH", `/api/meetings/${up.json.id}`, { speakerNames: { "Говорител 2": "Мария" } });
    const jobId = [...tr.jobs.keys()].at(-1)!;

    Object.assign(tr.jobs.get(jobId), { status: "running", position: null, estimate_s: 100 });
    const running = await alice.req("GET", `/api/meetings/${up.json.id}`);
    expect(running.json.meeting).toMatchObject({ status: "transcribing", progress: { estimateSeconds: 100, queuePosition: null } });
    expect(running.json.segments).toEqual([]);
    expect((await (await new Client(n.base).login("bob")).req("GET", `/api/meetings/${up.json.id}`)).status).toBe(404);

    Object.assign(tr.jobs.get(jobId), {
      status: "done",
      result: {
        audio_s: 600,
        speakers: 2,
        segments: [
          { speaker: 0, start: 1, end: 4, text: "Добър ден. Мария, ще подготвиш ли предложението?" },
          { speaker: 1, start: 5, end: 8, text: "Да, до петък." },
        ],
      },
    });
    const done = await alice.req("GET", `/api/meetings/${up.json.id}`);
    expect(done.json.meeting).toMatchObject({ status: "completed", error: null });
    expect(done.json.segments).toEqual([
      { id: "r0", speaker: "Говорител 1", text: "Добър ден. Мария, ще подготвиш ли предложението?", start: 1, end: 4, final: true },
      { id: "r1", speaker: "Говорител 2", text: "Да, до петък.", start: 5, end: 8, final: true },
    ]);
    // The transcriber forgets the transcript once the platform has it.
    expect(tr.jobs.has(jobId)).toBe(false);
    expect(tr.requests.at(-1)).toMatchObject({ method: "DELETE", path: `/v1/jobs/${jobId}` });

    await settled();
    expect(summaryModel.calls.at(-1)!.content).toContain("[00:00:05] Говорител 2 (Мария): Да, до петък.");
    expect(summaryModel.calls.at(-1)!.content).toContain("Известни говорители:\n- Говорител 2 = Мария");
    expect(summaryModel.calls.at(-1)!.content).toContain("- Вид: Търговска среща");
    expect(summaryModel.calls.at(-1)!.system).toContain("НЕ пиши „Говорител N“");
    const after = await alice.req("GET", `/api/meetings/${up.json.id}`);
    expect(after.json.protocol.tasks[0]).toMatchObject({ task: "Подготви предложението", owners: ["Мария"], deadline: "петък", at: 5 });
    // The same task left in the point is not added twice, and the point keeps no task line.
    expect(after.json.protocol.tasks).toHaveLength(1);
    expect(after.json.protocol.points[0].items).toEqual([]);
    expect(tr.requests.filter((r) => r.path === `/v1/jobs/${jobId}`).at(-1)!.method).toBe("DELETE");

    const md = await alice.req("GET", `/api/meetings/${up.json.id}/transcript.md?lang=bg`);
    expect(md.text).toContain("- Платформа: Качен запис");
    expect(md.text).toContain("- Запис: Среща с клиента.m4a");
    expect(md.text).toContain("**[00:00:05] Мария:** Да, до петък.");
    expect(md.text).toContain("Утвърдил: Петър Петров");
  });

  it("keeps the recording for playback and transcribing again until the meeting is deleted", async () => {
    const alice = await new Client(n.base).login("alice");
    const up = await upload(alice, 5000, "запис.webm");
    const file = (await readdir(recordings)).find((f) => f.startsWith(up.json.id));
    expect(file).toBe(`${up.json.id}.webm`);
    const firstJob = [...tr.jobs.keys()].at(-1)!;

    // Played back in parts, so people can jump to a moment.
    const part = await alice.req("GET", `/api/meetings/${up.json.id}/recording`, undefined, { range: "bytes=10-19" });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe("bytes 10-19/5000");
    expect(part.headers.get("content-type")).toContain("webm");
    const bob = await new Client(n.base).login("bob");
    expect((await bob.req("GET", `/api/meetings/${up.json.id}/recording`)).status).toBe(404);
    // Only while transcribing is it not offered again.
    expect((await alice.req("POST", `/api/meetings/${up.json.id}/retranscribe`)).json.status).toBe("transcribing");

    Object.assign(tr.jobs.get(firstJob), { status: "done", result: { audio_s: 30, speakers: 1, segments: [{ speaker: 0, start: 0, end: 3, text: "Първи опит." }] } });
    await alice.req("GET", `/api/meetings/${up.json.id}`);
    await settled();
    const first = await alice.req("GET", `/api/meetings/${up.json.id}`);
    expect(first.json.meeting).toMatchObject({ status: "completed", protocolStatus: "ready", durationSeconds: 30 });

    const again = await alice.req("POST", `/api/meetings/${up.json.id}/retranscribe`);
    expect(again.status).toBe(202);
    expect(again.json).toMatchObject({ status: "transcribing", protocolStatus: "none" });
    expect(tr.requests.at(-1)).toMatchObject({ method: "POST", path: "/v1/jobs", bytes: 5000 });
    const reset = await alice.req("GET", `/api/meetings/${up.json.id}`);
    expect(reset.json).toMatchObject({ segments: [], protocol: null });

    // The Word protocol carries the logo.
    Object.assign(tr.jobs.get([...tr.jobs.keys()].at(-1)!), { status: "done", result: { audio_s: 30, speakers: 1, segments: [{ speaker: 0, start: 0, end: 3, text: "Втори опит." }] } });
    await alice.req("GET", `/api/meetings/${up.json.id}`);
    await settled();
    const docx = await alice.req("GET", `/api/meetings/${up.json.id}/protocol.docx`);
    expect(docx.status).toBe(200);
    expect(docx.text.slice(0, 2)).toBe("PK");
    expect(docx.text).toContain("word/media/");
    const logo = await alice.req("GET", "/api/meetings/protocol-logo");
    expect(logo.status).toBe(200);
    expect(logo.headers.get("content-type")).toBe("image/png");

    expect((await bob.req("DELETE", `/api/meetings/${up.json.id}`)).status).toBe(404);
    expect((await alice.req("DELETE", `/api/meetings/${up.json.id}`)).status).toBe(204);
    expect((await readdir(recordings)).some((f) => f.startsWith(up.json.id))).toBe(false);
    expect((await alice.req("GET", `/api/meetings/${up.json.id}/recording`)).status).toBe(404);
  });

  it("deletes a meeting still being transcribed and cancels the transcription", async () => {
    const alice = await new Client(n.base).login("alice");
    const up = await upload(alice, 100);
    const job = [...tr.jobs.keys()].at(-1)!;
    expect((await alice.req("DELETE", `/api/meetings/${up.json.id}`)).status).toBe(204);
    expect(tr.jobs.has(job)).toBe(false);
    expect((await readdir(recordings)).some((f) => f.startsWith(up.json.id))).toBe(false);
  });

  it("refuses recordings that are too large or have no sound, and says why", async () => {
    const alice = await new Client(n.base).login("alice");
    const before = tr.requests.length;
    const big = await upload(alice, 2 * 1024 * 1024);
    expect(big.status).toBe(413);
    expect(big.json.error).toBe("meeting_too_large");
    const empty = await upload(alice, 0);
    expect(empty.status).toBe(422);
    expect(empty.json.error).toBe("meeting_not_audio");
    expect(tr.requests.length).toBe(before);
    const kept = (await readdir(recordings)).length;

    tr.refuse = { status: 422, json: { error: "not_audio", message: "The file has no sound that can be read." } };
    try {
      const notAudio = await upload(alice, 100, "notes.pdf");
      expect(notAudio.status).toBe(422);
      expect(notAudio.json.error).toBe("meeting_not_audio");
      tr.refuse = { status: 422, json: { error: "too_long", message: "The recording is longer than 4 hours." } };
      expect((await upload(alice, 100)).json).toMatchObject({ error: "meeting_too_long", message: "The recording is longer than 4 hours." });
    } finally {
      tr.refuse = undefined;
    }
    // A refused recording isn't kept.
    expect((await readdir(recordings)).length).toBe(kept);

    const down = await boot({ TRANSCRIBER_API_URL: "http://127.0.0.1:9", TRANSCRIBER_API_KEY: "transcriber-test-key-0123" });
    try {
      const r = await upload(await new Client(down.base).login("alice"), 100);
      expect(r.status).toBe(503);
      expect(r.json.error).toBe("meeting_transcriber_unavailable");
    } finally {
      await down.app.close();
      await down.deps.connectors.closeAll();
    }
  });

  it("stops a transcription, and reports a lost or failed one in plain words", async () => {
    const alice = await new Client(n.base).login("alice");
    const a = await upload(alice, 100);
    const aJob = [...tr.jobs.keys()].at(-1)!;
    const stopped = await alice.req("POST", `/api/meetings/${a.json.id}/stop`);
    expect(stopped.json).toMatchObject({ status: "failed", error: "You stopped the transcription." });
    expect(tr.jobs.has(aJob)).toBe(false);

    const b = await upload(alice, 100);
    tr.jobs.clear(); // the transcriber restarted
    expect((await alice.req("GET", `/api/meetings/${b.json.id}`)).json.meeting).toMatchObject({ status: "failed", error: expect.stringMatching(/restarted/) });

    const c = await upload(alice, 100);
    Object.assign(tr.jobs.get([...tr.jobs.keys()].at(-1)!), { status: "failed", error: "The recording's sound couldn't be read." });
    expect((await alice.req("GET", `/api/meetings/${c.json.id}`)).json.meeting).toMatchObject({ status: "failed", error: "The recording's sound couldn't be read." });

    const d = await upload(alice, 100);
    Object.assign(tr.jobs.get([...tr.jobs.keys()].at(-1)!), { status: "done", result: { audio_s: 60, speakers: 0, segments: [] } });
    expect((await alice.req("GET", `/api/meetings/${d.json.id}`)).json.meeting).toMatchObject({ status: "failed", error: "No speech was found in the recording." });
  });
});

describe("added meeting transcripts (no bot, no transcriber)", () => {
  let n: { app: INestApplication; deps: PlatformDeps; base: string };
  const protocolModel = {
    descriptor: { provider: "test", name: "scripted-protocol" },
    reply: JSON.stringify({
      meeting_type: "Търговска среща",
      points: [{ number: 1, title: "Бюджет", summary: "Обсъди се бюджетът.", items: [{ label: "РЕШЕНИЕ", text: "Решение: Бюджетът се одобрява.", at: "00:00:05" }] }],
      tasks: [{ number: 1, task: "Изпрати бюджета", owner: "Мария", deadline: "петък", point: 1, origin: "от срещата", at: "00:00:05" }],
      questions: [],
    }),
    calls: [] as { system: string; content: string }[],
    async generate(req: { system: string; messages: { content: string }[] }) {
      this.calls.push({ system: req.system, content: req.messages[0]!.content });
      return { text: this.reply, finishReason: "stop", usage: {}, model: this.descriptor };
    },
  };
  const settled = () => Promise.all(n.deps.meetings!.writing);
  const add = (c: Client, text: string, name?: string) =>
    c.req("POST", "/api/meetings/transcripts", new TextEncoder().encode(text), { "content-type": "text/plain; charset=utf-8", ...(name ? { "x-file-name": encodeURIComponent(name) } : {}) });

  beforeAll(async () => {
    n = await boot({ MEETINGS_ENABLED: "true", MEETING_DEFAULT_APPROVER: "Търговски директор" }, { model: protocolModel as never, meetingSettleMs: 0 });
  });

  afterAll(async () => {
    await n?.app.close();
    await n?.deps.connectors.closeAll();
  });

  it("is offered with neither a bot nor a transcriber", async () => {
    expect((await new Client(n.base).req("GET", "/api/config/public")).json).toMatchObject({ meetingsEnabled: true, meetingUploadsEnabled: false, meetingBotEnabled: false });
    const alice = await new Client(n.base).login("alice");
    expect((await alice.req("POST", "/api/meetings/recordings", new Uint8Array(10), { "x-file-name": "a.m4a" })).status).toBe(404);
  });

  it("writes the protocol from a pasted transcript without times", async () => {
    const alice = await new Client(n.base).login("alice");
    const r = await add(alice, "Иван: Добро утро.\nМария: Да започваме с бюджета.\nИван: Одобряваме го.\nМария: Ще го изпратя до петък.", "Среща 08.12.txt");
    expect(r.status).toBe(201);
    expect(r.json).toMatchObject({ platform: "transcript", status: "completed", meetingLink: "Среща 08.12.txt", language: "bg", hasRecording: false, durationSeconds: null, protocolStatus: "none" });
    // The details sent right after are in the protocol: it is written when the meeting is first opened.
    await alice.req("PATCH", `/api/meetings/${r.json.id}`, { details: { date: "08.12.2026 г.", agenda: "1. Бюджет", approver: "Търговски директор" } });
    expect((await alice.req("GET", `/api/meetings/${r.json.id}`)).json.meeting.protocolStatus).toBe("pending");
    await settled();
    const d = (await alice.req("GET", `/api/meetings/${r.json.id}`)).json;
    expect(d.segments.map((s: { speaker: string }) => s.speaker)).toEqual(["Иван", "Мария", "Иван", "Мария"]);
    expect(d.meeting.protocolStatus).toBe("ready");
    // No times to point back to.
    expect(d.protocol.points[0].items[0]).toMatchObject({ label: "decision", text: "Бюджетът се одобрява.", at: null });
    expect(d.protocol.tasks[0]).toMatchObject({ owners: ["Мария"], at: null });
    const call = protocolModel.calls.at(-1)!;
    expect(call.content).toContain("- Дата: 08.12.2026 г.");
    expect(d.details.approver).toBe("Търговски директор");
    expect(call.content).toContain("Дневен ред (от поканата):\n1. Бюджет");
    expect(call.system).toContain("без часове");
    expect(call.content).toContain("Иван: Добро утро.");
    expect(call.content).not.toContain("[00:00:00]");
    const md = await alice.req("GET", `/api/meetings/${r.json.id}/transcript.md?lang=bg`);
    expect(md.text).toContain("Добавена стенограма");
    expect(md.text).toContain("**Иван:** Добро утро.");
  });

  it("keeps the times and voices of a Teams file", async () => {
    const alice = await new Client(n.base).login("alice");
    const vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:04.000\n<v Ivan Petrov>Good morning.</v>\n\n00:00:05.000 --> 00:00:09.000\n<v Maria Ivanova>The budget is approved.</v>\n";
    const r = await add(alice, vtt, "meeting.vtt");
    expect(r.json).toMatchObject({ language: "en", durationSeconds: 9 });
    await alice.req("GET", `/api/meetings/${r.json.id}`);
    await settled();
    const d = (await alice.req("GET", `/api/meetings/${r.json.id}`)).json;
    expect(d.segments[1]).toMatchObject({ speaker: "Maria Ivanova", start: 5, end: 9 });
    expect(d.protocol.points[0].items[0].at).toBe(5);
    expect(protocolModel.calls.at(-1)!.content).toContain("[00:00:05] Maria Ivanova: The budget is approved.");
  });

  it("refuses an empty or oversized transcript", async () => {
    const alice = await new Client(n.base).login("alice");
    const empty = await add(alice, "  \n\n ");
    expect(empty.status).toBe(422);
    expect(empty.json.error).toBe("meeting_empty_transcript");
    expect((await add(alice, "а".repeat(1_100_000))).status).toBe(413);
  });
});

const uploadAgenda = (c: Client, id: string, data: Uint8Array, name = "agenda.docx") =>
  c.req("POST", `/api/meetings/${id}/agenda-file`, data, { "content-type": "application/octet-stream", "x-file-name": encodeURIComponent(name) });

/** A scripted model: the protocol answer, or the agenda answer when it is asked to read an agenda. */
class ScriptedMeetingModel implements ModelGateway {
  readonly descriptor = { provider: "test", name: "scripted-agenda" };
  protocol = JSON.stringify({ meeting_type: "Среща", points: [{ number: 1, title: "Бюджет", summary: "Обсъди се бюджетът.", items: [] }], tasks: [], questions: [] });
  agenda = "{}";
  readonly calls: { system: string; content: string }[] = [];
  generate(req: GenerateRequest): Promise<GenerateResult> {
    const content = req.messages[0]?.content ?? "";
    this.calls.push({ system: req.system, content });
    const text = req.system.startsWith("Разчиташ ДНЕВЕН РЕД") ? this.agenda : this.protocol;
    return Promise.resolve({ text, finishReason: "stop", usage: {}, model: this.descriptor });
  }
}

describe("meeting agendas, agenda-driven protocols and protocol versions", () => {
  let n: { app: INestApplication; deps: PlatformDeps; base: string };
  const scripted = new ScriptedMeetingModel();
  const settled = () => Promise.all(n.deps.meetings?.writing ?? []);
  const LINES = [
    "Дневен ред на среща на ръководството",
    "Присъединете се: https://us02web.zoom.us/j/81234567890?pwd=abcDEF123",
    "Meeting ID: 812 3456 7890",
    "Парола: 482913",
    "1. Отчет на продажбите",
    "Собственик на темата: Иван Тестов",
  ];
  /** A meeting with a written protocol (an added transcript, opened once). */
  const meeting = async (c: Client) => {
    const r = await c.req("POST", "/api/meetings/transcripts", new TextEncoder().encode("Иван: Добро утро.\nМария: Бюджетът е одобрен."), { "content-type": "text/plain; charset=utf-8" });
    expect(r.status).toBe(201);
    await c.req("GET", `/api/meetings/${r.json.id}`);
    await settled();
    const id: unknown = r.json.id;
    if (typeof id !== "string") throw new Error("The meeting has no id.");
    return id;
  };
  const upload = uploadAgenda;

  beforeAll(async () => {
    n = await boot({ MEETINGS_ENABLED: "true" }, { model: scripted, meetingSettleMs: 0 });
  });

  afterAll(async () => {
    await n?.app.close();
    await n?.deps.connectors.closeAll();
  });

  it("reads an uploaded .docx or .doc agenda into the agenda text, without links or passcodes", async () => {
    const alice = await new Client(n.base).login("alice");
    const id = await meeting(alice);
    const docx = await upload(alice, id, await syntheticDocx(LINES));
    expect(docx.status).toBe(200);
    expect(docx.json.details.agenda).toContain("1. Отчет на продажбите");
    const doc = await upload(alice, id, syntheticDoc(LINES), "agenda.doc");
    expect(doc.status).toBe(200);
    expect(doc.json.details.agenda).toContain("Собственик на темата: Иван Тестов");
    const stored = JSON.stringify((await alice.req("GET", `/api/meetings/${id}`)).json.details);
    expect(stored).not.toMatch(/https?:|zoom\.us|pwd=|812 3456 7890|482913|Парола/i);

    const png = await upload(alice, id, new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0xff]), "agenda.png");
    expect(png.status).toBe(422);
    expect(png.json).toMatchObject({ error: "meeting_unsupported_file", message: expect.stringContaining(".doc, .docx or .txt") });
    expect((await upload(alice, id, new Uint8Array(2 * 1024 * 1024 + 1), "big.txt")).status).toBe(413);
    // Another person's meeting is not found.
    const bob = await new Client(n.base).login("bob");
    expect((await upload(bob, id, await syntheticDocx(LINES))).status).toBe(404);
  });

  it("strips links and passcodes from a pasted agenda and keeps up to 20000 characters", async () => {
    const alice = await new Client(n.base).login("alice");
    const id = await meeting(alice);
    const pasted = await alice.req("PATCH", `/api/meetings/${id}`, { details: { agenda: LINES.join("\n") } });
    expect(pasted.status).toBe(200);
    expect(pasted.json.details.agenda).toBe("Дневен ред на среща на ръководството\n1. Отчет на продажбите\nСобственик на темата: Иван Тестов");
    const long = await alice.req("PATCH", `/api/meetings/${id}`, { details: { agenda: "а".repeat(20_000) } });
    expect(long.status).toBe(200);
    expect((await alice.req("PATCH", `/api/meetings/${id}`, { details: { agenda: "а".repeat(20_001) } })).status).toBe(400);
  });

  it("reads the agenda into a plan that people check and save with the details", async () => {
    const alice = await new Client(n.base).login("alice");
    const id = await meeting(alice);
    scripted.agenda = JSON.stringify({
      place: "Заседателна зала",
      date: "03.03.2027",
      time: "09:30",
      participants: ["Иван Тестов", "Мария Примерна", "Петър Измислен"],
      roles: { chair: "Иван Тестов", secretary: "Петър Измислен", timekeeper: "Мария Примерна" },
      topics: FIFTEEN_TOPICS,
    });
    // A link that reached storage some other way still never goes to the model.
    const row = await createRepositories(db).meetings.update(id, { details: { ...EMPTY_MEETING_DETAILS, date: "01.02.2027", agenda: "1. Тема номер 1\nhttps://zoom.us/j/81234567890?pwd=x\nПарола: 482913" } });
    expect(row.id).toBe(id);
    const parsed = await alice.req("POST", `/api/meetings/${id}/agenda/parse`, {});
    expect(parsed.status).toBe(200);
    expect(parsed.json.agendaPlan.topics).toHaveLength(15);
    expect(parsed.json.agendaPlan.topics[2].owners).toEqual(["Ръководители филиали"]);
    expect(parsed.json.agendaPlan.roles).toEqual({ chair: "Иван Тестов", secretary: "Петър Измислен", timekeeper: "Мария Примерна" });
    // The meeting's own date stays; the agenda's time fills the empty one.
    expect(parsed.json).toMatchObject({ date: "01.02.2027", time: "09:30" });
    const request = scripted.calls.at(-1);
    expect(request?.content).toContain("1. Тема номер 1");
    expect(JSON.stringify(request)).not.toMatch(/zoom\.us|482913|pwd=/);
    // Nothing is saved until people save the checked plan.
    expect((await alice.req("GET", `/api/meetings/${id}`)).json.details.agendaPlan).toBeNull();
    const saved = await alice.req("PATCH", `/api/meetings/${id}`, { details: { agendaPlan: parsed.json.agendaPlan, date: parsed.json.date, time: parsed.json.time } });
    expect(saved.status).toBe(200);
    const after = (await alice.req("GET", `/api/meetings/${id}`)).json.details;
    expect(after.agendaPlan.topics[0]).toEqual({ title: "Тема номер 1", owners: ["Иван Тестов"], attendees: "Всички", goal: "Цел 1", duration: "15 мин.", until: "10:00" });
    expect(after.time).toBe("09:30");
    // Pasted text can be read without saving it first; an answer without topics is explained.
    scripted.agenda = JSON.stringify({ topics: [] });
    const empty = await alice.req("POST", `/api/meetings/${id}/agenda/parse`, { text: "1. Бюджет" });
    expect(empty.status).toBe(422);
    expect(empty.json.error).toBe("meeting_agenda_not_read");
    expect((await (await new Client(n.base).login("bob")).req("POST", `/api/meetings/${id}/agenda/parse`, {})).status).toBe(404);
  });

  it("writes one point per agenda topic, in order, whatever the model did, and takes the header from the agenda", async () => {
    const alice = await new Client(n.base).login("alice");
    const id = await meeting(alice);
    const plan = {
      place: "Заседателна зала",
      participants: ["Иван Тестов", "Мария Примерна", "Петър Измислен"],
      roles: { chair: "Иван Тестов", secretary: "Петър Измислен", timekeeper: "Мария Примерна" },
      topics: FIFTEEN_TOPICS.map((t, i) => ({ ...t, title: `Тема номер ${i + 1}`, owners: typeof t.owners === "string" ? [t.owners] : t.owners })),
    };
    expect((await alice.req("PATCH", `/api/meetings/${id}`, { details: { agendaPlan: plan } })).status).toBe(200);
    // Reordered, two topics presented together, most topics dropped, one topic off the agenda, the wrong participants.
    scripted.protocol = JSON.stringify({
      meeting_type: "Среща на ръководството",
      participants: ["Гост Непознат"],
      times: { start: "10:05", break: "11:30 – 11:45", end: "13:10" },
      points: [
        { number: 2, title: "Тема номер 2", summary: "Втората тема се обсъди.", items: [] },
        { number: 1, title: "Тема номер 1", summary: "Първата тема се обсъди.", items: [{ label: "РЕШЕНИЕ", text: "Цените се запазват." }] },
        { number: 9, title: "Тема номер 9 и Тема номер 13", summary: "Двете теми се представиха заедно.", items: [] },
        { number: 13, title: "Тема номер 13", summary: "Обсъдена заедно с точка 9 от дневния ред.", items: [] },
        { number: 16, title: "Ремонт на покрива", summary: "Обсъди се ремонтът.", items: [], extra: true },
      ],
      tasks: [
        { task: "Изпрати отчета", owner: "Иван Тестов", deadline: "", point: 1 },
        { task: "Поръчай оферти за покрива", owner: "Мария Примерна", deadline: "", point: 16 },
      ],
      questions: [],
    });
    expect((await alice.req("POST", `/api/meetings/${id}/protocol`)).status).toBe(202);
    await settled();
    const protocol = MeetingProtocolSchema.parse((await alice.req("GET", `/api/meetings/${id}`)).json.protocol);
    expect(protocol.points).toHaveLength(16);
    expect(protocol.points.slice(0, 15).map((p) => p.title)).toEqual(plan.topics.map((t) => t.title));
    expect(protocol.points.slice(0, 15).map((p) => p.owners)).toEqual(plan.topics.map((t) => t.owners));
    expect(protocol.points[0]).toMatchObject({ summary: "Първата тема се обсъди.", items: [{ label: "decision", text: "Цените се запазват." }] });
    expect([1, 2, 8, 12].map((i) => protocol.points[i]?.summary)).toEqual([
      "Втората тема се обсъди.",
      "Точката не беше обсъдена.",
      "Двете теми се представиха заедно.",
      "Обсъдена заедно с точка 9 от дневния ред.",
    ]);
    expect(protocol.points[15]).toMatchObject({ title: "Ремонт на покрива", extra: true });
    expect(protocol.points.slice(0, 15).every((p) => !p.extra)).toBe(true);
    expect(protocol.participants).toEqual(plan.participants);
    expect(protocol.times).toEqual({ start: "10:05", break: "11:30 – 11:45", end: "13:10" });
    // The table has the tasks only; the decision stays in point 1.
    expect(protocol.tasks.map((t) => [t.point, t.kind])).toEqual([[1, "task"], [16, "task"]]);
    // The model is given the fixed points, the owners, the roles and the names to spell exactly.
    const call = scripted.calls.at(-1);
    expect(call?.content).toContain("Дневен ред (фиксираните точки на протокола, в този ред):\n1. Тема номер 1 — собственик: Иван Тестов; цел: Цел 1");
    expect(call?.content).toContain("3. Тема номер 3 — собственик: Ръководители филиали");
    expect(call?.content).toContain("Роли: водещ – Иван Тестов; протоколчик – Петър Измислен; отговорник за времето – Мария Примерна");
    expect(call?.content).toContain("Известни хора (пиши имената точно така):");
    expect(call?.content).toContain("- Участници: Иван Тестов, Мария Примерна, Петър Измислен");
    expect(call?.system).toContain('"extra": true');
    expect(call?.system).toContain('"times"');
    // People can correct the times.
    const edited = await alice.req("PATCH", `/api/meetings/${id}/protocol`, { protocol: { ...protocol, generatedAt: undefined, editedAt: undefined, times: { start: "10:00", break: "", end: "13:15" } } });
    expect(edited.status).toBe(200);
    expect(edited.json.protocol.times).toEqual({ start: "10:00", break: "", end: "13:15" });
    // The Markdown and Word files print the agenda's roles, the owners, the times and the off-agenda topics.
    const md = (await alice.req("GET", `/api/meetings/${id}/transcript.md?lang=bg`)).text;
    expect(md).toContain("Водещ на срещата: Иван Тестов");
    expect(md).toContain("Протокол води: Петър Измислен");
    expect(md).toContain("Старт – 10:00, Край – 13:15");
    expect(md).toContain("## 3. Тема номер 3\n\n_Собственик на темата: Ръководители филиали_");
    expect(md.indexOf("### Допълнителни теми извън дневния ред")).toBeGreaterThan(md.indexOf("## 15. Тема номер 15"));
    expect(md).toContain("Изготвил: Петър Измислен");
    expect(md).toContain("**Край на срещата: 13:15**");
    expect(md).toContain("| № | Задача | Отговорник | Срок |\n|---|---|---|---|\n| | **Нови задачи** | | |\n| 1 | Изпрати отчета | Иван Тестов | — |");
    const word =docxText(Buffer.from(await (await fetch(`${n.base}/api/meetings/${id}/protocol.docx`, { headers: { cookie: [...alice.cookies].map(([k, v]) => `${k}=${v}`).join("; ") } })).arrayBuffer()));
    expect(word).toContain("Отговорник за времето: Мария Примерна");
    expect(word.indexOf("16. Ремонт на покрива")).toBeGreaterThan(word.indexOf("Допълнителни теми извън дневния ред"));
  });

  it("reads task rows stored with one owner and no kind, and keeps several owners and decisions", async () => {
    const alice = await new Client(n.base).login("alice");
    const id = await meeting(alice);
    const legacy = {
      meetingType: "Среща",
      date: "",
      time: "",
      participants: [],
      points: [{ id: "p1", title: "Бюджет", summary: "Обсъди се бюджетът.", items: [] }],
      tasks: [{ id: "t1", task: "Изпрати бюджета", owner: "Мария Примерна", deadline: "", point: 1, origin: "", at: null, done: false }],
      questions: [],
      generatedAt: "2026-11-01T10:00:00.000Z",
      editedAt: null,
    };
    if (!/^[\da-f-]{36}$/u.test(id) || JSON.stringify(legacy).includes("'")) throw new Error("Unsafe test SQL.");
    await db.execute(`update meeting_captures set protocol = '${JSON.stringify(legacy)}'::jsonb where id = '${id}'`);
    const old = (await alice.req("GET", `/api/meetings/${id}`)).json;
    expect(old.protocol.tasks).toEqual([{ id: "t1", kind: "task", task: "Изпрати бюджета", owners: ["Мария Примерна"], deadline: "", point: 1, origin: "", at: null, done: false }]);
    expect(old.protocol.times).toEqual({ start: "", break: "", end: "" });
    // Saved back in the new shape, with two owners and a decision row.
    const decision = { id: "t2", kind: "decision", task: "Цените се запазват до 31.03.2027.", owners: ["Иван Тестов", "Ръководители филиали"], deadline: "", point: 1, origin: "", at: null, done: false };
    const tasks = [...MeetingProtocolSchema.parse(old.protocol).tasks, decision];
    const saved = await alice.req("PATCH", `/api/meetings/${id}/protocol`, { protocol: { ...legacy, tasks, generatedAt: undefined, editedAt: undefined } });
    expect(saved.status).toBe(200);
    expect(MeetingProtocolSchema.parse(saved.json.protocol).tasks.map((t) => [t.kind, t.owners])).toEqual([
      ["task", ["Мария Примерна"]],
      ["decision", ["Иван Тестов", "Ръководители филиали"]],
    ]);
    // The exports list tasks only: a stored decision row is not printed in the table.
    const md = (await alice.req("GET", `/api/meetings/${id}/transcript.md?lang=bg`)).text;
    expect(md).toContain("| Мария Примерна |");
    expect(md).not.toContain("| Иван Тестов, Ръководители филиали |");

    // The model's owners as a list or a string; a decision row it put in the table leaves it
    // (the point already says it), and one the point doesn't say becomes the point's decision.
    scripted.protocol = JSON.stringify({
      points: [{ number: 1, title: "Бюджет", summary: "Обсъди се бюджетът.", items: [{ label: "РЕШЕНИЕ", text: "Цените се запазват." }] }],
      tasks: [
        { task: "Цените се запазват.", kind: "Решение", owner: ["Иван Тестов", "Мария Примерна"], deadline: "—", point: 1 },
        { task: "Складът се инвентаризира през януари.", kind: "decision", owner: "Всички", point: 1 },
        { task: "Изпрати ценовата листа", owners: "Петър Измислен; Мария Примерна", deadline: "петък", point: 1 },
        { task: "Провери склада", owner: "—", point: 1 },
      ],
      questions: [],
    });
    await alice.req("POST", `/api/meetings/${id}/protocol`);
    await settled();
    const written = MeetingProtocolSchema.parse((await alice.req("GET", `/api/meetings/${id}`)).json.protocol);
    expect(written.points[0]!.items.map((it) => [it.label, it.text])).toEqual([
      ["decision", "Цените се запазват."],
      ["decision", "Складът се инвентаризира през януари."],
    ]);
    expect(written.tasks.map((t) => [t.kind, t.owners])).toEqual([
      ["task", ["Петър Измислен", "Мария Примерна"]],
      ["task", []],
    ]);
    const word = docxText(Buffer.from(await (await fetch(`${n.base}/api/meetings/${id}/protocol.docx`, { headers: { cookie: [...alice.cookies].map(([k, v]) => `${k}=${v}`).join("; ") } })).arrayBuffer()));
    expect(word).toContain("Петър Измислен, Мария Примерна");
    expect(word).not.toContain("Иван Тестов, Мария Примерна");
  });

  it("changes an approved protocol only through a new version, linked to the one it replaces", async () => {
    const alice = await new Client(n.base).login("alice");
    const a = await meeting(alice);
    await alice.req("PATCH", `/api/meetings/${a}`, { details: { notes: "Бележка", approver: "Иван Тестов" }, speakerNames: { Иван: "Иван Тестов" } });
    // Only an approved protocol gets a new version.
    expect((await alice.req("POST", `/api/meetings/${a}/versions`)).status).toBe(409);
    expect((await alice.req("POST", `/api/meetings/${a}/approve`)).status).toBe(200);
    const before = (await alice.req("GET", `/api/meetings/${a}`)).json;

    const created = await alice.req("POST", `/api/meetings/${a}/versions`);
    expect(created.status).toBe(201);
    const b = created.json;
    expect(b.meeting).toMatchObject({ version: 2, previousVersionId: a, approvedAt: null, hasRecording: false, protocolStatus: "ready" });
    expect(b.meeting.id).not.toBe(a);
    expect(b.details).toEqual(before.details);
    expect(b.speakerNames).toEqual(before.speakerNames);
    expect(b.segments).toEqual(before.segments);
    expect(b.protocol).toEqual({ ...before.protocol, editedAt: null });
    // Asking again gives the same draft; a draft or another person's meeting gets none.
    expect((await alice.req("POST", `/api/meetings/${a}/versions`)).json.meeting.id).toBe(b.meeting.id);
    expect((await alice.req("POST", `/api/meetings/${b.meeting.id}/versions`)).status).toBe(409);
    expect((await (await new Client(n.base).login("bob")).req("POST", `/api/meetings/${a}/versions`)).status).toBe(404);

    // The draft can be changed and approved; the approved version stays exactly as it was.
    const edited = await alice.req("PATCH", `/api/meetings/${b.meeting.id}/protocol`, { protocol: { ...b.protocol, generatedAt: undefined, editedAt: undefined, meetingType: "Поправена среща" } });
    expect(edited.status).toBe(200);
    expect((await alice.req("PATCH", `/api/meetings/${a}/protocol`, { protocol: { ...b.protocol, generatedAt: undefined, editedAt: undefined } })).status).toBe(409);
    expect((await alice.req("POST", `/api/meetings/${b.meeting.id}/approve`)).status).toBe(200);
    expect((await alice.req("GET", `/api/meetings/${a}`)).json).toEqual(before);
    const word = docxText(Buffer.from(await (await fetch(`${n.base}/api/meetings/${b.meeting.id}/protocol.docx`, { headers: { cookie: [...alice.cookies].map(([k, v]) => `${k}=${v}`).join("; ") } })).arrayBuffer()));
    expect(word).toContain("Версия 2");

    // The list shows the newest version with the one just before it underneath.
    const ids = async () => MeetingViewSchema.array().parse((await alice.req("GET", "/api/meetings")).json).map((m) => m.id);
    const listed = await ids();
    expect(listed.indexOf(a)).toBe(listed.indexOf(b.meeting.id) + 1);
    // Asking on an older version continues the chain from its newest version instead of forking it.
    const c = (await alice.req("POST", `/api/meetings/${a}/versions`)).json;
    expect(c.meeting).toMatchObject({ version: 3, previousVersionId: b.meeting.id });
    expect((await alice.req("POST", `/api/meetings/${b.meeting.id}/versions`)).json.meeting.id).toBe(c.meeting.id);
    const three = await ids();
    expect(three.indexOf(b.meeting.id)).toBe(three.indexOf(c.meeting.id) + 1);
    expect(three).not.toContain(a);
    // Version 1 is still reached from version 2's link.
    expect((await alice.req("GET", `/api/meetings/${b.meeting.id}`)).json.meeting.previousVersionId).toBe(a);

    // Deleting the draft brings the approved version back as the newest; approved versions can't be deleted.
    expect((await alice.req("DELETE", `/api/meetings/${c.meeting.id}`)).status).toBe(204);
    const after = await ids();
    expect(after.indexOf(a)).toBe(after.indexOf(b.meeting.id) + 1);
    expect((await alice.req("DELETE", `/api/meetings/${a}`)).status).toBe(409);
    expect((await alice.req("DELETE", `/api/meetings/${b.meeting.id}`)).status).toBe(409);
  });

  it("refuses an agenda file once the protocol is approved", async () => {
    const alice = await new Client(n.base).login("alice");
    const id = await meeting(alice);
    expect((await alice.req("POST", `/api/meetings/${id}/approve`)).status).toBe(200);
    const r = await upload(alice, id, await syntheticDocx(LINES));
    expect(r.status).toBe(409);
    expect(r.json.error).toBe("meeting_protocol_locked");
    expect((await alice.req("POST", `/api/meetings/${id}/agenda/parse`, { text: "1. Бюджет" })).json.error).toBe("meeting_protocol_locked");
  });
});
