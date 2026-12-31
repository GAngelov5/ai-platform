import { canonicalHash } from "@platform/security";
import type { CompiledEntity, FieldKind, FieldValue, RecordFields } from "./catalog.js";

/** A value as a protocol delivers it, before normalization. */
export type RawValue = string | number | boolean | null | undefined;
export interface RawFields {
  readonly [field: string]: RawValue;
}

/**
 * How each field kind is normalized. A source system brings its own (SAP:
 * ALPHA conversion, OData dates); every adapter of that source uses the same
 * set, so the same record gets the same version whatever the protocol.
 * Bump `id` when a normalizer changes: every record is rewritten once.
 */
export interface Normalizers {
  readonly id: string;
  readonly kinds: { readonly [K in FieldKind]: (v: RawValue) => FieldValue | string };
}

export function normText(v: RawValue): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
}

/** To ISO `YYYY-MM-DD` from ISO, `YYYYMMDD` or `DD.MM.YYYY`. Unknown formats pass through to fail validation. */
export function normDate(v: RawValue): string | null {
  const s = normText(v);
  if (s === null) return null;
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (compact) return `${compact[1]}-${compact[2]}-${compact[3]}`;
  const dotted = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(s);
  if (dotted) return `${dotted[3]}-${dotted[2]}-${dotted[1]}`;
  if (/^\d{4}-\d{2}-\d{2}(T|$)/.test(s)) return s.slice(0, 10);
  return s;
}

/** A change time: an ISO date-time (UTC when the source gives no zone), else a date. */
export function normStamp(v: RawValue): string | null {
  const s = normText(v);
  if (s === null) return null;
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) return /(Z|[+-]\d{2}:\d{2})$/.test(s) ? s : `${s}Z`;
  return normDate(s);
}

/** "X", true, "1" or "true" is set; empty, null or false is not. Anything else fails validation. */
export function normFlag(v: RawValue): boolean | string {
  if (v === null || v === undefined || v === false || v === 0) return false;
  if (v === true || v === 1) return true;
  const s = String(v).trim().toLowerCase();
  if (s === "" || s === "false" || s === "0") return false;
  if (s === "x" || s === "true" || s === "1") return true;
  return String(v);
}

export const DEFAULT_NORMALIZERS: Normalizers = {
  id: "std1",
  kinds: {
    id: normText,
    text: normText,
    longText: (v) => normText(v)?.slice(0, 200) ?? null,
    date: normDate,
    stamp: normStamp,
    flag: normFlag,
    country: (v) => normText(v)?.toUpperCase() ?? null,
  },
};

export interface SourceRecord {
  entity: string;
  /** The key fields' values joined with "/". */
  key: string;
  fields: RecordFields;
  /** Normalizer id and hash of the canonical fields: equal fields give an equal version, whatever the adapter. */
  version: string;
}

/** A record that failed normalization or validation: quarantined, never mirrored. */
export interface RejectedRecord {
  entity: string;
  key: string | null;
  /** Where it came from: "line 12" for a file, "row 7" for an API listing. */
  at: string;
  reason: string;
}

export type BuildResult = { ok: true; record: SourceRecord } | { ok: false; key: string | null; reason: string };

/**
 * Normalize and validate one record against its catalog entity. `raw` may
 * only carry the entity's fields (anything else is an adapter bug); missing
 * fields are null.
 */
export function buildRecord(entity: CompiledEntity, raw: RawFields, normalizers: Normalizers = DEFAULT_NORMALIZERS): BuildResult {
  for (const f of Object.keys(raw)) {
    if (!entity.hasField(f)) throw new Error(`${f} is not a field of ${entity.name}`);
  }
  const normalized: { [field: string]: FieldValue | string } = {};
  for (const f of entity.fields) normalized[f.name] = normalizers.kinds[f.kind](raw[f.name]);
  const parts = entity.key.map((k) => normalized[k]);
  const key = parts.every((p): p is string => typeof p === "string") ? parts.join("/") : null;
  const parsed = entity.schema.safeParse(normalized);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const reason = issue === undefined ? "invalid record" : `${issue.path.join(".") || "record"}: ${issue.message}`;
    return { ok: false, key, reason };
  }
  if (key === null) return { ok: false, key, reason: "no key" };
  return { ok: true, record: { entity: entity.name, key, fields: parsed.data, version: `${normalizers.id}:${canonicalHash(parsed.data)}` } };
}
