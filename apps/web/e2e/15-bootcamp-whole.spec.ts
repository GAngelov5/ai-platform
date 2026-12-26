/** The whole way through Bootcamp: from notes to the report in English, and every screen in Bulgarian. */
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { BOOTCAMP_QUESTIONS, BootcampMapExportSchema, type AnyAnswerValue, type BootcampDetail, type QuestionId } from "@platform/contracts";
import { FURNITURE_VALUES } from "../../api/test/bootcamp-fixtures";
import { NOTES, NOTES_BG } from "../../api/test/bootcamp-replies";
import { expectAccessible, expectVisibleFocus } from "./accessibility";
import { detailOf } from "./bootcamp";
import { api, look, signIn, unique } from "./helpers";

const idOf = (page: Page) => /bootcamp\/([^?]+)/.exec(page.url())?.[1] ?? "";

/** Clicks a download link and reads the file. */
async function download(page: Page, link: string) {
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: link }).click()]);
  return { name: file.suggestedFilename(), text: await readFile(await file.path(), "utf8") };
}

test("from notes to the report, in English (AC2, AC3, AC5, AC7, AC13, AC14)", async ({ page }) => {
  const next = () => page.getByRole("button", { name: "Continue" }).click();
  const at = (n: number) => expect(page.getByText(`Question ${n} of 27`)).toBeVisible();
  const skipTo = async (from: number, to: number) => {
    for (let n = from; n < to; n += 1) {
      await at(n);
      await page.getByRole("button", { name: "Skip" }).click();
    }
  };
  const endOf = async (stage: string) => {
    await expect(page.getByRole("heading", { name: `End of stage: ${stage}` })).toBeVisible();
    await next();
  };
  await signIn(page, "alice");
  await page.goto("/bootcamp");
  await page.getByRole("button", { name: "＋ New bootcamp" }).first().click();
  const name = unique("Orchard Bakery");
  await page.getByLabel("Name of the business").fill(name);
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await page.getByRole("textbox", { name: "Notes" }).fill(NOTES);
  await page.getByRole("button", { name: "Draft answers" }).click();
  await expect(page.getByText("Questions with a draft: 7")).toBeVisible();
  await page.getByRole("button", { name: "Start the interview" }).click();

  await at(1);
  await next();
  await skipTo(2, 6);
  await endOf("Business");
  for (const n of [6, 7, 8]) {
    await at(n);
    await next();
  }
  await at(9);
  await page.getByRole("textbox").first().fill("Somebody writes it on the whiteboard.");
  await next();
  await page.getByRole("textbox", { name: "Who is “somebody”?" }).fill("Maria");
  await page.getByRole("button", { name: "Keep Whiteboard" }).click();
  await expect(page.getByText("You have looked at all of them.")).toBeVisible();
  await endOf("People");
  for (const n of [10, 11]) {
    await at(n);
    await next();
  }
  await skipTo(12, 14);
  await at(14);
  await next();
  await skipTo(15, 16);
  await endOf("Things");
  await skipTo(16, 20);
  await endOf("Work");
  await at(20);
  await page.getByLabel("Add a problem").fill("Wrong boxes");
  await page.getByLabel("Add a problem").press("Enter");
  await next();
  await at(21);
  await page.getByLabel("Times it happens").fill("12");
  await page.getByLabel("Minutes lost each time").fill("30");
  await page.getByLabel("People affected").fill("2");
  await next();
  await skipTo(22, 25);
  await endOf("Problems");
  await skipTo(25, 27);
  await at(27);
  await page.getByRole("textbox").first().fill("No hotel calls about a box");
  await next();

  // No further click: the plan opens and is written.
  await expect(page).toHaveURL(/tab=plan/);
  await expect(page.getByRole("heading", { name: "Improvements, the best first" })).toBeVisible();
  await expect(page.getByRole("listitem", { name: "Wrong boxes", exact: true })).toContainText("12 a week × 52 ÷ 12 = 52 times a month; × 30 min × people: 2 ÷ 60 = 52 hours");
  await look(page, 2000);

  const report = await download(page, "Download report");
  expect(report.name).toMatch(/\.md$/);
  expect(report.text).toContain(`# ${name}`);
  expect(report.text).toContain("**Whiteboard**");
  expect(report.text).toContain("52 hours");
  const shown = await page.getByRole("list", { name: "Improvements, the best first" }).getByRole("heading").allTextContents();
  expect([...report.text.matchAll(/^### \d+\. (.*)$/gm)].map((m) => m[1])).toEqual(shown);

  const map = await download(page, "Export map");
  expect(map.name).toMatch(/\.json$/);
  const exported = BootcampMapExportSchema.parse(JSON.parse(map.text));
  expect(exported.entities.map((e) => e.name)).toEqual(["Customer", "Order"]);
  expect(exported.systems.map((s) => s.name)).toEqual(["Email", "Order book", "Whiteboard"]);
  expect((await detailOf(page, idOf(page))).plan.status).toBe("ready");
});

/** Names that stay in Latin letters: the product, the language switch, tools, and the methods the questions come from. */
const LATIN = new Set(["Bootcamp", "EN", "English", "CRM", "Viber", "RICE", "Business", "Model", "Canvas", "Opportunity", "Solution", "Tree", "SPIN", "SIPOC", "ERP", "Excel", "Google", "Sheets", "Teams", "WhatsApp", "Messenger"]);

/** Everything a person can see or hear on the page, outside the names above. */
async function expectBulgarian(page: Page, where: string) {
  const words = await page.evaluate(() => {
    const texts = [...document.querySelectorAll("main")].map((m) => m.innerText);
    for (const el of document.querySelectorAll("main *")) if (el.checkVisibility()) for (const a of ["aria-label", "placeholder", "title"]) texts.push(el.getAttribute(a) ?? "");
    return texts.join("\n").match(/[A-Za-z]{2,}/g) ?? [];
  });
  expect.soft([...new Set(words)].filter((w) => !LATIN.has(w)), `${where}: not in Bulgarian`).toEqual([]);
}

test("every screen in Bulgarian, with labels, contrast, focus and 200% zoom (AC16)", async ({ page }) => {
  test.setTimeout(300_000);
  let stops = 0;
  const check = async (where: string, opts: { focus?: boolean } = {}) => {
    await expectBulgarian(page, where);
    await expectAccessible(page, where);
    if (opts.focus === true) stops += await expectVisibleFocus(page, where);
  };
  const next = () => page.getByRole("button", { name: "Продължи" }).click();
  const at = (n: number) => expect(page.getByText(`Въпрос ${n} от 27`)).toBeVisible();

  // The list, and starting one.
  await signIn(page, "carol");
  await page.goto("/bootcamp");
  await page.getByRole("button", { name: "БГ" }).click();
  await expect(page.getByRole("button", { name: "＋ Нов Bootcamp" }).first()).toBeVisible();
  await check("empty list");
  await page.getByRole("button", { name: "＋ Нов Bootcamp" }).first().click();
  await page.getByLabel("Име на бизнеса").fill("Мебели Дъб");
  await page.getByRole("radio", { name: "Български" }).check();
  await check("new bootcamp", { focus: true });
  await page.getByRole("button", { name: "Започни", exact: true }).click();

  // Preparation.
  await page.getByRole("textbox", { name: "Бележки" }).fill(NOTES_BG);
  await check("preparation");
  await page.getByRole("button", { name: "Подготви чернови" }).click();
  await expect(page.getByText("Въпроси с чернова: 3")).toBeVisible();
  await check("drafts are ready", { focus: true });
  const id = idOf(page);

  // The other answers are there already, so every question shows its fields filled in.
  const answers: Partial<Record<QuestionId, AnyAnswerValue>> = { ...FURNITURE_VALUES, q9: { text: "Някой го пише на дъска." } };
  delete answers.q1;
  delete answers.q27;
  let { revision } = (await detailOf(page, id)).bootcamp;
  for (const [question, value] of Object.entries(answers)) {
    ({ bootcamp: { revision } } = await api<BootcampDetail>(page, "PUT", `/api/bootcamps/${id}/answers/${question}`, { revision, state: "answered", value }));
  }
  await page.goto(`/bootcamp/${id}?tab=interview`);
  for (const [i, q] of BOOTCAMP_QUESTIONS.entries()) {
    const n = i + 1;
    await at(n);
    await expect(page.getByRole("heading", { level: 2, name: q.text.bg })).toBeVisible();
    await page.getByText("Защо питаме").click();
    if (n === 1) await expect(page.getByRole("complementary", { name: "Чернова: проверете с клиента" })).toContainText("прави кухни по поръчка за домове");
    if (n === 27) await page.getByRole("textbox").first().fill("Кухнята се монтира от първия път.");
    await check(`question ${n}`, { focus: [2, 6, 8, 16, 21, 24].includes(n) });
    await next();
    const following = BOOTCAMP_QUESTIONS[n];
    if (following === undefined || following.stage === q.stage) continue;

    // The end of the stage.
    await expect(page.getByRole("heading", { name: /^Край на етапа/ })).toBeVisible();
    if (q.stage === 2) {
      await expect(page.getByRole("textbox", { name: "Кой е „някой“?" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Остави Бяла дъска" })).toBeVisible();
      await check("end of a stage", { focus: true });
    } else {
      await expect(page.getByText("Тук няма какво да се добави.")).toBeVisible();
    }
    await next();
  }

  // The plan.
  await expect(page).toHaveURL(/tab=plan/);
  await expect(page.getByRole("heading", { name: "Подобрения, най-доброто е първо" })).toBeVisible();
  for (const summary of await page.locator("main summary:visible").all()) await summary.click();
  await check("plan", { focus: true });
  const report = await download(page, "Изтегли отчета");
  expect(report.text).toContain("## Подобрения, най-доброто е първо");
  expect((report.text.match(/[A-Za-z]{2,}/g) ?? []).filter((w) => !LATIN.has(w))).toEqual([]);

  // The map: the drawing, the list, the details and editing.
  await page.getByRole("link", { name: "Карта", exact: true }).click();
  await check("map");
  await page.getByRole("region", { name: "Карта на бизнеса" }).getByRole("button", { name: /^Проект(?!анти)/ }).first().click();
  const details = page.getByRole("complementary", { name: "Подробности" });
  await expect(details).toBeVisible();
  await check("details of an item", { focus: true });
  await page.getByRole("button", { name: "Списък" }).click();
  await check("map as a list");

  await page.goto("/bootcamp");
  await expect(page.getByRole("link", { name: "Мебели Дъб" })).toBeVisible();
  await check("list", { focus: true });
  expect(stops).toBeGreaterThan(100);
});
