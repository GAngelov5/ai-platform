/** What the Bootcamp end-to-end tests share. */
import type { Page } from "@playwright/test";
import type { AnyAnswerValue, BootcampDetail, QuestionId } from "@platform/contracts";
import { api, unique } from "./helpers";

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
