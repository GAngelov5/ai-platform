import { z } from "zod";
import { BootcampPositionSchema, BootcampRevisionSchema, typedName, typedText } from "./bootcamp-base.js";
import type { QuestionId } from "./bootcamp-questions.js";

/**
 * One schema per answer. Everything a person lists (a team, a tool, a thing, a step, a problem) gets
 * its own id when it is typed, and later answers refer to that id, so correcting a name keeps
 * everything attached to it. The limits keep the largest answer below the API's 64 KB for a JSON
 * body, also in Bulgarian (two bytes a letter).
 */

export const MAX_THINGS_IN_DETAIL = 8;
export const MAX_PROBLEMS = 7;
/** Figures are also given for problems added on the map, which holds up to 300 items. */
export const MAX_FIGURES = 300;
export const MAX_RANKED_PROBLEMS = 3;
/** Fields (or stages) of all things together. */
export const MAX_DETAILS = 150;

/** An id made in the browser when something is typed. */
export const PartIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,24}$/);

const unique = <T extends { id: string }>(items: readonly T[]) => new Set(items.map((i) => i.id)).size === items.length;
const listOf = <S extends z.ZodType<{ id: string }>>(item: S, max: number) => z.array(item).max(max).refine(unique, "ids must be different");

const Text = z.strictObject({ text: typedText(4000) });
const Chips = z.array(typedName(60)).max(20);
const ChipsText = z.strictObject({ chips: Chips, text: typedText(4000) });
const Named = z.strictObject({ id: PartIdSchema, name: typedName(80) });
const total = <T>(rows: readonly T[], size: (row: T) => number) => rows.reduce((sum, row) => sum + size(row), 0) <= MAX_DETAILS;

/** How often something happens is entered per day, week or month. */
export const FREQUENCY_UNITS = ["day", "week", "month"] as const;
export type FrequencyUnit = (typeof FREQUENCY_UNITS)[number];

/** An empty figure is null: "not known", which is not the same as 0. */
const figure = (max: number) => z.number().min(0).max(max).nullable();
export const ProblemFiguresSchema = z.strictObject({
  times: figure(100_000),
  per: z.enum(FREQUENCY_UNITS),
  minutes: figure(100_000),
  people: figure(100_000),
});
export type ProblemFigures = z.infer<typeof ProblemFiguresSchema>;

// Rows left empty are dropped here, so an answer with only empty rows counts as empty.
const VALUES = {
  q1: Text,
  q2: ChipsText,
  q3: Text,
  q4: z.strictObject({ choice: z.string().max(24).nullable(), text: typedText(4000) }),
  q5: z.strictObject({ measure: typedText(300), now: typedText(120), target: typedText(120) }),
  q6: z.strictObject({ teams: listOf(z.strictObject({ id: PartIdSchema, name: typedName(80), people: z.number().int().min(0).max(100_000).nullable() }), 30) }),
  q7: z.strictObject({ items: listOf(Named, 40) }),
  q8: z.strictObject({ uses: z.array(z.strictObject({ teamId: PartIdSchema, systemId: PartIdSchema })).max(400) }),
  q9: Text,
  q10: z.strictObject({ items: listOf(Named, 40) }),
  q11: z.strictObject({
    records: z
      .array(z.strictObject({ thingId: PartIdSchema, systemId: PartIdSchema.nullable(), teamId: PartIdSchema.nullable() }))
      .max(MAX_THINGS_IN_DETAIL)
      .transform((rows) => rows.filter((r) => r.systemId !== null || r.teamId !== null)),
  }),
  q12: z.strictObject({
    fields: z
      .array(z.strictObject({ thingId: PartIdSchema, fields: listOf(Named, 40) }))
      .max(40)
      .refine((rows) => total(rows, (r) => r.fields.length), "too many")
      .transform((rows) => rows.filter((r) => r.fields.length > 0)),
  }),
  q13: z.strictObject({
    stages: z
      .array(z.strictObject({ thingId: PartIdSchema, stages: listOf(Named, 40) }))
      .max(40)
      .refine((rows) => total(rows, (r) => r.stages.length), "too many")
      .transform((rows) => rows.filter((r) => r.stages.length > 0)),
  }),
  q14: z.strictObject({
    links: listOf(z.strictObject({ id: PartIdSchema, fromId: PartIdSchema, fromMany: z.boolean(), verb: typedName(60), toId: PartIdSchema, toMany: z.boolean() }), 60),
  }),
  q15: z.strictObject({ thingIds: z.array(PartIdSchema).max(40), text: typedText(4000) }),
  q16: z.strictObject({
    name: typedText(120),
    start: typedText(300),
    steps: listOf(z.strictObject({ id: PartIdSchema, name: typedName(120), teamId: PartIdSchema.nullable(), thingId: PartIdSchema.nullable() }), 30),
    receiver: typedText(300),
  }),
  q17: z.strictObject({ stepId: PartIdSchema.nullable(), text: typedText(1000) }),
  q18: z.strictObject({ stepIds: z.array(PartIdSchema).max(30), text: typedText(1000) }),
  q19: z.strictObject({ approvals: z.array(z.strictObject({ stepId: PartIdSchema, who: typedText(120) })).max(30) }),
  q20: z.strictObject({ problems: listOf(z.strictObject({ id: PartIdSchema, name: typedName(120), description: typedText(1500) }), MAX_PROBLEMS) }),
  q21: z.strictObject({
    figures: z
      .array(ProblemFiguresSchema.extend({ problemId: PartIdSchema }))
      .max(MAX_FIGURES)
      .transform((rows) => rows.filter((r) => r.times !== null || r.minutes !== null || r.people !== null)),
  }),
  q22: z.strictObject({
    effects: z
      .array(z.strictObject({ problemId: PartIdSchema, chips: Chips, text: typedText(1000) }))
      .max(MAX_PROBLEMS)
      .transform((rows) => rows.filter((r) => r.chips.length > 0 || r.text !== "")),
  }),
  q23: z.strictObject({
    causes: z
      .array(z.strictObject({ problemId: PartIdSchema, why: typedText(1500), tried: typedText(1500) }))
      .max(MAX_PROBLEMS)
      .transform((rows) => rows.filter((r) => r.why !== "" || r.tried !== "")),
  }),
  q24: z.strictObject({ problemIds: z.array(PartIdSchema).max(MAX_RANKED_PROBLEMS) }),
  q25: ChipsText,
  q26: z.strictObject({ text: typedText(1000), hours: z.number().min(0).max(168).nullable() }),
  q27: Text,
} as const satisfies Record<QuestionId, z.ZodType<object>>;

export type AnswerValue<Q extends QuestionId> = z.infer<(typeof VALUES)[Q]>;
export type AnyAnswerValue = AnswerValue<QuestionId>;

/** Answered, skipped, or "I don't know". Only an answered question has a value. */
const stored = <S extends z.ZodType>(value: S) =>
  z.discriminatedUnion("state", [z.strictObject({ state: z.literal("answered"), value }), z.strictObject({ state: z.literal("skipped") }), z.strictObject({ state: z.literal("unknown") })]).optional();

/** "f3-1a2b3c": the stage a follow-up question belongs to, and which one it is. */
export const FollowUpIdSchema = z.string().regex(/^f[1-6]-[a-z0-9]{4,20}$/);

export const BootcampAnswersSchema = z.strictObject({
  q1: stored(VALUES.q1),
  q2: stored(VALUES.q2),
  q3: stored(VALUES.q3),
  q4: stored(VALUES.q4),
  q5: stored(VALUES.q5),
  q6: stored(VALUES.q6),
  q7: stored(VALUES.q7),
  q8: stored(VALUES.q8),
  q9: stored(VALUES.q9),
  q10: stored(VALUES.q10),
  q11: stored(VALUES.q11),
  q12: stored(VALUES.q12),
  q13: stored(VALUES.q13),
  q14: stored(VALUES.q14),
  q15: stored(VALUES.q15),
  q16: stored(VALUES.q16),
  q17: stored(VALUES.q17),
  q18: stored(VALUES.q18),
  q19: stored(VALUES.q19),
  q20: stored(VALUES.q20),
  q21: stored(VALUES.q21),
  q22: stored(VALUES.q22),
  q23: stored(VALUES.q23),
  q24: stored(VALUES.q24),
  q25: stored(VALUES.q25),
  q26: stored(VALUES.q26),
  q27: stored(VALUES.q27),
  followUps: z.record(FollowUpIdSchema, stored(Text)).optional(),
});
export type BootcampAnswers = z.infer<typeof BootcampAnswersSchema>;

/** What a person answered (`answerTo(answers.q1)`); undefined when it was skipped, not known or not reached. */
export const answerTo = <T>(answer: { state: "answered"; value: T } | { state: "skipped" | "unknown" } | undefined): T | undefined => (answer?.state === "answered" ? answer.value : undefined);

/** The value as it would be stored: spaces trimmed, empty rows dropped. A value that doesn't fit is returned as it is. */
export const tidyAnswer = (id: QuestionId, value: AnyAnswerValue): AnyAnswerValue => VALUES[id].safeParse(value).data ?? value;

/** Nothing was typed, chosen or listed. */
export const isEmptyAnswer = (value: AnyAnswerValue): boolean => Object.values(value).every((v) => v === "" || v === null || (Array.isArray(v) && v.length === 0));

export const ANSWER_STATES = ["answered", "skipped", "unknown"] as const;
export type AnswerState = (typeof ANSWER_STATES)[number];

/** One answer; `value` is checked against the question's own schema. `position` is where the person goes next. */
export const SaveAnswerRequestSchema = z.strictObject({
  revision: BootcampRevisionSchema,
  state: z.enum(ANSWER_STATES),
  value: z.unknown().optional(),
  position: BootcampPositionSchema.optional(),
});
export type SaveAnswerRequest = z.infer<typeof SaveAnswerRequestSchema>;

/** The answers with one of them replaced; throws a ZodError when the value doesn't fit the question. */
export function withAnswer(answers: BootcampAnswers, id: QuestionId, state: AnswerState, value: unknown): BootcampAnswers {
  const answer = state === "answered" ? { state, value: VALUES[id].parse(value) } : { state };
  return BootcampAnswersSchema.parse({ ...answers, [id]: answer });
}
