/** Bootcamp as a person meets it: every answer typed on screen, and the situations around the main path. */
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { BOOTCAMP_QUESTIONS, BootcampMapExportSchema } from "@platform/contracts";
import { BAKERY_VALUES } from "../../api/test/bootcamp-fixtures";
import { NOTES } from "../../api/test/bootcamp-replies";
import { detailOf, openAt } from "./bootcamp";
import { signIn, unique } from "./helpers";

const form = (page: Page) => page.locator("form");
const next = (page: Page) => page.getByRole("button", { name: "Continue" }).click();
const at = (page: Page, n: number) => expect(page.getByText(`Question ${n} of 27`)).toBeVisible();
const idOf = (page: Page) => /bootcamp\/([^?]+)/.exec(page.url())?.[1] ?? "";
const improvements = (page: Page) => page.getByRole("list", { name: "Improvements, the best first" });
const planIsThere = (page: Page) => expect(page.getByRole("heading", { name: "Improvements, the best first" })).toBeVisible();

async function pastEndOf(page: Page, stage: string) {
  await expect(page.getByRole("heading", { name: `End of stage: ${stage}` })).toBeVisible();
  await next(page);
}
async function addAll(page: Page, label: string, names: readonly string[]) {
  for (const name of names) {
    await page.getByLabel(label, { exact: true }).fill(name);
    await page.getByLabel(label, { exact: true }).press("Enter");
  }
}
async function download(page: Page, link: string) {
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: link }).click()]);
  return await readFile(await file.path(), "utf8");
}
/** What the browser complains about while the page is used. */
function complaints(page: Page): string[] {
  const found: string[] = [];
  page.on("pageerror", (error) => found.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") found.push(message.text());
  });
  return found;
}

test("all 27 questions typed by hand end up on the map, in the plan, in the report and in the export (AC3, AC4, AC8, AC13, AC14)", async ({ page }) => {
  const errors = complaints(page);
  await signIn(page, "alice");
  await page.goto("/bootcamp");
  await page.getByRole("button", { name: "＋ New bootcamp" }).first().click();
  await page.getByLabel("Name of the business").fill(unique("Hill Bakery"));
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await page.getByRole("button", { name: "Skip and start the interview" }).click();

  // 1. Business
  await at(page, 1);
  await page.getByRole("textbox").fill("Bread and cakes for hotels");
  await next(page);
  await at(page, 2);
  await form(page).getByRole("button", { name: "Phone", exact: true }).click();
  await next(page);
  await at(page, 3);
  await page.getByRole("textbox").fill("Hotels bring the most, flour costs the most");
  await next(page);
  await at(page, 4);
  await page.getByRole("radio", { name: "Fewer mistakes" }).check();
  await next(page);
  await at(page, 5);
  await page.getByLabel("What you measure").fill("Wrong boxes a week");
  await page.getByLabel("Now").fill("12");
  await page.getByLabel("Target").fill("3");
  await next(page);
  await pastEndOf(page, "Business");

  // 2. People. A name that looks like HTML and Markdown is only a name.
  await at(page, 6);
  await addAll(page, "Add a team", ["Office", "Cakes & <b>pies</b>"]);
  await page.getByLabel("People in Office").fill("3");
  await next(page);
  await at(page, 7);
  await form(page).getByRole("button", { name: "Email", exact: true }).click();
  await addAll(page, "Add your own", ["Order book"]);
  await next(page);
  await at(page, 8);
  await page.getByRole("checkbox", { name: "Office uses Order book", exact: true }).check();
  await next(page);
  await at(page, 9);
  await page.getByRole("textbox").first().fill("The owner");
  await next(page);
  await pastEndOf(page, "People");

  // 3. Things
  await at(page, 10);
  await form(page).getByRole("button", { name: "Customer", exact: true }).click();
  await form(page).getByRole("button", { name: "Order", exact: true }).click();
  await next(page);
  await at(page, 11);
  await page.getByLabel("Order is kept in").selectOption("Order book");
  await page.getByLabel("Order is kept correct by").selectOption("Office");
  await next(page);
  await at(page, 12);
  await page.locator("summary").filter({ hasText: "Order" }).click();
  const order = page.getByRole("group", { name: "About Order" });
  await order.getByRole("button", { name: "Number", exact: true }).click();
  await order.getByRole("button", { name: "Date", exact: true }).click();
  await next(page);
  await at(page, 13);
  await page.locator("summary").filter({ hasText: "Order" }).click();
  await order.getByRole("button", { name: "New", exact: true }).click();
  await order.getByRole("button", { name: "Delivered", exact: true }).click();
  await next(page);
  await at(page, 14);
  await page.getByLabel("What it does").fill("places");
  // Not added with the button: it is a finished sentence, so Continue keeps it.
  await next(page);
  await at(page, 15);
  await form(page).getByRole("button", { name: "Customer", exact: true }).click();
  await next(page);
  await pastEndOf(page, "Things");

  // 4. Work
  await at(page, 16);
  await page.getByLabel("Name of the process").fill("From order to delivery");
  await addAll(page, "Add a step", ["Write the order", "Bake", "Deliver"]);
  await page.getByLabel("Bake is done by").selectOption("Cakes & <b>pies</b>");
  await page.getByLabel("Write the order works with").selectOption("Order");
  await next(page);
  await at(page, 17);
  await page.getByRole("radio", { name: "Bake" }).check();
  await next(page);
  await at(page, 18);
  await page.getByRole("checkbox", { name: "Write the order" }).check();
  await next(page);
  await at(page, 19);
  await page.getByRole("checkbox", { name: "Deliver" }).check();
  await page.getByLabel("Whose approval Deliver needs").fill("The owner");
  await next(page);
  await pastEndOf(page, "Work");

  // 5. Problems
  await at(page, 20);
  await addAll(page, "Add a problem", ["Wrong boxes", "Late flour"]);
  await next(page);
  await at(page, 21);
  const wrong = page.getByRole("group", { name: "Wrong boxes" });
  await wrong.getByLabel("Times it happens").fill("3");
  await wrong.getByLabel("Minutes lost each time").fill("90");
  await wrong.getByLabel("People affected").fill("2");
  await next(page);
  await at(page, 22);
  await page.getByRole("group", { name: "About Wrong boxes" }).getByRole("button", { name: "Lost orders" }).click();
  await next(page);
  await at(page, 23);
  await wrong.getByLabel("Why does it happen?").fill("Orders are written down by hand");
  await next(page);
  await at(page, 24);
  await form(page).getByRole("button", { name: "Late flour", exact: true }).click();
  await next(page);
  await pastEndOf(page, "Problems");

  // 6. Change
  await at(page, 25);
  await form(page).getByRole("button", { name: "Budget", exact: true }).click();
  await next(page);
  await at(page, 26);
  await page.getByLabel("Who", { exact: true }).fill("Maria");
  await page.getByLabel("Hours a week").fill("4");
  await next(page);
  await at(page, 27);
  await page.getByRole("textbox").first().fill("No hotel calls about a box");
  await next(page);

  // The plan opens by itself, and nothing is missing from it.
  await expect(page).toHaveURL(/tab=plan/);
  await planIsThere(page);
  await expect(page.getByText("Every question was answered.")).toBeVisible();
  await expect(page.getByText("In 90 days: No hotel calls about a box")).toBeVisible();
  const problems = page.getByRole("list", { name: "Problems by hours lost" });
  await expect(problems.getByRole("listitem", { name: "Wrong boxes" })).toContainText("39 hours a month");
  await expect(problems.getByRole("listitem", { name: "Late flour" })).toContainText("Hurts most: no. 1");
  await expect(problems.getByRole("listitem", { name: "Late flour" })).toContainText("Not enough data");
  // Three improvements of 30–50% each: together at most the problem's 39 hours.
  await expect(page.getByRole("status").filter({ hasText: "Expected saving of all together" })).toContainText("35.1–39 hours a month");

  // The export has everything on the map.
  const exported = BootcampMapExportSchema.parse(JSON.parse(await download(page, "Export map")));
  const { map, answers } = await detailOf(page, idOf(page));
  expect(BOOTCAMP_QUESTIONS.filter((q) => answers[q.id]?.state !== "answered").map((q) => q.id)).toEqual([]);
  const { entities, teams, systems, steps, problems: exportedProblems, links } = exported;
  expect(new Set([entities, teams, systems, steps, exportedProblems].flatMap((items) => items.map((i) => i.id)))).toEqual(new Set(map.items.map((i) => i.id)));
  expect(links.map((l) => l.id)).toEqual(map.links.map((l) => l.id));
  const entity = entities.find((e) => e.name === "Order");
  expect(entity).toMatchObject({ confirmed: true, sources: expect.arrayContaining(["q10", "q11", "q12", "q13"]), recordSystemId: systems.find((s) => s.name === "Order book")?.id, responsibleTeamId: teams.find((t) => t.name === "Office")?.id });
  expect(entity?.fields.map((f) => f.name)).toEqual(["Number", "Date"]);
  expect(entity?.stages.map((s) => s.name)).toEqual(["New", "Delivered"]);
  expect(links.find((l) => l.verb === "places")).toMatchObject({ kind: "relation", fromMany: false, toMany: true });
  expect(steps.map((s) => [s.name, s.marks, s.approver])).toEqual([["Write the order", ["retyped"], ""], ["Bake", ["waits"], ""], ["Deliver", ["approval"], "The owner"]]);

  const report = await download(page, "Download report");
  expect(report).toContain(String.raw`Cakes \& \<b\>pies\</b\>`);
  for (const part of ["Fewer mistakes", "Measured by: Wrong boxes a week", "kept in Order book", "stages: New → Delivered", "One Customer places many Order", "needs approval (The owner)", "39 hours a month", "Every question was answered."]) expect(report).toContain(part);

  // On the map the odd name is shown as it was typed.
  await page.getByRole("link", { name: "Map", exact: true }).click();
  await expect(page.getByRole("button", { name: "Cakes & <b>pies</b>" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("someone else, also an admin, gets nothing from the address of a bootcamp (AC15)", async ({ page, browser, baseURL }) => {
  await signIn(page, "alice");
  const name = unique("Private Bakery");
  const id = await openAt(page, "q1", { q1: { text: "A secret recipe" } }, { name });
  for (const who of ["bob", "dana"]) {
    const context = await browser.newContext({ baseURL });
    const other = await context.newPage();
    await signIn(other, who);
    for (const tab of ["", "?tab=map", "?tab=plan"]) {
      await other.goto(`/bootcamp/${id}${tab}`);
      await expect(other.getByRole("heading", { name: "This bootcamp doesn't exist" })).toBeVisible();
    }
    for (const file of ["", "/report.md", "/map.json", "/preparation"]) {
      const res = await other.request.get(`/api/bootcamps/${id}${file}`);
      expect(res.status(), `${who}: ${file}`).toBe(404);
      expect(await res.text()).not.toContain("secret");
    }
    await other.goto("/bootcamp");
    await expect(other.getByRole("button", { name: "＋ New bootcamp" }).first()).toBeVisible();
    await expect(other.getByText(name)).toHaveCount(0);
    await context.close();
  }
});

test("a draft nobody confirmed is never a fact: not on the map, in the plan, the report or the export (AC2)", async ({ page }) => {
  await signIn(page, "alice");
  await page.goto("/bootcamp");
  await page.getByRole("button", { name: "＋ New bootcamp" }).first().click();
  await page.getByLabel("Name of the business").fill(unique("Draft Bakery"));
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await page.getByRole("textbox", { name: "Notes" }).fill(NOTES);
  await page.getByRole("button", { name: "Draft answers" }).click();
  await expect(page.getByText("Questions with a draft: 7")).toBeVisible();
  await page.getByRole("button", { name: "Start the interview" }).click();
  await at(page, 1);

  // Straight to the problems and the end, past every draft.
  const stages = page.getByRole("navigation", { name: "Stages" });
  await stages.getByRole("button", { name: "Problems" }).click();
  await at(page, 20);
  await addAll(page, "Add a problem", ["Wrong boxes"]);
  await next(page);
  await at(page, 21);
  await stages.getByRole("button", { name: "Change" }).click();
  for (const n of [25, 26, 27]) {
    await at(page, n);
    await page.getByRole("button", { name: "Skip" }).click();
  }
  await planIsThere(page);
  const unknowns = page.getByRole("list", { name: "What we still don't know" });
  await expect(unknowns.getByRole("listitem").filter({ hasText: "Question 6:" })).toContainText("only a draft from your notes");
  await expect(unknowns.getByRole("listitem").filter({ hasText: "Question 27:" })).toContainText("skipped");

  expect(await download(page, "Download report")).toContain("**Office** (suggested, not checked)");
  const { teams, entities } = BootcampMapExportSchema.parse(JSON.parse(await download(page, "Export map")));
  expect([...teams, ...entities].map((i) => [i.name, i.confirmed])).toEqual([["Office", false], ["Drivers", false], ["Customer", false], ["Order", false]]);
  await page.getByRole("link", { name: "Map", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Office/ })).toContainText("Suggested");
});

test("estimates off the scale are brought back to it, on the page, after a reload and in the report (AC9, AC10)", async ({ page }) => {
  await signIn(page, "alice");
  const id = await openAt(page, "q27", {
    q20: { problems: [{ id: "wrong", name: "Wrong boxes", description: "" }] },
    q21: { figures: [{ problemId: "wrong", times: 3, per: "week", minutes: 90, people: 2 }] },
  });
  await page.getByRole("textbox").first().fill("No wrong boxes");
  await next(page);
  await planIsThere(page);
  const first = improvements(page).getByRole("listitem", { name: "Fix the cause: Wrong boxes" });
  await first.getByText("How it was calculated").click();
  // 100% is more than anyone may promise, "to" is below "from", and no work at all isn't possible.
  await first.getByLabel("Reduction from, %").fill("100");
  await first.getByLabel("Reduction to, %").fill("20");
  await first.getByLabel("Effort, person-weeks").fill("0");
  const sums = ["39 hours lost × 20–80% reduction = 7.8–31.2 hours a month", "÷ effort 0.5 person-weeks = 250"];
  for (const sum of sums) await expect(first).toContainText(sum);
  // Letters aren't a number: the plan's own estimate counts again.
  await page.getByLabel("Cost of one hour (€), optional").fill("abc");
  await expect(first).not.toContainText("€");
  await expect.poll(async () => (await detailOf(page, id)).plan.adjustments.improvements.improvement1).toEqual({ low: 80, high: 20, effort: 0 });
  await page.reload();
  await first.getByText("How it was calculated").click();
  for (const sum of sums) await expect(first).toContainText(sum);
  const report = await download(page, "Download report");
  for (const sum of sums) expect(report).toContain(sum);
});

test("the page can be closed while the plan is being written (AC7)", async ({ page, context }) => {
  await signIn(page, "alice");
  const name = unique("Closed Bakery");
  await openAt(page, "q27", { q20: { problems: [{ id: "wrong", name: "Wrong boxes", description: "" }] } }, { name });
  await page.getByRole("textbox").first().fill("No wrong boxes");
  await next(page);
  await expect(page.getByText("Your answers are being checked. Then the plan is written.")).toBeVisible();
  await page.close();

  const later = await context.newPage();
  await expect(async () => {
    await later.goto("/bootcamp");
    await expect(later.getByRole("listitem").filter({ hasText: name })).toContainText("Plan ready", { timeout: 1000 });
  }).toPass();
  await later.getByRole("link", { name }).click();
  await later.getByRole("link", { name: "Plan", exact: true }).click();
  await planIsThere(later);
});

test("on a phone no screen scrolls sideways", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "alice");
  const id = await openAt(page, "q1", BAKERY_VALUES);
  const fits = async (where: string) => expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), where).toBeLessThanOrEqual(0);
  const stageNames = ["Business", "People", "Things", "Work", "Problems"];
  for (const [i, q] of BOOTCAMP_QUESTIONS.entries()) {
    await at(page, i + 1);
    await fits(q.id);
    await page.getByRole("button", { name: "Skip" }).click();
    const following = BOOTCAMP_QUESTIONS[i + 1];
    if (following !== undefined && following.stage !== q.stage) await pastEndOf(page, stageNames[q.stage - 1] ?? "");
  }
  // Question 27 was answered before, so there is a plan already, and it opens with a click.
  await fits("end of the interview");
  await page.getByRole("button", { name: "Open the plan" }).click();
  await planIsThere(page);
  for (const summary of await page.locator("main summary:visible").all()) await summary.click();
  await fits("plan");
  for (const tab of ["preparation", "map"]) {
    await page.goto(`/bootcamp/${id}?tab=${tab}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await fits(tab);
  }
  await page.goto("/bootcamp");
  await expect(page.getByRole("listitem").first()).toBeVisible();
  await fits("list");
});

test("with the development model the plan page says that it needs a real one (AC12)", async ({ page }) => {
  await signIn(page, "alice");
  const id = await openAt(page, "q27", {});
  // What the API answers with that model (bootcamp-plan-job.test.ts); the test server has a scripted one.
  const detail = await detailOf(page, id);
  await page.route(`**/api/bootcamps/${id}`, (route) => route.fulfill({ json: { ...detail, plan: { ...detail.plan, status: "failed", error: "fake_model" } } }));
  await page.goto(`/bootcamp/${id}?tab=plan`);
  await expect(page.getByRole("alert").filter({ hasText: "Your answers are safe." })).toContainText("need a real one");
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await page.unrouteAll({ behavior: "wait" });
});
