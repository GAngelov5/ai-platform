import { z } from "zod";
import { ProblemFiguresSchema } from "./bootcamp-answers.js";
import { BootcampJobStatusSchema, BootcampRevisionSchema } from "./bootcamp-base.js";

/**
 * The improvement plan. The model writes the words and proposes estimates; what comes straight from
 * the answers (the goal, the problems and their figures, what is unknown) is put in by code, and
 * every number is calculated by bootcamp-impact.ts from the figures and the estimates.
 */

/** RICE's steps for how much an improvement helps, and how sure we are (percent). */
export const IMPACT_STEPS = [0.25, 0.5, 1, 2, 3] as const;
export const CONFIDENCE_STEPS = [50, 80, 100] as const;
export const MIN_EFFORT = 0.5;
export const MAX_EFFORT = 520;
export const MAX_TEST_DAYS = 14;

const ImpactSchema = z.literal(IMPACT_STEPS);
const ConfidenceSchema = z.literal(CONFIDENCE_STEPS);

export const PlanInsightSchema = z.strictObject({
  id: z.string(),
  text: z.string(),
  /** The answers ("q9") and map items ("entity:abc") behind it. */
  refs: z.array(z.string()),
});
export type PlanInsight = z.infer<typeof PlanInsightSchema>;

/** A problem as it was when the plan was written; `rank` is its place in question 24. */
export const PlanProblemSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  figures: ProblemFiguresSchema.nullable(),
  rank: z.number().int().nullable(),
});
export type PlanProblem = z.infer<typeof PlanProblemSchema>;

export const PlanImprovementSchema = z.strictObject({
  id: z.string(),
  problemId: z.string(),
  title: z.string(),
  change: z.string(),
  risk: z.string(),
  /** Benefits that aren't time, in words. */
  benefit: z.string(),
  impact: ImpactSchema,
  confidence: ConfidenceSchema,
  /** Person-weeks. */
  effort: z.number(),
  /** The expected reduction of the hours lost, in percent. */
  reduction: z.strictObject({ low: z.number(), high: z.number(), reason: z.string() }),
  test: z.strictObject({ text: z.string(), days: z.number().int() }),
});
export type PlanImprovement = z.infer<typeof PlanImprovementSchema>;

/** Why something is unknown: skipped, "I don't know", never asked, or only a draft from the notes. */
export const UNKNOWN_REASONS = ["skipped", "unknown", "unanswered", "draft"] as const;
export type UnknownReason = (typeof UNKNOWN_REASONS)[number];

export const PlanContentSchema = z.strictObject({
  /** `success` is question 27: what would be different, in the person's own words. */
  goal: z.strictObject({ text: z.string(), measure: z.string(), now: z.string(), target: z.string(), success: z.string() }),
  insights: z.array(PlanInsightSchema),
  problems: z.array(PlanProblemSchema),
  improvements: z.array(PlanImprovementSchema),
  outline: z.strictObject({ d30: z.array(z.string()), d60: z.array(z.string()), d90: z.array(z.string()) }),
  /** `source` is a question or a follow-up; `question` is a follow-up's text. */
  unknowns: z.array(z.strictObject({ source: z.string(), reason: z.enum(UNKNOWN_REASONS), question: z.string().optional() })),
  /** Fewer insights or improvements than a plan should have: the answers gave too little to work with. */
  short: z.boolean(),
});
export type PlanContent = z.infer<typeof PlanContentSchema>;

const estimate = (max: number) => z.number().min(0).max(max);
const byId = <S extends z.ZodType>(value: S) => z.record(z.string().max(100), value).refine((v) => Object.keys(v).length <= 20, "too many");

/** What the person changed in the plan's estimates. The model isn't asked again. */
export const PlanAdjustmentsSchema = z.strictObject({
  problems: byId(z.strictObject({ hours: estimate(1_000_000).optional() })),
  improvements: byId(z.strictObject({ low: estimate(100).optional(), high: estimate(100).optional(), confidence: ConfidenceSchema.optional(), effort: estimate(MAX_EFFORT).optional(), impact: ImpactSchema.optional() })),
  costPerHour: estimate(100_000).nullable(),
});
export type PlanAdjustments = z.infer<typeof PlanAdjustmentsSchema>;
export const EMPTY_ADJUSTMENTS: PlanAdjustments = { problems: {}, improvements: {}, costPerHour: null };

/** Why a job of the model failed: the development model can't do it, it took too long, didn't answer, answered nonsense, was cut off by a restart, or the person has too many jobs at once. */
export const BOOTCAMP_JOB_ERRORS = ["fake_model", "timeout", "unavailable", "unusable", "interrupted", "busy"] as const;
export const BootcampJobErrorSchema = z.enum(BOOTCAMP_JOB_ERRORS);
export type BootcampJobError = z.infer<typeof BootcampJobErrorSchema>;

export const PlanViewSchema = z.strictObject({
  status: BootcampJobStatusSchema,
  error: BootcampJobErrorSchema.nullable(),
  /** The newest finished plan; also there while it is being written again, and after that failed. */
  content: PlanContentSchema.nullable(),
  adjustments: PlanAdjustmentsSchema,
  writtenAt: z.string().nullable(),
  /** An answer or the map changed after it was written. */
  outdated: z.boolean(),
});
export type PlanView = z.infer<typeof PlanViewSchema>;

/** `writtenAt` says which plan the estimates belong to: writing it again doesn't change the revision, but gives other improvements the same ids. */
export const AdjustPlanRequestSchema = z.strictObject({ revision: BootcampRevisionSchema, writtenAt: z.string().max(40), adjustments: PlanAdjustmentsSchema });
export type AdjustPlanRequest = z.infer<typeof AdjustPlanRequestSchema>;
