import { expect, test, type Page } from "@playwright/test";
import { detailOf, openAt } from "./bootcamp";
import { api, look, signIn } from "./helpers";

const ANSWERS = {
  q6: { teams: [{ id: "sales", name: "Sales", people: 2 }, { id: "shop", name: "Shop", people: 3 }] },
  q10: { items: [{ id: "client", name: "Client" }, { id: "buyer", name: "Buyer" }, { id: "order", name: "Order" }] },
  q14: { links: [{ id: "l1", fromId: "client", verb: "places", toId: "order", fromMany: false, toMany: true }] },
};

const names = async (page: Page, id: string) => (await detailOf(page, id)).map.items.map((i) => i.name);
const count = (page: Page) => page.getByRole("region", { name: "Business map" }).getByRole("status");

/** Presses Tab until the element has the focus: only what the keyboard reaches counts. */
async function tabTo(page: Page, name: string | RegExp, role: "button" | "textbox" | "combobox" = "button") {
  const target = page.getByRole(role, { name, exact: true });
  for (let i = 0; i < 80; i += 1) {
    if ((await target.count()) === 1 && (await target.evaluate((el) => el === document.activeElement))) return;
    await page.keyboard.press("Tab");
  }
  throw new Error(`The keyboard doesn't reach ${String(name)}`);
}
const press = async (page: Page, name: string | RegExp) => {
  await tabTo(page, name);
  await page.keyboard.press("Enter");
};

test.describe("editing the map (AC6)", () => {
  test("every edit works with the keyboard alone and stays after a reload", async ({ page }) => {
    await signIn(page, "alice");
    const id = await openAt(page, "q15", ANSWERS);
    await page.goto(`/bootcamp/${id}?tab=map`);
    await expect(count(page)).toHaveText("Items: 5 · Connections: 1");
    await press(page, "List");

    // Add: the new item opens and has the focus.
    await press(page, "Add an item");
    await expect(page.getByRole("textbox", { name: "Name" })).toBeFocused();
    await page.keyboard.type("Invoice");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Invoice", exact: true })).toBeFocused();

    // Rename.
    await press(page, "Rename");
    await expect(page.getByRole("textbox", { name: "Name" })).toBeFocused();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Bill");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Bill", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Rename", exact: true })).toBeFocused();

    // Connect it to an order.
    await press(page, "Connect");
    await page.keyboard.type("belongs to");
    await tabTo(page, "To", "combobox");
    await page.keyboard.type("Order");
    await press(page, "Save the connection");
    await expect(page.getByRole("button", { name: "One Bill belongs to many Order", exact: true })).toBeVisible();

    // Merge: the item it became part of opens.
    await page.keyboard.press("Shift+Tab");
    await press(page, "Buyer");
    await press(page, "Merge");
    await page.keyboard.type("Client");
    await press(page, "Merge them");
    await expect(page.getByRole("button", { name: "Client", exact: true })).toBeFocused();
    await expect(page.getByRole("button", { name: "Buyer", exact: true })).toHaveCount(0);

    // Delete: it says what disappears, starts at Cancel, and Escape changes nothing.
    await press(page, "Order");
    await press(page, "Delete");
    const warning = page.getByRole("form", { name: "Delete" });
    await expect(warning).toContainText("These connections disappear with it:");
    await expect(warning.getByRole("listitem")).toHaveText(["One Client places many Order", "One Bill belongs to many Order"]);
    await expect(warning.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(warning).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Delete", exact: true })).toBeFocused();

    // Disconnect.
    await press(page, "Client");
    await press(page, "Remove this connection: One Client places many Order");
    await expect(page.getByRole("heading", { name: "Connections" })).toBeFocused();
    await expect(page.getByText("No connections yet")).toBeVisible();

    await press(page, "Order");
    await press(page, "Delete");
    await expect(warning.getByRole("listitem")).toHaveText(["One Bill belongs to many Order"]);
    await press(page, "Delete Order");
    await expect(page.getByRole("heading", { name: "Business map" })).toBeFocused();
    await look(page, 500);

    await page.reload();
    await expect(count(page)).toHaveText("Items: 4 · Connections: 0");
    expect(new Set(await names(page, id))).toEqual(new Set(["Bill", "Client", "Sales", "Shop"]));
    // The answers are as they were.
    expect((await detailOf(page, id)).answers.q10).toEqual({ state: "answered", value: ANSWERS.q10 });
  });

  test("works with the mouse beside the interview, and tells when another window was first", async ({ page }) => {
    await signIn(page, "alice");
    const id = await openAt(page, "q15", ANSWERS);
    const map = page.getByRole("region", { name: "Business map" });
    await map.getByRole("button", { name: /^Client/ }).click();
    const details = page.getByRole("complementary", { name: "Details" });
    await details.getByRole("button", { name: "Rename" }).click();
    await details.getByRole("textbox", { name: "Name" }).fill("Guest");
    await details.getByRole("button", { name: "Save", exact: true }).click();
    await expect(details.getByRole("heading", { name: "Guest" })).toBeVisible();

    // Another window saves first.
    const { bootcamp } = await detailOf(page, id);
    await api(page, "PUT", `/api/bootcamps/${id}/map`, { revision: bootcamp.revision, edit: { op: "rename", id: "team:shop", name: "Store" } });
    await details.getByRole("button", { name: "Delete", exact: true }).click();
    await details.getByRole("button", { name: "Delete Guest" }).click();
    await expect(map.getByRole("alert")).toContainText("changed in another window");
    await map.getByRole("button", { name: "Load the newer version" }).click();
    await expect(map.getByRole("button", { name: /^Store/ })).toBeVisible();
    await details.getByRole("button", { name: "Delete Guest" }).click();
    await expect(map.getByRole("button", { name: /^Guest/ })).toHaveCount(0);
  });

  test("makes a finished plan outdated", async ({ page }) => {
    await signIn(page, "alice");
    const id = await openAt(page, "q27", { ...ANSWERS, q20: { problems: [{ id: "wrong", name: "Wrong orders", description: "" }] } });
    await page.getByRole("textbox").first().fill("No wrong boxes");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("heading", { name: "What the answers show" })).toBeVisible();
    await page.goto(`/bootcamp/${id}?tab=map&item=${encodeURIComponent("team:shop")}`);
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await page.getByRole("button", { name: "Delete Shop" }).click();
    await expect(count(page)).toContainText("Items: 5");
    await page.getByRole("link", { name: "Plan" }).click();
    await expect(page.getByText("An answer or the map changed after this plan was written.")).toBeVisible();
  });
});
