import { randomUUID } from "node:crypto";
import { openAsBlob } from "node:fs";
import { copyFile, mkdir, readFile, rename, stat, unlink } from "node:fs/promises";
import { extname, join } from "node:path";
import {
  MeetingDetailsSchema,
  MeetingStatusSchema,
  MeetingProtocolSchema,
  TERMINAL_MEETING_STATUSES,
  type InviteMeetingBotRequest,
  type MeetingDetail,
  type MeetingDetails,
  type MeetingProtocol,
  type MeetingStatus,
  type MeetingView,
  type ParseAgendaRequest,
  type ParseAgendaResponse,
  type TranscriptSegment,
  type UpdateMeetingProtocolRequest,
  type UpdateMeetingRequest,
} from "@platform/contracts";
import { MeetingBotError, parseMeetingLink, problemOf, type MeetingPlatform, type TranscriberClient, type TranscriptionJob, type VexaClient } from "@platform/connectors";
import type { ModelGateway } from "@platform/ai";
import type { MeetingCapturePatch, MeetingCaptureRow, Repositories } from "@platform/database";
import { NotFoundOrForbiddenError, type TrustedContext } from "@platform/security";
import { AgendaFileError, AgendaParseError, agendaText, MAX_AGENDA_CHARS, parseAgenda, stripSecrets } from "./meeting-agenda.js";
import { preparedBy, preparedOn, protocolDocx, protocolWords, roleLines, sofiaDate, timesLine } from "./meeting-docx.js";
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

/** The stored protocol read through its schema, so protocols stored before newer fields existed get their defaults. */
const protocolOf = (row: MeetingCaptureRow): MeetingProtocol | null => {
  if (!row.protocol) return null;
  const parsed = MeetingProtocolSchema.safeParse(row.protocol);
  return parsed.success ? parsed.data : row.protocol;
};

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
    if (meeting.version > 1) out.push(`**${protocolWords(lang).version} ${meeting.version}**`, "");
    if (!meeting.approvedAt) out.push(`> ${protocol.editedAt ? L.edited : L.draft}`, "");
    out.push(`**${L.participants}:** ${protocol.participants.join(", ") || "—"}`, "");
    const roles = extra.details ? roleLines(extra.details, lang) : [];
    if (roles.length) out.push(...roles.map((r, i) => (i < roles.length - 1 ? `${r}  ` : r)), "");
    const times = timesLine(protocol.times, lang);
    if (times) out.push(times, "");
    const W = protocolWords(lang);
    const extraAt = protocol.points.findIndex((p) => p.extra);
    protocol.points.forEach((p, i) => {
      if (i === extraAt) out.push(`### ${W.extra}`, "");
      out.push(`## ${i + 1}. ${p.title}`, "");
      if (p.owners?.length) out.push(`_${W.owners}: ${p.owners.join(", ")}_`, "");
      if (p.summary) out.push(p.summary, "");
      // Tasks are in the table only (an older protocol has them in its points too).
      const items = p.items.filter((it) => it.label !== "task");
      for (const it of items) out.push(`- **${LABEL_TEXT[it.label][lang]}:** ${it.text}${at(it.at)}`);
      if (items.length) out.push("");
    });
    if (protocol.times.end) out.push(`**${W.ended}: ${protocol.times.end}**`, "");
    out.push(`## ${protocol.points.length + 1}. ${L.tasks}`, "", `| ${W.columns.join(" | ")} |`, `|---|---|---|---|`, `| | **${W.newTasks}** | | |`);
    // Tasks only: decisions are in their points.
    protocol.tasks
      .filter((t) => t.kind !== "decision")
      .forEach((t, i) => out.push(`| ${i + 1} | ${cellText(t.task)} | ${cellText(t.owners.join(", ")) || "—"} | ${cellText(t.deadline) || "—"} |`));
    out.push("");
    const open = protocol.questions.filter((q) => q.status === "open");
    if (open.length) out.push(`## ${L.questions}`, "", ...open.map((q) => `- ${q.point ? `(${q.point}) ` : ""}${q.question}`), "");
    const d = extra.details;
    out.push(`${L.preparedBy}: ${(d && preparedBy(d)) || "……………………"}  `, `${L.approvedBy}: ${d?.approver || "……………………"}  `, `${W.date}: ${preparedOn(protocol)}`);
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
      /** The company letterhead across the top of every page of a protocol, instead of the logo. */
      protocolLetterhead?: string;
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
      version: r.version,
      previousVersionId: r.previousVersionId,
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

  /** The company logo (or letterhead) for protocols, when one is configured and readable. */
  async logo(kind: "logo" | "letterhead" = "logo"): Promise<{ data: Buffer; type: string } | undefined> {
    const file = kind === "letterhead" ? this.deps.protocolLetterhead : this.deps.protocolLogo;
    if (!file) return undefined;
    const data = await readFile(file).catch(() => undefined);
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

  /**
   * The person's meetings, newest first. Of each chain of versions only the newest is listed, with
   * the version just before it right underneath (read only, to copy from); older versions are
   * reached through each version's "previous version" link.
   */
  async list(ctx: TrustedContext): Promise<MeetingView[]> {
    const rows = await this.deps.repos.meetings.listForOwner(ctx.customerId, ctx.principalId);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const replaced = new Set(rows.flatMap((r) => (r.previousVersionId ? [r.previousVersionId] : [])));
    return rows.flatMap((r) => {
      if (replaced.has(r.id)) return [];
      const previous = r.previousVersionId ? byId.get(r.previousVersionId) : undefined;
      return previous ? [this.toView(r), this.toView(previous)] : [this.toView(r)];
    });
  }

  /**
   * A new version of an approved protocol: a draft copy (transcript, details, speaker names and
   * protocol) that links back to the version it replaces, which is never written again. The
   * recording isn't shared, so deleting one version can't delete another's recording; the copy
   * can't be transcribed again. A chain never forks: asking on a version that already has a
   * successor returns that draft, or continues from the newest approved version.
   */
  async newVersion(ctx: TrustedContext, id: string): Promise<{ created: boolean; detail: MeetingDetail }> {
    let row = await this.owned(ctx, id);
    if (!row.approvedAt || !protocolOf(row)) throw new MeetingBotError("protocol_not_ready", "Only an approved protocol gets a new version; a draft is changed directly.");
    // Walk to the chain's newest version (each step is approved, or the walk stops at its draft).
    for (let next = await this.deps.repos.meetings.nextVersionOf(ctx.customerId, ctx.principalId, row.id); next; next = await this.deps.repos.meetings.nextVersionOf(ctx.customerId, ctx.principalId, row.id)) {
      if (!next.approvedAt) return { created: false, detail: this.detailOf(next, next.transcript ?? []) };
      row = next;
    }
    const protocol = protocolOf(row);
    if (!protocol) throw new MeetingBotError("protocol_not_ready", "Only an approved protocol gets a new version; a draft is changed directly.");
    const copy = await this.deps.repos.meetings.create({
      customerId: ctx.customerId,
      principalId: ctx.principalId,
      platform: row.platform,
      nativeMeetingId: "",
      vexaMeetingId: null,
      meetingLink: row.meetingLink,
      language: row.language,
      botName: row.botName,
      status: "completed",
      endedAt: row.endedAt,
      transcript: row.transcript,
      details: detailsOf(row),
      speakerNames: row.speakerNames,
      protocol: { ...protocol, editedAt: null },
      protocolStatus: "ready",
      recordingFile: null,
      durationSeconds: row.durationSeconds,
      version: row.version + 1,
      previousVersionId: row.id,
    });
    await this.audit(ctx, "meeting.protocol.versioned", "ok", copy.id, { previous: row.id, version: copy.version });
    return { created: true, detail: this.detailOf(copy, copy.transcript ?? []) };
  }

  /**
   * The latest status and transcript. While the meeting runs, the transcript is read from the
   * notetaker; shortly after it ends, the platform copies it into its own record and starts
   * writing the protocol. From then on the notetaker is no longer asked.
   */
  async detail(ctx: TrustedContext, id: string): Promise<MeetingDetail> {
    const detail = await this.load(ctx, id);
    // Approved rows don't change, so the row read again here is the one the detail came from.
    return detail.meeting.approvedAt ? this.withApprover(ctx, await this.owned(ctx, id), detail) : detail;
  }

  private async load(ctx: TrustedContext, id: string): Promise<MeetingDetail> {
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
    if (row.approvedAt) throw await this.locked(ctx, row);
    const speakerNames = { ...(row.speakerNames ?? {}) };
    for (const [voice, name] of Object.entries(req.speakerNames ?? {})) {
      if (name.trim()) speakerNames[voice] = name.trim();
      else delete speakerNames[voice];
    }
    if (Object.keys(speakerNames).length > 50) throw new MeetingBotError("invalid_protocol", "Too many speaker names.");
    const changes: MeetingCapturePatch = {};
    if (req.details) {
      const details: MeetingDetails = { ...detailsOf(row), ...req.details };
      // Links and passcodes from a pasted invitation are never stored.
      if (req.details.agenda !== undefined) details.agenda = stripSecrets(req.details.agenda);
      changes.details = details;
    }
    if (req.speakerNames) changes.speakerNames = speakerNames;
    const updated = await this.writeDraft(ctx, row, changes);
    await this.audit(ctx, "meeting.details.edited", "ok", row.id, { details: !!req.details, speakers: Object.keys(speakerNames).length });
    return this.detailOf(updated, updated.transcript ?? []);
  }

  /**
   * An agenda file (.doc, .docx or .txt) read into the meeting's agenda text, without links,
   * meeting IDs or passcodes. It replaces the agenda text; the structured agenda stays until
   * people read the new text into it.
   */
  async agendaFile(ctx: TrustedContext, id: string, input: { fileName: string; data: Buffer }): Promise<MeetingDetail> {
    const row = await this.owned(ctx, id);
    if (row.approvedAt) throw await this.locked(ctx, row);
    let raw: string;
    try {
      raw = await agendaText(input.data);
    } catch (error) {
      if (error instanceof AgendaFileError) throw new MeetingBotError("unsupported_file", error.message);
      throw error;
    }
    // Bounded before any pattern runs on it; links and join details rarely double an agenda's length.
    if (raw.length > MAX_AGENDA_CHARS * 2) throw new MeetingBotError("too_large", "The agenda is longer than 20000 characters. Paste the part with the topics.");
    const agenda = stripSecrets(raw);
    if (!agenda) throw new MeetingBotError("unsupported_file", "No text was found in the agenda file. Paste the text instead.");
    if (agenda.length > MAX_AGENDA_CHARS) throw new MeetingBotError("too_large", "The agenda is longer than 20000 characters. Paste the part with the topics.");
    const updated = await this.writeDraft(ctx, row, { details: { ...detailsOf(row), agenda } });
    await this.audit(ctx, "meeting.agenda.uploaded", "ok", row.id, { bytes: input.data.length, chars: agenda.length });
    return this.detailOf(updated, updated.transcript ?? []);
  }

  /**
   * Reads the agenda's text (the given text, or the stored agenda) into a plan for a person to check;
   * nothing is saved. The meeting's own date and time are kept; the agenda's fill them only where
   * the meeting has none. The client saves the checked plan with the details.
   */
  async parseAgenda(ctx: TrustedContext, id: string, req: ParseAgendaRequest): Promise<ParseAgendaResponse> {
    const row = await this.owned(ctx, id);
    if (row.approvedAt) throw await this.locked(ctx, row);
    const details = detailsOf(row);
    let parsed: Awaited<ReturnType<typeof parseAgenda>>;
    try {
      parsed = await parseAgenda({ model: this.deps.model, text: req.text ?? details.agenda });
    } catch (error) {
      await this.audit(ctx, "meeting.agenda.parsed", "error", row.id);
      if (error instanceof AgendaParseError) throw new MeetingBotError("agenda_not_read", error.message);
      throw error;
    }
    await this.audit(ctx, "meeting.agenda.parsed", "ok", row.id, { topics: parsed.plan.topics.length, participants: parsed.plan.participants.length });
    return { agendaPlan: parsed.plan, date: details.date || parsed.date, time: details.time || parsed.time };
  }

  /** Writes the protocol again from the stored transcript, details and speaker names; corrections are replaced. */
  async regenerateProtocol(ctx: TrustedContext, id: string): Promise<MeetingView> {
    const row = await this.owned(ctx, id);
    if (row.approvedAt) throw await this.locked(ctx, row);
    if (!row.transcript?.length) throw new MeetingBotError("protocol_not_ready", "There is no transcript yet: the protocol is written once the transcript is ready.");
    if (row.protocolStatus === "pending") return this.toView(row);
    return this.toView((await this.startProtocol(ctx, row, ["ready", "failed", "none"])) ?? row);
  }

  /** A person's corrections: the whole protocol as it now reads (points, items, tasks, answered questions). */
  async updateProtocol(ctx: TrustedContext, id: string, req: UpdateMeetingProtocolRequest): Promise<MeetingDetail> {
    const row = await this.owned(ctx, id);
    if (row.approvedAt) throw await this.locked(ctx, row);
    if (row.protocolStatus !== "ready" || !row.protocol) throw new MeetingBotError("protocol_not_ready", "The protocol isn't ready to be changed.");
    const p = req.protocol;
    const ids = [...p.points.flatMap((x) => [x.id, ...x.items.map((i) => i.id)]), ...p.tasks.map((t) => t.id), ...p.questions.map((q) => q.id)];
    if (new Set(ids).size !== ids.length) throw new MeetingBotError("invalid_protocol", "Two parts of the protocol have the same id.");
    const protocol: MeetingProtocol = { ...p, generatedAt: row.protocol.generatedAt, editedAt: new Date().toISOString() };
    const updated = await this.writeDraft(ctx, row, { protocol }, "ready");
    await this.audit(ctx, "meeting.protocol.edited", "ok", row.id, { points: p.points.length, tasks: p.tasks.length });
    return this.detailOf(updated, updated.transcript ?? []);
  }

  /**
   * Approves (signs) the protocol, which makes it final: it can't be changed, unlocked or deleted
   * afterwards; a new version is the way to change it. Every question the model asked must be
   * answered or dismissed first.
   */
  async approve(ctx: TrustedContext, id: string): Promise<MeetingDetail> {
    const row = await this.owned(ctx, id);
    if (row.approvedAt) return this.withApprover(ctx, row, this.detailOf(row, row.transcript ?? []));
    if (row.protocolStatus !== "ready" || !row.protocol) throw new MeetingBotError("protocol_not_ready", "There is no protocol to approve yet.");
    const open = row.protocol.questions.filter((q) => q.status === "open").length;
    if (open) throw new MeetingBotError("open_questions", `Answer or dismiss the ${open === 1 ? "open question" : `${open} open questions`} before you approve the protocol.`);
    // Only a ready, unapproved protocol is signed: a regeneration or another approval that got in first wins.
    const updated = await this.deps.repos.meetings.updateDraft(row.id, { approvedAt: new Date(), approvedBy: ctx.principalId }, "ready");
    if (!updated) {
      const now = await this.owned(ctx, id);
      if (now.approvedAt) return this.withApprover(ctx, now, this.detailOf(now, now.transcript ?? []));
      throw new MeetingBotError("protocol_not_ready", "There is no protocol to approve yet.");
    }
    await this.audit(ctx, "meeting.protocol.approved", "ok", row.id);
    return this.withApprover(ctx, updated, this.detailOf(updated, updated.transcript ?? []));
  }

  /** Who approved the protocol, as people know them: their display name, else the "Утвърдил" name of the meeting. */
  private async approverName(ctx: TrustedContext, row: MeetingCaptureRow): Promise<string | null> {
    const principal = row.approvedBy ? await this.deps.repos.principals.get(ctx.customerId, row.approvedBy).catch(() => undefined) : undefined;
    return principal?.displayName || detailsOf(row).approver || null;
  }

  private async withApprover(ctx: TrustedContext, row: MeetingCaptureRow, detail: MeetingDetail): Promise<MeetingDetail> {
    if (row.approvedAt) detail.meeting.approvedByName = await this.approverName(ctx, row);
    return detail;
  }

  /**
   * Why an approved meeting can't be changed (or deleted), in plain words in the meeting's language:
   * who approved it, when, and that a new version is the way to change it.
   */
  private async locked(ctx: TrustedContext, row: MeetingCaptureRow, action: "change" | "delete" = "change"): Promise<MeetingBotError> {
    const name = await this.approverName(ctx, row);
    const on = row.approvedAt ? sofiaDate(row.approvedAt) : "";
    const message =
      row.language === "en"
        ? `${action === "delete" ? "An approved protocol can't be deleted. It" : "The protocol"} was approved on ${on}${name ? ` by ${name}` : ""}${action === "delete" ? "" : " and can't be changed"}. Create a new version to make changes.`
        : `${action === "delete" ? "Утвърден протокол не може да се изтрие. Той е утвърден" : "Протоколът е утвърден"} на ${on}${name ? ` от ${name}` : ""}${action === "delete" ? "" : " и не може да се променя"}. За промени създайте нова версия.`;
    return new MeetingBotError("protocol_locked", message);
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
    if (row.approvedAt) throw await this.locked(ctx, row);
    if (!isTerminal(row.status)) return this.toView(row);
    if (row.protocolStatus === "pending") throw new MeetingBotError("protocol_not_ready", "The protocol is being written. Try again when it is ready.");
    const job = await transcriber.submit(await openAsBlob(path));
    const updated = await this.writeDraft(ctx, row, {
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
   * Deletes a meeting whose protocol isn't approved: its transcript, protocol and kept recording. A
   * transcription still running is cancelled and a bot still in the meeting is asked to leave. An
   * approved (signed) protocol is never deleted.
   */
  async remove(ctx: TrustedContext, id: string): Promise<void> {
    const row = await this.owned(ctx, id);
    if (row.approvedAt) throw await this.locked(ctx, row, "delete");
    // The record goes first and only while unapproved, so an approval that lands meanwhile keeps the recording too.
    if (!(await this.deps.repos.meetings.deleteForOwner(ctx.customerId, ctx.principalId, row.id))) {
      throw await this.locked(ctx, await this.owned(ctx, id), "delete");
    }
    if (!isTerminal(row.status)) {
      if (row.platform === "upload") await this.deps.transcriber?.forget(row.nativeMeetingId).catch(() => {});
      else await this.vexaFor(row.platform)?.stopBot(row.platform as MeetingPlatform, row.nativeMeetingId).catch(() => {});
    }
    const path = this.recordingPath(row);
    if (path) await unlink(path).catch((error: unknown) => {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    });
    await this.audit(ctx, "meeting.deleted", "ok", row.id, { platform: row.platform, recording: !!path });
  }

  private detailOf(row: MeetingCaptureRow, segments: TranscriptSegment[]): MeetingDetail {
    return {
      meeting: this.toView(row),
      details: detailsOf(row),
      speakerNames: row.speakerNames ?? {},
      segments,
      protocol: row.protocolStatus === "ready" ? protocolOf(row) : null,
      protocolError: row.protocolStatus === "failed" ? row.protocolError : null,
    };
  }

  /**
   * Writes a change to a meeting that isn't approved. The check is part of the write, so an approval
   * that landed after the meeting was read wins and the change is refused as locked.
   */
  private async writeDraft(
    ctx: TrustedContext,
    row: MeetingCaptureRow,
    patch: MeetingCapturePatch,
    protocolStatus?: MeetingCaptureRow["protocolStatus"],
  ): Promise<MeetingCaptureRow> {
    const updated = await this.deps.repos.meetings.updateDraft(row.id, patch, protocolStatus);
    if (updated) return updated;
    const now = await this.owned(ctx, row.id);
    if (now.approvedAt) throw await this.locked(ctx, now);
    throw new MeetingBotError("protocol_not_ready", "The protocol changed meanwhile. Reload and try again.");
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
      // Claimed while unapproved, and a pending protocol can't be approved; the condition keeps it so.
      if (!(await this.deps.repos.meetings.updateDraft(row.id, { protocol, protocolStatus: "ready", protocolError: null }, "pending"))) return;
      await this.audit(ctx, "meeting.protocol.generated", "ok", row.id, {
        model: this.deps.model.descriptor.name,
        ms: Date.now() - started,
        points: protocol.points.length,
        tasks: protocol.tasks.length,
        questions: protocol.questions.length,
      });
    } catch (err) {
      const message = err instanceof MeetingProtocolError ? err.message : "The protocol couldn't be written. Try again.";
      await this.deps.repos.meetings.updateDraft(row.id, { protocolStatus: "failed", protocolError: message }, "pending").catch(() => {});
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
    const data = await protocolDocx({ protocol, details, lang: meeting.language === "en" ? "en" : "bg", logo: (await this.logo())?.data,
      letterhead: (await this.logo("letterhead"))?.data,
      version: meeting.version,
    });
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
