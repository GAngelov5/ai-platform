import { randomUUID } from "node:crypto";
import {
  MAX_POINT_SUMMARY,
  PROTOCOL_LABELS,
  type AgendaPlan,
  type MeetingDetails,
  type MeetingProtocol,
  type ProtocolLabel,
  type ProtocolPoint,
  type ProtocolDetail,
  type ProtocolTaskKind,
  type ProtocolTimes,
  type TranscriptSegment,
} from "@platform/contracts";
import { ModelGatewayError, type ModelGateway } from "@platform/ai";
import { z } from "zod";
import { enforceAgendaPlan, type ModelPoint } from "./meeting-agenda.js";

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
 * How long a point's summary is: a detailed protocol keeps every report's substance, like the
 * company's approved protocols; a short one keeps the gist and leaves out the minor details.
 */
const LENGTH: Record<ProtocolDetail, string> = {
  detailed:
    "Дължината следва тежестта на темата, както при опитен протоколчик, а не шаблон: кратко съобщение или тема без истинска дискусия — едно-две изречения; тема, по която се говори дълго, със спорове, предложения, числа и решения — подробно, колкото е нужно, за да се разбере какво се обсъди и защо се стигна до решението. Точките не трябва да са еднакво дълги. Запази контекста и причините за решенията (кой възрази и защо, какво се реши да се изпробва) и същината на всеки доклад: кой какво докладва, конкретните клиенти, машини, суми, количества, срокове и проблеми. Не свеждай доклада на филиал или отдел до едно-две изречения, когато е говорено повече.",
  short:
    "Дължината следва обсъждането: 2–4 изречения за кратка тема и колкото е нужно за дълга. Запази контекста и причините за решенията (кой възрази и защо, какво се реши да се изпробва) и пропускай второстепенните подробности.",
};

/** Without an agenda, the model finds the points itself: a point per branch, department or client discussed separately. */
const POINTS_FREE =
  "- Номерирани точки (1., 2., 3. …). Ако е даден дневен ред, следвай неговите точки и номерация; иначе определи точките сам по темите в разговора. Всяка самостоятелна тема или отчет (например всеки филиал, отдел или клиент, обсъждан отделно) е отделна точка; не обединявай различни теми в една точка.";

/** With an agenda: a point per agenda topic, and the branches or departments inside a topic as its sub-paragraphs. */
const POINTS_AGENDA =
  "- Номерирани точки (1., 2., 3. …), по една за всяка тема от дневния ред, в неговия ред и с неговите заглавия. Тема, която обхваща няколко филиала или отдела, се пише в една точка с кратък подабзац за всеки филиал или отдел, започващ с „Филиал – Име“ (кой докладва), последван от неговия доклад.";

/**
 * The minute-taker's instructions: the established format (numbered points,
 * labelled items, the tasks table), who said what, how long a summary is, and how to read an
 * automatic transcript. The agenda and no-agenda versions differ only in how the points are made.
 * The answer is one JSON object (the platform's model has no schema mode).
 */
export function protocolSystemPrompt(opts: { agenda: boolean; detail?: ProtocolDetail }): string {
  return `Ти си опитен протоколчик в българска търговска компания. Получаваш автоматичен транскрипт на среща (разпознаване на говор, с етикети на говорители) и съставяш официален ПРОТОКОЛ на български език в установения фирмен формат.

Формат на протокола:
- Заглавна част: вид на срещата, дата, час, участници.
${opts.agenda ? POINTS_AGENDA : POINTS_FREE}
- За всяка точка: обобщение на дискусията в официален протоколен стил, в сегашно време и в реда на обсъждането, без дословни цитати и без реплики. ${LENGTH[opts.detail ?? "detailed"]} Обобщението казва кои клиенти, машини и продукти се споменаха, какви проблеми се изказаха и до какво се стигна. Числата остават в текста на обобщението. Не преразказвай дословно решенията — те са в елементите под него. Задачите не се пишат в точките: те са само в таблицата накрая.
- След обобщението, в края на точката — отделни елементи с етикет:
  • РЕШЕНИЕ — само обвързващо решение: ново правило, ставка, цена, дата или срок, период, одобрен разход или промяна в политика, по която хората трябва да действат. Договорки, които само приключват текущото обсъждане, остават в обобщението („Решава се…“).
  • ВАЖНО — правило или указание, което важи занапред („Официална писмена комуникация … само по имейл“).
  • ДАННИ — само числа и показатели, които ги няма в обобщението (суми, проценти, бройки, количества, цени). Число, което вече е в обобщението, не се повтаря като ДАННИ.
  • КАМПАНИЯ — маркетингова активност или промоция.
  • ИНФОРМАЦИЯ — съобщение, което не е решение или задача.
- Задача е само действие, изрично възложено на конкретен човек, филиал или екип или поето от него, обикновено със срок („Всички екипи за броене … до 06.12.2026“). Пожелания и общи намерения („ще видим“, „трябва да се обърне внимание“, „ще проверим“ без отговорник) не са задачи — те остават в обобщението.
- Накрая таблица „Отчитане изпълнението на задачите“: ВСИЧКИ задачи от срещата, номерирани последователно, с отговорник и срок. Таблицата е само за задачи: решенията НЕ влизат в нея — те са само в точката си, като РЕШЕНИЕ. Отговорниците може да са няколко души или група („Ръководители филиали“, „Всички“); върни ги като списък в "owners". Ако отговорник или срок на задача не са казани, напиши „—“ и добави въпрос в "questions".

Кой какво казва (около 3 изказвания с име на 1 безлично):
- С име: доклади, информация, мнения, възражения, въпроси и предложения. Използвай глаголи като „споделя“, „информира“, „уточнява“, „обръща внимание“, „взема отношение“, „апелира“, „счита“, „се интересува“. При първото споменаване в точката пиши пълното име, после може само първото име.
- Безлично: общото обсъждане, общо постигнатите решения и съдържанието на слайдовете („Обсъжда се…“, „Коментира се…“, „Решава се…“, „Показва се…“).
- Решение, взето от един човек, се приписва на него („… дава разрешение“).
- Използвай само имена от дневния ред или от известните говорители. Ако не е ясно кой е говорил, пиши безлично; не гадай.
- Редовете с етикет РЕШЕНИЕ са безлични: отговорниците са в таблицата.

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
 "tasks": [{"number": 1, "task": "…", "owners": ["…"], "deadline": "…", "point": 1, "origin": "от срещата", "at": "чч:мм:сс"}],
 "questions": [{"point": "1", "question": "…"}]}
- label е един от: ${PROTOCOL_LABELS.filter((l) => l !== "task").map((l) => LABEL_TEXT[l].bg).join(", ")}. Задачите не са елементи на точките, а редове в tasks.
- point в tasks е номерът на точката, от която идва задачата (0 ако няма).
- origin: „от срещата“, „пренесена от минала среща“ и т.н.
- at: часът на реда от транскрипта, където е казано или договорено, копиран точно от началото на реда („чч:мм:сс“).`;
}

/** An added transcript may have no times (and no speakers): then there is nothing to point back to. */
const UNTIMED = "\n\nВАЖНО: транскриптът е без часове. Във всички \"at\" пиши null.";

const ENGLISH = "\n\nВАЖНО: срещата е на английски език. Напиши целия протокол (заглавия, обобщения, елементи, задачи и въпроси) на английски; етикетите остават същите.";

/** What a protocol says under an agenda topic nobody spoke about. */
export const NOT_DISCUSSED = { bg: "Точката не беше обсъдена.", en: "The point was not discussed." } as const;

/**
 * With an agenda: its topics are the protocol's fixed points (the code enforces this afterwards
 * too), off-agenda topics come after them, names come from the agenda, and the actual start,
 * break and end times are read from the transcript.
 */
const AGENDA_RULES = `

Даден е дневен ред с фиксирани точки:
- Точките на протокола са точно темите от дневния ред, в същия ред и със същите заглавия; "number" е номерът на темата в дневния ред.
- Под всяка точка опиши какво беше обсъдено по тази тема, дори ако е обсъдена извън реда. Ако няколко теми са представени заедно, опиши всяка в нейната точка, а в по-късната кажи това („Обсъдена заедно с точка 9 от дневния ред.“).
- Ако тема не беше обсъдена, напиши в обобщението само „${NOT_DISCUSSED.bg}“ и не добавяй елементи.
- Теми, обсъдени извън дневния ред, запиши след последната точка на дневния ред като допълнителни точки с "extra": true.
- Имена: използвай само имената от дневния ред или от известните говорители, изписани точно така. Ако не е ясно кой е говорил, използвай роля или задай въпрос в "questions"; не гадай.
- Часове: ако от транскрипта личи кога срещата реално започна, кога беше почивката и кога приключи, върни ги в "times": {"start": "ЧЧ:ММ", "break": "ЧЧ:ММ – ЧЧ:ММ", "end": "ЧЧ:ММ"}; иначе остави празни низове.
- В "participants" върни участниците от дневния ред.`;

/** The agenda's fixed points, its roles and the names to spell exactly as written. */
function agendaBlock(plan: AgendaPlan): string[] {
  const topics = plan.topics.map((t, i) => {
    const owners = t.owners.length ? ` — собственик: ${t.owners.join(", ")}` : "";
    const goal = t.goal ? `; цел: ${t.goal}` : "";
    return `${i + 1}. ${t.title}${owners}${goal}`;
  });
  const roles = (
    [
      ["водещ", plan.roles.chair],
      ["протоколчик", plan.roles.secretary],
      ["отговорник за времето", plan.roles.timekeeper],
    ] as const
  ).flatMap(([k, v]) => (v ? [`${k} – ${v}`] : []));
  const names = [...new Set([...plan.participants, plan.roles.chair, plan.roles.secretary, plan.roles.timekeeper, ...plan.topics.flatMap((t) => t.owners)].filter(Boolean))];
  const out = ["", "Дневен ред (фиксираните точки на протокола, в този ред):", ...topics];
  if (plan.place) out.push(`Място: ${plan.place}`);
  if (roles.length) out.push(`Роли: ${roles.join("; ")}`);
  if (names.length) out.push("", "Известни хора (пиши имената точно така):", names.join(", "));
  return out;
}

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
  const plan = d.agendaPlan?.topics.length ? d.agendaPlan : null;
  const known: [string, string][] = [
    ["Вид", d.meetingType],
    ["Дата", d.date],
    ["Час", d.time],
    ["Участници", plan?.participants.length ? plan.participants.join(", ") : d.participants.replaceAll(/\s*\n\s*/g, ", ")],
  ];
  const parts = ["Данни за срещата:", ...known.filter(([, v]) => v.trim()).map(([k, v]) => `- ${k}: ${v.trim()}`)];
  const missing = known.filter(([, v]) => !v.trim()).map(([k]) => k);
  if (missing.length) {
    parts.push(
      `- Не са дадени: ${missing.join(", ")}. Изведи ги от разговора, ако са казани; иначе остави съответното поле празен низ ("") — не пиши „не е посочен“ и подобни.`,
    );
  }
  if (plan) parts.push(...agendaBlock(plan));
  else if (d.agenda.trim()) parts.push("", "Дневен ред (от поканата):", d.agenda.trim());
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
/** A list the model wrote, or [] for anything else. */
const anyList = z
  .unknown()
  .optional()
  .transform((v) => z.array(z.unknown()).safeParse(v).data ?? []);
const RawPoint = z.object({ title: str, summary: str, items: anyList, number: z.unknown().optional(), extra: z.unknown().optional() });
const timeText = z
  .unknown()
  .optional()
  .transform((v) => (typeof v === "string" ? v : ""));
const RawTimes = z.object({ start: timeText, break: timeText, end: timeText });
/** The actual times the model read from the transcript; "" for each it couldn't. */
const timesOf = (v: unknown): ProtocolTimes => {
  const t = RawTimes.safeParse(v).data ?? { start: "", break: "", end: "" };
  return { start: said(t.start, 50), break: said(t.break, 50), end: said(t.end, 50) };
};
const RawTask = z.object({
  task: str,
  /** One owner, several as a list, or several in one string ("A, B" or "A; B"); the model may call it owner or owners. */
  owner: z.unknown().optional(),
  owners: z.unknown().optional(),
  kind: z.unknown().optional(),
  deadline: str,
  point: z.unknown().optional(),
  origin: str,
  at: z.unknown().optional(),
});
/** The owners the model named, without "—" and the like; at most 30. */
const ownersOf = (v: unknown): string[] => {
  const list = typeof v === "string" ? v.split(/[,;]/u) : (z.array(z.unknown()).safeParse(v).data ?? []).flatMap((x) => (typeof x === "string" ? [x] : []));
  return [
    ...new Set(
      list.flatMap((o) => {
        const name = said(o, 200);
        return name ? [name] : [];
      }),
    ),
  ].slice(0, 30);
};
/** A decision row ("decision", "РЕШЕНИЕ", "Решение") or a task. */
const kindOf = (v: unknown): ProtocolTaskKind => (labelOf(v) === "decision" ? "decision" : "task");
const RawQuestion = z.object({ point: str, question: str });
const RawProtocol = z.object({
  meeting_type: str,
  date: str,
  time: str,
  participants: z.union([z.array(z.unknown()), z.string()]).catch([]),
  points: z.array(z.unknown()).catch([]),
  tasks: z.array(z.unknown()).catch([]),
  questions: z.array(z.unknown()).catch([]),
  times: z.unknown().optional(),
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
/** Two wordings of the same task: case, punctuation and spacing aside. */
const sameText = (v: string) => v.toLowerCase().replaceAll(/[^\p{L}\p{N}]+/gu, " ").trim();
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
  const plan = input.details.agendaPlan?.topics.length ? input.details.agendaPlan : null;
  let text: string;
  try {
    ({ text } = await input.model.generate({
      system: protocolSystemPrompt({ agenda: !!plan, detail: input.details.protocolDetail }) + (plan ? AGENDA_RULES : "") + (timed ? "" : UNTIMED) + (input.language === "en" ? ENGLISH : ""),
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

  const strayTasks: { point: number; text: string; at: number | null }[] = [];
  let modelPointsSeen = 0;
  const modelPoints = raw.points.flatMap((p): ModelPoint[] => {
    const point = RawPoint.safeParse(p);
    if (!point.success || !(point.data.title.trim() || point.data.summary.trim())) return [];
    const number = Number(point.data.number);
    const extra = point.data.extra === true || point.data.extra === "true";
    const parsedItems = point.data.items.flatMap((i) => {
      const item = RawItem.safeParse(i);
      const label = item.success ? labelOf(item.data.label) : null;
      if (!item.success || !label || !item.data.text.trim()) return [];
      // Models sometimes repeat the label in the text ("Решение: …").
      const text = item.data.text.replace(new RegExp(`^\\s*(${LABEL_TEXT[label].bg}|${LABEL_TEXT[label].en})\\s*[:\\-–—]\\s*`, "iu"), "");
      if (!text.trim()) return [];
      return [{ id: id(), label, text: cut(text, 2000), at: anchor(item.data.at) }];
    });
    // Tasks belong in the table only; one the model left in a point is moved there below.
    const items = parsedItems.filter((it) => it.label !== "task");
    const n = Number.isInteger(number) && number > 0 ? number : modelPointsSeen + 1;
    for (const it of parsedItems) if (it.label === "task") strayTasks.push({ point: n, text: it.text, at: it.at });
    modelPointsSeen += 1;
    return [
      {
        number: Number.isInteger(number) && number > 0 ? number : null,
        extra,
        point: { id: id(), title: cut(point.data.title, 300), summary: cut(point.data.summary, MAX_POINT_SUMMARY), items: items.slice(0, 100) },
      },
    ];
  });

  // With an agenda, its topics are the points whatever the model did; tasks follow their point.
  let points: ProtocolPoint[] = modelPoints.map((m) => m.point);
  let pointOf = (n: number) => (n <= Math.min(100, points.length) ? n : 0);
  if (plan) {
    const enforced = enforceAgendaPlan(plan.topics, modelPoints, { notDiscussed: NOT_DISCUSSED[input.language === "en" ? "en" : "bg"], newId: id });
    points = enforced.points;
    pointOf = (n) => {
      const byNumber = modelPoints.findIndex((m) => m.number === n);
      return enforced.positions.get(byNumber >= 0 ? byNumber : n - 1) ?? 0;
    };
  }
  const tasks = raw.tasks.flatMap((t) => {
    const task = RawTask.safeParse(t);
    if (!task.success || !task.data.task.trim()) return [];
    const n = Number(task.data.point);
    return [
      {
        id: id(),
        kind: kindOf(task.data.kind),
        task: cut(task.data.task, 1000),
        owners: ownersOf(task.data.owners ?? task.data.owner),
        deadline: said(task.data.deadline, 100),
        point: Number.isInteger(n) && n >= 0 ? pointOf(n) : 0,
        origin: cut(task.data.origin, 200),
        at: anchor(task.data.at),
        done: false,
      },
    ];
  });
  // A task the model wrote into a point instead of the table becomes a row, unless the table already has it.
  const known = new Set(tasks.map((t) => sameText(t.task)));
  for (const s of strayTasks) {
    if (known.has(sameText(s.text))) continue;
    known.add(sameText(s.text));
    tasks.push({ id: id(), kind: "task", task: cut(s.text, 1000), owners: [], deadline: "", point: pointOf(s.point), origin: "", at: s.at, done: false });
  }
  // The table is for tasks only: a decision the model put there goes to its point, unless the point already says it.
  const decisions = tasks.filter((t) => t.kind === "decision");
  tasks.splice(0, tasks.length, ...tasks.filter((t) => t.kind !== "decision"));
  for (const d of decisions) {
    const pt = points[d.point - 1] ?? points.at(-1);
    if (!pt || pt.items.some((it) => it.label === "decision" && sameText(it.text) === sameText(d.task))) continue;
    pt.items.push({ id: id(), label: "decision", text: d.task, at: d.at });
  }
  // The table follows the points; rows from no point come last.
  const byPoint = tasks.map((t, i) => ({ t, i })).sort((a, b) => (a.t.point || Infinity) - (b.t.point || Infinity) || a.i - b.i);
  tasks.splice(0, tasks.length, ...byPoint.map((x) => x.t));
  const questions = raw.questions.flatMap((q) => {
    const question = RawQuestion.safeParse(q);
    if (!question.success || !question.data.question.trim()) return [];
    return [{ id: id(), point: cut(question.data.point, 50), question: cut(question.data.question, 1000), status: "open" as const }];
  });
  const participants = (typeof raw.participants === "string" ? raw.participants.split(/[,\n]/) : raw.participants.map((p) => (typeof p === "string" ? p : "")))
    .map((p) => p.trim().slice(0, 200))
    .filter(Boolean);
  if (!modelPoints.length && !tasks.length) throw new MeetingProtocolError(NOT_A_PROTOCOL);

  return {
    meetingType: cut(raw.meeting_type, 200),
    date: cut(raw.date, 50),
    time: cut(raw.time, 50),
    // The agenda's participants, not whoever the model heard.
    participants: plan?.participants.length ? plan.participants.slice(0, 100) : participants.slice(0, 100),
    times: timesOf(raw.times),
    points: points.slice(0, 50),
    tasks: tasks.slice(0, 200),
    questions: questions.slice(0, 100),
    generatedAt: new Date().toISOString(),
    editedAt: null,
  };
}
