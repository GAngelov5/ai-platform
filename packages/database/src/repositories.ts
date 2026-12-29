import { and, asc, desc, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";
import type { Database } from "./client.js";
import {
  agentRuns,
  auditEvents,
  bootcamps,
  conversations,
  documentContent,
  passageEmbeddings,
  issuedEvidence,
  liveEvidence,
  meetingCaptures,
  messages,
  oauthStates,
  personalConnections,
  principals,
  sessions,
  sourceDocuments,
  sourceQuarantine,
  sourceSyncState,
  toolCalls,
  type SourceRunReport,
  type StoredCitation,
  type StoredToolCall,
} from "./schema.js";

export type MeetingCaptureRow = typeof meetingCaptures.$inferSelect;

export type BootcampRow = typeof bootcamps.$inferSelect;
/** A bootcamp in the list: without its notes, answers, map and plan, which can be large. */
export type BootcampListRow = Pick<BootcampRow, "id" | "name" | "language" | "currentQuestion" | "status" | "revision" | "createdAt" | "updatedAt"> & { planStatus: string | null; planStartedAt: string | null };
/** The fields of a bootcamp that change after it is created. */
export type BootcampPatch = Partial<Pick<BootcampRow, "name" | "currentQuestion" | "status" | "revision" | "preparation" | "answers" | "followUps" | "map" | "plan">>;

/**
 * A database error without the query's values: the driver puts them in its message, and the API
 * logs the message of an unexpected error, which would write people's answers to the log.
 */
export class BootcampStorageError extends Error {
  constructor(readonly operation: string) {
    super(`Bootcamp storage failed (${operation})`);
    this.name = "BootcampStorageError";
  }
}

async function withoutValues<T>(operation: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch {
    // Deliberately without a cause: the original error carries the values.
    throw new BootcampStorageError(operation);
  }
}

const isUuid = (id: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);

export interface LiveEvidenceRecord {
  evidenceId: string;
  customerId: string;
  principalId: string;
  runId: string;
  connectorId: string;
  capabilityId: string;
  resourceId: string;
  title: string;
  excerpt: string;
  readAt: Date;
}

export interface ToolCallRecord {
  runId: string;
  customerId: string;
  principalId: string;
  capabilityId: string;
  capabilityVersion: string;
  kind: "read" | "write";
  status: string;
  argsHash?: string;
  errorKind?: string;
  durationMs: number;
}

export interface PrincipalRecord {
  id: string;
  customerId: string;
  displayName: string;
  description: string;
  groups: string[];
  roles: string[];
  origin: "fixture" | "oidc";
  email?: string;
  disabled: boolean;
}

export interface CatalogRecord {
  customerId: string;
  documentId: string;
  sourceId: string;
  version: string;
  title: string;
  sourceUrl?: string;
  aclGroups: string[];
  aclRevision: number;
  externalRef: Record<string, string>;
  indexedAt: Date;
  tombstoned: boolean;
}

export interface IssuedEvidenceRecord {
  evidenceId: string;
  customerId: string;
  principalId: string;
  runId: string | null;
  requestId: string;
  sourceId: string;
  documentId: string;
  version: string;
  chunkId: string;
  title: string;
  location?: string;
  sourceUrl?: string;
  indexedAt: Date;
  excerpt: string;
}

export interface AuditInput {
  customerId: string;
  principalId?: string | null;
  requestId?: string | null;
  action: string;
  resourceType?: string;
  resourceId?: string;
  outcome: "allowed" | "denied" | "error" | "ok";
  detail?: Record<string, unknown>;
}

const toPrincipal = (r: typeof principals.$inferSelect): PrincipalRecord => ({
  id: r.id,
  customerId: r.customerId,
  displayName: r.displayName,
  description: r.description,
  groups: r.groups,
  roles: r.roles,
  origin: r.origin,
  email: r.email ?? undefined,
  disabled: r.disabled,
});

const toCatalog = (r: typeof sourceDocuments.$inferSelect): CatalogRecord => ({
  customerId: r.customerId,
  documentId: r.documentId,
  sourceId: r.sourceId,
  version: r.version,
  title: r.title,
  sourceUrl: r.sourceUrl ?? undefined,
  aclGroups: r.aclGroups,
  aclRevision: r.aclRevision,
  externalRef: r.externalRef,
  indexedAt: r.indexedAt,
  tombstoned: r.tombstonedAt !== null,
});

/** db.execute returns rows directly (postgres-js) or as { rows } (PGlite). */
function rowsOf<T>(r: unknown): T[] {
  return (Array.isArray(r) ? r : ((r as { rows?: T[] }).rows ?? [])) as T[];
}

/** The fields of a meeting the service changes after it is created. */
export type MeetingCapturePatch = Partial<
  Pick<
    MeetingCaptureRow,
    | "status"
    | "error"
    | "endedAt"
    | "nativeMeetingId"
    | "transcript"
    | "protocolStatus"
    | "protocol"
    | "protocolError"
    | "details"
    | "speakerNames"
    | "approvedAt"
    | "approvedBy"
    | "recordingFile"
    | "durationSeconds"
  >
>;

export function createRepositories(db: Database) {
  return {
    principals: {
      async get(customerId: string, principalId: string): Promise<PrincipalRecord | undefined> {
        const [row] = await db
          .select()
          .from(principals)
          .where(and(eq(principals.customerId, customerId), eq(principals.id, principalId)));
        return row ? toPrincipal(row) : undefined;
      },
      async listByOrigin(customerId: string, origin: "fixture" | "oidc"): Promise<PrincipalRecord[]> {
        const rows = await db
          .select()
          .from(principals)
          .where(and(eq(principals.customerId, customerId), eq(principals.origin, origin)))
          .orderBy(asc(principals.id));
        return rows.map(toPrincipal);
      },
      /**
       * Just-in-time provisioning from an OIDC sign-in: creates the principal, or refreshes its name,
       * email, groups and roles from the identity provider. Never touches synthetic fixture principals,
       * and never re-enables a principal that was disabled.
       */
      async upsertFromIdentityProvider(input: { customerId: string; id: string; displayName: string; email?: string; groups: string[]; roles: string[] }): Promise<PrincipalRecord> {
        const now = new Date();
        const [row] = await db
          .insert(principals)
          .values({ ...input, email: input.email ?? null, origin: "oidc", lastLoginAt: now })
          .onConflictDoUpdate({
            target: [principals.customerId, principals.id],
            set: { displayName: input.displayName, email: input.email ?? null, groups: input.groups, roles: input.roles, lastLoginAt: now },
            setWhere: sql`${principals.origin} = 'oidc'`,
          })
          .returning();
        if (!row) throw new Error("principal id is taken by a non-OIDC principal");
        return toPrincipal(row);
      },
      async setDisabled(customerId: string, principalId: string, disabled: boolean): Promise<void> {
        await db
          .update(principals)
          .set({ disabled })
          .where(and(eq(principals.customerId, customerId), eq(principals.id, principalId)));
      },
      async setRoles(customerId: string, principalId: string, roles: string[]): Promise<void> {
        await db
          .update(principals)
          .set({ roles })
          .where(and(eq(principals.customerId, customerId), eq(principals.id, principalId)));
      },
      async setGroups(customerId: string, principalId: string, groups: string[]): Promise<void> {
        await db
          .update(principals)
          .set({ groups })
          .where(and(eq(principals.customerId, customerId), eq(principals.id, principalId)));
      },
    },

    sessions: {
      async create(input: { tokenHash: string; customerId: string; principalId: string; authMode: "dev" | "oidc"; expiresAt: Date }) {
        const [row] = await db.insert(sessions).values(input).returning({ id: sessions.id });
        return row!.id;
      },
      async findActive(tokenHash: string, now = new Date()) {
        const [row] = await db
          .select()
          .from(sessions)
          .where(and(eq(sessions.tokenHash, tokenHash), isNull(sessions.revokedAt), gt(sessions.expiresAt, now)));
        return row;
      },
      async revoke(tokenHash: string): Promise<void> {
        await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.tokenHash, tokenHash));
      },
    },

    catalog: {
      async listReadable(customerId: string, groups: readonly string[], sourceIds: readonly string[]): Promise<CatalogRecord[]> {
        if (groups.length === 0 || sourceIds.length === 0) return [];
        const rows = await db
          .select()
          .from(sourceDocuments)
          .where(
            and(
              eq(sourceDocuments.customerId, customerId),
              inArray(sourceDocuments.sourceId, [...sourceIds]),
              isNull(sourceDocuments.tombstonedAt),
            ),
          );
        // ACL intersection is evaluated again by the policy layer; this is the prefilter.
        return rows.map(toCatalog).filter((d) => d.aclGroups.some((g) => groups.includes(g)));
      },
      async get(customerId: string, documentId: string): Promise<CatalogRecord | undefined> {
        const [row] = await db
          .select()
          .from(sourceDocuments)
          .where(and(eq(sourceDocuments.customerId, customerId), eq(sourceDocuments.documentId, documentId)));
        return row ? toCatalog(row) : undefined;
      },
      async listAll(customerId: string): Promise<CatalogRecord[]> {
        const rows = await db.select().from(sourceDocuments).where(eq(sourceDocuments.customerId, customerId));
        return rows.map(toCatalog);
      },
      async upsert(doc: Omit<CatalogRecord, "tombstoned" | "aclRevision"> & { contentHash: string }): Promise<void> {
        const values = {
          customerId: doc.customerId,
          documentId: doc.documentId,
          sourceId: doc.sourceId,
          version: doc.version,
          title: doc.title,
          sourceUrl: doc.sourceUrl ?? null,
          aclGroups: doc.aclGroups,
          contentHash: doc.contentHash,
          externalRef: doc.externalRef,
          indexedAt: doc.indexedAt,
          tombstonedAt: null,
          updatedAt: new Date(),
        };
        await db
          .insert(sourceDocuments)
          .values(values)
          .onConflictDoUpdate({ target: [sourceDocuments.customerId, sourceDocuments.documentId], set: values });
      },
      async setAcl(customerId: string, documentId: string, aclGroups: string[]): Promise<void> {
        const current = await this.get(customerId, documentId);
        if (!current) return;
        await db
          .update(sourceDocuments)
          .set({ aclGroups, aclRevision: current.aclRevision + 1, updatedAt: new Date() })
          .where(and(eq(sourceDocuments.customerId, customerId), eq(sourceDocuments.documentId, documentId)));
      },
      async setExternalRef(customerId: string, documentId: string, externalRef: Record<string, string>): Promise<void> {
        await db
          .update(sourceDocuments)
          .set({ externalRef, updatedAt: new Date() })
          .where(and(eq(sourceDocuments.customerId, customerId), eq(sourceDocuments.documentId, documentId)));
      },
      /** Takes effect in access checks immediately; derived index cleanup is asynchronous. */
      async tombstone(customerId: string, documentId: string): Promise<void> {
        await db.transaction(async (tx) => {
          await tx
            .update(sourceDocuments)
            .set({ tombstonedAt: new Date(), updatedAt: new Date() })
            .where(and(eq(sourceDocuments.customerId, customerId), eq(sourceDocuments.documentId, documentId)));
          // A deleted document's vectors are deleted too, not only filtered out (ADR 0017).
          await tx.delete(passageEmbeddings).where(and(eq(passageEmbeddings.customerId, customerId), eq(passageEmbeddings.documentId, documentId)));
        });
      },
    },

    evidence: {
      async record(rows: IssuedEvidenceRecord[]): Promise<void> {
        if (rows.length === 0) return;
        await db.insert(issuedEvidence).values(
          rows.map((r) => ({ ...r, location: r.location ?? null, sourceUrl: r.sourceUrl ?? null })),
        );
      },
      async get(customerId: string, evidenceId: string): Promise<IssuedEvidenceRecord | undefined> {
        const [row] = await db
          .select()
          .from(issuedEvidence)
          .where(and(eq(issuedEvidence.customerId, customerId), eq(issuedEvidence.evidenceId, evidenceId)));
        if (!row) return undefined;
        return { ...row, location: row.location ?? undefined, sourceUrl: row.sourceUrl ?? undefined };
      },
    },

    content: {
      async put(row: { customerId: string; documentId: string; version: string; mimeType: string; text: string; contentHash: string }): Promise<void> {
        await db
          .insert(documentContent)
          .values(row)
          .onConflictDoUpdate({
            target: [documentContent.customerId, documentContent.documentId],
            set: { version: row.version, mimeType: row.mimeType, text: row.text, contentHash: row.contentHash, updatedAt: new Date() },
          });
      },
      async get(customerId: string, documentId: string) {
        const [row] = await db
          .select()
          .from(documentContent)
          .where(and(eq(documentContent.customerId, customerId), eq(documentContent.documentId, documentId)));
        return row;
      },
    },

    /**
     * Passage embeddings (ADR 0017). Every read is limited to the given document
     * versions, which the caller has already authorized: a passage of another
     * document, or of another version, is never returned.
     */
    embeddings: {
      /** Documents (of these exact versions) that already have embeddings for this model and format. */
      async covered(customerId: string, model: string, format: string, docs: readonly { documentId: string; version: string }[]): Promise<Set<string>> {
        if (docs.length === 0) return new Set();
        const rows = await db.execute<{ document_id: string }>(sql`
          SELECT DISTINCT e.document_id
          FROM passage_embeddings e
          JOIN jsonb_to_recordset(${JSON.stringify(docs.map((d) => ({ document_id: d.documentId, version: d.version })))}::jsonb) AS a(document_id text, version text)
            ON a.document_id = e.document_id AND a.version = e.version
          WHERE e.customer_id = ${customerId} AND e.model = ${model} AND e.format = ${format}`);
        return new Set(rowsOf<{ document_id: string }>(rows).map((r) => r.document_id));
      },

      /** Replaces a document's embeddings for this model (all its chunks, one version). */
      async replaceDocument(
        customerId: string,
        documentId: string,
        version: string,
        model: string,
        format: string,
        chunks: readonly { chunkId: string; embedding: readonly number[] }[],
      ): Promise<void> {
        await db.transaction(async (tx) => {
          await tx
            .delete(passageEmbeddings)
            .where(and(eq(passageEmbeddings.customerId, customerId), eq(passageEmbeddings.documentId, documentId), eq(passageEmbeddings.model, model)));
          if (chunks.length === 0) return;
          await tx.insert(passageEmbeddings).values(
            chunks.map((c) => ({ customerId, documentId, chunkId: c.chunkId, model, version, format, dims: c.embedding.length, embedding: [...c.embedding] })),
          );
        });
      },

      /**
       * Cosine similarity to the query: the `limit` nearest passages of the given
       * documents, plus the passages named in `include` (for re-scoring word matches).
       */
      async nearest(
        customerId: string,
        model: string,
        format: string,
        query: readonly number[],
        docs: readonly { documentId: string; version: string }[],
        limit: number,
        include: readonly string[] = [],
      ): Promise<{ documentId: string; chunkId: string; cosine: number }[]> {
        if (docs.length === 0 || query.length === 0) return [];
        const q = `[${query.join(",")}]`;
        const pairs = JSON.stringify(docs.map((d) => ({ document_id: d.documentId, version: d.version })));
        const rows = await db.execute<{ document_id: string; chunk_id: string; cosine: number }>(sql`
          WITH allowed AS (
            SELECT e.document_id, e.chunk_id, e.embedding
            FROM passage_embeddings e
            JOIN jsonb_to_recordset(${pairs}::jsonb) AS a(document_id text, version text)
              ON a.document_id = e.document_id AND a.version = e.version
            WHERE e.customer_id = ${customerId} AND e.model = ${model} AND e.format = ${format} AND e.dims = ${query.length}
          ),
          top AS (SELECT document_id, chunk_id, embedding FROM allowed ORDER BY embedding <=> ${q}::vector LIMIT ${limit})
          SELECT document_id, chunk_id, 1 - (embedding <=> ${q}::vector) AS cosine FROM top
          UNION
          SELECT document_id, chunk_id, 1 - (embedding <=> ${q}::vector) AS cosine FROM allowed
          WHERE chunk_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(include)}::jsonb))`);
        return rowsOf<{ document_id: string; chunk_id: string; cosine: number }>(rows).map((r) => ({ documentId: r.document_id, chunkId: r.chunk_id, cosine: Number(r.cosine) }));
      },
    },

    sources: {
      async getState(customerId: string, sourceId: string) {
        const [row] = await db
          .select()
          .from(sourceSyncState)
          .where(and(eq(sourceSyncState.customerId, customerId), eq(sourceSyncState.sourceId, sourceId)));
        return row;
      },
      async saveState(customerId: string, sourceId: string, cursor: string | null, lastRun: SourceRunReport): Promise<void> {
        await db
          .insert(sourceSyncState)
          .values({ customerId, sourceId, cursor, lastRun })
          .onConflictDoUpdate({ target: [sourceSyncState.customerId, sourceSyncState.sourceId], set: { cursor, lastRun, updatedAt: new Date() } });
      },
      async quarantine(row: { customerId: string; sourceId: string; externalId: string; version: string; reason: string; detail?: string }): Promise<void> {
        await db
          .insert(sourceQuarantine)
          .values({ ...row, detail: row.detail ?? null })
          .onConflictDoUpdate({
            target: [sourceQuarantine.customerId, sourceQuarantine.sourceId, sourceQuarantine.externalId],
            set: { version: row.version, reason: row.reason, detail: row.detail ?? null, createdAt: new Date() },
          });
      },
      async release(customerId: string, sourceId: string, externalId: string): Promise<void> {
        await db
          .delete(sourceQuarantine)
          .where(and(eq(sourceQuarantine.customerId, customerId), eq(sourceQuarantine.sourceId, sourceId), eq(sourceQuarantine.externalId, externalId)));
      },
      async listQuarantinedVersions(customerId: string, sourceId: string) {
        return db
          .select({ externalId: sourceQuarantine.externalId, version: sourceQuarantine.version })
          .from(sourceQuarantine)
          .where(and(eq(sourceQuarantine.customerId, customerId), eq(sourceQuarantine.sourceId, sourceId)));
      },
      async listQuarantine(customerId: string, sourceId?: string) {
        return db
          .select()
          .from(sourceQuarantine)
          .where(sourceId ? and(eq(sourceQuarantine.customerId, customerId), eq(sourceQuarantine.sourceId, sourceId)) : eq(sourceQuarantine.customerId, customerId));
      },
    },

    liveEvidence: {
      async record(rows: LiveEvidenceRecord[]): Promise<void> {
        if (rows.length) await db.insert(liveEvidence).values(rows);
      },
      async get(customerId: string, evidenceId: string): Promise<LiveEvidenceRecord | undefined> {
        const [row] = await db
          .select()
          .from(liveEvidence)
          .where(and(eq(liveEvidence.customerId, customerId), eq(liveEvidence.evidenceId, evidenceId)));
        return row;
      },
    },

    toolCalls: {
      async record(row: ToolCallRecord): Promise<void> {
        await db.insert(toolCalls).values({ ...row, argsHash: row.argsHash ?? null, errorKind: row.errorKind ?? null });
      },
      async listForRun(runId: string) {
        return db.select().from(toolCalls).where(eq(toolCalls.runId, runId)).orderBy(asc(toolCalls.createdAt));
      },
    },

    conversations: {
      async create(input: { customerId: string; ownerPrincipalId: string; agentId: string; title: string }) {
        const [row] = await db.insert(conversations).values(input).returning();
        return row!;
      },
      /** Ownership is part of the query: other principals' conversations are indistinguishable from missing ones. */
      async getOwned(customerId: string, ownerPrincipalId: string, id: string) {
        if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined;
        const [row] = await db
          .select()
          .from(conversations)
          .where(and(eq(conversations.customerId, customerId), eq(conversations.ownerPrincipalId, ownerPrincipalId), eq(conversations.id, id)));
        return row;
      },
      async listOwned(customerId: string, ownerPrincipalId: string, limit = 50) {
        return db
          .select()
          .from(conversations)
          .where(and(eq(conversations.customerId, customerId), eq(conversations.ownerPrincipalId, ownerPrincipalId)))
          .orderBy(desc(conversations.updatedAt))
          .limit(limit);
      },
      async touch(id: string, title?: string): Promise<void> {
        await db.update(conversations).set({ updatedAt: new Date(), ...(title ? { title } : {}) }).where(eq(conversations.id, id));
      },
    },

    messages: {
      async add(input: {
        conversationId: string;
        customerId: string;
        role: "user" | "assistant";
        content: string;
        status?: string;
        citations?: StoredCitation[];
        model?: { provider: string; name: string };
        toolCalls?: StoredToolCall[];
        proposalIds?: string[];
        runId?: string;
      }) {
        const [row] = await db
          .insert(messages)
          .values({
            ...input,
            status: input.status ?? null,
            citations: input.citations ?? [],
            toolCalls: input.toolCalls ?? [],
            proposalIds: input.proposalIds ?? [],
            model: input.model ?? null,
            runId: input.runId ?? null,
          })
          .returning();
        return row!;
      },
      async list(customerId: string, conversationId: string) {
        return db
          .select()
          .from(messages)
          .where(and(eq(messages.customerId, customerId), eq(messages.conversationId, conversationId)))
          .orderBy(asc(messages.createdAt), asc(messages.id));
      },
    },

    runs: {
      async start(input: {
        customerId: string;
        principalId: string;
        conversationId?: string;
        requestId: string;
        agentId: string;
        agentVersion: string;
        policyVersion: string;
      }): Promise<string> {
        const [row] = await db
          .insert(agentRuns)
          .values({ ...input, conversationId: input.conversationId ?? null, status: "running" })
          .returning({ id: agentRuns.id });
        return row!.id;
      },
      async finish(
        id: string,
        result: {
          status: string;
          toolCalls: number;
          model?: { provider: string; name: string };
          usage?: { inputTokens?: number; outputTokens?: number };
          error?: string;
        },
      ): Promise<void> {
        await db
          .update(agentRuns)
          .set({
            status: result.status,
            toolCalls: result.toolCalls,
            model: result.model ?? null,
            usage: result.usage ?? null,
            error: result.error ?? null,
            finishedAt: new Date(),
          })
          .where(eq(agentRuns.id, id));
      },
    },

    /** Meetings a person uploaded or sent the notetaker bot into; every read is scoped to the owner. */
    meetings: {
      async create(row: typeof meetingCaptures.$inferInsert): Promise<MeetingCaptureRow> {
        const [created] = await db.insert(meetingCaptures).values(row).returning();
        return created!;
      },
      async listForOwner(customerId: string, principalId: string, limit = 50): Promise<MeetingCaptureRow[]> {
        return db
          .select()
          .from(meetingCaptures)
          .where(and(eq(meetingCaptures.customerId, customerId), eq(meetingCaptures.principalId, principalId)))
          .orderBy(desc(meetingCaptures.createdAt))
          .limit(limit);
      },
      async getForOwner(customerId: string, principalId: string, id: string): Promise<MeetingCaptureRow | undefined> {
        if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined;
        const [row] = await db
          .select()
          .from(meetingCaptures)
          .where(and(eq(meetingCaptures.customerId, customerId), eq(meetingCaptures.principalId, principalId), eq(meetingCaptures.id, id)));
        return row;
      },
      async update(id: string, patch: MeetingCapturePatch): Promise<MeetingCaptureRow> {
        const [row] = await db.update(meetingCaptures).set({ ...patch, updatedAt: new Date() }).where(eq(meetingCaptures.id, id)).returning();
        if (row === undefined) throw new Error(`Meeting ${id} no longer exists`);
        return row;
      },
      /**
       * Changes a meeting only while its protocol isn't approved, checked in the same statement, so
       * an approval that lands between a read and this write wins. With `protocolStatus`, the
       * protocol must also be in that state. Undefined when the meeting is approved (or not in it).
       */
      async updateDraft(
        id: string,
        patch: MeetingCapturePatch,
        protocolStatus?: MeetingCaptureRow["protocolStatus"],
      ): Promise<MeetingCaptureRow | undefined> {
        const conditions = [eq(meetingCaptures.id, id), isNull(meetingCaptures.approvedAt)];
        if (protocolStatus !== undefined) conditions.push(eq(meetingCaptures.protocolStatus, protocolStatus));
        const [row] = await db
          .update(meetingCaptures)
          .set({ ...patch, updatedAt: new Date() })
          .where(and(...conditions))
          .returning();
        return row;
      },
      /**
       * Marks the protocol as being written, only if nobody else has (two polls looking at a
       * finished meeting start one protocol, not two) and it isn't approved (locked).
       */
      async claimProtocol(id: string, from: readonly ("none" | "failed" | "ready")[]): Promise<MeetingCaptureRow | undefined> {
        const [row] = await db
          .update(meetingCaptures)
          .set({ protocolStatus: "pending", protocolError: null, updatedAt: new Date() })
          .where(and(eq(meetingCaptures.id, id), inArray(meetingCaptures.protocolStatus, [...from]), isNull(meetingCaptures.approvedAt)))
          .returning();
        return row;
      },
      /** The version that replaces a meeting (a draft or approved), the owner's only; undefined when there is none. */
      async nextVersionOf(customerId: string, principalId: string, previousId: string): Promise<MeetingCaptureRow | undefined> {
        const [row] = await db
          .select()
          .from(meetingCaptures)
          .where(and(eq(meetingCaptures.customerId, customerId), eq(meetingCaptures.principalId, principalId), eq(meetingCaptures.previousVersionId, previousId)))
          .orderBy(desc(meetingCaptures.createdAt))
          .limit(1);
        return row;
      },
      /** Deletes the meeting record (the owner's only), never an approved one: false when nothing was deleted. */
      async deleteForOwner(customerId: string, principalId: string, id: string): Promise<boolean> {
        if (!/^[0-9a-f-]{36}$/i.test(id)) return false;
        const rows = await db
          .delete(meetingCaptures)
          .where(
            and(eq(meetingCaptures.customerId, customerId), eq(meetingCaptures.principalId, principalId), eq(meetingCaptures.id, id), isNull(meetingCaptures.approvedAt)),
          )
          .returning({ id: meetingCaptures.id });
        return rows.length > 0;
      },
    },

    /** Bootcamps; every read and write is scoped to the owner, and no error carries what people typed. */
    bootcamps: {
      async create(row: { customerId: string; principalId: string; name: string; language: "en" | "bg" }): Promise<BootcampRow> {
        const [created] = await withoutValues("create", () => db.insert(bootcamps).values(row).returning());
        if (created === undefined) throw new BootcampStorageError("create");
        return created;
      },
      async listForOwner(customerId: string, principalId: string, limit = 200): Promise<BootcampListRow[]> {
        return withoutValues("list", () =>
          db
            .select({
              id: bootcamps.id,
              name: bootcamps.name,
              language: bootcamps.language,
              currentQuestion: bootcamps.currentQuestion,
              status: bootcamps.status,
              revision: bootcamps.revision,
              createdAt: bootcamps.createdAt,
              updatedAt: bootcamps.updatedAt,
              planStatus: sql<string | null>`${bootcamps.plan}->>'status'`,
              planStartedAt: sql<string | null>`${bootcamps.plan}->>'startedAt'`,
            })
            .from(bootcamps)
            .where(and(eq(bootcamps.customerId, customerId), eq(bootcamps.principalId, principalId)))
            .orderBy(desc(bootcamps.createdAt))
            .limit(limit),
        );
      },
      async getForOwner(customerId: string, principalId: string, id: string): Promise<BootcampRow | undefined> {
        if (!isUuid(id)) return undefined;
        const [row] = await withoutValues("read", () =>
          db
            .select()
            .from(bootcamps)
            .where(and(eq(bootcamps.customerId, customerId), eq(bootcamps.principalId, principalId), eq(bootcamps.id, id))),
        );
        return row;
      },
      /**
       * Changes a bootcamp under a row lock: `change` sees the row as it is now and returns what to
       * write (nothing to leave it alone), so a person's save and a finishing job can't overwrite each
       * other. What `change` throws reaches the caller; a database error does not (see above).
       * Undefined when there is no such bootcamp, or it isn't this person's.
       */
      async change(customerId: string, principalId: string, id: string, change: (row: BootcampRow) => BootcampPatch | undefined): Promise<BootcampRow | undefined> {
        if (!isUuid(id)) return undefined;
        // Kept aside, so that what `change` refuses isn't mistaken for a database error.
        const refusals: Error[] = [];
        const result = await withoutValues("change", () =>
          db.transaction(async (tx) => {
            const [row] = await tx
              .select()
              .from(bootcamps)
              .where(and(eq(bootcamps.customerId, customerId), eq(bootcamps.principalId, principalId), eq(bootcamps.id, id)))
              .for("update");
            if (row === undefined) return undefined;
            let patch: BootcampPatch | undefined;
            try {
              patch = change(row);
            } catch (error) {
              refusals.push(error instanceof Error ? error : new Error("Bootcamp change refused"));
              return undefined;
            }
            if (patch === undefined) return row;
            const [updated] = await tx.update(bootcamps).set({ ...patch, updatedAt: new Date() }).where(eq(bootcamps.id, id)).returning();
            return updated;
          }),
        );
        const [refusal] = refusals;
        if (refusal !== undefined) throw refusal;
        return result;
      },
      /** False when there was nothing of this person's to delete. */
      async deleteForOwner(customerId: string, principalId: string, id: string): Promise<boolean> {
        if (!isUuid(id)) return false;
        const rows = await withoutValues("delete", () =>
          db
            .delete(bootcamps)
            .where(and(eq(bootcamps.customerId, customerId), eq(bootcamps.principalId, principalId), eq(bootcamps.id, id)))
            .returning({ id: bootcamps.id }),
        );
        return rows.length > 0;
      },
    },

    /** Sealed personal connection tokens (ADR 0015); sealing happens in the connectors package. */
    connections: {
      async get(customerId: string, principalId: string, provider: string) {
        const [row] = await db
          .select()
          .from(personalConnections)
          .where(and(eq(personalConnections.customerId, customerId), eq(personalConnections.principalId, principalId), eq(personalConnections.provider, provider)));
        return row;
      },
      async upsert(row: {
        customerId: string;
        principalId: string;
        provider: string;
        accountEmail: string | null;
        connectedBy: string | null;
        scopes: string[];
        accessTokenSealed: string;
        refreshTokenSealed: string | null;
        accessTokenExpiresAt: Date;
      }): Promise<void> {
        const { customerId: _c, principalId: _p, provider: _v, ...rest } = row;
        await db
          .insert(personalConnections)
          .values(row)
          .onConflictDoUpdate({
            target: [personalConnections.customerId, personalConnections.principalId, personalConnections.provider],
            // Keep an earlier refresh token when Google doesn't send a new one.
            set: { ...rest, refreshTokenSealed: row.refreshTokenSealed ?? undefined, updatedAt: new Date() },
          });
      },
      /** Holds the row (SELECT … FOR UPDATE) while `fn` runs; `write` replaces it in the same transaction. */
      async withRowLock<T>(
        customerId: string,
        principalId: string,
        provider: string,
        fn: (
          row: typeof personalConnections.$inferSelect | undefined,
          write: (row: {
            customerId: string;
            principalId: string;
            provider: string;
            accountEmail: string | null;
            connectedBy: string | null;
            scopes: string[];
            accessTokenSealed: string;
            refreshTokenSealed: string | null;
            accessTokenExpiresAt: Date;
          }) => Promise<void>,
        ) => Promise<T>,
      ): Promise<T> {
        const where = and(eq(personalConnections.customerId, customerId), eq(personalConnections.principalId, principalId), eq(personalConnections.provider, provider));
        return db.transaction(async (tx) => {
          const [row] = await tx.select().from(personalConnections).where(where).for("update");
          return fn(row, async (next) => {
            const { customerId: _c, principalId: _p, provider: _v, ...rest } = next;
            await tx
              .update(personalConnections)
              .set({ ...rest, refreshTokenSealed: next.refreshTokenSealed ?? undefined, updatedAt: new Date() })
              .where(where);
          });
        });
      },
      async delete(customerId: string, principalId: string, provider: string): Promise<boolean> {
        const r = await db
          .delete(personalConnections)
          .where(and(eq(personalConnections.customerId, customerId), eq(personalConnections.principalId, principalId), eq(personalConnections.provider, provider)))
          .returning({ id: personalConnections.id });
        return r.length > 0;
      },
    },

    oauthStates: {
      async create(row: { state: string; customerId: string; principalId: string; provider: string; browserNonceHash: string; codeVerifier: string; expiresAt: Date }) {
        await db.delete(oauthStates).where(lt(oauthStates.expiresAt, new Date()));
        await db.insert(oauthStates).values(row);
      },
      /** Single use: the row is deleted as it is read, so a replayed callback finds nothing. */
      async take(state: string, now = new Date()) {
        const [row] = await db.delete(oauthStates).where(eq(oauthStates.state, state)).returning();
        return row && row.expiresAt > now ? row : undefined;
      },
    },

    audit: {
      async write(e: AuditInput): Promise<void> {
        await db.insert(auditEvents).values({
          customerId: e.customerId,
          principalId: e.principalId ?? null,
          requestId: e.requestId ?? null,
          action: e.action,
          resourceType: e.resourceType ?? null,
          resourceId: e.resourceId ?? null,
          outcome: e.outcome,
          detail: e.detail ?? {},
        });
      },
      async list(customerId: string, limit = 100) {
        return db
          .select()
          .from(auditEvents)
          .where(eq(auditEvents.customerId, customerId))
          .orderBy(desc(auditEvents.createdAt))
          .limit(limit);
      },
    },
  };
}

export type Repositories = ReturnType<typeof createRepositories>;
