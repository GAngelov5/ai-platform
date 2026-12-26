import { z } from "zod";
import { PartIdSchema, ProblemFiguresSchema } from "./bootcamp-answers.js";
import { BootcampRevisionSchema, typedName } from "./bootcamp-base.js";

/**
 * The business map: things the business works with (entities), teams, systems, process steps and
 * problems, and how they are connected. It is calculated from the answers and the person's edits;
 * it is never stored.
 */

export const MAP_KINDS = ["entity", "team", "system", "step", "problem"] as const;
export type MapKind = (typeof MAP_KINDS)[number];

/** "answered": from a person's answer. "suggested": from the model, not checked yet. "confirmed": a person kept, changed or added it on the map. */
export const MAP_STATUSES = ["answered", "suggested", "confirmed"] as const;
export const MapStatusSchema = z.enum(MAP_STATUSES);
export type MapStatus = z.infer<typeof MapStatusSchema>;

/** "entity:abc": the kind and the id the thing got when it was typed. */
export const MapItemIdSchema = z.string().regex(/^(entity|team|system|step|problem):[A-Za-z0-9_-]{1,40}$/);

const DetailSchema = z.strictObject({ id: z.string(), name: z.string(), status: MapStatusSchema });
export type MapDetail = z.infer<typeof DetailSchema>;

/** What the answers say about a step (where work waits, is typed twice or needs approval) or an entity (has duplicates). */
export const MAP_MARKS = ["waits", "retyped", "approval", "duplicates"] as const;
export type MapMark = (typeof MAP_MARKS)[number];

export const MapItemSchema = z.strictObject({
  id: MapItemIdSchema,
  kind: z.enum(MAP_KINDS),
  name: z.string(),
  status: MapStatusSchema,
  /** The answers it came from ("q10", or a follow-up's id). */
  sources: z.array(z.string()),
  /** Entities: what is written down about it, and the stages it goes through. */
  fields: z.array(DetailSchema),
  stages: z.array(DetailSchema),
  /** Entities: the system its record is kept in and the team that keeps it correct (map ids). */
  systemId: MapItemIdSchema.nullable(),
  teamId: MapItemIdSchema.nullable(),
  /** Teams: how many people. */
  people: z.number().nullable(),
  /** Problems: what happened, and the figures the person gave. */
  description: z.string(),
  figures: ProblemFiguresSchema.nullable(),
  marks: z.array(z.enum(MAP_MARKS)),
  /** Steps: whose approval is needed. */
  approver: z.string(),
  /** The items a person merged into this one. */
  merged: z.array(MapItemIdSchema),
});
export type MapItem = z.infer<typeof MapItemSchema>;

/**
 * "relation" is a sentence about two entities (question 14) or a connection a person or the model
 * added; the others follow from the answers: a team uses a system, a record is kept in a system, a
 * team keeps it correct, a team does a step, a step handles an entity, a step comes after another.
 */
export const MAP_LINK_KINDS = ["relation", "uses", "record", "owner", "does", "handles", "next"] as const;
export type MapLinkKind = (typeof MAP_LINK_KINDS)[number];

export const MapLinkSchema = z.strictObject({
  id: z.string().max(100),
  kind: z.enum(MAP_LINK_KINDS),
  from: MapItemIdSchema,
  to: MapItemIdSchema,
  verb: z.string(),
  /** Many (or one) at each end: "one Customer places many Orders". */
  fromMany: z.boolean(),
  toMany: z.boolean(),
  status: MapStatusSchema,
  sources: z.array(z.string()),
});
export type MapLink = z.infer<typeof MapLinkSchema>;

export const BootcampMapSchema = z.strictObject({ items: z.array(MapItemSchema), links: z.array(MapLinkSchema) });
export type BootcampMap = z.infer<typeof BootcampMapSchema>;

const LinkIdSchema = z.string().max(100);
/** One edit of the map. New items and connections get their id where they are typed. */
export const MapEditSchema = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("add"), kind: z.enum(MAP_KINDS), id: PartIdSchema, name: typedName(120) }),
  z.strictObject({ op: z.literal("rename"), id: MapItemIdSchema, name: typedName(120) }),
  /** `id` becomes part of `into`; both are of the same kind. */
  z.strictObject({ op: z.literal("merge"), id: MapItemIdSchema, into: MapItemIdSchema }),
  z.strictObject({ op: z.literal("delete"), id: MapItemIdSchema }),
  z.strictObject({ op: z.literal("connect"), id: PartIdSchema, from: MapItemIdSchema, to: MapItemIdSchema, verb: typedName(60), fromMany: z.boolean(), toMany: z.boolean() }),
  z.strictObject({ op: z.literal("disconnect"), id: LinkIdSchema }),
  /** A person agrees with an item or a connection. */
  z.strictObject({ op: z.literal("confirm"), id: LinkIdSchema }),
]);
export type MapEdit = z.infer<typeof MapEditSchema>;

export const EditMapRequestSchema = z.strictObject({ revision: BootcampRevisionSchema, edit: MapEditSchema });
export type EditMapRequest = z.infer<typeof EditMapRequestSchema>;
