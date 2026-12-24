import { AgendaPlanSchema, MAX_POINT_SUMMARY, type AgendaPlan, type AgendaTopic, type ProtocolPoint } from "@platform/contracts";
import { ModelGatewayError, type ModelGateway } from "@platform/ai";
import mammoth from "mammoth";
import { z } from "zod";

/** The largest agenda file accepted; a real agenda is a few dozen KB. */
export const MAX_AGENDA_BYTES = 2 * 1024 * 1024;
/** The longest agenda text kept (a 15-topic agenda is about 5000 characters). */
export const MAX_AGENDA_CHARS = 20_000;

/** An agenda file that can't be read, in plain words for the person who uploaded it. */
export class AgendaFileError extends Error {}

const UNSUPPORTED = "This file can't be read as an agenda. Upload a .doc, .docx or .txt file, or paste the text.";

/*
 * Every pattern below runs in linear time: uploaded text is untrusted and up to 2 MB, and a pattern
 * that backtracks over it would stall the server for everyone.
 */

/** A passcode label, with the few words that may sit between it and the value ("Паролата е", "Парола за срещата"). */
const PASS_LABEL = String.raw`(?:passcode|pass\s+code|password|pwd|парол\p{L}*|код\s+за\s+достъп|код|access\s+code|pin)(?:\s+(?:е|is|за\s+\p{L}+))?`;
/** A passcode's value: a token with a digit in it, or a Latin code that ends the line ("abcDEF12", "Xk9#pQ"). */
const PASS_VALUE = String.raw`(?:(?=\S*\d)\S{2,}|[a-z\d!@#$%^&*._-]{4,}\s*$)`;
/**
 * Lines that carry how to join the call rather than what the meeting is about: a meeting ID, a
 * passcode or an invitation to join. They are dropped whole, so the secret never reaches storage or
 * the model. A passcode word counts only as a label: followed by a separator and a code-like value
 * ("Парола: 4829", "Парола – 4829"), or opening the line with the value after it ("Паролата е 4829").
 * So topics such as "Смяна на паролите", "Пароли: нова политика", "3. Политика за пароли 2027" or
 * "Присъединяване се отлага" stay.
 */
const SECRET_LINE = new RegExp(
  [
    String.raw`(?<!\p{L})${PASS_LABEL}\s*[:=#–—-]\s*${PASS_VALUE}`,
    String.raw`^[\s*•·-]*${PASS_LABEL}\s+${PASS_VALUE}`,
    String.raw`meeting\s*id`,
    String.raw`(?<!\p{L})ид\s+на\s+срещата`,
    String.raw`идентификатор\s+на\s+срещата`,
    String.raw`join\s+(?:zoom|the\s+meeting|microsoft\s+teams)`,
    String.raw`присъедин(?:ете|и)\s+се(?!\p{L})`,
    String.raw`присъедин\p{L}*\s+към\s+(?:срещата|разговора|zoom|teams)`,
  ].join("|"),
  "iu",
);
/** Links with a scheme or www. */
const LINK_SCHEME = /\b(?:https?:\/\/|www\.)\S+/giu;
/**
 * A run of domain characters followed by a path ("zoom.us/j/…"). The lookbehind lets a match start
 * only where a run starts, so each character is looked at once; whether the run is a domain is
 * decided in code (see `isDomain`).
 */
const LINK_BARE = /(?<![a-z\d.-])([a-z\d.-]+)\/\S*/giu;
/** File names that look like domains ("отчет.pdf/стр. 2") are references, not links. */
const FILE_EXT = new Set(["doc", "docx", "xls", "xlsx", "ppt", "pptx", "pdf", "txt", "csv", "odt", "ods", "jpg", "jpeg", "png", "zip"]);
const isDomain = (run: string) => {
  const tld = /\.([a-z]{2,})$/iu.exec(run)?.[1];
  return tld !== undefined && !FILE_EXT.has(tld.toLowerCase()) && !run.startsWith(".") && !run.includes("..");
};
/** A Zoom-style meeting number written in groups: "812 3456 7890" (3-4-3/4, never 3-3-3 like an amount). */
const MEETING_NUMBER_GROUPED = /(?<![\d.,:])\d{3}[ -]\d{4}[ -]\d{3,4}(?![\d.,:])/gu;
/** Any 9–11 digit meeting number ("81234567890"), removed only on a line that talks about the call. */
const MEETING_NUMBER = /(?<![\d.,:])\d{3}[ -]?\d{3,4}[ -]?\d{3,4}(?![\d.,:])(?!\s*(?:лв|bgn|eur|€|\$|%|usd|хил|млн|бр))/giu;
const CALL_CONTEXT = /zoom|teams|webex|meet|линк|връзка|(?<!\p{L})(?:id|ид)(?!\p{L})/iu;

/**
 * The agenda without links, meeting IDs and passcodes: the invitation's join details are removed
 * before anything is stored or sent to the model. Everything else is kept as written.
 */
export function stripSecrets(text: string): string {
  const lines = text
    .replaceAll("\r\n", "\n")
    .split("\n")
    .flatMap((line) => {
      if (SECRET_LINE.test(line)) return [];
      const unlinked = line.replaceAll(LINK_SCHEME, "").replaceAll(LINK_BARE, (match: string, run: string) => (isDomain(run) ? "" : match));
      const numbered = unlinked.replaceAll(MEETING_NUMBER_GROUPED, "");
      const stripped = CALL_CONTEXT.test(line) ? numbered.replaceAll(MEETING_NUMBER, "") : numbered;
      const had = stripped !== line;
      const cleaned = stripped.replaceAll(/[ \t]{2,}/gu, " ").trimEnd();
      // A line that was only a link (or a link and its label's colon) goes entirely.
      if (had && !/[\p{L}\d]/u.test(cleaned.replace(/^[^:]*:\s*$/u, ""))) return [];
      return [cleaned];
    });
  return lines
    .join("\n")
    .replaceAll(/\n{3,}/gu, "\n\n")
    .trim();
}

const isOle = (b: Buffer) => b.length > 8 && b.readUInt32BE(0) === 0xd0cf11e0 && b.readUInt32BE(4) === 0xa1b11ae1;
const isZip = (b: Buffer) => b.length > 4 && b.readUInt32BE(0) === 0x504b0304;

/** A character a Word 97 document's text is made of (Latin, Cyrillic, common punctuation, tabs and paragraph marks). */
const textChar = (c: number) =>
  (c >= 0x20 && c < 0x7f) || (c >= 0x400 && c <= 0x4ff) || c === 0x2013 || c === 0x2014 || c === 0x201e || c === 0x201c || c === 0x201d || c === 0x2019 || c === 0x2026 || c === 0xab || c === 0xbb || c === 9 || c === 13 || c === 7 || c === 11;

/**
 * The text of a legacy Word 97 file without a parser: the runs of UTF-16LE text that look like
 * Bulgarian prose (at least three Cyrillic letters in a row). Word stores Cyrillic text as UTF-16,
 * so the agenda's words come out while style and font names (Latin only) and binary data don't.
 * Paragraph and table-cell marks become line breaks.
 */
function docText(buf: Buffer): string {
  const runs: string[] = [];
  let cur = "";
  const flush = () => {
    if (cur.length > 8 && /[Ѐ-ӿ]{3}/u.test(cur)) runs.push(cur);
    cur = "";
  };
  for (let i = 0; i + 1 < buf.length; i += 2) {
    const c = buf.readUInt16LE(i);
    if (!textChar(c)) {
      flush();
      continue;
    }
    cur += c === 13 || c === 7 || c === 11 ? "\n" : String.fromCodePoint(c);
  }
  flush();
  return runs
    .join("\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join("\n");
}

async function docxText(buf: Buffer): Promise<string> {
  // A Word file is a ZIP with word/document.xml; ZIP entry names are stored as plain text.
  if (!buf.includes("word/document.xml")) throw new AgendaFileError(UNSUPPORTED);
  try {
    const { value } = await mammoth.extractRawText({ buffer: buf });
    return value
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .join("\n");
  } catch (error) {
    throw new AgendaFileError(UNSUPPORTED, { cause: error });
  }
}

function plainText(buf: Buffer): string {
  if (buf.subarray(0, 5).toString("latin1") === "%PDF-") throw new AgendaFileError(UNSUPPORTED);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch (error) {
    throw new AgendaFileError(UNSUPPORTED, { cause: error });
  }
  // Text files have no NUL or other control characters apart from tabs and line breaks.
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    if (c < 0x20 && c !== 9 && c !== 10 && c !== 12 && c !== 13) throw new AgendaFileError(UNSUPPORTED);
  }
  return text.replace(/^﻿/u, "").trim();
}

/**
 * The text of an uploaded agenda. The type is read from the file's first bytes, not its name: a
 * legacy Word file (.doc), a Word file (.docx) or UTF-8 text (.txt). Anything else is refused.
 */
export async function agendaText(buf: Buffer): Promise<string> {
  if (!buf.length) throw new AgendaFileError("The file is empty.");
  if (buf.length > MAX_AGENDA_BYTES) throw new AgendaFileError("The agenda file is larger than 2 MB.");
  const text = isOle(buf) ? docText(buf) : isZip(buf) ? await docxText(buf) : plainText(buf);
  if (!text.trim()) throw new AgendaFileError("No text was found in the agenda file. Paste the text instead.");
  return text;
}

// --- Reading the agenda's text into a plan (one model call; a person checks the table before it is saved).

/** The model's answer could not be read as an agenda, in plain words. */
export class AgendaParseError extends Error {}

/**
 * The agenda reader's instructions. The agenda's own words are kept: titles verbatim, nothing
 * invented, missing fields left empty, and the generic role definitions some agendas carry
 * ("Инициатор – who raises a topic") are not people.
 */
const AGENDA_PROMPT = `Разчиташ ДНЕВЕН РЕД на фирмена среща и го превръщаш в структурирани данни.

Правила:
- Заглавията на темите копирай дословно, както са написани в дневния ред, без номера пред тях.
- Не измисляй теми, хора или стойности. Поле, което липсва в дневния ред, остави празен низ ("") или празен списък ([]).
- participants: всички участници в срещата, по един човек на елемент, с имената точно както са изписани.
- roles: chair е водещият на срещата, secretary е протоколчикът, timekeeper е отговорникът за спазване на времето.
- Общите определения на роли (например какво е „Инициатор“ или „Собственик на тема“) не са хора: не ги вписвай като участници, роли или собственици.
- owners: собственикът или собствениците на темата като списък. Група (например „Ръководители филиали“ или „Всички“) е един елемент.
- attendees: присъстващите на темата, както са написани. goal: целта на темата. duration: времетраенето („15 мин.“). until: до колко часа („10:30“).
- date: датата на срещата във формат ДД.ММ.ГГГГ; time: началният час във формат ЧЧ:ММ; place: мястото.

Отговори САМО с един JSON обект, без текст преди или след него, в тази форма:
{"place": "…", "date": "ДД.ММ.ГГГГ", "time": "ЧЧ:ММ", "participants": ["…"],
 "roles": {"chair": "…", "secretary": "…", "timekeeper": "…"},
 "topics": [{"title": "…", "owners": ["…"], "attendees": "…", "goal": "…", "duration": "…", "until": "…"}]}`;

/** Text, a number written as text, or "" for anything else the model wrote. */
const anything = z.unknown().optional();
const str = anything.transform((v) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : ""));
const strings = (v: unknown[]) => v.flatMap((x) => (typeof x === "string" ? [x] : []));
/** A list the model may write as an array or as one string separated by commas, semicolons or lines. */
const list = anything.transform((v) => (typeof v === "string" ? v.split(/[,;\n]/u) : Array.isArray(v) ? strings(z.array(z.unknown()).parse(v)) : []));
const RawRoles = z.object({ chair: str, secretary: str, timekeeper: str });
const RawTopic = z.object({ title: str, owners: list, attendees: str, goal: str, duration: str, until: str });
const RawAgenda = z.object({
  place: str,
  date: str,
  time: str,
  participants: list,
  roles: anything.transform((v) => RawRoles.safeParse(v).data ?? { chair: "", secretary: "", timekeeper: "" }),
  topics: anything.transform((v) => z.array(z.unknown()).safeParse(v).data ?? []),
});
type RawAgenda = z.infer<typeof RawAgenda>;

/** A role's name rather than a person ("Инициатор", "Собственик на темата – …"). */
const GENERIC_ROLE = /^(инициатор|собственик на тема(та)?|водещ(ия)?|протоколчик|отговорник за (спазване на )?времето|timekeeper)(?=$|[\s,:\-–—])/iu;
const person = (v: string, max = 200) => {
  const t = v.trim();
  return !t || GENERIC_ROLE.test(t) ? "" : t.slice(0, max);
};
const people = (v: string[], max: number) =>
  [
    ...new Set(
      v.flatMap((x) => {
        const p = person(x);
        return p ? [p] : [];
      }),
    ),
  ].slice(0, max);
/** "3.3.2027 г." becomes "03.03.2027"; anything that isn't a date becomes "". */
const dateOf = (v: string) => {
  const m = /(\d{1,2})\.(\d{1,2})\.(\d{4})/u.exec(v);
  return m ? `${(m[1] ?? "").padStart(2, "0")}.${(m[2] ?? "").padStart(2, "0")}.${m[3] ?? ""}` : "";
};
/** "9:30 ч." becomes "09:30"; anything that isn't a time becomes "". */
const timeOf = (v: string) => {
  const m = /(\d{1,2})[:.](\d{2})/u.exec(v);
  return m ? `${(m[1] ?? "").padStart(2, "0")}:${m[2] ?? ""}` : "";
};
/** A topic title without the number the agenda put in front of it ("3. ", "3) ", "Т. 3 "). */
const titleOf = (v: string) =>
  v
    .trim()
    .replace(/^(т\.\s*)?\d{1,2}\s*[.)]\s*/iu, "")
    .trim()
    .slice(0, 300);

const NOT_AN_AGENDA = "The agenda couldn't be read into a table. Try again, or check the agenda text.";

/** The first JSON object in the model's answer (models sometimes wrap it in a code fence or a sentence), read leniently. */
function readAnswer(text: string): RawAgenda {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new AgendaParseError(NOT_AN_AGENDA);
  let value: unknown;
  try {
    value = JSON.parse(text.slice(start, end + 1));
  } catch (error) {
    throw new AgendaParseError(NOT_AN_AGENDA, { cause: error });
  }
  const parsed = RawAgenda.safeParse(value);
  if (!parsed.success) throw new AgendaParseError(NOT_AN_AGENDA);
  return parsed.data;
}

/**
 * Reads the agenda's text into a plan with one model call. Links and passcodes are removed before
 * the text is sent. The plan is returned for a person to check; nothing is saved here. The date
 * and time are the agenda's (dd.mm.yyyy and HH:MM), or "" when it gives none.
 */
export async function parseAgenda(input: { model: ModelGateway; text: string; signal?: AbortSignal }): Promise<{ plan: AgendaPlan; date: string; time: string }> {
  const text = stripSecrets(input.text).slice(0, MAX_AGENDA_CHARS);
  if (!text) throw new AgendaParseError("There is no agenda text to read. Paste it or upload the agenda file first.");
  let answer: string;
  try {
    ({ text: answer } = await input.model.generate({
      system: AGENDA_PROMPT,
      messages: [{ role: "user", content: `Дневен ред:\n<agenda>\n${text}\n</agenda>\n\nВърни данните като JSON.` }],
      maxOutputTokens: 16_000,
      signal: input.signal,
    }));
  } catch (error) {
    const kind = error instanceof ModelGatewayError ? error.kind : "unavailable";
    const message = kind === "timeout" ? "The model took too long to read the agenda. Try again." : "The model couldn't be reached to read the agenda. Try again in a minute.";
    throw new AgendaParseError(message, { cause: error });
  }
  const raw = readAnswer(answer);
  const topics = raw.topics.flatMap((t) => {
    const topic = RawTopic.safeParse(t);
    if (!topic.success) return [];
    const title = titleOf(topic.data.title);
    if (!title) return [];
    return [
      {
        title,
        owners: people(topic.data.owners, 30),
        attendees: topic.data.attendees.trim().slice(0, 1000),
        goal: topic.data.goal.trim().slice(0, 1000),
        duration: topic.data.duration.trim().slice(0, 100),
        until: topic.data.until.trim().slice(0, 100),
      },
    ];
  });
  if (!topics.length) throw new AgendaParseError("The model found no topics in the agenda. Check the agenda text, or add the topics to the table by hand.");
  const plan = AgendaPlanSchema.parse({
    place: raw.place.trim().slice(0, 300),
    participants: people(raw.participants, 100),
    roles: { chair: person(raw.roles.chair), secretary: person(raw.roles.secretary), timekeeper: person(raw.roles.timekeeper) },
    topics: topics.slice(0, 50),
  });
  return { plan, date: dateOf(raw.date), time: timeOf(raw.time) };
}

// --- The protocol follows the agenda: enforced in code after the model has written it.

/** A point as the model wrote it, with the number and off-agenda mark it gave. */
export interface ModelPoint {
  /** The number the model gave the point; null when it gave none. */
  number: number | null;
  /** The model marked it as a topic outside the agenda. */
  extra: boolean;
  point: ProtocolPoint;
}

/** The protocol's points after the agenda was enforced, and where each model point ended up. */
export interface AgendaPoints {
  points: ProtocolPoint[];
  /** Model point index → its point's place (1-based). */
  positions: Map<number, number>;
}

const normal = (s: string) => s.toLowerCase().replaceAll(/[^\p{L}\d]+/gu, " ").trim();
/** Word stems of a title: words of three letters or more, cut to five (Bulgarian endings vary: "продажби", "продажбите"). */
const stems = (s: string) => new Set(normal(s).split(" ").flatMap((w) => (w.length >= 3 ? [w.slice(0, 5)] : [])));
/** How alike two titles are, from 0 to 1 (the Dice coefficient of their word stems). */
function likeness(a: string, b: string): number {
  const x = stems(a);
  const y = stems(b);
  if (!x.size || !y.size) return 0;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return (2 * shared) / (x.size + y.size);
}

/** The agenda topic a model point is about, or undefined when it is about none of them. */
function topicOf(topics: AgendaTopic[], mp: ModelPoint, claimed: Set<number>): number | undefined {
  const title = normal(mp.point.title);
  const exact = topics.findIndex((t) => normal(t.title) === title);
  if (title && exact >= 0) return exact;
  if (mp.extra) return undefined;
  const byNumber = mp.number !== null && mp.number >= 1 && mp.number <= topics.length ? mp.number - 1 : undefined;
  const numbered = byNumber === undefined ? undefined : topics[byNumber];
  if (byNumber !== undefined && numbered && (!title || likeness(mp.point.title, numbered.title) >= 0.3)) return byNumber;
  let best: number | undefined;
  let bestScore = 0;
  topics.forEach((t, i) => {
    const score = likeness(mp.point.title, t.title);
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  });
  if (best !== undefined && bestScore >= 0.5) return best;
  // A number the model gave to an otherwise unclaimed topic, when the title says nothing either way.
  if (byNumber !== undefined && !claimed.has(byNumber)) return byNumber;
  return undefined;
}

/**
 * Makes the protocol's points follow the agenda, whatever order or numbering the model used:
 * points 1…N are exactly the agenda's topics, in order, with the agenda's titles and owners. A
 * model point is matched to a topic by an identical title, by its number when the titles agree,
 * by a clearly similar title, or by its number alone. Two model points about one topic are
 * joined. A topic nobody spoke about keeps its point with `notDiscussed` as its summary. Points
 * about no topic follow the agenda, marked `extra`.
 *
 * `positions` maps each model point (by its index) to its point's place in the result (1-based),
 * so the tasks can point at the right place.
 */
export function enforceAgendaPlan(topics: AgendaTopic[], modelPoints: ModelPoint[], options: { notDiscussed: string; newId: () => string }): AgendaPoints {
  const agenda: (ProtocolPoint | undefined)[] = topics.map(() => undefined);
  const extras: { index: number; point: ProtocolPoint }[] = [];
  const claimed = new Set<number>();
  const topicFor = new Map<number, number>();
  modelPoints.forEach((mp, index) => {
    const i = topicOf(topics, mp, claimed);
    if (i === undefined) {
      extras.push({ index, point: { ...mp.point, owners: undefined, extra: true } });
      return;
    }
    claimed.add(i);
    topicFor.set(index, i);
    const had = agenda[i];
    agenda[i] = had
      ? {
          ...had,
          summary: [had.summary, mp.point.summary].filter(Boolean).join("\n\n").slice(0, MAX_POINT_SUMMARY),
          items: [...had.items, ...mp.point.items].slice(0, 100),
        }
      : mp.point;
  });
  const points: ProtocolPoint[] = topics.map((t, i) => {
    const p = agenda[i];
    const base = p ?? { id: options.newId(), title: "", summary: options.notDiscussed, items: [] };
    const point: ProtocolPoint = { id: base.id, title: t.title, summary: base.summary || options.notDiscussed, items: base.items };
    if (t.owners.length) point.owners = t.owners;
    return point;
  });
  const positions = new Map<number, number>();
  modelPoints.forEach((_, index) => {
    const topic = topicFor.get(index);
    if (topic !== undefined) positions.set(index, topic + 1);
    const e = extras.findIndex((x) => x.index === index);
    if (e >= 0) positions.set(index, topics.length + e + 1);
  });
  for (const e of extras) points.push(e.point);
  return { points: points.slice(0, 50), positions };
}
