/** Bootcamp: what an independent evaluation found, as a person would meet it. */
import { expect, test, type Page } from "@playwright/test";
import { detailOf, openAt } from "./bootcamp";
import { api, signIn } from "./helpers";

const next = (page: Page) => page.getByRole("button", { name: "Continue" }).click();
const at = (page: Page, n: number) => expect(page.getByText(`Question ${n} of 27`)).toBeVisible();
const drawing = (page: Page) => page.getByRole("region", { name: "Business map" });
const plannedProblem = (page: Page, name: string) => page.getByRole("list", { name: "Problems by hours lost" }).getByRole("listitem", { name, exact: true });

/** Fails unless all of it can be seen without scrolling; being in the page isn't enough. */
const inSight = (page: Page, name: string) => expect(drawing(page).getByRole("button", { name })).toBeInViewport({ ratio: 0.99 });

async function giveFigures(page: Page, problem: string, figures: { times: string; minutes: string; people: string }) {
  const group = page.getByRole("group", { name: problem, exact: true });
  await group.getByLabel("Times it happens").fill(figures.times);
  await group.getByLabel("Minutes lost each time").fill(figures.minutes);
  await group.getByLabel("People affected").fill(figures.people);
}
/** From question 25 to the finished plan. */
async function skipToPlan(page: Page) {
  for (const n of [25, 26, 27]) {
    await at(page, n);
    await page.getByRole("button", { name: "Skip" }).click();
  }
  await expect(page.getByRole("heading", { name: "Improvements, the best first" })).toBeVisible();
}

for (const width of [1280, 1440, 1920]) {
  test(`a tool and a problem just answered are in sight on the map beside the interview at ${width} px (AC4)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await signIn(page, "alice");
    await openAt(page, "q7", { q6: { teams: [{ id: "o", name: "Office", people: 3 }] } });
    await at(page, 7);
    await page.getByLabel("Add your own", { exact: true }).fill("Warehouse sheet");
    await page.getByLabel("Add your own", { exact: true }).press("Enter");
    await next(page);
    await at(page, 8);
    await inSight(page, "Warehouse sheet");
    await page.getByRole("navigation", { name: "Stages" }).getByRole("button", { name: "Problems" }).click();
    await at(page, 20);
    await page.getByLabel("Add a problem", { exact: true }).fill("Lost keys");
    await page.getByLabel("Add a problem", { exact: true }).press("Enter");
    await next(page);
    await at(page, 21);
    for (const name of ["Office", "Warehouse sheet", "Lost keys"]) await inSight(page, name);
    for (const kind of ["Teams", "Steps", "Things", "Tools", "Problems"]) await expect(drawing(page).locator("svg").getByText(kind, { exact: true })).toBeInViewport({ ratio: 0.99 });
  });
}

test("with the details open on the Map tab every column stays in sight (AC4)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, "alice");
  const id = await openAt(page, "q21", { q6: { teams: [{ id: "o", name: "Office", people: 3 }] }, q20: { problems: [{ id: "k", name: "Lost keys", description: "" }] } });
  await page.goto(`/bootcamp/${id}?tab=map`);
  await drawing(page).getByRole("button", { name: "Office" }).click();
  await expect(page.getByRole("complementary", { name: "Details" })).toBeVisible();
  await inSight(page, "Office");
  await inSight(page, "Lost keys");
});

test("where the drawing can't fit, it says that it scrolls sideways", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "alice");
  const id = await openAt(page, "q21", { q20: { problems: [{ id: "k", name: "Lost keys", description: "" }] } });
  await page.goto(`/bootcamp/${id}?tab=map`);
  const hint = page.getByText("Scroll the drawing sideways to see all five columns.");
  await expect(hint).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(hint).toHaveCount(0);
});

test("a problem can be replaced after its figures, effects and causes were given (AC3)", async ({ page }) => {
  const seven = Array.from({ length: 7 }, (_, i) => ({ id: `p${i}`, name: `Problem ${i + 1}`, description: "" }));
  await signIn(page, "alice");
  const id = await openAt(page, "q20", {
    q20: { problems: seven },
    q21: { figures: seven.map((p) => ({ problemId: p.id, times: 2, per: "week", minutes: 30, people: 2 })) },
    q22: { effects: seven.map((p) => ({ problemId: p.id, chips: [], text: "Late deliveries" })) },
    q23: { causes: seven.map((p) => ({ problemId: p.id, why: "Nobody checks", tried: "" })) },
  });
  await at(page, 20);
  await page.getByRole("button", { name: "Remove Problem 7" }).click();
  await page.getByLabel("Add a problem", { exact: true }).fill("The new one");
  await page.getByLabel("Add a problem", { exact: true }).press("Enter");
  await next(page);
  await at(page, 21);
  await giveFigures(page, "The new one", { times: "1", minutes: "60", people: "3" });
  await next(page);
  await at(page, 22);
  await page.getByRole("group", { name: "The new one", exact: true }).getByRole("textbox").last().fill("Angry hotels");
  await next(page);
  await at(page, 23);
  await page.getByRole("group", { name: "The new one", exact: true }).getByLabel("Why does it happen?").fill("Too few vans");
  await next(page);
  await at(page, 24);

  const { answers } = await detailOf(page, id);
  const q = { q20: answers.q20, q21: answers.q21, q22: answers.q22, q23: answers.q23 };
  if (q.q20?.state !== "answered" || q.q21?.state !== "answered" || q.q22?.state !== "answered" || q.q23?.state !== "answered") throw new Error("not answered");
  const ids = new Set(q.q20.value.problems.map((p) => p.id));
  expect([ids.size, ids.has("p6")]).toEqual([7, false]);
  // Every problem on the list has its row, and the removed one has none left.
  for (const rows of [q.q21.value.figures, q.q22.value.effects, q.q23.value.causes]) expect(new Set(rows.map((r) => r.problemId))).toEqual(ids);
});

test("a number with a thousands separator counts in full, and the page says how it read it (AC9)", async ({ page }) => {
  await signIn(page, "alice");
  const id = await openAt(page, "q21", { q20: { problems: [{ id: "a", name: "Stocktaking", description: "" }] } });
  await at(page, 21);
  const minutes = page.getByRole("group", { name: "Stocktaking" }).getByLabel("Minutes lost each time");
  const said = page.locator("form").getByText(/^Counted as /);
  for (const [typed, stored, shown] of [["1,200", 1200, "1,200"], ["1 200", 1200, "1,200"], ["1.200", 1200, "1,200"], ["1,200.50", 1200.5, "1,200.5"], ["0,125", 0.125, "0.125"], ["1,2345", 1.2345, "1.2345"], ["1,5", 1.5, undefined]] as const) {
    await giveFigures(page, "Stocktaking", { times: "1", minutes: typed, people: "1" });
    await (shown === undefined ? expect(said).toHaveCount(0) : expect(said).toHaveText(`Counted as ${shown}`));
    await next(page);
    await at(page, 22);
    expect((await detailOf(page, id)).answers.q21, typed).toMatchObject({ value: { figures: [{ minutes: stored }] } });
    await page.getByRole("button", { name: "Back" }).click();
    await at(page, 21);
  }
  await minutes.fill("1,200");
  await next(page);
  await at(page, 22);
  await page.getByRole("navigation", { name: "Stages" }).getByRole("button", { name: "Change" }).click();
  await skipToPlan(page);
  // Once a week × 1,200 minutes.
  await expect(plannedProblem(page, "Stocktaking")).toContainText("86.7 hours a month");
  // The plan's own fields read numbers the same way.
  const total = page.getByRole("status").filter({ hasText: "Expected saving of all together" });
  await page.getByLabel("Cost of one hour (€), optional").fill("1000");
  const inFull = await total.innerText();
  expect(inFull).toContain("€");
  await page.getByLabel("Cost of one hour (€), optional").fill("1,000");
  await expect(total).toHaveText(inFull, { useInnerText: true });
});

test("what isn't a number is said to be left out, and so is a number over the limit (AC9)", async ({ page }) => {
  await signIn(page, "alice");
  await openAt(page, "q21", { q20: { problems: [{ id: "a", name: "Stocktaking", description: "" }] } });
  await at(page, 21);
  const minutes = page.getByRole("group", { name: "Stocktaking" }).getByLabel("Minutes lost each time");
  for (const typed of ["-5", "abc", "12 5"]) {
    await minutes.fill(typed);
    await expect(minutes).toHaveAttribute("aria-invalid", "true");
    await expect(minutes).toHaveAccessibleDescription("Not a number, so it isn't counted. Write it like 1200 or 2.5.");
  }
  await minutes.fill("90");
  await expect(minutes).toHaveAttribute("aria-invalid", "false");
  await expect(minutes).toHaveAccessibleDescription("");
  await minutes.fill("200000");
  await expect(minutes).toHaveAccessibleDescription("Counted as 100,000");
});

test("a problem added on the map gets its figures where the plan says (AC9)", async ({ page }) => {
  await signIn(page, "alice");
  const id = await openAt(page, "q25", { q20: { problems: [{ id: "a", name: "Known problem", description: "" }] } });
  const { bootcamp } = await detailOf(page, id);
  await api(page, "PUT", `/api/bootcamps/${id}/map`, { revision: bootcamp.revision, edit: { op: "add", kind: "problem", id: "zz", name: "Added on the map" } });
  await page.reload();
  await skipToPlan(page);
  await expect(plannedProblem(page, "Added on the map")).toContainText("Not enough data");
  await plannedProblem(page, "Added on the map").getByRole("button", { name: "Give the figures in question 21" }).click();
  await at(page, 21);
  await giveFigures(page, "Added on the map", { times: "3", minutes: "90", people: "2" });
  await next(page);
  await at(page, 22);
  await page.getByRole("link", { name: "Plan", exact: true }).click();
  await page.getByRole("button", { name: "Write again" }).click();
  await page.getByRole("button", { name: "Replace it" }).click();
  await expect(page.getByText("The plan matches your answers.")).toBeVisible();
  await expect(plannedProblem(page, "Added on the map")).toContainText("39 hours a month");
  // With the reach known, its improvement is ranked too.
  expect((await detailOf(page, id)).plan.content?.problems.find((p) => p.id === "problem:zz")?.figures).toEqual({ times: 3, per: "week", minutes: 90, people: 2 });
});
