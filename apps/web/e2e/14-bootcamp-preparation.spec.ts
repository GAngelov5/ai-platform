import { expect, test, type Page } from "@playwright/test";
import { NOTES } from "../../api/test/bootcamp-replies";
import { detailOf } from "./bootcamp";
import { look, signIn, unique } from "./helpers";

/** Starts a bootcamp the way a person does; it opens on the preparation. */
async function start(page: Page) {
  await signIn(page, "alice");
  await page.goto("/bootcamp");
  await page.getByRole("button", { name: "＋ New bootcamp" }).first().click();
  await page.getByLabel("Name of the business").fill(unique("Orchard Bakery"));
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Prepare from notes" })).toBeVisible();
  return /bootcamp\/([^?]+)/.exec(page.url())?.[1] ?? "";
}
const at = (page: Page, n: number) => expect(page.getByText(`Question ${n} of 27`)).toBeVisible();
const next = (page: Page) => page.getByRole("button", { name: "Continue" }).click();
const draft = (page: Page) => page.getByRole("complementary", { name: "Draft: check with the client" });

test.describe("preparation (AC2)", () => {
  test("drafts from notes are confirmed, changed and cleared; until then they are suggested", async ({ page }) => {
    const id = await start(page);
    const notes = page.getByRole("textbox", { name: "Notes" });
    await expect(page.getByRole("button", { name: "Draft answers" })).toBeDisabled();
    await notes.fill(NOTES);
    await expect(page.getByText(`${NOTES.length} of 50,000 characters`)).toBeVisible();
    await page.getByRole("button", { name: "Draft answers" }).click();
    await expect(page.getByText("Questions with a draft: 7")).toBeVisible();
    await look(page, 500);

    await page.getByRole("link", { name: "Map", exact: true }).click();
    await expect(page.getByRole("button", { name: /^Office/ })).toContainText("Suggested");
    await page.getByRole("link", { name: "Preparation" }).click();
    await page.getByRole("button", { name: "Start the interview" }).click();

    // Confirmed as it is.
    await at(page, 1);
    await expect(draft(page)).toContainText("sells bread to hotels");
    await expect(page.getByRole("textbox", { name: "What do you sell, and to whom?" })).toHaveValue("Bread for hotels");
    await next(page);
    await at(page, 2);
    await expect(draft(page)).toHaveCount(0);

    // Changed: the people nobody mentioned are filled in.
    await page.getByRole("navigation", { name: "Stages" }).getByRole("button", { name: /People/ }).click();
    await at(page, 6);
    await expect(draft(page)).toContainText("Office (3 people) and drivers.");
    await page.getByLabel("People in Drivers").fill("4");
    await next(page);

    // Cleared.
    await at(page, 7);
    await draft(page).getByRole("button", { name: "Clear the draft" }).click();
    await expect(draft(page)).toHaveCount(0);
    await page.getByRole("button", { name: "Skip" }).click();
    await at(page, 8);

    const d = await detailOf(page, id);
    expect(Object.keys(d.answers)).toEqual(["q1", "q6", "q7"]);
    expect(d.answers.q6).toMatchObject({ value: { teams: [{ name: "Office", people: 3 }, { name: "Drivers", people: 4 }] } });
    expect(Object.keys(d.preparation.drafts)).toEqual(["q10", "q11", "q14"]);

    await page.getByRole("link", { name: "Map", exact: true }).click();
    await expect(page.getByRole("button", { name: /^Office/ })).not.toContainText("Suggested");
    await expect(page.getByRole("button", { name: /^Order/ })).toContainText("Suggested");
    await expect(page.getByRole("button", { name: /^Email/ })).toHaveCount(0);
  });

  test("a draft that arrives while the person is typing waits until they take it", async ({ page }) => {
    await start(page);
    await page.getByRole("textbox", { name: "Notes" }).fill(NOTES);
    await page.getByRole("button", { name: "Draft answers" }).click();
    await page.getByRole("button", { name: "Start the interview" }).click();
    const box = page.getByRole("textbox", { name: "What do you sell, and to whom?" });
    await box.fill("My own words");
    await expect(draft(page)).toContainText("This draft arrived while the question was open.");
    await expect(box).toHaveValue("My own words");
    await draft(page).getByRole("button", { name: "Use the draft" }).click();
    await expect(box).toHaveValue("Bread for hotels");
  });

  test("can be skipped, and long notes are refused before they are sent", async ({ page }) => {
    await start(page);
    await page.getByRole("textbox", { name: "Notes" }).fill("a".repeat(50_001));
    await expect(page.getByText("50,001 of 50,000 characters. Shorten the notes.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Draft answers" })).toBeDisabled();
    await page.getByRole("button", { name: "Skip and start the interview" }).click();
    await at(page, 1);
    await page.goto("/bootcamp");
    await expect(page.getByRole("listitem").first()).not.toContainText("Preparation");
  });

  test("a model that is down: the notes stay, and the interview starts (AC12)", async ({ page }) => {
    await start(page);
    await page.getByRole("textbox", { name: "Notes" }).fill("Notes, but the model is down");
    await page.getByRole("button", { name: "Draft answers" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "No drafts were made" })).toContainText("The model couldn't be reached.");
    await page.reload();
    await expect(page.getByRole("textbox", { name: "Notes" })).toHaveValue("Notes, but the model is down");
    await page.getByRole("button", { name: "Start the interview" }).click();
    await at(page, 1);
  });
});
