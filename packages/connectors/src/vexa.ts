/**
 * Meeting notetaker: a client of a Vexa instance (self-hosted, Apache-2.0), which
 * sends a bot into a Zoom, Teams or Google Meet meeting and transcribes it. The platform holds the
 * one Vexa API key; people never see it. Which meetings a person may see is decided
 * by the platform's own records (owner = the person who invited the bot), not by Vexa.
 */
import type { MeetingStatus, TranscriptSegment } from "@platform/contracts";

export type MeetingPlatform = "zoom" | "teams" | "google_meet";

export type MeetingBotErrorCode =
  | "invalid_link"
  | "already_in_meeting"
  | "busy"
  | "not_found"
  | "unavailable"
  | "protocol_not_ready"
  | "invalid_protocol"
  | "protocol_locked"
  | "open_questions"
  | "no_recording"
  // Uploaded recordings (the transcriber service).
  | "too_large"
  | "not_audio"
  | "too_long"
  | "transcriber_unavailable"
  // Added transcripts.
  | "empty_transcript"
  // Agenda files.
  | "unsupported_file"
  | "agenda_not_read";

/** A failure the user can act on; `message` is safe to show. */
export class MeetingBotError extends Error {
  constructor(
    readonly code: MeetingBotErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "MeetingBotError";
  }
}

const ZOOM_HOST = /^(?:[a-z0-9-]+\.)*zoom\.(?:us|com)$/;
const TEAMS_HOSTS = new Set(["teams.microsoft.com", "teams.live.com", "teams.cloud.microsoft"]);
const MEET_HOST = "meet.google.com";
/** A Google Meet meeting code: abc-defg-hij. */
const MEET_CODE = /^\/([a-z]{3}-[a-z]{4}-[a-z]{3})\/?$/i;

/** The meeting number in any form of Zoom link people paste: join, web client, or the host's start link. */
const ZOOM_MEETING_NUMBER = [/^\/j\/(\d{9,12})\/?$/, /^\/wc\/(\d{9,12})\/(?:join|start)\/?$/, /^\/wc\/join\/(\d{9,12})\/?$/, /^\/s\/(\d{9,12})\/?$/];

/**
 * Accepts only https Zoom, Teams and Google Meet join links. Returns the platform, the link to send
 * to the bot (with its passcode), and a display form without the query string.
 *
 * A Zoom link becomes the plain join link `https://zoom.us/j/<number>?pwd=<passcode>`
 * whatever form was pasted: the bot needs the guest join page, and the host's own
 * "start" link (from the browser's address bar) opens a page the bot can't use and may
 * carry the host's sign-in token, which must never be passed on.
 *
 * A Google Meet link becomes `https://meet.google.com/<code>`: anything after the code
 * (`?authuser=1`, `?hs=…`) belongs to the person's own browser, not to the meeting.
 */
export function parseMeetingLink(raw: string): { platform: MeetingPlatform; url: string; displayLink: string } {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new MeetingBotError("invalid_link", "That isn't a link. Paste the Zoom, Teams or Google Meet join link from the invitation.");
  }
  const host = u.hostname.toLowerCase();
  const platform: MeetingPlatform | undefined = ZOOM_HOST.test(host) ? "zoom" : TEAMS_HOSTS.has(host) ? "teams" : host === MEET_HOST ? "google_meet" : undefined;
  if (u.protocol !== "https:" || !platform || u.username || u.password || u.port) {
    throw new MeetingBotError("invalid_link", "Only Zoom, Microsoft Teams and Google Meet meeting links are supported.");
  }
  if (platform === "google_meet") {
    const code = MEET_CODE.exec(u.pathname)?.[1]?.toLowerCase();
    if (!code) {
      throw new MeetingBotError("invalid_link", "This Google Meet link has no meeting code. Use the meeting link from the invitation; it looks like meet.google.com/abc-defg-hij.");
    }
    const link = `https://${MEET_HOST}/${code}`;
    return { platform, url: link, displayLink: link };
  }
  if (platform === "zoom") {
    const number = ZOOM_MEETING_NUMBER.map((re) => re.exec(u.pathname)?.[1]).find(Boolean);
    if (!number) {
      throw new MeetingBotError("invalid_link", "This Zoom link has no meeting number. Use the invite link (Participants → Invite → Copy invite link); it contains /j/ and the number.");
    }
    const join = new URL(`https://zoom.us/j/${number}`);
    const pwd = u.searchParams.get("pwd");
    if (pwd) join.searchParams.set("pwd", pwd);
    return { platform, url: join.toString(), displayLink: `https://zoom.us/j/${number}` };
  }
  return { platform, url: u.toString(), displayLink: `${u.origin}${u.pathname}` };
}

export interface VexaClientOptions {
  baseUrl: string;
  apiKey: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export interface BotRequested {
  platform: MeetingPlatform;
  nativeMeetingId: string;
  vexaMeetingId: string | null;
  status: MeetingStatus;
}

export interface MeetingTranscript {
  status: MeetingStatus;
  startTime: string | null;
  endTime: string | null;
  segments: TranscriptSegment[];
  /** A short reason when the bot failed or needs help, if Vexa gave one. */
  problem: string | null;
}

const KNOWN_STATUSES = new Set<MeetingStatus>(["requested", "joining", "awaiting_admission", "needs_help", "active", "stopping", "completed", "failed"]);
const toStatus = (s: unknown): MeetingStatus => (KNOWN_STATUSES.has(s as MeetingStatus) ? (s as MeetingStatus) : "requested");

interface VexaSegment {
  segment_id?: string;
  speaker?: string | null;
  text?: string;
  start?: number;
  end?: number;
  completed?: boolean;
}

/** Confirmed segments replace their drafts; result is in time order. Exported for tests. */
export function normalizeSegments(raw: VexaSegment[] = []): TranscriptSegment[] {
  const byId = new Map<string, TranscriptSegment>();
  for (const s of raw) {
    const text = (s.text ?? "").trim();
    if (!text) continue;
    const id = s.segment_id ?? `${s.start ?? 0}:${s.speaker ?? ""}`;
    const seg: TranscriptSegment = { id, speaker: s.speaker?.trim() || null, text, start: s.start ?? 0, end: s.end ?? s.start ?? 0, final: s.completed !== false };
    const prev = byId.get(id);
    if (!prev || seg.final || !prev.final) byId.set(id, seg);
  }
  return [...byId.values()].sort((a, b) => a.start - b.start);
}

/** Why the bot stopped, in words the person who invited it can act on. Exported for tests. */
export function problemOf(data: Record<string, unknown> | undefined): string | null {
  const d = (data ?? {}) as Record<string, unknown>;
  const v = d.last_error ?? d.error_details ?? d.failure_reason;
  if (!v) return null;
  const o = typeof v === "object" ? (v as Record<string, unknown>) : {};
  const raw = typeof v === "string" ? v : [o.reason, o.error_details, o.message].find((x) => typeof x === "string") ?? JSON.stringify(v);
  const text = String(raw);
  if (/input-for-name|inputname|Your Name/i.test(text)) {
    return "The notetaker couldn't find Zoom's join page. Invite it with the meeting's invite link (Participants → Invite → Copy invite link), and check that the meeting lets guests join from a browser.";
  }
  if (/zoom_requires_rtms/i.test(text)) {
    return "This Zoom meeting doesn't let automated notetakers join from a browser: Zoom asked the notetaker to sign in and prove it isn't a bot. The host's Zoom account or meeting settings decide this.";
  }
  // Meet refuses the guest, shows "You can't join this video call", then sends the page to its advert on workspace.google.com.
  if (/google_meet_join_refused|You can't join this video call|EndCause = 72|url=https:\/\/workspace\.google\.com/i.test(text)) {
    return "Google Meet refused to let the notetaker ask to join. The meeting may only allow people signed in to Google or from the host's organisation; the host can change this in the meeting's host controls (Meeting access). Inviting it again sometimes works.";
  }
  // A signed-in notetaker that Google showed as signed out ("Continue as guest").
  if (/auth_session_missing|authenticated join CTA/i.test(text)) {
    return "Google showed the notetaker as signed out, so it couldn't join with its Google account. Invite it again; if this keeps happening, ask your administrator to sign the notetaker's Google account in again.";
  }
  if (/captcha_unsolved/i.test(text)) return "Google Meet asked the notetaker to prove it isn't a bot, so it couldn't join this meeting.";
  if (/host_denial/i.test(text)) return "Someone in the meeting declined the notetaker's request to join.";
  if (/passcode_required/i.test(text)) return "The meeting needs a passcode. Copy the full invite link: it ends with ?pwd=…";
  // The first line, without the browser's call log.
  return text.split(/\n|Call log:/)[0]!.replace(/^Error:\s*/, "").trim().slice(0, 300) || null;
}

/** The service answered but refused the platform's key (missing, revoked, or without the transcript scope). */
const keyRefused = () =>
  new MeetingBotError("unavailable", "The notetaker service refused the platform's access key. Ask your administrator to check VEXA_API_KEY (it needs the bot and transcript scopes).");

export class VexaClient {
  private readonly base: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly opts: VexaClientOptions) {
    this.base = opts.baseUrl.replace(/\/$/, "");
    this.fetchImpl = opts.fetch ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 15000;
  }

  private async call(method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> {
    let res: Response;
    try {
      res = await this.fetchImpl(this.base + path, {
        method,
        headers: { "X-API-Key": this.opts.apiKey, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new MeetingBotError("unavailable", "The notetaker service isn't reachable right now. Try again in a minute.");
    }
    const text = await res.text();
    let json: any;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = undefined;
    }
    return { status: res.status, json };
  }

  /** Sends the bot. The link must already have passed `parseMeetingLink`. */
  async requestBot(input: { meetingUrl: string; botName: string; language: "bg" | "en" | "auto" }): Promise<BotRequested> {
    const r = await this.call("POST", "/bots", {
      meeting_url: input.meetingUrl,
      bot_name: input.botName,
      recording_enabled: true,
      // Omitted: Whisper detects the language per few seconds of speech.
      ...(input.language === "auto" ? {} : { language: input.language }),
    });
    // A signed-in notetaker (one Google account) can be in one meeting at a time.
    if (r.status === 409 && /one stored session runs one bot/i.test(JSON.stringify(r.json ?? ""))) {
      throw new MeetingBotError("busy", "The notetaker is in another meeting right now; it can be in one Google Meet meeting at a time. Stop it there, or try again when that meeting ends.");
    }
    if (r.status === 409) throw new MeetingBotError("already_in_meeting", "The notetaker is already in this meeting.");
    if (r.status === 429 || (r.status === 403 && /concurren|limit/i.test(JSON.stringify(r.json ?? "")))) {
      throw new MeetingBotError("busy", "The notetaker is already in as many meetings as it can join at once. Stop one, or try again later.");
    }
    if (r.status === 401 || r.status === 403) throw keyRefused();
    if (r.status === 422 || r.status === 400) throw new MeetingBotError("invalid_link", "The notetaker couldn't read this meeting link. Copy the join link from the invitation again.");
    if (r.status < 200 || r.status >= 300) throw new MeetingBotError("unavailable", "The notetaker service refused the request. Ask your administrator to check it.");
    const platform = r.json?.platform;
    if (platform !== "zoom" && platform !== "teams" && platform !== "google_meet") throw new MeetingBotError("unavailable", "The notetaker service answered in an unexpected way.");
    return {
      platform,
      nativeMeetingId: String(r.json.native_meeting_id),
      vexaMeetingId: r.json.id != null ? String(r.json.id) : null,
      status: toStatus(r.json.status),
    };
  }

  /**
   * By Vexa's record id when known: the same link invited twice is two records, and the
   * platform/meeting-number route answers with the newest one.
   */
  async transcript(ref: { platform: MeetingPlatform; nativeMeetingId: string; vexaMeetingId?: string | null }): Promise<MeetingTranscript> {
    const path = ref.vexaMeetingId
      ? `/transcripts/by-id/${encodeURIComponent(ref.vexaMeetingId)}`
      : `/transcripts/${ref.platform}/${encodeURIComponent(ref.nativeMeetingId)}`;
    const r = await this.call("GET", path);
    if (r.status === 404) throw new MeetingBotError("not_found", "The notetaker has no record of this meeting.");
    if (r.status === 401 || r.status === 403) throw keyRefused();
    if (r.status < 200 || r.status >= 300) throw new MeetingBotError("unavailable", "The notetaker service isn't answering right now.");
    return {
      status: toStatus(r.json?.status),
      startTime: r.json?.start_time ?? null,
      endTime: r.json?.end_time ?? null,
      segments: normalizeSegments(r.json?.segments),
      problem: problemOf(r.json?.data),
    };
  }

  /** Asks the bot to leave. Leaving an already finished meeting is not an error. */
  async stopBot(platform: MeetingPlatform, nativeMeetingId: string): Promise<void> {
    const r = await this.call("DELETE", `/bots/${platform}/${encodeURIComponent(nativeMeetingId)}`);
    if (r.status === 404 || r.status === 409) return;
    if (r.status < 200 || r.status >= 300) throw new MeetingBotError("unavailable", "The notetaker service didn't accept the stop request. Try again.");
  }
}
