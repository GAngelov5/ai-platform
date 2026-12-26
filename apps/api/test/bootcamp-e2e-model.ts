/**
 * What the end-to-end server's scripted model answers to Bootcamp. It builds its answers from the
 * data it was sent, so they refer to things that exist. A first answer that says "the model is down"
 * makes the plan fail once.
 */
import { ModelGatewayError, type GenerateRequest } from "@platform/ai";
import { z } from "zod";
import { improvement } from "./bootcamp-replies.js";

const Data = z.object({
  answers: z.array(z.object({ id: z.string(), answer: z.string() })).default([]),
  items: z.array(z.object({ id: z.string(), kind: z.string(), name: z.string() })).default([]),
});
type Data = z.infer<typeof Data>;

const dataOf = (req: GenerateRequest): Data | undefined => {
  const block = /<client_data>\n([\s\S]*)\n<\/client_data>/.exec(req.messages[0]?.content ?? "")?.[1];
  return block === undefined ? undefined : Data.parse(JSON.parse(block));
};

function plan({ answers, items }: Data) {
  const problems = items.filter((i) => i.kind === "problem");
  const [first] = problems;
  const refs = [answers[0]?.id, first?.id].filter((r) => r !== undefined);
  const improvements = problems.flatMap((p, i) => [
    improvement(`Fix the cause: ${p.name}`, { problem: p.id, impact: i === 0 ? 2 : 1, effort: i + 1 }),
    improvement(`Check early: ${p.name}`, { problem: p.id, impact: 0.5, effort: 1 }),
    improvement(`Agree on one owner: ${p.name}`, { problem: p.id, impact: 0.25, effort: 1 }),
  ]);
  return {
    insights: ["The same mistake comes back.", "Everybody waits for one person.", "Nobody sees the problem in time."].map((text) => ({ text, refs })),
    improvements,
    outline: { d30: ["Run the first test"], d60: ["Introduce what worked"], d90: ["Compare with the goal"] },
  };
}

const failedOnce = new Set<string>();

/** The answer to a Bootcamp request; undefined when the request isn't Bootcamp's. */
export function bootcampReply(req: GenerateRequest): string | undefined {
  const data = dataOf(req);
  if (data === undefined) return undefined;
  const [first] = data.answers;
  if (first?.answer.includes("the model is down") === true && !failedOnce.has(first.answer)) {
    failedOnce.add(first.answer);
    throw new ModelGatewayError("unavailable", "scripted failure");
  }
  return JSON.stringify(plan(data));
}
