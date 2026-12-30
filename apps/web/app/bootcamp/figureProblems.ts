import type { AnswerValue, BootcampMap } from "@platform/contracts";
import type { Named } from "./inputs/ListInput";

/**
 * The problems question 21 asks figures for: the ones the plan counts, so also those added on the
 * map. A merged problem goes by the id its figures were given under.
 */
export function figureProblems(map: BootcampMap, figures: AnswerValue<"q21">["figures"]): Named[] {
  return map.items
    .filter((i) => i.kind === "problem" && i.status !== "suggested")
    .map((item) => {
      const [own = item.id, ...merged] = [item.id, ...item.merged].map((id) => id.slice(id.indexOf(":") + 1));
      const id = [own, ...merged].find((x) => figures.some((f) => f.problemId === x)) ?? own;
      return { id, name: item.name };
    });
}
