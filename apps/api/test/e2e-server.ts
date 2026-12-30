/**
 * The API for the web app's end-to-end tests (apps/web/e2e) and for trying the Meetings pages by hand,
 * with nothing else installed: in-process PostgreSQL (PGlite) with the real migrations and the
 * synthetic fixtures, a scripted protocol writer, and local fakes of the notetaker (Vexa) and the
 * transcriber, so every meetings feature is switched on.
 *
 *   node --conditions=@platform/source --import tsx test/e2e-server.ts     (from apps/api)
 *
 * E2E_API_PORT (default 4731) is the API; E2E_WEB_ORIGIN (default http://localhost:3731) is where
 * the web app runs. Three demo meetings are added for alice: an approved one, a draft with an open
 * question, and a draft without questions. Not for production: data lives in memory only.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { GenerateRequest } from "@platform/ai";
import { createTestDatabase } from "@platform/database/testing";
import { loadPlatformConfig } from "@platform/security";
import { seedFixtures } from "@platform/worker/seed";
import { buildDeps, createApiApp, createLogger } from "../src/app.js";
import { bootcampReply } from "./bootcamp-e2e-model.js";

const API_PORT = Number(process.env.E2E_API_PORT ?? 4731);
const WEB_ORIGIN = process.env.E2E_WEB_ORIGIN ?? "http://localhost:3731";
const FIXTURES_ROOT = fileURLToPath(new URL("../../../fixtures", import.meta.url));

/** What the fake notetaker and transcriber "heard": times match the protocol's items below. */
const LINES = [
  { speaker: "Maria", start: 1, end: 4, text: "Good morning, let's go through the offer first." },
  { speaker: "Ivan", start: 5, end: 9, text: "The offer goes out this week, I will send it on Friday." },
  { speaker: "Maria", start: 12, end: 16, text: "Next, the budget for the second quarter." },
  { speaker: "Ivan", start: 20, end: 25, text: "We agreed the budget stays as it is." },
  { speaker: "Maria", start: 31, end: 35, text: "Last point: the trade fair in March. Petar books the stand." },
];

/** The protocol the scripted model writes for every meeting: three points, two tasks, one question. */
const PROTOCOL = {
  meeting_type: "",
  date: "22.12.2026 г.",
  time: "10:00 ч.",
  participants: ["Maria", "Ivan", "Petar"],
  points: [
    {
      number: 1,
      title: "Offer",
      summary: "The offer for the client was discussed.",
      items: [{ label: "РЕШЕНИЕ", text: "The offer goes out this week.", at: "00:00:05" }],
    },
    { number: 2, title: "Budget", summary: "The second-quarter budget was reviewed.", items: [{ label: "РЕШЕНИЕ", text: "The budget stays as it is.", at: "00:00:20" }] },
    { number: 3, title: "Trade fair", summary: "The March trade fair was planned.", items: [{ label: "ИНФОРМАЦИЯ", text: "The stand is booked early.", at: "00:00:31" }] },
  ],
  tasks: [
    { number: 1, task: "Send the offer", owners: ["Ivan"], deadline: "26.12.2026 г.", point: 1, origin: "от срещата", at: "00:00:05" },
    { number: 2, task: "Book the trade fair stand", owners: ["Petar"], deadline: "15.01.2027 г.", point: 3, origin: "от срещата", at: "00:00:31" },
  ],
  questions: [{ point: "2", question: "Who approves the budget?" }],
};

/** Writes the protocol, or answers Bootcamp, after a short pause, so "Writing…" can be seen. */
const scriptedModel = {
  descriptor: { provider: "e2e", name: "scripted-protocol" },
  async generate(req: GenerateRequest) {
    await new Promise((r) => {
      setTimeout(r, 1500);
    });
    return { text: bootcampReply(req) ?? JSON.stringify(PROTOCOL), finishReason: "stop", usage: {}, model: scriptedModel.descriptor };
  },
};

/**
 * The notetaker and the transcriber, in one local server. A bot is admitted after 2 s and hears one
 * line every 2 s until it is stopped. A transcription job runs after 2 s and is done after 6 s.
 */
interface Bot {
  id: number;
  nativeId: string;
  startedAt: number;
  stoppedAt?: number;
}
const bots = new Map<number, Bot>();
const jobs = new Map<string, { createdAt: number }>();
let nextBot = 100;
let nextJob = 1;

const linesFor = (bot: Bot) => {
  const heard = Math.floor(((bot.stoppedAt ?? Date.now()) - bot.startedAt - 2000) / 2000) + 1;
  return LINES.slice(0, Math.max(0, heard));
};

async function fakes(req: IncomingMessage, res: ServerResponse) {
  let raw = "";
  for await (const c of req) raw += typeof c === "string" ? c : (c as Buffer).toString("latin1");
  const send = (status: number, json: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(json));
  const url = req.url ?? "";
  // Vexa
  if (req.method === "POST" && url === "/bots") {
    const body = JSON.parse(raw) as { meeting_url: string };
    const nativeId = /\/j\/(\d+)/.exec(body.meeting_url)?.[1] ?? String(nextBot);
    const bot = { id: nextBot++, nativeId, startedAt: Date.now() };
    bots.set(bot.id, bot);
    return send(201, { id: bot.id, platform: "zoom", native_meeting_id: nativeId, status: "requested" });
  }
  if (req.method === "GET" && url.startsWith("/transcripts/by-id/")) {
    const bot = bots.get(Number(url.split("/").pop()));
    if (!bot) return send(404, { detail: "Not Found" });
    const status = bot.stoppedAt ? "completed" : Date.now() - bot.startedAt < 2000 ? "joining" : "active";
    const segments = linesFor(bot).map((l, i) => ({ segment_id: `s${i}`, speaker: l.speaker, text: l.text, start: l.start, end: l.end, completed: true }));
    return send(200, { status, start_time: new Date(bot.startedAt).toISOString(), end_time: bot.stoppedAt ? new Date(bot.stoppedAt).toISOString() : null, segments, data: {} });
  }
  if (req.method === "DELETE" && url.startsWith("/bots/")) {
    const nativeId = url.split("/").pop();
    for (const bot of bots.values()) if (bot.nativeId === nativeId && !bot.stoppedAt) bot.stoppedAt = Date.now();
    return send(200, { status: "stopping" });
  }
  // Transcriber
  if (req.method === "POST" && url === "/v1/jobs") {
    const id = `job${nextJob++}`;
    jobs.set(id, { createdAt: Date.now() });
    return send(202, { id, status: "queued", position: 1, audio_s: 35, estimate_s: 6, error: null });
  }
  if (url.startsWith("/v1/jobs/")) {
    const id = url.replace("/v1/jobs/", "");
    const job = jobs.get(id);
    if (!job) return send(404, { error: "not_found" });
    if (req.method === "DELETE") {
      jobs.delete(id);
      return send(200, { id, status: "cancelled" });
    }
    const age = Date.now() - job.createdAt;
    if (age < 2000) return send(200, { id, status: "queued", position: 1, audio_s: 35, estimate_s: 6, error: null });
    if (age < 6000) return send(200, { id, status: "running", position: null, audio_s: 35, estimate_s: 4, error: null });
    const speakers = ["Maria", "Ivan"];
    return send(200, {
      id,
      status: "done",
      position: null,
      audio_s: 35,
      estimate_s: 0,
      error: null,
      result: { audio_s: 35, speakers: 2, segments: LINES.map((l) => ({ speaker: speakers.indexOf(l.speaker), start: l.start, end: l.end, text: l.text })) },
    });
  }
  send(404, { detail: "Not Found" });
}

/** A signed-in client for seeding, through the API's own HTTP endpoints. */
async function client(base: string, principalId: string) {
  const cookies = new Map<string, string>();
  const req = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const h: Record<string, string> = { origin: WEB_ORIGIN, ...headers };
    if (cookies.size) h.cookie = [...cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    if (method !== "GET" && cookies.has("platform_csrf")) h["x-csrf-token"] = cookies.get("platform_csrf")!;
    const text = typeof body === "string";
    if (body !== undefined && !text) h["content-type"] = "application/json";
    const res = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : text ? body : JSON.stringify(body) });
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(";");
      const i = kv!.indexOf("=");
      cookies.set(kv!.slice(0, i), kv!.slice(i + 1));
    }
    const out = await res.text();
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${out}`);
    return out ? (JSON.parse(out) as Record<string, any>) : {};
  };
  await req("GET", "/api/auth/csrf");
  await req("POST", "/api/auth/dev-login", { principalId });
  return req;
}

const transcriptText = LINES.map((l) => `[00:00:${String(l.start).padStart(2, "0")}] ${l.speaker}: ${l.text}`).join("\n");

async function main() {
  const { db } = await createTestDatabase();
  await seedFixtures(db, FIXTURES_ROOT, "cust_demo");
  const fakeServer = createServer((req, res) => void fakes(req, res));
  const fakesUrl = await new Promise<string>((r) => fakeServer.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${(fakeServer.address() as { port: number }).port}`)));
  const env = {
    APP_ENV: "development",
    DEV_AUTH_ENABLED: "true",
    LOG_LEVEL: "warn",
    API_PORT: String(API_PORT),
    PUBLIC_ORIGIN: WEB_ORIGIN,
    MEETINGS_ENABLED: "true",
    VEXA_API_URL: fakesUrl,
    VEXA_API_KEY: "e2e-vexa-key-0123456789",
    MEETING_BOT_NAME: "Notetaker",
    TRANSCRIBER_API_URL: fakesUrl,
    TRANSCRIBER_API_KEY: "e2e-transcriber-key-0123",
    TRANSCRIBER_MAX_UPLOAD_MB: "1",
    MEETING_RECORDINGS_DIR: await mkdtemp(join(tmpdir(), "e2e-recordings-")),
    MEETING_DEFAULT_APPROVER: "Petar Petrov",
  };
  const config = loadPlatformConfig(env);
  const deps = await buildDeps({
    config,
    db,
    logger: createLogger("warn"),
    pingDatabase: async () => {},
    model: scriptedModel as never,
    secret: (n) => env[n as keyof typeof env],
    meetingSettleMs: 0,
  });
  const app = await createApiApp(deps);
  await app.listen(API_PORT, "127.0.0.1");
  const base = `http://127.0.0.1:${API_PORT}`;

  // Three demo meetings for alice: approved, a draft with an open question, a draft without.
  const alice = await client(base, "alice");
  const add = async (name: string, meetingType: string) => {
    const m = await alice("POST", "/api/meetings/transcripts", transcriptText, { "content-type": "text/plain", "x-file-name": encodeURIComponent(name) });
    await alice("PATCH", `/api/meetings/${m.id}`, { details: { meetingType, secretary: "Maria Ivanova", approver: "Petar Petrov" } });
    return m.id as string;
  };
  const approved = await add("board-november.txt", "Board meeting (November)");
  const open = await add("sales-weekly.txt", "Weekly sales meeting");
  const clean = await add("project-kickoff.txt", "Project kickoff");
  /** The protocol, once the scripted model has written it. */
  const written = async (id: string) => {
    for (let i = 0; i < 60; i++) {
      await Promise.all(deps.meetings!.writing);
      const d = await alice("GET", `/api/meetings/${id}`);
      if (d.protocol) return d.protocol;
      if (d.meeting.protocolStatus === "failed") throw new Error(`protocol failed: ${d.protocolError}`);
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error(`no protocol for ${id}`);
  };
  const resolve = async (id: string) => {
    const protocol = await written(id);
    const { generatedAt: _g, editedAt: _e, ...body } = protocol;
    await alice("PATCH", `/api/meetings/${id}/protocol`, { protocol: { ...body, questions: body.questions.map((q: object) => ({ ...q, status: "resolved" })) } });
  };
  await resolve(approved);
  await alice("POST", `/api/meetings/${approved}/approve`);
  await resolve(clean);
  await written(open);
  console.log(JSON.stringify({ ready: true, api: base, web: WEB_ORIGIN, demo: { approved, open, clean } }));

  const shutdown = async () => {
    await app.close();
    fakeServer.close();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown());
  process.on("SIGINT", () => void shutdown());
}

main().catch((err) => {
  console.error("e2e server failed:", err);
  process.exit(1);
});
