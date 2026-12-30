#!/usr/bin/env node
// Bootcamp drafts, follow-ups and plans from a real model, for a person to judge. Uses the two made-up companies of the
// tests (a bakery in English, a furniture maker in Bulgarian) and the model configured in .env.
//
//   pnpm --filter @platform/api exec node --env-file=../../.env --conditions=@platform/source --import tsx ../../scripts/bootcamp-quality.mjs [label]
//
// Writes .harness/bootcamp-quality/<label>-<language>.{json,md} (not committed) and prints what to
// check: a draft says no more than its quote, a follow-up is worth the client's time, every insight
// follows from the answers it names, and no text promises a number.
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { bakery, furniture } from "../apps/api/test/bootcamp-fixtures.ts";
import { NOTES, NOTES_BG } from "../apps/api/test/bootcamp-replies.ts";
import { analyseStage } from "../apps/api/src/bootcamp-analysis.ts";
import { draftAnswers, draftFromNotes } from "../apps/api/src/bootcamp-drafts.ts";
import { buildMap } from "../apps/api/src/bootcamp-map.ts";
import { writePlan } from "../apps/api/src/bootcamp-plan.ts";
import { createModelGateway } from "../apps/api/src/deps.ts";
import { calculatePlan, EMPTY_ADJUSTMENTS, isQuestionId, questionOf } from "../packages/contracts/src/index.ts";
import { loadPlatformConfig } from "../packages/security/src/index.ts";

const model = createModelGateway(loadPlatformConfig(process.env));
if (model.descriptor.provider.startsWith("fake")) {
  console.error("No real model is configured (MODEL_PROVIDER, MODEL_BASE_URL, MODEL_NAME). Nothing was written.");
  process.exit(2);
}

const out = fileURLToPath(new URL("../.harness/bootcamp-quality/", import.meta.url));
await mkdir(out, { recursive: true });
const label = process.argv[2] ?? model.descriptor.name.replaceAll(/[^\w.-]/g, "_");
const round = (n) => Math.round(n * 10) / 10;

/** The plan in words, with the source of every insight beside it. */
function review(content, map) {
  const source = (ref) => (isQuestionId(ref) ? `${ref} (${questionOf(ref).text.en})` : `${ref} (${map.items.find((i) => i.id === ref)?.name})`);
  const { improvements } = calculatePlan(content, EMPTY_ADJUSTMENTS);
  return [
    "## Insights",
    ...content.insights.map((i) => `- ${i.text}\n  - from: ${i.refs.map(source).join("; ")}`),
    "\n## Improvements, in RICE order",
    ...improvements.map(({ improvement: i, score, saving, low, high }) =>
      [
        `### ${i.title}`,
        `- solves: ${source(i.problemId)}`,
        `- change: ${i.change}`,
        `- risk: ${i.risk}`,
        `- benefit: ${i.benefit}`,
        `- first test (${i.test.days} days): ${i.test.text}`,
        `- reduction ${low}-${high}%: ${i.reduction.reason}`,
        `- saving: ${saving === null ? "not enough data" : `${round(saving.low)}-${round(saving.high)} hours a month`}, score ${score === null ? "none" : round(score)}`,
      ].join("\n"),
    ),
    "\n## Outline",
    ...Object.entries(content.outline).map(([month, steps]) => `- ${month}: ${steps.join("; ")}`),
  ].join("\n");
}

/** The drafts from the notes, each with its quote and the answer it became. */
async function preparation(notes, language) {
  const drafts = await draftFromNotes({ model, notes, answers: {}, language });
  const answers = draftAnswers(drafts, {});
  const lines = drafts.map((d) => `- ${d.question} (${questionOf(d.question).text.en})\n  - quote: ${d.quote}\n  - draft: ${JSON.stringify(answers[d.question]?.value ?? "dropped")}`);
  return ["## Drafts from the notes", ...(lines.length > 0 ? lines : ["none"])].join("\n");
}

/** What the model asks and finds at the end of each stage, one after another as in the interview. */
async function reviews(answers, map, language) {
  const lines = ["## End of each stage"];
  const asked = [];
  for (const stage of [1, 2, 3, 4, 5, 6]) {
    const { followUps, suggestions } = await analyseStage({ model, stage, answers, map, language, asked });
    asked.push(...followUps);
    lines.push(`### Stage ${stage}`, ...followUps.map((f) => `- asks: ${f.question} (about ${f.about.join(", ")})`), ...suggestions.map((s) => `- found: ${s.name} (${s.kind}, in ${s.source})`));
  }
  return lines.join("\n");
}

const run = async ([language, answers, notes]) => {
  const started = Date.now();
  const map = buildMap({ answers, language });
  try {
    const content = await writePlan({ model, answers, map, language });
    const text = [await preparation(notes, language), await reviews(answers, map, language), review(content, map)].join("\n\n");
    await writeFile(`${out}${label}-${language}.json`, JSON.stringify(content, null, 2));
    await writeFile(`${out}${label}-${language}.md`, `${text}\n`);
    return `\n# ${language}: ${content.insights.length} insights, ${content.improvements.length} improvements${content.short ? " (SHORT)" : ""}, ${round((Date.now() - started) / 1000)} s\n\n${text}`;
  } catch (error) {
    process.exitCode = 1;
    return `\n# ${language}: FAILED after ${round((Date.now() - started) / 1000)} s: ${error.message}`;
  }
};
const results = await Promise.all([["en", bakery(), NOTES], ["bg", furniture(), NOTES_BG]].map(run));
console.log(results.join("\n"));
console.log(`\nWritten to ${out}`);
