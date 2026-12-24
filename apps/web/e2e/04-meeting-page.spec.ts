import { expect, test } from "@playwright/test";
import { addMeeting, api, expectReadable, look, signIn, unique } from "./helpers";

test.describe("/meetings/[id]: the meeting page", () => {
  test("the protocol is visible on load and the page has no tabs (AC4)", async ({ page }) => {
    await signIn(page, "alice");
    const title = unique("No-tabs check");
    const id = await addMeeting(page, title);
    await page.goto(`/meetings/${id}`);
    const doc = page.locator("article.protocol-doc");
    await expect(doc).toBeVisible();
    await expect(doc).toContainText("1. Offer");
    await expect(doc).toContainText("2. Budget");
    await expect(doc).toContainText("3. Trade fair");
    await expect(doc).toContainText("Send the offer");
    await expect(page.locator('[role="tablist"], [role="tab"]')).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Transcript", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Edit protocol" }).first()).toBeVisible();
    // The header's Edit protocol button (green) can be read, like the side column's.
    await expectReadable(page.getByRole("link", { name: "Edit protocol" }).first());
    await expectReadable(page.getByRole("link", { name: "Edit protocol" }).last());
    await expect(page.getByRole("button", { name: "More actions" })).toBeVisible();
    await look(page, 2000);
  });

  test("light actions work in place: task done, resolve / reopen / dismiss a question, details, Word, approve for good (AC5)", async ({ page }) => {
    await signIn(page, "alice");
    const title = unique("Light actions");
    const id = await addMeeting(page, title);
    await page.goto(`/meetings/${id}`);
    const doc = page.locator("article.protocol-doc");
    await expect(doc).toBeVisible();

    // Tick a task done.
    const done = doc.getByRole("checkbox", { name: "Done" }).first();
    // The box ticks once the save returns (as on the old page), so click and wait for it.
    await done.click();
    await expect(done).toBeChecked();
    await expect(doc.locator("td.line-through").first()).toContainText("Send the offer");
    await look(page);
    expect((await api(page, "GET", `/api/meetings/${id}`)).protocol.tasks[0].done).toBe(true);

    // The open question blocks approval until it is answered.
    const questions = page.getByRole("region", { name: "Questions from the AI model" });
    await expect(questions).toContainText("Who approves the budget?");
    await expect(page.getByText("Answer the questions to approve the protocol.")).toBeVisible();
    await look(page);
    await questions.getByRole("button", { name: "✓ Clarified in the text" }).click();
    await expect(questions).toContainText("✓ Clarified");
    await look(page);
    await questions.getByRole("button", { name: "Open again" }).click();
    await expect(questions.getByRole("button", { name: "Not a problem" })).toBeVisible();
    await look(page);
    await questions.getByRole("button", { name: "Not a problem" }).click();
    await expect(questions).toContainText("Dismissed");
    await look(page);

    // Edit the details on their page, then come back.
    await page.getByRole("link", { name: "Edit details" }).click();
    await expect(page).toHaveURL(new RegExp(`/meetings/${id}/details$`));
    const details = page.getByRole("region", { name: "Meeting details" });
    await details.getByLabel("Notes for the model").fill("Budget owner is the CFO.");
    await details.getByRole("button", { name: "Save details" }).click();
    await expect(details.getByText(/saved/i)).toBeVisible();
    await look(page);
    expect((await api(page, "GET", `/api/meetings/${id}`)).details.notes).toBe("Budget owner is the CFO.");
    await page.getByRole("link", { name: "Back to the meeting" }).click();
    await expect(doc).toBeVisible();

    // Download Word.
    const download = page.waitForEvent("download");
    await page.getByRole("link", { name: "Word (.docx)" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/\.docx$/);

    // Approve; the protocol locks (no Edit protocol, no checkboxes) and can't be unlocked or deleted.
    page.once("dialog", (d) => void d.accept());
    await page.getByRole("button", { name: "Approve and sign" }).click();
    await expect(page.getByText(/✓ Approved .* · locked/)).toBeVisible();
    await expect(page.getByRole("link", { name: "Edit protocol" })).toHaveCount(0);
    await expect(doc.getByRole("checkbox")).toHaveCount(0);
    await look(page, 1500);
    await expect(page.getByRole("note")).toContainText("The protocol is final");
    await expect(page.getByRole("button", { name: "Unlock for changes" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "More actions" })).toHaveCount(0);
  });

  test("printing shows only the protocol document (AC11)", async ({ page }, testInfo) => {
    await signIn(page, "alice");
    const id = await addMeeting(page, unique("Print check"));
    await page.goto(`/meetings/${id}`);
    await expect(page.locator("article.protocol-doc")).toBeVisible();
    // The PDF button opens the browser's print dialog.
    await page.evaluate(() => {
      (window as unknown as { printed: number }).printed = 0;
      window.print = () => {
        (window as unknown as { printed: number }).printed++;
      };
    });
    await page.getByRole("button", { name: "PDF (print)" }).click();
    expect(await page.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(1);

    await page.emulateMedia({ media: "print" });
    await expect(page.locator("article.protocol-doc")).toBeVisible();
    for (const hidden of [page.locator("header").first(), page.locator("aside").first(), page.getByRole("button", { name: "Transcript", exact: true }), page.getByRole("navigation", { name: "Breadcrumb" })]) {
      await expect(hidden).toBeHidden();
    }
    // No time stamps or labels in print.
    await expect(page.getByRole("button", { name: /^Hear it at/ }).first()).toBeHidden();
    await page.screenshot({ path: testInfo.outputPath("print-preview.png"), fullPage: true });
    const pdf = await page.pdf({ path: testInfo.outputPath("protocol-print.pdf"), preferCSSPageSize: true });
    // A short protocol is one page: nothing after it opens a blank one.
    expect(pdf.toString("latin1").match(/\/Type\s*\/Page\b/g)).toHaveLength(1);
    await look(page, 1500);
  });
});
