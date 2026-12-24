import { expect, test } from "@playwright/test";
import { addMeeting, api, look, signIn, unique } from "./helpers";

// The demo transcripts are in English, so the protocol's own words (columns, labels) are English.
const OWNER = "Owner";
const DEADLINE = "Deadline";
const TASK = "TASKS";

test.describe("/meetings/[id]/protocol: the protocol editor", () => {
  test("edits header, participants, points (reorder, add, remove), items and tasks; Save sends the PATCH and returns with Saved (AC7)", async ({ page }) => {
    await signIn(page, "alice");
    const id = await addMeeting(page, unique("Editor check"));
    await page.goto(`/meetings/${id}`);
    await page.getByRole("link", { name: "Edit protocol" }).first().click();
    await expect(page).toHaveURL(new RegExp(`/meetings/${id}/protocol$`));
    await expect(page.getByRole("heading", { name: "Editing the protocol" })).toBeVisible();
    await expect(page.getByText("Unsaved changes")).toHaveCount(0);
    await look(page, 1500);

    // Header and participants.
    await page.getByLabel("Type of meeting").fill("Quarterly review");
    await page.getByLabel("Time").fill("11:30");
    await page.getByLabel(/^Participants/).fill("Maria, Ivan, Petar, Elena");
    await expect(page.getByText("Unsaved changes")).toBeVisible();
    await look(page);

    // Reorder from the outline: Offer moves down below Budget.
    const outline = page.getByRole("navigation", { name: "Outline" });
    await expect(outline.locator("ol li")).toHaveText([/1\. Offer/, /2\. Budget/, /3\. Trade fair/]);
    await outline.getByRole("button", { name: "Move down: 1" }).click();
    await expect(outline.locator("ol li")).toHaveText([/1\. Budget/, /2\. Offer/, /3\. Trade fair/]);
    await look(page);

    // Remove point 3 (Trade fair) and add a new one with a typed item.
    await page.getByRole("region", { name: "Point 3" }).getByRole("button", { name: "Remove this point" }).click();
    await expect(outline.locator("ol li")).toHaveCount(2);
    await outline.getByRole("button", { name: "+ Add point" }).click();
    const added = page.getByRole("region", { name: "Point 3" });
    await added.getByLabel("Point title").fill("Risks");
    await added.getByLabel("What was discussed").fill("Delivery risks were listed.");
    await added.getByRole("button", { name: "+ Add item" }).click();
    await added.getByLabel("Label").selectOption("important");
    await added.locator("textarea").last().fill("The supplier may be late in January.");
    await look(page);

    // Change an item's text, then add another item and remove it.
    const offer = page.getByRole("region", { name: "Point 2" });
    await expect(offer.getByLabel("Point title")).toHaveValue("Offer");
    await offer.getByRole("group", { name: "Items" }).locator("textarea").first().fill("The offer goes out on Monday.");
    await offer.getByRole("button", { name: "+ Add item" }).click();
    await expect(offer.getByRole("group", { name: "Items" }).locator("textarea")).toHaveCount(2);
    await offer.getByRole("button", { name: "Remove", exact: true }).last().click();
    await expect(offer.getByRole("group", { name: "Items" }).locator("textarea")).toHaveCount(1);

    // Tasks: change owner and deadline, remove one, add one.
    const tasks = page.getByRole("region", { name: "Tasks" });
    await tasks.getByRole("textbox", { name: OWNER }).first().fill("Elena");
    await tasks.getByRole("button", { name: "+ Add owner" }).first().click();
    await tasks.getByRole("textbox", { name: OWNER }).nth(1).fill("Ivan");
    await tasks.getByRole("textbox", { name: DEADLINE }).first().fill("05.01.2027");
    await tasks.getByRole("button", { name: "Remove this task" }).nth(1).click();
    await tasks.getByRole("button", { name: "+ Add task" }).click();
    await tasks.getByRole("textbox", { name: TASK }).last().fill("List the delivery risks");
    await tasks.getByRole("textbox", { name: OWNER }).last().fill("Petar");
    await look(page, 1500);

    const patch = page.waitForRequest((r) => r.method() === "PATCH" && r.url().endsWith(`/api/meetings/${id}/protocol`));
    await page.getByRole("button", { name: "Save changes" }).click();
    const body = (await patch).postDataJSON() as { protocol: any };
    expect(Object.keys(body)).toEqual(["protocol"]);
    expect(Object.keys(body.protocol).sort()).toEqual(["date", "meetingType", "participants", "points", "questions", "tasks", "time", "times"]);
    expect(body.protocol).toMatchObject({ meetingType: "Quarterly review", time: "11:30", participants: ["Maria", "Ivan", "Petar", "Elena"] });
    expect(body.protocol.points.map((p: { title: string }) => p.title)).toEqual(["Budget", "Offer", "Risks"]);
    expect(body.protocol.points[2].items).toMatchObject([{ label: "important", text: "The supplier may be late in January.", at: null }]);
    expect(body.protocol.tasks.map((t: { task: string; owners: string[] }) => [t.task, t.owners])).toEqual([
      ["Send the offer", ["Elena", "Ivan"]],
      ["List the delivery risks", ["Petar"]],
    ]);
    // The task from point 1 (Offer) now points at point 2, where Offer moved.
    expect(body.protocol.tasks[0].point).toBe(2);

    await expect(page).toHaveURL(new RegExp(`/meetings/${id}(\\?saved=1)?$`));
    await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
    const doc = page.locator("article.protocol-doc");
    await expect(doc).toContainText("Quarterly review");
    await expect(doc.locator("h2").first()).toHaveText("1. Budget");
    await expect(doc).toContainText("3. Risks");
    await expect(doc).not.toContainText("Trade fair");
    await expect(doc).toContainText("Elena, Ivan");
    await look(page, 2000);
    const saved = (await api(page, "GET", `/api/meetings/${id}`)).protocol;
    expect(saved.points.map((p: { title: string }) => p.title)).toEqual(["Budget", "Offer", "Risks"]);
  });

  test("a time stamp in the editor plays that moment in the reference transcript (AC7)", async ({ page }) => {
    await signIn(page, "alice");
    const id = await addMeeting(page, unique("Editor reference"));
    await page.goto(`/meetings/${id}/protocol`);
    const reference = page.getByRole("complementary", { name: "Transcript for reference" });
    await expect(reference).toBeVisible();
    await page.getByRole("button", { name: "Hear it at 00:31" }).first().click();
    await expect(reference.locator(".bg-warn-bg")).toContainText("Last point: the trade fair in March.");
    await look(page, 1500);
  });

  test("Cancel returns to the meeting without saving (AC7)", async ({ page }) => {
    await signIn(page, "alice");
    const id = await addMeeting(page, unique("Editor cancel"));
    await page.goto(`/meetings/${id}/protocol`);
    await page.getByLabel("Type of meeting").fill("Should not be saved");
    let patched = false;
    page.on("request", (r) => {
      if (r.method() === "PATCH") patched = true;
    });
    page.once("dialog", (d) => void d.accept());
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page).toHaveURL(new RegExp(`/meetings/${id}$`));
    await expect(page.locator("article.protocol-doc")).not.toContainText("Should not be saved");
    await look(page, 1500);
    expect(patched).toBe(false);
    expect((await api(page, "GET", `/api/meetings/${id}`)).protocol.meetingType).not.toBe("Should not be saved");
  });

  test("reloading the editor keeps you on it (AC12)", async ({ page }) => {
    await signIn(page, "alice");
    const id = await addMeeting(page, unique("Editor reload"));
    await page.goto(`/meetings/${id}/protocol`);
    await expect(page.getByRole("heading", { name: "Editing the protocol" })).toBeVisible();
    await page.reload();
    await expect(page).toHaveURL(new RegExp(`/meetings/${id}/protocol$`));
    await expect(page.getByRole("heading", { name: "Editing the protocol" })).toBeVisible();
    await look(page);
  });
});
