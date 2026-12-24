import { expect, test } from "@playwright/test";
import { addMeeting, expectReadable, look, signIn } from "./helpers";

test.describe("/meetings: the list", () => {
  test("shows every meeting, newest first, with its badge; no form; filters, search, and a row opens the meeting (AC1)", async ({ page }) => {
    await signIn(page, "alice");
    await page.goto("/meetings");
    const table = page.locator("table");
    await expect(table).toBeVisible();
    await look(page, 1500);

    // The three demo meetings, newest first, with their badges.
    const rows = table.locator("tbody tr");
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText("Project kickoff");
    await expect(rows.nth(0)).toContainText("Draft · to review");
    await expect(rows.nth(1)).toContainText("Weekly sales meeting");
    await expect(rows.nth(1)).toContainText("questions: 1");
    await expect(rows.nth(2)).toContainText("Board meeting (November)");
    await expect(rows.nth(2)).toContainText("Approved");

    // No creation form on the list; the two header buttons are there.
    await expect(page.locator("form, textarea, input[type=file]")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "＋ New meeting" })).toBeVisible();
    await expectReadable(page.getByRole("link", { name: "＋ New meeting" }));
    await expect(page.getByRole("link", { name: "Invite the notetaker" })).toHaveAttribute("href", "/meetings/new?source=invite");

    // Filters.
    await page.getByRole("button", { name: /^Needs attention/ }).click();
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Weekly sales meeting");
    await look(page);
    await page.getByRole("button", { name: /^Approved/ }).click();
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Board meeting (November)");
    await look(page);
    await page.getByRole("button", { name: /^All/ }).click();
    await expect(rows).toHaveCount(3);

    // Search narrows the list; a search with no match says so.
    await page.getByRole("searchbox", { name: "Search meetings" }).fill("kickoff");
    await expect(rows).toHaveCount(1);
    await look(page);
    await page.getByRole("searchbox", { name: "Search meetings" }).fill("nothing like this");
    await expect(page.getByText("No meetings match.")).toBeVisible();
    await look(page);
    await page.getByRole("searchbox", { name: "Search meetings" }).fill("");

    // Clicking anywhere on a row opens the meeting.
    // (The title's link covers the row, so click by position, as a person would.)
    const box = (await rows.nth(1).locator("td").nth(2).boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page).toHaveURL(/\/meetings\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { level: 1, name: "Weekly sales meeting" })).toBeVisible();
    await look(page);
  });

  test("a person without meetings sees the empty text and a New meeting button (AC2)", async ({ page }) => {
    await signIn(page, "bob");
    await page.goto("/meetings");
    await expect(page.getByText("No meetings yet")).toBeVisible();
    await expect(page.getByText("Upload or record a meeting to get its transcript and protocol.")).toBeVisible();
    await look(page, 1500);
    await page.getByRole("link", { name: "＋ New meeting" }).last().click();
    await expect(page).toHaveURL(/\/meetings\/new/);
    await expect(page.getByRole("heading", { name: "New meeting", level: 1 })).toBeVisible();
    await look(page);
  });

  test("on a narrow screen the rows become cards", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, "carol");
    await addMeeting(page, "Carol's phone check");
    await page.goto("/meetings");
    await expect(page.locator("table")).toBeHidden();
    const card = page.getByRole("link", { name: /Carol's phone check/ });
    await expect(card).toBeVisible();
    await look(page, 1500);
    await card.click();
    await expect(page.getByRole("heading", { level: 1, name: "Carol's phone check" })).toBeVisible();
    await look(page);
  });
});
