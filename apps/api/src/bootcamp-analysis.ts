import { randomUUID } from "node:crypto";
import type { ModelGateway } from "@platform/ai";
import {
  BOOTCAMP_QUESTIONS,
  MAP_KINDS,
  MAX_FOLLOW_UPS,
  QUESTION_IDS,
  type BootcampAnswers,
  type BootcampLanguage,
  type BootcampMap,
  type BootcampStage,
  type FollowUp,
  type MapKind,
  type QuestionId,
} from "@platform/contracts";
import { z } from "zod";
import { hasInventedAmount, knownAmounts } from "./bootcamp-amounts.js";
import { answerTexts, mapFacts } from "./bootcamp-describe.js";
import { askForJson, commonRules, modelList, modelText } from "./bootcamp-model.js";

/**
 * Reads a finished stage: the model asks up to 2 follow-up questions and names items it found in
 * free text. Code drops whatever refers to an answer that isn't there, or is on the map already.
 */

/** An item the model found in an answer. */
export interface Suggestion {
  /** Its id on the map. */
  id: string;
  kind: MapKind;
  name: string;
  source: QuestionId;
}
export interface Analysis {
  followUps: FollowUp[];
  suggestions: Suggestion[];
}

const MAX_SUGGESTIONS = 8;

export const questionsOf = (stage: BootcampStage): QuestionId[] => BOOTCAMP_QUESTIONS.filter((q) => q.stage === stage).map((q) => q.id);
const isAnswered = (answers: BootcampAnswers, id: QuestionId) => answers[id]?.state === "answered";
/** The same name, however it is spaced or capitalised. */
export const sameName = (name: string) => name.toLocaleLowerCase().replaceAll(/\s+/g, " ").trim();

const systemPrompt = (language: BootcampLanguage) => `You help a consultant interview a client about their business. One stage of the interview has just ended ("stage_questions"). Read its answers next to all the others and find two things.

Follow-up questions (0 to ${MAX_FOLLOW_UPS}):
- Only where an answer of this stage is too vague to work with, or contradicts another answer. If everything is clear, return none: the client's time is worth more than a complete form.
- Ask one thing in one short question the client can answer in a sentence or two. Say what is unclear in their own words.
- "about" lists the ids of the answers it is about ("q9"), copied from the data. At least one is from this stage.
- Don't ask what is in "already_asked" or what another question of the interview asks.

Items (0 to ${MAX_SUGGESTIONS}):
- Things the client mentions in the text of an answer of this stage that aren't in "items" yet.
- "kind" is "entity" (something the business keeps information about, such as a customer or an order), "team" (people who work together, or one role), "system" (a program, file or paper form), "step" (something done in the daily work) or "problem" (something that goes wrong).
- "name": 1 to 4 words, as the client says it, singular. "source": the id of the answer it is in.
- Leave out anything you aren't sure about.

Rules:
- Never write amounts of time, money or percent that the client didn't give.${commonRules(language)}

The JSON object:
{"follow_ups": [{"question": "", "about": [""]}],
 "items": [{"kind": "", "name": "", "source": ""}]}`;

const QuestionRef = z
  .string()
  .transform((v) => v.trim().toLowerCase())
  .pipe(z.enum(QUESTION_IDS));
const RawAnalysis = z.object({
  follow_ups: modelList(z.object({ question: modelText(300), about: z.array(QuestionRef).min(1) }))
    .optional()
    .default([]),
  items: modelList(z.object({ kind: z.enum(MAP_KINDS), name: modelText(80), source: QuestionRef }))
    .optional()
    .default([]),
});

const shortId = () => randomUUID().replaceAll("-", "").slice(0, 10);

export interface AnalysisInput {
  stage: BootcampStage;
  answers: BootcampAnswers;
  map: BootcampMap;
  language: BootcampLanguage;
  /** The follow-ups of all stages so far. */
  asked: readonly FollowUp[];
}

export async function analyseStage(input: AnalysisInput & { model: ModelGateway }): Promise<Analysis> {
  const { stage, answers, language, map, asked } = input;
  const ofStage = new Set<QuestionId>(questionsOf(stage).filter((id) => isAnswered(answers, id)));
  // Everything was skipped: there is nothing to read.
  if (ofStage.size === 0) return { followUps: [], suggestions: [] };

  const data = { stage_questions: [...ofStage], answers: answerTexts(answers, language, asked), ...mapFacts(map, answers), already_asked: asked.map((f) => f.question) };
  const raw = await askForJson({ model: input.model, system: systemPrompt(language), data, schema: RawAnalysis });

  const amounts = knownAmounts(answers);
  const seen = new Set(asked.map((f) => sameName(f.question)));
  const followUps = raw.follow_ups.flatMap(({ question, about }): FollowUp[] => {
    const real = about.every((id) => isAnswered(answers, id)) && about.some((id) => ofStage.has(id));
    if (question === "" || !real || seen.has(sameName(question)) || hasInventedAmount(question, amounts)) return [];
    seen.add(sameName(question));
    return [{ id: `f${stage}-${shortId()}`, question, about: [...new Set(about)] }];
  });

  const names = new Set(map.items.map((i) => sameName(i.name)));
  const suggestions = raw.items.flatMap(({ kind, name, source }): Suggestion[] => {
    if (name === "" || !ofStage.has(source) || names.has(sameName(name))) return [];
    names.add(sameName(name));
    return [{ id: `${kind}:s-${shortId()}`, kind, name, source }];
  });
  return { followUps: followUps.slice(0, MAX_FOLLOW_UPS), suggestions: suggestions.slice(0, MAX_SUGGESTIONS) };
}
