import { describe, expect, it } from "vitest";
import { MeetingBotError, parseMeetingLink, VexaClient } from "../src/vexa.js";

describe("meeting links", () => {
  it("turns every form of Zoom link into the guest join link, keeping only the passcode", () => {
    const join = { platform: "zoom", url: "https://zoom.us/j/85142105628?pwd=abc.1", displayLink: "https://zoom.us/j/85142105628" };
    for (const raw of [
      "https://us05web.zoom.us/j/85142105628?pwd=abc.1",
      // The host's own page, copied from the address bar.
      "https://app.zoom.us/wc/85142105628/start?ref_from=launch&ts=1796226463450&fromPWA=1&pwd=abc.1",
      "https://app.zoom.us/wc/85142105628/join?pwd=abc.1",
      "https://app.zoom.us/wc/join/85142105628?pwd=abc.1",
      // A host start link carries the host's sign-in token; it must not be passed on.
      "https://us05web.zoom.us/s/85142105628?pwd=abc.1&zak=HOST-TOKEN",
      "  https://acme.zoom.us/j/85142105628/?pwd=abc.1  ",
    ]) {
      expect(parseMeetingLink(raw), raw).toEqual(join);
    }
    expect(parseMeetingLink("https://zoom.us/j/85142105628").url).toBe("https://zoom.us/j/85142105628");
  });

  it("refuses links without a meeting number, and anything that isn't Zoom or Teams over https", () => {
    for (const raw of ["https://zoom.us/my/galin", "https://zoom.us/profile", "https://zoom.us/wc/85142105628/settings", "http://zoom.us/j/85142105628", "https://zoom.us.evil.com/j/85142105628", "https://example.com/j/85142105628", "not a link"]) {
      expect(() => parseMeetingLink(raw), raw).toThrow(MeetingBotError);
    }
  });

  it("keeps Teams links as they are, without the query string on display", () => {
    const raw = "https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0?context=%7b%7d";
    expect(parseMeetingLink(raw)).toEqual({ platform: "teams", url: raw, displayLink: "https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0" });
  });

  it("turns a Google Meet link into the plain meeting link, dropping the person's own browser settings", () => {
    const meet = { platform: "google_meet", url: "https://meet.google.com/abc-defg-hij", displayLink: "https://meet.google.com/abc-defg-hij" };
    for (const raw of ["https://meet.google.com/abc-defg-hij", "https://meet.google.com/ABC-DEFG-HIJ/?authuser=1", " https://meet.google.com/abc-defg-hij?hs=122&pli=1 "]) {
      expect(parseMeetingLink(raw), raw).toEqual(meet);
    }
    for (const raw of ["https://meet.google.com/", "https://meet.google.com/landing", "https://meet.google.com/lookup/abcdefg", "http://meet.google.com/abc-defg-hij", "https://meet.google.com.evil.com/abc-defg-hij", "https://evil.com/meet.google.com/abc-defg-hij"]) {
      expect(() => parseMeetingLink(raw), raw).toThrow(MeetingBotError);
    }
  });
});

describe("Vexa client", () => {
  const client = (status: number, body: unknown = {}) =>
    new VexaClient({ baseUrl: "http://vexa.test", apiKey: "k", fetch: async () => new Response(JSON.stringify(body), { status }) });

  it("says plainly when the service refuses the platform's key", async () => {
    const err = await client(403, { detail: "Insufficient scope" }).transcript({ platform: "zoom", nativeMeetingId: "1", vexaMeetingId: "1" }).catch((e) => e);
    expect(err).toBeInstanceOf(MeetingBotError);
    expect(err.message).toMatch(/refused the platform's access key/);
    const busy = await client(403, { detail: "concurrent bot limit reached" }).requestBot({ meetingUrl: "https://zoom.us/j/85142105628", botName: "N", language: "bg" }).catch((e) => e);
    expect(busy.code).toBe("busy");
  });

  it("says the signed-in notetaker is busy in another meeting, not already in this one", async () => {
    const detail = "authenticated session 'userdata/bot-identity-1' is in use by active meeting 7 — one stored session runs one bot at a time";
    const err = await client(409, { detail }).requestBot({ meetingUrl: "https://meet.google.com/abc-defg-hij", botName: "N", language: "bg" }).catch((e) => e);
    expect(err.code).toBe("busy");
    expect(err.message).toMatch(/in another meeting/);
    expect((await client(409, { detail: "bot already active" }).requestBot({ meetingUrl: "https://meet.google.com/abc-defg-hij", botName: "N", language: "bg" }).catch((e) => e)).code).toBe("already_in_meeting");
  });

  it("accepts a Google Meet bot", async () => {
    const bot = await client(201, { id: 7, platform: "google_meet", native_meeting_id: "abc-defg-hij", status: "requested" }).requestBot({ meetingUrl: "https://meet.google.com/abc-defg-hij", botName: "N", language: "bg" });
    expect(bot).toEqual({ platform: "google_meet", nativeMeetingId: "abc-defg-hij", vexaMeetingId: "7", status: "requested" });
  });
});

describe("why a bot stopped", () => {
  it("explains known failures in plain words and keeps only the first line of others", async () => {
    const { problemOf } = await import("../src/vexa.js");
    const zoomPage = { last_error: { reason: "TimeoutError: page.waitForSelector: Timeout 30000ms exceeded.\nCall log:\n - waiting for locator('#input-for-name, #inputname')", exit_code: 1 } };
    expect(problemOf(zoomPage)).toMatch(/^The notetaker couldn't find Zoom's join page/);
    expect(problemOf({ last_error: { reason: "[Zoom Web] zoom_requires_rtms: meeting/account blocks automated browser joins" } })).toMatch(/doesn't let automated notetakers join/);
    expect(problemOf({ error_details: "[Zoom Web] passcode_required: meeting requires a passcode" })).toMatch(/needs a passcode/);
    expect(problemOf({ last_error: { reason: "google_meet_join_refused: Google Meet refused the join on 10 of 10 knocks (403)" } })).toMatch(/^Google Meet refused/);
    const redirected = 'Error: Could not locate join button by any locale-agnostic or English selector after 60000ms (url=https://workspace.google.com/products/meet/?hl=en html.lang=en; visible text buttons: "OK, got it")';
    expect(problemOf({ last_error: { reason: redirected } })).toMatch(/^Google Meet refused/);
    expect(problemOf({ last_error: { reason: "Error: Could not locate authenticated join CTA by any locale-agnostic or English selector after 30000ms" } })).toMatch(/signed out/);
    expect(problemOf({ last_error: { reason: "admission rejected: host_denial" } })).toMatch(/declined the notetaker/);
    expect(problemOf({ failure_reason: "Error: Meeting has ended\nCall log: x" })).toBe("Meeting has ended");
    expect(problemOf({})).toBeNull();
  });
});
