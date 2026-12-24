import { expect, test } from "@playwright/test";
import { look, signIn, TRANSCRIPT, unique } from "./helpers";

test.describe("/meetings/new: create a meeting", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, "alice");
  });

  test("four choice cards instead of tabs; the choice is kept in ?source= and survives a reload (AC3, AC12)", async ({ page }) => {
    await page.goto("/meetings");
    await page.getByRole("link", { name: "＋ New meeting" }).click();
    await expect(page).toHaveURL(/\/meetings\/new$/);
    const cards = page.getByRole("radiogroup").getByRole("radio");
    await expect(cards).toHaveCount(4);
    await expect(cards).toHaveText([/Upload a recording/, /Record here/, /Add a transcript/, /Invite the notetaker/]);
    await expect(page.getByRole("tablist")).toHaveCount(0);
    // With the transcriber on, Upload is the default.
    await expect(page.getByRole("radio", { name: /Upload a recording/ })).toHaveAttribute("aria-checked", "true");
    await look(page, 1500);

    await page.getByRole("radio", { name: /Add a transcript/ }).click();
    await expect(page).toHaveURL(/source=transcript/);
    await expect(page.getByRole("textbox", { name: "Meeting transcript" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("radio", { name: /Add a transcript/ })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("textbox", { name: "Meeting transcript" })).toBeVisible();
    await look(page);

    await page.getByRole("radio", { name: /Invite the notetaker/ }).click();
    await expect(page.getByLabel("Meeting link")).toBeVisible();
    // The bot has no details form, as before.
    await expect(page.getByRole("heading", { name: /Details/ })).toHaveCount(0);
    await look(page);
  });

  test("a pasted transcript with details lands on the new meeting, which follows its protocol being written (AC3, AC10)", async ({ page }) => {
    const title = unique("Supplier review");
    await page.goto("/meetings/new?source=transcript");
    await page.getByRole("textbox", { name: "Meeting transcript" }).fill(TRANSCRIPT);
    await page.getByLabel("Type of meeting").fill(title);
    await look(page);
    await page.getByRole("button", { name: "Write the protocol" }).click();

    await expect(page).toHaveURL(/\/meetings\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    // Progress first (the model is writing), then the protocol replaces it without a reload.
    await expect(page.getByText("Writing the protocol…")).toBeVisible();
    await look(page);
    await expect(page.locator("article.protocol-doc")).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("article.protocol-doc")).toContainText("Offer");
    await look(page, 1500);

    await page.getByRole("link", { name: "Meetings", exact: true }).last().click();
    await expect(page.locator("table tbody tr").first()).toContainText(title);
    await look(page);
  });

  test("an uploaded recording shows its upload progress, then the meeting page follows transcription to a protocol (AC3, AC10)", async ({ page }) => {
    await page.goto("/meetings/new?source=upload");
    await page.getByLabel("Choose a file").setInputFiles({ name: "weekly-call.m4a", mimeType: "audio/mp4", buffer: Buffer.alloc(200 * 1024, 7) });
    await expect(page.getByText("weekly-call.m4a")).toBeVisible();
    await page.getByLabel("Type of meeting").fill("Recorded weekly call");
    await look(page);
    await page.getByRole("button", { name: "Upload and transcribe" }).click();

    await expect(page).toHaveURL(/\/meetings\/[0-9a-f-]{36}$/, { timeout: 30_000 });
    await expect(page.getByRole("heading", { level: 1, name: "Recorded weekly call" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop transcription" })).toBeVisible();
    await look(page, 1500);
    // The fake transcriber finishes after ~6 s; the page switches to the protocol by itself.
    await expect(page.locator("article.protocol-doc")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByRole("button", { name: "Stop transcription" })).toHaveCount(0);
    await look(page, 1500);
  });

  test("an oversized recording is refused with today's message, before anything is sent (AC3)", async ({ page }) => {
    await page.goto("/meetings/new?source=upload");
    await page.getByLabel("Choose a file").setInputFiles({ name: "too-long.m4a", mimeType: "audio/mp4", buffer: Buffer.alloc(1024 * 1024 + 10, 1) });
    await expect(page.locator("p[role=alert]")).toContainText("This file is larger than");
    await expect(page.getByRole("button", { name: "Upload and transcribe" })).toBeDisabled();
    await look(page, 1500);
  });

  test("Cancel during an upload stops it and stays on the page (AC3)", async ({ page }) => {
    // Hold the upload at the network so Cancel can be pressed mid-way.
    await page.route("**/api/meetings/recordings", async () => {
      await new Promise(() => {});
    });
    await page.goto("/meetings/new?source=upload");
    await page.getByLabel("Choose a file").setInputFiles({ name: "slow.m4a", mimeType: "audio/mp4", buffer: Buffer.alloc(300 * 1024, 3) });
    await page.getByRole("button", { name: "Upload and transcribe" }).click();
    await expect(page.getByRole("progressbar")).toBeVisible();
    await look(page);
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("progressbar")).toHaveCount(0);
    await expect(page).toHaveURL(/\/meetings\/new\?source=upload/);
    await expect(page.getByRole("button", { name: "Upload and transcribe" })).toBeEnabled();
    await look(page, 1500);
  });

  test("inviting with a bad link shows the error; a Zoom link lands on the live meeting (AC3)", async ({ page }) => {
    await page.goto("/meetings/new?source=invite");
    await page.getByLabel("Meeting link").fill("https://example.com/j/123");
    await page.getByRole("button", { name: "Invite notetaker" }).click();
    await expect(page.locator("p[role=alert]")).toBeVisible();
    await look(page, 1500);
    await page.getByLabel("Meeting link").fill("https://zoom.us/j/81234500001");
    await page.getByRole("button", { name: "Invite notetaker" }).click();
    await expect(page).toHaveURL(/\/meetings\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("button", { name: "Stop recording" })).toBeVisible();
    await look(page, 1500);
    // Leave no bot running for later tests.
    await page.getByRole("button", { name: "Stop recording" }).click();
  });
});
