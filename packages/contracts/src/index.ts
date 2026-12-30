import { z } from "zod";

export * from "./bootcamp-base.js";
export * from "./bootcamp-questions.js";
export * from "./bootcamp-answers.js";
export * from "./bootcamp-map.js";
export * from "./bootcamp-plan.js";
export * from "./bootcamp-impact.js";
export * from "./bootcamp-analysis.js";
export * from "./bootcamp-preparation.js";
export * from "./bootcamp-format.js";
export * from "./bootcamp-export.js";
export * from "./bootcamp.js";

/**
 * Runtime-validated contracts shared by the API, web client, agents and adapters.
 * Request schemas are strict: unknown keys (for example a client-supplied
 * principalId or customerId) are rejected rather than silently ignored.
 */

export const IdSchema = z.string().min(1).max(200).regex(/^[A-Za-z0-9._:#-]+$/);

/** An IANA time zone name ("Europe/Sofia") that this runtime knows. */
export const TimeZoneSchema = z
  .string()
  .trim()
  .max(64)
  .refine((z) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: z });
      return true;
    } catch {
      return false;
    }
  }, "an IANA time zone such as Europe/Sofia");

// ---------------------------------------------------------------------------
// Knowledge
// ---------------------------------------------------------------------------

export const EvidenceSchema = z.strictObject({
  /** Opaque, run-scoped identifier. The model may cite only IDs issued in its run. */
  evidenceId: z.string().regex(/^ev_[A-Za-z0-9_-]{8,64}$/),
  sourceId: IdSchema,
  documentId: IdSchema,
  version: z.string().min(1).max(100),
  chunkId: IdSchema,
  title: z.string().min(1).max(500),
  location: z.string().max(500).optional(),
  sourceUrl: z.string().max(2000).optional(),
  indexedAt: z.iso.datetime(),
  /** Only text the principal is authorized to read. */
  excerpt: z.string().max(4000),
  score: z.number().min(0),
  /** A newer version of this document exists and the principal can read it. */
  supersededBy: IdSchema.optional(),
});
export type Evidence = z.infer<typeof EvidenceSchema>;

export const DocumentChunkViewSchema = z.strictObject({
  chunkId: IdSchema,
  location: z.string().max(500).optional(),
  text: z.string(),
});
export type DocumentChunkView = z.infer<typeof DocumentChunkViewSchema>;

export const DocumentViewSchema = z.strictObject({
  documentId: IdSchema,
  sourceId: IdSchema,
  version: z.string(),
  title: z.string(),
  sourceUrl: z.string().optional(),
  indexedAt: z.iso.datetime(),
  chunks: z.array(DocumentChunkViewSchema),
});
export type DocumentView = z.infer<typeof DocumentViewSchema>;

export const KnowledgeSearchRequestSchema = z.strictObject({
  query: z.string().trim().min(1).max(2000),
  limit: z.number().int().min(1).max(20).default(5),
});
export type KnowledgeSearchRequest = z.infer<typeof KnowledgeSearchRequestSchema>;

export const KnowledgeSearchResponseSchema = z.strictObject({
  evidence: z.array(EvidenceSchema),
});
export type KnowledgeSearchResponse = z.infer<typeof KnowledgeSearchResponseSchema>;

export const EvidenceResolutionSchema = z.strictObject({
  evidence: EvidenceSchema.omit({ score: true }),
  documentPath: z.string(),
});
export type EvidenceResolution = z.infer<typeof EvidenceResolutionSchema>;

// ---------------------------------------------------------------------------
// Conversations and agent answers
// ---------------------------------------------------------------------------

export const DocumentCitationSchema = z.strictObject({
  kind: z.literal("document").optional(),
  evidenceId: EvidenceSchema.shape.evidenceId,
  documentId: IdSchema,
  chunkId: IdSchema,
  title: z.string(),
  version: z.string(),
  indexedAt: z.iso.datetime(),
  location: z.string().optional(),
  excerpt: z.string(),
});
export type DocumentCitation = z.infer<typeof DocumentCitationSchema>;

/** A value read from a live system during the run (current state, not indexed history). */
export const LiveCitationSchema = z.strictObject({
  kind: z.literal("live"),
  evidenceId: z.string().regex(/^lv_[A-Za-z0-9_-]{8,64}$/),
  connectorId: z.string(),
  capabilityId: z.string(),
  resourceId: z.string(),
  title: z.string(),
  readAt: z.iso.datetime(),
  excerpt: z.string(),
});
export type LiveCitation = z.infer<typeof LiveCitationSchema>;

export const CitationSchema = z.union([LiveCitationSchema, DocumentCitationSchema]);
export type Citation = z.infer<typeof CitationSchema>;
export const isLiveCitation = (c: Citation): c is LiveCitation => c.kind === "live";

export const AnswerStatusSchema = z.enum([
  "answered",
  "action_proposed",
  "insufficient_evidence",
  "limit_reached",
  "withheld",
  "error",
]);
export type AnswerStatus = z.infer<typeof AnswerStatusSchema>;

export const MessageSchema = z.strictObject({
  id: z.string(),
  role: z.enum(["user", "assistant"]),
  content: z.string(),
  status: AnswerStatusSchema.optional(),
  citations: z.array(CitationSchema),
  model: z.strictObject({ provider: z.string(), name: z.string() }).optional(),
  toolCalls: z.array(z.lazy(() => ToolCallSummarySchema)).optional(),
  proposalIds: z.array(z.string()).optional(),
  createdAt: z.iso.datetime(),
});
export type Message = z.infer<typeof MessageSchema>;

export const ConversationSummarySchema = z.strictObject({
  id: z.string(),
  agentId: IdSchema,
  title: z.string(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type ConversationSummary = z.infer<typeof ConversationSummarySchema>;

export const ConversationDetailSchema = ConversationSummarySchema.extend({
  messages: z.array(MessageSchema),
  /** An answer is still being produced (e.g. after a page reload); poll until false. */
  runInProgress: z.boolean(),
});
export type ConversationDetail = z.infer<typeof ConversationDetailSchema>;

export const CreateConversationRequestSchema = z.strictObject({
  agentId: IdSchema,
});
export type CreateConversationRequest = z.infer<typeof CreateConversationRequestSchema>;

export const PostMessageRequestSchema = z.strictObject({
  content: z.string().trim().min(1).max(4000),
  /** The browser's time zone: the user's "10:00" and "tomorrow" mean their local time. */
  timeZone: TimeZoneSchema.optional(),
});
export type PostMessageRequest = z.infer<typeof PostMessageRequestSchema>;

export const PostMessageResponseSchema = z.strictObject({
  userMessage: MessageSchema,
  assistantMessage: MessageSchema,
});
export type PostMessageResponse = z.infer<typeof PostMessageResponseSchema>;

// ---------------------------------------------------------------------------
// Identity, agents and health
// ---------------------------------------------------------------------------

export const DevLoginRequestSchema = z.strictObject({
  principalId: IdSchema,
});
export type DevLoginRequest = z.infer<typeof DevLoginRequestSchema>;

export const MeResponseSchema = z.strictObject({
  principalId: z.string(),
  displayName: z.string(),
  customerId: z.string(),
  authMode: z.enum(["dev", "oidc"]),
  /** e.g. "admin" shows the admin console. Authorization is always re-checked server-side. */
  roles: z.array(z.string()),
});
export type MeResponse = z.infer<typeof MeResponseSchema>;

export const DevPrincipalSchema = z.strictObject({
  principalId: z.string(),
  displayName: z.string(),
  description: z.string(),
});
export type DevPrincipal = z.infer<typeof DevPrincipalSchema>;

export const AgentSummarySchema = z.strictObject({
  id: IdSchema,
  version: z.string(),
  name: z.string(),
  description: z.string(),
  /** Display name and description per UI language, e.g. { bg: { name, description } }. */
  localized: z.record(z.string(), z.strictObject({ name: z.string(), description: z.string() })).optional(),
});
export type AgentSummary = z.infer<typeof AgentSummarySchema>;

export const PublicConfigSchema = z.strictObject({
  brandName: z.string(),
  environment: z.string(),
  knowledgeProvider: z.string(),
  modelProvider: z.string(),
  /** "hybrid": answers come from an approved external model service (questions leave the deployment). */
  modelMode: z.enum(["local", "hybrid"]).optional(),
  /** "oidc": sign in with the company identity provider; "dev": synthetic test users. */
  authMode: z.enum(["dev", "oidc"]).optional(),
  /** Bootcamp (the guided interview, business map and plan) is offered; on unless the deployment turns it off. */
  bootcampEnabled: z.boolean().optional(),
  /** Meetings can be transcribed (an upload service or a notetaker bot is configured): the Meetings page is offered. */
  meetingsEnabled: z.boolean().optional(),
  /** Recordings can be uploaded and transcribed. */
  meetingUploadsEnabled: z.boolean().optional(),
  /** The largest recording that may be uploaded, in bytes. */
  meetingUploadMaxBytes: z.number().int().positive().optional(),
  /** A notetaker bot (Vexa) can be invited into a live meeting. */
  meetingBotEnabled: z.boolean().optional(),
  /** Uploaded recordings are kept (for playback and transcribing again) until their meeting is deleted. */
  meetingRecordingsKept: z.boolean().optional(),
  /** Protocols carry the company's logo (served at /api/meetings/protocol-logo). */
  meetingProtocolLogo: z.boolean().optional(),
  meetingProtocolLetterhead: z.boolean().optional(),
  /** Prefilled on a new meeting: its type and who approves its protocol. */
  meetingDefaults: z.strictObject({ meetingType: z.string(), approver: z.string() }).optional(),
});
export type PublicConfig = z.infer<typeof PublicConfigSchema>;

export const ReadinessSchema = z.strictObject({
  status: z.enum(["ready", "not_ready"]),
  checks: z.record(z.string(), z.strictObject({ ok: z.boolean(), detail: z.string().optional() })),
});
export type Readiness = z.infer<typeof ReadinessSchema>;

export const ApiErrorSchema = z.strictObject({
  error: z.string(),
  message: z.string(),
  requestId: z.string().optional(),
  issues: z.array(z.strictObject({ path: z.string(), message: z.string() })).optional(),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

// ---------------------------------------------------------------------------
// Tools, runs and actions
// ---------------------------------------------------------------------------

export const ToolCallSummarySchema = z.strictObject({
  capabilityId: z.string(),
  kind: z.enum(["read", "write"]),
  status: z.enum(["ok", "denied", "invalid", "error", "budget_exhausted"]),
  durationMs: z.number().int().min(0),
  resultCount: z.number().int().min(0).optional(),
});
export type ToolCallSummary = z.infer<typeof ToolCallSummarySchema>;

export const ActionStateSchema = z.enum([
  "pending_approval",
  "approved",
  "executing",
  "succeeded",
  "failed",
  "unknown",
  "rejected",
  "expired",
  "cancelled",
]);
export type ActionState = z.infer<typeof ActionStateSchema>;

export const ActionProposalViewSchema = z.strictObject({
  id: z.string(),
  state: ActionStateSchema,
  capabilityId: z.string(),
  connectorId: z.string(),
  operation: z.string(),
  destination: z.string(),
  risk: z.string(),
  /** The complete intended operation as it will be executed. */
  payload: z.record(z.string(), z.unknown()),
  payloadHash: z.string(),
  conversationId: z.string().nullable(),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  decidedAt: z.iso.datetime().nullable(),
  receipt: z.record(z.string(), z.unknown()).nullable(),
  lastError: z.string().nullable(),
});
export type ActionProposalView = z.infer<typeof ActionProposalViewSchema>;

export const ApproveActionRequestSchema = z.strictObject({
  payloadHash: z.string().regex(/^[0-9a-f]{64}$/),
});
export type ApproveActionRequest = z.infer<typeof ApproveActionRequestSchema>;

// ---------------------------------------------------------------------------
// Workflows (ADR 0011)
// ---------------------------------------------------------------------------

export const WorkflowRunViewSchema = z.strictObject({
  id: z.string(),
  scheduledFor: z.iso.datetime(),
  status: z.enum(["pending", "running", "succeeded", "failed"]),
  attempts: z.number().int().min(0),
  startedAt: z.iso.datetime().nullable(),
  finishedAt: z.iso.datetime().nullable(),
  /** Kind-specific summary, e.g. checked tasks, changes and proposal ids. */
  result: z.record(z.string(), z.unknown()).nullable(),
  error: z.string().nullable(),
});
export type WorkflowRunView = z.infer<typeof WorkflowRunViewSchema>;

export const WorkflowViewSchema = z.strictObject({
  id: z.string(),
  kind: z.string(),
  title: z.string(),
  config: z.record(z.string(), z.unknown()),
  intervalMinutes: z.number().int(),
  enabled: z.boolean(),
  nextRunAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
  lastRun: WorkflowRunViewSchema.nullable(),
});
export type WorkflowView = z.infer<typeof WorkflowViewSchema>;

export const CreateWorkflowRequestSchema = z.strictObject({
  kind: z.string().regex(/^[a-z][a-z0-9-]{1,40}$/),
  config: z.record(z.string(), z.unknown()),
  /** 15 minutes to one week. */
  intervalMinutes: z.number().int().min(15).max(7 * 24 * 60),
});
export type CreateWorkflowRequest = z.infer<typeof CreateWorkflowRequestSchema>;

export const WorkflowKindViewSchema = z.strictObject({
  kind: z.string(),
  version: z.string(),
  title: z.string(),
  description: z.string(),
});
export type WorkflowKindView = z.infer<typeof WorkflowKindViewSchema>;

// ---------------------------------------------------------------------------
// Meetings: a recording uploaded after the meeting (transcribed by the platform's transcriber
// service), or a notetaker bot that joins Zoom, Teams or Google Meet (Vexa)
// ---------------------------------------------------------------------------

/** Where the transcript comes from: a bot in a Zoom, Teams or Google Meet meeting, or an uploaded recording. */
/** "upload": a recording transcribed by the platform; "transcript": a transcript people added (pasted or a file). */
export const MEETING_PLATFORMS = ["zoom", "teams", "google_meet", "upload", "transcript"] as const;
export const MEETING_LANGUAGES = ["bg", "en", "auto"] as const;

/**
 * A bot's lifecycle as the notetaker service reports it; an upload goes transcribing -> completed
 * (or failed).
 */
export const MeetingStatusSchema = z.enum(["requested", "joining", "awaiting_admission", "needs_help", "active", "stopping", "transcribing", "completed", "failed"]);
export type MeetingStatus = z.infer<typeof MeetingStatusSchema>;
export const TERMINAL_MEETING_STATUSES: readonly MeetingStatus[] = ["completed", "failed"];

export const InviteMeetingBotRequestSchema = z.strictObject({
  /** The Zoom, Teams or Google Meet join link, as the invitation shows it. */
  meetingUrl: z.string().trim().min(1).max(2048),
  language: z.enum(MEETING_LANGUAGES).default("bg"),
});
export type InviteMeetingBotRequest = z.infer<typeof InviteMeetingBotRequestSchema>;

export const MeetingViewSchema = z.strictObject({
  id: z.string(),
  platform: z.enum(MEETING_PLATFORMS),
  /** The link without its query string: a passcode is never shown back. For an upload, the file name. */
  meetingLink: z.string(),
  language: z.enum(MEETING_LANGUAGES),
  botName: z.string(),
  status: MeetingStatusSchema,
  createdAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(),
  /** Why the bot could not join or stopped early, or the recording couldn't be transcribed, in plain words. */
  error: z.string().nullable(),
  /** An upload being transcribed: rough seconds left, and how many recordings are ahead in the queue. */
  progress: z.strictObject({ estimateSeconds: z.number().nullable(), queuePosition: z.number().nullable() }).nullable().optional(),
  /** The protocol: none yet, being written, ready, or could not be written. */
  protocolStatus: z.enum(["none", "pending", "ready", "failed"]),
  /** The recording is kept and can be played back (and transcribed again). */
  hasRecording: z.boolean(),
  /** Seconds of recording, once known. */
  durationSeconds: z.number().nullable(),
  /** The protocol was approved (signed) and is final: it can't be changed, unlocked or deleted. */
  approvedAt: z.iso.datetime().nullable(),
  /** The meeting's type from its details ("Оперативка"), shown as its title; null when nobody gave one. Optional for older servers. */
  title: z.string().nullable().optional(),
  /** The protocol's questions still waiting for an answer; 0 without a protocol. Optional for older servers. */
  openQuestions: z.number().int().min(0).optional(),
  /** Who approved it, as people know them; set on a meeting's detail once approved. */
  approvedByName: z.string().nullable().optional(),
  /** 1 for a meeting's first protocol; a new version of an approved protocol is n+1. */
  version: z.number().int().min(1),
  /** The approved version this one replaces ("Предишна версия"); null for a first version. */
  previousVersionId: z.string().nullable(),
});
export type MeetingView = z.infer<typeof MeetingViewSchema>;

// --- The protocol: the company's meeting minutes, written by the model and checked by people.

/** What a protocol item is; shown as РЕШЕНИЕ, ЗАДАЧА, ВАЖНО, ДАННИ, КАМПАНИЯ, ИНФОРМАЦИЯ in Bulgarian. */
export const PROTOCOL_LABELS = ["decision", "task", "important", "data", "campaign", "info"] as const;

/** "Филиал Север – Иван Тестов докладва…": the branch or department a sub-paragraph is about. */
const SUB_LEAD = /^((?:Филиал|Отдел|Branch|Department)\s[^–—\n.]{1,60}?)(\s[–—-]\s)/u;

/**
 * A point's summary as its paragraphs (the model separates a branch's or department's report with
 * a blank line), each with the branch or department it starts with, if any, to print in bold.
 */
export function summaryParagraphs(summary: string): { lead: string; text: string }[] {
  return summary
    .split(/\n\s*\n|\n/u)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const lead = SUB_LEAD.exec(p)?.[1] ?? "";
      return { lead, text: p.slice(lead.length) };
    });
}
export type ProtocolLabel = (typeof PROTOCOL_LABELS)[number];

const protocolId = z.string().min(1).max(64);
/** Seconds into the recording where it was said, when the model could tie it to a line of the transcript. */
const protocolAt = z.number().min(0).nullable();

export const ProtocolItemSchema = z.strictObject({ id: protocolId, label: z.enum(PROTOCOL_LABELS), text: z.string().trim().min(1).max(2000), at: protocolAt });
export type ProtocolItem = z.infer<typeof ProtocolItemSchema>;

/**
 * The longest summary of one point. A point covering every branch (six reports in a long
 * management meeting) runs past 5 000 characters; a lower cap cut off the last branches.
 */
export const MAX_POINT_SUMMARY = 20_000;

/** One numbered point of the agenda: what was discussed, in the protocol's impersonal style, then its items. */
export const ProtocolPointSchema = z.strictObject({
  id: protocolId,
  title: z.string().trim().max(300),
  summary: z.string().trim().max(MAX_POINT_SUMMARY),
  items: z.array(ProtocolItemSchema).max(100),
  /** The agenda topic's owner(s), when the protocol follows an agenda. */
  owners: z.array(z.string().trim().min(1).max(200)).max(30).optional(),
  /** A topic raised outside the agenda; printed after the agenda's points. */
  extra: z.boolean().optional(),
});
export type ProtocolPoint = z.infer<typeof ProtocolPointSchema>;

/** When the meeting actually started, paused and ended ("10:05", "11:30 – 11:45", "13:10"); "" when not known. */
export const ProtocolTimesSchema = z.strictObject({
  start: z.string().trim().max(50).default(""),
  break: z.string().trim().max(50).default(""),
  end: z.string().trim().max(50).default(""),
});
export type ProtocolTimes = z.infer<typeof ProtocolTimesSchema>;

/** What a row of the tasks table is: a task (Задача) or a binding decision (Решение). */
export const PROTOCOL_TASK_KINDS = ["task", "decision"] as const;
export type ProtocolTaskKind = (typeof PROTOCOL_TASK_KINDS)[number];

const taskFields = {
  id: protocolId,
  /** Defaults to a task (rows stored before decisions were in the table). */
  kind: z.enum(PROTOCOL_TASK_KINDS).default("task"),
  task: z.string().trim().min(1).max(1000),
  deadline: z.string().trim().max(100),
  /** The point (1-based) the task comes from; 0 when none. */
  point: z.number().int().min(0).max(100),
  /** Where the task comes from ("from this meeting", "carried over"); shown on screen only, never printed. */
  origin: z.string().trim().max(200),
  at: protocolAt,
  done: z.boolean(),
};

/**
 * A row of "Отчитане изпълнението на задачите": a task or a decision. Usually one owner, but
 * several people or a group are allowed; [] and a "" deadline when nobody said them. Rows stored
 * with a single `owner` read as `owners: [owner]`.
 */
export const ProtocolTaskSchema = z.union([
  z.strictObject({ ...taskFields, owners: z.array(z.string().trim().min(1).max(200)).max(30) }),
  z.strictObject({ ...taskFields, owner: z.string().trim().max(200) }).transform(({ owner, ...rest }) => ({ ...rest, owners: owner ? [owner] : [] })),
]);
export type ProtocolTask = z.infer<typeof ProtocolTaskSchema>;

/** Something the model wasn't sure of (a number it didn't catch, an unclear owner); answered before approval. */
export const ProtocolQuestionSchema = z.strictObject({
  id: protocolId,
  /** The point it is about, as the model wrote it ("2"), or "". */
  point: z.string().trim().max(50),
  question: z.string().trim().min(1).max(1000),
  status: z.enum(["open", "resolved", "dismissed"]),
});
export type ProtocolQuestion = z.infer<typeof ProtocolQuestionSchema>;

const ProtocolBodySchema = z.strictObject({
  meetingType: z.string().trim().max(200),
  date: z.string().trim().max(50),
  time: z.string().trim().max(50),
  participants: z.array(z.string().trim().min(1).max(200)).max(100),
  /** Protocols written before the times existed read as all "". */
  times: ProtocolTimesSchema.default({ start: "", break: "", end: "" }),
  points: z.array(ProtocolPointSchema).max(50),
  tasks: z.array(ProtocolTaskSchema).max(200),
  questions: z.array(ProtocolQuestionSchema).max(100),
});

export const MeetingProtocolSchema = ProtocolBodySchema.extend({
  generatedAt: z.iso.datetime(),
  /** Set once a person has changed the protocol; writing it again clears it. */
  editedAt: z.iso.datetime().nullable(),
});
export type MeetingProtocol = z.infer<typeof MeetingProtocolSchema>;

/** A person's corrections: the whole protocol as it now reads. */
export const UpdateMeetingProtocolRequestSchema = z.strictObject({ protocol: ProtocolBodySchema });
export type UpdateMeetingProtocolRequest = z.infer<typeof UpdateMeetingProtocolRequestSchema>;

/** One topic of the agenda, as the agenda writes it; fields the agenda leaves out are "" or []. */
export const AgendaTopicSchema = z.strictObject({
  /** Verbatim, without its number; the protocol's point carries this title. */
  title: z.string().trim().max(300).default(""),
  /** Собственик на темата: one or more people, or a group ("Ръководители филиали"). */
  owners: z.array(z.string().trim().min(1).max(200)).max(30).default([]),
  /** Присъстващи. */
  attendees: z.string().trim().max(1000).default(""),
  /** Цел. */
  goal: z.string().trim().max(1000).default(""),
  /** Времетраене ("15 мин."). */
  duration: z.string().trim().max(100).default(""),
  /** Until when ("10:30"). */
  until: z.string().trim().max(100).default(""),
});
export type AgendaTopic = z.infer<typeof AgendaTopicSchema>;

/**
 * The agenda announced before the meeting, read into a table and checked by a person. When it has
 * topics, the protocol has exactly one point per topic, in this order, and its header (participants
 * and roles) comes from here rather than from the recording.
 */
export const AgendaPlanSchema = z.strictObject({
  place: z.string().trim().max(300).default(""),
  /** Full names, as the agenda lists them. */
  participants: z.array(z.string().trim().min(1).max(200)).max(100).default([]),
  /** Водещ, протоколчик and отговорник за спазване на времето. */
  roles: z
    .strictObject({ chair: z.string().trim().max(200).default(""), secretary: z.string().trim().max(200).default(""), timekeeper: z.string().trim().max(200).default("") })
    .default({ chair: "", secretary: "", timekeeper: "" }),
  topics: z.array(AgendaTopicSchema).max(50).default([]),
});
export type AgendaPlan = z.infer<typeof AgendaPlanSchema>;

/** Reads agenda text into a plan; without `text`, the meeting's stored agenda text is read. Nothing is saved. */
export const ParseAgendaRequestSchema = z.strictObject({ text: z.string().max(20000).optional() });
export type ParseAgendaRequest = z.infer<typeof ParseAgendaRequestSchema>;

/** The plan to show for checking, and the meeting's date and time (the agenda's only where the meeting had none). */
export const ParseAgendaResponseSchema = z.strictObject({ agendaPlan: AgendaPlanSchema, date: z.string(), time: z.string() });
export type ParseAgendaResponse = z.infer<typeof ParseAgendaResponseSchema>;

/** What people know about the meeting before the model reads it; every field is optional. */
/** How much of the discussion a protocol keeps: everything that matters, or the gist with the minor details left out. */
export const PROTOCOL_DETAIL_LEVELS = ["detailed", "short"] as const;
export type ProtocolDetail = (typeof PROTOCOL_DETAIL_LEVELS)[number];

export const MeetingDetailsSchema = z.strictObject({
  meetingType: z.string().trim().max(200).default(""),
  date: z.string().trim().max(50).default(""),
  time: z.string().trim().max(50).default(""),
  /** As people type them: one per line or separated by commas. */
  participants: z.string().trim().max(3000).default(""),
  /** The agenda from the invitation (pasted or read from its file, without links or passcodes); the protocol follows its points. */
  agenda: z.string().trim().max(20000).default(""),
  /** The agenda read into a table and checked by a person; null until then (and for meetings stored before it existed). */
  agendaPlan: AgendaPlanSchema.nullable().default(null),
  /** Instructions to the model ("Говорител 1 is the sales director"). */
  notes: z.string().trim().max(2000).default(""),
  /** Изготвил: who keeps the minutes. */
  secretary: z.string().trim().max(200).default(""),
  /** Утвърдил: who approves them. */
  approver: z.string().trim().max(200).default(""),
  /** A detailed protocol (the default, like the company's own) or a short one. */
  protocolDetail: z.enum(PROTOCOL_DETAIL_LEVELS).default("detailed"),
});
export type MeetingDetails = z.infer<typeof MeetingDetailsSchema>;

/** Changes to the meeting's details and the names of its voices ("Говорител 2" -> "Мария Петрова"). */
export const UpdateMeetingRequestSchema = z.strictObject({
  details: MeetingDetailsSchema.partial().optional(),
  speakerNames: z.record(z.string().min(1).max(100), z.string().trim().max(100)).optional(),
});
export type UpdateMeetingRequest = z.infer<typeof UpdateMeetingRequestSchema>;

export const TranscriptSegmentSchema = z.strictObject({
  id: z.string(),
  /** Display name in the meeting; null when the speaker could not be told apart. */
  speaker: z.string().nullable(),
  text: z.string(),
  /** Seconds from the start of the recording. */
  start: z.number(),
  end: z.number(),
  /** false: a live draft that may still change. */
  final: z.boolean(),
});
export type TranscriptSegment = z.infer<typeof TranscriptSegmentSchema>;

export const MeetingDetailSchema = z.strictObject({
  meeting: MeetingViewSchema,
  details: MeetingDetailsSchema,
  /** Names people gave the numbered voices, by voice ("Говорител 2": "Мария Петрова"). */
  speakerNames: z.record(z.string(), z.string()),
  segments: z.array(TranscriptSegmentSchema),
  protocol: MeetingProtocolSchema.nullable(),
  /** Why the protocol could not be written, in plain words. */
  protocolError: z.string().nullable(),
});
export type MeetingDetail = z.infer<typeof MeetingDetailSchema>;

/** Server-sent run events (`text/event-stream`, one JSON object per `data:` line). */
export const RunEventSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("run.started"), runId: z.string(), userMessage: z.lazy(() => MessageSchema) }),
  z.strictObject({ type: z.literal("tool.started"), capabilityId: z.string(), kind: z.enum(["read", "write"]) }),
  z.strictObject({ type: z.literal("tool.finished"), call: ToolCallSummarySchema }),
  z.strictObject({ type: z.literal("message"), assistantMessage: z.lazy(() => MessageSchema) }),
  z.strictObject({ type: z.literal("error"), message: z.string() }),
]);
export type RunEvent = z.infer<typeof RunEventSchema>;

export const CSRF_HEADER = "x-csrf-token";
export const CSRF_COOKIE = "platform_csrf";
export const SESSION_COOKIE = "platform_session";

/**
 * A version as people read it. Sources may add a technical suffix for change
 * detection (Notion: "2026-10-25T15:40:00.000Z|md3"); an ISO timestamp is
 * shown as a minute-precision UTC time. Other versions ("2026-04", "v2") are
 * shown as they are.
 */
export function displayVersion(version: string): string {
  const v = version.replace(/\|[A-Za-z0-9._-]+$/, "");
  const iso = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?Z$/.exec(v);
  if (iso) return `${iso[1]} ${iso[2]} UTC`;
  // File shares: "<modified time in ms>-<size>" (change detection only); show when the file was last changed.
  const file = /^(\d{12,14})-\d+$/.exec(v);
  if (file) return `file of ${new Date(Number(file[1])).toISOString().slice(0, 10)}`;
  return v;
}
