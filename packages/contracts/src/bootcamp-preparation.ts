import { z } from "zod";
import { BootcampAnswersSchema } from "./bootcamp-answers.js";
import { BootcampJobStatusSchema } from "./bootcamp-base.js";
import { BootcampJobErrorSchema } from "./bootcamp-plan.js";
import { QUESTION_IDS } from "./bootcamp-questions.js";

/** Preparation: notes about the client, from which the model drafts answers for stages 1 to 4. */

export const MAX_NOTES = 50_000;

export const PreparationViewSchema = z.strictObject({
  status: BootcampJobStatusSchema,
  error: BootcampJobErrorSchema.nullable(),
  /** There are notes; they are long, so they are read separately. */
  hasNotes: z.boolean(),
  /** Drafts of the questions that have no answer yet. They aren't answers until a person confirms them. */
  drafts: BootcampAnswersSchema,
  /** The part of the notes each draft rests on. */
  quotes: z.partialRecord(z.enum(QUESTION_IDS), z.string()),
});
export type PreparationView = z.infer<typeof PreparationViewSchema>;

/** The notes as they were pasted. */
export const BootcampNotesSchema = z.strictObject({ notes: z.string() });
export type BootcampNotes = z.infer<typeof BootcampNotesSchema>;
