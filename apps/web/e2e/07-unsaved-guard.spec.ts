import { expect, test, type Dialog, type Page } from "@playwright/test";
import { addMeeting, look, signIn, unique } from "./helpers";

/** Answers the next dialogs with `accept`, and records them. */
function answerDialogs(page: Page, accept: boolean) {
  const seen: { type: string; message: string }[] = [];
  const handler = (d: Dialog) => {
    seen.push({ type: d.type(), message: d.message() });
    void (accept ? d.accept() : d.dismiss());
  };
  page.on("dialog", handler);
  return { seen, off: () => page.off("dialog", handler) };
}

test.describe("/meetings/[id]/protocol: unsaved changes are protected (AC8)", () => {
  test("with edits: Cancel, an in-app link and Back ask first, and staying keeps the edits", async ({ page }) => {
    await signIn(page, "alice");
    const id = await addMeeting(page, unique("Guard"));
    await page.goto(`/meetings/${id}`);
    await page.getByRole("link", { name: "Edit protocol" }).first().click();
    await expect(page).toHaveURL(new RegExp(`/protocol$`));
    await page.getByLabel("Type of meeting").fill("Edited but not saved");
    await expect(page.getByText("Unsaved changes")).toBeVisible();
    await look(page);

    const stay = answerDialogs(page, false);
    // Cancel.
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect.poll(() => stay.seen.length).toBe(1);
    await expect(page).toHaveURL(/\/protocol$/);
    // An in-app link (the breadcrumb) and the header's Meetings link.
    await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Meetings" }).click();
    await expect.poll(() => stay.seen.length).toBe(2);
    await expect(page).toHaveURL(/\/protocol$/);
    await page.locator("header").getByRole("link", { name: "Meetings" }).click();
    await expect.poll(() => stay.seen.length).toBe(3);
    await expect(page).toHaveURL(/\/protocol$/);
    // The browser's Back button.
    await page.evaluate(() => window.history.back());
    await expect.poll(() => stay.seen.length).toBe(4);
    await expect(page).toHaveURL(/\/protocol$/);
    await expect(page.getByLabel("Type of meeting")).toHaveValue("Edited but not saved");
    expect(stay.seen.every((d) => d.type === "confirm" && d.message === "Leave without saving? Your changes will be lost.")).toBe(true);
    await look(page, 1500);
    stay.off();

    // Back again, and this time leave.
    const leave = answerDialogs(page, true);
    await page.evaluate(() => window.history.back());
    await expect.poll(() => leave.seen.length).toBe(1);
    await expect(page).toHaveURL(new RegExp(`/meetings/${id}$`));
    await expect(page.locator("article.protocol-doc")).not.toContainText("Edited but not saved");
    await look(page, 1500);
    leave.off();
  });

  test("with edits, closing the tab triggers beforeunload", async ({ page }) => {
    await signIn(page, "alice");
    const id = await addMeeting(page, unique("Guard close"));
    await page.goto(`/meetings/${id}/protocol`);
    await page.getByLabel("Type of meeting").fill("Edited");
    await look(page);
    const dialog = page.waitForEvent("dialog");
    await page.close({ runBeforeUnload: true });
    const d = await dialog;
    expect(d.type()).toBe("beforeunload");
    await d.dismiss();
    expect(page.isClosed()).toBe(false);
    await look(page, 1000);
  });

  test("without edits, nothing asks: Cancel and links leave straight away", async ({ page }) => {
    await signIn(page, "alice");
    const id = await addMeeting(page, unique("Guard clean"));
    const dialogs = answerDialogs(page, false);
    await page.goto(`/meetings/${id}/protocol`);
    await expect(page.getByRole("heading", { name: "Editing the protocol" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page).toHaveURL(new RegExp(`/meetings/${id}$`));
    await page.goto(`/meetings/${id}/protocol`);
    await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Meetings" }).click();
    await expect(page).toHaveURL(/\/meetings$/);
    await look(page);
    expect(dialogs.seen).toEqual([]);
  });
});
