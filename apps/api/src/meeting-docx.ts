import {
  AlignmentType,
  BorderStyle,
  Document,
  ImageRun,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import type { MeetingDetails, MeetingProtocol } from "@platform/contracts";

const WORDS = {
  bg: {
    protocol: "ПРОТОКОЛ",
    of: "от",
    attended: "В настоящата среща взеха участие:",
    secretary: "Протоколчик",
    task: "Задача:",
    important: "!!! Важно: ",
    decision: "Решение: ",
    tasksTitle: "Отчитане изпълнението на задачите",
    columns: ["№", "ЗАДАЧИ", "Отговорник", "Срок за изпълнение"],
    preparedBy: "Изготвил",
    approvedBy: "Утвърдил",
  },
  en: {
    protocol: "MINUTES",
    of: "of the",
    attended: "Present at the meeting:",
    secretary: "Minutes taken by",
    task: "Task:",
    important: "!!! Important: ",
    decision: "Decision: ",
    tasksTitle: "Progress on tasks",
    columns: ["No.", "TASKS", "Owner", "Deadline"],
    preparedBy: "Prepared by",
    approvedBy: "Approved by",
  },
} as const;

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

const cm = (n: number) => Math.round(n * 567); // twips
const NONE = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };

/**
 * The protocol as a Word document in the company's format: the logo, the title block, the
 * numbered points, the tasks table and the signatures. Labels other than decision, task and
 * important, and where a task came from, are for the screen only and are not printed.
 */
export async function protocolDocx(input: { protocol: MeetingProtocol; details: MeetingDetails; lang: "bg" | "en"; logo?: Buffer }): Promise<Buffer> {
  const { protocol: p, details: d } = input;
  const W = WORDS[input.lang];
  const children: (Paragraph | Table)[] = [];

  const size = input.logo ? imageSize(input.logo) : undefined;
  if (input.logo && size && size.width > 0) {
    const width = 265; // about 7 cm
    children.push(
      new Paragraph({
        children: [new ImageRun({ type: size.type, data: input.logo, transformation: { width, height: Math.round((size.height / size.width) * width) } })],
      }),
    );
  }

  const centered = (text: string, opts: { size?: number; bold?: boolean } = {}) =>
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 0 }, children: [new TextRun({ text, bold: opts.bold, size: (opts.size ?? 11) * 2 })] });
  children.push(centered(W.protocol, { size: 18, bold: true }), centered(W.of));
  if (p.meetingType) children.push(centered(`${p.meetingType},`));
  const when = [p.date, p.time].filter(Boolean).join(", ");
  if (when) children.push(centered(when));
  children.push(new Paragraph({}));

  const people = p.participants.length ? p.participants.join(", ") : "—";
  children.push(
    new Paragraph({
      children: [
        new TextRun({ text: W.attended, bold: true }),
        new TextRun({ text: people, break: 1 }),
        ...(d.secretary ? [new TextRun({ text: ` ; ${W.secretary}: ${d.secretary}` })] : []),
      ],
    }),
  );

  const heading = (text: string) =>
    new Paragraph({ spacing: { before: 240 }, children: [new TextRun({ text, bold: true, underline: {}, size: 24 })] });
  p.points.forEach((pt, i) => {
    children.push(heading(`${i + 1}. ${pt.title}`));
    if (pt.summary) children.push(new Paragraph({ children: [new TextRun(pt.summary)] }));
    for (const it of pt.items) {
      const lead =
        it.label === "task"
          ? new TextRun({ text: `${W.task} `, bold: true, underline: {} })
          : it.label === "important"
            ? new TextRun({ text: W.important, bold: true })
            : it.label === "decision"
              ? new TextRun({ text: W.decision, bold: true })
              : undefined;
      children.push(new Paragraph({ children: [...(lead ? [lead] : []), new TextRun(it.text)] }));
    }
  });

  children.push(heading(`${p.points.length + 1}. ${W.tasksTitle}`));
  const widths = [1.2, 9, 3.6, 3.4];
  const cell = (text: string, i: number, header = false) =>
    new TableCell({
      width: { size: cm(widths[i]!), type: WidthType.DXA },
      shading: header ? { type: ShadingType.CLEAR, color: "auto", fill: "E7EFE9" } : undefined,
      children: [new Paragraph({ children: [new TextRun({ text, bold: header })] })],
    });
  children.push(
    new Table({
      alignment: AlignmentType.CENTER,
      columnWidths: widths.map(cm),
      rows: [
        new TableRow({ tableHeader: true, children: W.columns.map((c, i) => cell(c, i, true)) }),
        ...p.tasks.map((t, n) => new TableRow({ children: [String(n + 1), t.task, t.owner || "—", t.deadline || "—"].map((v, i) => cell(v, i)) })),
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
          children: [sign(`${W.preparedBy}: ${d.secretary || blank}`, AlignmentType.LEFT), sign(`${W.approvedBy}: ${d.approver || blank}`, AlignmentType.RIGHT)],
        }),
      ],
    }),
  );

  const doc = new Document({
    styles: { default: { document: { run: { font: "Calibri", size: 22 } } } },
    sections: [{ properties: { page: { margin: { left: cm(2.2), right: cm(2.2), top: cm(2), bottom: cm(2) } } }, children }],
  });
  return Packer.toBuffer(doc);
}
