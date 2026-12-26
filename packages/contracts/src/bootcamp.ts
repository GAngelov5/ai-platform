import { z } from "zod";

/**
 * Bootcamp: a guided interview that builds a map of a client's business (what it works with, how
 * work moves, what goes wrong) and a ranked improvement plan. One person owns each bootcamp.
 */

export const BOOTCAMP_LANGUAGES = ["en", "bg"] as const;
export type BootcampLanguage = (typeof BOOTCAMP_LANGUAGES)[number];

/** Six stages, 27 core questions. */
export const BOOTCAMP_STAGES = [1, 2, 3, 4, 5, 6] as const;
export type BootcampStage = (typeof BOOTCAMP_STAGES)[number];

/** The last core question of each stage:stage 1 is questions 1 to 5, stage 2 is 6 to 9, and so on. */
const STAGE_ENDS = [5, 9, 15, 19, 24, 27] as const;

/** The stage of a question number (1 to 27). */
export const stageOfNumber = (n: number): BootcampStage => BOOTCAMP_STAGES[STAGE_ENDS.findIndex((end) => n <= end)] ?? 6;

/** The stage a position belongs to; null during preparation. */
export const stageOfPosition = (position: string): BootcampStage | null => {
  if (position === "prep") return null;
  const n = Number(/\d+$/.exec(position)?.[0] ?? 27);
  return position.startsWith("end") ? (BOOTCAMP_STAGES.find((s) => s === n) ?? 6) : stageOfNumber(n);
};

/** PostgreSQL's JSON can't hold NUL or half a surrogate pair, so typed text is cleaned, not refused. */
export const cleanText = (v: string): string => v.replaceAll("\u0000", "").replaceAll(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "");

/** Typed text of at most `max` characters. */
export const typedText = (max: number) =>
  z
    .string()
    .max(max)
    .transform((v) => cleanText(v).trim());
/** Typed text that can't be empty. */
export const typedName = (max: number) => typedText(max).pipe(z.string().min(1));

/** A background job of the model: preparing drafts, analysing a stage or writing the plan. */
export const BootcampJobStatusSchema = z.enum(["none", "pending", "ready", "failed"]);
export type BootcampJobStatus = z.infer<typeof BootcampJobStatusSchema>;

/**
 * Where the person is: "prep" (preparation), a question ("q1" to "q27"), the review at the end of a
 * stage ("end1" to "end6"), or "done".
 */
export const BootcampPositionSchema = z.string().regex(/^(prep|q([1-9]|1\d|2[0-7])|end[1-6]|done)$/);

export const CreateBootcampRequestSchema = z.strictObject({
  name: typedName(120),
  language: z.enum(BOOTCAMP_LANGUAGES),
});
export type CreateBootcampRequest = z.infer<typeof CreateBootcampRequestSchema>;

/** Counts what people save; a save based on an older one is refused, so two tabs can't overwrite each other. */
export const BootcampRevisionSchema = z.number().int().min(1);

/** Rename (needs the revision), or move to a question (not a change of content, so it needs none). */
export const UpdateBootcampRequestSchema = z
  .strictObject({ revision: BootcampRevisionSchema.optional(), name: typedName(120).optional(), position: BootcampPositionSchema.optional() })
  .refine((v) => v.name !== undefined || v.position !== undefined, "nothing to change")
  .refine((v) => v.name === undefined || v.revision !== undefined, { path: ["revision"], message: "required to rename" });
export type UpdateBootcampRequest = z.infer<typeof UpdateBootcampRequestSchema>;

export const BootcampViewSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  language: z.enum(BOOTCAMP_LANGUAGES),
  position: BootcampPositionSchema,
  /** The interview has been finished once (its last question was answered or skipped). */
  finished: z.boolean(),
  planStatus: BootcampJobStatusSchema,
  revision: BootcampRevisionSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type BootcampView = z.infer<typeof BootcampViewSchema>;

export const BootcampDetailSchema = z.strictObject({
  bootcamp: BootcampViewSchema,
});
export type BootcampDetail = z.infer<typeof BootcampDetailSchema>;
