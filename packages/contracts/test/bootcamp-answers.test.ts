import { describe, expect, it } from "vitest";
import {
  BOOTCAMP_METHODS,
  BOOTCAMP_QUESTIONS,
  BootcampAnswersSchema,
  MAX_DETAILS,
  MAX_FIGURES,
  MAX_PROBLEMS,
  QUESTION_IDS,
  answerTo,
  isEmptyAnswer,
  stageOfPosition,
  tidyAnswer,
  withAnswer,
  type AnswerValue,
  type AnyAnswerValue,
  type QuestionId,
} from "../src/index.js";

describe("the 27 questions", () => {
  it("are numbered as in the spec, with 5, 4, 6, 4, 5 and 3 questions a stage", () => {
    expect(BOOTCAMP_QUESTIONS.map((q) => q.id)).toEqual(QUESTION_IDS);
    expect(BOOTCAMP_QUESTIONS.map((q) => q.number)).toEqual(Array.from({ length: 27 }, (_, i) => i + 1));
    expect([1, 2, 3, 4, 5, 6].map((s) => BOOTCAMP_QUESTIONS.filter((q) => q.stage === s).length)).toEqual([5, 4, 6, 4, 5, 3]);
  });

  it("each have a question, a note and a method in both languages", () => {
    for (const q of BOOTCAMP_QUESTIONS) {
      const strings = [q.text, q.why, BOOTCAMP_METHODS[q.method], ...(q.chips ?? []), ...(q.choices ?? [])];
      for (const s of strings) {
        expect(s.en.length, q.id).toBeGreaterThan(1);
        expect(s.bg.length, q.id).toBeGreaterThan(1);
      }
      expect(q.text.bg, q.id).toMatch(/[а-я]/);
      expect(q.why.bg, q.id).toMatch(/[а-я]/);
    }
  });

  it("belong to the stage their position says", () => {
    expect(["prep", "q1", "q5", "q6", "end2", "q10", "q19", "q20", "q27", "end6", "done"].map(stageOfPosition)).toEqual([null, 1, 1, 2, 2, 3, 4, 5, 6, 6, 6]);
  });
});

const LETTER = "Щ";
const text = (n: number) => LETTER.repeat(n);
const ids = (n: number) => Array.from({ length: n }, (_, i) => `${"x".repeat(20)}${String(i).padStart(4, "0")}`);
const id = ids(1)[0] ?? "";
const named = (n: number, chars = 80) => ids(n).map((x) => ({ id: x, name: text(chars) }));

/** The largest answer each question accepts. */
const LARGEST = {
  q1: { text: text(4000) },
  q2: { chips: Array.from({ length: 20 }, () => text(60)), text: text(4000) },
  q3: { text: text(4000) },
  q4: { choice: "customers", text: text(4000) },
  q5: { measure: text(300), now: text(120), target: text(120) },
  q6: { teams: named(30).map((t) => ({ ...t, people: 100_000 })) },
  q7: { items: named(40) },
  q8: { uses: Array.from({ length: 400 }, () => ({ teamId: id, systemId: id })) },
  q9: { text: text(4000) },
  q10: { items: named(40) },
  q11: { records: ids(8).map((thingId) => ({ thingId, systemId: id, teamId: id })) },
  q12: { fields: ids(5).map((thingId) => ({ thingId, fields: named(MAX_DETAILS / 5) })) },
  q13: { stages: ids(5).map((thingId) => ({ thingId, stages: named(MAX_DETAILS / 5) })) },
  q14: { links: ids(60).map((x) => ({ id: x, fromId: id, fromMany: false, verb: text(60), toId: id, toMany: false })) },
  q15: { thingIds: ids(40), text: text(4000) },
  q16: { name: text(120), start: text(300), steps: named(30, 120).map((s) => ({ ...s, teamId: id, thingId: id })), receiver: text(300) },
  q17: { stepId: id, text: text(1000) },
  q18: { stepIds: ids(30), text: text(1000) },
  q19: { approvals: ids(30).map((stepId) => ({ stepId, who: text(120) })) },
  q20: { problems: named(MAX_PROBLEMS, 120).map((p) => ({ ...p, description: text(1500) })) },
  q21: { figures: ids(MAX_FIGURES).map((problemId) => ({ problemId, times: 100_000, per: "month", minutes: 100_000, people: 100_000 })) },
  q22: { effects: ids(MAX_PROBLEMS).map((problemId) => ({ problemId, chips: Array.from({ length: 20 }, () => text(60)), text: text(1000) })) },
  q23: { causes: ids(MAX_PROBLEMS).map((problemId) => ({ problemId, why: text(1500), tried: text(1500) })) },
  q24: { problemIds: ids(3) },
  q25: { chips: Array.from({ length: 20 }, () => text(60)), text: text(4000) },
  q26: { text: text(1000), hours: 168 },
  q27: { text: text(4000) },
} satisfies { [Q in QuestionId]: AnswerValue<Q> };

describe("answers", () => {
  it.each(QUESTION_IDS)("%s: the largest Bulgarian answer is accepted and fits into a 64 KB request", (q) => {
    const answers = withAnswer({}, q, "answered", LARGEST[q]);
    expect(answerTo<AnyAnswerValue>(answers[q])).toEqual(LARGEST[q]);
    const body = JSON.stringify({ revision: 1_000_000, state: "answered", value: LARGEST[q], position: "q27" });
    expect(new TextEncoder().encode(body).length).toBeLessThan(64 * 1024);
  });

  it.each(QUESTION_IDS)("%s: an answer of the wrong shape is refused", (q) => {
    expect(() => withAnswer({}, q, "answered", { nonsense: true })).toThrow();
    expect(() => withAnswer({}, q, "answered", undefined)).toThrow();
  });

  it("refuses answers over the limits", () => {
    expect(() => withAnswer({}, "q1", "answered", { text: text(4001) })).toThrow();
    expect(() => withAnswer({}, "q20", "answered", { problems: named(MAX_PROBLEMS + 1).map((p) => ({ ...p, description: "" })) })).toThrow();
    expect(() => withAnswer({}, "q12", "answered", { fields: ids(5).map((thingId) => ({ thingId, fields: named(31) })) })).toThrow();
  });

  it("refuses two list items with the same id", () => {
    expect(() => withAnswer({}, "q7", "answered", { items: [{ id: "a", name: "ERP" }, { id: "a", name: "CRM" }] })).toThrow();
  });

  it("keeps an unknown figure apart from zero", () => {
    const answers = withAnswer({}, "q21", "answered", { figures: [{ problemId: "p", times: 0, per: "week", minutes: null, people: null }] });
    expect(answerTo(answers.q21)?.figures).toEqual([{ problemId: "p", times: 0, per: "week", minutes: null, people: null }]);
  });

  it("has no value when skipped or not known, and keeps the other answers", () => {
    let answers = withAnswer({}, "q1", "answered", { text: "Bread" });
    answers = withAnswer(answers, "q2", "skipped", undefined);
    answers = withAnswer(answers, "q3", "unknown", undefined);
    expect(answers).toEqual({ q1: { state: "answered", value: { text: "Bread" } }, q2: { state: "skipped" }, q3: { state: "unknown" } });
    expect(answerTo(answers.q2)).toBeUndefined();
    expect(BootcampAnswersSchema.parse(answers)).toEqual(answers);
  });

  it("removes characters the database can't store", () => {
    expect(answerTo(withAnswer({}, "q1", "answered", { text: " a\u0000b\uD800c 😀 " }).q1)).toEqual({ text: "abc 😀" });
  });

  it("knows an empty answer, also when it only has empty rows", () => {
    const value = answerTo(withAnswer({}, "q23", "answered", { causes: [{ problemId: "p", why: " ", tried: "" }] }).q23);
    expect(value && isEmptyAnswer(value)).toBe(true);
    expect(isEmptyAnswer({ chips: [], text: "" })).toBe(true);
    expect(isEmptyAnswer({ text: "", hours: 0 })).toBe(false);
  });

  it("tells before saving that figures typed and cleared again leave nothing", () => {
    expect(isEmptyAnswer(tidyAnswer("q21", { figures: [{ problemId: "p", times: null, per: "day", minutes: null, people: null }] }))).toBe(true);
    expect(isEmptyAnswer(tidyAnswer("q1", { text: "  " }))).toBe(true);
    expect(tidyAnswer("q1", { text: " Bread " })).toEqual({ text: "Bread" });
  });
});
