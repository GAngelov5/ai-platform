"use client";

import type { ReactNode } from "react";
import { calculatePlan, isQuestionId, numberOfQuestion, questionOf, type BootcampDetail, type CalculatedProblem, type PlanContent, type PlanView as Plan } from "@platform/contracts";
import { useT } from "@platform/ui";
import { buttonClass, primaryClass } from "../meetings/ui";
import { fieldLabel, NumberInput } from "./inputs/BasicInputs";
import { Assumption, ImprovementCard } from "./ImprovementCard";
import { PlanStatus } from "./PlanStatus";
import { usePlanText } from "./planText";
import { useAdjustments, type Adjust } from "./useAdjustments";
import type { Bootcamp } from "./useBootcamp";

const linkClass = "cursor-pointer border-0 bg-transparent p-0 text-left wrap-anywhere text-brand underline underline-offset-2";

interface Links {
  onQuestion: (position: string) => void;
  onItem: (id: string) => void;
}

/** The improvement plan: being written, failed, or in full. */
export function PlanView({ bootcamp, detail, ...links }: { bootcamp: Bootcamp; detail: BootcampDetail } & Links) {
  const { t } = useT();
  const { plan } = detail;
  if (plan.status === "none") {
    return (
      <div className="rounded-[16px] border border-dashed border-line-strong p-8 text-center">
        <p className="font-semibold text-ink-2">{t("bootcamp.plan.notYet")}</p>
        <p className="mt-1 text-[13.5px] text-muted">{t("bootcamp.plan.notYetText")}</p>
        <button type="button" onClick={() => links.onQuestion(detail.bootcamp.position)} className={`${primaryClass} mt-4`}>
          {t("bootcamp.plan.toInterview")}
        </button>
      </div>
    );
  }
  return (
    <div className="max-w-[980px]">
      <PlanStatus plan={plan} bootcamp={bootcamp} />
      {plan.content !== null && <Content key={`${plan.writtenAt}-${bootcamp.loadKey}`} plan={plan} content={plan.content} bootcamp={bootcamp} detail={detail} {...links} />}
    </div>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="mt-7">
      <h2 className="text-[18px] font-bold tracking-tight">{title}</h2>
      {note !== undefined && <p className="mt-0.5 text-[13.5px] text-muted">{note}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Content({ plan, content, bootcamp, detail, onQuestion, onItem }: { plan: Plan; content: PlanContent; bootcamp: Bootcamp; detail: BootcampDetail } & Links) {
  const { t, hours, money } = usePlanText();
  const { adjustments, change, result, retry, loadNewer } = useAdjustments(bootcamp, plan);
  const calculated = calculatePlan(content, adjustments);
  const { goal, outline } = content;
  const nothing = content.problems.length === 0;
  return (
    <>
      {result !== undefined && result !== "saved" && (
        <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-lg bg-alert-bg px-3 py-2 text-[13.5px] text-alert-ink">
          <span>{t(result === "conflict" ? "bootcamp.conflictText" : "bootcamp.saveFailed")}</span>
          <button type="button" onClick={result === "conflict" ? loadNewer : retry} className={buttonClass}>
            {t(result === "conflict" ? "bootcamp.loadNewer" : "bootcamp.tryAgain")}
          </button>
        </div>
      )}
      {content.short && !nothing && <p className="rounded-[12px] bg-panel px-4 py-3 text-[14px]">{t("bootcamp.plan.short")}</p>}

      <Section title={t("bootcamp.plan.goal")}>
        <div className="rounded-[14px] border border-line bg-surface p-4">
          {goal.text === "" && goal.measure === "" && goal.success === "" && <p className="text-muted">{t("bootcamp.plan.noGoal")}</p>}
          {goal.text !== "" && <p className="text-[16px] font-semibold wrap-anywhere">{goal.text}</p>}
          {(goal.measure !== "" || goal.now !== "" || goal.target !== "") && (
            <dl className="m-0 mt-2 flex flex-wrap gap-x-8 gap-y-2">
              {(["measure", "now", "target"] as const).map((key) => (
                <div key={key}>
                  <dt className="text-[12.5px] font-semibold text-muted">{t(`bootcamp.plan.goal.${key}`)}</dt>
                  <dd className="m-0 font-bold wrap-anywhere">{goal[key] === "" ? "—" : goal[key]}</dd>
                </div>
              ))}
            </dl>
          )}
          {goal.success !== "" && <p className="mt-2 wrap-anywhere text-ink-2">{t("bootcamp.plan.success", { text: goal.success })}</p>}
        </div>
      </Section>

      {nothing && (
        <Section title={t("bootcamp.plan.nothing")}>
          <p>{t("bootcamp.plan.nothingText")}</p>
          <QuestionLink id="q20" onQuestion={onQuestion} />
          <QuestionLink id="q21" onQuestion={onQuestion} />
        </Section>
      )}

      {content.insights.length > 0 && (
        <Section title={t("bootcamp.plan.insights")} note={t("bootcamp.plan.insightsNote")}>
          <ul aria-label={t("bootcamp.plan.insights")} className="m-0 flex list-none flex-col gap-2 p-0">
            {content.insights.map((i) => (
              <li key={i.id} className="rounded-[12px] border border-line bg-surface px-4 py-3">
                <p className="wrap-anywhere">{i.text}</p>
                <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[13px] text-muted">
                  {t("bootcamp.plan.from")}
                  {i.refs.map((ref) => (
                    <Reference key={ref} id={ref} detail={detail} onQuestion={onQuestion} onItem={onItem} />
                  ))}
                </p>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {!nothing && (
        <Section title={t("bootcamp.plan.problems")} note={t("bootcamp.plan.problemsNote")}>
          <ol aria-label={t("bootcamp.plan.problems")} className="m-0 flex list-none flex-col gap-2 p-0">
            {calculated.problems.map((p) => (
              <ProblemRow key={p.problem.id} calculated={p} adjustments={adjustments} change={change} onQuestion={onQuestion} />
            ))}
          </ol>
        </Section>
      )}

      {calculated.improvements.length > 0 && (
        <Section title={t("bootcamp.plan.improvements")} note={t("bootcamp.plan.improvementsNote")}>
          <div className="mb-3 flex flex-wrap items-end gap-x-6 gap-y-3 rounded-[12px] bg-panel px-4 py-3">
            <div role="status" className="min-w-0 flex-1 basis-[260px]">
              <p className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-ink-2">
                {t("bootcamp.plan.total")} <Assumption />
              </p>
              <p className="text-[18px] font-bold">
                {calculated.total === null ? t("bootcamp.plan.notEnough") : hours(calculated.total)}
                {calculated.totalMoney !== null && ` · ${money(calculated.totalMoney)}`}
              </p>
              <p className="text-[12.5px] text-muted">{t("bootcamp.plan.totalNote")}</p>
            </div>
            <div className={fieldLabel}>
              <span aria-hidden>{t("bootcamp.plan.cost")}</span>
              <NumberInput label={t("bootcamp.plan.cost")} max={100_000} value={adjustments.costPerHour} onChange={(costPerHour) => change({ ...adjustments, costPerHour })} className="!w-40" />
            </div>
          </div>
          <ol aria-label={t("bootcamp.plan.improvements")} className="m-0 flex list-none flex-col gap-3 p-0">
            {calculated.improvements.map((i, at) => (
              <ImprovementCard key={i.improvement.id} place={at + 1} calculated={i} problem={calculated.problems.find((p) => p.problem.id === i.improvement.problemId)} adjustments={adjustments} change={change} onQuestion={onQuestion} />
            ))}
          </ol>
        </Section>
      )}

      {!nothing && (
        <Section title={t("bootcamp.plan.outline")}>
          <div className="grid gap-3 md:grid-cols-3">
            {(["d30", "d60", "d90"] as const).map((month) => (
              <div key={month} className="rounded-[14px] border border-line bg-surface p-4">
                <h3 className="font-bold">{t(`bootcamp.plan.${month}`)}</h3>
                <ul className="m-0 mt-1.5 list-disc pl-5">
                  {outline[month].map((step) => (
                    <li key={step} className="wrap-anywhere">
                      {step}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Section>
      )}

      <Section title={t("bootcamp.plan.unknowns")} note={t(content.unknowns.length === 0 ? "bootcamp.plan.noUnknowns" : "bootcamp.plan.unknownsNote")}>
        <ul aria-label={t("bootcamp.plan.unknowns")} className="m-0 flex list-none flex-col gap-1.5 p-0">
          {content.unknowns.map((u) => (
            <li key={u.source}>
              {isQuestionId(u.source) ? <QuestionLink id={u.source} onQuestion={onQuestion} /> : <FollowUpLink id={u.source} text={u.question ?? ""} detail={detail} onQuestion={onQuestion} />} <span className="text-[13px] text-muted">({t(`bootcamp.plan.unknown.${u.reason}`)})</span>
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}

function QuestionLink({ id, onQuestion }: { id: Parameters<typeof questionOf>[0]; onQuestion: (position: string) => void }) {
  const { t, lang } = useT();
  return (
    <button type="button" onClick={() => onQuestion(id)} className={linkClass}>
      {t("bootcamp.goTo", { n: numberOfQuestion(id), question: questionOf(id).text[lang] })}
    </button>
  );
}

/** A follow-up is answered at the end of its stage; one that was replaced since is only text. */
function FollowUpLink({ id, text, detail, onQuestion }: { id: string; text: string; detail: BootcampDetail; onQuestion: (position: string) => void }) {
  const stage = detail.reviews.find((r) => r.followUps.some((f) => f.id === id))?.stage;
  if (stage === undefined) return text;
  return (
    <button type="button" onClick={() => onQuestion(`end${stage}`)} className={linkClass}>
      {text}
    </button>
  );
}

/** The answer or map item behind an insight; an item removed from the map since has no link any more. */
function Reference({ id, detail, onQuestion, onItem }: { id: string; detail: BootcampDetail } & Links) {
  const { t, lang } = useT();
  if (isQuestionId(id)) {
    return (
      <button type="button" title={questionOf(id).text[lang]} onClick={() => onQuestion(id)} className={linkClass}>
        {t("bootcamp.plan.question", { n: numberOfQuestion(id) })}
      </button>
    );
  }
  const followUp = detail.reviews.flatMap((r) => r.followUps).find((f) => f.id === id);
  if (followUp !== undefined) return <FollowUpLink id={id} text={followUp.question} detail={detail} onQuestion={onQuestion} />;
  const item = detail.map.items.find((i) => i.id === id);
  if (item === undefined) return null;
  return (
    <button type="button" onClick={() => onItem(id)} className={linkClass}>
      {item.name}
    </button>
  );
}

/** One problem with its hours, how they were calculated, and a way to correct them. */
function ProblemRow({ calculated, adjustments, change, onQuestion }: { calculated: CalculatedProblem; onQuestion: (position: string) => void } & Adjust) {
  const { t, n } = usePlanText();
  const { problem, hours, missing } = calculated;
  const { figures } = problem;
  const sum = () => {
    if (calculated.adjusted) return t("bootcamp.plan.ownHours");
    if (hours === null || figures === null || calculated.timesPerMonth === null || figures.minutes === null || figures.people === null || figures.times === null) return null;
    const monthly = figures.per === "month" ? t("bootcamp.plan.timesMonth", { times: n(figures.times) }) : t(`bootcamp.plan.times.${figures.per}`, { times: n(figures.times), monthly: n(calculated.timesPerMonth) });
    return t("bootcamp.plan.hoursSum", { monthly, minutes: n(figures.minutes), people: n(figures.people), hours: n(hours) });
  };
  return (
    <li aria-label={problem.name} className="flex flex-wrap items-start gap-x-4 gap-y-2 rounded-[12px] border border-line bg-surface px-4 py-3">
      <div className="min-w-0 flex-1 basis-[320px]">
        <p className="font-bold wrap-anywhere">
          {problem.name} {problem.rank !== null && <span className="text-[12.5px] font-semibold text-alert-ink">{t("bootcamp.plan.hurts", { n: problem.rank })}</span>}
        </p>
        <p className="text-[13.5px] text-muted">{sum()}</p>
        {hours === null && (
          <p className="text-[13.5px] text-muted">
            {t("bootcamp.plan.missing", { what: missing.map((m) => t(`bootcamp.figures.${m}`).toLocaleLowerCase()).join(", ") })}{" "}
            <button type="button" onClick={() => onQuestion("q21")} className={linkClass}>
              {t("bootcamp.plan.giveFigures")}
            </button>
          </p>
        )}
      </div>
      <p className="font-bold">{hours === null ? t("bootcamp.plan.notEnough") : t("bootcamp.plan.hoursAMonth", { hours: n(hours) })}</p>
      <div className={fieldLabel}>
        <span aria-hidden>{t("bootcamp.plan.setHours")}</span>
        <NumberInput
          label={t("bootcamp.plan.setHoursOf", { problem: problem.name })}
          max={1_000_000}
          value={adjustments.problems[problem.id]?.hours ?? null}
          onChange={(own) => change({ ...adjustments, problems: { ...adjustments.problems, [problem.id]: { hours: own ?? undefined } } })}
          className="!w-32"
        />
      </div>
    </li>
  );
}
