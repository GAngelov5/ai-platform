import { expect, test } from "@playwright/test";
import { look, signIn } from "./helpers";

test("a live meeting updates by itself, Stop works, and the page switches to the protocol when it is ready (AC10)", async ({ page }) => {
  await signIn(page, "alice");
  const polls: number[] = [];
  page.on("request", (r) => {
    if (/\/api\/meetings\/[0-9a-f-]{36}$/.test(r.url()) && r.method() === "GET") polls.push(Date.now());
  });

  await page.goto("/meetings/new?source=invite");
  await page.getByLabel("Meeting link").fill("https://zoom.us/j/81234500002");
  await page.getByRole("button", { name: "Invite notetaker" }).click();
  await expect(page).toHaveURL(/\/meetings\/[0-9a-f-]{36}$/);
  const url = page.url();

  // The fake bot is admitted after 2 s and then hears a line every 2 s: they appear without a reload.
  await expect(page.getByText("Recording. What people say appears below a few seconds later.")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Good morning, let's go through the offer first.")).toBeVisible({ timeout: 20_000 });
  await look(page);
  await expect(page.getByText("We agreed the budget stays as it is.")).toBeVisible({ timeout: 20_000 });
  await look(page, 1500);

  // It polls about every 2.5 s while live.
  const gaps = polls.slice(1).map((t, i) => t - polls[i]!);
  expect(polls.length).toBeGreaterThanOrEqual(3);
  expect(Math.min(...gaps.slice(1))).toBeGreaterThan(1500);

  await page.getByRole("button", { name: "Stop recording" }).click();
  // Ended → the protocol is written → the protocol layout appears by itself, with no reload.
  await expect(page.locator("article.protocol-doc")).toBeVisible({ timeout: 45_000 });
  await expect(page.getByRole("button", { name: "Stop recording" })).toHaveCount(0);
  expect(page.url()).toBe(url);
  await look(page, 2000);

  // Polling stops after leaving the page.
  await page.getByRole("link", { name: "Meetings", exact: true }).last().click();
  await expect(page).toHaveURL(/\/meetings$/);
  const before = polls.length;
  await page.waitForTimeout(6000);
  expect(polls.length).toBe(before);
});
