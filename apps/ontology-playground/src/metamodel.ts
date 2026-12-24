import { z } from "zod";

/**
 * The metamodel (MVP Technical Design, M2): the kinds of things a schema can
 * define. Packs and customer extensions are YAML files validated against
 * these schemas; nothing here names a customer or an industry.
 */

export const LabelSchema = z.strictObject({ en: z.string().min(1), bg: z.string().min(1) });
export type Label = z.infer<typeof LabelSchema>;

export const IdentSchema = z.string().regex(/^[A-Za-z][A-Za-z0-9]*$/, "must be a plain identifier (letters and digits)");
export const GroupIdSchema = z.string().regex(/^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/, "must look like pack.role");

const Scalar = z.union([z.string(), z.number(), z.boolean()]);
export type Scalar = z.infer<typeof Scalar>;

/** A condition on one property. A bare value means equality. Strings may be macros: $today, $today-30d, $user.branches. */
export const ConditionSchema = z.union([
  Scalar,
  z.strictObject({
    eq: Scalar.optional(),
    ne: Scalar.optional(),
    in: z.union([z.array(Scalar), z.string()]).optional(),
    lt: Scalar.optional(),
    lte: Scalar.optional(),
    gt: Scalar.optional(),
    gte: Scalar.optional(),
    contains: z.string().optional(),
    exists: z.boolean().optional(),
    orMissing: z.boolean().optional(),
  }),
]);
export type Condition = z.infer<typeof ConditionSchema>;

export const WhereSchema = z.record(z.string(), ConditionSchema);
export type Where = z.infer<typeof WhereSchema>;

export const PropertyTypeSchema = z.enum(["string", "number", "date", "boolean", "code"]);
export type PropertyType = z.infer<typeof PropertyTypeSchema>;
export const ClassificationSchema = z.enum(["internal", "confidential", "pii"]);
export type Classification = z.infer<typeof ClassificationSchema>;

export const PropertyDefSchema = z.strictObject({
  type: PropertyTypeSchema,
  list: IdentSchema.optional(),
  indexed: z.boolean().default(false),
  required: z.boolean().default(false),
  classification: ClassificationSchema.default("internal"),
  visibleTo: z.array(GroupIdSchema).optional(),
  label: LabelSchema.optional(),
  description: LabelSchema.optional(),
});
export type PropertyDef = z.infer<typeof PropertyDefSchema>;

export const LinkDefSchema = z.strictObject({
  to: IdentSchema,
  required: z.boolean().default(false),
  label: LabelSchema.optional(),
});
export type LinkDef = z.infer<typeof LinkDefSchema>;

/** A derived property: an aggregate over one link (exists, max or count), recomputed by sync. */
export const DerivedDefSchema = z.strictObject({
  fn: z.enum(["exists", "max", "count"]),
  over: z.strictObject({ from: IdentSchema.optional(), link: IdentSchema }),
  property: IdentSchema.optional(),
  where: WhereSchema.optional(),
  label: LabelSchema.optional(),
});
export type DerivedDef = z.infer<typeof DerivedDefSchema>;

export const RowRuleSchema = z.strictObject({ groups: z.array(GroupIdSchema).min(1), where: WhereSchema });
export type RowRule = z.infer<typeof RowRuleSchema>;

export const TypeDefSchema = z.strictObject({
  kind: z.enum(["thing", "event", "party", "document"]),
  label: LabelSchema,
  description: LabelSchema.optional(),
  key: z.array(IdentSchema).default([]),
  visibleTo: z.array(GroupIdSchema).default([]),
  properties: z.record(IdentSchema, PropertyDefSchema).default({}),
  links: z.record(IdentSchema, LinkDefSchema).default({}),
  derived: z.record(IdentSchema, DerivedDefSchema).default({}),
  rows: z.array(RowRuleSchema).default([]),
});
export type TypeDef = z.infer<typeof TypeDefSchema>;

/** Additions to a type defined in an earlier layer. Extends, never edits. */
export const ExtendDefSchema = z.strictObject({
  visibleTo: z.array(GroupIdSchema).default([]),
  grants: z.record(IdentSchema, z.array(GroupIdSchema)).default({}),
  properties: z.record(IdentSchema, PropertyDefSchema).default({}),
  links: z.record(IdentSchema, LinkDefSchema).default({}),
  derived: z.record(IdentSchema, DerivedDefSchema).default({}),
  rows: z.array(RowRuleSchema).default([]),
});
export type ExtendDef = z.infer<typeof ExtendDefSchema>;

export const ParamDefSchema = z.strictObject({
  type: z.enum(["string", "number", "date", "boolean", "code", "ref"]),
  to: IdentSchema.optional(),
  list: IdentSchema.optional(),
  required: z.boolean().default(false),
  label: LabelSchema.optional(),
});
export type ParamDef = z.infer<typeof ParamDefSchema>;

const msg = { message: LabelSchema };
export const PreconditionSchema = z.discriminatedUnion("check", [
  z.strictObject({ check: z.literal("exists"), param: IdentSchema, ...msg }),
  z.strictObject({ check: z.literal("notFuture"), param: IdentSchema, ...msg }),
  z.strictObject({ check: z.literal("withinDays"), param: IdentSchema, days: z.number().int().positive(), ...msg }),
  z.strictObject({ check: z.literal("notLinked"), param: IdentSchema, link: IdentSchema, from: IdentSchema.optional(), ...msg }),
  z.strictObject({ check: z.literal("propertyIs"), param: IdentSchema, property: IdentSchema, value: Scalar, ...msg }),
]);
export type Precondition = z.infer<typeof PreconditionSchema>;

export const ActionDefSchema = z.strictObject({
  label: LabelSchema,
  description: LabelSchema.optional(),
  groups: z.array(GroupIdSchema).min(1),
  approval: z.enum(["proposer"]),
  parameters: z.record(IdentSchema, ParamDefSchema),
  preconditions: z.array(PreconditionSchema).default([]),
  effect: z.strictObject({ kind: z.enum(["create", "update", "link"]), type: IdentSchema, link: IdentSchema.optional() }),
});
export type ActionDef = z.infer<typeof ActionDefSchema>;

export const PackFileSchema = z.strictObject({
  pack: z.string().regex(/^[a-z][a-z0-9-]*$/),
  version: z.string().regex(/^\d+\.\d+\.\d+$/, "must be a semantic version"),
  label: LabelSchema,
  description: LabelSchema.optional(),
  groups: z.array(z.strictObject({ id: GroupIdSchema, label: LabelSchema })).default([]),
  /**
   * `values` defines a list; an empty one is open: core names the concept and a later layer
   * (a country pack, an industry pack, the customer) supplies the values. `add` extends a list
   * defined by an earlier layer.
   */
  codeLists: z
    .record(IdentSchema, z.union([z.strictObject({ values: z.array(z.string()) }), z.strictObject({ add: z.array(z.string()).min(1) })]))
    .default({}),
  types: z.record(IdentSchema, TypeDefSchema).default({}),
  extend: z.record(IdentSchema, ExtendDefSchema).default({}),
  actions: z.record(IdentSchema, ActionDefSchema).default({}),
  competency: z.array(z.string()).default([]),
});
export type PackFile = z.infer<typeof PackFileSchema>;

export const CustomerSchemaFileSchema = z.strictObject({
  customer: z.string(),
  extends: z.array(z.string().regex(/^[a-z][a-z0-9-]*@\d+$/, "must look like pack@major")).min(1),
  /** Roles only this customer has (a depot dispatcher at a distributor). Ids start with "customer.". */
  groups: z.array(z.strictObject({ id: z.string().regex(/^customer\.[a-z][a-z0-9-]*$/, "must look like customer.role"), label: LabelSchema })).default([]),
  codeLists: z.record(IdentSchema, z.strictObject({ add: z.array(z.string()).min(1) })).default({}),
  types: z.record(IdentSchema, TypeDefSchema).default({}),
  extend: z.record(IdentSchema, ExtendDefSchema).default({}),
  narrow: z.record(z.string().regex(/^[A-Za-z]+\.[A-Za-z0-9]+$/), z.strictObject({ required: z.literal(true) })).default({}),
});
export type CustomerSchemaFile = z.infer<typeof CustomerSchemaFileSchema>;

// ---------------------------------------------------------------------------
// Customer configuration: personas, mappings, bindings
// ---------------------------------------------------------------------------

export const PersonaSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/),
  name: z.string(),
  title: LabelSchema,
  directoryGroups: z.array(z.string()),
  attributes: z.strictObject({ branches: z.array(z.string()).default([]), regions: z.array(z.string()).default([]) }).default({ branches: [], regions: [] }),
});
export type Persona = z.infer<typeof PersonaSchema>;

export const CustomerFileSchema = z.strictObject({
  id: z.string().regex(/^cust_[a-z0-9]+$/),
  name: z.string(),
  description: LabelSchema,
  groupMap: z.record(z.string(), z.array(z.string())),
  personas: z.array(PersonaSchema).min(1),
  syncOrder: z.array(z.string()).min(1),
  extractors: z.array(z.strictObject({ id: z.string(), from: IdentSchema, property: IdentSchema, produces: IdentSchema, role: z.string() })).default([]),
});
export type CustomerFile = z.infer<typeof CustomerFileSchema>;

export const SourceNameSchema = z.enum(["airtable", "sap", "erp", "register", "reference"]);
export type SourceName = z.infer<typeof SourceNameSchema>;

const ViaSchema = z.union([
  z.strictObject({ key: z.record(IdentSchema, z.string()) }),
  z.strictObject({ source: SourceNameSchema, entity: z.string(), sourceKey: z.string() }),
]);
export type Via = z.infer<typeof ViaSchema>;

export const MappingSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/),
  source: SourceNameSchema,
  from: z.strictObject({ entity: z.string(), base: z.string().optional() }),
  sourceKey: z.string(),
  type: IdentSchema,
  identity: z.strictObject({
    /**
     * In order: this record's own key, a business identifier (a property such as eik), or another
     * system's key (`{ source, entity, sourceKey: expr }`), looked up in the crosswalk of source
     * records. System identifiers are never properties of a type.
     */
    matchOn: z
      .array(
        z.union([
          z.strictObject({ sourceKey: z.literal(true) }),
          z.strictObject({ key: IdentSchema }),
          z.strictObject({ source: SourceNameSchema, entity: z.string(), sourceKey: z.string() }),
        ]),
      )
      .min(1),
    onNoMatch: z.enum(["create", "review", "skip"]),
    /** When a record lacks the first match key (e.g. no ЕИК) and this property looks like an existing object's, send it to review. */
    reviewOnSimilar: IdentSchema.optional(),
  }),
  properties: z.record(IdentSchema, z.string()).default({}),
  links: z.record(IdentSchema, z.strictObject({ type: IdentSchema, via: ViaSchema })).default({}),
  survivorship: z.record(IdentSchema, z.array(SourceNameSchema).min(1)).default({}),
});
export type Mapping = z.infer<typeof MappingSchema>;

export const MappingsFileSchema = z.strictObject({
  valueMaps: z.record(z.string(), z.record(z.string(), z.string())).default({}),
  mappings: z.array(MappingSchema).min(1),
});
export type MappingsFile = z.infer<typeof MappingsFileSchema>;

export const BindingSchema = z.strictObject({
  action: IdentSchema,
  effect: z.strictObject({
    connector: z.enum(["airtable", "register", "sap"]),
    operation: z.enum(["createRecords", "updateRecords", "appendRow", "postDocument"]),
    target: z.strictObject({ entity: z.string(), base: z.string().optional() }),
    fields: z.record(z.string(), z.string()),
    idempotencyField: z.string(),
  }),
  refresh: z.strictObject({ mapping: z.string() }),
});
export type Binding = z.infer<typeof BindingSchema>;

export const BindingsFileSchema = z.strictObject({ bindings: z.array(BindingSchema) });
