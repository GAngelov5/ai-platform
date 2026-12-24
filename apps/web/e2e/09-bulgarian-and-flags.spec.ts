import { expect, test, type Page } from "@playwright/test";
import { addMeeting, look, signIn, unique } from "./helpers";

/** Shows the UI as if the server had these features turned off. */
async function withFlags(page: Page, flags: Record<string, boolean>) {
  await page.route("**/api/config/public", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), ...flags } });
  });
}

test.describe("Bulgarian UI (AC13)", () => {
  test("the list, the meeting page, the editor and the new-meeting page are in Bulgarian", async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem("platform.lang", "bg"));
    await signIn(page, "alice");
    const id = await addMeeting(page, unique("Българска среща"));

    await page.goto("/meetings");
    await expect(page.getByRole("heading", { level: 1, name: "Срещи" })).toBeVisible();
    await expect(page.getByRole("link", { name: "＋ Нова среща" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Изисква внимание/ })).toBeVisible();
    await expect(page.getByRole("searchbox", { name: "Търсене в срещите" })).toBeVisible();
    await look(page, 1500);

    await page.goto(`/meetings/${id}`);
    await expect(page.getByRole("button", { name: "Стенограма", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Редактирай протокола" }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Утвърди и подпиши" }).or(page.getByText("Отговорете на въпросите", { exact: false }))).toBeVisible();
    await look(page, 1500);

    await page.goto(`/meetings/${id}/protocol`);
    await expect(page.getByRole("heading", { name: "Редактиране на протокола" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Съдържание" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Откажи" })).toBeVisible();
    await look(page, 1500);

    await page.goto("/meetings/new");
    await expect(page.getByRole("heading", { level: 1, name: "Нова среща" })).toBeVisible();
    await expect(page.getByRole("radio", { name: /Добавете стенограма/ })).toBeVisible();
    await look(page, 1500);
  });
});

test.describe("feature flags (AC14)", () => {
  // A flags request may still be on its way when a test ends.
  test.afterEach(({ page }) => page.unrouteAll({ behavior: "wait" }));

  test("without the notetaker, the invite button and card are hidden", async ({ page }) => {
    await withFlags(page, { meetingBotEnabled: false });
    await signIn(page, "alice");
    await page.goto("/meetings");
    await expect(page.getByRole("link", { name: "＋ New meeting" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Invite the notetaker" })).toHaveCount(0);
    await page.goto("/meetings/new?source=invite");
    await expect(page.getByRole("radio")).toHaveCount(3);
    await expect(page.getByRole("radio", { name: /Invite the notetaker/ })).toHaveCount(0);
    await expect(page.getByLabel("Meeting link")).toHaveCount(0);
    await look(page, 1500);
  });

  test("without the transcriber, only transcripts (and the bot) are offered, and transcript is the default", async ({ page }) => {
    await withFlags(page, { meetingUploadsEnabled: false });
    await signIn(page, "alice");
    await page.goto("/meetings/new");
    await expect(page.getByRole("radio")).toHaveText([/Add a transcript/, /Invite the notetaker/]);
    await expect(page.getByRole("radio", { name: /Add a transcript/ })).toHaveAttribute("aria-checked", "true");
    await look(page, 1500);
  });

  test("with meetings off, there is no New meeting button and /meetings/new goes back to the list", async ({ page }) => {
    await withFlags(page, { meetingsEnabled: false, meetingBotEnabled: false, meetingUploadsEnabled: false });
    await signIn(page, "alice");
    await page.goto("/meetings");
    await expect(page.getByRole("heading", { level: 1, name: "Meetings" })).toBeVisible();
    await expect(page.getByRole("link", { name: "＋ New meeting" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Invite the notetaker" })).toHaveCount(0);
    await page.goto("/meetings/new");
    await expect(page).toHaveURL(/\/meetings$/);
    await look(page, 1500);
  });
});
