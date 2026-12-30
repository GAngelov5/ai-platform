import {
  BOOTCAMP_STAGES,
  BootcampAnswersSchema,
  BootcampJobErrorSchema,
  BootcampJobStatusSchema,
  EMPTY_ADJUSTMENTS,
  FollowUpSchema,
  MAP_KINDS,
  MapEditSchema,
  MapItemIdSchema,
  MAX_FOLLOW_UPS,
  PlanAdjustmentsSchema,
  PlanContentSchema,
  QUESTION_IDS,
  type BootcampAnswers,
  type BootcampJobError,
  type BootcampJobStatus,
  type BootcampMap,
  type BootcampStage,
  type MapEdit,
} from "@platform/contracts";
import type { BootcampRow } from "@platform/database";
import { canonicalHash } from "@platform/security";
import { z } from "zod";
import { questionsOf, sameName, type Analysis } from "./bootcamp-analysis.js";
import { draftAnswers, DraftSchema } from "./bootcamp-drafts.js";
import { touches } from "./bootcamp-map-edits.js";
import { buildMap } from "./bootcamp-map.js";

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

const StoredPreparationSchema = z.object({ ...Job, notes: z.string(), drafts: z.array(DraftSchema) });
export type StoredPreparation = z.infer<typeof StoredPreparationSchema>;
export const preparationOf = (row: BootcampRow): StoredPreparation => (row.preparation === null ? { status: "none", error: null, startedAt: null, notes: "", drafts: [] } : StoredPreparationSchema.parse(row.preparation));
/** The drafts of the questions that have no answer yet. */
export const draftsOf = (row: BootcampRow): BootcampAnswers => draftAnswers(preparationOf(row).drafts, answersOf(row));

const StoredReviewSchema = z.object({
  ...Job,
  stage: z.literal(BOOTCAMP_STAGES),
  /** The stage's answers it was made from; another value now means it can be made again. */
  basis: z.string().nullable(),
  followUps: z.array(FollowUpSchema),
  suggestions: z.array(z.object({ id: MapItemIdSchema, kind: z.enum(MAP_KINDS), name: z.string(), source: z.enum(QUESTION_IDS) })),
});
export type StoredReview = z.infer<typeof StoredReviewSchema>;
const ReviewsSchema = z.object({ stages: z.array(StoredReviewSchema) });

/** The end of every stage: what the model asked and found there. */
export function reviewsOf(row: BootcampRow): StoredReview[] {
  const stored = row.followUps === null ? [] : ReviewsSchema.parse(row.followUps).stages;
  return BOOTCAMP_STAGES.map((stage) => stored.find((r) => r.stage === stage) ?? { stage, status: "none", error: null, startedAt: null, basis: null, followUps: [], suggestions: [] });
}
export const reviewOf = (row: BootcampRow, stage: BootcampStage): StoredReview => reviewsOf(row)[stage - 1] ?? fail(stage);
const fail = (stage: number): never => {
  throw new Error(`No stage ${stage}`);
};
/** The column with one stage's review replaced; the others stay as they are. */
export const withReview = (row: BootcampRow, review: StoredReview) => ({ stages: reviewsOf(row).map((r) => (r.stage === review.stage ? review : r)) });

export const followUpsOf = (row: BootcampRow) => reviewsOf(row).flatMap((r) => r.followUps);
export const stageBasis = (row: BootcampRow, stage: BootcampStage): string => {
  const answers = answersOf(row);
  return canonicalHash(questionsOf(stage).map((q) => answers[q] ?? null));
};

/** What stays when a stage is read again: the follow-ups a person answered and the suggestions a person acted on. */
export function reviewed(row: BootcampRow, review: StoredReview): StoredReview {
  const answers = answersOf(row).followUps ?? {};
  const edits = editsOf(row);
  return { ...review, followUps: review.followUps.filter((f) => answers[f.id] !== undefined), suggestions: review.suggestions.filter((s) => edits.some((e) => touches(e, s.id))) };
}

/** The review with what the model found, without what is on the map by now or was removed from it. */
export function withAnalysis(row: BootcampRow, review: StoredReview, found: Analysis): StoredReview {
  const kept = reviewed(row, review);
  const without = { ...row, followUps: withReview(row, kept) };
  const names = new Set([...mapOf(without).items, ...mapOf({ ...without, map: null }).items].map((i) => sameName(i.name)));
  return {
    ...kept,
    followUps: [...kept.followUps, ...found.followUps].slice(0, MAX_FOLLOW_UPS),
    suggestions: [...kept.suggestions, ...found.suggestions.filter((s) => !names.has(sameName(s.name)))],
  };
}

/** The map as it is now. */
export const mapOf = (row: BootcampRow): BootcampMap => buildMap({ answers: answersOf(row), language: row.language, edits: editsOf(row), suggestions: reviewsOf(row).flatMap((r) => r.suggestions), drafts: draftsOf(row) });

/** Everything a plan is written from. Where the person is, the name and the estimates don't count. */
export const basisOf = (row: BootcampRow): string => canonicalHash({ answers: answersOf(row), edits: editsOf(row) });

/** A job as it is now: one that was cut off (a restart, a crash) counts as failed. */
export function jobNow<J extends JobState>(job: J, staleMs: number): J {
  const cutOff = job.status === "pending" && (job.startedAt === null || Date.now() - Date.parse(job.startedAt) > staleMs);
  return cutOff ? { ...job, status: "failed", error: "interrupted" } : job;
}
