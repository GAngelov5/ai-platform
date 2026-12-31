import { z } from "zod";

/**
 * An entity catalog: the records a connector exposes, as data (SPEC-01).
 * Catalogs live in packs, never in platform code, so a new customer or
 * industry needs a new catalog file, not a code change (ADR 0018, Decision 1).
 */

/** How a raw value is normalized and validated. */
export const FIELD_KINDS = ["id", "text", "longText", "date", "stamp", "flag", "country"] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];

/**
 * Names a catalog or a binding must never use (data minimization): prices,
 * costs, finance, bank data, contacts, technicians and pay. A pack or a
 * connection can only add to this list.
 */
export const DEFAULT_FORBIDDEN_FIELDS = /price|cost|margin|credit|bank|iban|netvalue|amount|technician|email|phone|salary|condition/i;

const FIELD_NAME = /^[a-z][A-Za-z0-9]*$/;
const ENTITY_NAME = /^[a-z][A-Za-z0-9]*$/;

export const FieldDefinitionSchema = z.strictObject({
  kind: z.enum(FIELD_KINDS),
  required: z.boolean().default(false),
  description: z.string().max(300).optional(),
});

export const EntityDefinitionSchema = z.strictObject({
  description: z.string().max(500).optional(),
  /** Fields whose values, joined with "/", make the record's key. Each must be required. */
  key: z.array(z.string()).min(1),
  fields: z.record(z.string().regex(FIELD_NAME), FieldDefinitionSchema),
});

export const EntityCatalogSchema = z.strictObject({
  /** "<pack>/<source>", e.g. "machinery-dealer/sap". */
  catalog: z.string().regex(/^[a-z0-9-]+\/[a-z0-9-]+$/),
  version: z.number().int().min(1),
  entities: z.record(z.string().regex(ENTITY_NAME), EntityDefinitionSchema),
});
export type EntityCatalogDefinition = z.input<typeof EntityCatalogSchema>;

/** A normalized field value. */
export type FieldValue = string | boolean | null;
export interface RecordFields {
  readonly [field: string]: FieldValue;
}

export interface CompiledField {
  name: string;
  kind: FieldKind;
  required: boolean;
}

export interface CompiledEntity {
  name: string;
  key: string[];
  /** In catalog order. */
  fields: CompiledField[];
  schema: z.ZodType<RecordFields>;
  hasField(name: string): boolean;
}

export interface CompiledCatalog {
  name: string;
  version: number;
  entityNames: string[];
  /** Throws for an entity the catalog does not have. */
  entity(name: string): CompiledEntity;
  has(name: string): boolean;
}

const text = z.string().min(1).max(200);

function fieldSchema(f: CompiledField): z.ZodType<FieldValue> {
  let base: z.ZodType<string | boolean>;
  switch (f.kind) {
    case "id":
    case "text":
    case "longText":
      base = text;
      break;
    case "date":
      base = z.iso.date();
      break;
    case "stamp":
      base = z.union([z.iso.date(), z.iso.datetime({ offset: true })]);
      break;
    case "flag":
      // A flag is never null: the normalizer reads "not set" as false.
      return z.boolean();
    case "country":
      base = z.string().regex(/^[A-Z]{2}$/, "country must be ISO 3166-1 alpha-2");
      break;
    default: {
      const unknownKind: never = f.kind;
      throw new Error(`Unknown field kind ${String(unknownKind)}`);
    }
  }
  return f.required ? base : base.nullable();
}

/** Validate a catalog and build its runtime schemas. Throws with the first problem, naming it. */
export function compileCatalog(definition: unknown, opts: { forbidden?: RegExp } = {}): CompiledCatalog {
  const parsed = EntityCatalogSchema.safeParse(definition);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(`Invalid entity catalog: ${issue === undefined ? "unknown" : `${issue.path.join(".")}: ${issue.message}`}`);
  }
  const c = parsed.data;
  const forbidden = opts.forbidden ?? DEFAULT_FORBIDDEN_FIELDS;
  const entities = new Map<string, CompiledEntity>();
  for (const [name, def] of Object.entries(c.entities)) {
    const fields: CompiledField[] = Object.entries(def.fields).map(([fieldName, f]) => ({ name: fieldName, kind: f.kind, required: f.required }));
    for (const f of fields) {
      if (forbidden.test(f.name)) throw new Error(`Catalog ${c.catalog}: ${name}.${f.name} is a field the platform must not hold`);
    }
    const byName = new Map(fields.map((f) => [f.name, f]));
    for (const k of def.key) {
      const f = byName.get(k);
      if (f === undefined) throw new Error(`Catalog ${c.catalog}: key field ${name}.${k} is not a field`);
      if (!f.required) throw new Error(`Catalog ${c.catalog}: key field ${name}.${k} must be required`);
    }
    const shape: { [field: string]: z.ZodType<FieldValue> } = {};
    for (const f of fields) shape[f.name] = fieldSchema(f);
    entities.set(name, { name, key: def.key, fields, schema: z.strictObject(shape), hasField: (n) => byName.has(n) });
  }
  return {
    name: c.catalog,
    version: c.version,
    entityNames: [...entities.keys()],
    has: (n) => entities.has(n),
    entity(n) {
      const e = entities.get(n);
      if (e === undefined) throw new Error(`Catalog ${c.catalog} has no entity ${n}`);
      return e;
    },
  };
}
