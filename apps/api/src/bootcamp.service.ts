import type { ModelGateway } from "@platform/ai";
import {
  answerTo,
  BootcampPositionSchema,
  EMPTY_ADJUSTMENTS,
  isEmptyAnswer,
  isQuestionId,
  withAnswer,
  type AdjustPlanRequest,
  type AnyAnswerValue,
  type BootcampDetail,
  type BootcampMap,
  type BootcampView,
  type CreateBootcampRequest,
  type EditMapRequest,
  type SaveAnswerRequest,
  type UpdateBootcampRequest,
} from "@platform/contracts";
import type { BootcampPatch, BootcampRow, Repositories } from "@platform/database";
import { NotFoundOrForbiddenError, type TrustedContext } from "@platform/security";
import { fits, MAX_MAP_EDITS, MAX_MAP_ITEMS, MAX_MAP_LINKS, withEdit } from "./bootcamp-map-edits.js";
import { buildMap } from "./bootcamp-map.js";
import { BootcampModelError } from "./bootcamp-model.js";
import { writePlan } from "./bootcamp-plan.js";
import { answersOf, basisOf, editsOf, jobNow, planOf, type StoredPlan } from "./bootcamp-state.js";
import type { Logger } from "./logger.js";

/** A refusal to show the person, in plain words; it never repeats what they typed. */
export class BootcampError extends Error {
  constructor(
    readonly code: "conflict" | "empty_answer" | "not_finished" | "no_plan" | "bad_edit" | "map_full",
    message: string,
  ) {
    super(message);
    this.name = "BootcampError";
  }
}

const conflict = () => new BootcampError("conflict", "This bootcamp was changed in another window. Load the newer version and try again.");

/** The map of a bootcamp as it is stored. */
const mapOf = (row: BootcampRow): BootcampMap => buildMap({ answers: answersOf(row), language: row.language, edits: editsOf(row) });

/**
 * Bootcamp: the interview about a client's business, the map calculated from its answers and the
 * plan. The person who creates one owns it; anyone else, including admins, gets "not found".
 *
 * The model works in background jobs. A job is claimed under the row's lock, so it runs once; it
 * writes only to its own column and never counts as a person's change; and when it fails, nothing
 * else is lost.
 */
export class BootcampService {
  /** The jobs running in this process, so that tests can wait for them. */
  readonly running = new Set<Promise<void>>();
  /** After this long a job was cut off: two tries of the model, and a minute to spare. */
  private readonly staleMs: number;

  constructor(private readonly deps: { repos: Repositories; model: ModelGateway; logger: Logger; modelTimeoutMs?: number }) {
    this.staleMs = 2 * (deps.modelTimeoutMs ?? 60_000) + 60_000;
  }

  /** The development model can't write drafts, suggestions or a plan. */
  private get hasRealModel(): boolean {
    return !this.deps.model.descriptor.provider.startsWith("fake");
  }

  private toView(r: BootcampRow): BootcampView {
    return {
      id: r.id,
      name: r.name,
      language: r.language,
      position: BootcampPositionSchema.catch("q1").parse(r.currentQuestion),
      finished: r.status === "finished",
      planStatus: jobNow(planOf(r), this.staleMs).status,
      revision: r.revision,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  private toDetail(r: BootcampRow): BootcampDetail {
    const { status, error, content, adjustments, basis, writtenAt } = jobNow(planOf(r), this.staleMs);
    const plan = { status, error, content, adjustments, writtenAt, outdated: content !== null && basis !== basisOf(r) };
    return { bootcamp: this.toView(r), answers: answersOf(r), map: mapOf(r), plan };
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
    let claimed = false;
    const row = await this.save(ctx, id, req.revision, (current) => {
      const patch: BootcampPatch = { answers: withAnswer(answersOf(current), questionId, req.state, req.value) };
      if (req.position !== undefined) patch.currentQuestion = req.position;
      if (questionId !== "q27") return patch;
      patch.status = "finished";
      // The end of the interview starts the plan; later ones are up to the person.
      const plan = planOf(current);
      if (plan.status === "none") {
        patch.plan = this.claimed(plan);
        claimed = true;
      }
      return patch;
    });
    if (claimed) this.runPlan(ctx, row);
    return this.toDetail(row);
  }

  /** One edit of the map, checked against the map as it is now. */
  async editMap(ctx: TrustedContext, id: string, { revision, edit }: EditMapRequest): Promise<BootcampDetail> {
    const row = await this.save(ctx, id, revision, (current) => {
      const map = mapOf(current);
      if (!fits(map, edit)) throw new BootcampError("bad_edit", "This item isn't on the map any more, or can't be changed this way.");
      const edits = withEdit(editsOf(current), edit);
      const full = (edit.op === "add" && map.items.length >= MAX_MAP_ITEMS) || (edit.op === "connect" && map.links.length >= MAX_MAP_LINKS) || edits.length > MAX_MAP_EDITS;
      if (full) throw new BootcampError("map_full", "The map is full. Delete something first.");
      return { map: { edits } };
    });
    return this.toDetail(row);
  }

  // ---- The plan ------------------------------------------------------------------------------

  /** A job that starts now; with the development model it fails at once, without being asked. */
  private claimed<J extends object>(job: J) {
    const startedAt = new Date().toISOString();
    return this.hasRealModel ? ({ ...job, status: "pending", error: null, startedAt } as const) : ({ ...job, status: "failed", error: "fake_model", startedAt } as const);
  }

  /** Writes the plan again, or tries again after a failure. One that is being written is left to finish. */
  async writePlan(ctx: TrustedContext, id: string): Promise<BootcampDetail> {
    let claimed = false;
    const row = await this.change(ctx, id, (current) => {
      if (current.status !== "finished") throw new BootcampError("not_finished", "The plan is written after the last question.");
      const plan = jobNow(planOf(current), this.staleMs);
      if (plan.status === "pending") return undefined;
      claimed = true;
      return { plan: this.claimed(plan) };
    });
    if (claimed) this.runPlan(ctx, row);
    return this.toDetail(row);
  }

  /** Keeps the person's estimates; the numbers are calculated from them, without the model. */
  async adjustPlan(ctx: TrustedContext, id: string, req: AdjustPlanRequest): Promise<BootcampDetail> {
    const row = await this.save(ctx, id, req.revision, (current) => {
      const plan = planOf(current);
      if (plan.content === null) throw new BootcampError("no_plan", "There is no plan to change yet.");
      return { plan: { ...plan, adjustments: req.adjustments } };
    });
    return this.toDetail(row);
  }

  private runPlan(ctx: TrustedContext, claim: BootcampRow): void {
    const { startedAt, status } = planOf(claim);
    if (status !== "pending") return;
    this.run(ctx, "bootcamp.plan.written", claim.id, async () => {
      const answers = answersOf(claim);
      let result: Partial<StoredPlan>;
      let failure: BootcampModelError | undefined;
      try {
        const content = await writePlan({ model: this.deps.model, answers, map: mapOf(claim), language: claim.language });
        result = { status: "ready", content, basis: basisOf(claim), adjustments: EMPTY_ADJUSTMENTS, writtenAt: new Date().toISOString() };
      } catch (error) {
        failure = error instanceof BootcampModelError ? error : new BootcampModelError("unavailable");
        result = { status: "failed", error: failure.code };
      }
      await this.finish(ctx, claim.id, (row) => {
        const plan = planOf(row);
        // Given up on and started again since: that run writes the plan.
        return plan.status === "pending" && plan.startedAt === startedAt ? { plan: { ...plan, ...result } } : undefined;
      });
      return failure?.code;
    });
  }

  // ---- Background jobs -----------------------------------------------------------------------

  /** Writes a job's result; the bootcamp may have been deleted meanwhile. */
  private async finish(ctx: TrustedContext, id: string, change: (row: BootcampRow) => BootcampPatch | undefined): Promise<void> {
    await this.deps.repos.bootcamps.change(ctx.customerId, ctx.principalId, id, change);
  }

  /** Runs a job in the background and records how it ended, never what it read or wrote. `work` returns why it failed, if it did. */
  private run(ctx: TrustedContext, action: string, id: string, work: () => Promise<string | undefined>): void {
    const started = Date.now();
    const job = (async () => {
      let failure: string | undefined;
      try {
        failure = await work();
      } catch (error) {
        failure = error instanceof Error ? error.name : "unknown";
      }
      if (failure !== undefined) this.deps.logger.warn({ action, bootcampId: id, failure }, "bootcamp job failed");
      try {
        await this.audit(ctx, action, id, { outcome: failure === undefined ? "ok" : "error", detail: { model: this.deps.model.descriptor.name, ms: Date.now() - started, failure: failure ?? null } });
      } catch {
        this.deps.logger.warn({ action, bootcampId: id }, "bootcamp job wasn't recorded");
      }
    })();
    this.running.add(job);
    void job.finally(() => this.running.delete(job));
  }

  /** Deletes the row, and with it the notes, answers, map and plan. */
  async remove(ctx: TrustedContext, id: string): Promise<void> {
    if (!(await this.deps.repos.bootcamps.deleteForOwner(ctx.customerId, ctx.principalId, id))) throw new NotFoundOrForbiddenError();
    await this.audit(ctx, "bootcamp.deleted", id);
  }

  /** Records what happened, never what was typed. */
  private async audit(ctx: TrustedContext, action: string, resourceId: string, how: { outcome: "ok" | "error"; detail?: Record<string, string | number | null> } = { outcome: "ok" }): Promise<void> {
    await this.deps.repos.audit.write({
      customerId: ctx.customerId,
      principalId: ctx.principalId,
      requestId: ctx.requestId,
      action,
      resourceType: "bootcamp",
      resourceId,
      ...how,
    });
  }
}
