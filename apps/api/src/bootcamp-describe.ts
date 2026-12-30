import { answerTo, isQuestionId, QUESTION_IDS, questionOf, type BootcampAnswers, type BootcampLanguage, type BootcampMap, type FollowUp, type MapItem, type QuestionId } from "@platform/contracts";

/**
 * What the model is told about a bootcamp. Anything on the map is described from the map, so a
 * person's corrections there count; the other answers are given in their own words. Suggestions
 * nobody has checked are left out: they aren't facts.
 */

const joined = (...parts: readonly (string | null | undefined)[]) => parts.filter((p) => p !== null && p !== undefined && p !== "").join(". ");

/** The answers that aren't (only) items on the map, in words. */
export function answerTexts(answers: BootcampAnswers, language: BootcampLanguage, followUps: readonly FollowUp[] = []): { id: string; question: string; answer: string }[] {
  const chips = (a: { chips: string[]; text: string } | undefined) => joined(a?.chips.join(", "), a?.text);
  const q4 = answerTo(answers.q4);
  const q5 = answerTo(answers.q5);
  const q16 = answerTo(answers.q16);
  const q26 = answerTo(answers.q26);
  const texts: Partial<Record<QuestionId, string | undefined>> = {
    q1: answerTo(answers.q1)?.text,
    q2: chips(answerTo(answers.q2)),
    q3: answerTo(answers.q3)?.text,
    q4: joined(questionOf("q4").choices?.find((c) => c.id === q4?.choice)?.[language], q4?.text),
    q5: q5 && JSON.stringify(q5),
    q9: answerTo(answers.q9)?.text,
    q15: answerTo(answers.q15)?.text,
    q16: q16 && JSON.stringify({ process: q16.name, starts_with: q16.start, received_by: q16.receiver }),
    q17: answerTo(answers.q17)?.text,
    q18: answerTo(answers.q18)?.text,
    q25: chips(answerTo(answers.q25)),
    q26: q26 && JSON.stringify({ who: q26.text, hours_a_week: q26.hours }),
    q27: answerTo(answers.q27)?.text,
  };
  const core = QUESTION_IDS.map((id) => ({ id, question: questionOf(id).text[language], answer: texts[id] }));
  const extra = followUps.map(({ id, question }) => ({ id, question, answer: answerTo(answers.followUps?.[id])?.text }));
  return [...core, ...extra].flatMap(({ answer, ...rest }) => (answer === undefined || answer === "" ? [] : [{ ...rest, answer }]));
}

const MARKS = {
  waits: "work waits longest here",
  retyped: "the same information is typed in twice here",
  approval: "needs approval",
  duplicates: "has duplicates or several names",
} as const satisfies Record<MapItem["marks"][number], string>;

/** The ids an item's answers use: its own, and those of the items merged into it. */
export const answerIds = (item: MapItem) => [item.id, ...item.merged].map((id) => id.slice(id.indexOf(":") + 1));

const checkedNames = (rows: MapItem["fields"]) => rows.filter((r) => r.status !== "suggested").map((r) => r.name);

/** Without the questions that only have a draft. */
const checkedSources = (sources: readonly string[], answers: BootcampAnswers) => sources.filter((s) => !isQuestionId(s) || answers[s]?.state === "answered");

/** An item with only what is known about it. */
function describeItem(item: MapItem, answers: BootcampAnswers) {
  // Its own answers first, then those of the items merged into it.
  const own = answerIds(item);
  const effects = own.flatMap((id) => answerTo(answers.q22)?.effects.find((e) => e.problemId === id) ?? [])[0];
  const causes = own.flatMap((id) => answerTo(answers.q23)?.causes.find((c) => c.problemId === id) ?? [])[0];
  const facts = {
    people: item.people,
    written_down: checkedNames(item.fields),
    stages: checkedNames(item.stages),
    notes: item.marks.map((m) => (m === "approval" && item.approver !== "" ? `${MARKS[m]}: ${item.approver}` : MARKS[m])),
    what_happened: item.description,
    figures: item.figures && { times: item.figures.times, per: item.figures.per, minutes_each_time: item.figures.minutes, people_affected: item.figures.people },
    leads_to: joined(effects?.chips.join(", "), effects?.text),
    why_it_happens: causes?.why ?? "",
    already_tried: causes?.tried ?? "",
  };
  const known = Object.entries(facts).filter(([, v]) => v !== null && v !== "" && (!Array.isArray(v) || v.length > 0));
  return { id: item.id, kind: item.kind, name: item.name, sources: checkedSources(item.sources, answers), ...Object.fromEntries(known) };
}

/** The checked part of the map, with connections as sentences. */
export function mapFacts(map: BootcampMap, answers: BootcampAnswers) {
  const items = map.items.filter((i) => i.status !== "suggested");
  const name = new Map(items.map((i) => [i.id, i.name]));
  const connections = map.links.flatMap((l) => {
    const from = name.get(l.from);
    const to = name.get(l.to);
    return l.status === "suggested" || from === undefined || to === undefined ? [] : [{ connection: `${from} ${l.verb} ${to}`, sources: checkedSources(l.sources, answers) }];
  });
  return { items: items.map((i) => describeItem(i, answers)), connections };
}
