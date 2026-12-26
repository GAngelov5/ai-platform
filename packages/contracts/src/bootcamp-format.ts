import type { BootcampLanguage } from "./bootcamp-base.js";
import type { Range } from "./bootcamp-impact.js";

/** How the plan's numbers are written, so that the page and the report show the same ones. */

const LOCALES = { en: "en-GB", bg: "bg-BG" } as const satisfies Record<BootcampLanguage, string>;

/** One decimal when it matters, none for large numbers. */
export const planNumber = (n: number, language: BootcampLanguage): string => new Intl.NumberFormat(LOCALES[language], { maximumFractionDigits: Math.abs(n) >= 100 ? 0 : 1 }).format(n);
export const planMoney = (n: number, language: BootcampLanguage): string => new Intl.NumberFormat(LOCALES[language], { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(n);

/** "20–35", or one number when both ends read the same. */
export const planRange = (r: Range, show: (n: number) => string): string => {
  const [low, high] = [show(r.low), show(r.high)];
  return low === high ? low : `${low}–${high}`;
};
