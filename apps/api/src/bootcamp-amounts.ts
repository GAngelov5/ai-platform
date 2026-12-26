import { answerTo, type BootcampAnswers } from "@platform/contracts";

/**
 * The model may only repeat amounts of time, money and percent that the person gave; every other
 * number in a plan is calculated by code. This finds such amounts in text, in digits and in words,
 * in English and Bulgarian, and removes the sentences with ones that nobody mentioned.
 */

const WORDS = new Map<string, number>([
  ["half an", 0.5], ["one", 1], ["two", 2], ["three", 3], ["four", 4], ["five", 5], ["six", 6], ["seven", 7], ["eight", 8], ["nine", 9],
  ["ten", 10], ["eleven", 11], ["twelve", 12], ["fifteen", 15], ["hundred", 100], ["a hundred", 100], ["one hundred", 100],
  ["половин", 0.5], ["един", 1], ["една", 1], ["едно", 1], ["два", 2], ["две", 2], ["три", 3], ["четири", 4], ["пет", 5], ["шест", 6], ["седем", 7], ["осем", 8], ["девет", 9],
  ["десет", 10], ["единадесет", 11], ["дванадесет", 12], ["петнадесет", 15], ["петнайсет", 15], ["сто", 100], ["двеста", 200], ["триста", 300], ["петстотин", 500],
]);
const TENS = new Map<string, number>([
  ["twenty", 20], ["thirty", 30], ["forty", 40], ["fifty", 50], ["sixty", 60], ["seventy", 70], ["eighty", 80], ["ninety", 90],
  ["двадесет", 20], ["двайсет", 20], ["тридесет", 30], ["трийсет", 30], ["четиридесет", 40], ["четирийсет", 40], ["петдесет", 50], ["шестдесет", 60], ["шейсет", 60], ["седемдесет", 70], ["осемдесет", 80], ["деветдесет", 90],
]);
const anyOf = (words: Iterable<string>) => [...words].toSorted((a, b) => b.length - a.length).join("|");

const TENS_WORD = `(?:${anyOf(TENS.keys())})`;
const PLAIN_WORD = `(?:${anyOf(WORDS.keys())})`;
const NUMBER = `(?:\\d{1,3}(?:[ \\u00a0\\u202f]\\d{3})+(?:[.,]\\d+)?|\\d[\\d.,]*\\d|\\d|${TENS_WORD}(?:(?:-|\\s+и\\s+|\\s+)${PLAIN_WORD})?|${PLAIN_WORD})`;
const RANGE = `(${NUMBER})(?:\\s*(?:-|–|—|to|or|and|до|или|и)\\s*(${NUMBER}))?`;
const TIMES_THOUSAND = String.raw`k|к|thousand|хил\.?|хиляди`;
const TIMES_MILLION = String.raw`million|млн\.?|милиона?`;
const MULTIPLIER = `(?:\\s*(${TIMES_THOUSAND}|${TIMES_MILLION})(?![\\p{L}\\d]))?`;

const UNITS = {
  hours: "hours?|hrs?|h|часове(?:те)?|часа|час|часов(?:а|и|о|ите|ия|ото|ата)?|ч",
  minutes: "minutes?|mins?|минут(?:а|и|ата|ите|ен|на|но|ни)?|мин",
  percent: String.raw`%|percent|per\s+cent|процент(?:а|и|ите|ни|на|ен)?|на\s+сто`,
  money: String.raw`€|\$|£|euros?|eur|евро|лева|лев|лв|bgn|usd|dollars?|долара?|pounds?|паунда?`,
} as const;
const UNIT = `(?:${Object.entries(UNITS).map(([name, words]) => `(?<${name}>${words})`).join("|")})(?![\\p{L}\\d])`;
const START = String.raw`(?<![\p{L}\d.,:])`;

const AMOUNT = new RegExp(`${START}${RANGE}${MULTIPLIER}[\\s\\u00a0-]*${UNIT}`, "giu");
const PREFIXED_MONEY = new RegExp(`(?:€|\\$|£|(?<!\\p{L})(?:eur|bgn|usd))\\s*${RANGE}${MULTIPLIER}`, "giu");
const VAGUE = new RegExp(`${START}(?:dozens|hundreds|thousands|десетки|стотици|хиляди)\\s+(?:of\\s+)?${UNIT}`, "giu");
const HOUR_AND_A_HALF = /(?<!\p{L})(?:an?\s+hour\s+and\s+a\s+half|час\s+и\s+половина)(?!\p{L})/iu;
const HALVED = /(?<!\p{L})(?:by\s+half|in\s+half|half\s+(?:of\s+)?the\s+(?:time|cost|hours)|halv(?:e|es|ed|ing)|наполовина)(?!\p{L})/iu;
const DURATION = new RegExp(`${START}${RANGE}[\\s\\u00a0-]*(?:(?<days>days?|дни|ден|дена)|(?<weeks>weeks?|седмиц(?:а|и))|(?<months>months?|месец(?:а|и)?))(?![\\p{L}\\d])`, "giu");

function toNumber(raw: string): number {
  const text = raw.toLowerCase().replaceAll(/\s+/g, " ").trim();
  const word = WORDS.get(text) ?? TENS.get(text);
  if (word !== undefined) return word;
  for (const [ten, value] of TENS) {
    if (text.startsWith(ten)) return value + (WORDS.get(text.slice(ten.length).replace(/^(?:-| и | )/, "")) ?? 0);
  }
  const digits = text.replaceAll(" ", "");
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(digits)) return Number(digits.replaceAll(/[.,]/g, ""));
  const decimals = /[.,](\d+)$/.exec(digits)?.[1];
  if (decimals === undefined) return Number(digits);
  return Number(`${digits.slice(0, -decimals.length - 1).replaceAll(/[.,]/g, "")}.${decimals}`);
}

const multiplierOf = (raw: string | undefined) => (raw === undefined ? 1 : new RegExp(`^(?:${TIMES_THOUSAND})$`, "iu").test(raw) ? 1000 : 1_000_000);
const rounded = (n: number) => Math.round(n * 100) / 100;

interface Amount {
  /** "time:90" (in minutes), "money:1200", "percent:20". */
  key: string;
  /** The number as it was written. */
  written: number;
}

function amountsIn(text: string): Amount[] {
  const found: Amount[] = [];
  for (const m of text.matchAll(AMOUNT)) {
    const by = multiplierOf(m[3]);
    for (const raw of [m[1], m[2]]) {
      if (raw === undefined) continue;
      const written = toNumber(raw) * by;
      const kind = m.groups?.["percent"] !== undefined ? "percent" : m.groups?.["money"] !== undefined ? "money" : "time";
      found.push({ key: `${kind}:${rounded(m.groups?.["hours"] === undefined ? written : written * 60)}`, written });
    }
  }
  for (const m of text.matchAll(PREFIXED_MONEY)) {
    const by = multiplierOf(m[3]);
    for (const raw of [m[1], m[2]]) if (raw !== undefined) found.push({ key: `money:${rounded(toNumber(raw) * by)}`, written: toNumber(raw) * by });
  }
  for (const m of text.matchAll(VAGUE)) found.push({ key: m[0].toLowerCase(), written: Number.NaN });
  if (HOUR_AND_A_HALF.test(text)) found.push({ key: "time:90", written: 1.5 });
  if (HALVED.test(text)) found.push({ key: "percent:50", written: 50 });
  return found;
}

/** The amounts the answers contain. */
export interface KnownAmounts {
  keys: ReadonlySet<string>;
  /** Numbers that may stand with any unit: the goal's "from 12 to 3" is given without one. */
  bare: ReadonlySet<number>;
}

/** Every text in the answers, however deep. */
function textsIn(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(textsIn);
  return typeof value === "object" && value !== null ? Object.values(value).flatMap(textsIn) : [];
}

export function knownAmounts(answers: BootcampAnswers): KnownAmounts {
  const keys = new Set(textsIn(answers).flatMap((text) => amountsIn(text).map((a) => a.key)));
  for (const f of answerTo(answers.q21)?.figures ?? []) if (f.minutes !== null) keys.add(`time:${rounded(f.minutes)}`);
  const hours = answerTo(answers.q26)?.hours ?? null;
  if (hours !== null) keys.add(`time:${rounded(hours * 60)}`);
  const goal = answerTo(answers.q5);
  const bare = new Set(goal === undefined ? [] : Object.values(goal).flatMap((text) => (text.match(/\d[\d.,]*\d|\d/g) ?? []).map(toNumber)));
  return { keys, bare };
}

export const hasInventedAmount = (text: string, known: KnownAmounts): boolean => amountsIn(text).some((a) => !known.keys.has(a.key) && !known.bare.has(a.written));

const SENTENCE_END = /(?<=[.!?…]["”“»)]*)\s+(?=[\p{Lu}\d"„“«(])/u;
/** The text without the sentences `drop` finds. */
export const withoutSentences = (text: string, drop: (sentence: string) => boolean): string =>
  text
    .split(SENTENCE_END)
    .filter((s) => !drop(s))
    .join(" ")
    .trim();

export const withoutInventedAmounts = (text: string, known: KnownAmounts): string => withoutSentences(text, (s) => hasInventedAmount(s, known));

/** The longest duration named, in days; 0 when there is none. */
export function longestDays(text: string): number {
  const days = [...text.matchAll(DURATION)].flatMap((m) => {
    const by = m.groups?.["weeks"] !== undefined ? 7 : m.groups?.["months"] !== undefined ? 30 : 1;
    return [m[1], m[2]].flatMap((raw) => (raw === undefined ? [] : [toNumber(raw) * by]));
  });
  return Math.max(0, ...days);
}
