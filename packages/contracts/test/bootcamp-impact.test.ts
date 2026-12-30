import { describe, expect, it } from "vitest";
import { calculatePlan, EMPTY_ADJUSTMENTS, type PlanAdjustments, type PlanImprovement, type PlanProblem, type ProblemFigures } from "../src/index.js";

const figures = (f: Partial<ProblemFigures> = {}): ProblemFigures => ({ times: 3, per: "week", minutes: 20, people: 2, ...f });
const problem = (id: string, f: ProblemFigures | null = figures(), rank: number | null = null): PlanProblem => ({ id, name: id, description: "", figures: f, rank });
const improvement = (id: string, problemId: string, change: Partial<PlanImprovement> = {}): PlanImprovement => ({
  id,
  problemId,
  title: id,
  change: "",
  risk: "",
  benefit: "",
  impact: 1,
  confidence: 80,
  effort: 2,
  reduction: { low: 20, high: 40, reason: "" },
  test: { text: "", days: 7 },
  ...change,
});
const plan = (problems: PlanProblem[], improvements: PlanImprovement[], adjustments: Partial<PlanAdjustments> = {}) => calculatePlan({ problems, improvements }, { ...EMPTY_ADJUSTMENTS, ...adjustments });

describe("hours lost per month", () => {
  it("are times a month × minutes × people ÷ 60, for figures per day, week and month", () => {
    const { problems } = plan([problem("day", figures({ per: "day" })), problem("week"), problem("month", figures({ per: "month" }))], []);
    // 3 × 21 × 20 × 2 ÷ 60, 3 × 52/12 × 20 × 2 ÷ 60, 3 × 20 × 2 ÷ 60
    expect(problems.map((p) => p.hours)).toEqual([42, expect.closeTo(8.667, 3), 2]);
    expect(problems[1]).toMatchObject({ timesPerMonth: 13, adjusted: false, missing: [] });
  });

  it("are unknown when a figure is missing, and say which one", () => {
    const { problems } = plan([problem("a", figures({ minutes: null, people: null })), problem("b", null)], []);
    expect(problems.map((p) => [p.hours, p.missing])).toEqual([
      [null, ["minutes", "people"]],
      [null, ["times", "minutes", "people"]],
    ]);
  });

  it("are zero, not unknown, when a figure is zero", () => {
    expect(plan([problem("a", figures({ times: 0 }))], []).problems[0]).toMatchObject({ hours: 0, missing: [] });
  });

  it("can be set by the person", () => {
    const { problems } = plan([problem("a", null), problem("b")], [], { problems: { a: { hours: 30 } } });
    expect(problems.map((p) => [p.problem.id, p.hours, p.adjusted])).toEqual([
      ["a", 30, true],
      ["b", expect.closeTo(8.667, 3), false],
    ]);
  });

  it("put the largest loss first, then unknown ones by what the person said hurts most", () => {
    const { problems } = plan([problem("none", null), problem("second", null, 2), problem("first", null, 1), problem("small", figures({ times: 1 })), problem("large")], []);
    expect(problems.map((p) => p.problem.id)).toEqual(["large", "small", "first", "second", "none"]);
  });
});

describe("savings", () => {
  it("are the hours lost × the reduction range", () => {
    const [i] = plan([problem("a", figures({ per: "day" }))], [improvement("x", "a")]).improvements;
    expect(i).toMatchObject({ low: 20, high: 40, saving: { low: expect.closeTo(8.4), high: expect.closeTo(16.8) }, money: null });
  });

  it("never count on more than 80%, whoever says so", () => {
    const promised = improvement("x", "a", { reduction: { low: 90, high: 100, reason: "" } });
    expect(plan([problem("a")], [promised]).improvements[0]).toMatchObject({ low: 80, high: 80 });
    expect(plan([problem("a")], [improvement("x", "a")], { improvements: { x: { high: 95 } } }).improvements[0]).toMatchObject({ low: 20, high: 80 });
  });

  it("keep the range in order when the person turns it around", () => {
    expect(plan([problem("a")], [improvement("x", "a")], { improvements: { x: { low: 60 } } }).improvements[0]).toMatchObject({ low: 40, high: 60 });
  });

  it("of several improvements to one problem never add up to more than its hours", () => {
    const strong = { reduction: { low: 40, high: 70, reason: "" } };
    const result = plan([problem("a", figures({ per: "day" })), problem("b", figures({ per: "month" }))], [improvement("x", "a", strong), improvement("y", "a", strong), improvement("z", "b", strong)]);
    expect(result.problems[0]?.saving).toEqual({ low: expect.closeTo(33.6), high: 42 });
    expect(result.total).toEqual({ low: expect.closeTo(33.6 + 0.8), high: expect.closeTo(42 + 1.4) });
  });

  it("are unknown while the hours are", () => {
    const result = plan([problem("a", null)], [improvement("x", "a")]);
    expect(result.improvements[0]?.saving).toBeNull();
    expect(result.problems[0]?.saving).toBeNull();
    expect(result.total).toBeNull();
  });

  it("are in money only when the cost of an hour is entered", () => {
    const day = problem("a", figures({ per: "day" }));
    expect(plan([day], [improvement("x", "a")]).totalMoney).toBeNull();
    const result = plan([day], [improvement("x", "a")], { costPerHour: 10 });
    expect(result.improvements[0]?.money).toEqual({ low: expect.closeTo(84), high: expect.closeTo(168) });
    expect(result.totalMoney).toEqual({ low: expect.closeTo(84), high: expect.closeTo(168) });
  });
});

describe("RICE", () => {
  it("is reach × impact × confidence ÷ effort, with its parts", () => {
    const [i] = plan([problem("a")], [improvement("x", "a", { impact: 2 })]).improvements;
    // Reach: 3 a week × 13 weeks × 2 people = 78.
    expect(i).toMatchObject({ reach: 78, impact: 2, confidence: 80, effort: 2, score: expect.closeTo(62.4) });
  });

  it("counts reach per quarter for days, weeks and months", () => {
    const reaches = (["day", "week", "month"] as const).map((per) => plan([problem("a", figures({ per }))], [improvement("x", "a")]).improvements[0]?.reach);
    expect(reaches).toEqual([378, 78, 18]);
  });

  it("trusts an estimate at most 50% while the figures behind it are missing", () => {
    const missing = problem("a", figures({ minutes: null }));
    expect(plan([missing], [improvement("x", "a", { confidence: 100 })]).improvements[0]).toMatchObject({ confidence: 50, confidenceCapped: true, reach: 78 });
    expect(plan([missing], [improvement("x", "a", { confidence: 100 })], { problems: { a: { hours: 5 } } }).improvements[0]).toMatchObject({ confidence: 100, confidenceCapped: false });
  });

  it("counts at least half a person-week of effort", () => {
    expect(plan([problem("a")], [improvement("x", "a", { effort: 0 })]).improvements[0]?.effort).toBe(0.5);
  });

  it("orders by score, then by saving, then as given; those without reach come last without a score", () => {
    const problems = [problem("a"), problem("b", figures({ minutes: 60 })), problem("c", null)];
    const result = plan(problems, [improvement("unknown", "c", { impact: 3 }), improvement("tie1", "a"), improvement("tie2", "a"), improvement("saves more", "b"), improvement("best", "a", { impact: 3 })]);
    expect(result.improvements.map((i) => i.improvement.id)).toEqual(["best", "saves more", "tie1", "tie2", "unknown"]);
    expect(result.improvements.at(-1)).toMatchObject({ reach: null, score: null });
  });

  it("follows the person's estimates", () => {
    const improvements = [improvement("x", "a", { impact: 2 }), improvement("y", "a")];
    const result = plan([problem("a")], improvements, { improvements: { y: { impact: 3, effort: 0.5, confidence: 100 } } });
    expect(result.improvements.map((i) => i.improvement.id)).toEqual(["y", "x"]);
    expect(result.improvements[0]).toMatchObject({ adjusted: true, impact: 3, effort: 0.5, confidence: 100 });
    expect(result.improvements[1]?.adjusted).toBe(false);
  });
});
