import { sql } from "drizzle-orm";
import type { MeetingDetails, MeetingProtocol, TranscriptSegment } from "@platform/contracts";
import {
  bigserial,
  boolean,
  customType,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  doublePrecision,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const customers = pgTable("customers", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const principals = pgTable(
  "principals",
  {
    id: text("id").notNull(),
    customerId: text("customer_id").notNull().references(() => customers.id),
    displayName: text("display_name").notNull(),
    description: text("description").notNull().default(""),
    groups: jsonb("groups").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    roles: jsonb("roles").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    /** "fixture" principals may only authenticate through development auth. */
    origin: text("origin").$type<"fixture" | "oidc">().notNull(),
    /** From the identity provider (OIDC); used to match accounts such as a Workspace calendar. */
    email: text("email"),
    /** Last successful sign-in (OIDC). */
    lastLoginAt: ts("last_login_at"),
    disabled: boolean("disabled").notNull().default(false),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.customerId, t.id] })],
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tokenHash: text("token_hash").notNull(),
    customerId: text("customer_id").notNull(),
    principalId: text("principal_id").notNull(),
    authMode: text("auth_mode").$type<"dev" | "oidc">().notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    expiresAt: ts("expires_at").notNull(),
    revokedAt: ts("revoked_at"),
  },
  (t) => [uniqueIndex("sessions_token_hash_uq").on(t.tokenHash), index("sessions_principal_idx").on(t.customerId, t.principalId)],
);

/** Platform-owned catalog: identity, version and ACL of every indexed source document. */
export const sourceDocuments = pgTable(
  "source_documents",
  {
    customerId: text("customer_id").notNull().references(() => customers.id),
    documentId: text("document_id").notNull(),
    sourceId: text("source_id").notNull(),
    version: text("version").notNull(),
    title: text("title").notNull(),
    sourceUrl: text("source_url"),
    aclGroups: jsonb("acl_groups").$type<string[]>().notNull(),
    aclRevision: integer("acl_revision").notNull().default(1),
    contentHash: text("content_hash").notNull(),
    /** Adapter-specific reference, e.g. { ragflowDatasetId, ragflowDocumentId }. */
    externalRef: jsonb("external_ref").$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
    indexedAt: ts("indexed_at").notNull(),
    tombstonedAt: ts("tombstoned_at"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.customerId, t.documentId] }), index("source_documents_source_idx").on(t.customerId, t.sourceId)],
);

export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: text("customer_id").notNull(),
    ownerPrincipalId: text("owner_principal_id").notNull(),
    agentId: text("agent_id").notNull(),
    title: text("title").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("conversations_owner_idx").on(t.customerId, t.ownerPrincipalId, t.updatedAt)],
);

export type StoredCitation =
  | {
      kind?: "document";
      evidenceId: string;
      documentId: string;
      chunkId: string;
      title: string;
      version: string;
      indexedAt: string;
      location?: string;
      excerpt: string;
    }
  | {
      kind: "live";
      evidenceId: string;
      connectorId: string;
      capabilityId: string;
      resourceId: string;
      title: string;
      readAt: string;
      excerpt: string;
    };

export interface StoredToolCall {
  capabilityId: string;
  kind: "read" | "write";
  status: "ok" | "denied" | "invalid" | "error" | "budget_exhausted";
  durationMs: number;
  resultCount?: number;
}

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
    customerId: text("customer_id").notNull(),
    role: text("role").$type<"user" | "assistant">().notNull(),
    content: text("content").notNull(),
    status: text("status"),
    citations: jsonb("citations").$type<StoredCitation[]>().notNull().default(sql`'[]'::jsonb`),
    model: jsonb("model").$type<{ provider: string; name: string }>(),
    toolCalls: jsonb("tool_calls").$type<StoredToolCall[]>().notNull().default(sql`'[]'::jsonb`),
    proposalIds: jsonb("proposal_ids").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    runId: uuid("run_id"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("messages_conversation_idx").on(t.conversationId, t.createdAt)],
);

export const agentRuns = pgTable(
  "agent_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: text("customer_id").notNull(),
    principalId: text("principal_id").notNull(),
    conversationId: uuid("conversation_id"),
    requestId: text("request_id").notNull(),
    agentId: text("agent_id").notNull(),
    agentVersion: text("agent_version").notNull(),
    policyVersion: text("policy_version").notNull(),
    status: text("status").notNull(),
    toolCalls: integer("tool_calls").notNull().default(0),
    model: jsonb("model").$type<{ provider: string; name: string }>(),
    usage: jsonb("usage").$type<{ inputTokens?: number; outputTokens?: number }>(),
    error: text("error"),
    startedAt: ts("started_at").notNull().defaultNow(),
    finishedAt: ts("finished_at"),
  },
  (t) => [index("agent_runs_principal_idx").on(t.customerId, t.principalId, t.startedAt)],
);

/** Every evidence ID issued to a principal; citations resolve only through this ledger. */
export const issuedEvidence = pgTable(
  "issued_evidence",
  {
    evidenceId: text("evidence_id").primaryKey(),
    customerId: text("customer_id").notNull(),
    principalId: text("principal_id").notNull(),
    runId: uuid("run_id"),
    requestId: text("request_id").notNull(),
    sourceId: text("source_id").notNull(),
    documentId: text("document_id").notNull(),
    version: text("version").notNull(),
    chunkId: text("chunk_id").notNull(),
    title: text("title").notNull(),
    location: text("location"),
    sourceUrl: text("source_url"),
    indexedAt: ts("indexed_at").notNull(),
    excerpt: text("excerpt").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("issued_evidence_principal_idx").on(t.customerId, t.principalId)],
);

export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: text("customer_id").notNull(),
    principalId: text("principal_id"),
    requestId: text("request_id"),
    action: text("action").notNull(),
    resourceType: text("resource_type"),
    resourceId: text("resource_id"),
    outcome: text("outcome").$type<"allowed" | "denied" | "error" | "ok">().notNull(),
    /** Metadata only: never credentials, prompts, message bodies or excerpts. */
    detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("audit_events_customer_idx").on(t.customerId, t.createdAt)],
);

/** One row per tool call attempted in a run. Arguments are stored only as a hash. */
export const toolCalls = pgTable(
  "tool_calls",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id").notNull(),
    customerId: text("customer_id").notNull(),
    principalId: text("principal_id").notNull(),
    capabilityId: text("capability_id").notNull(),
    capabilityVersion: text("capability_version").notNull(),
    kind: text("kind").$type<"read" | "write">().notNull(),
    status: text("status").notNull(),
    argsHash: text("args_hash"),
    errorKind: text("error_kind"),
    durationMs: integer("duration_ms").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("tool_calls_run_idx").on(t.runId)],
);

/** Live reads issued as citable evidence (lv_ ids), bound to the principal. */
export const liveEvidence = pgTable(
  "live_evidence",
  {
    evidenceId: text("evidence_id").primaryKey(),
    customerId: text("customer_id").notNull(),
    principalId: text("principal_id").notNull(),
    runId: uuid("run_id").notNull(),
    connectorId: text("connector_id").notNull(),
    capabilityId: text("capability_id").notNull(),
    resourceId: text("resource_id").notNull(),
    title: text("title").notNull(),
    excerpt: text("excerpt").notNull(),
    readAt: ts("read_at").notNull(),
  },
  (t) => [index("live_evidence_principal_idx").on(t.customerId, t.principalId)],
);

export type ActionStateValue =
  | "pending_approval"
  | "approved"
  | "executing"
  | "succeeded"
  | "failed"
  | "unknown"
  | "rejected"
  | "expired"
  | "cancelled";

/** Proposed external writes. Only the ActionService changes `state`, transactionally. */
export const actionProposals = pgTable(
  "action_proposals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: text("customer_id").notNull(),
    principalId: text("principal_id").notNull(),
    conversationId: uuid("conversation_id"),
    runId: uuid("run_id"),
    capabilityId: text("capability_id").notNull(),
    capabilityVersion: text("capability_version").notNull(),
    connectorId: text("connector_id").notNull(),
    tool: text("tool").notNull(),
    operation: text("operation").notNull(),
    destination: text("destination").notNull(),
    risk: text("risk").notNull(),
    /** Complete connector arguments, including the idempotency key. */
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    payloadHash: text("payload_hash").notNull(),
    idempotencyKey: uuid("idempotency_key").notNull(),
    /** Set by automated proposers (workflows): one proposal per logical write, however often it is retried. */
    dedupeKey: text("dedupe_key"),
    policyVersion: text("policy_version").notNull(),
    state: text("state").$type<ActionStateValue>().notNull(),
    attempts: integer("attempts").notNull().default(0),
    approvedBy: text("approved_by"),
    decidedAt: ts("decided_at"),
    receipt: jsonb("receipt").$type<Record<string, unknown>>(),
    lastError: text("last_error"),
    expiresAt: ts("expires_at").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("action_proposals_idem_uq").on(t.idempotencyKey),
    uniqueIndex("action_proposals_dedupe_uq").on(t.customerId, t.dedupeKey),
    index("action_proposals_owner_idx").on(t.customerId, t.principalId, t.createdAt),
  ],
);

export const approvals = pgTable("approvals", {
  id: uuid("id").primaryKey().defaultRandom(),
  proposalId: uuid("proposal_id").notNull().references(() => actionProposals.id),
  customerId: text("customer_id").notNull(),
  approverPrincipalId: text("approver_principal_id").notNull(),
  decision: text("decision").$type<"approved" | "rejected">().notNull(),
  payloadHash: text("payload_hash").notNull(),
  policyVersion: text("policy_version").notNull(),
  requestId: text("request_id").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const executionAttempts = pgTable(
  "execution_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    proposalId: uuid("proposal_id").notNull().references(() => actionProposals.id),
    attempt: integer("attempt").notNull(),
    outcome: text("outcome").$type<"succeeded" | "failed" | "unknown" | "reconciled" | "skipped">(),
    errorKind: text("error_kind"),
    receipt: jsonb("receipt").$type<Record<string, unknown>>(),
    startedAt: ts("started_at").notNull().defaultNow(),
    finishedAt: ts("finished_at"),
  },
  (t) => [uniqueIndex("execution_attempts_uq").on(t.proposalId, t.attempt)],
);

/** Transactional outbox: written in the same transaction as the state change it announces. */
export const outboxEvents = pgTable(
  "outbox_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    type: text("type").notNull(),
    aggregateId: text("aggregate_id").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    availableAt: ts("available_at").notNull().defaultNow(),
    processedAt: ts("processed_at"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("outbox_events_dedupe_uq").on(t.type, t.aggregateId), index("outbox_events_pending_idx").on(t.processedAt, t.availableAt)],
);

/** The platform's own parsed copy of each document version (feeds RAG sync and document views). */
export const documentContent = pgTable(
  "document_content",
  {
    customerId: text("customer_id").notNull(),
    documentId: text("document_id").notNull(),
    version: text("version").notNull(),
    mimeType: text("mime_type").notNull(),
    text: text("text").notNull(),
    contentHash: text("content_hash").notNull(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.customerId, t.documentId] })],
);

/** pgvector column without a fixed size: each embedding model has its own (nomic 768, Gemini 3072). */
const vector = customType<{ data: number[]; driverData: string }>({
  dataType: () => "vector",
  toDriver: (v) => `[${v.join(",")}]`,
  fromDriver: (v) => JSON.parse(String(v)) as number[],
});

/**
 * Passage embeddings for hybrid retrieval (ADR 0017). One row per passage of a
 * document version, per embedding model and embedding format. Rows go with the
 * document's content (cascade), and rows of another version are never used.
 */
export const passageEmbeddings = pgTable(
  "passage_embeddings",
  {
    customerId: text("customer_id").notNull(),
    documentId: text("document_id").notNull(),
    chunkId: text("chunk_id").notNull(),
    model: text("model").notNull(),
    version: text("version").notNull(),
    /** What was embedded (title, section and text; chunker version). A new format re-embeds. */
    format: text("format").notNull(),
    dims: integer("dims").notNull(),
    embedding: vector("embedding").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.customerId, t.documentId, t.chunkId, t.model] }),
    index("passage_embeddings_doc_idx").on(t.customerId, t.model, t.documentId, t.version),
    foreignKey({ columns: [t.customerId, t.documentId], foreignColumns: [documentContent.customerId, documentContent.documentId] }).onDelete("cascade"),
  ],
);

export interface SourceRunReport {
  startedAt: string;
  finishedAt: string;
  full: boolean;
  upserted: number;
  unchanged: number;
  tombstoned: number;
  quarantined: number;
  stillQuarantined?: number;
  aclChanged?: number;
  unmappedAcl: number;
  error?: string;
}

/** Per-source change cursor and last run report. */
export const sourceSyncState = pgTable(
  "source_sync_state",
  {
    customerId: text("customer_id").notNull(),
    sourceId: text("source_id").notNull(),
    cursor: text("cursor"),
    lastRun: jsonb("last_run").$type<SourceRunReport>(),
    /** An operator asked for a sync ("Sync now"); the worker runs it when this is newer than the last run. */
    syncRequestedAt: ts("sync_requested_at"),
    syncRequestedBy: text("sync_requested_by"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.customerId, t.sourceId] })],
);

/** Items that failed ingestion. Never indexed, never searchable; retried when the item changes. */
export const sourceQuarantine = pgTable(
  "source_quarantine",
  {
    customerId: text("customer_id").notNull(),
    sourceId: text("source_id").notNull(),
    externalId: text("external_id").notNull(),
    version: text("version").notNull(),
    reason: text("reason").notNull(),
    detail: text("detail"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.customerId, t.sourceId, t.externalId] })],
);

export type WorkflowRunStatus = "pending" | "running" | "succeeded" | "failed";

/** A user's scheduled workflow (ADR 0011). State lives here; BullMQ only triggers dispatch. */
export const workflows = pgTable(
  "workflows",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: text("customer_id").notNull(),
    /** Owner: every run executes with this principal's current permissions. */
    principalId: text("principal_id").notNull(),
    kind: text("kind").notNull(),
    kindVersion: text("kind_version").notNull(),
    config: jsonb("config").$type<Record<string, unknown>>().notNull(),
    intervalMinutes: integer("interval_minutes").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    nextRunAt: ts("next_run_at").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("workflows_due_idx").on(t.enabled, t.nextRunAt), index("workflows_owner_idx").on(t.customerId, t.principalId)],
);

/** One row per scheduled slot: the unique key makes duplicate dispatch and redelivery harmless. */
export const workflowRuns = pgTable(
  "workflow_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workflowId: uuid("workflow_id").notNull().references(() => workflows.id, { onDelete: "cascade" }),
    customerId: text("customer_id").notNull(),
    scheduledFor: ts("scheduled_for").notNull(),
    status: text("status").$type<WorkflowRunStatus>().notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    /** Set when claimed; a run still "running" long after this is taken over. */
    heartbeatAt: ts("heartbeat_at"),
    startedAt: ts("started_at"),
    finishedAt: ts("finished_at"),
    result: jsonb("result").$type<Record<string, unknown>>(),
    error: text("error"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("workflow_runs_slot_uq").on(t.workflowId, t.scheduledFor), index("workflow_runs_status_idx").on(t.status, t.createdAt)],
);

/**
 * A user's own account at an external provider (ADR 0015), e.g. Google
 * Calendar; or the organization's (principal_id "@organization"), e.g. Notion,
 * connected by an admin. Tokens are sealed with AES-256-GCM (CONNECTION_ENCRYPTION_KEY);
 * the database never holds them in clear text. One per user and provider.
 */
export const personalConnections = pgTable(
  "personal_connections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: text("customer_id").notNull(),
    principalId: text("principal_id").notNull(),
    provider: text("provider").notNull(),
    /** Account label: the Google address, or the Notion workspace name. */
    accountEmail: text("account_email"),
    connectedBy: text("connected_by"),
    scopes: jsonb("scopes").$type<string[]>().notNull().default([]),
    accessTokenSealed: text("access_token_sealed").notNull(),
    refreshTokenSealed: text("refresh_token_sealed"),
    accessTokenExpiresAt: ts("access_token_expires_at").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("personal_connections_owner_uq").on(t.customerId, t.principalId, t.provider)],
);

/**
 * A pending OAuth authorization: single use, short-lived, bound to the user
 * who started it AND to their browser (hash of a nonce cookie), so a link
 * started by someone else can't attach the victim's account to the attacker.
 */
export const oauthStates = pgTable("oauth_states", {
  state: text("state").primaryKey(),
  customerId: text("customer_id").notNull(),
  principalId: text("principal_id").notNull(),
  provider: text("provider").notNull(),
  browserNonceHash: text("browser_nonce_hash").notNull(),
  codeVerifier: text("code_verifier").notNull(),
  expiresAt: ts("expires_at").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/**
 * A bootcamp: the interview about a client's business, its map and its plan. Only the person who
 * created it can see it, and deleting it deletes the row, so nothing of it is left. The JSON
 * columns are read through their schemas (packages/contracts), never trusted as they are.
 */
export const bootcamps = pgTable(
  "bootcamps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: text("customer_id").notNull(),
    principalId: text("principal_id").notNull(),
    name: text("name").notNull(),
    language: text("language").$type<"en" | "bg">().notNull(),
    /** Where the person is: "prep", "q1" to "q27", "end1" to "end6" or "done". */
    currentQuestion: text("current_question").notNull().default("prep"),
    status: text("status").$type<"interview" | "finished">().notNull().default("interview"),
    /** Counts what a person saves (never what a job writes); an older one is refused with 409. */
    revision: integer("revision").notNull().default(1),
    /** Pasted notes, the drafts made from them, and that job's state. */
    preparation: jsonb("preparation"),
    answers: jsonb("answers"),
    /** Per stage: the analysis job's state, its follow-up questions and its suggestions for the map. */
    followUps: jsonb("follow_ups"),
    /** Only the person's edits: the map itself is calculated from the answers. */
    map: jsonb("map"),
    /** The plan, its job's state and the person's adjustments. */
    plan: jsonb("plan"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("bootcamps_owner_idx").on(t.customerId, t.principalId, t.createdAt)],
);

/**
 * A meeting to transcribe: a notetaker bot sent into a Zoom, Teams or Google Meet meeting (Vexa),
 * or a recording a person uploaded afterwards (platform "upload", transcribed by the platform's
 * transcriber service). The person who invited the bot or uploaded the recording owns the record
 * and is the only one who sees its status and transcript. A link is stored without its query
 * string, so a passcode never lands in the database; the recording itself is never stored.
 */
export const meetingCaptures = pgTable(
  "meeting_captures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: text("customer_id").notNull(),
    principalId: text("principal_id").notNull(),
    platform: text("platform").$type<"zoom" | "teams" | "google_meet" | "upload" | "transcript">().notNull(),
    /**
     * Vexa's key for the meeting (the meeting number or Teams id), used for status, transcript and stop;
     * for an upload, the transcriber's job id.
     */
    nativeMeetingId: text("native_meeting_id").notNull(),
    vexaMeetingId: text("vexa_meeting_id"),
    /** The meeting link; for an upload, the recording's file name. */
    meetingLink: text("meeting_link").notNull(),
    language: text("language").$type<"bg" | "en" | "auto">().notNull(),
    botName: text("bot_name").notNull(),
    status: text("status").notNull(),
    error: text("error"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    endedAt: ts("ended_at"),
    /** The final transcript, copied from the notetaker once the meeting ended; the platform's own record from then on. */
    transcript: jsonb("transcript").$type<TranscriptSegment[]>(),
    /** The protocol: none | pending | ready | failed (the column kept its first name, "summary"). */
    protocolStatus: text("summary_status").$type<"none" | "pending" | "ready" | "failed">().notNull().default("none"),
    /** Unused: the short summary written before protocols replaced it. */
    legacySummary: jsonb("summary"),
    protocolError: text("summary_error"),
    /** What people said about the meeting before the model read it (type, date, agenda, …). */
    details: jsonb("details").$type<MeetingDetails>(),
    /** Names given to the numbered voices: {"Говорител 2": "Мария Петрова"}. */
    speakerNames: jsonb("speaker_names").$type<Record<string, string>>(),
    /** The protocol in the company's format, as written by the model and corrected by people. */
    protocol: jsonb("protocol").$type<MeetingProtocol>(),
    /** Approved (signed): the protocol is final; it is changed only through a new version. */
    approvedAt: ts("approved_at"),
    approvedBy: text("approved_by"),
    /** The kept recording's file name in the recordings folder; null when none is kept. */
    recordingFile: text("recording_file"),
    durationSeconds: doublePrecision("duration_seconds"),
    /** 1 for a meeting's first protocol; a new version of an approved protocol is n+1. */
    version: integer("version").notNull().default(1),
    /** The approved version this one replaces; null for a first version. */
    previousVersionId: uuid("previous_version_id").references((): AnyPgColumn => meetingCaptures.id, { onDelete: "set null" }),
  },
  (t) => [index("meeting_captures_owner_idx").on(t.customerId, t.principalId, t.createdAt)],
);
