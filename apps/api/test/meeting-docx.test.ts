/**
 * The protocol's Word file, read back from word/document.xml. Synthetic names only.
 */
import { describe, expect, it } from "vitest";
import { MeetingDetailsSchema, MeetingProtocolSchema, summaryParagraphs, type MeetingDetails, type MeetingProtocol } from "@platform/contracts";
import { inSummary, protocolDocx } from "../src/meeting-docx.js";
import { docxText, zipEntry } from "./docx-text.js";

const PLAN_DETAILS: MeetingDetails = MeetingDetailsSchema.parse({
  meetingType: "Среща на ръководството",
  approver: "Иван Тестов",
  agendaPlan: {
    place: "Заседателна зала",
    participants: ["Иван Тестов", "Мария Примерна", "Петър Измислен"],
    roles: { chair: "Иван Тестов", secretary: "Петър Измислен", timekeeper: "Мария Примерна" },
    topics: [
      { title: "Отчет на продажбите", owners: ["Мария Примерна"] },
      { title: "Нови пазари", owners: ["Ръководители филиали"] },
    ],
  },
});

const PLAN_PROTOCOL: MeetingProtocol = MeetingProtocolSchema.parse({
  meetingType: "Среща на ръководството",
  date: "03.03.2027",
  time: "09:30",
  // The model heard someone else; the header still prints the agenda's people.
  participants: ["Иван Тестов", "Мария Примерна", "Петър Измислен"],
  times: { start: "09:35", break: "11:00 – 11:15", end: "12:40" },
  points: [
    { id: "p1", title: "Отчет на продажбите", owners: ["Мария Примерна"], summary: "Продажбите се отчетоха.", items: [] },
    { id: "p2", title: "Нови пазари", owners: ["Ръководители филиали"], summary: "Точката не беше обсъдена.", items: [] },
    { id: "p3", title: "Ремонт на покрива", extra: true, summary: "Обсъди се ремонтът.", items: [] },
  ],
  tasks: [],
  questions: [],
  generatedAt: "2027-03-03T12:00:00.000Z",
  editedAt: null,
});

/** A PNG's signature and size, enough for the Word file to place it. */
const png = (w: number, h: number) => {
  const b = Buffer.alloc(33);
  b.writeUInt32BE(0x89504e47, 0);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
};

const text = async (protocol: MeetingProtocol, details: MeetingDetails) => docxText(await protocolDocx({ protocol, details, lang: "bg" }));

describe("protocolDocx with an agenda", () => {
  it("prints the agenda's participants, the three roles and the actual times", async () => {
    const t = await text(PLAN_PROTOCOL, PLAN_DETAILS);
    expect(t).toContain("Иван Тестов, Мария Примерна, Петър Измислен");
    expect(t).toContain("Водещ на срещата: Иван Тестов");
    expect(t).toContain("Отговорник за времето: Мария Примерна");
    expect(t).toContain("Протокол води: Петър Измислен");
    expect(t).toContain("Старт – 09:35, Почивка – 11:00 – 11:15, Край – 12:40");
    // The prepared-by signature falls back to the agenda's minute-taker.
    expect(t).toContain("Изготвил: Петър Измислен");
  });

  it("prints each point's owners and the off-agenda topics after the agenda", async () => {
    const t = await text(PLAN_PROTOCOL, PLAN_DETAILS);
    const lines = t.split("\n");
    const at = (s: string) => lines.findIndex((l) => l.includes(s));
    expect(lines[at("1. Отчет на продажбите") + 1]).toBe("Собственик на темата: Мария Примерна");
    expect(lines[at("2. Нови пазари") + 1]).toBe("Собственик на темата: Ръководители филиали");
    expect(at("Допълнителни теми извън дневния ред")).toBeGreaterThan(at("2. Нови пазари"));
    expect(at("3. Ремонт на покрива")).toBeGreaterThan(at("Допълнителни теми извън дневния ред"));
  });
});

describe("protocolDocx layout", () => {
  const protocol = MeetingProtocolSchema.parse({
    ...PLAN_PROTOCOL,
    points: [
      {
        id: "p1",
        title: "Отчет на продажбите",
        owners: ["Мария Примерна"],
        summary: "Мария Примерна информира, че продажбите са 1 250 машини, с 8% повече от миналата година.",
        items: [
          { id: "i1", label: "data", text: "Продажби: 1 250 машини", at: null },
          { id: "i2", label: "data", text: "Средна отстъпка 4,5%", at: null },
          { id: "i3", label: "info", text: "Продажбите са с 8% повече от миналата година.", at: null },
          { id: "i4", label: "decision", text: "Цените се запазват до 31.03.2027.", at: null },
          { id: "i5", label: "task", text: "Да се изпрати отчетът.", at: null },
        ],
      },
      { id: "p2", title: "Ремонт на покрива", extra: true, summary: "Обсъди се ремонтът.", items: [] },
    ],
    tasks: [
      { id: "t1", kind: "task", task: "Изпрати отчета", owners: ["Мария Примерна"], deadline: "10.03.2027", point: 1, origin: "", at: null, done: false },
      { id: "t2", kind: "decision", task: "Цените се запазват до 31.03.2027.", owners: ["Иван Тестов", "Ръководители филиали"], deadline: "", point: 1, origin: "", at: null, done: false },
    ],
    editedAt: "2027-03-04T09:00:00.000Z",
  });

  it("prints a figure once: not again as its own line when it is in the summary", async () => {
    const t = await text(protocol, PLAN_DETAILS);
    expect(t).not.toContain("Продажби: 1 250 машини");
    expect(t).not.toContain("Продажбите са с 8% повече от миналата година.");
    expect(t).toContain("Средна отстъпка 4,5%");
    // Labelled lines stay, after the summary.
    const lines = t.split("\n");
    expect(lines.findIndex((l) => l.startsWith("Решение: Цените се запазват"))).toBeGreaterThan(lines.findIndex((l) => l.startsWith("Мария Примерна информира")));
    // Tasks are only in the table, even when an older protocol has them in the point.
    expect(t).not.toContain("Да се изпрати отчетът.");
    expect(t).not.toContain("Задача:");
  });

  it("ends with the end time, the tasks table and the signatures with the date", async () => {
    const t = await text(protocol, PLAN_DETAILS);
    const lines = t.split("\n");
    const at = (s: string) => lines.findIndex((l) => l.includes(s));
    expect(at("Край на срещата: 12:40")).toBeGreaterThan(at("2. Ремонт на покрива"));
    expect(at("3. Отчитане изпълнението на задачите")).toBeGreaterThan(at("Край на срещата: 12:40"));
    expect(lines.slice(at("3. Отчитане изпълнението на задачите") + 1, at("3. Отчитане изпълнението на задачите") + 6)).toEqual([
      "№",
      "Задача",
      "Отговорник",
      "Срок",
      "Нови задачи",
    ]);
    // Tasks only: the stored decision row is in its point, not in the table.
    expect(t).toContain("Изпрати отчета");
    expect(t).not.toContain("Иван Тестов, Ръководители филиали");
    expect(t).toContain("Изготвил: Петър Измислен");
    expect(t).toContain("Утвърдил: Иван Тестов");
    expect(t).toContain("Дата: 04.03.2027");
  });

  it("prints a branch's report as its own paragraph, the branch in bold", async () => {
    const branches = {
      ...protocol,
      points: [{ ...protocol.points[0]!, summary: "Филиал Север – Мария Примерна докладва, че продажбите растат.\n\nФилиал Юг – Иван Тестов информира за ремонта.", items: [] }],
    };
    const lines = (await text(branches, PLAN_DETAILS)).split("\n");
    expect(lines).toContain("Филиал Север – Мария Примерна докладва, че продажбите растат.");
    expect(lines).toContain("Филиал Юг – Иван Тестов информира за ремонта.");
    const xml = zipEntry(await protocolDocx({ protocol: branches, details: PLAN_DETAILS, lang: "bg" }), "word/document.xml")!.toString("utf8");
    expect(xml).toMatch(/<w:b\/>(?:(?!<\/w:r>).)*Филиал Север<\/w:t>/su);
    expect(summaryParagraphs(branches.points[0]!.summary)).toEqual([
      { lead: "Филиал Север", text: " – Мария Примерна докладва, че продажбите растат." },
      { lead: "Филиал Юг", text: " – Иван Тестов информира за ремонта." },
    ]);
    expect(summaryParagraphs("Обсъжда се бюджетът.\nРешава се да се изчака.")).toEqual([
      { lead: "", text: "Обсъжда се бюджетът." },
      { lead: "", text: "Решава се да се изчака." },
    ]);
  });

  it("puts the letterhead in the header of every page, with the page number below, in place of the logo", async () => {
    const docx = await protocolDocx({ protocol, details: PLAN_DETAILS, lang: "bg", logo: png(915, 144), letterhead: png(2080, 331) });
    const header = zipEntry(docx, "word/header1.xml")?.toString("utf8") ?? "";
    expect(header).toContain("<w:drawing>");
    expect(zipEntry(docx, "word/footer1.xml")?.toString("utf8") ?? "").toContain("PAGE");
    // The logo is not printed again in the body.
    expect(zipEntry(docx, "word/document.xml")?.toString("utf8") ?? "").not.toContain("<w:drawing>");
    // Without a letterhead: the logo at the top of the first page, no header.
    const plain = await protocolDocx({ protocol, details: PLAN_DETAILS, lang: "bg", logo: png(915, 144) });
    expect(zipEntry(plain, "word/document.xml")?.toString("utf8") ?? "").toContain("<w:drawing>");
    expect(zipEntry(plain, "word/header1.xml")).toBeUndefined();
  });

  it("prints dotted lines for signatures nobody set", async () => {
    const t = await text(protocol, MeetingDetailsSchema.parse({}));
    expect(t).toContain("Изготвил: ……………………");
    expect(t).toContain("Утвърдил: ……………………");
  });
});

describe("inSummary", () => {
  it("finds an item's figures, or nearly all its words, in the summary", () => {
    const summary = "Отчетени са продажби за 1 250 000 лв., с 8% ръст спрямо 2025 г. Обсъди се новият склад в Пловдив.";
    expect(inSummary("Продажби 1250000 лв.", summary)).toBe(true);
    expect(inSummary("Ръст 8%", summary)).toBe(true);
    expect(inSummary("Ръст 9%", summary)).toBe(false);
    expect(inSummary("Новият склад в Пловдив", summary)).toBe(true);
    expect(inSummary("Кампания за пролетта", summary)).toBe(false);
  });
});

describe("protocolDocx without an agenda", () => {
  it("prints no roles, owners, times or off-agenda heading", async () => {
    const protocol = MeetingProtocolSchema.parse({
      ...PLAN_PROTOCOL,
      times: undefined,
      points: [{ id: "p1", title: "Бюджет", summary: "Обсъди се бюджетът.", items: [] }],
    });
    const t = await text(protocol, MeetingDetailsSchema.parse({ secretary: "Петър Измислен" }));
    expect(t).not.toMatch(/Водещ на срещата|Отговорник за времето|Протокол води|Старт –|Собственик на темата|Допълнителни теми/);
    expect(t).toContain("Иван Тестов, Мария Примерна, Петър Измислен ; Протоколчик: Петър Измислен");
    expect(t).toContain("1. Бюджет");
  });
});
