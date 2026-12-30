import { buildIntegrations, type ActionService } from "@platform/actions";
import { AgentRegistry, type CapabilityRegistry } from "@platform/agents";
import {
  AirtableProvider,
  GoogleCalendarProvider,
  NotionProvider,
  PersonalConnectionStore,
  TranscriberClient,
  VexaClient,
  type AirtableOAuthEndpoints,
  type ConnectorRegistry,
  type GoogleEndpoints,
  type NotionOAuthEndpoints,
  type OAuthProvider,
} from "@platform/connectors";
import { AgentRuntime, FakeModelGateway, OpenAICompatibleGateway, type ModelGateway } from "@platform/ai";
import { knowledgeAssistant } from "@platform/agent-knowledge-assistant";
import { meetingPrep } from "@platform/agent-meeting-prep";
import { projectAssistant } from "@platform/agent-project-assistant";
import { createAdminQueries, createRepositories, type AdminQueries, type Database, type Repositories } from "@platform/database";
import {
  chunkText,
  LexicalKnowledgeAdapter,
  loadSources,
  type ChunkLoader,
  LightRagKnowledgeAdapter,
  createEmbedder,
  PolicyEnforcingKnowledgeService,
  SemanticScoringAdapter,
  RagflowKnowledgeAdapter,
  type KnowledgeAdapter,
} from "@platform/knowledge";
import { loadEntitlements, mcpTokenVar, SecretSealer, type Entitlements, type PlatformConfig } from "@platform/security";
import { WorkflowService } from "@platform/workflows";
import { fileURLToPath } from "node:url";
import type { Logger } from "./logger.js";
import { OidcLogin } from "./auth/oidc.js";
import { BootcampService } from "./bootcamp.service.js";
import { MeetingCaptureService } from "./meetings.service.js";

export const DEFAULT_FIXTURES_ROOT = fileURLToPath(new URL("../../../fixtures", import.meta.url));
/** The development licence: the default outside production (ADR 0014). */
export const DEFAULT_LICENCE_FILE = fileURLToPath(new URL("../../../fixtures/licence/dev.licence.json", import.meta.url));
export const DEFAULT_FIXTURES_DIR = fileURLToPath(new URL("../../../fixtures/documents", import.meta.url));

/** The configured knowledge sources (the same list the worker ingests). */
export const configuredSources = (config: PlatformConfig) =>
  loadSources(config.ingestion.sourcesJson, process.env.FIXTURES_ROOT ?? DEFAULT_FIXTURES_ROOT, { includeEvalCorpus: config.ingestion.includeEvalCorpus, notion: config.ingestion.notion, airtable: config.ingestion.airtable });

/** Sources this deployment's application policy allows to be searched: every configured source. */
export const policySourceIds = (config: PlatformConfig) => configuredSources(config).map((s) => s.id);

export interface PlatformDeps {
  config: PlatformConfig;
  repos: Repositories;
  knowledge: PolicyEnforcingKnowledgeService;
  /** Every shipped agent; what a deployment may use is decided by `entitlements`. */
  agents: AgentRegistry;
  entitlements: Entitlements;
  runtime: AgentRuntime;
  model: ModelGateway;
  logger: Logger;
  pingDatabase: () => Promise<void>;
  actions: ActionService;
  capabilities: CapabilityRegistry;
  connectors: ConnectorRegistry;
  workflows: WorkflowService;
  admin: AdminQueries;
  /** "Connect" integrations (ADR 0015): the configured providers and the sealed token store. */
  connections: { providers: OAuthProvider[]; store?: PersonalConnectionStore };
  /** Company sign-in (AUTH_MODE=oidc); undefined in development sign-in mode. */
  oidc?: OidcLogin;
  /** Meetings (uploaded recordings, the notetaker bot) and their protocols; undefined when not configured. */
  meetings?: MeetingCaptureService;
  /** Bootcamp (interview, business map, plan); undefined when turned off (BOOTCAMP_ENABLED=false). */
  bootcamp?: BootcampService;
}

/** Chunks of exactly the catalogued version, from the platform content store (ADR 0009). */
export function contentStoreChunks(repos: Repositories): ChunkLoader {
  return async (doc) => {
    const row = await repos.content.get(doc.customerId, doc.documentId);
    return row && row.version === doc.version ? chunkText(doc.documentId, row.text) : [];
  };
}

export async function createKnowledgeAdapter(config: PlatformConfig, repos: Repositories): Promise<KnowledgeAdapter> {
  const base = await createRetrievalAdapter(config, repos);
  const s = config.evidenceScoring;
  if (s.mode === "lexical") return base;
  // Backend-independent semantic evidence score (ADR 0010); hybrid also retrieves by embedding similarity.
  // Hybrid keeps passage embeddings in the platform database (pgvector, ADR 0017).
  return new SemanticScoringAdapter(base, createEmbedder(s), {
    floor: s.floor,
    ceil: s.ceil,
    dense: s.mode === "hybrid",
    lexicalWeight: s.lexicalWeight,
    ...(s.mode === "hybrid" ? { index: repos.embeddings } : {}),
  });
}

async function createRetrievalAdapter(config: PlatformConfig, repos: Repositories): Promise<KnowledgeAdapter> {
  if (config.knowledge.provider === "ragflow") {
    const k = config.knowledge;
    return new RagflowKnowledgeAdapter({ baseUrl: k.baseUrl, apiKey: k.apiKey, datasetId: k.datasetId, timeoutMs: k.timeoutMs });
  }
  const chunks = contentStoreChunks(repos);
  if (config.knowledge.provider === "lightrag") {
    const k = config.knowledge;
    return new LightRagKnowledgeAdapter({
      partitions: k.partitions,
      apiKey: k.apiKey,
      timeoutMs: k.timeoutMs,
      queryMode: k.queryMode,
      ranking: k.ranking,
      // LightRAG has no "chunks of a document" endpoint: views come from the platform content store.
      documentContent: async (doc) => (await chunks(doc)).map((c) => ({ documentId: doc.documentId, chunkId: c.chunkId, text: c.text, location: c.location, score: 1 })),
    });
  }
  // Fixture provider: deterministic lexical retrieval over the content store (every ingested source).
  return new LexicalKnowledgeAdapter(chunks, "fixture");
}

export function createModelGateway(config: PlatformConfig): ModelGateway {
  const m = config.model;
  if (m.provider === "openai-compatible") {
    return new OpenAICompatibleGateway({
      baseUrl: m.baseUrl,
      modelName: m.name,
      apiKey: m.apiKey,
      mode: m.mode,
      approvedEndpoints: m.approvedEndpoints,
      timeoutMs: m.timeoutMs,
    });
  }
  return new FakeModelGateway();
}

export async function buildDeps(input: {
  config: PlatformConfig;
  db: Database;
  logger: Logger;
  pingDatabase: () => Promise<void>;
  adapter?: KnowledgeAdapter;
  model?: ModelGateway;
  /** Secret resolver; defaults to process.env. */
  secret?: (name: string) => string | undefined;
  entitlements?: Entitlements;
  /** Tests only: local fakes of Google's, Notion's and Airtable's endpoints. */
  googleEndpoints?: GoogleEndpoints;
  notionEndpoints?: NotionOAuthEndpoints;
  airtableEndpoints?: AirtableOAuthEndpoints;
  /** Tests only: a local fake identity provider. */
  oidcFetch?: typeof fetch;
  /** Tests only: a local fake notetaker service. */
  vexaFetch?: typeof fetch;
  /** Tests only: a local fake transcriber service. */
  transcriberFetch?: typeof fetch;
  /** Tests only: how long after a meeting ends its transcript is copied (default 10 s). */
  meetingSettleMs?: number;
}): Promise<PlatformDeps> {
  const { config, db, logger } = input;
  const repos = createRepositories(db);
  const adapter = input.adapter ?? (await createKnowledgeAdapter(config, repos));
  const knowledge = new PolicyEnforcingKnowledgeService({
    catalog: repos.catalog,
    principals: repos.principals,
    ledger: repos.evidence,
    adapter,
    policySourceIds: policySourceIds(config),
    onSecurityEvent: (e) => {
      logger.warn({ securityEvent: e.type, requestId: e.ctx.requestId, principalId: e.ctx.principalId, ...e.detail }, "security event");
      void repos.audit
        .write({ customerId: e.ctx.customerId, principalId: e.ctx.principalId, requestId: e.ctx.requestId, action: e.type, outcome: "denied", detail: e.detail })
        .catch(() => {});
    },
  });
  const model = input.model ?? createModelGateway(config);
  const entitlements = input.entitlements ?? loadEntitlements(config, DEFAULT_LICENCE_FILE);
  const agents = new AgentRegistry([projectAssistant, meetingPrep, knowledgeAssistant]);
  const securityEvent = (type: string, detail: Record<string, unknown>) => {
    logger.warn({ securityEvent: type, ...detail }, "security event");
    void repos.audit.write({ customerId: config.customerId, action: type, outcome: "denied", detail }).catch(() => {});
  };
  const g = config.integrations.google;
  const { actions, capabilities, connectors, google } = buildIntegrations({
    db,
    mcpServersJson: config.integrations.mcpServersJson,
    secret: input.secret ?? ((n) => process.env[n]),
    tokenVar: mcpTokenVar,
    principals: repos.principals,
    audit: repos.audit,
    proposalTtlMinutes: config.integrations.proposalTtlMinutes,
    onSecurityEvent: securityEvent,
    log: (msg, detail) => logger.info(detail ?? {}, msg),
    google: g
      ? { customerId: config.customerId, ...g, encryptionKey: config.integrations.connectionEncryptionKey!, rows: repos.connections, endpoints: input.googleEndpoints }
      : undefined,
  });
  const a = config.auth;
  const oidc =
    a.mode === "oidc"
      ? new OidcLogin(a, { fetch: input.oidcFetch, allowHttp: config.env !== "production" && new URL(a.issuer).protocol === "http:" })
      : undefined;
  const key = config.integrations.connectionEncryptionKey;
  const providers: OAuthProvider[] = [];
  if (google) providers.push(new GoogleCalendarProvider(google.oauth));
  if (config.integrations.notion) providers.push(new NotionProvider(config.integrations.notion, input.notionEndpoints));
  if (config.integrations.airtable) providers.push(new AirtableProvider(config.integrations.airtable, input.airtableEndpoints));
  const connections = { providers, store: google?.store ?? (key ? new PersonalConnectionStore(repos.connections, new SecretSealer(key)) : undefined) };
  const runtime = new AgentRuntime({
    knowledge,
    model,
    runs: repos.runs,
    capabilities,
    toolCalls: repos.toolCalls,
    liveEvidence: repos.liveEvidence,
    actions,
  });
  // The API creates and lists workflows; the worker dispatches and executes them.
  const workflows = new WorkflowService({ db, capabilities, actions, principals: repos.principals, audit: repos.audit, policyVersion: config.policyVersion, entitlements });
  const m = config.meetings;
  const meetings = m
    ? new MeetingCaptureService({
        repos,
        vexa: m.vexa ? new VexaClient({ baseUrl: m.vexa.vexaUrl, apiKey: m.vexa.apiKey, fetch: input.vexaFetch }) : undefined,
        meetVexa: m.vexa?.meet ? new VexaClient({ baseUrl: m.vexa.meet.vexaUrl, apiKey: m.vexa.meet.apiKey, fetch: input.vexaFetch }) : undefined,
        transcriber: m.transcriber ? new TranscriberClient({ baseUrl: m.transcriber.url, apiKey: m.transcriber.apiKey, fetch: input.transcriberFetch }) : undefined,
        maxUploadBytes: m.transcriber?.maxUploadBytes,
        recordingsDir: m.recordingsDir,
        protocolLogo: m.protocolLogo,
        protocolLetterhead: m.protocolLetterhead,
        defaults: m.defaults,
        botName: m.botName,
        model,
        settleMs: input.meetingSettleMs,
      })
    : undefined;
  const bootcamp = config.bootcampEnabled ? new BootcampService({ repos, model, logger: input.logger, modelTimeoutMs: config.model.provider === "fake" ? undefined : config.model.timeoutMs }) : undefined;
  return { config, repos, knowledge, agents, entitlements, runtime, model, logger, pingDatabase: input.pingDatabase, actions, capabilities, connectors, workflows, admin: createAdminQueries(db), connections, oidc, meetings, bootcamp };
}
