import { expect, test, type Page } from "@playwright/test";
import type { BootcampDetail } from "@platform/contracts";
import { api, look, signIn, unique } from "./helpers";

/** Shows the UI as if the server had these settings. */
async function withConfig(page: Page, settings: Record<string, boolean | string>) {
  await page.route("**/api/config/public", async (route) => {
    const res = await route.fetch();
    const config: object = await res.json();
    await route.fulfill({ response: res, json: { ...config, ...settings } });
  });
}

/** Starts a bootcamp the way a person does; ends on its page. */
async function start(page: Page, name: string) {
  await page.goto("/bootcamp");
  await page.getByRole("button", { name: "＋ New bootcamp" }).first().click();
  await page.getByLabel("Name of the business").fill(name);
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
}

test.describe("the list (AC1, AC17)", () => {
  test.afterEach(({ page }) => page.unrouteAll({ behavior: "wait" }));

  test("create, see it in the list, rename and delete", async ({ page }) => {
    await signIn(page, "alice");
    await page.goto("/bootcamp");
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link").first()).toHaveText("Bootcamp");

    const name = unique("Orchard Bakery");
    await start(page, name);
    await expect(page.getByRole("navigation", { name: "Parts of the bootcamp" }).getByRole("link")).toHaveText(["Preparation", "Interview", "Map", "Plan"]);

    await page.goto("/bootcamp");
    const row = page.getByRole("listitem").filter({ hasText: name });
    await expect(row).toContainText("Preparation");
    await look(page);

    await row.getByRole("button", { name: `Rename ${name}` }).click();
    await page.getByLabel("Name of the business").fill(`${name} two`);
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("link", { name: `${name} two` })).toBeVisible();

    page.once("dialog", (d) => void d.dismiss());
    await page.getByRole("button", { name: `Delete ${name} two` }).click();
    await expect(page.getByRole("link", { name: `${name} two` })).toBeVisible();
    page.once("dialog", (d) => void d.accept());
    await page.getByRole("button", { name: `Delete ${name} two` }).click();
    await expect(page.getByRole("link", { name: `${name} two` })).toHaveCount(0);
  });

  test("says where answers are processed", async ({ page }) => {
    await signIn(page, "alice");
    const note = async (settings: Record<string, string>) => {
      await page.unrouteAll({ behavior: "wait" });
      await withConfig(page, settings);
      await page.goto("/bootcamp");
      await page.getByRole("button", { name: "＋ New bootcamp" }).first().click();
    };
    await note({ modelMode: "local" });
    await expect(page.getByText("They don't leave it.")).toBeVisible();
    await note({ modelMode: "hybrid" });
    await expect(page.getByText("sent to an external model")).toBeVisible();
    await note({ modelProvider: "fake" });
    await expect(page.getByText("need a real model")).toBeVisible();
  });

  test("turned off: no navigation link, and the page says so", async ({ page }) => {
    await withConfig(page, { bootcampEnabled: false });
    await signIn(page, "alice");
    await page.goto("/bootcamp");
    await expect(page.getByText("Bootcamp is turned off on this installation.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Bootcamp", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "＋ New bootcamp" })).toHaveCount(0);
  });
});

/** Makes a bootcamp through the API and opens its interview. */
async function open(page: Page, name = unique("Orchard Bakery"), language = "en") {
  const { bootcamp } = await api<BootcampDetail>(page, "POST", "/api/bootcamps", { name, language });
  await page.goto(`/bootcamp/${bootcamp.id}?tab=interview`);
  await expect(page.getByText("Question 1 of 27")).toBeVisible();
  return bootcamp.id;
}

const question = (page: Page, text: string) => page.getByRole("heading", { level: 2, name: text });
const next = (page: Page) => page.getByRole("button", { name: "Continue" }).click();
const detailOf = (page: Page, id: string) => api<BootcampDetail>(page, "GET", `/api/bootcamps/${id}`);

test.describe("the interview (AC3)", () => {
  test("answers, skips, goes back and opens again at the same question", async ({ page }) => {
    await signIn(page, "alice");
    const id = await open(page);

    await next(page);
    await expect(page.getByRole("alert").filter({ hasText: "Write an answer" })).toBeVisible();
    await page.getByRole("textbox", { name: "What do you sell, and to whom?" }).fill("Bread and cakes for hotels");
    await next(page);

    await expect(question(page, "How do customers find you and buy from you?")).toBeFocused();
    await page.getByRole("button", { name: "Phone" }).click();
    await page.getByLabel("Add your own").fill("Trade fairs");
    await page.getByLabel("Add your own").press("Enter");
    await next(page);
    await page.getByRole("button", { name: "Skip" }).click();
    await page.getByRole("radio", { name: "Faster delivery" }).check();
    await next(page);
    await page.getByLabel("What you measure").fill("Orders delivered on time");
    await page.getByLabel("Now").fill("80%");
    await page.getByLabel("Target").fill("95%");
    await next(page);
    await expect(page.getByText("Question 6 of 27")).toBeVisible();

    await page.reload();
    await expect(page.getByText("Question 6 of 27")).toBeVisible();
    // Jumping to the stage that is already open changes nothing, and the question still works.
    await page.getByRole("navigation", { name: "Stages" }).getByRole("button", { name: "People" }).click();
    await expect(page.getByRole("button", { name: "Back" })).toBeEnabled();
    await page.getByRole("button", { name: "Back" }).click();
    await expect(page.getByLabel("Target")).toHaveValue("95%");
    // What is typed is kept when leaving with Back, too.
    await page.getByLabel("Target").fill("97%");
    await page.getByRole("button", { name: "Back" }).click();
    await expect(page.getByRole("radio", { name: "Faster delivery" })).toBeChecked();
    await page.getByRole("button", { name: "Back" }).click();
    await expect(page.getByText("You skipped this question.")).toBeVisible();

    const { answers } = await detailOf(page, id);
    expect(answers.q2).toEqual({ state: "answered", value: { chips: ["Phone", "Trade fairs"], text: "" } });
    expect(answers.q3).toEqual({ state: "skipped" });
    expect(answers.q5).toEqual({ state: "answered", value: { measure: "Orders delivered on time", now: "80%", target: "97%" } });
  });

  test("explains why a question is asked and names the method", async ({ page }) => {
    await signIn(page, "alice");
    await open(page);
    await page.getByText("Why we ask").click();
    await expect(page.getByText("Method: Business Model Canvas")).toBeVisible();
  });

  test("keeps the typed answer when saving fails, and saves it on Try again", async ({ page }) => {
    await signIn(page, "alice");
    const id = await open(page);
    await page.route("**/answers/q1", (route) => route.abort());
    const box = page.getByRole("textbox", { name: "What do you sell, and to whom?" });
    await box.fill("Bread");
    await next(page);
    await expect(page.getByText("Your answer wasn't saved.")).toBeVisible();
    await expect(box).toHaveValue("Bread");
    await page.unroute("**/answers/q1");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText("Question 2 of 27")).toBeVisible();
    expect((await detailOf(page, id)).answers.q1).toEqual({ state: "answered", value: { text: "Bread" } });
  });

  test("two tabs: the second one is told, and can load the newer version", async ({ page, context }) => {
    await signIn(page, "alice");
    const id = await open(page);
    const other = await context.newPage();
    await other.goto(`/bootcamp/${id}?tab=interview`);
    await other.getByRole("textbox", { name: "What do you sell, and to whom?" }).fill("From the other tab");
    await other.getByRole("button", { name: "Continue" }).click();
    await expect(other.getByText("Question 2 of 27")).toBeVisible();

    await page.getByRole("textbox", { name: "What do you sell, and to whom?" }).fill("From this tab");
    await next(page);
    await expect(page.getByText("changed in another window")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "What do you sell, and to whom?" })).toHaveValue("From this tab");
    await page.getByRole("button", { name: "Load the newer version" }).click();
    await expect(page.getByText("Question 2 of 27")).toBeVisible();
    expect((await detailOf(page, id)).answers.q1).toEqual({ state: "answered", value: { text: "From the other tab" } });
  });

  test("works with the keyboard alone", async ({ page }) => {
    await signIn(page, "alice");
    await open(page);
    await page.getByRole("textbox", { name: "What do you sell, and to whom?" }).focus();
    await page.keyboard.type("Bread");
    for (let i = 0; i < 6 && !(await page.getByRole("button", { name: "Continue" }).evaluate((b) => b === document.activeElement)); i++) await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(question(page, "How do customers find you and buy from you?")).toBeFocused();
  });
});
