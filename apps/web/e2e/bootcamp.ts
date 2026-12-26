/** What the Bootcamp end-to-end tests share. */
import { expect, type Page } from "@playwright/test";
import type { AnyAnswerValue, BootcampDetail, QuestionId } from "@platform/contracts";
import { api, unique } from "./helpers";

export const PHONE_WIDTHS = [320, 360, 375, 390, 412];

/** Compares the page with the window at each phone width. All that don't fit are reported, not only the first. */
export async function fits(page: Page, where: string) {
  for (const width of PHONE_WIDTHS) {
    await page.setViewportSize({ width, height: 844 });
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect.soft(over, `${where} at ${width} px`).toBe(0);
  }
}

/** The bootcamp as the API returns it. */
export const detailOf = (page: Page, id: string) => api<BootcampDetail>(page, "GET", `/api/bootcamps/${id}`);

/** Saves answers through the API and opens a question. */
export async function openAt(page: Page, position: string, answers: Partial<Record<QuestionId, AnyAnswerValue>>, opts: { name?: string; language?: string } = {}) {
  const { bootcamp } = await api<BootcampDetail>(page, "POST", "/api/bootcamps", { name: opts.name ?? unique("Orchard Bakery"), language: opts.language ?? "en" });
  let { revision } = bootcamp;
  for (const [id, value] of Object.entries(answers)) {
    ({ bootcamp: { revision } } = await api<BootcampDetail>(page, "PUT", `/api/bootcamps/${bootcamp.id}/answers/${id}`, { revision, state: "answered", value }));
  }
  await api(page, "PATCH", `/api/bootcamps/${bootcamp.id}`, { position });
  await page.goto(`/bootcamp/${bootcamp.id}?tab=interview`);
  return bootcamp.id;
}
