/**
 * Uploaded meeting recordings: a client of the platform's own transcriber service
 * (services/transcriber, Bulgarian speech recognition with bgmasr). The service keeps a
 * recording only until it is transcribed and a transcript only until the platform takes it.
 */
import { MeetingBotError } from "./vexa.js";

export interface TranscriberClientOptions {
  baseUrl: string;
  apiKey: string;
  fetch?: typeof fetch;
  /** For status calls; an upload gets UPLOAD_TIMEOUT_MS. */
  timeoutMs?: number;
}

/** One line of the transcript as the service returns it; speakers are numbered from 0 in order of first speech. */
export interface TranscribedSegment {
  speaker: number;
  start: number;
  end: number;
  text: string;
}

export interface TranscriptionJob {
  id: string;
  status: "queued" | "running" | "done" | "failed";
  /** Place in the queue (1 = next) while queued. */
  position: number | null;
  audioSeconds: number | null;
  /** Rough seconds until the transcript is ready, while queued or running. */
  estimateSeconds: number | null;
  /** Why it failed, in plain words. */
  error: string | null;
  result: { audioSeconds: number; speakers: number; segments: TranscribedSegment[] } | null;
}

const UPLOAD_TIMEOUT_MS = 15 * 60_000;
const UNAVAILABLE = "The transcription service isn't reachable right now. Try again in a few minutes.";

export class TranscriberClient {
  private readonly base: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: TranscriberClientOptions) {
    this.base = opts.baseUrl.replace(/\/$/, "");
    this.fetchImpl = opts.fetch ?? fetch;
  }

  private async call(method: string, path: string, body?: Blob, timeoutMs = this.opts.timeoutMs ?? 15_000): Promise<{ status: number; json: any }> {
    let res: Response;
    try {
      res = await this.fetchImpl(this.base + path, {
        method,
        headers: { authorization: `Bearer ${this.opts.apiKey}`, accept: "application/json", ...(body ? { "content-type": "application/octet-stream" } : {}) },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new MeetingBotError("transcriber_unavailable", UNAVAILABLE);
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

  /** Hands a recording over; it is checked (sound, length) before it is queued. */
  async submit(recording: Blob): Promise<TranscriptionJob> {
    const r = await this.call("POST", "/v1/jobs", recording, UPLOAD_TIMEOUT_MS);
    if (r.status === 202 || r.status === 200) return jobOf(r.json);
    const message = typeof r.json?.message === "string" ? r.json.message : undefined;
    if (r.status === 413) throw new MeetingBotError("too_large", message ?? "The recording is too large.");
    if (r.status === 422 && r.json?.error === "too_long") throw new MeetingBotError("too_long", message ?? "The recording is too long.");
    if (r.status === 422 || r.status === 400) throw new MeetingBotError("not_audio", "The file has no sound that can be read. Upload an audio or video recording of the meeting.");
    throw new MeetingBotError("transcriber_unavailable", UNAVAILABLE);
  }

  /** The job, or null when the service no longer knows it (it restarted, or the job expired). */
  async job(id: string): Promise<TranscriptionJob | null> {
    const r = await this.call("GET", `/v1/jobs/${encodeURIComponent(id)}`);
    if (r.status === 404) return null;
    if (r.status !== 200) throw new MeetingBotError("transcriber_unavailable", UNAVAILABLE);
    return jobOf(r.json);
  }

  /** Cancels a job, or forgets a finished one; a job the service no longer knows is fine. */
  async forget(id: string): Promise<void> {
    const r = await this.call("DELETE", `/v1/jobs/${encodeURIComponent(id)}`);
    if (r.status !== 200 && r.status !== 404) throw new MeetingBotError("transcriber_unavailable", UNAVAILABLE);
  }
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

function jobOf(j: any): TranscriptionJob {
  const status = ["queued", "running", "done", "failed"].includes(j?.status) ? j.status : "failed";
  const result = j?.result && Array.isArray(j.result.segments)
    ? {
        audioSeconds: num(j.result.audio_s) ?? 0,
        speakers: num(j.result.speakers) ?? 0,
        segments: (j.result.segments as any[])
          .filter((s) => typeof s?.text === "string" && s.text.trim())
          .map((s) => ({ speaker: num(s.speaker) ?? 0, start: num(s.start) ?? 0, end: num(s.end) ?? 0, text: String(s.text).trim() })),
      }
    : null;
  return {
    id: String(j?.id ?? ""),
    status,
    position: num(j?.position),
    audioSeconds: num(j?.audio_s),
    estimateSeconds: num(j?.estimate_s),
    error: typeof j?.error === "string" ? j.error : null,
    result,
  };
}
