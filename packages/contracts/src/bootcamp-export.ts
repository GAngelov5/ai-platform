import { z } from "zod";
import { ProblemFiguresSchema } from "./bootcamp-answers.js";
import { BOOTCAMP_LANGUAGES } from "./bootcamp-base.js";
import { MAP_LINK_KINDS, MAP_MARKS, MapItemIdSchema, MapStatusSchema, type BootcampMap, type MapDetail, type MapItem } from "./bootcamp-map.js";
import type { BootcampView } from "./bootcamp.js";

/**
 * "bootcamp-map@1": the business map as a file, for the ontology module. A change that readers of
 * version 1 wouldn't understand gets a new version; see docs/adr/0018-bootcamp.md.
 */

export const BOOTCAMP_MAP_FORMAT = "bootcamp-map@1";

/** `confirmed`: a person said it, or kept it on the map. False for what the model proposed and nobody checked. */
const Checked = { status: MapStatusSchema, confirmed: z.boolean() };
const DetailSchema = z.strictObject({ id: z.string(), name: z.string(), ...Checked });
const Item = {
  id: MapItemIdSchema,
  name: z.string(),
  ...Checked,
  /** The questions its answers come from ("q10"); empty when it was added on the map. */
  sources: z.array(z.string()),
  /** Ids of the items a person merged into this one. */
  mergedFrom: z.array(MapItemIdSchema),
};

export const BootcampMapExportSchema = z
  .strictObject({
    format: z.literal(BOOTCAMP_MAP_FORMAT),
    exportedAt: z.iso.datetime(),
    name: z.string(),
    language: z.enum(BOOTCAMP_LANGUAGES),
    entities: z.array(
      z.strictObject({
        ...Item,
        fields: z.array(DetailSchema),
        stages: z.array(DetailSchema),
        /** Where its record is kept, and who keeps it correct. */
        recordSystemId: MapItemIdSchema.nullable(),
        responsibleTeamId: MapItemIdSchema.nullable(),
        hasDuplicates: z.boolean(),
      }),
    ),
    teams: z.array(z.strictObject({ ...Item, people: z.number().nullable() })),
    systems: z.array(z.strictObject(Item)),
    /** In the order they are done, as "next" links also say. */
    steps: z.array(z.strictObject({ ...Item, marks: z.array(z.enum(MAP_MARKS)), approver: z.string() })),
    problems: z.array(z.strictObject({ ...Item, description: z.string(), figures: ProblemFiguresSchema.nullable() })),
    links: z.array(
      z.strictObject({
        id: z.string(),
        kind: z.enum(MAP_LINK_KINDS),
        from: MapItemIdSchema,
        verb: z.string(),
        to: MapItemIdSchema,
        /** Many (or one) at each end: "one Customer places many Orders". */
        fromMany: z.boolean(),
        toMany: z.boolean(),
        ...Checked,
        sources: z.array(z.string()),
      }),
    ),
  })
  .refine((m) => {
    const ids = new Set([m.entities, m.teams, m.systems, m.steps, m.problems].flatMap((items) => items.map((i) => i.id)));
    return m.links.every((l) => ids.has(l.from) && ids.has(l.to));
  }, "a link must connect two items of the map");
export type BootcampMapExport = z.infer<typeof BootcampMapExportSchema>;

const checked = <T extends { status: MapDetail["status"] }>(of: T) => ({ ...of, confirmed: of.status !== "suggested" });
const base = ({ id, name, status, sources, merged }: MapItem) => checked({ id, name, status, sources, mergedFrom: merged });

export function exportBootcampMap({ name, language }: Pick<BootcampView, "name" | "language">, map: BootcampMap, at: Date): BootcampMapExport {
  const of = (kind: MapItem["kind"]) => map.items.filter((i) => i.kind === kind);
  return {
    format: BOOTCAMP_MAP_FORMAT,
    exportedAt: at.toISOString(),
    name,
    language,
    entities: of("entity").map((i) => ({ ...base(i), fields: i.fields.map(checked), stages: i.stages.map(checked), recordSystemId: i.systemId, responsibleTeamId: i.teamId, hasDuplicates: i.marks.includes("duplicates") })),
    teams: of("team").map((i) => ({ ...base(i), people: i.people })),
    systems: of("system").map(base),
    steps: of("step").map((i) => ({ ...base(i), marks: i.marks, approver: i.approver })),
    problems: of("problem").map((i) => ({ ...base(i), description: i.description, figures: i.figures })),
    links: map.links.map(checked),
  };
}
