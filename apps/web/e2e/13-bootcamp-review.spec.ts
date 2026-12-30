import { expect, test, type Page } from "@playwright/test";
import { detailOf, openAt } from "./bootcamp";
import { look, signIn } from "./helpers";

const next = (page: Page) => page.getByRole("button", { name: "Continue" }).click();
const stages = (page: Page) => page.getByRole("navigation", { name: "Stages" });
const ended = (page: Page, stage: string) => page.getByRole("heading", { level: 2, name: `End of stage: ${stage}` });

test.describe("the end of a stage (AC5)", () => {
  test("follow-ups and suggestions: answer, keep, edit and remove", async ({ page }) => {
    await signIn(page, "alice");
    const id = await openAt(page, "q9", { q6: { teams: [{ id: "office", name: "Office", people: 3 }] } });
    await page.getByRole("textbox").first().fill("Somebody writes it on the whiteboard, the courier reads it and the oven is started.");
    await next(page);
    await expect(ended(page, "People")).toBeFocused();
    await expect(page.getByRole("progressbar")).toHaveCount(0);

    const followUp = page.getByRole("list", { name: "Follow-up questions" }).getByRole("listitem").first();
    await expect(followUp).toContainText("Follow-up");
    await expect(followUp.getByRole("button", { name: /^Question 9: / })).toBeVisible();
    await look(page, 500);

    const found = page.getByRole("list", { name: "Found in your answers" });
    const row = (name: string) => found.getByRole("listitem", { name, exact: true });
    await expect(row("Whiteboard")).toContainText("Suggested");
    await expect(row("Whiteboard").getByRole("button", { name: /^Question 9: / })).toBeVisible();
    // On the map they are marked, too.
    const map = page.getByRole("region", { name: "Business map" });
    await expect(map.getByRole("button", { name: /^Courier/ })).toContainText("Suggested");

    await row("Whiteboard").getByRole("button", { name: "Keep Whiteboard" }).click();
    await expect(row("Whiteboard")).toHaveCount(0);
    await row("Courier").getByRole("button", { name: "Edit Courier" }).click();
    await row("Courier").getByRole("textbox", { name: "Name" }).fill("Drivers");
    await page.keyboard.press("Enter");
    await expect(row("Courier")).toHaveCount(0);
    await row("Oven").getByRole("button", { name: "Remove Oven" }).click();
    await expect(page.getByText("You have looked at all of them.")).toBeVisible();

    // Typed but not saved: Continue saves it, and leads to the next stage.
    await page.getByRole("textbox", { name: "Who is “somebody”?" }).fill("Maria, most days.");
    await next(page);
    await expect(page.getByText("Question 10 of 27")).toBeVisible();

    const d = await detailOf(page, id);
    expect(Object.values(d.answers.followUps ?? {})).toEqual([{ state: "answered", value: { text: "Maria, most days." } }]);
    expect(d.map.items.map((i) => [i.name, i.status])).toEqual([["Office", "answered"], ["Drivers", "confirmed"], ["Whiteboard", "confirmed"]]);
  });

  test("results that come after the person went on mark the stage, which opens again", async ({ page }) => {
    await signIn(page, "alice");
    await openAt(page, "q9", { q6: { teams: [{ id: "a", name: "Office", people: 1 }] }, q7: { items: [{ id: "b", name: "Email" }] }, q8: { uses: [{ teamId: "a", systemId: "b" }] } });
    await page.getByRole("textbox").first().fill("Somebody decides.");
    await next(page);
    await expect(ended(page, "People")).toBeVisible();
    await next(page);
    await expect(page.getByText("Question 10 of 27")).toBeVisible();
    const people = stages(page).getByRole("button", { name: /People/ });
    await expect(people).toContainText("to look at: 1");
    await people.click();
    await expect(ended(page, "People")).toBeVisible();
    await page.getByRole("button", { name: "Skip" }).click();
    await expect(people).not.toContainText("to look at");
  });

  test("the last stage is checked, its follow-up asked, and then the plan opens by itself", async ({ page }) => {
    await signIn(page, "alice");
    await openAt(page, "q27", { q20: { problems: [{ id: "wrong", name: "Wrong orders", description: "" }] } });
    await page.getByRole("textbox").first().fill("Somebody else answers the phone.");
    await next(page);
    await expect(page.getByText("Your answers are being checked. Then the plan is written.")).toBeVisible();
    await expect(page.getByText("One more thing before the plan is written.")).toBeVisible();
    await page.getByRole("textbox", { name: "Who is “somebody”?" }).fill("A trainee");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page).toHaveURL(/tab=plan/);
    await expect(page.getByRole("heading", { name: "What the answers show" })).toBeVisible();
  });

  test("with the model down the interview still reaches the end, and no answer is lost (AC12)", async ({ page }) => {
    await signIn(page, "alice");
    const sells = `Bread, but the model is down ${Date.now()}`;
    const id = await openAt(page, "q5", { q1: { text: sells } });
    await page.getByLabel("What you measure").fill("Wrong boxes");
    await next(page);
    await expect(page.getByText("There are no follow-up questions this time.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    await next(page);
    for (let n = 6; n <= 27; n += 1) {
      await expect(page.getByText(`Question ${n} of 27`)).toBeVisible();
      await page.getByRole("button", { name: "Skip" }).click();
      if ([9, 15, 19, 24].includes(n)) await next(page);
    }
    await expect(page).toHaveURL(/tab=plan/);
    const { answers } = await detailOf(page, id);
    expect(answers.q1).toEqual({ state: "answered", value: { text: sells } });
    expect(answers.q5).toEqual({ state: "answered", value: { measure: "Wrong boxes", now: "", target: "" } });
  });
});
