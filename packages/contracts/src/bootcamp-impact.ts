import type { FrequencyUnit, ProblemFigures } from "./bootcamp-answers.js";
import { MAX_EFFORT, MIN_EFFORT, type PlanAdjustments, type PlanContent, type PlanImprovement, type PlanProblem } from "./bootcamp-plan.js";

/**
 * All of the plan's arithmetic, used by the API, the page and the report. Every result carries the
 * parts it was made from, so people can see how it was calculated. Nothing is rounded here.
 */

/** Working days, weeks and months in a month. A quarter is three of these months. */
export const TIMES_PER_MONTH = { day: 21, week: 52 / 12, month: 1 } as const satisfies Record<FrequencyUnit, number>;
/** No improvement is expected to remove more than this part of a problem. */
export const MAX_REDUCTION = 80;
/** How sure an estimate can be while the figures behind it are missing. */
export const MAX_CONFIDENCE_WITHOUT_FIGURES = 50;

export interface Range {
  low: number;
  high: number;
}
export type MissingFigure = "times" | "minutes" | "people";

export interface CalculatedProblem {
  problem: PlanProblem;
  /** Hours lost a month; null when a figure is missing. */
  hours: number | null;
  /** The person set the hours. */
  adjusted: boolean;
  timesPerMonth: number | null;
  missing: MissingFigure[];
  /** What all its improvements save together, never more than its hours. */
  saving: Range | null;
}

export interface CalculatedImprovement {
  improvement: PlanImprovement;
  /** The person changed one of its estimates. */
  adjusted: boolean;
  /** The reduction in percent. */
  low: number;
  high: number;
  impact: number;
  confidence: number;
  /** Confidence was lowered because figures are missing. */
  confidenceCapped: boolean;
  effort: number;
  /** Times a quarter × people; null when a figure is missing. */
  reach: number | null;
  score: number | null;
  /** Hours a month. */
  saving: Range | null;
  money: Range | null;
}

export interface CalculatedPlan {
  /** The largest loss first; unknown ones last, by what the person said hurts most. */
  problems: CalculatedProblem[];
  /** In RICE order; those without reach last. */
  improvements: CalculatedImprovement[];
  total: Range | null;
  totalMoney: Range | null;
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const times = (r: Range, by: number): Range => ({ low: r.low * by, high: r.high * by });
const sum = (ranges: readonly Range[]): Range => ranges.reduce((a, b) => ({ low: a.low + b.low, high: a.high + b.high }), { low: 0, high: 0 });

const missingFigures = (f: ProblemFigures | null): MissingFigure[] => (["times", "minutes", "people"] as const).filter((key) => (f?.[key] ?? null) === null);
const perMonth = (f: ProblemFigures | null): number | null => (f === null || f.times === null ? null : f.times * TIMES_PER_MONTH[f.per]);

/** Times a month × minutes each time × people ÷ 60. */
function hoursLost(f: ProblemFigures | null): number | null {
  const monthly = perMonth(f);
  return f === null || monthly === null || f.minutes === null || f.people === null ? null : (monthly * f.minutes * f.people) / 60;
}

function calculateImprovement(improvement: PlanImprovement, problem: PlanProblem | undefined, hours: number | null, adjustments: PlanAdjustments): CalculatedImprovement {
  const own = adjustments.improvements[improvement.id] ?? {};
  const ends = [own.low ?? improvement.reduction.low, own.high ?? improvement.reduction.high].map((n) => clamp(n, 0, MAX_REDUCTION));
  const low = Math.min(...ends);
  const high = Math.max(...ends);
  const wanted = own.confidence ?? improvement.confidence;
  const confidence = hours === null ? Math.min(wanted, MAX_CONFIDENCE_WITHOUT_FIGURES) : wanted;
  const effort = clamp(own.effort ?? improvement.effort, MIN_EFFORT, MAX_EFFORT);
  const impact = own.impact ?? improvement.impact;
  const monthly = perMonth(problem?.figures ?? null);
  const people = problem?.figures?.people ?? null;
  const reach = monthly === null || people === null ? null : Math.round(monthly * 3 * people * 1000) / 1000;
  const saving = hours === null ? null : { low: (hours * low) / 100, high: (hours * high) / 100 };
  return {
    improvement,
    adjusted: Object.values(own).some((v) => v !== undefined),
    low,
    high,
    impact,
    confidence,
    confidenceCapped: confidence < wanted,
    effort,
    reach,
    score: reach === null ? null : (reach * impact * (confidence / 100)) / effort,
    saving,
    money: saving === null || adjustments.costPerHour === null ? null : times(saving, adjustments.costPerHour),
  };
}

export function calculatePlan(plan: Pick<PlanContent, "problems" | "improvements">, adjustments: PlanAdjustments): CalculatedPlan {
  const hoursOf = new Map(plan.problems.map((p) => [p.id, adjustments.problems[p.id]?.hours ?? hoursLost(p.figures)]));
  const improvements = plan.improvements
    .map((i) =>
      calculateImprovement(
        i,
        plan.problems.find((p) => p.id === i.problemId),
        hoursOf.get(i.problemId) ?? null,
        adjustments,
      ),
    )
    // Sorting keeps the given order of equals.
    .toSorted((a, b) => (b.score ?? -1) - (a.score ?? -1) || (b.saving?.high ?? -1) - (a.saving?.high ?? -1));

  const problems = plan.problems
    .map((problem): CalculatedProblem => {
      const hours = hoursOf.get(problem.id) ?? null;
      const together = sum(improvements.flatMap((i) => (i.improvement.problemId === problem.id && i.saving !== null ? [i.saving] : [])));
      return {
        problem,
        hours,
        adjusted: adjustments.problems[problem.id]?.hours !== undefined,
        timesPerMonth: perMonth(problem.figures),
        missing: missingFigures(problem.figures),
        saving: hours === null ? null : { low: Math.min(hours, together.low), high: Math.min(hours, together.high) },
      };
    })
    .toSorted((a, b) => (b.hours ?? -1) - (a.hours ?? -1) || (a.problem.rank ?? Infinity) - (b.problem.rank ?? Infinity) || 0);

  const known = problems.flatMap((p) => (p.saving === null ? [] : [p.saving]));
  const total = known.length === 0 ? null : sum(known);
  return { problems, improvements, total, totalMoney: total === null || adjustments.costPerHour === null ? null : times(total, adjustments.costPerHour) };
}
