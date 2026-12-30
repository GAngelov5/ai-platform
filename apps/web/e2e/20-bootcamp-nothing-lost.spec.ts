/** Bootcamp: what a person typed or saved is never lost without a word, also with two tabs and while the model works. */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import type { BootcampDetail } from "@platform/contracts";
import { detailOf, openAt } from "./bootcamp";
import { signIn } from "./helpers";

const FIRST = "What do you sell, and to whom?";
const next = (page: Page) => page.getByRole("button", { name: "Continue" }).click();
const at = (page: Page, n: number) => expect(page.getByText(`Question ${n} of 27`)).toBeVisible();
const box = (page: Page) => page.getByRole("textbox", { name: FIRST });
const conflict = (page: Page) => page.getByText("changed in another window");
const loadNewer = (page: Page) => page.getByRole("button", { name: "Load the newer version" });

const cost = (page: Page) => page.getByLabel("Cost of one hour (€), optional");

const link = (id: string, verb: string) => ({ id, fromId: "c", fromMany: false, verb, toId: "o", toMany: true });
/** Opens question 14 with a sentence "One Customer <verb> many Order" for each verb. */
const openWith = (page: Page, ...verbs: string[]) =>
  openAt(page, "q14", { q10: { items: [{ id: "c", name: "Customer" }, { id: "o", name: "Order" }] }, q14: { links: verbs.map((v, i) => link(`l${i}`, v)) } });
const change = (page: Page, verb: string) => page.getByRole("button", { name: `Change: One Customer ${verb} many Order` }).click();
/** The sentences as the server has them, after Continue. */
async function saved(page: Page, id: string) {
  await at(page, 15);
  const { answers } = await detailOf(page, id);
  return answers.q14?.state === "answered" ? answers.q14.value.links.map((l) => `${l.fromId} ${l.verb} ${l.toId}`) : [];
}

test.describe("question 14 (AC3)", () => {
  test("a sentence finished in a dropdown is saved by Continue", async ({ page }) => {
    await signIn(page, "alice");
    const id = await openWith(page, "places");
    await page.getByLabel("What it does").fill("recommends");
    const to = page.getByRole("group", { name: "New sentence" }).getByRole("combobox").last();
    await to.focus();
    await to.selectOption("Customer");
    await next(page);
    expect(await saved(page, id)).toEqual(["c places o", "c recommends c"]);
  });

  test("Change keeps the sentence, in its place, whatever happens next", async ({ page }) => {
    await signIn(page, "alice");
    const id = await openWith(page, "places", "pays for");

    // Nothing changed after all.
    await change(page, "places");
    await expect(page.getByLabel("What it does")).toBeFocused();
    await expect(page.getByLabel("What it does")).toHaveValue("places");
    await next(page);
    expect(await saved(page, id)).toEqual(["c places o", "c pays for o"]);

    // The words cleared, and nothing written instead.
    await page.getByRole("button", { name: "Back" }).click();
    await at(page, 14);
    await change(page, "places");
    await page.getByLabel("What it does").fill("");
    await next(page);
    expect(await saved(page, id)).toEqual(["c places o", "c pays for o"]);

    // Changed, with a dropdown last.
    await page.getByRole("button", { name: "Back" }).click();
    await at(page, 14);
    await change(page, "places");
    await page.getByLabel("What it does").fill("cancels");
    const to = page.getByRole("group", { name: "New sentence" }).getByRole("combobox").last();
    await to.focus();
    await to.selectOption("Customer");
    await next(page);
    expect(await saved(page, id)).toEqual(["c cancels c", "c pays for o"]);
  });

  test("a sentence removed while it is being changed stays removed", async ({ page }) => {
    await signIn(page, "alice");
    const id = await openWith(page, "places", "pays for");
    await change(page, "places");
    await page.getByRole("button", { name: "Remove One Customer places many Order" }).click();
    await expect(page.getByLabel("What it does")).toHaveValue("");
    await next(page);
    expect(await saved(page, id)).toEqual(["c pays for o"]);
  });
});

/** Makes this tab see a stage that is still being read, for as long as needed. Everything else is the server's. */
async function withLongJob(page: Page, id: string) {
  const seen = { polls: 0, paused: false };
  await page.route(`**/api/bootcamps/${id}`, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    if (seen.paused) return route.abort();
    const res = await route.fetch();
    const detail: BootcampDetail = await res.json();
    await route.fulfill({ response: res, json: { ...detail, reviews: [{ stage: 2, status: "pending", error: null, followUps: [], suggested: [] }] } });
    seen.polls += 1;
    return undefined;
  });
  await page.reload();
  return seen;
}

/** Saves the first answer in another tab, which then shows question 2. */
async function saveElsewhere(context: BrowserContext, id: string) {
  const other = await context.newPage();
  await other.goto(`/bootcamp/${id}?tab=interview`);
  await box(other).fill("From the other tab");
  await next(other);
  await at(other, 2);
  return other;
}

/** Continue is refused, the typed text stays, and the other tab's answer is there after loading it. */
async function isToldAndLoads(page: Page, id: string) {
  await expect(box(page)).toHaveValue("From this tab");
  await next(page);
  await expect(conflict(page)).toBeVisible();
  await expect(box(page)).toHaveValue("From this tab");
  expect((await detailOf(page, id)).answers.q1).toEqual({ state: "answered", value: { text: "From the other tab" } });
}

test.describe("two tabs while the model works (AC3)", () => {
  test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

  test("the other tab goes on: this one stays at its question, and is told when it saves", async ({ page, context }) => {
    await signIn(page, "alice");
    const id = await openAt(page, "q1", {});
    const seen = await withLongJob(page, id);
    await box(page).fill("From this tab");
    await saveElsewhere(context, id);
    const { polls } = seen;
    await expect.poll(() => seen.polls).toBeGreaterThan(polls + 1);
    await isToldAndLoads(page, id);
    await loadNewer(page).click();
    await at(page, 2);
  });

  test("the other tab saves and comes back to the same question: its answer isn't overwritten", async ({ page, context }) => {
    await signIn(page, "alice");
    const id = await openAt(page, "q1", {});
    const seen = await withLongJob(page, id);
    await box(page).fill("From this tab");
    seen.paused = true;
    const other = await saveElsewhere(context, id);
    await other.getByRole("button", { name: "Back" }).click();
    await at(other, 1);
    seen.paused = false;
    const { polls } = seen;
    await expect.poll(() => seen.polls).toBeGreaterThan(polls + 1);
    await isToldAndLoads(page, id);
    await loadNewer(page).click();
    await expect(box(page)).toHaveValue("From the other tab");
    // From here on this tab is up to date again.
    await box(page).fill("Both");
    await next(page);
    await at(page, 2);
    expect((await detailOf(page, id)).answers.q1).toEqual({ state: "answered", value: { text: "Both" } });
  });

  test("sending notes in between doesn't make this tab's older answer count as newer", async ({ page, context }) => {
    await signIn(page, "alice");
    const id = await openAt(page, "q1", {});
    await box(page).fill("From this tab");
    await saveElsewhere(context, id);
    await page.getByRole("link", { name: "Preparation", exact: true }).click();
    await page.getByLabel("Notes", { exact: true }).fill("They bake bread.");
    await page.getByRole("button", { name: "Draft answers" }).click();
    await expect.poll(async () => (await detailOf(page, id)).preparation.status).toBe("ready");
    await page.getByRole("link", { name: "Interview", exact: true }).click();
    await isToldAndLoads(page, id);
  });
});

test("two tabs with the plan: loading the newer version shows the other tab's estimates, and they stay (AC10)", async ({ page, context }) => {
  await signIn(page, "alice");
  const id = await openAt(page, "q27", {
    q20: { problems: [{ id: "wrong", name: "Wrong orders", description: "" }] },
    q21: { figures: [{ problemId: "wrong", times: 3, per: "week", minutes: 90, people: 2 }] },
  });
  await page.getByRole("textbox").fill("No wrong boxes");
  await next(page);
  // By name: another effort changes the order of the cards.
  const card = page.getByRole("listitem", { name: "Fix the cause: Wrong orders" });
  const effort = card.getByLabel("Effort, person-weeks");
  const open = () => card.getByText("How it was calculated").click();
  const estimates = async () => (await detailOf(page, id)).plan.adjustments;
  await expect(cost(page)).toBeVisible();
  const other = await context.newPage();
  await other.goto(`/bootcamp/${id}?tab=plan`);
  await cost(other).fill("30");
  await expect.poll(async () => (await estimates()).costPerHour).toBe(30);

  await open();
  await effort.fill("5");
  await expect(conflict(page)).toBeVisible();
  // One more change, not sent yet when the newer version is asked for: it must not be saved over it.
  await effort.fill("7");
  await loadNewer(page).click();
  await expect(cost(page)).toHaveValue("30");
  await expect(conflict(page)).toHaveCount(0);
  await page.waitForTimeout(1000);
  expect(await estimates()).toEqual({ problems: {}, improvements: {}, costPerHour: 30 });

  await open();
  await effort.fill("6");
  await expect.poll(async () => Object.values((await estimates()).improvements)).toEqual([{ effort: 6 }]);
  expect((await estimates()).costPerHour).toBe(30);
});
