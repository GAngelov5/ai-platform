import { expect, test, type Page } from "@playwright/test";
import { look, signIn, unique } from "./helpers";

/** Shows the UI as if the server had these settings. */
async function withConfig(page: Page, settings: Record<string, boolean | string>) {
  await page.route("**/api/config/public", async (route) => {
    const res = await route.fetch();
    const config: object = await res.json();
    await route.fulfill({ response: res, json: { ...config, ...settings } });
  });
}

/** Starts a bootcamp the way a person does; ends on its page. */
async function start(page: Page, name: string) {
  await page.goto("/bootcamp");
  await page.getByRole("button", { name: "＋ New bootcamp" }).first().click();
  await page.getByLabel("Name of the business").fill(name);
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
}

test.describe("the list (AC1, AC17)", () => {
  test.afterEach(({ page }) => page.unrouteAll({ behavior: "wait" }));

  test("create, see it in the list, rename and delete", async ({ page }) => {
    await signIn(page, "alice");
    await page.goto("/bootcamp");
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link").first()).toHaveText("Bootcamp");

    const name = unique("Orchard Bakery");
    await start(page, name);
    await expect(page.getByRole("navigation", { name: "Parts of the bootcamp" }).getByRole("link")).toHaveText(["Preparation", "Interview", "Map", "Plan"]);

    await page.goto("/bootcamp");
    const row = page.getByRole("listitem").filter({ hasText: name });
    await expect(row).toContainText("Preparation");
    await look(page);

    await row.getByRole("button", { name: `Rename ${name}` }).click();
    await page.getByLabel("Name of the business").fill(`${name} two`);
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("link", { name: `${name} two` })).toBeVisible();

    page.once("dialog", (d) => void d.dismiss());
    await page.getByRole("button", { name: `Delete ${name} two` }).click();
    await expect(page.getByRole("link", { name: `${name} two` })).toBeVisible();
    page.once("dialog", (d) => void d.accept());
    await page.getByRole("button", { name: `Delete ${name} two` }).click();
    await expect(page.getByRole("link", { name: `${name} two` })).toHaveCount(0);
  });

  test("says where answers are processed", async ({ page }) => {
    await signIn(page, "alice");
    const note = async (settings: Record<string, string>) => {
      await page.unrouteAll({ behavior: "wait" });
      await withConfig(page, settings);
      await page.goto("/bootcamp");
      await page.getByRole("button", { name: "＋ New bootcamp" }).first().click();
    };
    await note({ modelMode: "local" });
    await expect(page.getByText("They don't leave it.")).toBeVisible();
    await note({ modelMode: "hybrid" });
    await expect(page.getByText("sent to an external model")).toBeVisible();
    await note({ modelProvider: "fake" });
    await expect(page.getByText("need a real model")).toBeVisible();
  });

  test("turned off: no navigation link, and the page says so", async ({ page }) => {
    await withConfig(page, { bootcampEnabled: false });
    await signIn(page, "alice");
    await page.goto("/bootcamp");
    await expect(page.getByText("Bootcamp is turned off on this installation.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Bootcamp", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "＋ New bootcamp" })).toHaveCount(0);
  });
});
