/** What a model that does its job answers about the bakery (bootcamp-fixtures.ts), for the API and end-to-end tests. */

import type { GenerateRequest } from "@platform/ai";

/** Which of Bootcamp's requests this is. */
export const isAnalysis = (req: GenerateRequest) => req.system?.includes('"stage_questions"') === true;

/** Fields of the model's answer; tests also put the wrong things in them. */
export type Fields = Record<string, string | number | null | readonly (string | number | Fields)[] | { [key: string]: string | number | readonly (string | number)[] }>;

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
