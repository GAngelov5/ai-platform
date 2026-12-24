import { expect, test } from "@playwright/test";
import { addMeeting, api, look, signIn, unique } from "./helpers";

test.describe("locked protocols and unknown meetings", () => {
  test("/protocol of an approved meeting redirects to the meeting, which offers a new version (AC9)", async ({ page }) => {
    await signIn(page, "alice");
    const id = await addMeeting(page, unique("Approved"), { approve: true });
    await page.goto(`/meetings/${id}/protocol`);
    await expect(page).toHaveURL(new RegExp(`/meetings/${id}$`));
    await expect(page.getByRole("heading", { name: "Editing the protocol" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Unlock for changes" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Edit protocol" })).toHaveCount(0);
    await look(page, 1500);
    // A new version is a draft copy of its own, and can be edited.
    await page.getByRole("button", { name: "New version" }).click();
    await expect(page.getByText("Version 2", { exact: true })).toBeVisible();
    const draftUrl = page.url();
    expect(draftUrl).not.toContain(id);
    await page.getByRole("link", { name: "Edit protocol" }).first().click();
    await expect(page.getByRole("heading", { name: "Editing the protocol" })).toBeVisible();
    await look(page);
    // The version it replaces is one click away and still locked.
    await page.goto(draftUrl);
    await page.getByRole("link", { name: "Previous version (v1)" }).click();
    await expect(page).toHaveURL(new RegExp(`/meetings/${id}$`));
    await expect(page.getByRole("note")).toContainText("The protocol is final");
    await expect(page.getByRole("link", { name: "Edit protocol" })).toHaveCount(0);
  });

  test("the list shows a new version with the approved one under it, as one meeting", async ({ page }) => {
    await signIn(page, "alice");
    const title = unique("Versions");
    const id = await addMeeting(page, title, { approve: true });
    const { meeting } = await api<{ meeting: { id: string } }>(page, "POST", `/api/meetings/${id}/versions`);
    const draft = meeting.id;
    await page.goto("/meetings");
    await page.getByRole("searchbox", { name: "Search" }).fill(title);
    const rows = page.locator("table tbody tr");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0).getByRole("link")).toHaveAttribute("href", `/meetings/${draft}`);
    await expect(rows.nth(1)).toContainText(/^v1 · approved/);
    // Under Approved too: its first version is approved.
    await page.getByRole("button", { name: /^Approved/ }).click();
    await expect(rows).toHaveCount(2);
    await look(page);
    await rows.nth(1).click();
    await expect(page).toHaveURL(new RegExp(`/meetings/${id}$`));
    // Tidy up: the draft goes, the approved one stays.
    await api(page, "DELETE", `/api/meetings/${draft}`);
  });

  test("/protocol of a meeting without a protocol yet redirects to the meeting (AC9)", async ({ page }) => {
    await signIn(page, "alice");
    // An upload still being transcribed has no protocol.
    const up = await api(page, "POST", "/api/meetings/recordings", Buffer.alloc(20 * 1024, 9), { "content-type": "application/octet-stream", "x-file-name": "pending.m4a" });
    await page.goto(`/meetings/${up.id}/protocol`);
    await expect(page).toHaveURL(new RegExp(`/meetings/${up.id}$`));
    await expect(page.getByRole("button", { name: "Stop transcription" })).toBeVisible();
    await look(page, 1500);
    // Tidy up: no transcription left running for later tests.
    await page.getByRole("button", { name: "Stop transcription" }).click();
  });

  test("an unknown id shows Meeting not found with a link back to the list (AC12)", async ({ page }) => {
    await signIn(page, "alice");
    for (const path of ["/meetings/00000000-0000-4000-8000-000000000000", "/meetings/00000000-0000-4000-8000-000000000000/protocol"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { name: "Meeting not found" })).toBeVisible();
      await expect(page.getByText("It may have been deleted, or the link is wrong.")).toBeVisible();
      await look(page);
    }
    await page.getByRole("link", { name: "All meetings" }).click();
    await expect(page).toHaveURL(/\/meetings$/);
    await look(page);
  });

  test("another person's meeting is not found either", async ({ page }) => {
    await signIn(page, "alice");
    const id = await addMeeting(page, unique("Alice only"));
    await page.context().clearCookies();
    await signIn(page, "bob");
    await page.goto(`/meetings/${id}`);
    await expect(page.getByRole("heading", { name: "Meeting not found" })).toBeVisible();
    await look(page);
  });
});
