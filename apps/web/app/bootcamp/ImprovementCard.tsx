"use client";

import { CONFIDENCE_STEPS, IMPACT_STEPS, MAX_CONFIDENCE_WITHOUT_FIGURES, MAX_EFFORT, MAX_REDUCTION, type CalculatedImprovement, type CalculatedProblem, type PlanAdjustments } from "@platform/contracts";
import { useT } from "@platform/ui";
import { inputClass } from "../meetings/ui";
import { fieldLabel, NumberInput } from "./inputs/BasicInputs";
import { usePlanText } from "./planText";
import type { Adjust } from "./useAdjustments";

export function Assumption() {
  const { t } = useT();
  return <span className="rounded-full border border-line-strong bg-canvas px-2 py-px text-[11.5px] font-semibold whitespace-nowrap text-ink-2">{t("bootcamp.plan.assumption")}</span>;
}

function Line({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-x-3 sm:grid-cols-[130px_1fr]">
      <dt className="text-[13px] font-semibold text-muted">{name}</dt>
      <dd className="m-0 wrap-anywhere">{children}</dd>
    </div>
  );
}

/** One improvement: what changes, what it saves and why, and the estimates a person can change. */
export function ImprovementCard({ place, calculated, problem, adjustments, change, onQuestion }: { place: number; calculated: CalculatedImprovement; problem: CalculatedProblem | undefined; onQuestion: (position: string) => void } & Adjust) {
  const { t, n, hours, money } = usePlanText();
  const { improvement, saving, score } = calculated;
  const { id } = improvement;
  type Own = PlanAdjustments["improvements"][string];
  const set = (next: Own) => change({ ...adjustments, improvements: { ...adjustments.improvements, [id]: { ...adjustments.improvements[id], ...next } } });
  const reduction = `${n(calculated.low)}–${n(calculated.high)}%`;

  return (
    <li aria-label={improvement.title} className="rounded-[14px] border border-line bg-surface p-4">
      <div className="flex items-start gap-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-brand text-[14px] font-bold text-on-brand">
          <span className="sr-only">{t("bootcamp.plan.place")} </span>
          {place}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-[16.5px] leading-snug font-bold wrap-anywhere">{improvement.title}</h3>
          <p className="text-[13.5px] wrap-anywhere text-muted">{t("bootcamp.plan.solves", { problem: problem?.problem.name ?? "" })}</p>
        </div>
        <p className="text-right text-[14px] font-bold text-brand">
          {saving === null ? <span className="text-muted">{t("bootcamp.plan.notEnough")}</span> : hours(saving)}
          {calculated.money !== null && <span className="block text-[13px]">{money(calculated.money)}</span>}
        </p>
      </div>

      <dl className="m-0 mt-3 flex flex-col gap-1.5">
        <Line name={t("bootcamp.plan.change")}>{improvement.change}</Line>
        {improvement.benefit !== "" && <Line name={t("bootcamp.plan.benefit")}>{improvement.benefit}</Line>}
        {improvement.risk !== "" && <Line name={t("bootcamp.plan.risk")}>{improvement.risk}</Line>}
        <Line name={t("bootcamp.plan.test")}>
          {improvement.test.text} <span className="text-muted">({t("bootcamp.plan.days", { n: improvement.test.days })})</span>
        </Line>
      </dl>

      <details className="mt-3 border-t border-line pt-2.5">
        <summary className="cursor-pointer text-[13.5px] font-semibold">{t("bootcamp.plan.howCalculated")}</summary>
        <div className="flex flex-col gap-3 pt-3 text-[14px]">
          <div>
            <p>
              <strong>{t("bootcamp.plan.saving")}: </strong>
              {saving === null || problem?.hours === null || problem === undefined ? t("bootcamp.plan.notEnough") : t("bootcamp.plan.savingSum", { hours: n(problem.hours), reduction, saving: hours(saving) })}
            </p>
            {improvement.reduction.reason !== "" && <p className="text-ink-2">{t("bootcamp.plan.why", { reason: improvement.reduction.reason })}</p>}
          </div>
          <p>
            <strong>{t("bootcamp.plan.score")}: </strong>
            {score === null || calculated.reach === null
              ? t("bootcamp.plan.noScore")
              : t("bootcamp.plan.scoreSum", { reach: n(calculated.reach), impact: String(calculated.impact), confidence: calculated.confidence, effort: n(calculated.effort), score: n(score) })}
          </p>
          {calculated.confidenceCapped && <p className="text-ink-2">{t("bootcamp.plan.capped", { n: MAX_CONFIDENCE_WITHOUT_FIGURES })}</p>}
          {(saving === null || score === null) && (
            <button type="button" onClick={() => onQuestion("q21")} className="w-fit cursor-pointer border-0 bg-transparent p-0 text-brand underline underline-offset-2">
              {t("bootcamp.plan.giveFigures")}
            </button>
          )}
          <fieldset className="m-0 rounded-[12px] border border-line p-3">
            <legend className="flex items-center gap-2 px-1 text-[13px] font-semibold text-ink-2">
              {t("bootcamp.plan.estimates")} <Assumption />
            </legend>
            <div className="grid gap-3 sm:grid-cols-5">
              <div className={fieldLabel}>
                <span aria-hidden>{t("bootcamp.plan.low")}</span>
                <NumberInput label={t("bootcamp.plan.low")} max={MAX_REDUCTION} value={adjustments.improvements[id]?.low ?? improvement.reduction.low} onChange={(low) => set({ low: low ?? undefined })} />
              </div>
              <div className={fieldLabel}>
                <span aria-hidden>{t("bootcamp.plan.high")}</span>
                <NumberInput label={t("bootcamp.plan.high")} max={MAX_REDUCTION} value={adjustments.improvements[id]?.high ?? improvement.reduction.high} onChange={(high) => set({ high: high ?? undefined })} />
              </div>
              <label className={fieldLabel}>
                {t("bootcamp.plan.impact")}
                <select
                  aria-label={t("bootcamp.plan.impact")}
                  value={calculated.impact}
                  onChange={(e) => set({ impact: IMPACT_STEPS.find((s) => s === Number(e.target.value)) })}
                  className={inputClass}
                >
                  {IMPACT_STEPS.map((s) => (
                    <option key={s} value={s}>
                      {t(`bootcamp.plan.impact.${s}`)}
                    </option>
                  ))}
                </select>
              </label>
              <label className={fieldLabel}>
                {t("bootcamp.plan.confidence")}
                <select
                  aria-label={t("bootcamp.plan.confidence")}
                  value={adjustments.improvements[id]?.confidence ?? improvement.confidence}
                  onChange={(e) => set({ confidence: CONFIDENCE_STEPS.find((s) => s === Number(e.target.value)) })}
                  className={inputClass}
                >
                  {CONFIDENCE_STEPS.map((s) => (
                    <option key={s} value={s}>
                      {s}%
                    </option>
                  ))}
                </select>
              </label>
              <div className={fieldLabel}>
                <span aria-hidden>{t("bootcamp.plan.effort")}</span>
                <NumberInput label={t("bootcamp.plan.effort")} max={MAX_EFFORT} value={adjustments.improvements[id]?.effort ?? improvement.effort} onChange={(effort) => set({ effort: effort ?? undefined })} />
              </div>
            </div>
          </fieldset>
        </div>
      </details>
    </li>
  );
}
