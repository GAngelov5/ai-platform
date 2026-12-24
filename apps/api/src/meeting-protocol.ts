import { randomUUID } from "node:crypto";
import {
  PROTOCOL_LABELS,
  type MeetingDetails,
  type MeetingProtocol,
  type ProtocolLabel,
  type TranscriptSegment,
} from "@platform/contracts";
import { ModelGatewayError, type ModelGateway } from "@platform/ai";
import { z } from "zod";

export const clock = (seconds: number) => {
  const s = Math.max(0, Math.round(seconds));
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((n) => String(n).padStart(2, "0")).join(":");
};

const fromClock = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  const m = typeof v === "string" ? /^\s*\[?(?:(\d{1,2}):)?(\d{1,2}):(\d{2})\]?\s*$/.exec(v) : null;
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
};

export interface TranscriptTurn {
  speaker: string;
  start: number;
  end: number;
  text: string;
}

/** Consecutive lines of one speaker with short pauses become one turn. */
export function transcriptTurns(segments: TranscriptSegment[], unknownSpeaker = "Unknown speaker"): TranscriptTurn[] {
  const turns: TranscriptTurn[] = [];
  for (const seg of segments) {
    const speaker = seg.speaker ?? unknownSpeaker;
    const cur = turns.at(-1);
    if (cur && cur.speaker === speaker && seg.start - cur.end < 4) {
      cur.text += ` ${seg.text}`;
      cur.end = seg.end;
    } else {
      turns.push({ speaker, start: seg.start, end: seg.end, text: seg.text });
    }
  }
  return turns;
}

/** The labels as the protocol prints them (the company's format is Bulgarian). */
export const LABEL_TEXT: Record<ProtocolLabel, { bg: string; en: string }> = {
  decision: { bg: "РЕШЕНИЕ", en: "DECISION" },
  task: { bg: "ЗАДАЧА", en: "TASK" },
  important: { bg: "ВАЖНО", en: "IMPORTANT" },
  data: { bg: "ДАННИ", en: "DATA" },
  campaign: { bg: "КАМПАНИЯ", en: "CAMPAIGN" },
  info: { bg: "ИНФОРМАЦИЯ", en: "INFORMATION" },
};

const labelOf = (v: unknown): ProtocolLabel | null => {
  const t = String(v ?? "").trim().toUpperCase();
  for (const code of PROTOCOL_LABELS) {
    if (t === code.toUpperCase() || t === LABEL_TEXT[code].bg || t === LABEL_TEXT[code].en) return code;
  }
  return null;
};

/**
 * The minute-taker's instructions, from the company's own protocol tool: the established
 * format (numbered points, labelled items, the tasks table) and how to read an automatic
 * transcript. The answer is one JSON object (the platform's model has no schema mode).
 */
const SYSTEM_PROMPT = `Ти си опитен протоколчик в българска търговска компания. Получаваш автоматичен транскрипт на среща (разпознаване на говор, с етикети на говорители) и съставяш официален ПРОТОКОЛ на български език в установения фирмен формат.

Формат на протокола:
- Заглавна част: вид на срещата, дата, час, участници.
- Номерирани точки (1., 2., 3. …). Ако е даден дневен ред, следвай неговите точки и номерация; иначе определи точките сам по темите в разговора. Всяка самостоятелна тема или отчет (например всеки филиал, отдел или клиент, обсъждан отделно) е отделна точка; не обединявай различни теми в една точка.
- За всяка точка: обобщение на дискусията (5–7 изречения) в безличен, официален протоколен стил („Справката се разгледа…“, „Търговците дадоха обратна връзка…“), без дословни цитати и без реплики. Обобщението казва кой какво докладва или предложи, кои клиенти, машини и продукти се споменаха, какви проблеми се изказаха и до какво се стигна. Пропускай второстепенните подробности и не преразказвай дословно решенията и задачите — те са в елементите под него.
- След обобщението — отделни елементи с етикет:
  • РЕШЕНИЕ — взето решение („На [клиент] се дава срок до …“).
  • ЗАДАЧА — всяко действие, което някой пое или което беше възложено, с отговорник и срок, ако са казани. Записвай и задачите без срок.
  • ВАЖНО — правило или указание, което важи занапред („Официална писмена комуникация … само по имейл“).
  • ДАННИ — конкретни числа/показатели, споменати на срещата (суми, проценти, бройки, количества, цени, срокове); всяко значимо число като отделен елемент.
  • КАМПАНИЯ — маркетингова активност или промоция.
  • ИНФОРМАЦИЯ — съобщение, което не е решение или задача.
- Накрая таблица „Отчитане изпълнението на задачите“: ВСИЧКИ задачи от точките, номерирани последователно, с отговорник и срок. Ако отговорник или срок не са казани, напиши „—“ и добави въпрос в "questions".

Правила:
- Транскриптът е автоматичен и съдържа грешки в разпознаването (имена, числа, термини, числа изписани с думи, английски думи изписани на кирилица). Поправяй очевидните грешки по контекст. Числата пиши с цифри (30.07.2026, 8%, 2 трактора).
- Говорителите са „Говорител 1“, „Говорител 2“… освен ако не са преименувани (тогава редът е „Говорител 1 (Име)“). В протокола НЕ пиши „Говорител N“; ако ролята/името на говорителя е известно — използвай го като отговорник, иначе използвай роля от контекста („Всеки филиал“, „Отговорен търговец“, „Търговски директор“). Когато някой е повикан по име („Мария, ще подготвиш ли…?“) и следващият говорител се съгласи, отговорникът е това име.
- Протоколът трябва да е пълен: включвай всички споменати имена на клиенти, машини и модели, суми, проценти, количества и дати, които имат значение за решенията и задачите.
- Не измисляй факти, които не са казани. При съмнение (неразбрано число, противоречие, неясен отговорник) формулирай кратък въпрос в "questions" с номер на точката.
- Пропускай небрежни реплики, поздрави, технически проблеми с връзката.
- Дати и срокове: пиши всяка дата във формат ДД.ММ.ГГГГ (05.01.2027), без „г.“ и без името на месеца. Превръщай относителни срокове („до петък“, „края на месеца“, „следващата седмица“) в конкретни дати, когато датата на срещата го позволява; иначе ги запази дословно.
- Пиши на правилен книжовен български език.

Отговори САМО с един JSON обект, без текст преди или след него, в тази форма:
{"meeting_type": "…", "date": "ДД.ММ.ГГГГ", "time": "ЧЧ:ММ ч.", "participants": ["…"],
 "points": [{"number": 1, "title": "…", "summary": "…", "items": [{"label": "РЕШЕНИЕ", "text": "…", "at": "чч:мм:сс"}]}],
 "tasks": [{"number": 1, "task": "…", "owner": "…", "deadline": "…", "point": 1, "origin": "от срещата", "at": "чч:мм:сс"}],
 "questions": [{"point": "1", "question": "…"}]}
- label е един от: ${PROTOCOL_LABELS.map((l) => LABEL_TEXT[l].bg).join(", ")}.
- point в tasks е номерът на точката, от която идва задачата (0 ако няма).
- origin: „от срещата“, „пренесена от минала среща“ и т.н.
- at: часът на реда от транскрипта, където е казано или договорено, копиран точно от началото на реда („чч:мм:сс“).`;

/** An added transcript may have no times (and no speakers): then there is nothing to point back to. */
const UNTIMED = "\n\nВАЖНО: транскриптът е без часове. Във всички \"at\" пиши null.";

const ENGLISH = "\n\nВАЖНО: срещата е на английски език. Напиши целия протокол (заглавия, обобщения, елементи, задачи и въпроси) на английски; етикетите остават същите.";

/** The details people gave, the agenda, speaker names and the transcript, as the company tool sends them. */
export function protocolPrompt(input: {
  details: MeetingDetails;
  speakerNames: Record<string, string>;
  turns: TranscriptTurn[];
  /** The lines carry times (an added transcript may not). */
  timed?: boolean;
  /** The lines carry speakers (an added transcript may be plain paragraphs). */
  named?: boolean;
}): string {
  const d = input.details;
  const known: [string, string][] = [
    ["Вид", d.meetingType],
    ["Дата", d.date],
    ["Час", d.time],
    ["Участници", d.participants.replace(/\s*\n\s*/g, ", ")],
  ];
  const parts = ["Данни за срещата:", ...known.filter(([, v]) => v.trim()).map(([k, v]) => `- ${k}: ${v.trim()}`)];
  const missing = known.filter(([, v]) => !v.trim()).map(([k]) => k);
  if (missing.length) {
    parts.push(
      `- Не са дадени: ${missing.join(", ")}. Изведи ги от разговора, ако са казани; иначе остави съответното поле празен низ ("") — не пиши „не е посочен“ и подобни.`,
    );
  }
  if (d.agenda.trim()) parts.push("", "Дневен ред (от поканата):", d.agenda.trim());
  if (d.notes.trim()) parts.push("", "Допълнителни указания от протоколчика:", d.notes.trim());
  const names = Object.entries(input.speakerNames).filter(([, v]) => v.trim());
  if (names.length) parts.push("", "Известни говорители:", ...names.map(([k, v]) => `- ${k} = ${v.trim()}`));
  const transcript = input.turns.map((t) => {
    const name = input.speakerNames[t.speaker]?.trim();
    const time = input.timed === false ? "" : `[${clock(t.start)}] `;
    if (input.named === false) return `${time}${t.text.trim()}`;
    return `${time}${name ? `${t.speaker} (${name})` : t.speaker}: ${t.text.trim()}`;
  });
  parts.push("", "Транскрипт:", "<transcript>", ...transcript, "</transcript>", "", "Състави протокола като JSON.");
  return parts.join("\n");
}

const str = z.preprocess((v) => (v == null ? "" : typeof v === "number" ? String(v) : v), z.string()).catch("");
const RawItem = z.object({ label: z.unknown(), text: str, at: z.unknown().optional() });
const RawPoint = z.object({ title: str, summary: str, items: z.array(z.unknown()).catch([]) });
const RawTask = z.object({ task: str, owner: str, deadline: str, point: z.unknown().optional(), origin: str, at: z.unknown().optional() });
const RawQuestion = z.object({ point: str, question: str });
const RawProtocol = z.object({
  meeting_type: str,
  date: str,
  time: str,
  participants: z.union([z.array(z.unknown()), z.string()]).catch([]),
  points: z.array(z.unknown()).catch([]),
  tasks: z.array(z.unknown()).catch([]),
  questions: z.array(z.unknown()).catch([]),
});

/** A failure to show the person, in plain words. */
export class MeetingProtocolError extends Error {}

const NOT_A_PROTOCOL = "The model's answer wasn't a protocol. Try again.";

/** The first JSON object in the model's answer (models sometimes wrap it in a code fence or a sentence). */
function parseObject(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new MeetingProtocolError(NOT_A_PROTOCOL);
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new MeetingProtocolError(NOT_A_PROTOCOL);
  }
}

const id = () => randomUUID().slice(0, 8);
/** Every date as dd.mm.yyyy: "5.1.2027 г." becomes "05.01.2027". */
const DATE = /(?<!\d)(\d{1,2})\.(\d{1,2})\.(\d{4})(?!\d)(?:\s*г\.?(?![\p{L}]))?/gu;
const dates = (v: string) => v.replaceAll(DATE, (_, d: string, m: string, y: string) => `${d.padStart(2, "0")}.${m.padStart(2, "0")}.${y}`);
const cut = (v: string, max: number) => dates(v.trim()).slice(0, max);
/** "—", "null", "няма" and the like mean nobody said it: the table shows it empty and asks. */
const said = (v: string, max: number) => {
  const t = v.trim();
  return /^(—|-|–|null|none|n\/a|няма|не е посочен[ао]?|неизвестн[оа])$/i.test(t) ? "" : dates(t).slice(0, max);
};

/**
 * Writes the meeting's protocol in the company's format from its transcript, the details
 * people gave and the names they put to the voices. Times are tied to the line where
 * something was said (or left empty when the model's time matches no line).
 */
export async function writeMeetingProtocol(input: {
  model: ModelGateway;
  segments: TranscriptSegment[];
  details: MeetingDetails;
  speakerNames: Record<string, string>;
  language: "bg" | "en" | "auto";
  signal?: AbortSignal;
}): Promise<MeetingProtocol> {
  const turns = transcriptTurns(input.segments);
  const timed = input.segments.some((s) => s.end > 0);
  const named = input.segments.some((s) => s.speaker);
  if (!turns.length) throw new MeetingProtocolError("Nothing was said in this meeting, so there is no protocol to write.");
  let text: string;
  try {
    ({ text } = await input.model.generate({
      system: SYSTEM_PROMPT + (timed ? "" : UNTIMED) + (input.language === "en" ? ENGLISH : ""),
      messages: [{ role: "user", content: protocolPrompt({ details: input.details, speakerNames: input.speakerNames, turns, timed, named }) }],
      // Gemini counts its reasoning against this, and a long meeting's protocol runs to 10k+ tokens.
      maxOutputTokens: 60_000,
      signal: input.signal,
    }));
  } catch (err) {
    const kind = err instanceof ModelGatewayError ? err.kind : "unavailable";
    throw new MeetingProtocolError(
      kind === "timeout"
        ? "The model took too long to write the protocol. Try again."
        : "The model couldn't be reached to write the protocol. Try again in a minute.",
    );
  }
  const parsed = RawProtocol.safeParse(parseObject(text));
  if (!parsed.success) throw new MeetingProtocolError(NOT_A_PROTOCOL);
  const raw = parsed.data;

  // A time must be one where someone started speaking (to the second, give or take a little).
  const starts = [...new Set(turns.map((t) => Math.round(t.start)).concat(input.segments.map((s) => Math.round(s.start))))].sort((a, b) => a - b);
  const anchor = (v: unknown): number | null => {
    const s = timed ? fromClock(v) : null;
    if (s == null) return null;
    let best: number | undefined;
    for (const x of starts) if (best === undefined || Math.abs(x - s) < Math.abs(best - s)) best = x;
    return best !== undefined && Math.abs(best - s) <= 3 ? best : null;
  };

  const points = raw.points.flatMap((p) => {
    const point = RawPoint.safeParse(p);
    if (!point.success || !(point.data.title.trim() || point.data.summary.trim())) return [];
    const items = point.data.items.flatMap((i) => {
      const item = RawItem.safeParse(i);
      const label = item.success ? labelOf(item.data.label) : null;
      if (!item.success || !label || !item.data.text.trim()) return [];
      // Models sometimes repeat the label in the text ("Решение: …").
      const text = item.data.text.replace(new RegExp(`^\\s*(${LABEL_TEXT[label].bg}|${LABEL_TEXT[label].en})\\s*[:\\-–—]\\s*`, "iu"), "");
      if (!text.trim()) return [];
      return [{ id: id(), label, text: cut(text, 2000), at: anchor(item.data.at) }];
    });
    return [{ id: id(), title: cut(point.data.title, 300), summary: cut(point.data.summary, 5000), items: items.slice(0, 100) }];
  });
  const tasks = raw.tasks.flatMap((t) => {
    const task = RawTask.safeParse(t);
    if (!task.success || !task.data.task.trim()) return [];
    const n = Number(task.data.point);
    return [
      {
        id: id(),
        task: cut(task.data.task, 1000),
        owner: said(task.data.owner, 200),
        deadline: said(task.data.deadline, 100),
        point: Number.isInteger(n) && n >= 0 && n <= Math.min(100, points.length) ? n : 0,
        origin: cut(task.data.origin, 200),
        at: anchor(task.data.at),
        done: false,
      },
    ];
  });
  const questions = raw.questions.flatMap((q) => {
    const question = RawQuestion.safeParse(q);
    if (!question.success || !question.data.question.trim()) return [];
    return [{ id: id(), point: cut(question.data.point, 50), question: cut(question.data.question, 1000), status: "open" as const }];
  });
  const participants = (typeof raw.participants === "string" ? raw.participants.split(/[,\n]/) : raw.participants.map((p) => (typeof p === "string" ? p : "")))
    .map((p) => p.trim().slice(0, 200))
    .filter(Boolean);
  if (!points.length && !tasks.length) throw new MeetingProtocolError(NOT_A_PROTOCOL);

  return {
    meetingType: cut(raw.meeting_type, 200),
    date: cut(raw.date, 50),
    time: cut(raw.time, 50),
    participants: participants.slice(0, 100),
    points: points.slice(0, 50),
    tasks: tasks.slice(0, 200),
    questions: questions.slice(0, 100),
    generatedAt: new Date().toISOString(),
    editedAt: null,
  };
}
