import { z } from "zod";
import { ConfigurationError } from "./errors.js";
import { assertApprovedEndpoint, isLocalHostname } from "./egress.js";

const bool = z
  .enum(["true", "false", "1", "0"])
  .transform((v) => v === "true" || v === "1");
const list = z
  .string()
  .transform((v) => v.split(",").map((s) => s.trim()).filter(Boolean));

const EnvSchema = z.object({
  APP_ENV: z.enum(["development", "test", "production"]).default("development"),
  CUSTOMER_ID: z.string().regex(/^[a-z0-9_-]{2,64}$/).default("cust_demo"),
  BRAND_NAME: z.string().min(1).max(80).default("Company Brain (synthetic demo)"),
  POLICY_VERSION: z.string().min(1).default("policy-2026-10-18.1"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),

  DATABASE_URL: z.string().min(1).optional(),
  REDIS_URL: z.string().min(1).optional(),

  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  PUBLIC_ORIGIN: z.string().url().default("http://localhost:3000"),
  COOKIE_SECURE: bool.default(false),
  SESSION_TTL_MINUTES: z.coerce.number().int().min(5).max(24 * 60).default(480),

  AUTH_MODE: z.enum(["dev", "oidc"]).default("dev"),
  DEV_AUTH_ENABLED: bool.default(false),
  OIDC_ISSUER: z.string().url().optional(),
  OIDC_CLIENT_ID: z.string().optional(),
  OIDC_CLIENT_SECRET: z.string().optional(),
  /** ID-token claim holding the user's directory groups (Keycloak "groups", Entra "groups", Okta "groups"). */
  OIDC_GROUPS_CLAIM: z.string().min(1).default("groups"),
  /** JSON: directory group -> platform group. Unmapped groups give no access (fail closed). */
  OIDC_GROUP_MAP: z.string().optional(),
  /** Directory groups whose members get the admin role (comma-separated). */
  OIDC_ADMIN_GROUPS: z.string().default(""),
  OIDC_SCOPES: z.string().default("openid email profile"),
  /** Who may sign in, when the provider serves more than this company (Google): verified addresses ... */
  OIDC_ALLOWED_EMAILS: z.string().default(""),
  /** ... and/or whole domains. For Google, a domain means a Workspace domain (the hd claim). */
  OIDC_ALLOWED_DOMAINS: z.string().default(""),
  /** Platform groups every signed-in user gets (Google sends no groups). */
  OIDC_DEFAULT_GROUPS: z.string().default(""),

  KNOWLEDGE_PROVIDER: z.enum(["fixture", "ragflow", "lightrag"]).default("fixture"),
  FIXTURES_DIR: z.string().optional(),
  RAGFLOW_BASE_URL: z.string().url().optional(),
  RAGFLOW_API_KEY: z.string().optional(),
  RAGFLOW_DATASET_ID: z.string().regex(/^[A-Za-z0-9_-]+$/).optional(),
  RAGFLOW_TIMEOUT_MS: z.coerce.number().int().min(500).max(60000).default(15000),
  LIGHTRAG_PARTITIONS: z.string().optional(),
  LIGHTRAG_API_KEY: z.string().optional(),
  LIGHTRAG_QUERY_MODE: z.enum(["naive", "local", "global", "hybrid", "mix"]).default("mix"),
  LIGHTRAG_RANKING: z.enum(["lexical", "native"]).default("lexical"),
  LIGHTRAG_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300000).default(60000),

  /**
   * How evidence is found and scored (ADR 0010): query-term overlap; embedding similarity over
   * the backend's candidates (semantic); or hybrid, where every authorized chunk is also a
   * candidate by embedding similarity (finds documents that share no words with the question).
   */
  EVIDENCE_SCORING: z.enum(["lexical", "semantic", "hybrid"]).default("lexical"),
  /** ollama: POST /api/embed. openai-compatible: POST {base}/embeddings (vLLM, TEI, Gemini). */
  EMBEDDING_PROVIDER: z.enum(["ollama", "openai-compatible"]).default("ollama"),
  EMBEDDING_BASE_URL: z.string().url().optional(),
  /** For openai-compatible embeddings. Falls back to MODEL_API_KEY when the embedding endpoint is the model's own host. */
  EMBEDDING_API_KEY: z.string().optional(),
  EMBEDDING_MODEL: z.string().min(1).default("nomic-embed-text"),
  EMBEDDING_TIMEOUT_MS: z.coerce.number().int().min(500).max(120000).default(15000),
  /**
   * Cosine mapped to evidence score 0 and 1. Unset: the measured values for known
   * models (SCORE_CALIBRATION below), else nomic-embed-text's.
   */
  SEMANTIC_SCORE_FLOOR: z.coerce.number().min(-1).max(1).optional(),
  SEMANTIC_SCORE_CEIL: z.coerce.number().min(-1).max(1).optional(),
  /** Hybrid: share of word overlap in the evidence score (ADR 0010, decision 5). */
  HYBRID_LEXICAL_WEIGHT: z.coerce.number().min(0).max(1).default(0.2),

  /** JSON list of knowledge sources (packages/knowledge SourcesConfigSchema); defaults to the synthetic sources. */
  KNOWLEDGE_SOURCES: z.string().optional(),
  INGEST_INTERVAL_MINUTES: z.coerce.number().int().min(1).max(24 * 60).default(15),
  /** Adds the synthetic evaluation corpus (fixtures/sources/eval-corpus) to the default sources. */
  KNOWLEDGE_INCLUDE_EVAL_CORPUS: bool.default(false),
  /** JSON allowlist of MCP servers with pinned tool hashes (see packages/connectors McpServersSchema). */
  MCP_SERVERS: z.string().optional(),
  LICENCE_FILE: z.string().min(1).optional(),
  // Personal Google connections (ADR 0015): calendar read-only, per user.
  GOOGLE_OAUTH_CLIENT_ID: z.string().min(1).optional(),
  GOOGLE_OAUTH_CLIENT_SECRET: z.string().min(1).optional(),
  /** Time zone for times users give without one (calendar events). IANA name, e.g. Europe/Sofia. */
  PLATFORM_TIME_ZONE: z.string().default("UTC"),
  /** 32 random bytes, base64: seals stored connection tokens. */
  CONNECTION_ENCRYPTION_KEY: z.string().min(1).optional(),
  // Notion source (ADR 0015). The token itself is read by reference (NOTION_TOKEN), never stored.
  NOTION_TOKEN: z.string().min(1).optional(),
  // Or: a Notion public integration, so an admin connects with "Connect" (Notion's own sign-in and page picker).
  NOTION_OAUTH_CLIENT_ID: z.string().min(1).optional(),
  NOTION_OAUTH_CLIENT_SECRET: z.string().min(1).optional(),
  /** Platform groups that may read every page shared with the Notion integration. */
  NOTION_ACL_GROUPS: z.string().default("all-staff"),
  // Airtable source (ADR 0015 addendum): an OAuth integration, so an admin connects with "Connect" and picks bases on Airtable's screen.
  AIRTABLE_CLIENT_ID: z.string().min(1).optional(),
  AIRTABLE_CLIENT_SECRET: z.string().min(1).optional(),
  /** Platform groups that may read every record of every granted base. */
  AIRTABLE_ACL_GROUPS: z.string().default("all-staff"),
  /** Optional per-base override, JSON: {"appXXXXXXXXXXXXXX": ["finance-legal"]}. Those bases are readable by these groups instead. */
  AIRTABLE_BASE_ACL_GROUPS: z.string().optional(),
  // Meeting notetaker (Vexa): a bot that joins Zoom/Teams and transcribes. Off unless both are set.
  VEXA_API_URL: z.string().url().optional(),
  VEXA_API_KEY: z.string().min(1).optional(),
  /**
   * Optional second Vexa install for Google Meet only, whose bots join signed in to a Google
   * account (Meet refuses anonymous guests). Teams and Zoom stay on VEXA_API_URL.
   */
  VEXA_MEET_API_URL: z.string().url().optional(),
  VEXA_MEET_API_KEY: z.string().min(1).optional(),
  /**
   * The Meetings page without a bot or a transcriber: people add a meeting's transcript (pasted, or a
   * .txt/.vtt/.srt file) and the platform's model writes the protocol. On anyway when either is set.
   */
  MEETINGS_ENABLED: bool.default(false),
  /** The name the bot shows in the meeting. */
  MEETING_BOT_NAME: z.string().min(1).max(100).default("Notetaker"),
  // Uploaded meeting recordings: the platform's transcriber service (services/transcriber,
  // Bulgarian speech recognition). Off unless both are set.
  TRANSCRIBER_API_URL: z.string().url().optional(),
  TRANSCRIBER_API_KEY: z.string().min(16).optional(),
  /** The largest recording a person may upload. */
  TRANSCRIBER_MAX_UPLOAD_MB: z.coerce.number().int().min(1).max(4096).default(1024),
  /**
   * Where uploaded recordings are kept (for playback and transcribing again) until their meeting
   * is deleted. Unset: a recording is deleted as soon as it is transcribed.
   */
  MEETING_RECORDINGS_DIR: z.string().min(1).optional(),
  /** A PNG or JPEG printed at the top of every protocol (the company's logo). */
  MEETING_PROTOCOL_LOGO: z.string().min(1).optional(),
  /** A PNG or JPEG letterhead (logo, address, contacts) across the top of every page of a protocol, instead of the logo. */
  MEETING_PROTOCOL_LETTERHEAD: z.string().min(1).optional(),
  /** Prefilled on a new meeting: its type ("Търговска среща") and who approves the protocol (Утвърдил). */
  MEETING_DEFAULT_TYPE: z.string().max(200).default(""),
  MEETING_DEFAULT_APPROVER: z.string().max(200).default(""),
  ACTION_PROPOSAL_TTL_MINUTES: z.coerce.number().int().min(1).max(24 * 60).default(30),

  /** The Bootcamp module: part of every deployment, without a licence check, unless turned off here. */
  BOOTCAMP_ENABLED: bool.default(true),

  MODEL_MODE: z.enum(["local", "hybrid"]).default("local"),
  MODEL_PROVIDER: z.enum(["fake", "openai-compatible"]).default("fake"),
  MODEL_BASE_URL: z.string().url().optional(),
  MODEL_NAME: z.string().optional(),
  MODEL_API_KEY: z.string().optional(),
  MODEL_APPROVED_ENDPOINTS: list.default([]),
  MODEL_TIMEOUT_MS: z.coerce.number().int().min(1000).max(900000).default(60000),
});

export interface PlatformConfig {
  env: "development" | "test" | "production";
  customerId: string;
  brandName: string;
  policyVersion: string;
  logLevel: string;
  /** Signed licence (ADR 0014); outside production the development licence is the default. */
  licenceFile?: string;
  databaseUrl?: string;
  redisUrl?: string;
  api: { port: number; publicOrigin: string; cookieSecure: boolean; sessionTtlMinutes: number };
  auth:
    | { mode: "dev"; devAuthEnabled: boolean }
    | {
        mode: "oidc";
        devAuthEnabled: false;
        issuer: string;
        clientId: string;
        clientSecret: string;
        redirectUri: string;
        scopes: string;
        groupsClaim: string;
        groupMap: Record<string, string>;
        adminGroups: string[];
        allowedEmails: string[];
        allowedDomains: string[];
        defaultGroups: string[];
      };
  knowledge:
    | { provider: "fixture"; fixturesDir?: string }
    | { provider: "ragflow"; baseUrl: string; apiKey: string; datasetId: string; timeoutMs: number }
    | {
        provider: "lightrag";
        partitions: { id: string; url: string; sourceIds: string[]; aclGroups: string[] }[];
        apiKey: string;
        queryMode: "naive" | "local" | "global" | "hybrid" | "mix";
        ranking: "lexical" | "native";
        timeoutMs: number;
        fixturesDir?: string;
      };
  evidenceScoring:
    | { mode: "lexical" }
    | { mode: "semantic" | "hybrid"; provider: "ollama" | "openai-compatible"; baseUrl: string; apiKey?: string; model: string; timeoutMs: number; floor: number; ceil: number; lexicalWeight: number };
  integrations: {
    mcpServersJson?: string;
    proposalTtlMinutes: number;
    /** Personal Google connections; absent when not configured. */
    google?: { clientId: string; clientSecret: string; redirectUri: string; timeZone: string };
    /** Notion "Connect" (organization connection, admins only). */
    notion?: { clientId: string; clientSecret: string; redirectUri: string };
    /** Airtable "Connect" (organization connection, admins only). */
    airtable?: { clientId: string; clientSecret: string; redirectUri: string };
    connectionEncryptionKey?: string;
  };
  /** The Bootcamp module (interview, business map, plan). */
  bootcampEnabled: boolean;
  /** Meetings: recordings uploaded for transcription, a notetaker bot (Vexa), or both. */
  meetings?: {
    botName: string;
    /** Uploaded recordings are kept here until their meeting is deleted; unset: not kept. */
    recordingsDir?: string;
    /** The company logo printed on protocols (a PNG or JPEG file). */
    protocolLogo?: string;
    /** The company letterhead across the top of every page of a protocol (a PNG or JPEG file). */
    protocolLetterhead?: string;
    defaults: { meetingType: string; approver: string };
    vexa?: { vexaUrl: string; apiKey: string; meet?: { vexaUrl: string; apiKey: string } };
    transcriber?: { url: string; apiKey: string; maxUploadBytes: number };
  };
  ingestion: {
    sourcesJson?: string;
    intervalMinutes: number;
    includeEvalCorpus: boolean;
    /** Adds the Notion source to the default sources when NOTION_TOKEN or the Notion OAuth client is set. */
    /** viaConnection: the token comes from the admin's "Connect Notion", not NOTION_TOKEN. */
    notion?: { aclGroups: string[]; viaConnection: boolean };
    /** Adds the Airtable source when the Airtable OAuth client is set; baseAclGroups overrides aclGroups per base id. */
    airtable?: { aclGroups: string[]; baseAclGroups: Record<string, string[]> };
  };
  model:
    | { mode: "local" | "hybrid"; provider: "fake" }
    | {
        mode: "local" | "hybrid";
        provider: "openai-compatible";
        baseUrl: string;
        name: string;
        apiKey?: string;
        approvedEndpoints: string[];
        timeoutMs: number;
      };
}

/**
 * Cosine → evidence score, measured per embedding model and mode on the eval sets
 * (ADR 0010 Decision 4, ADR 0017): with these, the supporting document of ~91% of
 * answerable questions scores at least 0.6. Other models: set SEMANTIC_SCORE_FLOOR/CEIL
 * after running the calibration (docs/SEARCH-SETUP.md).
 */
export const SCORE_CALIBRATION: Record<string, Partial<Record<"semantic" | "hybrid", { floor: number; ceil: number }>>> = {
  "nomic-embed-text": { semantic: { floor: 0.15, ceil: 0.9 }, hybrid: { floor: 0.35, ceil: 0.7 } },
  "gemini-embedding-001": { hybrid: { floor: 0.5, ceil: 0.85 } },
};

export function scoreCalibration(model: string, mode: string, floor?: number, ceil?: number): { floor: number; ceil: number } {
  const known = SCORE_CALIBRATION[model.replace(/:latest$/, "")]?.[mode as "semantic" | "hybrid"] ?? SCORE_CALIBRATION["nomic-embed-text"]!.semantic!;
  return { floor: floor ?? known.floor, ceil: ceil ?? known.ceil };
}

const splitList = (v: string) => v.split(",").map((x) => x.trim()).filter(Boolean);

/** Providers whose accounts belong to the public, not to one organisation. */
export const isPublicIdentityProvider = (issuer: string) => ["accounts.google.com", "login.microsoftonline.com/common", "login.microsoftonline.com/consumers"].some((h) => issuer.replace(/^https?:\/\//, "").startsWith(h));

const DEV_PASSWORD_MARKERS = ["platform_dev", "changeme", "password"];

/**
 * Validates environment configuration. Production startup rejects missing
 * secrets, development authentication, synthetic fixtures and the fake model.
 */
export function loadPlatformConfig(
  env: Record<string, string | undefined>,
  opts: { requireDatabase?: boolean; requireRedis?: boolean } = {},
): PlatformConfig {
  // Compose passes unset optional variables as empty strings; treat them as unset.
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v.trim() !== ""));
  const parsed = EnvSchema.safeParse(cleaned);
  if (!parsed.success) {
    throw new ConfigurationError(
      parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
    );
  }
  const e = parsed.data;
  const problems: string[] = [];
  const prod = e.APP_ENV === "production";

  if (prod && !e.LICENCE_FILE) problems.push("production requires LICENCE_FILE (a signed licence)");
  if (opts.requireDatabase && !e.DATABASE_URL) problems.push("DATABASE_URL is required");
  if (opts.requireRedis && !e.REDIS_URL) problems.push("REDIS_URL is required");

  // --- Authentication -------------------------------------------------------
  if (prod && e.AUTH_MODE !== "oidc") problems.push("production requires AUTH_MODE=oidc");
  if (prod && e.DEV_AUTH_ENABLED) problems.push("production must not set DEV_AUTH_ENABLED");
  if (e.AUTH_MODE === "oidc") {
    if (e.DEV_AUTH_ENABLED) problems.push("DEV_AUTH_ENABLED cannot be combined with AUTH_MODE=oidc");
    if (!e.OIDC_ISSUER) problems.push("OIDC_ISSUER is required when AUTH_MODE=oidc");
    if (!e.OIDC_CLIENT_ID) problems.push("OIDC_CLIENT_ID is required when AUTH_MODE=oidc");
    if (!e.OIDC_CLIENT_SECRET) problems.push("OIDC_CLIENT_SECRET is required when AUTH_MODE=oidc");
    if (e.OIDC_ISSUER && prod && new URL(e.OIDC_ISSUER).protocol !== "https:") problems.push("production requires an https OIDC_ISSUER");
    // A public provider signs in everyone who has an account there: say who may use this deployment.
    if (e.OIDC_ISSUER && isPublicIdentityProvider(e.OIDC_ISSUER) && !splitList(e.OIDC_ALLOWED_EMAILS).length && !splitList(e.OIDC_ALLOWED_DOMAINS).length) {
      problems.push("OIDC_ISSUER is a public provider (anyone with an account can sign in): set OIDC_ALLOWED_DOMAINS or OIDC_ALLOWED_EMAILS");
    }
    for (const g of splitList(e.OIDC_DEFAULT_GROUPS)) if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(g)) problems.push(`OIDC_DEFAULT_GROUPS: "${g}" is not a platform group name`);
  }

  // --- Transport / secrets ----------------------------------------------------
  if (prod && !e.COOKIE_SECURE) problems.push("production requires COOKIE_SECURE=true");
  if (prod && !e.PUBLIC_ORIGIN.startsWith("https://")) problems.push("production requires an https PUBLIC_ORIGIN");
  if (prod && e.DATABASE_URL) {
    const pw = safePassword(e.DATABASE_URL);
    if (!pw || DEV_PASSWORD_MARKERS.some((m) => pw.includes(m))) {
      problems.push("production DATABASE_URL must contain a non-development password");
    }
  }

  // --- Knowledge -------------------------------------------------------------
  if (prod && e.KNOWLEDGE_INCLUDE_EVAL_CORPUS) problems.push("production must not include the synthetic evaluation corpus");
  if (prod && e.KNOWLEDGE_PROVIDER === "fixture") problems.push("production must not use the synthetic fixture knowledge provider");
  if (e.KNOWLEDGE_PROVIDER === "ragflow") {
    if (!e.RAGFLOW_BASE_URL) problems.push("RAGFLOW_BASE_URL is required when KNOWLEDGE_PROVIDER=ragflow");
    if (!e.RAGFLOW_API_KEY) problems.push("RAGFLOW_API_KEY is required when KNOWLEDGE_PROVIDER=ragflow");
    if (!e.RAGFLOW_DATASET_ID) problems.push("RAGFLOW_DATASET_ID is required when KNOWLEDGE_PROVIDER=ragflow");
    if (e.RAGFLOW_BASE_URL && !isLocalHostname(new URL(e.RAGFLOW_BASE_URL).hostname)) {
      problems.push("RAGFLOW_BASE_URL must point at the self-hosted RAG service on the private network");
    }
  }

  let lightragPartitions: { id: string; url: string; sourceIds: string[]; aclGroups: string[] }[] = [];
  if (e.KNOWLEDGE_PROVIDER === "lightrag") {
    if (!e.LIGHTRAG_API_KEY) problems.push("LIGHTRAG_API_KEY is required when KNOWLEDGE_PROVIDER=lightrag");
    if (prod && e.LIGHTRAG_API_KEY && e.LIGHTRAG_API_KEY.length < 24) problems.push("production LIGHTRAG_API_KEY must be at least 24 characters");
    if (!e.LIGHTRAG_PARTITIONS) problems.push("LIGHTRAG_PARTITIONS is required when KNOWLEDGE_PROVIDER=lightrag");
    else {
      const parsedParts = PartitionsSchema.safeParse(safeJson(e.LIGHTRAG_PARTITIONS));
      if (!parsedParts.success) {
        problems.push(`LIGHTRAG_PARTITIONS: ${parsedParts.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);
      } else {
        lightragPartitions = parsedParts.data;
        for (const p of lightragPartitions) {
          if (!isLocalHostname(new URL(p.url).hostname)) problems.push(`LIGHTRAG partition ${p.id} must point at the private network`);
        }
      }
    }
  }

  if (e.EVIDENCE_SCORING !== "lexical") {
    if (!e.EMBEDDING_BASE_URL) problems.push(`EMBEDDING_BASE_URL is required when EVIDENCE_SCORING=${e.EVIDENCE_SCORING}`);
    else if (!isLocalHostname(new URL(e.EMBEDDING_BASE_URL).hostname)) {
      // Embedding sends document text. Outside the private network only under the same explicit
      // approval as the answer model: hybrid model mode and an approved endpoint.
      try {
        if (e.MODEL_MODE !== "hybrid") throw new Error("EMBEDDING_BASE_URL must point at the private network unless MODEL_MODE=hybrid");
        assertApprovedEndpoint(e.EMBEDDING_BASE_URL, e.MODEL_APPROVED_ENDPOINTS, e.MODEL_MODE, "EMBEDDING_BASE_URL");
        if (new URL(e.EMBEDDING_BASE_URL).protocol !== "https:") throw new Error("EMBEDDING_BASE_URL outside the private network must use https");
      } catch (err) {
        problems.push((err as Error).message);
      }
    }
    const cal = scoreCalibration(e.EMBEDDING_MODEL, e.EVIDENCE_SCORING, e.SEMANTIC_SCORE_FLOOR, e.SEMANTIC_SCORE_CEIL);
    if (!(cal.ceil > cal.floor)) problems.push("SEMANTIC_SCORE_CEIL must be above SEMANTIC_SCORE_FLOOR");
  }

  // --- Model -------------------------------------------------------------------
  if (prod && e.MODEL_PROVIDER === "fake") problems.push("production must not use the fake model provider");
  if (e.MODEL_PROVIDER === "openai-compatible") {
    if (!e.MODEL_BASE_URL) problems.push("MODEL_BASE_URL is required when MODEL_PROVIDER=openai-compatible");
    if (!e.MODEL_NAME) problems.push("MODEL_NAME is required when MODEL_PROVIDER=openai-compatible");
    if (e.MODEL_BASE_URL) {
      try {
        assertApprovedEndpoint(e.MODEL_BASE_URL, e.MODEL_APPROVED_ENDPOINTS, e.MODEL_MODE, "MODEL_BASE_URL");
      } catch (err) {
        problems.push((err as Error).message);
      }
    }
    if (e.MODEL_MODE === "hybrid" && e.MODEL_BASE_URL && new URL(e.MODEL_BASE_URL).protocol !== "https:" &&
        !isLocalHostname(new URL(e.MODEL_BASE_URL).hostname)) {
      problems.push("hybrid mode requires https for non-local model endpoints");
    }
  }

  if (!!e.GOOGLE_OAUTH_CLIENT_ID !== !!e.GOOGLE_OAUTH_CLIENT_SECRET) problems.push("set both GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET, or neither");
  try {
    new Intl.DateTimeFormat("en", { timeZone: e.PLATFORM_TIME_ZONE });
  } catch {
    problems.push(`PLATFORM_TIME_ZONE: "${e.PLATFORM_TIME_ZONE}" is not an IANA time zone (e.g. Europe/Sofia)`);
  }
  if (e.GOOGLE_OAUTH_CLIENT_ID && !e.CONNECTION_ENCRYPTION_KEY) problems.push("CONNECTION_ENCRYPTION_KEY is required for personal Google connections");
  if (!!e.NOTION_OAUTH_CLIENT_ID !== !!e.NOTION_OAUTH_CLIENT_SECRET) problems.push("set both NOTION_OAUTH_CLIENT_ID and NOTION_OAUTH_CLIENT_SECRET, or neither");
  if (e.NOTION_OAUTH_CLIENT_ID && !e.CONNECTION_ENCRYPTION_KEY) problems.push("CONNECTION_ENCRYPTION_KEY is required for the Notion connection");
  if (e.CONNECTION_ENCRYPTION_KEY && Buffer.from(e.CONNECTION_ENCRYPTION_KEY, "base64").length !== 32) {
    problems.push("CONNECTION_ENCRYPTION_KEY must be 32 random bytes, base64-encoded (openssl rand -base64 32)");
  }
  const notionGroups = e.NOTION_ACL_GROUPS.split(",").map((g) => g.trim()).filter(Boolean);
  if ((e.NOTION_TOKEN || e.NOTION_OAUTH_CLIENT_ID) && notionGroups.length === 0) problems.push("NOTION_ACL_GROUPS must list at least one platform group");
  if (!!e.VEXA_API_URL !== !!e.VEXA_API_KEY) problems.push("set both VEXA_API_URL and VEXA_API_KEY, or neither");
  if (prod && e.VEXA_API_URL && new URL(e.VEXA_API_URL).protocol !== "https:" && !isLocalHostname(new URL(e.VEXA_API_URL).hostname)) {
    problems.push("VEXA_API_URL must use https unless it is on the private network");
  }
  if (!!e.TRANSCRIBER_API_URL !== !!e.TRANSCRIBER_API_KEY) problems.push("set both TRANSCRIBER_API_URL and TRANSCRIBER_API_KEY, or neither");
  for (const [name, v] of [["MEETING_RECORDINGS_DIR", e.MEETING_RECORDINGS_DIR], ["MEETING_PROTOCOL_LOGO", e.MEETING_PROTOCOL_LOGO], ["MEETING_PROTOCOL_LETTERHEAD", e.MEETING_PROTOCOL_LETTERHEAD]] as const) {
    if (v && !/^([A-Za-z]:)?[\\/]/.test(v)) problems.push(`${name} must be an absolute path`);
  }
  if (prod && e.TRANSCRIBER_API_URL && new URL(e.TRANSCRIBER_API_URL).protocol !== "https:" && !isLocalHostname(new URL(e.TRANSCRIBER_API_URL).hostname)) {
    problems.push("TRANSCRIBER_API_URL must use https unless it is on the private network");
  }
  if (!!e.VEXA_MEET_API_URL !== !!e.VEXA_MEET_API_KEY) problems.push("set both VEXA_MEET_API_URL and VEXA_MEET_API_KEY, or neither");
  if (e.VEXA_MEET_API_URL && !e.VEXA_API_URL) problems.push("VEXA_MEET_API_URL needs VEXA_API_URL as well");
  if (prod && e.VEXA_MEET_API_URL && new URL(e.VEXA_MEET_API_URL).protocol !== "https:" && !isLocalHostname(new URL(e.VEXA_MEET_API_URL).hostname)) {
    problems.push("VEXA_MEET_API_URL must use https unless it is on the private network");
  }
  if (!!e.AIRTABLE_CLIENT_ID !== !!e.AIRTABLE_CLIENT_SECRET) problems.push("set both AIRTABLE_CLIENT_ID and AIRTABLE_CLIENT_SECRET, or neither");
  if (e.AIRTABLE_CLIENT_ID && !e.CONNECTION_ENCRYPTION_KEY) problems.push("CONNECTION_ENCRYPTION_KEY is required for the Airtable connection");
  const airtableGroups = e.AIRTABLE_ACL_GROUPS.split(",").map((g) => g.trim()).filter(Boolean);
  if (e.AIRTABLE_CLIENT_ID && airtableGroups.length === 0) problems.push("AIRTABLE_ACL_GROUPS must list at least one platform group");
  const airtableBaseGroups: Record<string, string[]> = {};
  if (e.AIRTABLE_BASE_ACL_GROUPS) {
    const parsed = safeJson(e.AIRTABLE_BASE_ACL_GROUPS);
    const ok =
      parsed && typeof parsed === "object" && !Array.isArray(parsed) &&
      Object.entries(parsed as Record<string, unknown>).every(
        ([k, v]) => /^app[A-Za-z0-9]{14}$/.test(k) && Array.isArray(v) && v.length > 0 && v.every((g) => typeof g === "string" && g.trim()),
      );
    if (!ok) problems.push('AIRTABLE_BASE_ACL_GROUPS must be JSON like {"appXXXXXXXXXXXXXX": ["finance-legal"]}');
    else for (const [k, v] of Object.entries(parsed as Record<string, string[]>)) airtableBaseGroups[k] = v.map((g) => g.trim());
  }

  if (e.MCP_SERVERS) {
    const parsed = safeJson(e.MCP_SERVERS);
    if (!Array.isArray(parsed)) problems.push("MCP_SERVERS must be a JSON array");
    else {
      for (const srv of parsed as { id?: string; url?: string }[]) {
        const tokenVar = mcpTokenVar(String(srv?.id ?? ""));
        const token = env[tokenVar];
        if (!token) problems.push(`${tokenVar} is required for MCP server ${srv?.id}`);
        else if (prod && token.length < 24) problems.push(`production ${tokenVar} must be at least 24 characters`);
        try {
          if (!isLocalHostname(new URL(String(srv?.url)).hostname)) problems.push(`MCP server ${srv?.id} must be on the private network`);
        } catch {
          problems.push(`MCP server ${srv?.id} has an invalid url`);
        }
      }
    }
  }

  let oidcGroupMap: Record<string, string> = {};
  if (e.OIDC_GROUP_MAP) {
    const m = z.record(z.string().min(1), z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/)).safeParse(safeJson(e.OIDC_GROUP_MAP));
    if (!m.success) problems.push("OIDC_GROUP_MAP must be a JSON object of directory group -> platform group");
    else oidcGroupMap = m.data;
  }

  if (problems.length) throw new ConfigurationError(problems);

  return {
    env: e.APP_ENV,
    customerId: e.CUSTOMER_ID,
    brandName: e.BRAND_NAME,
    policyVersion: e.POLICY_VERSION,
    logLevel: e.LOG_LEVEL,
    licenceFile: e.LICENCE_FILE,
    databaseUrl: e.DATABASE_URL,
    redisUrl: e.REDIS_URL,
    api: {
      port: e.API_PORT,
      publicOrigin: new URL(e.PUBLIC_ORIGIN).origin,
      cookieSecure: e.COOKIE_SECURE,
      sessionTtlMinutes: e.SESSION_TTL_MINUTES,
    },
    auth:
      e.AUTH_MODE === "oidc"
        ? {
            mode: "oidc",
            devAuthEnabled: false,
            issuer: e.OIDC_ISSUER!,
            clientId: e.OIDC_CLIENT_ID!,
            clientSecret: e.OIDC_CLIENT_SECRET!,
            redirectUri: `${new URL(e.PUBLIC_ORIGIN).origin}/api/auth/oidc/callback`,
            scopes: e.OIDC_SCOPES,
            groupsClaim: e.OIDC_GROUPS_CLAIM,
            groupMap: oidcGroupMap,
            adminGroups: e.OIDC_ADMIN_GROUPS.split(",").map((g) => g.trim()).filter(Boolean),
            allowedEmails: splitList(e.OIDC_ALLOWED_EMAILS).map((x) => x.toLowerCase()),
            allowedDomains: splitList(e.OIDC_ALLOWED_DOMAINS).map((x) => x.toLowerCase().replace(/^@/, "")),
            defaultGroups: splitList(e.OIDC_DEFAULT_GROUPS),
          }
        : { mode: "dev", devAuthEnabled: e.DEV_AUTH_ENABLED },
    knowledge:
      e.KNOWLEDGE_PROVIDER === "ragflow"
        ? { provider: "ragflow", baseUrl: e.RAGFLOW_BASE_URL!, apiKey: e.RAGFLOW_API_KEY!, datasetId: e.RAGFLOW_DATASET_ID!, timeoutMs: e.RAGFLOW_TIMEOUT_MS }
        : e.KNOWLEDGE_PROVIDER === "lightrag"
          ? {
              provider: "lightrag",
              partitions: lightragPartitions,
              apiKey: e.LIGHTRAG_API_KEY!,
              queryMode: e.LIGHTRAG_QUERY_MODE,
              ranking: e.LIGHTRAG_RANKING,
              timeoutMs: e.LIGHTRAG_TIMEOUT_MS,
              fixturesDir: e.FIXTURES_DIR,
            }
          : { provider: "fixture", fixturesDir: e.FIXTURES_DIR },
    evidenceScoring:
      e.EVIDENCE_SCORING !== "lexical"
        ? {
            mode: e.EVIDENCE_SCORING,
            provider: e.EMBEDDING_PROVIDER,
            baseUrl: e.EMBEDDING_BASE_URL!,
            apiKey:
              e.EMBEDDING_API_KEY ||
              (e.MODEL_API_KEY && e.MODEL_BASE_URL && new URL(e.MODEL_BASE_URL).origin === new URL(e.EMBEDDING_BASE_URL!).origin ? e.MODEL_API_KEY : undefined),
            model: e.EMBEDDING_MODEL,
            timeoutMs: e.EMBEDDING_TIMEOUT_MS,
            ...scoreCalibration(e.EMBEDDING_MODEL, e.EVIDENCE_SCORING, e.SEMANTIC_SCORE_FLOOR, e.SEMANTIC_SCORE_CEIL),
            lexicalWeight: e.HYBRID_LEXICAL_WEIGHT,
          }
        : { mode: "lexical" },
    integrations: {
      mcpServersJson: e.MCP_SERVERS,
      proposalTtlMinutes: e.ACTION_PROPOSAL_TTL_MINUTES,
      google: e.GOOGLE_OAUTH_CLIENT_ID
        ? { clientId: e.GOOGLE_OAUTH_CLIENT_ID, clientSecret: e.GOOGLE_OAUTH_CLIENT_SECRET!, redirectUri: `${new URL(e.PUBLIC_ORIGIN).origin}/api/connections/google/callback`, timeZone: e.PLATFORM_TIME_ZONE }
        : undefined,
      notion: e.NOTION_OAUTH_CLIENT_ID
        ? { clientId: e.NOTION_OAUTH_CLIENT_ID, clientSecret: e.NOTION_OAUTH_CLIENT_SECRET!, redirectUri: `${new URL(e.PUBLIC_ORIGIN).origin}/api/connections/notion/callback` }
        : undefined,
      airtable: e.AIRTABLE_CLIENT_ID
        ? { clientId: e.AIRTABLE_CLIENT_ID, clientSecret: e.AIRTABLE_CLIENT_SECRET!, redirectUri: `${new URL(e.PUBLIC_ORIGIN).origin}/api/connections/airtable/callback` }
        : undefined,
      connectionEncryptionKey: e.CONNECTION_ENCRYPTION_KEY,
    },
    bootcampEnabled: e.BOOTCAMP_ENABLED,
    meetings:
      e.MEETINGS_ENABLED || (e.VEXA_API_URL && e.VEXA_API_KEY) || (e.TRANSCRIBER_API_URL && e.TRANSCRIBER_API_KEY)
        ? {
            botName: e.MEETING_BOT_NAME,
            recordingsDir: e.MEETING_RECORDINGS_DIR,
            protocolLogo: e.MEETING_PROTOCOL_LOGO,
            protocolLetterhead: e.MEETING_PROTOCOL_LETTERHEAD,
            defaults: { meetingType: e.MEETING_DEFAULT_TYPE.trim(), approver: e.MEETING_DEFAULT_APPROVER.trim() },
            vexa: e.VEXA_API_URL && e.VEXA_API_KEY
              ? {
                  vexaUrl: e.VEXA_API_URL,
                  apiKey: e.VEXA_API_KEY,
                  meet: e.VEXA_MEET_API_URL && e.VEXA_MEET_API_KEY ? { vexaUrl: e.VEXA_MEET_API_URL, apiKey: e.VEXA_MEET_API_KEY } : undefined,
                }
              : undefined,
            transcriber: e.TRANSCRIBER_API_URL && e.TRANSCRIBER_API_KEY
              ? { url: e.TRANSCRIBER_API_URL, apiKey: e.TRANSCRIBER_API_KEY, maxUploadBytes: e.TRANSCRIBER_MAX_UPLOAD_MB * 1024 * 1024 }
              : undefined,
          }
        : undefined,
    ingestion: {
      sourcesJson: e.KNOWLEDGE_SOURCES,
      intervalMinutes: e.INGEST_INTERVAL_MINUTES,
      includeEvalCorpus: e.KNOWLEDGE_INCLUDE_EVAL_CORPUS,
      notion: e.NOTION_TOKEN || e.NOTION_OAUTH_CLIENT_ID ? { aclGroups: notionGroups, viaConnection: !e.NOTION_TOKEN } : undefined,
      airtable: e.AIRTABLE_CLIENT_ID ? { aclGroups: airtableGroups, baseAclGroups: airtableBaseGroups } : undefined,
    },
    model:
      e.MODEL_PROVIDER === "openai-compatible"
        ? {
            mode: e.MODEL_MODE,
            provider: "openai-compatible",
            baseUrl: e.MODEL_BASE_URL!,
            name: e.MODEL_NAME!,
            apiKey: e.MODEL_API_KEY,
            approvedEndpoints: e.MODEL_APPROVED_ENDPOINTS,
            timeoutMs: e.MODEL_TIMEOUT_MS,
          }
        : { mode: e.MODEL_MODE, provider: "fake" },
  };
}

const PartitionsSchema = z
  .array(
    z
      .strictObject({
        id: z.string().regex(/^[A-Za-z0-9_]{1,64}$/),
        url: z.string().url(),
        sourceId: z.string().min(1).optional(),
        sourceIds: z.array(z.string().min(1)).min(1).optional(),
        aclGroups: z.array(z.string().min(1)).min(1),
      })
      .refine((p) => !!p.sourceId !== !!p.sourceIds, "set exactly one of sourceId or sourceIds")
      .transform(({ sourceId, sourceIds, ...rest }) => ({ ...rest, sourceIds: sourceIds ?? [sourceId!] })),
  )
  .min(1)
  .refine((ps) => new Set(ps.map((p) => p.id)).size === ps.length, "partition ids must be unique")
  .refine((ps) => {
    const keys = ps.flatMap((p) => p.sourceIds.map((s) => `${s}|${[...new Set(p.aclGroups)].sort().join(",")}`));
    return new Set(keys).size === keys.length;
  }, "two partitions must not accept the same source and ACL set");

/** Secret reference for an MCP server's audience-bound token, e.g. MCP_TOKEN_ATLAS_TRACKER. */
export const mcpTokenVar = (serverId: string) => `MCP_TOKEN_${serverId.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;

function safeJson(v: string): unknown {
  try {
    return JSON.parse(v);
  } catch {
    return undefined;
  }
}

function safePassword(url: string): string | undefined {
  try {
    return decodeURIComponent(new URL(url).password);
  } catch {
    return undefined;
  }
}
