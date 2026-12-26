import { createHash } from "node:crypto";
import type { ModelGateway } from "@platform/ai";
import {
  answerTo,
  BOOTCAMP_QUESTIONS,
  isEmptyAnswer,
  MAX_THINGS_IN_DETAIL,
  QUESTION_IDS,
  questionOf,
  withAnswer,
  type AnyAnswerValue,
  type BootcampAnswers,
  type BootcampLanguage,
  type QuestionId,
} from "@platform/contracts";
import { z } from "zod";
import { sameName } from "./bootcamp-analysis.js";
import { askForJson, commonRules, modelList, modelText } from "./bootcamp-model.js";


/**
 * Draft answers for stages 1 to 4, written by the model from notes. A draft is kept with names, as
 * the model gave it, and is turned into an answer each time it is read: so it refers to the teams and
 * things as the client has confirmed them by then. Problems and figures always come from the client.
 */

const DRAFTED = BOOTCAMP_QUESTIONS.filter((q) => q.stage <= 4).map((q) => q.id);
const isDrafted = (id: QuestionId) => DRAFTED.includes(id);

// ---- Reading the model's answer ------------------------------------------------------------

const name = modelText(80);
const text = modelText(1000);
const names = modelList(name).transform((all) => all.filter((n) => n !== ""));
const flag = z.unknown().transform((v) => v === true);
const people = z.unknown().transform((v) => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 100_000 ? v : null));

/** What a draft can hold; each question uses some of it, the rest stays empty. */
const Parts = z.object({
  text: text.optional(),
  chips: names.optional(),
  choice: name.optional(),
  measure: text.optional(),
  now: name.optional(),
  target: name.optional(),
  teams: modelList(z.object({ name, people })).optional(),
  items: names.optional(),
  uses: modelList(z.object({ team: name, tool: name })).optional(),
  records: modelList(z.object({ thing: name, tool: name.optional(), team: name.optional() })).optional(),
  details: modelList(z.object({ thing: name, names })).optional(),
  links: modelList(z.object({ from: name, verb: modelText(60), to: name, from_many: flag, to_many: flag })).optional(),
  name: name.optional(),
  start: modelText(280).optional(),
  receiver: modelText(280).optional(),
  steps: modelList(z.object({ name: modelText(110), team: name.optional(), thing: name.optional() })).optional(),
  step: modelText(110).optional(),
  approvals: modelList(z.object({ step: modelText(110), who: name })).optional(),
});
type Parts = z.infer<typeof Parts>;

export const DraftSchema = z.object({ question: z.enum(QUESTION_IDS), quote: z.string(), parts: Parts });
export type Draft = z.infer<typeof DraftSchema>;

const RawDrafts = z.object({
  answers: modelList(Parts.extend({ question: z.string().transform((v) => v.trim().toLowerCase()).pipe(z.enum(QUESTION_IDS)), quote: modelText(600) }))
    .optional()
    .default([]),
});

// ---- What the notes support -----------------------------------------------------------------

/** Without spaces, and with one kind of quotation mark and dash. */
const squeezed = (v: string) =>
  v
    .replaceAll(/[“”„«»]/g, '"')
    .replaceAll(/[‘’]/g, "'")
    .replaceAll(/[–—]/g, "-")
    .replaceAll(/\s+/g, "")
    .toLowerCase();
/** Shorter ones would be found in any notes. */
const MIN_QUOTE = 5;
const numbersIn = (v: string) => v.match(/\d+(?:[.,]\d+)*/g) ?? [];

/** The model's drafts, without those whose quote isn't in the notes, and without numbers that aren't there. */
function supported(raw: z.output<typeof RawDrafts>, notes: string): Draft[] {
  const all = squeezed(notes);
  const numbers = new Set(numbersIn(notes));
  const invented = (v: string) => numbersIn(v).some((n) => !numbers.has(n));
  const clean = (parts: Parts) =>
    Parts.safeParse(
      JSON.parse(JSON.stringify(parts), (_key, v: unknown) => {
        if (typeof v === "string") return invented(v) ? "" : v;
        return typeof v === "number" && !numbers.has(String(v)) ? null : v;
      }),
    ).data;
  const drafts = new Map<QuestionId, Draft>();
  for (const { question, quote, ...parts } of raw.answers) {
    // A quote that was cut is compared without the "…" it ends with.
    const wanted = squeezed(quote.replace(/(?:…|\.\.\.)$/, "")).replaceAll(/^"|"$/g, "");
    const checked = clean(parts);
    if (!isDrafted(question) || drafts.has(question) || wanted.length < MIN_QUOTE || !all.includes(wanted) || checked === undefined) continue;
    drafts.set(question, { question, quote, parts: checked });
  }
  return [...drafts.values()];
}

// ---- From names to an answer ----------------------------------------------------------------

/** The same name always gets the same id, so a draft keeps its ids each time it is read. */
const idOf = (...of: string[]) => `d-${createHash("sha256").update(JSON.stringify(of.map(sameName))).digest("hex").slice(0, 10)}`;
interface Named {
  id: string;
  name: string;
}
/** Each name once, with its id. */
function named(all: readonly string[]): Named[] {
  const found = new Map<string, Named>();
  for (const n of all) if (n !== "" && !found.has(idOf(n))) found.set(idOf(n), { id: idOf(n), name: n });
  return [...found.values()];
}
/** The id of the thing a draft means: it may have been renamed since, but then it still has the draft's id. */
const finder = (known: readonly Named[]) => (wanted: string | undefined) => (wanted === undefined || wanted === "" ? null : (known.find((k) => sameName(k.name) === sameName(wanted)) ?? known.find((k) => k.id === idOf(wanted)))?.id ?? null);
const unique = <T>(all: readonly T[]) => [...new Map(all.map((x) => [JSON.stringify(x), x])).values()];
const firstOfEach = <T>(all: readonly T[], key: (x: T) => string) => all.filter((x, i) => all.findIndex((y) => key(y) === key(x)) === i);

/** `so far` holds the client's answers and the drafts of the questions before this one. */
function valueOf(question: QuestionId, p: Parts, soFar: BootcampAnswers): AnyAnswerValue | undefined {
  const team = finder(answerTo(soFar.q6)?.teams ?? []);
  const tool = finder(answerTo(soFar.q7)?.items ?? []);
  const thing = finder(answerTo(soFar.q10)?.items ?? []);
  const step = finder(answerTo(soFar.q16)?.steps ?? []);
  const words = p.text ?? "";
  /** Fields or stages: rows about a thing that is known. */
  const perThing = () =>
    firstOfEach(
      (p.details ?? []).flatMap((d) => {
        const thingId = thing(d.thing);
        return thingId === null ? [] : [{ thingId, names: named(d.names).slice(0, 15) }];
      }),
      (r) => r.thingId,
    ).slice(0, MAX_THINGS_IN_DETAIL);
  switch (question) {
    case "q1":
    case "q3":
    case "q9":
      return { text: words };
    case "q2":
      return { chips: (p.chips ?? []).filter((c) => c.length <= 60).slice(0, 20), text: words };
    case "q4":
      return { choice: questionOf("q4").choices?.find((c) => c.id === p.choice)?.id ?? null, text: words };
    case "q5":
      return { measure: (p.measure ?? "").slice(0, 300), now: p.now ?? "", target: p.target ?? "" };
    case "q6":
      return { teams: named((p.teams ?? []).map((x) => x.name)).slice(0, 30).map((t) => ({ ...t, people: p.teams?.find((x) => idOf(x.name) === t.id)?.people ?? null })) };
    case "q7":
    case "q10":
      return { items: named(p.items ?? []).slice(0, 40) };
    case "q8":
      return {
        uses: unique(
          (p.uses ?? []).flatMap((u) => {
            const [teamId, systemId] = [team(u.team), tool(u.tool)];
            return teamId === null || systemId === null ? [] : [{ teamId, systemId }];
          }),
        ).slice(0, 400),
      };
    case "q11":
      return {
        records: firstOfEach(
          (p.records ?? []).flatMap((r) => {
            const thingId = thing(r.thing);
            return thingId === null ? [] : [{ thingId, systemId: tool(r.tool), teamId: team(r.team) }];
          }),
          (r) => r.thingId,
        ).slice(0, MAX_THINGS_IN_DETAIL),
      };
    case "q12":
      return { fields: perThing().map((r) => ({ thingId: r.thingId, fields: r.names })) };
    case "q13":
      return { stages: perThing().map((r) => ({ thingId: r.thingId, stages: r.names })) };
    case "q14":
      return {
        links: firstOfEach(
          (p.links ?? []).flatMap((l) => {
            const [fromId, toId] = [thing(l.from), thing(l.to)];
            return fromId === null || toId === null || l.verb === "" ? [] : [{ id: idOf(l.from, l.verb, l.to), fromId, fromMany: l.from_many, verb: l.verb, toId, toMany: l.to_many }];
          }),
          (l) => l.id,
        ).slice(0, 60),
      };
    case "q15":
      return { thingIds: unique((p.items ?? []).flatMap((n) => thing(n) ?? [])), text: words };
    case "q16": {
      const steps = named((p.steps ?? []).map((s) => s.name)).slice(0, 30);
      return {
        name: p.name ?? "",
        start: p.start ?? "",
        steps: steps.map((s) => {
          const of = p.steps?.find((x) => idOf(x.name) === s.id);
          return { ...s, teamId: team(of?.team), thingId: thing(of?.thing) };
        }),
        receiver: p.receiver ?? "",
      };
    }
    case "q17":
      return { stepId: step(p.step), text: words };
    case "q18":
      return { stepIds: unique((p.items ?? []).flatMap((n) => step(n) ?? [])), text: words };
    case "q19":
      return {
        approvals: firstOfEach(
          (p.approvals ?? []).flatMap((a) => {
            const stepId = step(a.step);
            return stepId === null ? [] : [{ stepId, who: a.who }];
          }),
          (a) => a.stepId,
        ),
      };
    default:
      return undefined;
  }
}

/** The drafts as answers, for the questions the client hasn't answered, skipped or marked as unknown. */
export function draftAnswers(drafts: readonly Draft[], answers: BootcampAnswers): BootcampAnswers {
  let open: BootcampAnswers = {};
  let soFar = answers;
  for (const id of DRAFTED) {
    const draft = drafts.find((d) => d.question === id);
    if (draft === undefined || answers[id] !== undefined) continue;
    const value = valueOf(id, draft.parts, soFar);
    if (value === undefined) continue;
    try {
      const next = withAnswer(open, id, "answered", value);
      const read = answerTo<AnyAnswerValue>(next[id]);
      if (read === undefined || isEmptyAnswer(read)) continue;
      open = next;
      soFar = withAnswer(soFar, id, "answered", value);
    } catch {
      // It doesn't fit the question: there is no draft then.
    }
  }
  return open;
}

// ---- Asking the model -------------------------------------------------------------------------

const SHAPES = {
  q1: '{"text": ""}',
  q2: '{"chips": ["one way each, 1 to 4 words"], "text": ""}',
  q3: '{"text": ""}',
  q4: '{"choice": "sales, costs, speed, quality, customers, workload or other", "text": ""}',
  q5: '{"measure": "", "now": "", "target": ""}',
  q6: '{"teams": [{"name": "", "people": null}]}',
  q7: '{"items": ["one tool each"]}',
  q8: '{"uses": [{"team": "", "tool": ""}]}',
  q9: '{"text": ""}',
  q10: '{"items": ["one thing each, singular"]}',
  q11: '{"records": [{"thing": "", "tool": "", "team": ""}]}',
  q12: '{"details": [{"thing": "", "names": ["one field each"]}]}',
  q13: '{"details": [{"thing": "", "names": ["the stages in order"]}]}',
  q14: '{"links": [{"from": "a thing", "verb": "", "to": "a thing", "from_many": false, "to_many": true}]}',
  q15: '{"items": ["things with duplicates"], "text": ""}',
  q16: '{"name": "", "start": "", "steps": [{"name": "", "team": "", "thing": ""}], "receiver": ""}',
  q17: '{"step": "", "text": ""}',
  q18: '{"items": ["steps"], "text": ""}',
  q19: '{"approvals": [{"step": "", "who": ""}]}',
} as const satisfies Partial<Record<QuestionId, string>>;

const systemPrompt = (language: BootcampLanguage) => `You prepare an interview with a client about their business. From an analyst's notes ("notes") you draft answers to the interview's questions, so that the client only has to check them.

- Draft an answer only where the notes really answer the question. Leave the others out: an empty answer is better than a guess, and most notes answer only a few questions.
- "quote" is the part of the notes the draft rests on, copied word for word, at most 300 characters. A draft whose quote isn't in the notes is thrown away.
- Use the names in "known" where they fit. Teams, tools, things and steps are named the same way in every draft. A question about teams, tools, things or steps can only use names that are known or that you draft in questions q6, q7, q10 and q16.
- "people" and every other number must be in the notes; otherwise leave it null or out.
- Don't draft problems, complaints or how much time they cost: the client tells those.${commonRules(language)}

The JSON object has one entry for each drafted question, with "question", "quote" and the fields shown for that question under "fields":
{"answers": [{"question": "q1", "quote": "", "text": ""}]}`;

export async function draftFromNotes(input: { model: ModelGateway; notes: string; answers: BootcampAnswers; language: BootcampLanguage }): Promise<Draft[]> {
  const { answers, language, notes } = input;
  const open = DRAFTED.filter((id) => answers[id] === undefined);
  if (open.length === 0) return [];
  const known = {
    teams: answerTo(answers.q6)?.teams.map((x) => x.name),
    tools: answerTo(answers.q7)?.items.map((x) => x.name),
    things: answerTo(answers.q10)?.items.map((x) => x.name),
    steps: answerTo(answers.q16)?.steps.map((x) => x.name),
  };
  const shapes: Partial<Record<QuestionId, string>> = SHAPES;
  const questions = open.map((id) => ({ id, question: questionOf(id).text[language], fields: shapes[id] }));
  const raw = await askForJson({ model: input.model, system: systemPrompt(language), data: { questions, known, notes }, schema: RawDrafts });
  return supported(raw, notes);
}
