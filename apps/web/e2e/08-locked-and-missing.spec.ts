import { expect, test } from "@playwright/test";
import { addMeeting, api, look, signIn, unique } from "./helpers";

test.describe("locked protocols and unknown meetings", () => {
  test("/protocol of an approved meeting redirects to the meeting, which offers Unlock (AC9)", async ({ page }) => {
    await signIn(page, "alice");
    const id = await addMeeting(page, unique("Approved"), { approve: true });
    await page.goto(`/meetings/${id}/protocol`);
    await expect(page).toHaveURL(new RegExp(`/meetings/${id}$`));
    await expect(page.getByRole("heading", { name: "Editing the protocol" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Unlock for changes" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Edit protocol" })).toHaveCount(0);
    await look(page, 1500);
    // After Unlock the editor is reachable again.
    await page.getByRole("button", { name: "Unlock for changes" }).click();
    await page.getByRole("link", { name: "Edit protocol" }).first().click();
    await expect(page).toHaveURL(new RegExp(`/meetings/${id}/protocol$`));
    await expect(page.getByRole("heading", { name: "Editing the protocol" })).toBeVisible();
    await look(page);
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
