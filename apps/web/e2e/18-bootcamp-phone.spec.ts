/** No page scrolls sideways on a phone: every Bootcamp screen, in both languages, at the usual phone widths. */
import { expect, test, type Page } from "@playwright/test";
import { BOOTCAMP_QUESTIONS } from "@platform/contracts";
import { BAKERY_VALUES, FURNITURE_VALUES } from "../../api/test/bootcamp-fixtures";
import { openAt } from "./bootcamp";
import { api, signIn } from "./helpers";

const WIDTHS = [320, 360, 375, 390, 412];

/** Compares the page with the window at each width. All that don't fit are reported, not only the first. */
async function fits(page: Page, where: string) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 844 });
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect.soft(over, `${where} at ${width} px`).toBe(0);
  }
}

for (const { language, button, answers, improvements } of [
  { language: "en", button: "EN", answers: BAKERY_VALUES, improvements: "Improvements, the best first" },
  { language: "bg", button: "БГ", answers: FURNITURE_VALUES, improvements: "Подобрения, най-доброто е първо" },
] as const) {
  test(`every Bootcamp screen fits a phone (${language})`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, "alice");
    await page.goto("/bootcamp");
    await page.getByRole("button", { name: button, exact: true }).click();
    const id = await openAt(page, "q1", answers, { language });
    const positions = [...BOOTCAMP_QUESTIONS.map((q) => q.id), ...[1, 2, 3, 4, 5, 6].map((stage) => `end${stage}`), "done"];
    for (const position of positions) {
      await api(page, "PATCH", `/api/bootcamps/${id}`, { position });
      await page.goto(`/bootcamp/${id}?tab=interview`);
      await expect(page.locator("main h2:visible").first()).toBeVisible();
      for (const summary of await page.locator("main summary:visible").all()) await summary.click();
      await fits(page, position);
    }
    await page.goto(`/bootcamp/${id}?tab=plan`);
    await expect(page.getByRole("heading", { name: improvements })).toBeVisible();
    for (const summary of await page.locator("main summary:visible").all()) await summary.click();
    await fits(page, "plan");
    await page.goto(`/bootcamp/${id}?tab=map`);
    await page.locator("svg foreignObject button").first().click();
    await expect(page.getByRole("complementary")).toBeVisible();
    await fits(page, "map with details");
    await page.goto(`/bootcamp/${id}?tab=preparation`);
    await expect(page.locator("main textarea").first()).toBeVisible();
    await fits(page, "preparation");
    await page.goto("/bootcamp");
    await expect(page.getByRole("listitem").first()).toBeVisible();
    await fits(page, "list");
  });

  test(`the header with the Bootcamp link fits a phone on the other pages too, and for an admin (${language})`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const who of ["alice", "dana"]) {
      await signIn(page, who);
      await page.goto("/bootcamp");
      await page.getByRole("button", { name: button, exact: true }).click();
      for (const path of ["/bootcamp", "/meetings", "/chat", "/inbox"]) {
        await page.goto(path);
        const links = page.locator("header nav a");
        await expect(links).toHaveCount(who === "dana" ? 5 : 4);
        for (const width of WIDTHS) {
          await page.setViewportSize({ width, height: 844 });
          for (const link of await links.all()) {
            const box = await link.boundingBox();
            expect.soft((box?.x ?? Infinity) + (box?.width ?? 0), `${who} ${path} ${await link.innerText()} at ${width} px`).toBeLessThanOrEqual(width);
          }
        }
        if (path === "/meetings") await fits(page, `${who} ${path}`);
      }
    }
  });
}
