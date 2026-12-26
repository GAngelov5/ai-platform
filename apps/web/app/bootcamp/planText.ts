import type { Range } from "@platform/contracts";
import { localeOf, useT, type Lang } from "@platform/ui";

/** Numbers of the plan as people read them: one decimal when it matters, none for large ones. */
export const number = (n: number, lang: Lang) => new Intl.NumberFormat(localeOf(lang), { maximumFractionDigits: Math.abs(n) >= 100 ? 0 : 1 }).format(n);
const money = (n: number, lang: Lang) => new Intl.NumberFormat(localeOf(lang), { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(n);

/** "20–35", or one number when both ends read the same. */
const range = (r: Range, show: (n: number) => string) => {
  const [low, high] = [show(r.low), show(r.high)];
  return low === high ? low : `${low}–${high}`;
};

export function usePlanText() {
  const { t, lang } = useT();
  const n = (v: number) => number(v, lang);
  return { t, lang, n, hours: (r: Range) => t("bootcamp.plan.hoursAMonth", { hours: range(r, n) }), money: (r: Range) => t("bootcamp.plan.moneyAMonth", { money: range(r, (v) => money(v, lang)) }) };
}
