/**
 * The protocol writer's instructions, with and without an agenda.
 */
import { describe, expect, it } from "vitest";
import { MeetingDetailsSchema, ProtocolPointSchema } from "@platform/contracts";
import { protocolSystemPrompt, writeMeetingProtocol } from "../src/meeting-protocol.js";

const BRANCH_RULE = "Всяка самостоятелна тема или отчет (например всеки филиал, отдел или клиент, обсъждан отделно) е отделна точка";

describe("protocolSystemPrompt", () => {
  const withAgenda = protocolSystemPrompt({ agenda: true });
  const without = protocolSystemPrompt({ agenda: false });

  it("puts the agenda first: one point per topic with branch sub-paragraphs, not a point per branch", () => {
    expect(withAgenda).not.toContain(BRANCH_RULE);
    expect(withAgenda).toContain("по една за всяка тема от дневния ред");
    expect(withAgenda).toContain("„Филиал – Име“");
    expect(without).toContain(BRANCH_RULE);
    expect(without).not.toContain("„Филиал – Име“");
  });

  it.each([
    ["with an agenda", withAgenda],
    ["without an agenda", without],
  ])("has the attribution, length, no-repeat and decision rules %s", (_, prompt) => {
    // Attribution: named reports and opinions, impersonal joint outcomes, only known names.
    for (const verb of ["споделя", "информира", "уточнява", "обръща внимание", "взема отношение", "апелира", "счита", "се интересува"]) expect(prompt).toContain(verb);
    expect(prompt).toContain("„Обсъжда се…“");
    expect(prompt).toContain("„Решава се…“");
    expect(prompt).toContain("„Показва се…“");
    expect(prompt).toContain("Решение, взето от един човек, се приписва на него");
    expect(prompt).toContain("не гадай");
    // Length follows the discussion; no fixed 5–7 sentences.
    expect(prompt).not.toContain("5–7 изречения");
    // Detailed by default: no "leave out the minor details"; the short protocol leaves them out.
    expect(prompt).toContain("Точките не трябва да са еднакво дълги");
    expect(prompt).not.toContain("пропускай второстепенните подробности");
    // Figures stay in the summary and are not repeated as data items.
    expect(prompt).toContain("ДАННИ — само числа и показатели, които ги няма в обобщението");
    // Only binding decisions are labelled, and every decision and task goes in the table.
    expect(prompt).toContain("РЕШЕНИЕ — само обвързващо решение");
    expect(prompt).toContain("Таблицата е само за задачи: решенията НЕ влизат в нея");
    // Tasks are only in the table, and only actions given to someone are tasks.
    expect(prompt).not.toContain("ЗАДАЧА —");
    expect(prompt).toContain("Задачите не се пишат в точките");
    expect(prompt).toContain("изрично възложено");
    expect(prompt).not.toContain('"kind"');
    expect(prompt).toContain('"owners": ["…"]');
    expect(prompt).toContain("група");
  });
});

describe("protocolSystemPrompt detail", () => {
  it("leaves out minor details only in a short protocol", () => {
    const short = protocolSystemPrompt({ agenda: true, detail: "short" });
    expect(short).toContain("2–4 изречения");
    expect(short).toContain("пропускай второстепенните подробности");
    expect(short).not.toContain("Не свеждай доклада");
    const detailed = protocolSystemPrompt({ agenda: true, detail: "detailed" });
    expect(detailed).toBe(protocolSystemPrompt({ agenda: true }));
    expect(detailed).toContain("Не свеждай доклада на филиал или отдел");
  });
  it("stores detailed for meetings saved before the option existed", () => {
    expect(MeetingDetailsSchema.parse({}).protocolDetail).toBe("detailed");
    expect(MeetingDetailsSchema.parse({ protocolDetail: "short" }).protocolDetail).toBe("short");
    expect(MeetingDetailsSchema.safeParse({ protocolDetail: "medium" }).success).toBe(false);
  });
});

describe("writeMeetingProtocol", () => {
  it("keeps a long point whole: six branch reports run past 5 000 characters", async () => {
    const branches = ["Север", "Юг", "Изток", "Запад", "Център", "Последен"].map((b) => `Филиал ${b} – Мария Примерна докладва ${"подробно ".repeat(140)}край.`);
    const summary = branches.join("\n\n");
    expect(summary.length).toBeGreaterThan(7000);
    const systems: string[] = [];
    const model = {
      descriptor: { provider: "test", name: "scripted" },
      generate: async (req: { system: string }) => {
        systems.push(req.system);
        return {
        text: JSON.stringify({ meeting_type: "Среща", points: [{ number: 1, title: "Обстановка във филиалите", summary, items: [] }], tasks: [], questions: [] }),
        finishReason: "stop",
        usage: {},
        model: { provider: "test", name: "scripted" },
        };
      },
    };
    const protocol = await writeMeetingProtocol({
      model,
      segments: [{ id: "s1", speaker: "Мария", text: "Доклад.", start: 1, end: 2, final: true }],
      details: MeetingDetailsSchema.parse({ protocolDetail: "short" }),
      speakerNames: {},
      language: "bg",
    });
    expect(protocol.points[0]!.summary).toBe(summary);
    expect(protocol.points[0]!.summary).toContain("Филиал Последен");
    expect(ProtocolPointSchema.safeParse(protocol.points[0]).success).toBe(true);
    // The meeting's choice reaches the model.
    expect(systems[0]).toContain("пропускай второстепенните подробности");
  });
});
