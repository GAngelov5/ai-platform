import type { ModelGateway } from "@platform/ai";
import {
  answerTo,
  BOOTCAMP_STAGES,
  BootcampAnswersSchema,
  BootcampJobStatusSchema,
  BootcampPositionSchema,
  cleanText,
  EMPTY_ADJUSTMENTS,
  exportBootcampMap,
  isEmptyAnswer,
  isQuestionId,
  MAX_NOTES,
  QUESTION_IDS,
  withAnswer,
  type AdjustPlanRequest,
  type AnyAnswerValue,
  type BootcampAnswers,
  type BootcampDetail,
  type BootcampMapExport,
  type BootcampNotes,
  type BootcampStage,
  type BootcampView,
  type CreateBootcampRequest,
  type EditMapRequest,
  type SaveAnswerRequest,
  type UpdateBootcampRequest,
} from "@platform/contracts";
import type { BootcampListRow, BootcampPatch, BootcampRow, Repositories } from "@platform/database";
import { NotFoundOrForbiddenError, type TrustedContext } from "@platform/security";
import { analyseStage, type Analysis } from "./bootcamp-analysis.js";
import { draftFromNotes, type Draft } from "./bootcamp-drafts.js";
import { fits, MAX_MAP_EDITS, MAX_MAP_ITEMS, MAX_MAP_LINKS, withEdit } from "./bootcamp-map-edits.js";
import { BootcampModelError } from "./bootcamp-model.js";
import { problemsOf, writePlan } from "./bootcamp-plan.js";
import { bootcampReport } from "./bootcamp-report.js";
import { answersOf, basisOf, draftsOf, editsOf, followUpsOf, jobNow, mapOf, planOf, preparationOf, reviewed, reviewOf, reviewsOf, stageBasis, withAnalysis, withReview, type JobState, type StoredPlan, type StoredReview } from "./bootcamp-state.js";
import type { Logger } from "./logger.js";

/** A refusal to show the person, in plain words; it never repeats what they typed. */
export class BootcampError extends Error {
  constructor(
    readonly code: "conflict" | "empty_answer" | "not_finished" | "no_plan" | "bad_edit" | "map_full" | "notes_empty" | "notes_too_long" | "already_preparing",
    message: string,
  ) {
    super(message);
    this.name = "BootcampError";
  }
}

export const notesTooLong = () => new BootcampError("notes_too_long", `The notes are longer than ${MAX_NOTES.toLocaleString("en")} characters. Shorten them and try again.`);
const conflict = () => new BootcampError("conflict", "This bootcamp was changed in another window. Load the newer version and try again.");

/** The answers with one of them replaced; "not found" for a question this bootcamp doesn't have. */
function withAnyAnswer(row: BootcampRow, id: string, { state, value }: SaveAnswerRequest): BootcampAnswers {
  const answers = answersOf(row);
  if (isQuestionId(id)) return withAnswer(answers, id, state, value);
  if (!followUpsOf(row).some((f) => f.id === id)) throw new NotFoundOrForbiddenError();
  const answer = state === "answered" ? { state, value } : { state };
  return BootcampAnswersSchema.parse({ ...answers, followUps: { ...answers.followUps, [id]: answer } });
}

/** The last stage: its follow-ups come before the plan. */
const LAST_STAGE = 6;
/** How many jobs of one person may ask the model at once: as many as one bootcamp has (six stages, the drafts and the plan). */
const MAX_JOBS_PER_PERSON = 8;
/** The jobs a change started; they run once it is saved. */
interface Started {
  review?: BootcampStage;
  plan?: boolean;
}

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
  /** How many jobs are asking the model now, by person. */
  private readonly asking = new Map<string, number>();
  /** After this long a job was cut off: two tries of the model, and a minute to spare. */
  private readonly staleMs: number;

  constructor(private readonly deps: { repos: Repositories; model: ModelGateway; logger: Logger; modelTimeoutMs?: number }) {
    this.staleMs = 2 * (deps.modelTimeoutMs ?? 60_000) + 60_000;
  }

  /** The development model can't write drafts, suggestions or a plan. */
  private get hasRealModel(): boolean {
    return !this.deps.model.descriptor.provider.startsWith("fake");
  }

  private toView(r: Omit<BootcampListRow, "planStatus" | "planStartedAt">, plan: JobState): BootcampView {
    return {
      id: r.id,
      name: r.name,
      language: r.language,
      position: BootcampPositionSchema.catch("q1").parse(r.currentQuestion),
      finished: r.status === "finished",
      planStatus: jobNow(plan, this.staleMs).status,
      revision: r.revision,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  private toDetail(r: BootcampRow): BootcampDetail {
    const { status, error, content, adjustments, basis, writtenAt } = jobNow(planOf(r), this.staleMs);
    const plan = { status, error, content, adjustments, writtenAt, outdated: content !== null && basis !== basisOf(r) };
    const reviews = reviewsOf(r).map((stored) => {
      const review = jobNow(stored, this.staleMs);
      return { stage: review.stage, status: review.status, error: review.error, followUps: review.followUps, suggested: review.suggestions.map((s) => s.id) };
    });
    return { bootcamp: this.toView(r, planOf(r)), answers: answersOf(r), map: mapOf(r), plan, reviews, preparation: this.toPreparation(r) };
  }

  private toPreparation(r: BootcampRow): BootcampDetail["preparation"] {
    const { status, error, notes, drafts: stored } = jobNow(preparationOf(r), this.staleMs);
    const drafts = draftsOf(r);
    const quotes = Object.fromEntries(stored.flatMap((d) => (drafts[d.question] === undefined ? [] : [[d.question, d.quote]])));
    return { status, error, hasNotes: notes !== "", drafts, quotes };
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
    return rows.map((r) => this.toView(r, { status: BootcampJobStatusSchema.parse(r.planStatus ?? "none"), error: null, startedAt: r.planStartedAt }));
  }

  async create(ctx: TrustedContext, req: CreateBootcampRequest): Promise<BootcampDetail> {
    const row = await this.deps.repos.bootcamps.create({ customerId: ctx.customerId, principalId: ctx.principalId, name: req.name, language: req.language });
    await this.audit(ctx, "bootcamp.created", row.id);
    return this.toDetail(row);
  }

  async detail(ctx: TrustedContext, id: string): Promise<BootcampDetail> {
    const row = await this.deps.repos.bootcamps.getForOwner(ctx.customerId, ctx.principalId, id);
    if (row === undefined) throw new NotFoundOrForbiddenError();
    if (!this.isPlanDue(row)) return this.toDetail(row);
    // A restart cut the last stage's analysis off before it could start the plan.
    const started: Started = {};
    const next = await this.change(ctx, id, (current) => this.withPlanIfDue(current, {}, started));
    this.runStarted(ctx, next, started);
    return this.toDetail(next);
  }

  async update(ctx: TrustedContext, id: string, req: UpdateBootcampRequest): Promise<BootcampDetail> {
    const patch: BootcampPatch = {};
    if (req.position !== undefined) patch.currentQuestion = req.position;
    if (req.name === undefined || req.revision === undefined) return this.toDetail(await this.change(ctx, id, () => patch));
    patch.name = req.name;
    return this.toDetail(await this.save(ctx, id, req.revision, () => patch));
  }

  async saveAnswer(ctx: TrustedContext, id: string, questionId: string, req: SaveAnswerRequest): Promise<BootcampDetail> {
    const started: Started = {};
    const row = await this.save(ctx, id, req.revision, (current) => {
      const answers = withAnyAnswer(current, questionId, req);
      const saved = answerTo<AnyAnswerValue>(isQuestionId(questionId) ? answers[questionId] : answers.followUps?.[questionId]);
      if (saved !== undefined && isEmptyAnswer(saved)) throw new BootcampError("empty_answer", "Write an answer, or skip the question.");
      const patch: BootcampPatch = { answers };
      if (req.position !== undefined) patch.currentQuestion = req.position;
      if (questionId === "q27") {
        patch.status = "finished";
        // The end of the interview starts the plan; later ones are up to the person.
        if (planOf(current).status === "none") Object.assign(patch, this.withReviewStarted({ ...current, ...patch }, LAST_STAGE, started));
      }
      return this.withPlanIfDue(current, patch, started);
    });
    this.runStarted(ctx, row, started);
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

  // ---- Preparation ---------------------------------------------------------------------------

  /** Keeps the notes and drafts answers from them. Refused while that is going on: every start asks the model. */
  async prepare(ctx: TrustedContext, id: string, pasted: string): Promise<BootcampDetail> {
    const notes = cleanText(pasted).trim();
    if (notes === "") throw new BootcampError("notes_empty", "Paste some notes first.");
    if (notes.length > MAX_NOTES) throw notesTooLong();
    const row = await this.change(ctx, id, (current) => {
      const preparation = jobNow(preparationOf(current), this.staleMs);
      if (preparation.status === "pending") throw new BootcampError("already_preparing", "Your earlier notes are still being read. Send these when that is done.");
      return { preparation: this.claimed({ ...preparation, notes }) };
    });
    this.runPreparation(ctx, row);
    return this.toDetail(row);
  }

  async notes(ctx: TrustedContext, id: string): Promise<BootcampNotes> {
    const row = await this.deps.repos.bootcamps.getForOwner(ctx.customerId, ctx.principalId, id);
    if (row === undefined) throw new NotFoundOrForbiddenError();
    return { notes: preparationOf(row).notes };
  }

  /** Throws one draft away; the question is then open. */
  async clearDraft(ctx: TrustedContext, id: string, questionId: string): Promise<BootcampDetail> {
    if (!QUESTION_IDS.some((q) => q === questionId)) throw new NotFoundOrForbiddenError();
    const row = await this.change(ctx, id, (current) => {
      const preparation = preparationOf(current);
      return { preparation: { ...preparation, drafts: preparation.drafts.filter((d) => d.question !== questionId) } };
    });
    return this.toDetail(row);
  }

  private runPreparation(ctx: TrustedContext, claim: BootcampRow): void {
    const { startedAt, status, notes } = preparationOf(claim);
    if (status !== "pending") return;
    this.run(ctx, "bootcamp.notes.drafted", claim.id, async () => {
      let drafts: Draft[] | undefined;
      let failure: BootcampModelError | undefined;
      try {
        drafts = await this.inTurn(ctx, () => draftFromNotes({ model: this.deps.model, notes, answers: answersOf(claim), language: claim.language }));
      } catch (error) {
        failure = error instanceof BootcampModelError ? error : new BootcampModelError("unavailable");
      }
      await this.finish(ctx, claim.id, (row) => {
        const preparation = preparationOf(row);
        if (preparation.status !== "pending" || preparation.startedAt !== startedAt) return undefined;
        return { preparation: drafts === undefined ? { ...preparation, status: "failed", error: failure?.code ?? "unavailable" } : { ...preparation, status: "ready", drafts } };
      });
      return failure?.code;
    });
  }

  // ---- The end of a stage ---------------------------------------------------------------------

  /** Starts reading a stage, unless that is going on or nothing changed since the last time. */
  async analyse(ctx: TrustedContext, id: string, wanted: string): Promise<BootcampDetail> {
    const stage = BOOTCAMP_STAGES.find((s) => String(s) === wanted);
    if (stage === undefined) throw new NotFoundOrForbiddenError();
    const started: Started = {};
    const row = await this.change(ctx, id, (current) => this.withReviewStarted(current, stage, started));
    this.runStarted(ctx, row, started);
    return this.toDetail(row);
  }

  private withReviewStarted(row: BootcampRow, stage: BootcampStage, started: Started): BootcampPatch | undefined {
    const review = jobNow(reviewOf(row, stage), this.staleMs);
    const basis = stageBasis(row, stage);
    if (review.status === "pending" || (review.status === "ready" && review.basis === basis)) return undefined;
    started.review = stage;
    return { followUps: withReview(row, this.claimed({ ...reviewed(row, review), basis })) };
  }

  private runAnalysis(ctx: TrustedContext, claim: BootcampRow, stage: BootcampStage): void {
    const { startedAt, status } = reviewOf(claim, stage);
    if (status !== "pending") return;
    this.run(ctx, "bootcamp.stage.analysed", claim.id, async () => {
      let found: Analysis | undefined;
      let failure: BootcampModelError | undefined;
      try {
        found = await this.inTurn(ctx, () => analyseStage({ model: this.deps.model, stage, answers: answersOf(claim), map: mapOf(claim), language: claim.language, asked: followUpsOf(claim) }));
      } catch (error) {
        failure = error instanceof BootcampModelError ? error : new BootcampModelError("unavailable");
      }
      const started: Started = {};
      const row = await this.finish(ctx, claim.id, (current) => {
        const review = reviewOf(current, stage);
        if (review.status !== "pending" || review.startedAt !== startedAt) return undefined;
        const done: StoredReview = found === undefined ? { ...review, status: "failed", error: failure?.code ?? "unavailable" } : { ...withAnalysis(current, review, found), status: "ready" };
        return this.withPlanIfDue(current, { followUps: withReview(current, done) }, started);
      });
      if (row !== undefined) this.runStarted(ctx, row, started);
      return failure?.code;
    });
  }

  // ---- The plan ------------------------------------------------------------------------------

  /** The interview is over, there is no plan yet, and the last stage has nothing more to ask; its analysis may have failed. */
  private isPlanDue(row: BootcampRow): boolean {
    if (row.status !== "finished" || planOf(row).status !== "none") return false;
    const last = jobNow(reviewOf(row, LAST_STAGE), this.staleMs);
    const answers = answersOf(row).followUps ?? {};
    return last.status !== "pending" && last.followUps.every((f) => answers[f.id] !== undefined);
  }

  /** The patch, with the plan started when it is due after it. */
  private withPlanIfDue(row: BootcampRow, patch: BootcampPatch, started: Started): BootcampPatch {
    const next = { ...row, ...patch };
    if (!this.isPlanDue(next)) return patch;
    started.plan = true;
    return { ...patch, plan: this.claimed(planOf(next)) };
  }

  private runStarted(ctx: TrustedContext, row: BootcampRow, started: Started): void {
    if (started.review !== undefined) this.runAnalysis(ctx, row, started.review);
    if (started.plan === true) this.runPlan(ctx, row);
  }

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
      // Written again since, perhaps in another window: the estimates are about improvements that are gone.
      if (plan.writtenAt !== req.writtenAt) throw conflict();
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
        const content = await this.inTurn(ctx, () => writePlan({ model: this.deps.model, answers, map: mapOf(claim), language: claim.language, followUps: followUpsOf(claim), drafts: draftsOf(claim) }));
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

  // ---- Downloads -----------------------------------------------------------------------------

  /** The map, the problems and the plan as Markdown, in the bootcamp's language. */
  async report(ctx: TrustedContext, id: string): Promise<{ name: string; text: string }> {
    const detail = await this.detail(ctx, id);
    return { name: detail.bootcamp.name, text: bootcampReport({ ...detail, problems: problemsOf(detail) }, new Date()) };
  }

  /** The map in the format of the ontology module. */
  async exportMap(ctx: TrustedContext, id: string): Promise<BootcampMapExport> {
    const { bootcamp, map } = await this.detail(ctx, id);
    return exportBootcampMap(bootcamp, map, new Date());
  }

  // ---- Background jobs -----------------------------------------------------------------------

  /** Lets a job ask the model, unless too many of this person's are asking it already: it then fails as "busy" and can be tried again. */
  private async inTurn<T>(ctx: TrustedContext, ask: () => Promise<T>): Promise<T> {
    const person = JSON.stringify([ctx.customerId, ctx.principalId]);
    const others = this.asking.get(person) ?? 0;
    if (others >= MAX_JOBS_PER_PERSON) throw new BootcampModelError("busy");
    this.asking.set(person, others + 1);
    try {
      return await ask();
    } finally {
      const left = (this.asking.get(person) ?? 1) - 1;
      if (left === 0) this.asking.delete(person);
      else this.asking.set(person, left);
    }
  }

  /** Writes a job's result; the bootcamp may have been deleted meanwhile. */
  private finish(ctx: TrustedContext, id: string, change: (row: BootcampRow) => BootcampPatch | undefined): Promise<BootcampRow | undefined> {
    return this.deps.repos.bootcamps.change(ctx.customerId, ctx.principalId, id, change);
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
