import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  ImageRun,
  PageNumber,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import { summaryParagraphs, type MeetingDetails, type MeetingProtocol } from "@platform/contracts";

const WORDS = {
  bg: {
    protocol: "ПРОТОКОЛ",
    of: "от",
    attended: "В настоящата среща взеха участие:",
    secretary: "Протоколчик",
    important: "!!! Важно: ",
    decision: "Решение: ",
    tasksTitle: "Отчитане изпълнението на задачите",
    columns: ["№", "Задача", "Отговорник", "Срок"],
    newTasks: "Нови задачи",
    ended: "Край на срещата",
    version: "Версия",
    date: "Дата",
    preparedBy: "Изготвил",
    approvedBy: "Утвърдил",
    chair: "Водещ на срещата",
    timekeeper: "Отговорник за времето",
    keptBy: "Протокол води",
    owners: "Собственик на темата",
    extra: "Допълнителни теми извън дневния ред",
    start: "Старт",
    break: "Почивка",
    end: "Край",
  },
  en: {
    protocol: "MINUTES",
    of: "of the",
    attended: "Present at the meeting:",
    secretary: "Minutes taken by",
    important: "!!! Important: ",
    decision: "Decision: ",
    tasksTitle: "Progress on tasks",
    columns: ["No.", "Task", "Owner", "Deadline"],
    newTasks: "New tasks",
    ended: "End of the meeting",
    version: "Version",
    date: "Date",
    preparedBy: "Prepared by",
    approvedBy: "Approved by",
    chair: "Chair",
    timekeeper: "Timekeeper",
    keptBy: "Minutes taken by",
    owners: "Topic owner",
    extra: "Topics outside the agenda",
    start: "Start",
    break: "Break",
    end: "End",
  },
} as const;

/** "Старт – 09:35, Почивка – 11:00 – 11:15, Край – 12:40", with only the times that are known; "" when none is. */
export function timesLine(times: MeetingProtocol["times"] | undefined, lang: "bg" | "en"): string {
  const W = WORDS[lang];
  const parts: [string, string][] = [
    [W.start, times?.start ?? ""],
    [W.break, times?.break ?? ""],
    [W.end, times?.end ?? ""],
  ];
  return parts.flatMap(([k, v]) => (v ? [`${k} – ${v}`] : [])).join(", ");
}

/** The header's role lines from the agenda (Водещ, отговорник за времето, протокол води), the ones it names. */
export function roleLines(details: MeetingDetails, lang: "bg" | "en"): string[] {
  const W = WORDS[lang];
  const roles = details.agendaPlan?.roles;
  if (!roles) return [];
  const lines: [string, string][] = [
    [W.chair, roles.chair],
    [W.timekeeper, roles.timekeeper],
    [W.keptBy, details.secretary || roles.secretary],
  ];
  return lines.flatMap(([k, v]) => (v ? [`${k}: ${v}`] : []));
}

/** Изготвил: the person set for the meeting, or the agenda's minute-taker. */
export const preparedBy = (details: MeetingDetails) => details.secretary || details.agendaPlan?.roles.secretary || "";

/** The words of the protocol that differ by language (for the Markdown and screen versions too). */
export const protocolWords = (lang: "bg" | "en") => WORDS[lang];

/** The letterhead's width in Word's pixels (96 per inch): the text width between the 2.2 cm margins. */
const LETTERHEAD_WIDTH = Math.round(((21 - 2 * 2.2) / 2.54) * 96);

/** Width and height of a PNG or JPEG, or undefined when the file is neither. */
export function imageSize(data: Buffer): { type: "png" | "jpg"; width: number; height: number } | undefined {
  if (data.length > 24 && data.readUInt32BE(0) === 0x89504e47) return { type: "png", width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
  if (data.length > 4 && data[0] === 0xff && data[1] === 0xd8) {
    let i = 2;
    while (i + 9 < data.length) {
      if (data[i] !== 0xff) return undefined;
      const marker = data[i + 1]!;
      const len = data.readUInt16BE(i + 2);
      // Start of frame (baseline, progressive, …): height then width.
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { type: "jpg", height: data.readUInt16BE(i + 5), width: data.readUInt16BE(i + 7) };
      }
      i += 2 + len;
    }
  }
  return undefined;
}

/**
 * Items printed with a label at the end of their point; the others are printed only when they add
 * something. Tasks are never printed in a point (older protocols have them there): they are in the table.
 */
const LABELLED = new Set(["decision", "important"]);

/** Every number in a text, with the spaces and dots that group thousands removed ("1 250 000" and "1250000" match). */
const figures = (text: string) =>
  [...text.matchAll(/\d+(?:[\s.  ]\d{3})*(?:,\d+)?/gu)].map((m) => m[0].replaceAll(/[\s.  ]/gu, ""));
const wordStems = (text: string) => new Set(text.toLowerCase().split(/[^\p{L}]+/u).flatMap((w) => (w.length >= 4 ? [w.slice(0, 5)] : [])));

/**
 * The summary already says what the item says: all of its figures are in the summary or, for an
 * item without figures, nearly all of its words are. Such an item is not printed again.
 */
export function inSummary(item: string, summary: string): boolean {
  const own = figures(item);
  if (own.length) {
    const there = new Set(figures(summary));
    return own.every((f) => there.has(f));
  }
  const words = wordStems(item);
  if (!words.size) return false;
  const there = wordStems(summary);
  let found = 0;
  for (const w of words) if (there.has(w)) found++;
  return found / words.size >= 0.8;
}

/** A moment as dd.mm.yyyy in Bulgarian time. */
export function sofiaDate(at: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Sofia", day: "2-digit", month: "2-digit", year: "numeric" }).formatToParts(at);
  const part = (type: string) => parts.find((x) => x.type === type)?.value ?? "";
  return `${part("day")}.${part("month")}.${part("year")}`;
}

/** The date the protocol was prepared (last corrected, or written), as dd.mm.yyyy in Bulgarian time. */
export const preparedOn = (p: Pick<MeetingProtocol, "editedAt" | "generatedAt">): string => sofiaDate(new Date(p.editedAt ?? p.generatedAt));

const cm = (n: number) => Math.round(n * 567); // twips

const centered = (text: string, opts: { size?: number; bold?: boolean } = {}) =>
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 0 }, children: [new TextRun({ text, bold: opts.bold, size: (opts.size ?? 11) * 2 })] });
const heading = (text: string) => new Paragraph({ spacing: { before: 240 }, children: [new TextRun({ text, bold: true, underline: {}, size: 24 })] });
const NONE = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };

/**
 * The protocol as a Word document in the company's format:
 * the logo, the title block with the agenda's roles and the actual times, the numbered points
 * with their owners and labelled lines at the end, the off-agenda topics, the end time, the
 * tasks-and-decisions table and the dated signatures. Data, information and campaign items are
 * printed only when the summary doesn't already say them; where a task came from is screen-only.
 */
export async function protocolDocx(input: {
  protocol: MeetingProtocol;
  details: MeetingDetails;
  lang: "bg" | "en";
  logo?: Buffer;
  /** The company letterhead: printed across the top of every page, in place of the logo. */
  letterhead?: Buffer;
  version?: number;
}): Promise<Buffer> {
  const { protocol: p, details: d } = input;
  const W = WORDS[input.lang];
  const children: (Paragraph | Table)[] = [];

  const headSize = input.letterhead ? imageSize(input.letterhead) : undefined;
  const letterhead = input.letterhead && headSize && headSize.width > 0 ? { data: input.letterhead, ...headSize } : undefined;
  const size = !letterhead && input.logo ? imageSize(input.logo) : undefined;
  if (!letterhead && input.logo && size && size.width > 0) {
    const width = 265; // about 7 cm
    children.push(
      new Paragraph({
        children: [new ImageRun({ type: size.type, data: input.logo, transformation: { width, height: Math.round((size.height / size.width) * width) } })],
      }),
    );
  }

  children.push(centered(W.protocol, { size: 18, bold: true }), centered(W.of));
  if (p.meetingType) children.push(centered(`${p.meetingType},`));
  const when = [p.date, p.time].filter(Boolean).join(", ");
  if (when) children.push(centered(when));
  // A later version says so; the first is unmarked.
  if (input.version && input.version > 1) children.push(centered(`${W.version} ${input.version}`, { bold: true }));
  children.push(new Paragraph({}));

  const people = p.participants.length ? p.participants.join(", ") : "—";
  const roles = roleLines(d, input.lang);
  const attended = [new TextRun({ text: W.attended, bold: true }), new TextRun({ text: people, break: 1 })];
  // Without an agenda the minute-taker stays on the participants' line, as before.
  if (!roles.length && d.secretary) attended.push(new TextRun({ text: ` ; ${W.secretary}: ${d.secretary}` }));
  children.push(new Paragraph({ children: attended }));
  for (const line of roles) children.push(new Paragraph({ spacing: { after: 0 }, children: [new TextRun(line)] }));
  const times = timesLine(p.times, input.lang);
  if (times) children.push(new Paragraph({ spacing: { before: 120 }, children: [new TextRun(times)] }));

  const extraAt = p.points.findIndex((pt) => pt.extra);
  p.points.forEach((pt, i) => {
    if (i === extraAt) children.push(new Paragraph({ spacing: { before: 360 }, children: [new TextRun({ text: W.extra, bold: true, size: 24 })] }));
    children.push(heading(`${i + 1}. ${pt.title}`));
    if (pt.owners?.length) children.push(new Paragraph({ spacing: { after: 60 }, children: [new TextRun({ text: `${W.owners}: ${pt.owners.join(", ")}`, color: "666666", size: 20 })] }));
    // A sub-paragraph per branch or department, its name in bold.
    for (const para of summaryParagraphs(pt.summary)) {
      children.push(new Paragraph({ children: [...(para.lead ? [new TextRun({ text: para.lead, bold: true })] : []), new TextRun(para.text)] }));
    }
    // Data, information and campaigns only when the summary doesn't already say them.
    for (const it of pt.items) {
      if (it.label === "task" || LABELLED.has(it.label) || inSummary(it.text, pt.summary)) continue;
      children.push(new Paragraph({ children: [new TextRun(it.text)] }));
    }
    // The labelled lines close the point.
    for (const it of pt.items) {
      const lead =
        it.label === "important"
          ? new TextRun({ text: W.important, bold: true })
          : it.label === "decision"
            ? new TextRun({ text: W.decision, bold: true })
            : undefined;
      if (lead) children.push(new Paragraph({ children: [lead, new TextRun(it.text)] }));
    }
  });
  if (p.times.end) children.push(new Paragraph({ spacing: { before: 240 }, children: [new TextRun({ text: `${W.ended}: ${p.times.end}`, bold: true })] }));

  children.push(heading(`${p.points.length + 1}. ${W.tasksTitle}`));
  const widths = [1, 9.4, 3.8, 2.4];
  const cell = (text: string, i: number, header = false) =>
    new TableCell({
      width: { size: cm(widths[i] ?? 2), type: WidthType.DXA },
      shading: header ? { type: ShadingType.CLEAR, color: "auto", fill: "E7EFE9" } : undefined,
      children: [new Paragraph({ children: [new TextRun({ text, bold: header })] })],
    });
  const group = (text: string) =>
    new TableRow({
      children: [
        new TableCell({
          columnSpan: widths.length,
          shading: { type: ShadingType.CLEAR, color: "auto", fill: "F4F6F4" },
          children: [new Paragraph({ children: [new TextRun({ text, bold: true, italics: true })] })],
        }),
      ],
    });
  children.push(
    new Table({
      alignment: AlignmentType.CENTER,
      columnWidths: widths.map(cm),
      rows: [
        new TableRow({ tableHeader: true, children: W.columns.map((c, i) => cell(c, i, true)) }),
        group(W.newTasks),
        // Tasks only: an older protocol's decision rows are already in their points.
        ...p.tasks
          .filter((t) => t.kind !== "decision")
          .map((t, n) => new TableRow({ children: [String(n + 1), t.task, t.owners.join(", ") || "—", t.deadline || "—"].map((v, i) => cell(v, i)) })),
      ],
    }),
  );

  children.push(new Paragraph({}), new Paragraph({}));
  const blank = "……………………";
  const sign = (text: string, alignment: (typeof AlignmentType)[keyof typeof AlignmentType]) =>
    new TableCell({
      width: { size: 50, type: WidthType.PERCENTAGE },
      borders: { top: NONE, bottom: NONE, left: NONE, right: NONE },
      children: [new Paragraph({ alignment, children: [new TextRun({ text, bold: true })] })],
    });
  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: { top: NONE, bottom: NONE, left: NONE, right: NONE, insideHorizontal: NONE, insideVertical: NONE },
      rows: [
        new TableRow({
          children: [sign(`${W.preparedBy}: ${preparedBy(d) || blank}`, AlignmentType.LEFT), sign(`${W.approvedBy}: ${d.approver || blank}`, AlignmentType.RIGHT)],
        }),
      ],
    }),
    new Paragraph({ spacing: { before: 240 }, children: [new TextRun(`${W.date}: ${preparedOn(p)}`)] }),
  );

  const doc = new Document({
    styles: { default: { document: { run: { font: "Calibri", size: 22 } } } },
    sections: [
      letterhead
        ? {
            // The letterhead spans the text width at the top of every page, the page number at the bottom, as on the company's own protocols.
            properties: { page: { margin: { left: cm(2.2), right: cm(2.2), top: cm(4.3), bottom: cm(2.2), header: cm(0.8), footer: cm(0.8) } } },
            headers: {
              default: new Header({
                children: [
                  new Paragraph({
                    children: [
                      new ImageRun({
                        type: letterhead.type,
                        data: letterhead.data,
                        transformation: { width: LETTERHEAD_WIDTH, height: Math.round((letterhead.height / letterhead.width) * LETTERHEAD_WIDTH) },
                      }),
                    ],
                  }),
                ],
              }),
            },
            footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ children: [PageNumber.CURRENT], size: 18 })] })] }) },
            children,
          }
        : { properties: { page: { margin: { left: cm(2.2), right: cm(2.2), top: cm(2), bottom: cm(2) } } }, children },
    ],
  });
  return Packer.toBuffer(doc);
}
