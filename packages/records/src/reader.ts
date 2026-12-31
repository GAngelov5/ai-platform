import { ConnectorError } from "@platform/connectors";
import type { core } from "zod";
import type { RejectedRecord, SourceRecord } from "./record.js";

/**
 * What every record source implements (SPEC-01), modelled on the source
 * operations of connector protocols such as Airbyte's: spec, check,
 * discover (`describe`) and read (`list`, `get`). There is no write method:
 * writes go through actions (ADR 0018, Decision 9).
 */

export interface ListOptions {
  /** A cursor from an earlier listing: list changes since then (delta). Absent: full listing. */
  since?: string;
  /** A page token from the previous page of this listing. */
  page?: string;
  signal?: AbortSignal;
}

export interface SourcePage {
  records: SourceRecord[];
  rejected: RejectedRecord[];
  next?: string;
  /** True only on the last page of a full listing: the only state that allows tombstones downstream. */
  complete: boolean;
  /** Pass as `since` next time. */
  cursor: string;
  /** When the source produced this data (ISO). */
  asOf: string;
}

export interface SourceSchema {
  adapter: string;
  catalog: string;
  entities: { entity: string; fields: string[] }[];
}

/** The configuration an adapter needs, as JSON Schema, so the admin console can render the form. */
export interface AdapterSpec {
  adapter: string;
  title: string;
  config: core.JSONSchema.BaseSchema;
}

/**
 * Who has to act on a failure: `config` means the customer or the admin
 * (credentials, authorization, a missing service, a wrong column);
 * `system` means it should pass or is ours (timeouts, 5xx, a drop not ready).
 */
export type FailureKind = "config" | "system";

export interface EntityCheck {
  entity: string;
  ok: boolean;
  failure?: FailureKind;
  message?: string;
}

export interface CheckReport {
  ok: boolean;
  entities: EntityCheck[];
}

export interface RecordReader {
  readonly adapter: string;
  spec(): AdapterSpec;
  /** Reads a little of every entity. If it passes, a sync is expected to pass too. Never throws for a source failure. */
  check(opts?: { signal?: AbortSignal }): Promise<CheckReport>;
  describe(): Promise<SourceSchema>;
  list(entity: string, opts?: ListOptions): Promise<SourcePage>;
  get(entity: string, keys: string[], opts?: { signal?: AbortSignal }): Promise<SourceRecord[]>;
}

export function failureKind(error: unknown): FailureKind {
  if (!(error instanceof ConnectorError)) return "system";
  switch (error.kind) {
    case "denied":
    case "invalid_input":
      return "config";
    case "unavailable":
    case "throttled":
    case "ambiguous_outcome":
      return "system";
    default: {
      const unknownKind: never = error.kind;
      throw new Error(`Unknown connector error kind ${String(unknownKind)}`);
    }
  }
}

/** Run one probe per entity and collect a report; failures become entries, not exceptions. */
export async function checkEntities(entities: readonly string[], probe: (entity: string) => Promise<void>): Promise<CheckReport> {
  const results: EntityCheck[] = [];
  for (const entity of entities) {
    try {
      await probe(entity);
      results.push({ entity, ok: true });
    } catch (error) {
      results.push({ entity, ok: false, failure: failureKind(error), message: error instanceof Error ? error.message : "unknown failure" });
    }
  }
  return { ok: results.every((r) => r.ok), entities: results };
}

/** ConnectorError takes no options bag; keep the underlying error as its cause. */
export function withCause(error: ConnectorError, cause: unknown): ConnectorError {
  error.cause = cause;
  return error;
}
