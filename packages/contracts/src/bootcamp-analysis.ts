import { z } from "zod";
import { FollowUpIdSchema } from "./bootcamp-answers.js";
import { BOOTCAMP_STAGES, BootcampJobStatusSchema } from "./bootcamp-base.js";
import { BootcampJobErrorSchema } from "./bootcamp-plan.js";
import { QUESTION_IDS } from "./bootcamp-questions.js";

/**
 * What the model adds at the end of a stage: up to 2 follow-up questions, and items it found in free
 * text. A follow-up's answer is kept with the other answers; a suggested item is on the map, marked
 * "suggested", until a person keeps, changes or removes it.
 */

export const MAX_FOLLOW_UPS = 2;

export const FollowUpSchema = z.strictObject({
  id: FollowUpIdSchema,
  question: z.string(),
  /** The answers it is about. */
  about: z.array(z.enum(QUESTION_IDS)),
});
export type FollowUp = z.infer<typeof FollowUpSchema>;

export const StageReviewSchema = z.strictObject({
  stage: z.literal(BOOTCAMP_STAGES),
  status: BootcampJobStatusSchema,
  error: BootcampJobErrorSchema.nullable(),
  followUps: z.array(FollowUpSchema),
  /** The map items the model found in this stage's answers; also those a person already looked at. */
  suggested: z.array(z.string()),
});
export type StageReview = z.infer<typeof StageReviewSchema>;
