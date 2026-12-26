import {
  answerTo,
  BootcampAnswersSchema,
  BootcampPositionSchema,
  isEmptyAnswer,
  isQuestionId,
  withAnswer,
  type AnyAnswerValue,
  type BootcampAnswers,
  type BootcampDetail,
  type BootcampView,
  type CreateBootcampRequest,
  type SaveAnswerRequest,
  type UpdateBootcampRequest,
} from "@platform/contracts";
import type { BootcampPatch, BootcampRow, Repositories } from "@platform/database";
import { NotFoundOrForbiddenError, type TrustedContext } from "@platform/security";
import { buildMap } from "./bootcamp-map.js";

/** A refusal to show the person, in plain words; it never repeats what they typed. */
export class BootcampError extends Error {
  constructor(
    readonly code: "conflict" | "empty_answer",
    message: string,
  ) {
    super(message);
    this.name = "BootcampError";
  }
}

const conflict = () => new BootcampError("conflict", "This bootcamp was changed in another window. Load the newer version and try again.");

/** The stored answers read through their schema. */
const answersOf = (row: BootcampRow): BootcampAnswers => BootcampAnswersSchema.parse(row.answers ?? {});

/**
 * Bootcamp: the interview about a client's business, the map calculated from its answers and the
 * plan. The person who creates one owns it; anyone else, including admins, gets "not found".
 */
export class BootcampService {
  constructor(private readonly deps: { repos: Repositories }) {}

  private toView(r: BootcampRow): BootcampView {
    return {
      id: r.id,
      name: r.name,
      language: r.language,
      position: BootcampPositionSchema.catch("q1").parse(r.currentQuestion),
      finished: r.status === "finished",
      planStatus: "none",
      revision: r.revision,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  private toDetail(r: BootcampRow): BootcampDetail {
    const answers = answersOf(r);
    return { bootcamp: this.toView(r), answers, map: buildMap({ answers, language: r.language }) };
  }

  /** Changes the owner's bootcamp under a lock; "not found" for anyone else. */
  private async change(ctx: TrustedContext, id: string, change: (row: BootcampRow) => BootcampPatch | undefined): Promise<BootcampRow> {
    const row = await this.deps.repos.bootcamps.change(ctx.customerId, ctx.principalId, id, change);
    if (row === undefined) throw new NotFoundOrForbiddenError();
    return row;
  }

  /** A person's save: refused when it is based on an older revision, counted otherwise. */
  private save(ctx: TrustedContext, id: string, revision: number, change: (row: BootcampRow) => BootcampPatch): Promise<BootcampRow> {
    return this.change(ctx, id, (row) => {
      if (row.revision !== revision) throw conflict();
      return { ...change(row), revision: row.revision + 1 };
    });
  }

  async list(ctx: TrustedContext): Promise<BootcampView[]> {
    const rows = await this.deps.repos.bootcamps.listForOwner(ctx.customerId, ctx.principalId);
    return rows.map((r) => this.toView(r));
  }

  async create(ctx: TrustedContext, req: CreateBootcampRequest): Promise<BootcampDetail> {
    const row = await this.deps.repos.bootcamps.create({ customerId: ctx.customerId, principalId: ctx.principalId, name: req.name, language: req.language });
    await this.audit(ctx, "bootcamp.created", row.id);
    return this.toDetail(row);
  }

  async detail(ctx: TrustedContext, id: string): Promise<BootcampDetail> {
    const row = await this.deps.repos.bootcamps.getForOwner(ctx.customerId, ctx.principalId, id);
    if (row === undefined) throw new NotFoundOrForbiddenError();
    return this.toDetail(row);
  }

  async update(ctx: TrustedContext, id: string, req: UpdateBootcampRequest): Promise<BootcampDetail> {
    const patch: BootcampPatch = {};
    if (req.position !== undefined) patch.currentQuestion = req.position;
    if (req.name === undefined || req.revision === undefined) return this.toDetail(await this.change(ctx, id, () => patch));
    patch.name = req.name;
    return this.toDetail(await this.save(ctx, id, req.revision, () => patch));
  }

  async saveAnswer(ctx: TrustedContext, id: string, questionId: string, req: SaveAnswerRequest): Promise<BootcampDetail> {
    if (!isQuestionId(questionId)) throw new NotFoundOrForbiddenError();
    // Checked before the row is locked, so a wrong answer is refused without touching the database.
    const checked = answerTo<AnyAnswerValue>(withAnswer({}, questionId, req.state, req.value)[questionId]);
    if (checked !== undefined && isEmptyAnswer(checked)) throw new BootcampError("empty_answer", "Write an answer, or skip the question.");
    const row = await this.save(ctx, id, req.revision, (current) => {
      const patch: BootcampPatch = { answers: withAnswer(answersOf(current), questionId, req.state, req.value) };
      if (req.position !== undefined) patch.currentQuestion = req.position;
      return patch;
    });
    return this.toDetail(row);
  }

  /** Deletes the row, and with it the notes, answers, map and plan. */
  async remove(ctx: TrustedContext, id: string): Promise<void> {
    if (!(await this.deps.repos.bootcamps.deleteForOwner(ctx.customerId, ctx.principalId, id))) throw new NotFoundOrForbiddenError();
    await this.audit(ctx, "bootcamp.deleted", id);
  }

  /** Records what happened, never what was typed. */
  private async audit(ctx: TrustedContext, action: string, resourceId: string): Promise<void> {
    await this.deps.repos.audit.write({
      customerId: ctx.customerId,
      principalId: ctx.principalId,
      requestId: ctx.requestId,
      action,
      resourceType: "bootcamp",
      resourceId,
      outcome: "ok",
    });
  }
}
