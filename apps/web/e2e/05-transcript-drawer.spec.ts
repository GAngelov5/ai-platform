import { expect, test } from "@playwright/test";
import { addMeeting, api, look, signIn, unique } from "./helpers";

test.describe("/meetings/[id]: transcript drawer and the ⋯ menu", () => {
  test("a time stamp opens the drawer at that line and sets ?t=; Esc closes it and focus returns; the header button opens it too (AC6)", async ({ page }) => {
    await signIn(page, "alice");
    const id = await addMeeting(page, unique("Drawer check"));
    await page.goto(`/meetings/${id}`);
    await expect(page.locator("article.protocol-doc")).toBeVisible();

    // The "Budget" decision was said at 00:00:20.
    const stamp = page.getByRole("button", { name: "Hear it at 00:20" });
    await stamp.click();
    await expect(page).toHaveURL(new RegExp(`/meetings/${id}\\?t=20$`));
    const drawer = page.getByRole("dialog", { name: "Transcript" });
    await expect(drawer).toBeVisible();
    const line = drawer.getByText("We agreed the budget stays as it is.");
    await expect(line).toBeInViewport();
    // That line is highlighted for a moment.
    await expect(drawer.locator(".bg-warn-bg")).toContainText("We agreed the budget stays as it is.");
    await look(page, 1500);

    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/meetings/${id}$`));
    await expect(stamp).toBeFocused();
    await look(page);

    // A different time stamp, and closing with ✕.
    await page.getByRole("button", { name: "Hear it at 00:31" }).first().click();
    await expect(page).toHaveURL(/\?t=31$/);
    await expect(drawer.getByText("Last point: the trade fair in March.")).toBeInViewport();
    await look(page);
    await drawer.getByRole("button", { name: "Close the transcript" }).click();
    await expect(drawer).toHaveCount(0);

    // The header's Transcript button.
    await page.getByRole("button", { name: "Transcript", exact: true }).click();
    await expect(page).toHaveURL(/\?transcript=1$/);
    await expect(drawer).toBeVisible();
    await look(page);
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
  });

  test("loading a URL with ?t= opens the drawer at that moment (AC6, AC12)", async ({ page }) => {
    await signIn(page, "alice");
    const id = await addMeeting(page, unique("Deep link t"));
    await page.goto(`/meetings/${id}?t=12`);
    const drawer = page.getByRole("dialog", { name: "Transcript" });
    await expect(drawer).toBeVisible();
    await expect(drawer.locator(".bg-warn-bg")).toContainText("Next, the budget for the second quarter.");
    await look(page, 1500);
  });

  test("renaming a voice in the drawer is saved (AC6)", async ({ page }) => {
    await signIn(page, "alice");
    const id = await addMeeting(page, unique("Voice names"));
    await page.goto(`/meetings/${id}?transcript=1`);
    const drawer = page.getByRole("dialog", { name: "Transcript" });
    await drawer.getByRole("textbox", { name: "Ivan", exact: true }).fill("Ivan Georgiev");
    await drawer.getByRole("button", { name: "Save names" }).click();
    await expect(drawer.getByText("Saved. Write the protocol again for it to use them.")).toBeVisible();
    await expect(drawer.getByText("Ivan Georgiev").first()).toBeVisible();
    await look(page, 1500);
    expect((await api(page, "GET", `/api/meetings/${id}`)).speakerNames).toMatchObject({ Ivan: "Ivan Georgiev" });
  });

  test("⋯ menu: Write again rewrites the protocol in place; Delete goes back to the list (AC6)", async ({ page }) => {
    await signIn(page, "alice");
    const title = unique("Menu check");
    const id = await addMeeting(page, title);
    await page.goto(`/meetings/${id}`);
    await expect(page.locator("article.protocol-doc")).toBeVisible();

    await page.getByRole("button", { name: "More actions" }).click();
    const menu = page.getByRole("menu", { name: "More actions" });
    await expect(menu.getByRole("menuitem")).toHaveText(["Write again", "Delete meeting"]);
    await look(page);
    await menu.getByRole("menuitem", { name: "Write again" }).click();
    await expect(page.getByText(/Writing/).first()).toBeVisible();
    await look(page);
    await expect(page.locator("article.protocol-doc")).toBeVisible({ timeout: 30_000 });
    await look(page);

    page.once("dialog", (d) => void d.accept());
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Delete meeting" }).click();
    await expect(page).toHaveURL(/\/meetings$/);
    await expect(page.getByText(title)).toHaveCount(0);
    await look(page, 1500);
  });

  test("⋯ menu on an uploaded meeting offers Transcribe again", async ({ page }) => {
    await signIn(page, "alice");
    const up = await api(page, "POST", "/api/meetings/recordings", Buffer.alloc(50 * 1024, 5), { "content-type": "application/octet-stream", "x-file-name": "again.m4a" });
    await page.goto(`/meetings/${up.id}`);
    await expect(page.locator("article.protocol-doc")).toBeVisible({ timeout: 45_000 });
    await page.getByRole("button", { name: "More actions" }).click();
    await expect(page.getByRole("menuitem", { name: "Transcribe again" })).toBeVisible();
    await look(page);
    page.once("dialog", (d) => void d.accept());
    await page.getByRole("menuitem", { name: "Transcribe again" }).click();
    await expect(page.getByRole("button", { name: "Stop transcription" })).toBeVisible();
    await look(page, 1500);
    await expect(page.locator("article.protocol-doc")).toBeVisible({ timeout: 45_000 });
  });
});
