import { MapEditSchema, type MapEdit, BootcampAnswersSchema, BootcampJobErrorSchema, BootcampJobStatusSchema, EMPTY_ADJUSTMENTS, PlanAdjustmentsSchema, PlanContentSchema, type BootcampAnswers, type BootcampJobError, type BootcampJobStatus } from "@platform/contracts";
import type { BootcampRow } from "@platform/database";
import { canonicalHash } from "@platform/security";
import { z } from "zod";

/** What a bootcamp's JSON columns hold, read through a schema, and the state of its background jobs. */

const Job = {
  status: BootcampJobStatusSchema,
  error: BootcampJobErrorSchema.nullable(),
  /** When it was started: also tells this run apart from an earlier one that was given up on. */
  startedAt: z.string().nullable(),
};
export interface JobState {
  status: BootcampJobStatus;
  error: BootcampJobError | null;
  startedAt: string | null;
}

const StoredPlanSchema = z.object({
  ...Job,
  content: PlanContentSchema.nullable(),
  adjustments: PlanAdjustmentsSchema,
  /** What `content` was written from; another value now means it is outdated. */
  basis: z.string().nullable(),
  writtenAt: z.string().nullable(),
});
export type StoredPlan = z.infer<typeof StoredPlanSchema>;
const NO_PLAN: StoredPlan = { status: "none", error: null, startedAt: null, content: null, adjustments: EMPTY_ADJUSTMENTS, basis: null, writtenAt: null };

export const answersOf = (row: BootcampRow): BootcampAnswers => BootcampAnswersSchema.parse(row.answers ?? {});
export const planOf = (row: BootcampRow): StoredPlan => (row.plan === null ? NO_PLAN : StoredPlanSchema.parse(row.plan));

const EditsSchema = z.object({ edits: z.array(MapEditSchema) });
export const editsOf = (row: BootcampRow): MapEdit[] => (row.map === null ? [] : EditsSchema.parse(row.map).edits);

/** Everything a plan is written from. Where the person is, the name and the estimates don't count. */
export const basisOf = (row: BootcampRow): string => canonicalHash({ answers: answersOf(row), edits: editsOf(row) });

/** A job as it is now: one that was cut off (a restart, a crash) counts as failed. */
export function jobNow<J extends JobState>(job: J, staleMs: number): J {
  const cutOff = job.status === "pending" && (job.startedAt === null || Date.now() - Date.parse(job.startedAt) > staleMs);
  return cutOff ? { ...job, status: "failed", error: "interrupted" } : job;
}
