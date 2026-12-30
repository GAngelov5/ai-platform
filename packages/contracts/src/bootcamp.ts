import { z } from "zod";
import { StageReviewSchema } from "./bootcamp-analysis.js";
import { BootcampAnswersSchema } from "./bootcamp-answers.js";
import { BOOTCAMP_LANGUAGES, BootcampJobStatusSchema, BootcampPositionSchema, BootcampRevisionSchema, typedName } from "./bootcamp-base.js";
import { BootcampMapSchema } from "./bootcamp-map.js";
import { PlanViewSchema } from "./bootcamp-plan.js";
import { PreparationViewSchema } from "./bootcamp-preparation.js";

/** What the Bootcamp API takes and returns. */

export const CreateBootcampRequestSchema = z.strictObject({
  name: typedName(120),
  language: z.enum(BOOTCAMP_LANGUAGES),
});
export type CreateBootcampRequest = z.infer<typeof CreateBootcampRequestSchema>;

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
  answers: BootcampAnswersSchema,
  /** Calculated from the answers and the person's edits. */
  map: BootcampMapSchema,
  plan: PlanViewSchema,
  /** What the model added at the end of each of the six stages. */
  reviews: z.array(StageReviewSchema),
  preparation: PreparationViewSchema,
});
export type BootcampDetail = z.infer<typeof BootcampDetailSchema>;
