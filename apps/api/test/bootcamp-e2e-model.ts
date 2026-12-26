/**
 * What the end-to-end server's scripted model answers to Bootcamp. It builds its answers from the
 * data it was sent, so they refer to things that exist. A first answer that says "the model is down"
 * makes the plan fail once and every reading of a stage fail. An answer with "somebody" gets a
 * follow-up question, one with "whiteboard", "courier", "oven" or "one long word" a suggestion;
 * notes get the drafts in bootcamp-replies.ts. Bulgarian data gets Bulgarian answers ("някой", "дъска").
 */
import { ModelGatewayError, type GenerateRequest } from "@platform/ai";
import { z } from "zod";
import { DRAFTS, DRAFTS_BG, improvement, isAnalysis, isPreparation } from "./bootcamp-replies.js";

const Data = z.object({
  notes: z.string().default(""),
  stage_questions: z.array(z.string()).default([]),
  answers: z.array(z.object({ id: z.string(), answer: z.string() })).default([]),
  items: z.array(z.object({ id: z.string(), kind: z.string(), name: z.string() })).default([]),
});
type Data = z.infer<typeof Data>;

const dataOf = (req: GenerateRequest): Data | undefined => {
  const block = /<client_data>\n([\s\S]*)\n<\/client_data>/.exec(req.messages[0]?.content ?? "")?.[1];
  return block === undefined ? undefined : Data.parse(JSON.parse(block));
};

const isBulgarian = (text: string) => /[а-я]{3}/i.test(text);

const TEXTS = {
  en: {
    fix: "Fix the cause",
    check: "Check early",
    owner: "Agree on one owner",
    insights: ["The same mistake comes back.", "Everybody waits for one person.", "Nobody sees the problem in time."],
    outline: { d30: ["Run the first test"], d60: ["Introduce what worked"], d90: ["Compare with the goal"] },
    more: {},
  },
  bg: {
    fix: "Отстранете причината",
    check: "Проверявайте рано",
    owner: "Определете един отговорник",
    insights: ["Същата грешка се повтаря.", "Всички чакат един човек.", "Никой не вижда проблема навреме."],
    outline: { d30: ["Направете първия опит"], d60: ["Въведете това, което помогна"], d90: ["Сравнете с целта"] },
    more: { change: "Чертежът има едно място и една версия.", risk: "Хората се връщат към стария начин.", benefit: "Клиентът получава поръчката навреме.", reduction_reason: "Това е основната причина.", test: "Опитайте с един проект и бройте преработките." },
  },
};

function plan({ answers, items }: Data) {
  const words = TEXTS[isBulgarian(answers.map((a) => a.answer).join(" ")) ? "bg" : "en"];
  const problems = items.filter((i) => i.kind === "problem");
  const [first] = problems;
  const refs = [answers[0]?.id, first?.id].filter((r) => r !== undefined);
  const improvements = problems.flatMap((p, i) => [
    improvement(`${words.fix}: ${p.name}`, { ...words.more, problem: p.id, impact: i === 0 ? 2 : 1, effort: i + 1 }),
    improvement(`${words.check}: ${p.name}`, { ...words.more, problem: p.id, impact: 0.5, effort: 1 }),
    improvement(`${words.owner}: ${p.name}`, { ...words.more, problem: p.id, impact: 0.25, effort: 1 }),
  ]);
  return {
    insights: words.insights.map((text) => ({ text, refs })),
    improvements,
    outline: words.outline,
  };
}

function analysis({ answers, stage_questions }: Data) {
  const about = answers.filter((a) => stage_questions.includes(a.id));
  const having = (word: string) => about.filter((a) => a.answer.toLowerCase().includes(word)).map((a) => a.id);
  return {
    follow_ups: [...having("somebody").map((id) => ({ question: "Who is “somebody”?", about: [id] })), ...having("някой").map((id) => ({ question: "Кой е „някой“?", about: [id] }))],
    items: [
      ...having("whiteboard").map((source) => ({ kind: "system", name: "Whiteboard", source })),
      ...having("courier").map((source) => ({ kind: "team", name: "Courier", source })),
      ...having("дъска").map((source) => ({ kind: "system", name: "Бяла дъска", source })),
      ...having("oven").map((source) => ({ kind: "entity", name: "Oven", source })),
      ...having("one long word").map((source) => ({ kind: "system", name: "S".repeat(80), source })),
    ],
  };
}

const failedOnce = new Set<string>();

/** The answer to a Bootcamp request; undefined when the request isn't Bootcamp's. */
export function bootcampReply(req: GenerateRequest): string | undefined {
  const data = dataOf(req);
  if (data === undefined) return undefined;
  if (isPreparation(req)) {
    if (data.notes.includes("the model is down")) throw new ModelGatewayError("unavailable", "scripted failure");
    // Those whose quote isn't in the notes are dropped by the app.
    return JSON.stringify({ answers: isBulgarian(data.notes) ? DRAFTS_BG : DRAFTS });
  }
  const [first] = data.answers;
  const reading = isAnalysis(req);
  if (first?.answer.includes("the model is down") === true && (reading || !failedOnce.has(first.answer))) {
    if (!reading) failedOnce.add(first.answer);
    throw new ModelGatewayError("unavailable", "scripted failure");
  }
  return JSON.stringify(reading ? analysis(data) : plan(data));
}
