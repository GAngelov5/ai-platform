import { expect, test, type Page } from "@playwright/test";
import { FURNITURE_VALUES } from "../../api/test/bootcamp-fixtures";
import { detailOf, openAt } from "./bootcamp";
import { look, signIn } from "./helpers";

const TWO_PROBLEMS = {
  q1: { text: "Fresh bread for hotels" },
  q20: { problems: [{ id: "wrong", name: "Wrong orders", description: "" }, { id: "late", name: "Late flour", description: "" }] },
  q21: { figures: [{ problemId: "wrong", times: 3, per: "week" as const, minutes: 90, people: 2 }, { problemId: "late", times: 1, per: "week" as const, minutes: 60, people: null }] },
};
const improvements = (page: Page) => page.getByRole("list", { name: "Improvements, the best first" });
const titles = (page: Page) => improvements(page).getByRole("heading").allTextContents();

/** Answers question 27 in the interview, which opens the plan. */
async function finish(page: Page) {
  await page.getByRole("textbox").fill("No wrong boxes");
  await page.getByRole("button", { name: "Continue" }).click();
}

test.describe("the plan (AC7 to AC11)", () => {
  test("starts and opens by itself, explains its numbers and follows the person's estimates", async ({ page }) => {
    await signIn(page, "alice");
    const id = await openAt(page, "q27", TWO_PROBLEMS);
    await finish(page);
    await expect(page).toHaveURL(/tab=plan/);
    await expect(page.getByText("Writing your plan…")).toBeVisible();
    await expect(page.getByRole("heading", { name: "What the answers show" })).toBeVisible();
    await look(page, 2000);

    // Every part, in the spec's order.
    expect(await page.locator("main h2:visible").allTextContents()).toEqual(["The goal", "What the answers show", "Problems by hours lost", "Improvements, the best first", "The first 90 days", "What we still don't know"]);
    await expect(page.getByText("In 90 days: No wrong boxes")).toBeVisible();

    // The hours with their calculation, and what is missing.
    const problems = page.getByRole("list", { name: "Problems by hours lost" });
    await expect(problems.getByRole("listitem", { name: "Wrong orders" })).toContainText("3 a week × 52 ÷ 12 = 13 times a month; × 90 min × people: 2 ÷ 60 = 39 hours");
    const late = problems.getByRole("listitem", { name: "Late flour" });
    await expect(late).toContainText("Not enough data");
    await expect(late).toContainText("Missing: people affected.");

    // The order: by score, those without one last.
    const before = await titles(page);
    expect(before).toEqual(["Wrong orders", "Late flour"].flatMap((p) => ["Fix the cause", "Check early", "Agree on one owner"].map((t) => `${t}: ${p}`)));
    const first = improvements(page).getByRole("listitem", { name: "Fix the cause: Wrong orders" });
    await first.getByText("How it was calculated").click();
    await expect(first).toContainText("39 hours lost × 30–50% reduction = 11.7–19.5 hours a month");
    await expect(first).toContainText("reach 78 (times a quarter × people) × impact 2 × confidence 80% ÷ effort 1 person-weeks = 125");
    await expect(first).toContainText("Assumption");

    // Much more work: it moves down at once, and stays there after a reload.
    await first.getByLabel("Effort, person-weeks").fill("20");
    await expect.poll(() => titles(page)).toEqual([before[1], before[2], before[0], ...before.slice(3)]);
    await expect(first.getByLabel("Effort, person-weeks")).toBeFocused();
    await page.getByLabel("Cost of one hour (€), optional").fill("20");
    await expect(first).toContainText("€234–€390 a month");
    // Hours for the problem without figures.
    await late.getByLabel("Hours lost a month: Late flour").fill("10");
    await expect(late).toContainText("10 hours a month");
    await expect.poll(async () => (await detailOf(page, id)).plan.adjustments).toEqual({ problems: { "problem:late": { hours: 10 } }, improvements: { improvement1: { effort: 20 } }, costPerHour: 20 });
    await page.reload();
    await expect(late).toContainText("10 hours a month");
    expect(await titles(page)).toEqual([before[1], before[2], before[0], ...before.slice(3)]);

    // An insight leads to its item on the map and to its question.
    const insight = page.getByRole("list", { name: "What the answers show" }).getByRole("listitem").first();
    await insight.getByRole("button", { name: "Wrong orders" }).click();
    await expect(page.getByRole("complementary", { name: "Details" }).getByRole("heading", { name: "Wrong orders" })).toBeVisible();
    await page.goBack();
    await insight.getByRole("button", { name: "Question 1" }).click();
    await expect(page.getByText("Question 1 of 27")).toBeVisible();

    // A changed answer makes it outdated; writing it again warns about the edits.
    await page.getByRole("textbox", { name: "What do you sell, and to whom?" }).fill("Fresh bread for hotels and schools");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByText("Question 2 of 27")).toBeVisible();
    await page.getByRole("link", { name: "Plan" }).click();
    await expect(page.getByText("Outdated")).toBeVisible();
    await page.getByRole("button", { name: "Write again" }).click();
    await expect(page.getByText("This replaces the plan and the estimates you changed in it.")).toBeVisible();
    await page.getByRole("button", { name: "Replace it" }).click();
    await expect(page.getByText("Writing your plan…")).toBeVisible();
    await expect(page.getByText("The plan matches your answers.")).toBeVisible();
    await expect(page.getByLabel("Cost of one hour (€), optional")).toHaveValue("");
    expect(await titles(page)).toEqual(before);
  });

  test("a model that is down: the answers are safe and Try again works (AC12)", async ({ page }) => {
    await signIn(page, "alice");
    const id = await openAt(page, "q27", { ...TWO_PROBLEMS, q1: { text: `Bread, but the model is down ${Date.now()}` } });
    await finish(page);
    const alert = page.getByRole("alert").filter({ hasText: "couldn't be written" });
    await expect(alert).toContainText("Your answers are safe.");
    expect((await detailOf(page, id)).answers.q27).toEqual({ state: "answered", value: { text: "No wrong boxes" } });
    await alert.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("heading", { name: "Problems by hours lost" })).toBeVisible();
  });

  test("without problems it names the questions to answer", async ({ page }) => {
    await signIn(page, "alice");
    await openAt(page, "q27", { q1: { text: "Bread" } });
    await finish(page);
    await expect(page.getByRole("heading", { name: "What is needed for a plan" })).toBeVisible();
    await page.getByRole("button", { name: "Question 20:" }).first().click();
    await expect(page.getByText("Question 20 of 27")).toBeVisible();
  });

  test("is all in Bulgarian", async ({ page }) => {
    await signIn(page, "alice");
    await openAt(page, "q27", FURNITURE_VALUES, { language: "bg" });
    await page.getByRole("button", { name: "БГ" }).click();
    await page.getByRole("button", { name: "Продължи" }).click();
    await page.getByRole("link", { name: "План" }).click();
    await expect(page.getByRole("heading", { name: "Подобрения, най-доброто е първо" })).toBeVisible();
    await expect(page.getByRole("listitem", { name: "Преработки в цеха", exact: true })).toContainText("6 пъти на месец; × 240 мин. × хора: 2 ÷ 60 = 48 часа");
    // Nothing on the page is left in English, apart from the scripted model's words.
    for (const text of await page.locator("main h2:visible, main dt, main summary, main label").allTextContents()) expect(text).not.toMatch(/\b(the|of|hours|problems)\b/i);
  });
});
