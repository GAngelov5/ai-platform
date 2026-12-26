import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Req, Res } from "@nestjs/common";
import { AdjustPlanRequestSchema, CreateBootcampRequestSchema, EditMapRequestSchema, MAX_NOTES, SaveAnswerRequestSchema, UpdateBootcampRequestSchema, type BootcampDetail, type BootcampNotes, type BootcampView } from "@platform/contracts";
import { NotFoundOrForbiddenError, type TrustedContext } from "@platform/security";
import { Ctx } from "../auth/decorators.js";
import type { Request, Response } from "express";
import { notesTooLong, type BootcampService } from "../bootcamp.service.js";
import type { PlatformDeps } from "../deps.js";
import { readBody } from "../read-body.js";
import { DEPS } from "../tokens.js";

/** Room for the longest notes in any alphabet, and for spaces around them. */
const MAX_NOTES_BYTES = 5 * MAX_NOTES;

/** A download named after the business; `plain` is for browsers that only know ASCII names. */
function sendFile(res: Response, file: { name: string; ending: string; type: string; text: string }): void {
  const name = encodeURIComponent(`${file.name.replaceAll(/[/\\:*?"<>|\s]+/g, " ").trim()} - ${file.ending}`).replaceAll(/['()*]/g, (c) => `%${c.codePointAt(0)?.toString(16).toUpperCase() ?? ""}`);
  res.setHeader("content-type", `${file.type}; charset=utf-8`);
  res.setHeader("content-disposition", `attachment; filename="bootcamp-${file.ending}"; filename*=UTF-8''${name}`);
  res.send(file.text);
}

/** Bootcamp: interview, business map and plan. Every route answers 404 when it is turned off. */
@Controller("bootcamps")
export class BootcampController {
  constructor(@Inject(DEPS) private readonly deps: PlatformDeps) {}

  private get service(): BootcampService {
    if (!this.deps.bootcamp) throw new NotFoundOrForbiddenError();
    return this.deps.bootcamp;
  }

  @Get()
  list(@Ctx() ctx: TrustedContext): Promise<BootcampView[]> {
    return this.service.list(ctx);
  }

  @Post()
  create(@Ctx() ctx: TrustedContext, @Body() body: unknown): Promise<BootcampDetail> {
    return this.service.create(ctx, CreateBootcampRequestSchema.parse(body));
  }

  @Get(":id")
  detail(@Ctx() ctx: TrustedContext, @Param("id") id: string): Promise<BootcampDetail> {
    return this.service.detail(ctx, id);
  }

  /** Renames it, or remembers the question the person moved to. */
  @Patch(":id")
  update(@Ctx() ctx: TrustedContext, @Param("id") id: string, @Body() body: unknown): Promise<BootcampDetail> {
    return this.service.update(ctx, id, UpdateBootcampRequestSchema.parse(body));
  }

  /** Drafts answers from notes; the request body is their text, UTF-8. The drafts are ready later. */
  @Post(":id/preparation")
  @HttpCode(202)
  async prepare(@Ctx() ctx: TrustedContext, @Param("id") id: string, @Req() req: Request): Promise<BootcampDetail> {
    const { service } = this;
    return service.prepare(ctx, id, (await readBody(req, MAX_NOTES_BYTES, notesTooLong)).toString("utf8"));
  }

  @Get(":id/preparation")
  notes(@Ctx() ctx: TrustedContext, @Param("id") id: string): Promise<BootcampNotes> {
    return this.service.notes(ctx, id);
  }

  /** Throws a draft away; answers are never touched. */
  @Delete(":id/drafts/:questionId")
  clearDraft(@Ctx() ctx: TrustedContext, @Param("id") id: string, @Param("questionId") questionId: string): Promise<BootcampDetail> {
    return this.service.clearDraft(ctx, id, questionId);
  }

  /** Saves, skips or marks as "I don't know" one answer, also to a follow-up question. */
  @Put(":id/answers/:questionId")
  saveAnswer(@Ctx() ctx: TrustedContext, @Param("id") id: string, @Param("questionId") questionId: string, @Body() body: unknown): Promise<BootcampDetail> {
    return this.service.saveAnswer(ctx, id, questionId, SaveAnswerRequestSchema.parse(body));
  }

  /** One edit of the map. */
  @Put(":id/map")
  editMap(@Ctx() ctx: TrustedContext, @Param("id") id: string, @Body() body: unknown): Promise<BootcampDetail> {
    return this.service.editMap(ctx, id, EditMapRequestSchema.parse(body));
  }

  /** Lets the model read a finished stage: follow-up questions and suggestions are ready later. */
  @Post(":id/stages/:stage/analysis")
  @HttpCode(202)
  analyse(@Ctx() ctx: TrustedContext, @Param("id") id: string, @Param("stage") stage: string): Promise<BootcampDetail> {
    return this.service.analyse(ctx, id, stage);
  }

  /** Writes the plan (again); it is ready later. */
  @Post(":id/plan")
  @HttpCode(202)
  writePlan(@Ctx() ctx: TrustedContext, @Param("id") id: string): Promise<BootcampDetail> {
    return this.service.writePlan(ctx, id);
  }

  /** Saves the person's estimates. */
  @Patch(":id/plan")
  adjustPlan(@Ctx() ctx: TrustedContext, @Param("id") id: string, @Body() body: unknown): Promise<BootcampDetail> {
    return this.service.adjustPlan(ctx, id, AdjustPlanRequestSchema.parse(body));
  }

  @Get(":id/report.md")
  async report(@Ctx() ctx: TrustedContext, @Param("id") id: string, @Res() res: Response): Promise<void> {
    const { name, text } = await this.service.report(ctx, id);
    sendFile(res, { name, ending: "report.md", type: "text/markdown", text });
  }

  /** The map as "bootcamp-map@1". */
  @Get(":id/map.json")
  async exportMap(@Ctx() ctx: TrustedContext, @Param("id") id: string, @Res() res: Response): Promise<void> {
    const map = await this.service.exportMap(ctx, id);
    sendFile(res, { name: map.name, ending: "map.json", type: "application/json", text: `${JSON.stringify(map, null, 2)}\n` });
  }

  @Delete(":id")
  @HttpCode(204)
  async remove(@Ctx() ctx: TrustedContext, @Param("id") id: string): Promise<void> {
    await this.service.remove(ctx, id);
  }
}
