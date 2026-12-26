import { expect, test, type Page } from "@playwright/test";
import type { BootcampDetail } from "@platform/contracts";
import { BAKERY_VALUES } from "../../api/test/bootcamp-fixtures";
import { detailOf, openAt } from "./bootcamp";
import { api, look, signIn, unique } from "./helpers";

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

/** Makes a bootcamp through the API and opens its interview. */
async function open(page: Page, name = unique("Orchard Bakery"), language = "en") {
  const { bootcamp } = await api<BootcampDetail>(page, "POST", "/api/bootcamps", { name, language });
  await page.goto(`/bootcamp/${bootcamp.id}?tab=interview`);
  await expect(page.getByText("Question 1 of 27")).toBeVisible();
  return bootcamp.id;
}

const question = (page: Page, text: string) => page.getByRole("heading", { level: 2, name: text });
const next = (page: Page) => page.getByRole("button", { name: "Continue" }).click();
/** Continues past the step at the end of a stage. */
async function pastEndOf(page: Page, stage: string) {
  await expect(question(page, `End of stage: ${stage}`)).toBeFocused();
  await next(page);
}

test.describe("the interview (AC3)", () => {
  test("answers, skips, goes back and opens again at the same question", async ({ page }) => {
    await signIn(page, "alice");
    const id = await open(page);

    await next(page);
    await expect(page.getByRole("alert").filter({ hasText: "Write an answer" })).toBeVisible();
    await page.getByRole("textbox", { name: "What do you sell, and to whom?" }).fill("Bread and cakes for hotels");
    await next(page);

    await expect(question(page, "How do customers find you and buy from you?")).toBeFocused();
    await page.getByRole("button", { name: "Phone" }).click();
    await page.getByLabel("Add your own").fill("Trade fairs");
    await page.getByLabel("Add your own").press("Enter");
    await next(page);
    await page.getByRole("button", { name: "Skip" }).click();
    await page.getByRole("radio", { name: "Faster delivery" }).check();
    await next(page);
    await page.getByLabel("What you measure").fill("Orders delivered on time");
    await page.getByLabel("Now").fill("80%");
    await page.getByLabel("Target").fill("95%");
    await next(page);
    await pastEndOf(page, "Business");
    await expect(page.getByText("Question 6 of 27")).toBeVisible();

    await page.reload();
    await expect(page.getByText("Question 6 of 27")).toBeVisible();
    // Jumping to the stage that is already open changes nothing, and the question still works.
    await page.getByRole("navigation", { name: "Stages" }).getByRole("button", { name: "People" }).click();
    await expect(page.getByRole("button", { name: "Back" })).toBeEnabled();
    await page.getByRole("button", { name: "Back" }).click();
    await expect(page.getByLabel("Target")).toHaveValue("95%");
    // What is typed is kept when leaving with Back, too.
    await page.getByLabel("Target").fill("97%");
    await page.getByRole("button", { name: "Back" }).click();
    await expect(page.getByRole("radio", { name: "Faster delivery" })).toBeChecked();
    await page.getByRole("button", { name: "Back" }).click();
    await expect(page.getByText("You skipped this question.")).toBeVisible();

    const { answers } = await detailOf(page, id);
    expect(answers.q2).toEqual({ state: "answered", value: { chips: ["Phone", "Trade fairs"], text: "" } });
    expect(answers.q3).toEqual({ state: "skipped" });
    expect(answers.q5).toEqual({ state: "answered", value: { measure: "Orders delivered on time", now: "80%", target: "97%" } });
  });

  test("Skip on a question that has an answer goes on and keeps the answer", async ({ page }) => {
    await signIn(page, "alice");
    const id = await open(page);
    await page.getByRole("textbox", { name: "What do you sell, and to whom?" }).fill("Bread and cakes for hotels");
    await next(page);
    await expect(page.getByText("Question 2 of 27")).toBeVisible();
    await page.getByRole("button", { name: "Back" }).click();
    await expect(page.getByText("Question 1 of 27")).toBeVisible();
    await page.getByRole("button", { name: "Skip" }).click();
    await expect(page.getByText("Question 2 of 27")).toBeVisible();
    expect((await detailOf(page, id)).answers.q1).toEqual({ state: "answered", value: { text: "Bread and cakes for hotels" } });
  });

  test("explains why a question is asked and names the method", async ({ page }) => {
    await signIn(page, "alice");
    await open(page);
    await page.getByText("Why we ask").click();
    await expect(page.getByText("Method: Business Model Canvas")).toBeVisible();
  });

  test("keeps the typed answer when saving fails, and saves it on Try again", async ({ page }) => {
    await signIn(page, "alice");
    const id = await open(page);
    await page.route("**/answers/q1", (route) => route.abort());
    const box = page.getByRole("textbox", { name: "What do you sell, and to whom?" });
    await box.fill("Bread");
    await next(page);
    await expect(page.getByText("Your answer wasn't saved.")).toBeVisible();
    await expect(box).toHaveValue("Bread");
    await page.unroute("**/answers/q1");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText("Question 2 of 27")).toBeVisible();
    expect((await detailOf(page, id)).answers.q1).toEqual({ state: "answered", value: { text: "Bread" } });
  });

  test("two tabs: the second one is told, and can load the newer version", async ({ page, context }) => {
    await signIn(page, "alice");
    const id = await open(page);
    const other = await context.newPage();
    await other.goto(`/bootcamp/${id}?tab=interview`);
    await other.getByRole("textbox", { name: "What do you sell, and to whom?" }).fill("From the other tab");
    await other.getByRole("button", { name: "Continue" }).click();
    await expect(other.getByText("Question 2 of 27")).toBeVisible();

    await page.getByRole("textbox", { name: "What do you sell, and to whom?" }).fill("From this tab");
    await next(page);
    await expect(page.getByText("changed in another window")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "What do you sell, and to whom?" })).toHaveValue("From this tab");
    await page.getByRole("button", { name: "Load the newer version" }).click();
    await expect(page.getByText("Question 2 of 27")).toBeVisible();
    expect((await detailOf(page, id)).answers.q1).toEqual({ state: "answered", value: { text: "From the other tab" } });
  });

  test("works with the keyboard alone", async ({ page }) => {
    await signIn(page, "alice");
    await open(page);
    await page.getByRole("textbox", { name: "What do you sell, and to whom?" }).focus();
    await page.keyboard.type("Bread");
    for (let i = 0; i < 6 && !(await page.getByRole("button", { name: "Continue" }).evaluate((b) => b === document.activeElement)); i++) await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(question(page, "How do customers find you and buy from you?")).toBeFocused();
  });
});

/** The question on screen, without the map beside it. */
const form = (page: Page) => page.locator("form");
const mapPanel = (page: Page) => page.getByRole("region", { name: "Business map" });
const at = (page: Page, n: number) => expect(page.getByText(`Question ${n} of 27`)).toBeVisible();

test.describe("stages 2 and 3: people, tools and records (AC3, AC4)", () => {
  test("every question can be answered, builds on earlier ones, and ends up on the map", async ({ page }) => {
    await signIn(page, "alice");
    const id = await openAt(page, "q6", {});

    // 6: teams with numbers; the order can be changed with buttons.
    for (const team of ["Bakers", "Office"]) {
      await page.getByLabel("Add a team").fill(team);
      await page.getByLabel("Add a team").press("Enter");
    }
    await page.getByLabel("People in Office").fill("3");
    await page.getByRole("button", { name: "Move Office up" }).click();
    await next(page);

    // 7: tap a ready one, add an own one; what is typed counts without pressing Add.
    await at(page, 7);
    await form(page).getByRole("button", { name: "Email" }).click();
    await page.getByLabel("Add your own").fill("Order book");
    await next(page);

    await at(page, 8);
    await page.getByRole("checkbox", { name: "Office uses Email", exact: true }).check();
    await page.getByRole("checkbox", { name: "Bakers uses Order book" }).check();
    await next(page);
    await at(page, 9);
    await page.getByRole("button", { name: "Skip" }).click();

    await pastEndOf(page, "People");
    await at(page, 10);
    await form(page).getByRole("button", { name: "Customer" }).click();
    await form(page).getByRole("button", { name: "Order", exact: true }).click();
    await next(page);

    await at(page, 11);
    await page.getByLabel("Order is kept in").selectOption("Order book");
    await page.getByLabel("Order is kept correct by").selectOption("Office");
    await next(page);

    await at(page, 12);
    await page.getByRole("group", { name: "About Customer" }).getByRole("button", { name: "Address" }).click();
    await next(page);

    await at(page, 13);
    await page.locator("summary").filter({ hasText: "Order" }).click();
    const stages = page.getByRole("group", { name: "About Order" });
    await stages.getByRole("button", { name: "New" }).click();
    await stages.getByRole("button", { name: "Delivered" }).click();
    await next(page);

    await at(page, 14);
    await page.getByLabel("What it does").fill("places");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByRole("list", { name: "Connections" })).toContainText("One Customer places many Order");
    await next(page);

    await at(page, 15);
    await form(page).getByRole("button", { name: "Customer" }).click();
    await next(page);
    await pastEndOf(page, "Things");
    await at(page, 16);

    const { map } = await detailOf(page, id);
    expect(map.items.map((i) => i.name)).toEqual(["Customer", "Order", "Office", "Bakers", "Email", "Order book"]);
    expect(map.items[1]?.stages.map((s) => s.name)).toEqual(["New", "Delivered"]);
    expect(map.items[0]).toMatchObject({ marks: ["duplicates"], fields: [{ name: "Address" }] });
    const name = (item: string) => map.items.find((i) => i.id === item)?.name;
    expect(map.links.map((l) => `${name(l.from)} ${l.verb} ${name(l.to)}`)).toEqual(
      expect.arrayContaining(["Office uses Email", "Bakers uses Order book", "Order is kept in Order book", "Office keeps correct Order", "Customer places Order"]),
    );

    // Opening a question again shows what was saved.
    await page.getByRole("button", { name: "Back" }).click();
    await expect(form(page).getByRole("button", { name: "Customer" })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Back" }).click();
    await expect(page.getByRole("list", { name: "Connections" })).toContainText("One Customer places many Order");
  });

  test("a corrected name keeps what is attached to it", async ({ page }) => {
    await signIn(page, "alice");
    const id = await openAt(page, "q10", {
      q10: { items: [{ id: "c", name: "Custmer" }] },
      q12: { fields: [{ thingId: "c", fields: [{ id: "f", name: "Address" }] }] },
    });
    await page.getByLabel("Name 1").fill("Customer");
    await next(page);
    await at(page, 11);
    expect((await detailOf(page, id)).map.items).toMatchObject([{ id: "entity:c", name: "Customer", fields: [{ name: "Address" }] }]);
  });

  test("a question that builds on a skipped one says so and leads there", async ({ page }) => {
    await signIn(page, "alice");
    await openAt(page, "q8", {});
    await expect(page.getByText("builds on an earlier one")).toBeVisible();
    await page.getByRole("button", { name: "Question 6:" }).click();
    await at(page, 6);
  });
});

test.describe("stages 4 and 5: work and problems (AC3, AC4)", () => {
  test("every question can be answered, and the problems are the same ones from 20 to 24", async ({ page }) => {
    await signIn(page, "alice");
    const id = await openAt(page, "q16", { q6: { teams: [{ id: "b", name: "Bakers", people: 6 }] }, q10: { items: [{ id: "o", name: "Order" }] } });

    await page.getByLabel("Name of the process").fill("From order to delivery");
    await page.getByLabel("What starts it").fill("A hotel calls");
    for (const step of ["Write the order", "Bake", "Deliver"]) {
      await page.getByLabel("Add a step").fill(step);
      await page.getByLabel("Add a step").press("Enter");
    }
    await page.getByLabel("Bake is done by").selectOption("Bakers");
    await page.getByLabel("Write the order works with").selectOption("Order");
    await page.getByLabel("Who receives the result").fill("The hotel");
    await next(page);

    await at(page, 17);
    await page.getByRole("radio", { name: "Bake" }).check();
    await next(page);
    await at(page, 18);
    await page.getByRole("checkbox", { name: "Write the order" }).check();
    await next(page);
    await at(page, 19);
    await page.getByRole("checkbox", { name: "Deliver" }).check();
    await page.getByLabel("Whose approval Deliver needs").fill("The owner");
    await next(page);

    // 20: at most seven problems.
    await pastEndOf(page, "Work");
    await at(page, 20);
    const problems = ["Wrong orders", "Late flour", "Lost invoices", "Broken oven", "No-shows", "Returns", "Double booking"];
    for (const problem of problems) {
      await page.getByLabel("Add a problem").fill(problem);
      await page.getByLabel("Add a problem").press("Enter");
    }
    await expect(page.getByLabel("Add a problem")).toHaveCount(0);
    await page.getByLabel("What happened: Wrong orders").fill("Orders by phone are written down wrong");
    await next(page);

    // 21: per day, week or month; an empty figure is not a zero.
    await at(page, 21);
    for (const problem of problems) await expect(page.getByRole("group", { name: problem })).toBeVisible();
    const wrong = page.getByRole("group", { name: "Wrong orders" });
    await wrong.getByLabel("Times it happens").fill("2,5");
    await wrong.getByLabel("Per", { exact: true }).selectOption("day");
    await wrong.getByLabel("Minutes lost each time").fill("15");
    const late = page.getByRole("group", { name: "Late flour" });
    await late.getByLabel("Times it happens").fill("0");
    await next(page);

    await at(page, 22);
    await page.getByRole("group", { name: "Late flour" }).getByRole("button", { name: "Overtime" }).first().click();
    await next(page);
    await at(page, 23);
    await page.getByRole("group", { name: "Wrong orders" }).getByLabel("Why does it happen?").fill("The phone rings while baking");
    await next(page);

    await at(page, 24);
    for (const problem of ["Late flour", "Wrong orders", "Returns"]) await form(page).getByRole("button", { name: problem, exact: true }).click();
    await expect(form(page).getByRole("button", { name: "Broken oven" })).toBeDisabled();
    await page.getByRole("button", { name: "Move Wrong orders up" }).click();
    await next(page);
    await pastEndOf(page, "Problems");
    await at(page, 25);

    const { answers, map } = await detailOf(page, id);
    const idOf = (name: string) => map.items.find((i) => i.name === name)?.id.split(":")[1];
    expect(answers.q24).toEqual({ state: "answered", value: { problemIds: ["Wrong orders", "Late flour", "Returns"].map(idOf) } });
    expect(map.items.find((i) => i.name === "Wrong orders")?.figures).toEqual({ times: 2.5, per: "day", minutes: 15, people: null });
    expect(map.items.find((i) => i.name === "Late flour")?.figures).toEqual({ times: 0, per: "week", minutes: null, people: null });
    expect(map.items.find((i) => i.name === "Bake")?.marks).toEqual(["waits"]);
    expect(map.items.find((i) => i.name === "Write the order")?.marks).toEqual(["retyped"]);
    expect(map.items.find((i) => i.name === "Deliver")).toMatchObject({ marks: ["approval"], approver: "The owner" });

    // Opening question 21 again shows its figures.
    for (let n = 24; n >= 21; n--) {
      await page.getByRole("button", { name: "Back" }).click();
      await at(page, n);
    }
    await expect(wrong.getByLabel("Times it happens")).toHaveValue("2.5");
    await expect(wrong.getByLabel("Per", { exact: true })).toHaveValue("day");
    await expect(wrong.getByLabel("People affected")).toHaveValue("");
    await expect(late.getByLabel("Times it happens")).toHaveValue("0");
  });

  test("figures typed and cleared again are no answer", async ({ page }) => {
    await signIn(page, "alice");
    await openAt(page, "q21", { q20: { problems: [{ id: "p", name: "Wrong orders", description: "" }] } });
    await page.getByLabel("Times it happens").fill("3");
    await page.getByLabel("Times it happens").fill("");
    await next(page);
    await expect(page.getByRole("alert").filter({ hasText: "Skip" })).toBeVisible();
    await at(page, 21);
  });
});

test.describe("the map (AC4, AC6)", () => {
  const TEAMS_AND_TOOLS = { q6: { teams: [{ id: "o", name: "Office", people: 3 }] }, q7: { items: [{ id: "e", name: "Email" }] } } as const;

  test("grows after every Continue, and an item leads to its details and to its question", async ({ page }) => {
    await signIn(page, "alice");
    const id = await openAt(page, "q8", { q6: { teams: [...TEAMS_AND_TOOLS.q6.teams] }, q7: { items: [...TEAMS_AND_TOOLS.q7.items] } });
    await expect(mapPanel(page).getByRole("status")).toHaveText("Items: 2 · Connections: 0");
    await page.getByRole("checkbox", { name: "Office uses Email", exact: true }).check();
    await next(page);
    await expect(mapPanel(page).getByRole("status")).toHaveText("Items: 2 · Connections: 1");

    await mapPanel(page).getByRole("button", { name: "Office" }).click();
    const details = page.getByRole("complementary", { name: "Details" });
    await expect(details.getByRole("heading", { name: "Office" })).toBeFocused();
    await expect(details).toContainText("People: 3");
    await details.getByRole("button", { name: "Office uses Email", exact: true }).click();
    await expect(details.getByRole("heading", { name: "Email" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(mapPanel(page).getByRole("button", { name: "Email" })).toBeFocused();

    // Leaving through the map saves what was typed.
    await page.getByRole("textbox").fill("Elena decides");
    await mapPanel(page).getByRole("button", { name: "Office" }).click();
    await details.getByRole("button", { name: "Question 6:" }).click();
    await at(page, 6);
    expect((await detailOf(page, id)).answers.q9).toEqual({ state: "answered", value: { text: "Elena decides" } });
  });

  test("the list offers the same with the keyboard", async ({ page }) => {
    await signIn(page, "alice");
    const id = await openAt(page, "q10", BAKERY_VALUES);
    await page.goto(`/bootcamp/${id}?tab=map`);
    await page.getByRole("button", { name: "List" }).focus();
    await page.keyboard.press("Enter");
    const things = page.getByRole("list", { name: "Things" });
    await things.getByRole("button", { name: "Order" }).focus();
    await page.keyboard.press("Enter");
    await expect(things.getByRole("button", { name: "Order" }).first()).toHaveAttribute("aria-expanded", "true");
    await expect(things).toContainText("Office keeps correct Order");
    await things.getByRole("button", { name: "Question 10:" }).press("Enter");
    await at(page, 10);
  });

  test("on a narrow screen it opens with Show map", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await signIn(page, "alice");
    await openAt(page, "q8", { q6: { teams: [...TEAMS_AND_TOOLS.q6.teams] } });
    await expect(mapPanel(page)).toBeHidden();
    await page.getByRole("button", { name: "Show map" }).click();
    await expect(mapPanel(page)).toBeVisible();
    // The page itself never scrolls sideways.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole("button", { name: "Hide map" }).click();
    await expect(mapPanel(page)).toBeHidden();
  });
});
