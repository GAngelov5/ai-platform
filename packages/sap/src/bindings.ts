import { z } from "zod";

/**
 * How one catalog entity is read from one OData v2 entity set (SPEC-03).
 * Bindings are data: packs ship them next to their catalog, and a
 * connection overrides them for its customizing (order types, partner
 * functions, custom YY1_ fields) without code.
 */

const PROPERTY = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/);
const DeltaSchema = z.strictObject({ property: PROPERTY, type: z.enum(["datetime", "datetimeoffset"]) });
const ItemWhereSchema = z.strictObject({ path: z.string().min(1), in: z.array(z.string()).min(1) });

export const ODataBindingSchema = z.strictObject({
  /** Service root path, e.g. "/sap/opu/odata/sap/API_SALES_ORDER_SRV". */
  service: z.string().regex(/^\/[A-Za-z0-9_/;=.-]+$/),
  entitySet: PROPERTY,
  /** "candidate": names to confirm against the tenant's $metadata (`check`, SPEC-05). */
  confidence: z.enum(["standard", "candidate"]),
  /** A static OData filter, e.g. "Customer ne ''". */
  filter: z.string().min(1).optional(),
  /** Property filtered by the connection's sales organization. */
  scope: PROPERTY.optional(),
  /** Property for delta listings. Without it, every listing is full. */
  delta: DeltaSchema.optional(),
  /** A to-many navigation whose items become one record each (sales order → items). */
  explode: PROPERTY.optional(),
  /** Client-side filter on exploded items, e.g. only machine material groups. */
  itemWhere: ItemWhereSchema.optional(),
  /**
   * When set, the connection must narrow the listing (`filter` or
   * `itemWhere`), or the reader refuses to start; the text says how.
   */
  requireSelection: z.string().min(1).optional(),
  /** Catalog field ← path (SPEC-03 path syntax). */
  fields: z.record(z.string(), z.string().min(1)),
});
export type ODataBinding = z.infer<typeof ODataBindingSchema>;

export const ODataBindingsFileSchema = z.strictObject({
  /** The catalog these bindings read, e.g. "machinery-dealer/sap". */
  catalog: z.string(),
  bindings: z.record(z.string(), ODataBindingSchema),
});
export type ODataBindingsFile = z.infer<typeof ODataBindingsFileSchema>;

/** A connection's change to a binding. `null` removes a setting or a field mapping. */
export const ODataBindingOverrideSchema = z.strictObject({
  service: ODataBindingSchema.shape.service.optional(),
  entitySet: PROPERTY.optional(),
  confidence: z.enum(["standard", "candidate"]).optional(),
  filter: z.string().min(1).nullable().optional(),
  scope: PROPERTY.nullable().optional(),
  delta: DeltaSchema.nullable().optional(),
  explode: PROPERTY.nullable().optional(),
  itemWhere: ItemWhereSchema.nullable().optional(),
  fields: z.record(z.string(), z.string().min(1).nullable()).optional(),
});
export type ODataBindingOverride = z.infer<typeof ODataBindingOverrideSchema>;

/** Parse a pack's bindings file. Throws naming the first problem. */
export function parseODataBindings(file: unknown): ODataBindingsFile {
  const parsed = ODataBindingsFileSchema.safeParse(file);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(`Invalid OData bindings: ${issue === undefined ? "unknown" : `${issue.path.join(".")}: ${issue.message}`}`);
  }
  return parsed.data;
}

type OptionalKey = "filter" | "scope" | "delta" | "explode" | "itemWhere";

function setOptional<K extends OptionalKey>(b: ODataBinding, key: K, value: ODataBinding[K] | null | undefined): void {
  if (value === undefined) return;
  if (value === null) delete b[key];
  else b[key] = value;
}

/** The pack's binding with a connection's override applied. */
export function applyOverride(base: ODataBinding, override: ODataBindingOverride | undefined): ODataBinding {
  if (override === undefined) return base;
  const out: ODataBinding = { ...base, fields: { ...base.fields } };
  if (override.service !== undefined) out.service = override.service;
  if (override.entitySet !== undefined) out.entitySet = override.entitySet;
  if (override.confidence !== undefined) out.confidence = override.confidence;
  setOptional(out, "filter", override.filter);
  setOptional(out, "scope", override.scope);
  setOptional(out, "delta", override.delta);
  setOptional(out, "explode", override.explode);
  setOptional(out, "itemWhere", override.itemWhere);
  for (const [field, path] of Object.entries(override.fields ?? {})) {
    if (path === null) delete out.fields[field];
    else out.fields[field] = path;
  }
  return out;
}
