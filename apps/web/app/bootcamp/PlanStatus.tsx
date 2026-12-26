"use client";

import { useState } from "react";
import type { PlanView } from "@platform/contracts";
import { useT } from "@platform/ui";
import { buttonClass, primaryClass } from "../meetings/ui";
import type { Bootcamp } from "./useBootcamp";

const isAdjusted = ({ adjustments: { problems, improvements, costPerHour } }: PlanView) => costPerHour !== null || [...Object.values(problems), ...Object.values(improvements)].some((own) => Object.keys(own).length > 0);

/** Asks before a finished plan, and the person's estimates in it, are replaced. */
function WriteAgain({ plan, onWrite }: { plan: PlanView; onWrite: () => void }) {
  const { t } = useT();
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button type="button" onClick={() => setAsking(true)} className={buttonClass}>
        {t("bootcamp.plan.writeAgain")}
      </button>
    );
  }
  return (
    <div role="group" aria-label={t("bootcamp.plan.writeAgain")} className="flex flex-wrap items-center gap-2">
      <span className="text-[13.5px]">{t(isAdjusted(plan) ? "bootcamp.plan.replacesEdits" : "bootcamp.plan.replaces")}</span>
      <button type="button" autoFocus onClick={onWrite} className={primaryClass}>
        {t("bootcamp.plan.replace")}
      </button>
      <button type="button" onClick={() => setAsking(false)} className={buttonClass}>
        {t("bootcamp.cancel")}
      </button>
    </div>
  );
}

/** Whether the plan is being written, failed, or no longer matches the answers, and the way on. */
export function PlanStatus({ plan, bootcamp }: { plan: PlanView; bootcamp: Bootcamp }) {
  const { t } = useT();
  const [failed, setFailed] = useState(false);
  const write = async () => {
    setFailed((await bootcamp.writePlan()) !== "saved");
  };
  return (
    <>
      <div role="status">
        {plan.status === "pending" && (
          <div className="mb-4 flex items-center gap-4 rounded-[14px] border border-line bg-surface p-5">
            <span aria-hidden className="size-6 shrink-0 animate-spin rounded-full border-3 border-line-strong border-t-brand motion-reduce:animate-none" />
            <div>
              <p className="font-bold">{t("bootcamp.plan.writing")}</p>
              <p className="text-[13.5px] text-muted">{t(plan.content === null ? "bootcamp.plan.writingText" : "bootcamp.plan.writingOld")}</p>
            </div>
          </div>
        )}
      </div>
      {plan.status === "failed" && plan.error !== null && (
        <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-[14px] border border-alert-line bg-alert-bg p-4 text-alert-ink">
          <p className="min-w-0 flex-1">
            <strong className="block">{t(plan.content === null ? "bootcamp.plan.failed" : "bootcamp.plan.failedOld")}</strong>
            {t(`bootcamp.jobError.${plan.error}`)}
          </p>
          {plan.error !== "fake_model" && (
            <button type="button" onClick={() => void write()} className={primaryClass}>
              {t("bootcamp.tryAgain")}
            </button>
          )}
        </div>
      )}
      {plan.content !== null && plan.status === "ready" && (
        <div className={`mb-4 flex flex-wrap items-center gap-3 rounded-[14px] border p-4 ${plan.outdated ? "border-warn-line bg-warn-bg text-warn-ink" : "border-line bg-surface"}`}>
          <p className="min-w-0 flex-1 text-[14px]">
            {plan.outdated && <strong className="block">{t("bootcamp.plan.outdated")}</strong>}
            {t(plan.outdated ? "bootcamp.plan.outdatedText" : "bootcamp.plan.current")}
          </p>
          <WriteAgain plan={plan} onWrite={() => void write()} />
        </div>
      )}
      {failed && (
        <p role="alert" className="mb-4 text-[13.5px] text-danger">
          {t("bootcamp.error.failed")}
        </p>
      )}
    </>
  );
}
