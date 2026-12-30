/** What a model that does its job answers about the bakery (bootcamp-fixtures.ts), for the API and end-to-end tests. */

import type { GenerateRequest } from "@platform/ai";

/** Which of Bootcamp's requests this is. */
export const isAnalysis = (req: GenerateRequest) => req.system?.includes('"stage_questions"') === true;

export const isPreparation = (req: GenerateRequest) => req.system?.includes("analyst's notes") === true;

/** Fields of the model's answer; tests also put the wrong things in them. */
export type Fields = Record<string, string | number | boolean | null | readonly (string | number | Fields)[] | { [key: string]: string | number | readonly (string | number)[] }>;

/** Notes about another bakery, and the drafts a model writes from them. */
export const NOTES = `Orchard Bakery sells bread to hotels.
Office (3 people) and drivers.  They work with email and an order book.
A customer places many orders. Orders are written in the order book by the office.
Goal: from 12 wrong boxes to 3. Drivers lose the lists every week.`;

export const DRAFTS: Fields[] = [
  { question: "q1", quote: "sells bread to hotels", text: "Bread for hotels" },
  { question: "q6", quote: "Office (3 people) and drivers.", teams: [{ name: "Office", people: 3 }, { name: "Drivers", people: 9 }] },
  { question: "q7", quote: "They work with email and an order book.", items: ["Email", "Order book"] },
  { question: "q8", quote: "They work with email", uses: [{ team: "office", tool: "Email" }, { team: "Accounting", tool: "Email" }] },
  { question: "q10", quote: "A customer places many orders.", items: ["Customer", "Order"] },
  { question: "q11", quote: "Orders are written in the order book by the office", records: [{ thing: "Order", tool: "Order book", team: "Office" }] },
  { question: "q14", quote: "A customer places many orders", links: [{ from: "Customer", verb: "places", to: "Order", from_many: false, to_many: true }] },
];

/** Notes in Bulgarian about the furniture maker of bootcamp-fixtures.ts, and their drafts. */
export const NOTES_BG = `„Мебели Дъб“ прави кухни по поръчка за домове.
Търговци (2 души) и цех. Работят с имейл и хартия.`;

export const DRAFTS_BG: Fields[] = [
  { question: "q1", quote: "прави кухни по поръчка за домове", text: "Кухни по поръчка за домове" },
  { question: "q6", quote: "Търговци (2 души) и цех.", teams: [{ name: "Търговци", people: 2 }, { name: "Цех", people: null }] },
  { question: "q7", quote: "Работят с имейл и хартия.", items: ["Имейл", "Хартия"] },
];

export const improvement = (title: string, change: Fields = {}) => ({
  title,
  problem: "problem:wrong",
  change: "The office prints a label for each box from the order.",
  risk: "The printer stops.",
  benefit: "Hotels trust the delivery.",
  impact: 2,
  confidence: 80,
  effort: 1,
  reduction_low: 30,
  reduction_high: 50,
  reduction_reason: "Handwriting is the main cause.",
  test: "Print labels for one hotel route and count the wrong boxes.",
  test_days: 7,
  ...change,
});
export const goodPlan = (change: Fields = {}) => ({
  insights: [
    { text: "Orders are typed twice.", refs: ["problem:retype", "q18"] },
    { text: "Everybody waits for the owner.", refs: ["q9"] },
    { text: "Email orders are read late.", refs: ["system:email", "q17"] },
  ],
  improvements: [improvement("Printed labels"), improvement("Read orders before baking", { problem: "problem:late" }), improvement("Type each order once", { problem: "problem:retype" })],
  outline: { d30: ["Test the labels"], d60: ["Labels on every route"], d90: ["Type orders once"] },
  ...change,
});
