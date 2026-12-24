import { expect, type Locator, type Page } from "@playwright/test";

/** What the e2e API's fake notetaker and transcriber "heard" (apps/api/test/e2e-server.ts). */
export const TRANSCRIPT = [
  "[00:00:01] Maria: Good morning, let's go through the offer first.",
  "[00:00:05] Ivan: The offer goes out this week, I will send it on Friday.",
  "[00:00:12] Maria: Next, the budget for the second quarter.",
  "[00:00:20] Ivan: We agreed the budget stays as it is.",
  "[00:00:31] Maria: Last point: the trade fair in March. Petar books the stand.",
].join("\n");

/** A pause on a result worth seeing in the video; nothing when not recording (E2E_RECORD=1). */
export const look = async (page: Page, ms = 1000) => {
  if (process.env.E2E_RECORD === "1") await page.waitForTimeout(ms);
};

const csrfOf = async (page: Page) => (await page.context().cookies()).find((c) => c.name === "platform_csrf")?.value ?? "";

/** Signs in as one of the synthetic principals (alice, bob, carol, dana), the way the sign-in page does. */
export async function signIn(page: Page, principalId = "alice") {
  await page.request.get("/api/auth/csrf");
  const res = await page.request.post("/api/auth/dev-login", { data: { principalId }, headers: { "x-csrf-token": await csrfOf(page) } });
  expect(res.status()).toBe(200);
}

/** Calls the API as the signed-in principal. */
export async function api<T = any>(page: Page, method: string, path: string, data?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const res = await page.request.fetch(path, { method, data: data as never, headers: { "x-csrf-token": await csrfOf(page), ...headers } });
  const text = await res.text();
  expect(res.ok(), `${method} ${path}: ${res.status()} ${text}`).toBeTruthy();
  return (text ? JSON.parse(text) : undefined) as T;
}

/** Adds a meeting from a pasted transcript, with a title (meeting type), and waits for its protocol. */
export async function addMeeting(page: Page, title: string, opts: { resolveQuestions?: boolean; approve?: boolean } = {}) {
  const m = await api(page, "POST", "/api/meetings/transcripts", TRANSCRIPT, { "content-type": "text/plain", "x-file-name": encodeURIComponent(`${title}.txt`) });
  await api(page, "PATCH", `/api/meetings/${m.id}`, { details: { meetingType: title, secretary: "Maria Ivanova", approver: "Petar Petrov" } });
  const protocol = await waitForProtocol(page, m.id);
  if (opts.resolveQuestions || opts.approve) {
    const { generatedAt: _g, editedAt: _e, ...body } = protocol;
    await api(page, "PATCH", `/api/meetings/${m.id}/protocol`, { protocol: { ...body, questions: body.questions.map((q: object) => ({ ...q, status: "resolved" })) } });
  }
  if (opts.approve) await api(page, "POST", `/api/meetings/${m.id}/approve`);
  return m.id as string;
}

export async function waitForProtocol(page: Page, id: string) {
  let protocol: any;
  await expect
    .poll(
      async () => {
        protocol = (await api(page, "GET", `/api/meetings/${id}`)).protocol;
        return !!protocol;
      },
      { timeout: 30_000 },
    )
    .toBe(true);
  return protocol;
}

/** A button's label can be read: its text colour is not its background colour. */
export async function expectReadable(locator: Locator) {
  const { color, background } = await locator.evaluate((el) => {
    const s = getComputedStyle(el);
    return { color: s.color, background: s.backgroundColor };
  });
  expect(color, `text ${color} on background ${background}`).not.toBe(background);
}

/** A fresh title, so a test finds its own meeting in alice's list. */
export const unique = (name: string) => `${name} ${Date.now().toString(36)}`;
