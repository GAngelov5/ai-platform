/**
 * The agenda reader: text from a .doc, .docx or .txt file, and links and passcodes removed.
 * Every fixture is synthetic (made-up names); nothing comes from a real agenda.
 */
import { describe, expect, it } from "vitest";
import type { GenerateRequest, GenerateResult, ModelGateway } from "@platform/ai";
import { MeetingDetailsSchema, type ProtocolPoint } from "@platform/contracts";
import { AgendaFileError, AgendaParseError, agendaText, enforceAgendaPlan, parseAgenda, stripSecrets } from "../src/meeting-agenda.js";
import { FIFTEEN_TOPICS, syntheticDoc, syntheticDocx } from "./agenda-fixtures.js";

const AGENDA_LINES = [
  "Дневен ред на среща на ръководството",
  "Дата: 03.03.2027, 09:30 ч.",
  "Място: Заседателна зала, Пловдив",
  "Присъединете се към срещата: https://us02web.zoom.us/j/81234567890?pwd=abcDEF123",
  "Meeting ID: 812 3456 7890",
  "Парола: 482913",
  "Участници: Иван Тестов, Мария Примерна, Петър Измислен",
  "1. Отчет на продажбите за февруари",
  "Собственик на темата: Иван Тестов",
];

describe("stripSecrets", () => {
  it("removes links, meeting IDs and passcode lines and keeps the rest", () => {
    const out = stripSecrets(AGENDA_LINES.join("\n"));
    expect(out).not.toMatch(/https?:|zoom\.us|pwd=|812 3456 7890|482913|Парола|Meeting ID/i);
    expect(out).toContain("Място: Заседателна зала, Пловдив");
    expect(out).toContain("1. Отчет на продажбите за февруари");
    expect(out).toContain("Дата: 03.03.2027, 09:30 ч.");
  });

  it("keeps a place that only names the video platform, and strips bare links inside a line", () => {
    expect(stripSecrets("Място: онлайн (Zoom)")).toBe("Място: онлайн (Zoom)");
    expect(stripSecrets("Материали: www.example.com/agenda и в папката")).toBe("Материали: и в папката");
    expect(stripSecrets("Passcode: 1234\nКод за достъп 9988\nИД на срещата: 123456789\nТема")).toBe("Тема");
  });

  it("keeps agenda topics that only mention joining or passwords", () => {
    const topics = ["4. Присъединяване на нов филиал към веригата", "5. Смяна на паролите за складовата система", "6. Password manager for the sales team", "7. PIN кодове на касите"];
    expect(stripSecrets(topics.join("\n"))).toBe(topics.join("\n"));
    expect(stripSecrets("Паролата е 4829\nPIN: 1122\nAccess code 77\nJoin the meeting\nТема")).toBe("Тема");
  });

  it("removes a link written without a scheme or www, with its pwd token", () => {
    expect(stripSecrets("Връзка: us02web.zoom.us/j/81234567890?pwd=abcDEF123\nТема")).toBe("Тема");
    expect(stripSecrets("Виж teams.microsoft.com/l/meetup-join/19%3a и папката")).toBe("Виж и папката");
    expect(stripSecrets("Място: офис Пловдив, ет. 3")).toBe("Място: офис Пловдив, ет. 3");
  });

  it("collapses the blank lines left behind", () => {
    expect(stripSecrets("А\n\n\n\nhttps://x.y/z\n\nБ")).toBe("А\n\nБ");
  });

  it("keeps amounts, company IDs, file references and topics that only look like join details", () => {
    const kept = [
      "3. Политика за пароли 2027",
      "Пароли: нова политика",
      "Присъединяване се отлага за март",
      "Цел: бюджет 120 000 000 лв. за 2027",
      "ЕИК 123456789",
      "Виж отчет.pdf/стр. 2 и report.docx/приложение",
      "Паролата е важна за всички",
    ];
    expect(stripSecrets(kept.join("\n"))).toBe(kept.join("\n"));
  });

  it("removes passcodes written with a dash, 'is', a few words or a bare code", () => {
    const secrets = ["Passcode is 4829", "Парола – 4829", "Парола за достъп 4829", "Парола за срещата: 4829", "Код: 4829", "PWD: 4829", "Pass code: 4829", "Парола: abcDEF"];
    expect(stripSecrets([...secrets, "Тема"].join("\n"))).toBe("Тема");
  });

  it("removes meeting numbers grouped like Zoom's anywhere, and plain ones on lines about the call", () => {
    expect(stripSecrets("Номер: 812 3456 7890\nТема")).toBe("Тема");
    expect(stripSecrets("Zoom: 81234567890\nТема")).toBe("Тема");
    expect(stripSecrets("Среща в Zoom 81234567890")).toBe("Среща в Zoom");
  });

  it("reads long untrusted text in linear time", () => {
    const started = performance.now();
    stripSecrets(`${"a.".repeat(20_000)}\n${"1".repeat(40_000)}\n${"парола ".repeat(5000)}`);
    expect(performance.now() - started).toBeLessThan(200);
  });
});

/** A model that answers with `reply` and keeps what it was asked. */
class ReplyModel implements ModelGateway {
  readonly descriptor = { provider: "test", name: "reply" };
  readonly requests: GenerateRequest[] = [];
  constructor(private readonly reply: string) {}
  generate(req: GenerateRequest): Promise<GenerateResult> {
    this.requests.push(req);
    return Promise.resolve({ text: this.reply, finishReason: "stop", usage: {}, model: this.descriptor });
  }
}

describe("parseAgenda", () => {
  const answer = {
    place: "Заседателна зала",
    date: "3.3.2027 г.",
    time: "09:30 ч.",
    participants: ["Иван Тестов", "Мария Примерна", "Инициатор", "Петър Измислен", ""],
    roles: { chair: "Иван Тестов", secretary: "Петър Измислен", timekeeper: "Мария Примерна" },
    topics: [...FIFTEEN_TOPICS, { title: "  " }, "junk"],
  };

  it("turns the model's answer into a plan: verbatim titles, owners as lists, three roles, participants and place", async () => {
    const model = new ReplyModel(`Ето:\n\`\`\`json\n${JSON.stringify(answer)}\n\`\`\``);
    const { plan, date, time } = await parseAgenda({ model, text: "Дневен ред…" });
    expect(plan.topics).toHaveLength(15);
    expect(plan.topics[0]).toEqual({ title: "Тема номер 1", owners: ["Иван Тестов"], attendees: "Всички", goal: "Цел 1", duration: "15 мин.", until: "10:00" });
    expect(plan.topics[2]?.owners).toEqual(["Ръководители филиали"]);
    expect(plan.topics[4]?.owners).toEqual(["Иван Тестов", "Мария Примерна"]);
    expect(plan.participants).toEqual(["Иван Тестов", "Мария Примерна", "Петър Измислен"]);
    expect(plan.roles).toEqual({ chair: "Иван Тестов", secretary: "Петър Измислен", timekeeper: "Мария Примерна" });
    expect(plan.place).toBe("Заседателна зала");
    expect({ date, time }).toEqual({ date: "03.03.2027", time: "09:30" });
  });

  it("leaves junk or missing fields empty and never takes generic role definitions as people", async () => {
    const model = new ReplyModel(
      JSON.stringify({
        place: null,
        participants: "Иван Тестов, Собственик на тема; Мария Примерна",
        roles: { chair: "Инициатор", secretary: 5, timekeeper: ["x"] },
        topics: [{ title: "Бюджет", owners: "Собственик на темата, Иван Тестов", duration: 15 }],
      }),
    );
    const { plan, date } = await parseAgenda({ model, text: "1. Бюджет" });
    expect(plan).toEqual({
      place: "",
      participants: ["Иван Тестов", "Мария Примерна"],
      roles: { chair: "", secretary: "5", timekeeper: "" },
      topics: [{ title: "Бюджет", owners: ["Иван Тестов"], attendees: "", goal: "", duration: "15", until: "" }],
    });
    expect(date).toBe("");
  });

  it("sends the model no link or passcode, and asks for verbatim titles", async () => {
    const model = new ReplyModel(JSON.stringify({ topics: [{ title: "Бюджет" }] }));
    await parseAgenda({ model, text: "1. Бюджет\nhttps://zoom.us/j/81234567890?pwd=x\nПарола: 482913" });
    const req = model.requests[0];
    expect(req?.messages[0]?.content).toContain("1. Бюджет");
    expect(JSON.stringify(req)).not.toMatch(/zoom\.us|482913|pwd=/);
    expect(req?.system).toContain("дословно");
  });

  it("loads details stored before the plan existed with no plan", () => {
    const old = { meetingType: "Среща", date: "", time: "", participants: "", agenda: "а".repeat(5000), notes: "", secretary: "", approver: "" };
    expect(MeetingDetailsSchema.parse(old)).toMatchObject({ agenda: "а".repeat(5000), agendaPlan: null });
  });

  it("explains an answer that isn't an agenda", async () => {
    await expect(parseAgenda({ model: new ReplyModel("Не мога."), text: "1. Бюджет" })).rejects.toThrow(AgendaParseError);
    await expect(parseAgenda({ model: new ReplyModel(JSON.stringify({ topics: [] })), text: "1. Бюджет" })).rejects.toThrow(/no topics/);
  });
});

describe("enforceAgendaPlan", () => {
  const topics = ["Отчет на продажбите", "Нови пазари", "Склад и логистика", "Разни"].map((title, i) => ({
    title,
    owners: i === 1 ? ["Ръководители филиали"] : ["Иван Тестов"],
    attendees: "",
    goal: "",
    duration: "",
    until: "",
  }));
  let next = 0;
  const id = () => `p${++next}`;
  const point = (title: string, summary: string, items: ProtocolPoint["items"] = []): ProtocolPoint => ({ id: id(), title, summary, items });

  it("keeps one point per topic in agenda order, matched by number or by title", () => {
    const { points, positions } = enforceAgendaPlan(topics, [
      { number: 3, extra: false, point: point("Склад и логистика", "Складът се разгледа.") },
      { number: 1, extra: false, point: point("Продажби", "Продажбите се отчетоха.") },
      // Numbered wrongly, but the title says which topic it is.
      { number: 4, extra: false, point: point("Нови пазари в региона", "Обсъдиха се новите пазари.") },
    ], { notDiscussed: "Точката не беше обсъдена.", newId: id });
    expect(points.map((p) => [p.title, p.summary, p.owners, p.extra ?? false])).toEqual([
      ["Отчет на продажбите", "Продажбите се отчетоха.", ["Иван Тестов"], false],
      ["Нови пазари", "Обсъдиха се новите пазари.", ["Ръководители филиали"], false],
      ["Склад и логистика", "Складът се разгледа.", ["Иван Тестов"], false],
      ["Разни", "Точката не беше обсъдена.", ["Иван Тестов"], false],
    ]);
    expect([...positions]).toEqual([
      [0, 3],
      [1, 1],
      [2, 2],
    ]);
  });

  it("merges two model points about one topic and puts off-agenda topics after the agenda", () => {
    const item = { id: "i1", label: "decision" as const, text: "Цените се запазват.", at: null };
    const { points, positions } = enforceAgendaPlan(topics, [
      { number: 1, extra: false, point: point("Отчет на продажбите", "Първа част.") },
      { number: null, extra: false, point: point("Отчет на продажбите – продължение", "Втора част.", [item]) },
      { number: 5, extra: true, point: point("Ремонт на покрива", "Обсъди се ремонтът.") },
      { number: 6, extra: false, point: point("Коледно парти", "Обсъди се партито.") },
    ], { notDiscussed: "—", newId: id });
    expect(points).toHaveLength(6);
    expect(points[0]).toMatchObject({ title: "Отчет на продажбите", summary: "Първа част.\n\nВтора част.", items: [item] });
    expect(points.slice(4).map((p) => [p.title, p.extra, p.owners])).toEqual([
      ["Ремонт на покрива", true, undefined],
      ["Коледно парти", true, undefined],
    ]);
    expect(positions.get(1)).toBe(1);
    expect(positions.get(2)).toBe(5);
    expect(positions.get(3)).toBe(6);
  });
});

describe("agendaText", () => {
  it("reads a legacy .doc", async () => {
    const text = await agendaText(syntheticDoc(AGENDA_LINES));
    expect(text).toContain("Отчет на продажбите за февруари");
    expect(text).toContain("Участници: Иван Тестов, Мария Примерна, Петър Измислен");
  });

  it("reads a .docx", async () => {
    const text = await agendaText(await syntheticDocx(AGENDA_LINES));
    expect(text).toContain("1. Отчет на продажбите за февруари");
    expect(text).toContain("Място: Заседателна зала, Пловдив");
  });

  it("reads UTF-8 text, with or without a BOM", async () => {
    expect(await agendaText(Buffer.from("1. Бюджет\n2. Разни", "utf8"))).toBe("1. Бюджет\n2. Разни");
    expect(await agendaText(Buffer.from("﻿1. Бюджет", "utf8"))).toBe("1. Бюджет");
  });

  it("refuses other files in plain words", async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0xff, 0xfe]);
    await expect(agendaText(png)).rejects.toThrow(AgendaFileError);
    await expect(agendaText(Buffer.from("%PDF-1.7\n1 0 obj\n", "latin1"))).rejects.toThrow(/\.doc, \.docx or \.txt/);
    await expect(agendaText(Buffer.from("PK\u0003\u0004not a word file", "latin1"))).rejects.toThrow(AgendaFileError);
    await expect(agendaText(Buffer.alloc(0))).rejects.toThrow(AgendaFileError);
  });
});
