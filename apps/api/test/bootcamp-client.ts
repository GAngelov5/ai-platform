/** What the Bootcamp API tests share: a real app on in-process PostgreSQL, and a signed-in client. */
import type { INestApplication } from "@nestjs/common";
import type { GenerateRequest, ModelGateway } from "@platform/ai";
import { BootcampDetailSchema, type BootcampDetail } from "@platform/contracts";
import type { Database } from "@platform/database";
import { loadPlatformConfig } from "@platform/security";
import { expect } from "vitest";
import { z } from "zod";
import { buildDeps, createApiApp, createLogger, type PlatformDeps } from "../src/app.js";

/** An answer of the API; `detail` checks it against the contract every time it is read. */
export class Reply {
  readonly status: number;
  readonly headers: Headers;
  readonly json: unknown;
  constructor(
    res: Response,
    readonly text: string,
  ) {
    this.status = res.status;
    this.headers = res.headers;
    const isJson = res.headers.get("content-type")?.includes("json") === true && text !== "";
    this.json = isJson ? JSON.parse(text) : undefined;
  }

  get detail(): BootcampDetail {
    return BootcampDetailSchema.parse(this.json);
  }
}

const ErrorBody = z.object({ error: z.string(), message: z.string() });
/** The machine-readable reason of a refused request. */
export const reasonOf = (r: Reply) => ErrorBody.parse(r.json).error;

export class Client {
  private readonly cookies = new Map<string, string>();
  constructor(private readonly base: string) {}

  /** A string body is sent as plain text, anything else as JSON. */
  async req(method: string, path: string, body?: unknown): Promise<Reply> {
    const headers: Record<string, string> = {};
    if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    const csrf = this.cookies.get("platform_csrf");
    if (method !== "GET" && csrf !== undefined) headers["x-csrf-token"] = csrf;
    if (body !== undefined) headers["content-type"] = typeof body === "string" ? "text/plain" : "application/json";
    const init: RequestInit = { method, headers };
    if (body !== undefined) init.body = typeof body === "string" ? body : JSON.stringify(body);
    const res = await fetch(this.base + path, init);
    for (const c of res.headers.getSetCookie()) {
      const [pair = ""] = c.split(";");
      const at = pair.indexOf("=");
      this.cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return new Reply(res, await res.text());
  }

  async login(principalId: string): Promise<this> {
    await this.req("GET", "/api/auth/csrf");
    expect((await this.req("POST", "/api/auth/dev-login", { principalId })).status).toBe(200);
    return this;
  }
}

/** A model that answers with what the test scripts, and remembers what it was asked. */
export class ScriptedModel implements ModelGateway {
  readonly descriptor = { provider: "scripted", name: "bootcamp-test" };
  readonly calls: GenerateRequest[] = [];
  constructor(public reply: (req: GenerateRequest) => string | Promise<string>) {}

  async generate(req: GenerateRequest) {
    this.calls.push(req);
    return { text: await this.reply(req), finishReason: "stop", usage: {}, model: this.descriptor };
  }
}

export interface Booted {
  app: INestApplication;
  deps: PlatformDeps;
  base: string;
  /** Everything the app logged, as it was written. */
  logged: () => string;
  as: (principalId: string) => Promise<Client>;
}

/** Waits until the background jobs are done. */
export async function finished(api: Booted): Promise<void> {
  const running = api.deps.bootcamp?.running ?? new Set();
  while (running.size > 0) await Promise.all(running);
}

export async function boot(db: Database, opts: { env?: Record<string, string>; model?: ModelGateway } = {}): Promise<Booted> {
  const config = loadPlatformConfig({ APP_ENV: "test", DEV_AUTH_ENABLED: "true", ...opts.env });
  const lines: string[] = [];
  const logger = createLogger("trace", "api", { write: (line) => void lines.push(line) });
  const input: Parameters<typeof buildDeps>[0] = { config, db, logger, pingDatabase: () => Promise.resolve(), secret: () => undefined };
  if (opts.model !== undefined) input.model = opts.model;
  const deps = await buildDeps(input);
  const app = await createApiApp(deps);
  await app.listen(0, "127.0.0.1");
  const base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
  return { app, deps, base, logged: () => lines.join(""), as: (p) => new Client(base).login(p) };
}
