"use client";

import type { AnswerValue } from "@platform/contracts";
import { useT } from "@platform/ui";
import { inputClass } from "../../meetings/ui";
import { fieldLabel, type InputProps } from "./BasicInputs";
import { PickOne } from "./GridInput";
import { EditableList, type Named } from "./ListInput";

/** Question 16: one process, from what starts it to who receives the result. */
export function StepsInput({ teams, things, value, onChange }: InputProps<AnswerValue<"q16">> & { teams: readonly Named[]; things: readonly Named[] }) {
  const { t } = useT();
  const field = (key: "name" | "start" | "receiver", max: number) => (
    <label className={fieldLabel}>
      {t(`bootcamp.process.${key}`)}
      <input maxLength={max} value={value[key]} onChange={(e) => onChange({ ...value, [key]: e.target.value })} placeholder={t(`bootcamp.process.${key}Example`)} className={inputClass} />
    </label>
  );
  return (
    <div className="flex flex-col gap-4">
      {field("name", 120)}
      {field("start", 300)}
      <div className="flex flex-col gap-1.5">
        <p className="text-[13px] font-semibold text-ink-2">{t("bootcamp.steps")}</p>
        <EditableList
          label={t("bootcamp.steps")}
          addLabel={t("bootcamp.addStep")}
          items={value.steps}
          onChange={(steps) => onChange({ ...value, steps })}
          make={(step) => ({ ...step, teamId: null, thingId: null })}
          max={30}
          nameMax={120}
          extra={(step, update) =>
            (teams.length > 0 || things.length > 0) && (
              <div className="ml-6 grid gap-2 sm:grid-cols-2">
                {teams.length > 0 && (
                  <div className={fieldLabel}>
                    <span aria-hidden>{t("bootcamp.doneBy")}</span>
                    <PickOne label={t("bootcamp.doneByOf", { name: step.name })} options={teams} value={step.teamId} onChange={(teamId) => update({ teamId })} />
                  </div>
                )}
                {things.length > 0 && (
                  <div className={fieldLabel}>
                    <span aria-hidden>{t("bootcamp.worksWith")}</span>
                    <PickOne label={t("bootcamp.worksWithOf", { name: step.name })} options={things} value={step.thingId} onChange={(thingId) => update({ thingId })} />
                  </div>
                )}
              </div>
            )
          }
        />
      </div>
      {field("receiver", 300)}
    </div>
  );
}
