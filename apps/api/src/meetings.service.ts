import { randomUUID } from "node:crypto";
import { openAsBlob } from "node:fs";
import { copyFile, mkdir, readFile, rename, stat, unlink } from "node:fs/promises";
import { extname, join } from "node:path";
import {
  MeetingDetailsSchema,
  MeetingStatusSchema,
  TERMINAL_MEETING_STATUSES,
  type InviteMeetingBotRequest,
  type MeetingDetail,
  type MeetingDetails,
  type MeetingProtocol,
  type MeetingStatus,
  type MeetingView,
  type TranscriptSegment,
  type UpdateMeetingProtocolRequest,
  type UpdateMeetingRequest,
} from "@platform/contracts";
import { MeetingBotError, parseMeetingLink, problemOf, type MeetingPlatform, type TranscriberClient, type TranscriptionJob, type VexaClient } from "@platform/connectors";
import type { ModelGateway } from "@platform/ai";
import type { MeetingCaptureRow, Repositories } from "@platform/database";
import { NotFoundOrForbiddenError, type TrustedContext } from "@platform/security";
import { protocolDocx } from "./meeting-docx.js";
import { clock, LABEL_TEXT, MeetingProtocolError, transcriptTurns, writeMeetingProtocol } from "./meeting-protocol.js";
import { parseTranscript } from "./meeting-transcript.js";

const isTerminal = (s: string) => TERMINAL_MEETING_STATUSES.includes(s as MeetingStatus);

const progressOf = (job: TranscriptionJob): MeetingView["progress"] => ({
  estimateSeconds: job.estimateSeconds,
  queuePosition: job.status === "queued" ? job.position : null,
});

const PLATFORM_NAMES: Record<Exclude<MeetingView["platform"], "upload" | "transcript">, string> = { zoom: "Zoom", teams: "Microsoft Teams", google_meet: "Google Meet" };

/** How a numbered voice of an uploaded recording is named in the transcript (the recording's language). */
const VOICE = { bg: "Говорител", en: "Speaker", auto: "Speaker" } as const;

/** A file name as a person may see it again: no folders, no control characters, at most 200 characters. */
export function recordingName(raw: string | undefined): string {
  let name = raw ?? "";
  try {
    name = decodeURIComponent(name);
  } catch {
    // Not encoded: used as it is.
  }
  name = name.split(/[\\/]/).pop()!.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 200);
  return name || "recording";
}

/** The extension a kept recording is saved with (so it is played back as what it is), or none. */
const extensionOf = (fileName: string) => {
  const ext = extname(fileName).toLowerCase();
  return /^\.[a-z0-9]{1,5}$/.test(ext) ? ext : "";
};

const detailsOf = (row: MeetingCaptureRow): MeetingDetails => MeetingDetailsSchema.parse(row.details ?? {});

const LABELS = {
  en: {
    title: "Meeting minutes",
    of: "of the",
    transcriptTitle: "Meeting transcript",
    platform: "Platform",
    meeting: "Meeting",
    invited: "Invited",
    uploadedRecording: "Uploaded recording",
    addedTranscript: "Added transcript",
    recording: "Recording",
    file: "File",
    uploaded: "Uploaded",
    added: "Added",
    ended: "Ended",
    participants: "Present at the meeting",
    tasks: "Progress on tasks",
    columns: ["No.", "Tasks", "Owner", "Deadline"],
    questions: "Open questions",
    preparedBy: "Prepared by",
    approvedBy: "Approved by",
    approved: "Approved",
    transcript: "Transcript",
    unknown: "Unknown speaker",
    draft: "Written by the model from the transcript; check it before you share it.",
    edited: "Written by the model from the transcript and reviewed by a person.",
  },
  bg: {
    title: "ПРОТОКОЛ",
    of: "от",
    transcriptTitle: "Стенограма на срещата",
    platform: "Платформа",
    meeting: "Среща",
    invited: "Поканен",
    uploadedRecording: "Качен запис",
    addedTranscript: "Добавена стенограма",
    recording: "Запис",
    file: "Файл",
    uploaded: "Качен",
    added: "Добавена",
    ended: "Приключила",
    participants: "В настоящата среща взеха участие",
    tasks: "Отчитане изпълнението на задачите",
    columns: ["№", "Задачи", "Отговорник", "Срок за изпълнение"],
    questions: "Отворени въпроси",
    preparedBy: "Изготвил",
    approvedBy: "Утвърдил",
    approved: "Утвърден",
    transcript: "Стенограма",
    unknown: "Неразпознат говорещ",
    draft: "Написано от модела по стенограмата; прегледайте го, преди да го споделите.",
    edited: "Написано от модела по стенограмата и прегледано от човек.",
  },
} as const;

const cellText = (v: string) => v.replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ");

/**
 * The protocol as Markdown, in the company's format (title block, numbered points with their
 * labelled items, the tasks table, signatures), then the transcript with the names people gave
 * the voices. Without a protocol, the transcript alone.
 */
export function transcriptMarkdown(
  meeting: MeetingView,
  segments: TranscriptSegment[],
  protocol: MeetingProtocol | null = null,
  lang: "en" | "bg" = "en",
  extra: { details?: MeetingDetails; speakerNames?: Record<string, string> } = {},
): string {
  const L = LABELS[lang];
  const at = (s: number | null) => (s == null ? "" : ` _(${clock(s)})_`);
  const upload = meeting.platform === "upload";
  const added = meeting.platform === "transcript";
  const timed = segments.some((s) => s.end > 0);
  const out: string[] = [];
  if (protocol) {
    out.push(`# ${L.title}`, "", `${L.of} ${[protocol.meetingType, protocol.date, protocol.time].filter(Boolean).join(", ")}`.trim(), "");
    if (!meeting.approvedAt) out.push(`> ${protocol.editedAt ? L.edited : L.draft}`, "");
    out.push(`**${L.participants}:** ${protocol.participants.join(", ") || "—"}`, "");
    protocol.points.forEach((p, i) => {
      out.push(`## ${i + 1}. ${p.title}`, "");
      if (p.summary) out.push(p.summary, "");
      for (const it of p.items) out.push(`- **${LABEL_TEXT[it.label][lang]}:** ${it.text}${at(it.at)}`);
      if (p.items.length) out.push("");
    });
    out.push(`## ${protocol.points.length + 1}. ${L.tasks}`, "", `| ${L.columns.join(" | ")} |`, `|---|---|---|---|`);
    protocol.tasks.forEach((t, i) => out.push(`| ${i + 1} | ${cellText(t.task)} | ${cellText(t.owner) || "—"} | ${cellText(t.deadline) || "—"} |`));
    out.push("");
    const open = protocol.questions.filter((q) => q.status === "open");
    if (open.length) out.push(`## ${L.questions}`, "", ...open.map((q) => `- ${q.point ? `(${q.point}) ` : ""}${q.question}`), "");
    const d = extra.details;
    out.push(`${L.preparedBy}: ${d?.secretary || "……………………"}  `, `${L.approvedBy}: ${d?.approver || "……………………"}`);
    if (meeting.approvedAt) out.push("", `_${L.approved}: ${meeting.approvedAt.slice(0, 10)}_`);
    out.push("", "---", "", `## ${L.transcript}`, "");
  } else {
    out.push(`# ${L.transcriptTitle}`, "");
  }
  out.push(
    `- ${L.platform}: ${meeting.platform === "upload" ? L.uploadedRecording : meeting.platform === "transcript" ? L.addedTranscript : PLATFORM_NAMES[meeting.platform]}`,
    `- ${upload ? L.recording : added ? L.file : L.meeting}: ${meeting.meetingLink}`,
    `- ${upload ? L.uploaded : added ? L.added : L.invited}: ${meeting.createdAt}`,
  );
  if (meeting.endedAt) out.push(`- ${L.ended}: ${meeting.endedAt}`);
  out.push("");
  const names = extra.speakerNames ?? {};
  for (const t of transcriptTurns(segments, L.unknown)) out.push(`**${timed ? `[${clock(t.start)}] ` : ""}${names[t.speaker]?.trim() || t.speaker}:** ${t.text}`, "");
  return out.join("\n");
}

/** Lines that arrive after the bot leaves are kept: the transcript is copied this long after the meeting ends. */
const SETTLE_MS = 10_000;
/** A protocol still "being written" after this long was lost (the server restarted); it can be written again. */
const STALE_PROTOCOL_MS = 10 * 60_000;

/** The most lines kept from an added transcript (a day-long meeting has a few thousand). */
const MAX_IMPORTED_LINES = 20_000;

const locked = () => new MeetingBotError("protocol_locked", "The protocol is approved. Unlock it to make changes.");

/**
 * Meetings to transcribe and keep minutes of: a recording uploaded or recorded in the browser
 * after the meeting (the platform's transcriber service), or the notetaker bot sent into a live
 * meeting (Vexa). Once the transcript is ready, the platform's model writes the protocol in the
 * company's format; people correct it, answer the model's questions and approve it, which locks
 * it. The person who uploads the recording or invites the bot owns the record; anyone else gets
 * "not found".
 */
export class MeetingCaptureService {
  constructor(
    private readonly deps: {
      repos: Repositories;
      /** The notetaker bot, when configured. */
      vexa?: VexaClient;
      /** Uploaded recordings, when configured. */
      transcriber?: TranscriberClient;
      /** The largest recording a person may upload. */
      maxUploadBytes?: number;
      /** Uploaded recordings are kept here until their meeting is deleted; unset: not kept. */
      recordingsDir?: string;
      /** The company logo printed on protocols. */
      protocolLogo?: string;
      /** A new meeting's type and approver, until people change them. */
      defaults?: { meetingType: string; approver: string };
      /** Google Meet's own notetaker service (signed-in bots), when configured; else `vexa`. */
      meetVexa?: VexaClient;
      botName: string;
      /** Writes the protocol; the platform's configured model. */
      model: ModelGateway;
      settleMs?: number;
    },
  ) {}

  private toView(r: MeetingCaptureRow): MeetingView {
    return {
      id: r.id,
      platform: r.platform,
      meetingLink: r.meetingLink,
      language: r.language,
      botName: r.botName,
      status: MeetingStatusSchema.parse(r.status),
      createdAt: r.createdAt.toISOString(),
      endedAt: r.endedAt?.toISOString() ?? null,
      // Saved before a failure had plain words, or saved as the service said it: shown in plain words.
      error: r.error ? problemOf({ last_error: r.error }) : null,
      protocolStatus: r.protocolStatus,
      hasRecording: !!this.recordingPath(r),
      durationSeconds: r.durationSeconds ?? null,
      approvedAt: r.approvedAt?.toISOString() ?? null,
      title: detailsOf(r).meetingType || null,
      openQuestions: r.protocolStatus === "ready" ? (r.protocol?.questions.filter((q) => q.status === "open").length ?? 0) : 0,
    };
  }

  private recordingPath(r: MeetingCaptureRow): string | undefined {
    return r.recordingFile && this.deps.recordingsDir ? join(this.deps.recordingsDir, r.recordingFile) : undefined;
  }

  /** The notetaker service that handles meetings on this platform; none when the bot is turned off. */
  private vexaFor(platform: MeetingView["platform"]): VexaClient | undefined {
    return platform === "google_meet" ? (this.deps.meetVexa ?? this.deps.vexa) : this.deps.vexa;
  }

  /** Recordings can be uploaded: the largest size accepted, in bytes; undefined when uploads are off. */
  get uploadLimit(): number | undefined {
    return this.deps.transcriber ? (this.deps.maxUploadBytes ?? 1024 * 1024 * 1024) : undefined;
  }

  /** The company logo for protocols, when one is configured and readable. */
  async logo(): Promise<{ data: Buffer; type: string } | undefined> {
    if (!this.deps.protocolLogo) return undefined;
    const data = await readFile(this.deps.protocolLogo).catch(() => undefined);
    if (!data) return undefined;
    return { data, type: data[0] === 0x89 ? "image/png" : "image/jpeg" };
  }

  /**
   * Hands an uploaded recording (a file on disk, `path`) to the transcriber, which checks it is
   * sound and queues it. With a recordings folder, the file is moved there and kept until the
   * meeting is deleted; otherwise the caller deletes it. Recordings are transcribed as Bulgarian.
   */
  async upload(ctx: TrustedContext, input: { fileName: string; path: string; bytes: number }): Promise<MeetingView> {
    const transcriber = this.deps.transcriber;
    if (!transcriber) throw new NotFoundOrForbiddenError();
    const id = randomUUID();
    let job: TranscriptionJob | undefined;
    let kept: string | undefined;
    try {
      job = await transcriber.submit(await openAsBlob(input.path));
      let recordingFile: string | null = null;
      if (this.deps.recordingsDir) {
        recordingFile = `${id}${extensionOf(input.fileName)}`;
        kept = join(this.deps.recordingsDir, recordingFile);
        await mkdir(this.deps.recordingsDir, { recursive: true });
        await rename(input.path, kept).catch(async (err: NodeJS.ErrnoException) => {
          if (err.code !== "EXDEV") throw err;
          await copyFile(input.path, kept!);
        });
      }
      const row = await this.deps.repos.meetings.create({
        id,
        customerId: ctx.customerId,
        principalId: ctx.principalId,
        platform: "upload",
        nativeMeetingId: job.id,
        vexaMeetingId: null,
        meetingLink: input.fileName,
        language: "bg",
        botName: "",
        status: "transcribing",
        details: MeetingDetailsSchema.parse(this.deps.defaults ?? {}),
        recordingFile,
        durationSeconds: job.audioSeconds,
      });
      await this.audit(ctx, "meeting.recording.uploaded", "ok", row.id, { bytes: input.bytes, audioSeconds: job.audioSeconds, kept: !!recordingFile });
      return { ...this.toView(row), progress: progressOf(job) };
    } catch (err) {
      if (job) await transcriber.forget(job.id).catch(() => {});
      if (kept) await unlink(kept).catch(() => {});
      if (err instanceof MeetingBotError) await this.audit(ctx, "meeting.recording.uploaded", "error", undefined, { bytes: input.bytes, reason: err.code });
      throw err;
    }
  }

  /**
   * A transcript people add themselves (pasted, or a .txt/.vtt/.srt file): kept as the meeting's
   * transcript. No recording and no transcriber. The protocol is written when the meeting is first
   * opened, so the details people send right after (date, agenda, participants) are in it.
   */
  async importTranscript(ctx: TrustedContext, input: { fileName: string; text: string }): Promise<MeetingView> {
    const segments = parseTranscript(input.text).slice(0, MAX_IMPORTED_LINES);
    if (!segments.length) throw new MeetingBotError("empty_transcript", "The transcript is empty.");
    const cyrillic = (input.text.match(/[\u0400-\u04FF]/g) ?? []).length;
    const latin = (input.text.match(/[A-Za-z]/g) ?? []).length;
    const row = await this.deps.repos.meetings.create({
      customerId: ctx.customerId,
      principalId: ctx.principalId,
      platform: "transcript",
      nativeMeetingId: "",
      vexaMeetingId: null,
      meetingLink: input.fileName,
      language: latin > cyrillic ? "en" : "bg",
      botName: "",
      status: "completed",
      details: MeetingDetailsSchema.parse(this.deps.defaults ?? {}),
      transcript: segments,
      endedAt: new Date(),
      durationSeconds: segments.some((s) => s.end > 0) ? Math.round(Math.max(...segments.map((s) => s.end))) : null,
    });
    await this.audit(ctx, "meeting.transcript.imported", "ok", row.id, { chars: input.text.length, lines: segments.length, speakers: new Set(segments.map((s) => s.speaker)).size });
    return this.toView(row);
  }

  /** Protocols being written now (tests wait for them). */
  readonly writing = new Set<Promise<void>>();

  async invite(ctx: TrustedContext, req: InviteMeetingBotRequest): Promise<MeetingView> {
    const { repos } = this.deps;
    const link = parseMeetingLink(req.meetingUrl);
    const vexa = this.vexaFor(link.platform);
    if (!vexa) throw new NotFoundOrForbiddenError();
    try {
      const bot = await vexa.requestBot({ meetingUrl: link.url, botName: this.deps.botName, language: req.language });
      const row = await repos.meetings.create({
        customerId: ctx.customerId,
        principalId: ctx.principalId,
        platform: bot.platform,
        nativeMeetingId: bot.nativeMeetingId,
        vexaMeetingId: bot.vexaMeetingId,
        meetingLink: link.displayLink,
        language: req.language,
        botName: this.deps.botName,
        status: bot.status,
        details: MeetingDetailsSchema.parse(this.deps.defaults ?? {}),
      });
      await this.audit(ctx, "meeting.bot.requested", "ok", row.id, { platform: bot.platform });
      return this.toView(row);
    } catch (err) {
      if (err instanceof MeetingBotError) await this.audit(ctx, "meeting.bot.requested", "error", undefined, { platform: link.platform, reason: err.code });
      throw err;
    }
  }

  async list(ctx: TrustedContext): Promise<MeetingView[]> {
    return (await this.deps.repos.meetings.listForOwner(ctx.customerId, ctx.principalId)).map((r) => this.toView(r));
  }

  /**
   * The latest status and transcript. While the meeting runs, the transcript is read from the
   * notetaker; shortly after it ends, the platform copies it into its own record and starts
   * writing the protocol. From then on the notetaker is no longer asked.
   */
  async detail(ctx: TrustedContext, id: string): Promise<MeetingDetail> {
    let row = await this.owned(ctx, id);
    if (row.protocolStatus === "pending" && Date.now() - row.updatedAt.getTime() > STALE_PROTOCOL_MS) {
      row = await this.deps.repos.meetings.update(row.id, { protocolStatus: "failed", protocolError: "Writing the protocol was interrupted. Try again." });
    }
    const kept = row.transcript;
    if (kept) {
      // Kept but no protocol yet (the server stopped in between): write it now.
      if (kept.length && row.protocolStatus === "none" && !row.approvedAt) row = (await this.startProtocol(ctx, row, ["none"])) ?? row;
      return this.detailOf(row, kept);
    }
    if (row.platform === "upload") return this.uploadDetail(ctx, row);

    const vexa = this.vexaFor(row.platform);
    // The bot was turned off after this meeting started: shown as it was last seen.
    if (!vexa) return this.detailOf(row, []);
    const t = await vexa.transcript({ platform: row.platform as MeetingPlatform, nativeMeetingId: row.nativeMeetingId, vexaMeetingId: row.vexaMeetingId });
    // A finished record stays finished.
    const status = isTerminal(row.status) ? (row.status as MeetingStatus) : t.status;
    const error = status === "failed" || status === "needs_help" ? (t.problem ?? row.error) : row.error;
    if (status !== row.status || error !== row.error) {
      row = await this.deps.repos.meetings.update(row.id, {
        status,
        error,
        endedAt: isTerminal(status) ? (t.endTime ? new Date(t.endTime) : new Date()) : null,
      });
    }
    if (!isTerminal(status)) return this.detailOf(row, t.segments);

    // Ended: wait a few seconds for the last lines, then keep the transcript and write the protocol.
    if (Date.now() - row.updatedAt.getTime() < (this.deps.settleMs ?? SETTLE_MS)) {
      const view = this.detailOf(row, t.segments);
      if (t.segments.length) view.meeting.protocolStatus = "pending";
      return view;
    }
    const segments = t.segments.map((s) => ({ ...s, final: true }));
    row = await this.deps.repos.meetings.update(row.id, { transcript: segments });
    await this.audit(ctx, "meeting.transcript.stored", "ok", row.id, { lines: segments.length });
    if (segments.length) row = (await this.startProtocol(ctx, row, ["none"])) ?? row;
    return this.detailOf(row, segments);
  }

  /**
   * An uploaded recording being transcribed: its progress, and once the transcript is ready, the
   * transcript copied into the platform's record (the transcriber then forgets it) and the
   * protocol started.
   */
  private async uploadDetail(ctx: TrustedContext, row: MeetingCaptureRow): Promise<MeetingDetail> {
    const transcriber = this.deps.transcriber;
    if (isTerminal(row.status) || !transcriber) return this.detailOf(row, []);
    const job = await transcriber.job(row.nativeMeetingId);
    if (job && job.status !== "done" && job.status !== "failed") {
      const view = this.detailOf(row, []);
      view.meeting.progress = progressOf(job);
      return view;
    }
    const segments: TranscriptSegment[] = (job?.result?.segments ?? []).map((s, i) => ({
      id: `r${i}`,
      speaker: `${VOICE[row.language]} ${s.speaker + 1}`,
      text: s.text,
      start: s.start,
      end: s.end,
      final: true,
    }));
    const again = row.recordingFile ? "Transcribe it again." : "Upload the recording again.";
    const error = !job
      ? `The transcription was interrupted: the transcription service restarted. ${again}`
      : job.status === "failed"
        ? (job.error ?? "The recording couldn't be transcribed.")
        : segments.length
          ? null
          : "No speech was found in the recording.";
    row = await this.deps.repos.meetings.update(row.id, {
      status: error ? "failed" : "completed",
      error,
      endedAt: new Date(),
      ...(job?.result?.audioSeconds ? { durationSeconds: job.result.audioSeconds } : {}),
      ...(error ? {} : { transcript: segments }),
    });
    if (job) await transcriber.forget(job.id).catch(() => {});
    if (error) {
      await this.audit(ctx, "meeting.recording.transcribed", "error", row.id, { reason: job ? job.status : "lost" });
      return this.detailOf(row, []);
    }
    await this.audit(ctx, "meeting.recording.transcribed", "ok", row.id, { lines: segments.length, speakers: job?.result?.speakers, audioSeconds: job?.result?.audioSeconds });
    row = (await this.startProtocol(ctx, row, ["none"])) ?? row;
    return this.detailOf(row, segments);
  }

  /** The meeting's details (type, date, agenda, who signs…) and the names people gave the voices. */
  async update(ctx: TrustedContext, id: string, req: UpdateMeetingRequest): Promise<MeetingDetail> {
    const row = await this.owned(ctx, id);
    if (row.approvedAt) throw locked();
    const speakerNames = { ...(row.speakerNames ?? {}) };
    for (const [voice, name] of Object.entries(req.speakerNames ?? {})) {
      if (name.trim()) speakerNames[voice] = name.trim();
      else delete speakerNames[voice];
    }
    if (Object.keys(speakerNames).length > 50) throw new MeetingBotError("invalid_protocol", "Too many speaker names.");
    const updated = await this.deps.repos.meetings.update(row.id, {
      ...(req.details ? { details: { ...detailsOf(row), ...req.details } } : {}),
      ...(req.speakerNames ? { speakerNames } : {}),
    });
    await this.audit(ctx, "meeting.details.edited", "ok", row.id, { details: !!req.details, speakers: Object.keys(speakerNames).length });
    return this.detailOf(updated, updated.transcript ?? []);
  }

  /** Writes the protocol again from the stored transcript, details and speaker names; corrections are replaced. */
  async regenerateProtocol(ctx: TrustedContext, id: string): Promise<MeetingView> {
    const row = await this.owned(ctx, id);
    if (row.approvedAt) throw locked();
    if (!row.transcript?.length) throw new MeetingBotError("protocol_not_ready", "There is no transcript yet: the protocol is written once the transcript is ready.");
    if (row.protocolStatus === "pending") return this.toView(row);
    return this.toView((await this.startProtocol(ctx, row, ["ready", "failed", "none"])) ?? row);
  }

  /** A person's corrections: the whole protocol as it now reads (points, items, tasks, answered questions). */
  async updateProtocol(ctx: TrustedContext, id: string, req: UpdateMeetingProtocolRequest): Promise<MeetingDetail> {
    const row = await this.owned(ctx, id);
    if (row.approvedAt) throw locked();
    if (row.protocolStatus !== "ready" || !row.protocol) throw new MeetingBotError("protocol_not_ready", "The protocol isn't ready to be changed.");
    const p = req.protocol;
    const ids = [...p.points.flatMap((x) => [x.id, ...x.items.map((i) => i.id)]), ...p.tasks.map((t) => t.id), ...p.questions.map((q) => q.id)];
    if (new Set(ids).size !== ids.length) throw new MeetingBotError("invalid_protocol", "Two parts of the protocol have the same id.");
    const protocol: MeetingProtocol = { ...p, generatedAt: row.protocol.generatedAt, editedAt: new Date().toISOString() };
    const updated = await this.deps.repos.meetings.update(row.id, { protocol });
    await this.audit(ctx, "meeting.protocol.edited", "ok", row.id, { points: p.points.length, tasks: p.tasks.length });
    return this.detailOf(updated, updated.transcript ?? []);
  }

  /** Approves the protocol, which locks it; every question the model asked must be answered or dismissed first. */
  async approve(ctx: TrustedContext, id: string): Promise<MeetingDetail> {
    const row = await this.owned(ctx, id);
    if (row.approvedAt) return this.detailOf(row, row.transcript ?? []);
    if (row.protocolStatus !== "ready" || !row.protocol) throw new MeetingBotError("protocol_not_ready", "There is no protocol to approve yet.");
    const open = row.protocol.questions.filter((q) => q.status === "open").length;
    if (open) throw new MeetingBotError("open_questions", `Answer or dismiss the ${open === 1 ? "open question" : `${open} open questions`} before you approve the protocol.`);
    const updated = await this.deps.repos.meetings.update(row.id, { approvedAt: new Date(), approvedBy: ctx.principalId });
    await this.audit(ctx, "meeting.protocol.approved", "ok", row.id);
    return this.detailOf(updated, updated.transcript ?? []);
  }

  /** Unlocks an approved protocol for changes. */
  async unapprove(ctx: TrustedContext, id: string): Promise<MeetingDetail> {
    const row = await this.owned(ctx, id);
    if (!row.approvedAt) return this.detailOf(row, row.transcript ?? []);
    const updated = await this.deps.repos.meetings.update(row.id, { approvedAt: null, approvedBy: null });
    await this.audit(ctx, "meeting.protocol.unapproved", "ok", row.id);
    return this.detailOf(updated, updated.transcript ?? []);
  }

  /**
   * Transcribes the kept recording again (after the transcriber improved, or a failure): the
   * transcript and the protocol are replaced; the details and speaker names stay.
   */
  async retranscribe(ctx: TrustedContext, id: string): Promise<MeetingView> {
    const row = await this.owned(ctx, id);
    const path = this.recordingPath(row);
    const transcriber = this.deps.transcriber;
    if (!path || !transcriber || !(await stat(path).catch(() => undefined))) throw new MeetingBotError("no_recording", "The recording of this meeting wasn't kept, so it can't be transcribed again.");
    if (row.approvedAt) throw locked();
    if (!isTerminal(row.status)) return this.toView(row);
    if (row.protocolStatus === "pending") throw new MeetingBotError("protocol_not_ready", "The protocol is being written. Try again when it is ready.");
    const job = await transcriber.submit(await openAsBlob(path));
    const updated = await this.deps.repos.meetings.update(row.id, {
      nativeMeetingId: job.id,
      status: "transcribing",
      error: null,
      endedAt: null,
      transcript: null,
      protocol: null,
      protocolStatus: "none",
      protocolError: null,
    });
    await this.audit(ctx, "meeting.recording.retranscribed", "ok", row.id, { audioSeconds: job.audioSeconds });
    return { ...this.toView(updated), progress: progressOf(job) };
  }

  /** The kept recording, for playback. */
  async recording(ctx: TrustedContext, id: string): Promise<string> {
    const path = this.recordingPath(await this.owned(ctx, id));
    if (!path || !(await stat(path).catch(() => undefined))) throw new MeetingBotError("no_recording", "The recording of this meeting wasn't kept.");
    return path;
  }

  /**
   * Deletes the meeting: its transcript, protocol and kept recording. A transcription still
   * running is cancelled and a bot still in the meeting is asked to leave.
   */
  async remove(ctx: TrustedContext, id: string): Promise<void> {
    const row = await this.owned(ctx, id);
    if (!isTerminal(row.status)) {
      if (row.platform === "upload") await this.deps.transcriber?.forget(row.nativeMeetingId).catch(() => {});
      else await this.vexaFor(row.platform)?.stopBot(row.platform as MeetingPlatform, row.nativeMeetingId).catch(() => {});
    }
    const path = this.recordingPath(row);
    if (path) await unlink(path).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== "ENOENT") throw err;
    });
    await this.deps.repos.meetings.deleteForOwner(ctx.customerId, ctx.principalId, row.id);
    await this.audit(ctx, "meeting.deleted", "ok", row.id, { platform: row.platform, recording: !!path });
  }

  private detailOf(row: MeetingCaptureRow, segments: TranscriptSegment[]): MeetingDetail {
    return {
      meeting: this.toView(row),
      details: detailsOf(row),
      speakerNames: row.speakerNames ?? {},
      segments,
      protocol: row.protocolStatus === "ready" ? (row.protocol ?? null) : null,
      protocolError: row.protocolStatus === "failed" ? row.protocolError : null,
    };
  }

  /** Claims the protocol (only one writer per meeting, never once approved) and writes it in the background. */
  private async startProtocol(ctx: TrustedContext, row: MeetingCaptureRow, from: ("none" | "failed" | "ready")[]): Promise<MeetingCaptureRow | undefined> {
    const claimed = await this.deps.repos.meetings.claimProtocol(row.id, from);
    if (!claimed) return undefined;
    const job = this.writeProtocol(ctx, claimed).finally(() => this.writing.delete(job));
    this.writing.add(job);
    return claimed;
  }

  private async writeProtocol(ctx: TrustedContext, row: MeetingCaptureRow): Promise<void> {
    const started = Date.now();
    try {
      const protocol = await writeMeetingProtocol({
        model: this.deps.model,
        segments: row.transcript ?? [],
        details: detailsOf(row),
        speakerNames: row.speakerNames ?? {},
        language: row.language,
      });
      await this.deps.repos.meetings.update(row.id, { protocol, protocolStatus: "ready", protocolError: null });
      await this.audit(ctx, "meeting.protocol.generated", "ok", row.id, {
        model: this.deps.model.descriptor.name,
        ms: Date.now() - started,
        points: protocol.points.length,
        tasks: protocol.tasks.length,
        questions: protocol.questions.length,
      });
    } catch (err) {
      const message = err instanceof MeetingProtocolError ? err.message : "The protocol couldn't be written. Try again.";
      await this.deps.repos.meetings.update(row.id, { protocolStatus: "failed", protocolError: message }).catch(() => {});
      await this.audit(ctx, "meeting.protocol.generated", "error", row.id, { model: this.deps.model.descriptor.name, ms: Date.now() - started });
    }
  }

  async stop(ctx: TrustedContext, id: string): Promise<MeetingView> {
    const row = await this.owned(ctx, id);
    if (isTerminal(row.status)) return this.toView(row);
    if (row.platform === "upload") {
      // Cancels the transcription; the transcriber deletes its copy of the recording.
      await this.deps.transcriber?.forget(row.nativeMeetingId);
      await this.audit(ctx, "meeting.recording.cancelled", "ok", row.id);
      return this.toView(await this.deps.repos.meetings.update(row.id, { status: "failed", error: "You stopped the transcription.", endedAt: new Date() }));
    }
    const vexa = this.vexaFor(row.platform);
    if (!vexa) throw new NotFoundOrForbiddenError();
    await vexa.stopBot(row.platform as MeetingPlatform, row.nativeMeetingId);
    await this.audit(ctx, "meeting.bot.stopped", "ok", row.id);
    return this.toView(await this.deps.repos.meetings.update(row.id, { status: "stopping" }));
  }

  private fileStem(meeting: MeetingView, protocol: MeetingProtocol | null) {
    return `${protocol ? "protocol" : "transcript"}-${meeting.createdAt.slice(0, 10)}`;
  }

  async markdown(ctx: TrustedContext, id: string, lang: "en" | "bg" = "en"): Promise<{ filename: string; text: string }> {
    const { meeting, segments, protocol, details, speakerNames } = await this.detail(ctx, id);
    await this.audit(ctx, "meeting.transcript.downloaded", "ok", meeting.id);
    return { filename: `${this.fileStem(meeting, protocol)}.md`, text: transcriptMarkdown(meeting, segments, protocol, lang, { details, speakerNames }) };
  }

  /** The protocol as a Word document in the company's format. */
  async docx(ctx: TrustedContext, id: string): Promise<{ filename: string; data: Buffer }> {
    const { meeting, protocol, details } = await this.detail(ctx, id);
    if (!protocol) throw new MeetingBotError("protocol_not_ready", "There is no protocol to download yet.");
    const data = await protocolDocx({ protocol, details, lang: meeting.language === "en" ? "en" : "bg", logo: (await this.logo())?.data });
    await this.audit(ctx, "meeting.protocol.downloaded", "ok", meeting.id, { format: "docx" });
    return { filename: `${this.fileStem(meeting, protocol)}.docx`, data };
  }

  private async owned(ctx: TrustedContext, id: string): Promise<MeetingCaptureRow> {
    const row = await this.deps.repos.meetings.getForOwner(ctx.customerId, ctx.principalId, id);
    if (!row) throw new NotFoundOrForbiddenError();
    return row;
  }

  /** Metadata only: never the link, passcode, names or transcript text. */
  private audit(ctx: TrustedContext, action: string, outcome: "ok" | "error", resourceId?: string, detail?: Record<string, unknown>) {
    return this.deps.repos.audit
      .write({ customerId: ctx.customerId, principalId: ctx.principalId, requestId: ctx.requestId, action, resourceType: "meeting", resourceId, outcome, detail })
      .catch(() => {});
  }
}
