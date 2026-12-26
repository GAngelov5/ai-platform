import { planMoney, planNumber, planRange, type Range } from "@platform/contracts";
import { useT } from "@platform/ui";

/** The plan's numbers and words, as the report also writes them. */
export function usePlanText() {
  const { t, lang } = useT();
  const n = (v: number) => planNumber(v, lang);
  return { t, lang, n, hours: (r: Range) => t("bootcamp.plan.hoursAMonth", { hours: planRange(r, n) }), money: (r: Range) => t("bootcamp.plan.moneyAMonth", { money: planRange(r, (v) => planMoney(v, lang)) }) };
}
