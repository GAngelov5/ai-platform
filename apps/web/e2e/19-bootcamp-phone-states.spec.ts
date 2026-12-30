/**
 * No Bootcamp page scrolls sideways on a phone in the states a person meets on the way (suggestions,
 * forms, warnings, errors), nor with names that are one long word, up to what each field takes.
 */
import { expect, test, type Page } from "@playwright/test";
import { BOOTCAMP_QUESTIONS, type AnyAnswerValue, type BootcampDetail, type QuestionId } from "@platform/contracts";
import { translate, type MessageKey } from "@platform/ui";
import { BAKERY_VALUES, FURNITURE_VALUES } from "../../api/test/bootcamp-fixtures";
import { NOTES, NOTES_BG } from "../../api/test/bootcamp-replies";
import { detailOf, fits, openAt } from "./bootcamp";
import { api, signIn } from "./helpers";

type Answers = Partial<Record<QuestionId, AnyAnswerValue>>;

const LIMITS = new Map(Object.entries({ verb: 60, who: 120, measure: 300, now: 120, target: 120, start: 300, receiver: 300, text: 1000, description: 1500, why: 1500, tried: 1500 }));

/** The same answers with every text as one word without a space, as long as its field allows. */
function inLongWords(values: Answers, letter: string): Answers {
  let count = 0;
  // The number at the end keeps the names different.
  const word = (max: number) => `${letter.repeat(max - 3)}${String((count += 1)).padStart(3, "0")}`;
  const all: Answers = {};
  for (const [id, value] of Object.entries(values)) {
    const name = id === "q16" || id === "q20" ? 120 : 80;
    const long: AnyAnswerValue = JSON.parse(JSON.stringify(value), (key, part: unknown) => {
      if (key === "chips" && Array.isArray(part)) return part.map(() => word(60));
      const max = key === "name" ? name : LIMITS.get(key);
      return typeof part === "string" && part !== "" && max !== undefined ? word(max) : part;
    });
    Object.assign(all, { [id]: long });
  }
  return all;
}

/** Shows the bootcamp in a state that is hard to reach, such as a plan that is being written. */
async function showAs(page: Page, id: string, change: (detail: BootcampDetail) => BootcampDetail) {
  await page.route(`**/api/bootcamps/${id}`, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    return route.fulfill({ response, json: change(await response.json()) });
  });
}

const openAll = async (page: Page) => {
  for (const details of await page.locator("main details:visible").all()) await details.evaluate((el) => el.setAttribute("open", ""));
};

const LANGUAGES = [
  { language: "en", button: "EN", values: BAKERY_VALUES, letter: "W", found: "Somebody writes it on the whiteboard.", notes: NOTES },
  { language: "bg", button: "БГ", values: FURNITURE_VALUES, letter: "Щ", found: "Някой го пише на бялата дъска.", notes: NOTES_BG },
] as const;

for (const { language, button, values, letter, found, notes } of LANGUAGES) {
  const t = (key: MessageKey, vars?: Record<string, string | number>) => translate(language, key, vars);
  const press = (page: Page, key: MessageKey) => page.getByRole("button", { name: t(key), exact: true }).click();
  const start = async (page: Page) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, "alice");
    await page.goto("/bootcamp");
    await page.getByRole("button", { name: button, exact: true }).click();
  };

  for (const names of ["usual names", "long words"] as const) {
    const long = names === "long words";
    const answers: Answers = { ...(long ? inLongWords(values, letter) : values), q9: { text: long ? `${found} It is one long word.` : found } };
    const name = long ? letter.repeat(120) : "Orchard Bakery";
    const suggested = long ? 2 : 1;

    test.describe(`${language}, ${names}`, () => {
      test("the end of a stage with a follow-up and suggestions", async ({ page }) => {
        await start(page);
        await openAt(page, "end2", answers, { language, name });
        const rows = page.getByRole("list", { name: t("bootcamp.review.suggestions") }).locator(":scope > li");
        await expect(rows).toHaveCount(suggested);
        await expect(page.getByRole("list", { name: t("bootcamp.followUps") })).toBeVisible();
        await fits(page, "suggestion");
        for (let i = 0; i < suggested; i += 1) await rows.nth(i).getByRole("button", { expanded: false }).click();
        await expect(rows.getByRole("textbox")).toHaveCount(suggested);
        await fits(page, "suggestion, being edited");
      });

      test("the map: every item, every form, the drawing and the list", async ({ page }) => {
        await start(page);
        const id = await openAt(page, "end2", answers, { language, name });
        await expect(page.getByRole("list", { name: t("bootcamp.review.suggestions") }).locator(":scope > li")).toHaveCount(suggested);
        const { map } = await detailOf(page, id);
        await page.goto(`/bootcamp/${id}?tab=map`);
        await press(page, "bootcamp.edit.add");
        await fits(page, "form for a new item");
        await press(page, "bootcamp.cancel");
        for (const item of map.items) {
          await page.locator(`[id="map-${item.id}"]`).click();
          await expect(page.getByRole("complementary").getByRole("heading", { level: 3 })).toHaveText(item.name);
          await fits(page, `details of ${item.id}`);
        }
        // One of each kind is enough for the forms.
        const kinds = new Map(map.items.map((i) => [i.kind, i]));
        for (const item of kinds.values()) {
          await page.locator(`[id="map-${item.id}"]`).click();
          for (const action of ["rename", "connect", "merge", "delete"] as const) {
            const open = page.locator(`[id="edit-${action}-${item.id}"]`);
            if ((await open.count()) === 0) continue;
            await open.click();
            await fits(page, `${action} ${item.id}`);
          }
        }
        await press(page, "bootcamp.view.list");
        await fits(page, "map as a list");
        for (const item of kinds.values()) {
          const row = page.locator(`[id="list-${item.id}"]`);
          if ((await row.getAttribute("aria-expanded")) === "false") await row.click();
          await expect(page.locator(`[id="edit-rename-${item.id}"]`)).toBeVisible();
          await fits(page, `list with ${item.id} open`);
        }
      });

      test("the plan: ready, outdated, being replaced, written again and failed", async ({ page }) => {
        await start(page);
        const id = await openAt(page, "done", answers, { language, name });
        const improvements = page.getByRole("heading", { name: t("bootcamp.plan.improvements") });
        await page.goto(`/bootcamp/${id}?tab=plan`);
        await expect(improvements).toBeVisible();
        await openAll(page);
        await fits(page, "plan");
        const { bootcamp } = await detailOf(page, id);
        await api(page, "PUT", `/api/bootcamps/${id}/answers/q3`, { revision: bootcamp.revision, state: "answered", value: { text: "Changed" } });
        await page.reload();
        await expect(page.getByText(t("bootcamp.plan.outdated"))).toBeVisible();
        await press(page, "bootcamp.plan.writeAgain");
        await expect(page.getByRole("button", { name: t("bootcamp.plan.replace"), exact: true })).toBeVisible();
        await fits(page, "outdated plan with the warning");
        await showAs(page, id, (d) => ({ ...d, plan: { ...d.plan, status: "pending" } }));
        await page.reload();
        await expect(page.getByText(t("bootcamp.plan.writing"))).toBeVisible();
        await fits(page, "plan being written");
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await showAs(page, id, (d) => ({ ...d, plan: { ...d.plan, status: "failed", error: "unavailable" } }));
        await page.reload();
        await expect(page.getByText(t("bootcamp.plan.failedOld"))).toBeVisible();
        await fits(page, "failed plan");
      });

      test("the list: a new bootcamp, a new name, none yet", async ({ page }) => {
        await start(page);
        await openAt(page, "q1", {}, { language, name });
        await page.goto("/bootcamp");
        await press(page, "bootcamp.new");
        await fits(page, "form for a new bootcamp");
        await page.getByRole("button", { name: t("bootcamp.renameNamed", { name }), exact: true }).first().click();
        await fits(page, "a bootcamp being renamed");
        await page.route("**/api/bootcamps", (route) => route.fulfill({ json: [] }));
        await page.reload();
        await expect(page.getByText(t("bootcamp.empty"))).toBeVisible();
        await fits(page, "no bootcamps");
      });
    });
  }

  test(`${language}, long words: every question`, async ({ page }) => {
    await start(page);
    const id = await openAt(page, "q1", inLongWords(values, letter), { language, name: letter.repeat(120) });
    for (const { id: position } of BOOTCAMP_QUESTIONS) {
      await api(page, "PATCH", `/api/bootcamps/${id}`, { position });
      await page.goto(`/bootcamp/${id}?tab=interview`);
      await expect(page.locator(`#question-${position}`)).toBeVisible();
      await openAll(page);
      await fits(page, position);
    }
  });

  test(`${language}: questions without the earlier answers, drafts, notes under a number and errors`, async ({ page }) => {
    await start(page);
    const id = await openAt(page, "q1", {}, { language });
    for (const { id: position } of BOOTCAMP_QUESTIONS) {
      await api(page, "PATCH", `/api/bootcamps/${id}`, { position });
      await page.goto(`/bootcamp/${id}?tab=interview`);
      await expect(page.locator(`#question-${position}`)).toBeVisible();
      await fits(page, `${position} without answers`);
    }
    await page.goto(`/bootcamp/${id}?tab=plan`);
    await expect(page.getByText(t("bootcamp.plan.notYet"))).toBeVisible();
    await fits(page, "no plan yet");
    await page.goto(`/bootcamp/${id}?tab=map`);
    await expect(page.getByText(t("bootcamp.mapEmpty"))).toBeVisible();
    await fits(page, "empty map");

    await page.goto(`/bootcamp/${id}?tab=preparation`);
    await page.locator("#notes").fill(notes);
    await press(page, "bootcamp.prep.start");
    await expect(page.getByRole("list", { name: t("bootcamp.prep.drafts") })).toBeVisible();
    await fits(page, "preparation with drafts");
    await api(page, "PATCH", `/api/bootcamps/${id}`, { position: "q6" });
    await page.goto(`/bootcamp/${id}?tab=interview`);
    await expect(page.getByText(t("bootcamp.draft.title"))).toBeVisible();
    await fits(page, "a draft");

    await openAt(page, "q21", values, { language });
    const minutes = page.getByLabel(t("bootcamp.figures.minutes")).first();
    for (const typed of ["1,200.50", "about ten"]) {
      await minutes.fill(typed);
      await expect(minutes).toHaveAttribute("aria-describedby", /.+/);
      await fits(page, `the note under ${typed}`);
    }
    await page.route("**/answers/q21", (route) => route.abort());
    await press(page, "bootcamp.continue");
    await expect(page.getByText(t("bootcamp.saveFailed"))).toBeVisible();
    await fits(page, "an answer that wasn't saved");
    await page.route("**/answers/q21", (route) => route.fulfill({ status: 409, json: { error: "bootcamp_conflict" } }));
    await press(page, "bootcamp.tryAgain");
    await expect(page.getByText(t("bootcamp.conflictText"))).toBeVisible();
    await fits(page, "changed in another window");
    await page.route("**/map", (route) => route.fulfill({ status: 409, json: { error: "bootcamp_conflict" } }));
    await page.goto(page.url().replace("tab=interview", "tab=map"));
    await press(page, "bootcamp.edit.add");
    await page.getByLabel(t("bootcamp.edit.name"), { exact: true }).fill("Label printer");
    await press(page, "bootcamp.add");
    await expect(page.getByText(t("bootcamp.edit.conflict"))).toBeVisible();
    await fits(page, "a map changed in another window");

    await openAt(page, "q1", {}, { language });
    await press(page, "bootcamp.continue");
    await expect(page.getByText(t("bootcamp.emptyAnswer"))).toBeVisible();
    await fits(page, "an empty answer");
    const down = await openAt(page, "end1", { q1: { text: "the model is down" } }, { language });
    await expect(page.getByText(t("bootcamp.review.failed"))).toBeVisible();
    await fits(page, "a stage that couldn't be read");
    await showAs(page, down, (d) => ({ ...d, preparation: { ...d.preparation, status: "failed", error: "unavailable" } }));
    await page.goto(`/bootcamp/${down}?tab=preparation`);
    await expect(page.getByText(t("bootcamp.prep.failed"))).toBeVisible();
    await fits(page, "failed drafts");
    await page.goto("/bootcamp/00000000-0000-4000-8000-000000000000");
    await expect(page.getByText(t("bootcamp.notFoundText"))).toBeVisible();
    await fits(page, "not found");
  });
}
