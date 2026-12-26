import type { ModelGateway } from "@platform/ai";
import {
  answerTo,
  calculatePlan,
  CONFIDENCE_STEPS,
  EMPTY_ADJUSTMENTS,
  IMPACT_STEPS,
  MAX_EFFORT,
  MAX_REDUCTION,
  MAX_TEST_DAYS,
  MIN_EFFORT,
  QUESTION_IDS,
  questionOf,
  type BootcampAnswers,
  type BootcampLanguage,
  type BootcampMap,
  type FollowUp,
  type PlanContent,
  type PlanImprovement,
  type PlanInsight,
  type PlanProblem,
} from "@platform/contracts";
import { z } from "zod";
import { hasInventedAmount, knownAmounts, longestDays, withoutInventedAmounts, withoutSentences, type KnownAmounts } from "./bootcamp-amounts.js";
import { answerIds, answerTexts, mapFacts } from "./bootcamp-describe.js";
import { askForJson, BootcampModelError, commonRules, modelList, modelNumber, modelText } from "./bootcamp-model.js";

/**
 * Writes the improvement plan. The model finds the insights and improvements and proposes the
 * estimates; code checks that each one rests on something the client said, removes amounts nobody
 * mentioned, and adds what comes straight from the answers. Numbers are calculated elsewhere
 * (`calculatePlan`), never by the model.
 */

export interface PlanInput {
  answers: BootcampAnswers;
  map: BootcampMap;
  language: BootcampLanguage;
  followUps?: readonly FollowUp[];
  /** Drafts nobody confirmed; the plan only names their questions. */
  drafts?: BootcampAnswers;
}

const ENOUGH = 3;
const MAX_INSIGHTS = 7;
const MAX_IMPROVEMENTS = 10;

const systemPrompt = (language: BootcampLanguage) => `You are an experienced operations consultant. A client has answered an interview about their business. From their answers you write the core of an improvement plan: what the answers show, and what to change first.

Insights (3 to 7):
- Each says something the client may not have noticed: a connection between answers, a cause behind several problems, a step everything waits for, the same data kept in two places. Don't just repeat an answer.
- "refs" lists the ids it rests on: question ids ("q9") or item ids ("problem:ab12") copied exactly from the data. An insight without a real ref is thrown away.

Improvements (3 to 10):
- Each solves one of the client's problems; "problem" is that problem's id. Go for the cause ("why_it_happens"), prefer simple changes to how people work over new software, and give the largest problems more than one option.
- Don't propose what was "already_tried" without saying what is different now. Respect what can't change (q25) and the time the lead has (q26).
- "title": what is done, in a few words. "change": who does what differently, 1 to 3 sentences. "risk": the main thing that can go wrong. "benefit": what gets better besides time.
- "impact": how much it helps each person it reaches: 0.25 (barely), 0.5, 1, 2 or 3 (very much). "confidence": 50, 80 or 100, how sure the answers make you. "effort": person-weeks of work, at least 0.5.
- "reduction_low" and "reduction_high": the part of the problem's lost time that would go away, in percent, at most 80. Be careful, not hopeful. "reduction_reason": why, in one sentence without numbers.
- "test": a first try with one team, customer or product, what is counted, and what shows that it works. "test_days": 1 to 14.

Outline: "d30", "d60" and "d90" each list 1 to 4 short steps for the first, second and third month. Start with the tests.

Rules:
- Never write amounts of time, money or percent in any text, unless the client gave that exact amount. Savings are calculated separately from the client's figures.${commonRules(language)}

The JSON object:
{"insights": [{"text": "", "refs": [""]}],
 "improvements": [{"title": "", "problem": "", "change": "", "risk": "", "benefit": "", "impact": 1, "confidence": 80, "effort": 1, "reduction_low": 10, "reduction_high": 30, "reduction_reason": "", "test": "", "test_days": 7}],
 "outline": {"d30": [""], "d60": [""], "d90": [""]}}`;

const AGAIN = `Your last answer had too little that could be used. Return at least ${ENOUGH} insights with refs copied exactly from the data and at least ${ENOUGH} improvements, each with a "problem" id from the data and every estimate filled in, and no amounts the client didn't give.`;

const WORDS = {
  en: {
    test: "Try the change with one team first, and compare with how it was before.",
    tryOut: "Try out: {title}",
    decide: "Decide from the results and introduce: {title}",
    extend: "Make it the normal way of working, and compare with the goal: {title}",
  },
  bg: {
    test: "Изпробвайте промяната първо с един екип и сравнете с положението преди това.",
    tryOut: "Изпробвайте: {title}",
    decide: "Преценете резултатите и въведете: {title}",
    extend: "Превърнете го в обичаен начин на работа и сравнете с целта: {title}",
  },
} as const satisfies Record<BootcampLanguage, Record<string, string>>;

// ---- Reading the model's answer ------------------------------------------------------------

const RawInsight = z.object({ text: modelText(700), refs: modelList(z.string()) });
const RawImprovement = z.object({
  title: modelText(160),
  problem: modelText(100),
  change: modelText(900),
  risk: modelText(400),
  benefit: modelText(400),
  impact: modelNumber,
  confidence: modelNumber,
  effort: modelNumber,
  reduction_low: modelNumber,
  reduction_high: modelNumber,
  reduction_reason: modelText(400),
  test: modelText(700),
  test_days: modelNumber,
});
const Steps = modelList(modelText(220)).optional().default([]);
const Outline = z.object({ d30: Steps, d60: Steps, d90: Steps });
const RawPlan = z.object({
  insights: modelList(RawInsight).optional().default([]),
  improvements: modelList(RawImprovement).optional().default([]),
  outline: z.unknown().transform((v) => Outline.safeParse(v).data ?? { d30: [], d60: [], d90: [] }),
});

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const nearest = <T extends number>(steps: readonly [T, ...T[]], n: number): T => steps.reduce((best, s) => (Math.abs(s - n) < Math.abs(best - n) ? s : best), steps[0]);
/** 0.8 and 80 both mean 80%. */
const asPercent = (n: number) => (n > 0 && n <= 1 ? n * 100 : n);
/** 0.2 to 0.5 means 20 to 50%, but 1 to 5 means 1 to 5%: both ends are read the same way. */
const reductionOf = (ends: readonly [number, number]) => {
  const parts = ends.every((n) => n <= 1) && ends.some((n) => !Number.isInteger(n));
  return ends.map((n) => Math.round(clamp(parts ? n * 100 : n, 0, MAX_REDUCTION)));
};
/** Rounded down when it isn't clear: 65% is not yet 80%. */
const confidenceOf = (n: number | null) => CONFIDENCE_STEPS.toReversed().find((s) => n !== null && asPercent(n) >= s - 10) ?? CONFIDENCE_STEPS[0];

/** Everything a plan may refer to: answered questions and checked items on the map. */
function referable({ answers, map, followUps = [] }: PlanInput): ReadonlyMap<string, string> {
  const extra = followUps.flatMap((f) => (answers.followUps?.[f.id]?.state === "answered" ? [f.id] : []));
  const ids = [...QUESTION_IDS.filter((q) => answers[q]?.state === "answered"), ...extra, ...map.items.filter((i) => i.status !== "suggested").map((i) => i.id)];
  return new Map(ids.map((id) => [id.toLowerCase(), id]));
}

function readInsights(raw: z.output<typeof RawPlan>["insights"], known: ReadonlyMap<string, string>, amounts: KnownAmounts): PlanInsight[] {
  return raw
    .flatMap(({ text, refs }) => {
      const real = refs.map((r) => known.get(r.trim().toLowerCase()));
      const found = [...new Set(real.filter((r) => r !== undefined))];
      return text === "" || found.length === 0 || real.includes(undefined) || hasInventedAmount(text, amounts) ? [] : [{ text, refs: found }];
    })
    .slice(0, MAX_INSIGHTS)
    .map((insight, i) => ({ id: `insight${i + 1}`, ...insight }));
}

function readImprovements(raw: z.output<typeof RawPlan>["improvements"], problems: readonly PlanProblem[], amounts: KnownAmounts, language: BootcampLanguage): PlanImprovement[] {
  const clean = (text: string) => withoutInventedAmounts(text, amounts);
  return raw
    .flatMap((r): Omit<PlanImprovement, "id">[] => {
      const wanted = r.problem.toLowerCase();
      const problem = problems.find((p) => p.id.toLowerCase() === wanted || p.id.toLowerCase() === `problem:${wanted}`);
      const change = clean(r.change);
      // A title that promises an amount is replaced by the start of the change.
      const title = clean(r.title) || (/^.*?[.!?](?=\s|$)/.exec(change)?.[0] ?? change);
      // Without the model's estimates there would be nothing to rank it by, and code doesn't guess.
      if (problem === undefined || title === "" || r.impact === null || r.effort === null || r.reduction_low === null || r.reduction_high === null) return [];
      const ends = reductionOf([r.reduction_low, r.reduction_high]);
      const days = clamp(Math.round(r.test_days ?? MAX_TEST_DAYS), 1, MAX_TEST_DAYS);
      return [
        {
          problemId: problem.id,
          title,
          change: change || title,
          risk: clean(r.risk),
          benefit: clean(r.benefit),
          impact: nearest(IMPACT_STEPS, r.impact),
          confidence: confidenceOf(r.confidence),
          effort: clamp(r.effort, MIN_EFFORT, MAX_EFFORT),
          reduction: { low: Math.min(...ends), high: Math.max(...ends), reason: clean(r.reduction_reason) },
          test: { text: withoutSentences(clean(r.test), (s) => longestDays(s) > MAX_TEST_DAYS) || WORDS[language].test, days },
        },
      ];
    })
    .slice(0, MAX_IMPROVEMENTS)
    .map((improvement, i) => ({ id: `improvement${i + 1}`, ...improvement }));
}

const aboutTitle = (words: string, title: string | undefined) => (title === undefined ? [] : [words.replace("{title}", () => title)]);

/** A month the model left empty is filled from the improvements that come first. */
function readOutline(raw: z.output<typeof RawPlan>["outline"], problems: PlanProblem[], improvements: PlanImprovement[], amounts: KnownAmounts, language: BootcampLanguage): PlanContent["outline"] {
  const [first, second = first] = calculatePlan({ problems, improvements }, EMPTY_ADJUSTMENTS).improvements.map((i) => i.improvement.title);
  const steps = (given: readonly string[], instead: string[]) => {
    const usable = given.filter((s) => s !== "" && !hasInventedAmount(s, amounts)).slice(0, 5);
    return usable.length > 0 ? usable : instead;
  };
  const words = WORDS[language];
  return { d30: steps(raw.d30, aboutTitle(words.tryOut, first)), d60: steps(raw.d60, aboutTitle(words.decide, first)), d90: steps(raw.d90, aboutTitle(words.extend, second)) };
}

// ---- What comes straight from the answers ---------------------------------------------------

function goalOf(answers: BootcampAnswers, language: BootcampLanguage): PlanContent["goal"] {
  const q4 = answerTo(answers.q4);
  const q5 = answerTo(answers.q5);
  const choice = questionOf("q4").choices?.find((c) => c.id === q4?.choice)?.[language];
  return {
    text: [choice, q4?.text].filter((v) => v !== undefined && v !== "").join(". "),
    measure: q5?.measure ?? "",
    now: q5?.now ?? "",
    target: q5?.target ?? "",
    success: answerTo(answers.q27)?.text ?? "",
  };
}

export function problemsOf({ answers, map }: Pick<PlanInput, "answers" | "map">): PlanProblem[] {
  const ranked = answerTo(answers.q24)?.problemIds ?? [];
  return map.items
    .filter((i) => i.kind === "problem" && i.status !== "suggested")
    .map((item) => {
      const own = answerIds(item);
      const rank = ranked.findIndex((id) => own.includes(id));
      const { id, name, description, figures } = item;
      return { id, name, description, figures, rank: rank < 0 ? null : rank + 1 };
    });
}

function unknownsOf({ answers, followUps = [], drafts = {} }: PlanInput): PlanContent["unknowns"] {
  const core = QUESTION_IDS.flatMap((source): PlanContent["unknowns"] => {
    const reason = answers[source]?.state ?? (drafts[source] === undefined ? "unanswered" : "draft");
    return reason === "answered" ? [] : [{ source, reason }];
  });
  const extra = followUps.flatMap(({ id, question }): PlanContent["unknowns"] => {
    const reason = answers.followUps?.[id]?.state ?? "unanswered";
    return reason === "answered" ? [] : [{ source: id, reason, question }];
  });
  return [...core, ...extra];
}

// ---- The plan --------------------------------------------------------------------------------

type Written = Pick<PlanContent, "insights" | "improvements" | "outline">;
/** How much of a full plan an answer gives; nothing without improvements. */
const worth = (p: Written | undefined) => (p === undefined || p.improvements.length === 0 ? 0 : Math.min(ENOUGH, p.insights.length) + Math.min(ENOUGH, p.improvements.length));

export async function writePlan(input: PlanInput & { model: ModelGateway }): Promise<PlanContent> {
  const { answers, language, followUps = [] } = input;
  const problems = problemsOf(input);
  const base = { goal: goalOf(answers, language), problems, unknowns: unknownsOf(input) };
  // Nothing to solve: the plan then says which questions to answer.
  if (problems.length === 0) return { ...base, insights: [], improvements: [], outline: { d30: [], d60: [], d90: [] }, short: true };

  const known = referable(input);
  const amounts = knownAmounts(answers);
  const system = systemPrompt(language);
  const data = { answers: answerTexts(answers, language, followUps), ...mapFacts(input.map, answers) };

  /** One try; undefined when a failure may be passed over. */
  const attempt = async (note: string | undefined, mayFail: (failure: BootcampModelError) => boolean): Promise<Written | undefined> => {
    try {
      const request = { model: input.model, system, data, schema: RawPlan };
      const raw = await askForJson(note === undefined ? request : { ...request, note });
      const improvements = readImprovements(raw.improvements, problems, amounts, language);
      return { insights: readInsights(raw.insights, known, amounts), improvements, outline: readOutline(raw.outline, problems, improvements, amounts, language) };
    } catch (error) {
      if (error instanceof BootcampModelError && mayFail(error)) return undefined;
      throw error;
    }
  };

  // Only an unusable answer is worth a second try right away; a model that is down or slow isn't.
  let best = await attempt(undefined, (f) => f.code === "unusable");
  if (worth(best) < ENOUGH * 2) {
    // The first answer may already be enough for a short plan, so a second one that fails doesn't lose it.
    const usable = worth(best) > 0;
    const second = await attempt(AGAIN, () => usable);
    if (worth(second) > worth(best)) best = second;
  }
  if (best === undefined || best.improvements.length === 0) throw new BootcampModelError("unusable");
  return { ...base, ...best, short: worth(best) < ENOUGH * 2 };
}
