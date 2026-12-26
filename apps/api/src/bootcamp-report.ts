import {
  calculatePlan,
  EMPTY_ADJUSTMENTS,
  isQuestionId,
  MAP_KINDS,
  MAX_CONFIDENCE_WITHOUT_FIGURES,
  numberOfQuestion,
  planMoney,
  planNumber,
  planRange,
  questionOf,
  type BootcampDetail,
  type BootcampLanguage,
  type CalculatedImprovement,
  type CalculatedPlan,
  type CalculatedProblem,
  type MapItem,
  type MapLink,
  type PlanContent,
  type PlanProblem,
  type Range,
} from "@platform/contracts";

/**
 * The map, the problems and the plan as one Markdown file, in the bootcamp's language. It has the
 * same parts, order and numbers as the page. Everything typed by people or written by the model is
 * escaped, so it can't change the file's structure.
 */

const EN = {
  made: "Bootcamp report, {date}",
  map: "Business map",
  emptyMap: "There is nothing on the map yet.",
  kinds: { entity: "Things", team: "Teams", system: "Tools", step: "Steps", problem: "Problems" },
  suggested: "suggested, not checked",
  people: "people: {n}",
  fields: "written down: {names}",
  stages: "stages: {names}",
  record: "kept in {name}",
  owner: "kept correct by {name}",
  marks: { waits: "work waits longest here", retyped: "the same information is typed in twice here", approval: "needs approval", duplicates: "has duplicates or several names" },
  connections: "Connections",
  sentence: "{fromCount} {from} {verb} {toCount} {to}",
  counts: { fromOne: "One", fromMany: "Many", one: "one", many: "many" },
  noPlan: "The plan isn't written yet.",
  outdated: "An answer or the map changed after this plan was written, on {date}.",
  written: "Plan written on {date}.",
  short: "The answers gave too little information for a full plan.",
  goal: "The goal",
  noGoal: "No goal was given.",
  measure: "Measured by",
  now: "Now",
  target: "Target",
  success: "In 90 days: {text}",
  insights: "What the answers show",
  from: "From: {names}",
  question: "Question {n}",
  problems: "Problems by hours lost",
  noProblems: "No problems were named.",
  hurts: "hurts most: no. {n}",
  hours: "{hours} hours a month",
  money: "{money} a month",
  times: { day: "{times} a day × 21 working days = {monthly} times a month", week: "{times} a week × 52 ÷ 12 = {monthly} times a month", month: "{monthly} times a month" },
  hoursSum: "{monthly}; × {minutes} min × people: {people} ÷ 60 = {hours} hours",
  ownHours: "The hours were set by hand.",
  notEnough: "Not enough data",
  missing: "Missing: {what}.",
  figures: { times: "how often", minutes: "minutes each time", people: "people affected" },
  improvements: "Improvements, the best first",
  total: "Expected saving of all together",
  assumption: "assumption",
  cost: "Cost of one hour: {money}",
  solves: "Solves",
  change: "What changes",
  benefit: "What else it brings",
  risk: "Main risk",
  test: "First test",
  days: "days: {n}",
  saving: "Saving",
  savingSum: "{hours} hours lost × {reduction} reduction = {saving}",
  why: "Why this much: {reason}",
  score: "Score",
  scoreSum: "reach {reach} (times a quarter × people) × impact {impact} × confidence {confidence}% ÷ effort {effort} person-weeks = {score}",
  noScore: "Not enough data to score it, so it comes after the others.",
  capped: "Confidence counts as {n}% at most until the figures are there.",
  outline: "The first 90 days",
  months: { d30: "Days 1–30", d60: "Days 31–60", d90: "Days 61–90" },
  unknowns: "What we still don't know",
  noUnknowns: "Every question was answered.",
  reasons: { skipped: "skipped", unknown: "“I don't know”", unanswered: "not answered", draft: "only a draft from the notes" },
};
const BG: typeof EN = {
  made: "Отчет от Bootcamp, {date}",
  map: "Карта на бизнеса",
  emptyMap: "На картата още няма нищо.",
  kinds: { entity: "Неща, с които се работи", team: "Екипи", system: "Инструменти", step: "Стъпки", problem: "Проблеми" },
  suggested: "предложено, непроверено",
  people: "хора: {n}",
  fields: "записва се: {names}",
  stages: "етапи: {names}",
  record: "пази се в {name}",
  owner: "за верността отговаря {name}",
  marks: { waits: "тук работата чака най-дълго", retyped: "тук една и съща информация се въвежда два пъти", approval: "изисква одобрение", duplicates: "има дубликати или няколко имена" },
  connections: "Връзки",
  sentence: "{fromCount} {from} {verb} {toCount} {to}",
  counts: { fromOne: "един", fromMany: "много", one: "един", many: "много" },
  noPlan: "Планът още не е написан.",
  outdated: "Отговор или картата са променени, след като планът е написан на {date}.",
  written: "Планът е написан на {date}.",
  short: "Отговорите дадоха малко информация за пълен план.",
  goal: "Целта",
  noGoal: "Не е посочена цел.",
  measure: "Измерва се с",
  now: "Сега",
  target: "Цел",
  success: "След 90 дни: {text}",
  insights: "Какво показват отговорите",
  from: "Източник: {names}",
  question: "Въпрос {n}",
  problems: "Проблеми по загубени часове",
  noProblems: "Не са посочени проблеми.",
  hurts: "боли най-много: № {n}",
  hours: "{hours} часа на месец",
  money: "{money} на месец",
  times: { day: "{times} на ден × 21 работни дни = {monthly} пъти на месец", week: "{times} на седмица × 52 ÷ 12 = {monthly} пъти на месец", month: "{monthly} пъти на месец" },
  hoursSum: "{monthly}; × {minutes} мин. × хора: {people} ÷ 60 = {hours} часа",
  ownHours: "Часовете са въведени на ръка.",
  notEnough: "Няма достатъчно данни",
  missing: "Липсва: {what}.",
  figures: { times: "колко често", minutes: "минути всеки път", people: "засегнати хора" },
  improvements: "Подобрения, най-доброто е първо",
  total: "Очаквана икономия от всички заедно",
  assumption: "предположение",
  cost: "Цена на един час: {money}",
  solves: "Решава",
  change: "Какво се променя",
  benefit: "Какво още носи",
  risk: "Основен риск",
  test: "Първи опит",
  days: "дни: {n}",
  saving: "Икономия",
  savingSum: "{hours} загубени часа × {reduction} намаление = {saving}",
  why: "Защо толкова: {reason}",
  score: "Оценка",
  scoreSum: "обхват {reach} (пъти на тримесечие × хора) × ефект {impact} × сигурност {confidence}% ÷ труд {effort} човекоседмици = {score}",
  noScore: "Няма достатъчно данни за оценка, затова е след останалите.",
  capped: "Сигурността се брои най-много за {n}%, докато няма числа.",
  outline: "Първите 90 дни",
  months: { d30: "Ден 1–30", d60: "Ден 31–60", d90: "Ден 61–90" },
  unknowns: "Какво още не знаем",
  noUnknowns: "На всички въпроси е отговорено.",
  reasons: { skipped: "пропуснат", unknown: "„Не знам“", unanswered: "без отговор", draft: "само чернова от бележките" },
};
const WORDS = { en: EN, bg: BG } as const satisfies Record<BootcampLanguage, typeof EN>;

const fill = (words: string, values: Record<string, string | number>) => words.replaceAll(/\{(\w+)\}/g, (all, key: string) => String(values[key] ?? all));

/** Typed text on one line, with everything Markdown or HTML would act on escaped. */
export const md = (text: string): string =>
  text
    .replaceAll(/\s+/g, " ")
    .trim()
    .replaceAll(/[\\`*_{}[\]<>#|~&$]/g, String.raw`\$&`)
    .replace(/^([-+=])/, String.raw`\$1`)
    .replace(/^(\d+)([.)])/, String.raw`$1\$2`);

const row = (label: string, text: string) => (text === "" ? [] : [`- **${label}**: ${text}`]);

type Words = typeof EN;
type ReportInput = Pick<BootcampDetail, "bootcamp" | "map" | "plan" | "reviews"> & {
  /** The problems as they are now, for a report without a plan. */
  problems: PlanProblem[];
};

class Report {
  private readonly w: Words;
  private readonly language: BootcampLanguage;
  private readonly lines: string[] = [];

  constructor(
    private readonly input: ReportInput,
    private readonly at: Date,
  ) {
    this.language = input.bootcamp.language;
    this.w = WORDS[this.language];
  }

  write(): string {
    const { bootcamp, plan, problems } = this.input;
    this.lines.push(`# ${md(bootcamp.name)}`, "", fill(this.w.made, { date: this.date(this.at) }));
    this.writeMap();
    if (plan.content === null) {
      this.writeProblems(calculatePlan({ problems, improvements: [] }, EMPTY_ADJUSTMENTS));
      this.lines.push("", `**${this.w.noPlan}**`);
    } else {
      this.writePlan(plan.content);
    }
    return `${this.lines.join("\n")}\n`;
  }

  private n = (v: number) => planNumber(v, this.language);
  private hours = (r: Range) => fill(this.w.hours, { hours: planRange(r, this.n) });
  private money = (r: Range) => fill(this.w.money, { money: planRange(r, (v) => planMoney(v, this.language)) });
  private date = (d: Date) => new Intl.DateTimeFormat(this.language === "bg" ? "bg-BG" : "en-GB", { dateStyle: "long", timeZone: "UTC" }).format(d);
  private section = (title: string) => this.lines.push("", `## ${title}`, "");
  private flag = (status: MapItem["status"]) => (status === "suggested" ? ` (${this.w.suggested})` : "");
  private name = (id: string | null) => md(this.input.map.items.find((i) => i.id === id)?.name ?? "");

  // ---- The map ---------------------------------------------------------------------------------

  private writeMap(): void {
    const { items, links } = this.input.map;
    this.section(this.w.map);
    if (items.length === 0) this.lines.push(this.w.emptyMap);
    for (const kind of MAP_KINDS) {
      const ofKind = items.filter((i) => i.kind === kind);
      if (ofKind.length > 0) this.lines.push(`### ${this.w.kinds[kind]}`, "", ...ofKind.map((i) => `- **${md(i.name)}**${this.flag(i.status)}${this.about(i)}`), "");
    }
    if (links.length > 0) this.lines.push(`### ${this.w.connections}`, "", ...links.map((l) => `- ${this.sentence(l)}${this.flag(l.status)}`));
  }

  private about(i: MapItem): string {
    const { w } = this;
    const names = (rows: MapItem["fields"], by: string) => rows.map((r) => `${md(r.name)}${this.flag(r.status)}`).join(by);
    const parts = [
      i.people === null ? "" : fill(w.people, { n: i.people }),
      i.fields.length === 0 ? "" : fill(w.fields, { names: names(i.fields, ", ") }),
      i.stages.length === 0 ? "" : fill(w.stages, { names: names(i.stages, " → ") }),
      i.systemId === null ? "" : fill(w.record, { name: this.name(i.systemId) }),
      i.teamId === null ? "" : fill(w.owner, { name: this.name(i.teamId) }),
      ...i.marks.map((m) => (m === "approval" && i.approver !== "" ? `${w.marks[m]} (${md(i.approver)})` : w.marks[m])),
      md(i.description),
    ].filter((p) => p !== "");
    return parts.length === 0 ? "" : `: ${parts.join("; ")}`;
  }

  private sentence(l: MapLink): string {
    const [from, verb, to] = [this.name(l.from), md(l.verb), this.name(l.to)];
    if (l.kind !== "relation") return `${from} ${verb} ${to}`;
    const { counts } = this.w;
    return fill(this.w.sentence, { fromCount: l.fromMany ? counts.fromMany : counts.fromOne, from, verb, toCount: l.toMany ? counts.many : counts.one, to });
  }

  // ---- The plan, in the page's order -----------------------------------------------------------

  private writePlan(content: PlanContent): void {
    const { w, lines } = this;
    const { plan } = this.input;
    const calculated = calculatePlan(content, plan.adjustments);
    const date = plan.writtenAt === null ? "" : this.date(new Date(plan.writtenAt));

    this.section(w.goal);
    this.writeGoal(content.goal);
    lines.push("", `_${fill(plan.outdated ? w.outdated : w.written, { date })}_`);
    if (content.short) lines.push("", `_${w.short}_`);
    if (content.insights.length > 0) {
      this.section(w.insights);
      for (const i of content.insights) lines.push(`- ${md(i.text)}`, `  - ${fill(w.from, { names: i.refs.map((ref) => this.reference(ref)).filter((r) => r !== "").join("; ") })}`);
    }
    this.writeProblems(calculated);
    if (calculated.improvements.length > 0) this.writeImprovements(calculated);
    if (content.problems.length > 0) {
      this.section(w.outline);
      for (const month of ["d30", "d60", "d90"] as const) lines.push(`### ${w.months[month]}`, "", ...content.outline[month].map((step) => `- ${md(step)}`), "");
    }
    this.section(w.unknowns);
    if (content.unknowns.length === 0) lines.push(w.noUnknowns);
    for (const u of content.unknowns) lines.push(`- ${isQuestionId(u.source) ? `${this.reference(u.source)}: ${questionOf(u.source).text[this.language]}` : md(u.question ?? "")} (${w.reasons[u.reason]})`);
  }

  private writeGoal(goal: PlanContent["goal"]): void {
    const { w, lines } = this;
    const rows = [[w.measure, goal.measure], [w.now, goal.now], [w.target, goal.target]].flatMap(([label = "", value = ""]) => (value === "" ? [] : [`- ${label}: ${md(value)}`]));
    if (goal.text !== "") lines.push(`**${md(goal.text)}**`, "");
    if (rows.length > 0) lines.push(...rows, "");
    if (goal.success !== "") lines.push(fill(w.success, { text: md(goal.success) }));
    if (goal.text === "" && goal.success === "" && rows.length === 0) lines.push(w.noGoal);
  }

  /** The answer or item behind an insight; empty when the item is gone. */
  private reference(id: string): string {
    if (isQuestionId(id)) return fill(this.w.question, { n: numberOfQuestion(id) });
    const followUp = this.input.reviews.flatMap((r) => r.followUps).find((f) => f.id === id);
    return followUp === undefined ? this.name(id) : md(followUp.question);
  }

  private writeProblems({ problems }: CalculatedPlan): void {
    this.section(this.w.problems);
    if (problems.length === 0) this.lines.push(this.w.noProblems);
    problems.forEach((p, i) => {
      const rank = p.problem.rank === null ? "" : ` (${fill(this.w.hurts, { n: p.problem.rank })})`;
      this.lines.push(`${i + 1}. **${md(p.problem.name)}**: ${p.hours === null ? this.w.notEnough : this.hours({ low: p.hours, high: p.hours })}${rank}`, `   - ${this.sumOf(p)}`);
    });
  }

  private sumOf({ problem: { figures }, hours, adjusted, timesPerMonth, missing }: CalculatedProblem): string {
    const { w, n } = this;
    if (adjusted) return w.ownHours;
    if (figures === null || figures.times === null || figures.minutes === null || figures.people === null || hours === null || timesPerMonth === null) return fill(w.missing, { what: missing.map((m) => w.figures[m]).join(", ") });
    const monthly = fill(w.times[figures.per], { times: n(figures.times), monthly: n(timesPerMonth) });
    return fill(w.hoursSum, { monthly, minutes: n(figures.minutes), people: n(figures.people), hours: n(hours) });
  }

  private writeImprovements({ improvements, problems, total, totalMoney }: CalculatedPlan): void {
    const { w, lines } = this;
    const { costPerHour } = this.input.plan.adjustments;
    this.section(w.improvements);
    lines.push(`${w.total} (${w.assumption}): **${total === null ? w.notEnough : this.hours(total)}${totalMoney === null ? "" : ` · ${this.money(totalMoney)}`}**`);
    if (costPerHour !== null) lines.push("", fill(w.cost, { money: planMoney(costPerHour, this.language) }));
    improvements.forEach((i, at) => this.writeImprovement(i, at + 1, problems.find((p) => p.problem.id === i.improvement.problemId)));
  }

  private writeImprovement(i: CalculatedImprovement, place: number, problem: CalculatedProblem | undefined): void {
    const { w, n } = this;
    const { title, change, benefit, risk, test, reduction } = i.improvement;
    const hours = problem?.hours ?? null;
    const saving = i.saving === null || hours === null ? w.notEnough : fill(w.savingSum, { hours: n(hours), reduction: `${n(i.low)}–${n(i.high)}%`, saving: this.hours(i.saving) });
    const score = i.score === null || i.reach === null ? w.noScore : fill(w.scoreSum, { reach: n(i.reach), impact: i.impact, confidence: i.confidence, effort: n(i.effort), score: n(i.score) });
    this.lines.push(
      "",
      `### ${place}. ${md(title)}`,
      "",
      ...row(w.solves, md(problem?.problem.name ?? "")),
      ...row(w.change, md(change)),
      ...row(w.benefit, md(benefit)),
      ...row(w.risk, md(risk)),
      ...row(w.test, `${md(test.text)} (${fill(w.days, { n: test.days })})`),
      ...row(`${w.saving} (${w.assumption})`, `${saving}${i.money === null ? "" : ` · ${this.money(i.money)}`}${reduction.reason === "" ? "" : `. ${fill(w.why, { reason: md(reduction.reason) })}`}`),
      ...row(w.score, `${score}${i.confidenceCapped ? ` ${fill(w.capped, { n: MAX_CONFIDENCE_WITHOUT_FIGURES })}` : ""}`),
    );
  }
}

export const bootcampReport = (input: ReportInput, at: Date): string => new Report(input, at).write();
