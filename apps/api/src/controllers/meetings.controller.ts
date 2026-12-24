import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { Body, Controller, Delete, Get, Headers, HttpCode, Inject, Param, Patch, Post, Query, Req, Res } from "@nestjs/common";
import { MeetingBotError } from "@platform/connectors";
import {
  InviteMeetingBotRequestSchema,
  ParseAgendaRequestSchema,
  UpdateMeetingProtocolRequestSchema,
  UpdateMeetingRequestSchema,
  type MeetingDetail,
  type MeetingView,
  type ParseAgendaResponse,
} from "@platform/contracts";
import { NotFoundOrForbiddenError, type TrustedContext } from "@platform/security";
import type { Request, Response } from "express";
import { Ctx } from "../auth/decorators.js";
import type { PlatformDeps } from "../deps.js";
import { MAX_AGENDA_BYTES } from "../meeting-agenda.js";
import { recordingName, type MeetingCaptureService } from "../meetings.service.js";
import { DEPS } from "../tokens.js";

const tooLarge = (limit: number) => new MeetingBotError("too_large", `The recording is larger than ${Math.round(limit / (1024 * 1024))} MB. Upload the sound only (for example an .m4a or .mp3 file) or a shorter part.`);

/** An added transcript's largest size: a day-long meeting's transcript is well under 1 MB. */
const MAX_TRANSCRIPT_BYTES = 2 * 1024 * 1024;
const transcriptTooLarge = () => new MeetingBotError("too_large", "The transcript is larger than 2 MB.");
const agendaTooLarge = () => new MeetingBotError("too_large", "The agenda file is larger than 2 MB.");

/** The request body, refused once it grows past `max` bytes. */
async function readBody(req: Request, max: number, tooLarge: () => Error): Promise<Buffer> {
  if (Number(req.headers["content-length"]) > max) throw tooLarge();
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    bytes += chunk.length;
    if (bytes > max) throw tooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** Meetings: added transcripts, uploaded recordings and the notetaker bot. Every route answers 404 when meetings are off. */
@Controller("meetings")
export class MeetingsController {
  constructor(@Inject(DEPS) private readonly deps: PlatformDeps) {}

  private get service(): MeetingCaptureService {
    if (!this.deps.meetings) throw new NotFoundOrForbiddenError();
    return this.deps.meetings;
  }

  @Get()
  list(@Ctx() ctx: TrustedContext): Promise<MeetingView[]> {
    return this.service.list(ctx);
  }

  /** Sends the notetaker into the meeting; it waits in the lobby until someone admits it. */
  @Post()
  invite(@Ctx() ctx: TrustedContext, @Body() body: unknown): Promise<MeetingView> {
    return this.service.invite(ctx, InviteMeetingBotRequestSchema.parse(body));
  }

  /**
   * A transcript people add (the request body is its text, UTF-8; a file's name in the
   * `x-file-name` header, URI-encoded). The protocol is written from it straight away.
   */
  @Post("transcripts")
  async importTranscript(@Ctx() ctx: TrustedContext, @Req() req: Request, @Headers("x-file-name") fileName: string | undefined): Promise<MeetingView> {
    const service = this.service;
    const body = await readBody(req, MAX_TRANSCRIPT_BYTES, transcriptTooLarge);
    return service.importTranscript(ctx, { fileName: recordingName(fileName ?? "transcript"), text: body.toString("utf8") });
  }

  /**
   * An uploaded recording (the request body is the file itself; its name in the `x-file-name`
   * header, URI-encoded). Kept in the recordings folder when one is set; otherwise held on disk
   * only while it is handed to the transcriber.
   */
  @Post("recordings")
  async upload(@Ctx() ctx: TrustedContext, @Req() req: Request, @Headers("x-file-name") fileName: string | undefined): Promise<MeetingView> {
    const service = this.service;
    const limit = service.uploadLimit;
    if (!limit) throw new NotFoundOrForbiddenError();
    if (Number(req.headers["content-length"]) > limit) throw tooLarge(limit);
    const dir = await mkdtemp(join(tmpdir(), "recording-"));
    try {
      const path = join(dir, "upload");
      let bytes = 0;
      await pipeline(
        req,
        async function* (source: AsyncIterable<Buffer>) {
          for await (const chunk of source) {
            bytes += chunk.length;
            if (bytes > limit) throw tooLarge(limit);
            yield chunk;
          }
        },
        createWriteStream(path),
      );
      if (!bytes) throw new MeetingBotError("not_audio", "The file is empty.");
      return await service.upload(ctx, { fileName: recordingName(fileName), path, bytes });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  /** The company logo printed on protocols. */
  @Get("protocol-logo")
  async logo(@Res() res: Response): Promise<void> {
    const logo = await this.service.logo();
    if (!logo) throw new NotFoundOrForbiddenError();
    res.setHeader("content-type", logo.type);
    res.setHeader("cache-control", "private, max-age=3600");
    res.send(logo.data);
  }

  /** The company letterhead across the top of every page of a protocol. */
  @Get("protocol-letterhead")
  async letterhead(@Res() res: Response): Promise<void> {
    const image = await this.service.logo("letterhead");
    if (!image) throw new NotFoundOrForbiddenError();
    res.setHeader("content-type", image.type);
    res.setHeader("cache-control", "private, max-age=3600");
    res.send(image.data);
  }

  @Get(":id")
  detail(@Ctx() ctx: TrustedContext, @Param("id") id: string): Promise<MeetingDetail> {
    return this.service.detail(ctx, id);
  }

  /** The meeting's details (type, date, agenda, who signs) and the names of its voices. */
  @Patch(":id")
  update(@Ctx() ctx: TrustedContext, @Param("id") id: string, @Body() body: unknown): Promise<MeetingDetail> {
    return this.service.update(ctx, id, UpdateMeetingRequestSchema.parse(body));
  }

  /**
   * An agenda file (.doc, .docx or .txt; the request body is the file, its name in the
   * `x-file-name` header) read into the meeting's agenda text, without links or passcodes.
   */
  @Post(":id/agenda-file")
  @HttpCode(200)
  async agendaFile(@Ctx() ctx: TrustedContext, @Param("id") id: string, @Req() req: Request, @Headers("x-file-name") fileName: string | undefined): Promise<MeetingDetail> {
    const service = this.service;
    const data = await readBody(req, MAX_AGENDA_BYTES, agendaTooLarge);
    return service.agendaFile(ctx, id, { fileName: recordingName(fileName ?? "agenda"), data });
  }

  /** Reads the agenda text into a plan for a person to check (nothing is saved; the plan is saved with the details). */
  @Post(":id/agenda/parse")
  @HttpCode(200)
  parseAgenda(@Ctx() ctx: TrustedContext, @Param("id") id: string, @Body() body: unknown): Promise<ParseAgendaResponse> {
    return this.service.parseAgenda(ctx, id, ParseAgendaRequestSchema.parse(body ?? {}));
  }

  /** Deletes the meeting, its transcript, protocol and kept recording; an approved protocol is never deleted. */
  @Delete(":id")
  @HttpCode(204)
  async remove(@Ctx() ctx: TrustedContext, @Param("id") id: string): Promise<void> {
    await this.service.remove(ctx, id);
  }

  @Post(":id/stop")
  @HttpCode(200)
  stop(@Ctx() ctx: TrustedContext, @Param("id") id: string): Promise<MeetingView> {
    return this.service.stop(ctx, id);
  }

  /** Transcribes the kept recording again; the transcript and protocol are replaced. */
  @Post(":id/retranscribe")
  @HttpCode(202)
  retranscribe(@Ctx() ctx: TrustedContext, @Param("id") id: string): Promise<MeetingView> {
    return this.service.retranscribe(ctx, id);
  }

  /** The kept recording, for playback (supports Range requests, so people can jump to a moment). */
  @Get(":id/recording")
  async recording(@Ctx() ctx: TrustedContext, @Param("id") id: string, @Res() res: Response): Promise<void> {
    const path = await this.service.recording(ctx, id);
    // Served from inside the recordings folder (which may itself sit under a dot folder such as .local).
    await new Promise<void>((resolve, reject) =>
      res.sendFile(
        basename(path),
        { root: dirname(path), headers: { "cache-control": "private, no-cache", "x-content-type-options": "nosniff" } },
        (err) => (err && !res.headersSent ? reject(err) : resolve()),
      ),
    );
  }

  /** Writes the protocol again from the transcript, details and speaker names. */
  @Post(":id/protocol")
  @HttpCode(202)
  regenerateProtocol(@Ctx() ctx: TrustedContext, @Param("id") id: string): Promise<MeetingView> {
    return this.service.regenerateProtocol(ctx, id);
  }

  /** A person's corrections to the protocol (the whole protocol as it now reads). */
  @Patch(":id/protocol")
  updateProtocol(@Ctx() ctx: TrustedContext, @Param("id") id: string, @Body() body: unknown): Promise<MeetingDetail> {
    return this.service.updateProtocol(ctx, id, UpdateMeetingProtocolRequestSchema.parse(body));
  }

  /** A new version of an approved protocol: a draft copy linked to it (201), or the draft already made (200). */
  @Post(":id/versions")
  async newVersion(@Ctx() ctx: TrustedContext, @Param("id") id: string, @Res({ passthrough: true }) res: Response): Promise<MeetingDetail> {
    const { created, detail } = await this.service.newVersion(ctx, id);
    res.status(created ? 201 : 200);
    return detail;
  }

  /** Approves (signs) the protocol, which makes it final; every open question must be answered or dismissed first. */
  @Post(":id/approve")
  @HttpCode(200)
  approve(@Ctx() ctx: TrustedContext, @Param("id") id: string): Promise<MeetingDetail> {
    return this.service.approve(ctx, id);
  }

  /** The protocol as a Word document in the company's format. */
  @Get(":id/protocol.docx")
  async docx(@Ctx() ctx: TrustedContext, @Param("id") id: string, @Res() res: Response): Promise<void> {
    const { filename, data } = await this.service.docx(ctx, id);
    res.setHeader("content-type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    res.setHeader("content-disposition", `attachment; filename="${filename}"`);
    res.send(data);
  }

  /** The protocol and transcript as Markdown; `lang` picks the headings' language. */
  @Get(":id/transcript.md")
  async transcript(@Ctx() ctx: TrustedContext, @Param("id") id: string, @Query("lang") lang: string | undefined, @Res() res: Response): Promise<void> {
    const { filename, text } = await this.service.markdown(ctx, id, lang === "bg" ? "bg" : "en");
    res.setHeader("content-type", "text/markdown; charset=utf-8");
    res.setHeader("content-disposition", `attachment; filename="${filename}"`);
    res.send(text);
  }
}
