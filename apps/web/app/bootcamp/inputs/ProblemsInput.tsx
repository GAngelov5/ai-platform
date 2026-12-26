"use client";

import type { ReactNode } from "react";
import { FREQUENCY_UNITS, MAX_PROBLEMS, type AnswerValue, type BootcampQuestion, type FrequencyUnit } from "@platform/contracts";
import { useT } from "@platform/ui";
import { inputClass, textareaClass } from "../../meetings/ui";
import { Chips, fieldLabel, NumberInput, type InputProps } from "./BasicInputs";
import { EditableList, type Named } from "./ListInput";
import { NeedsEarlier } from "./NeedsEarlier";

/** Question 20: what went wrong or took too long. */
export function ProblemsInput({ value, onChange }: InputProps<AnswerValue<"q20">>) {
  const { t } = useT();
  return (
    <EditableList
      label={t("bootcamp.problems")}
      addLabel={t("bootcamp.addProblem")}
      items={value.problems}
      onChange={(problems) => onChange({ problems })}
      make={(problem) => ({ ...problem, description: "" })}
      max={MAX_PROBLEMS}
      nameMax={120}
      extra={(problem, update) => (
        <textarea
          rows={2}
          maxLength={1500}
          aria-label={t("bootcamp.whatHappenedIn", { name: problem.name })}
          placeholder={t("bootcamp.whatHappened")}
          value={problem.description}
          onChange={(e) => update({ description: e.target.value })}
          className={`${textareaClass} ml-6 !w-auto`}
        />
      )}
    />
  );
}

interface PerProblemProps {
  problems: readonly Named[];
  onGo: (position: string) => void;
}

/** The same questions for each problem named in question 20. */
function PerProblem({ problems, onGo, children }: PerProblemProps & { children: (problem: Named) => ReactNode }) {
  if (problems.length === 0) return <NeedsEarlier ids={["q20"]} onGo={onGo} />;
  return (
    <div className="flex flex-col gap-3">
      {problems.map((p) => (
        <fieldset key={p.id} className="m-0 min-w-0 rounded-[12px] border border-line p-3.5">
          <legend className="max-w-full px-1 font-bold wrap-anywhere">{p.name}</legend>
          {children(p)}
        </fieldset>
      ))}
    </div>
  );
}

/** The rows with this one replaced, and without those of problems removed since: nobody can see them, and they count for the limit. */
const withRow = <T extends { problemId: string }>(rows: readonly T[], row: T, problems: readonly Named[]): T[] => [...rows.filter((r) => r.problemId !== row.problemId && problems.some((p) => p.id === r.problemId)), row];

const isUnit = (v: string): v is FrequencyUnit => FREQUENCY_UNITS.some((u) => u === v);

/** Question 21: how often, how long and for how many people. An empty figure means "not known", not 0. */
export function FiguresInput({ problems, value, onChange, onGo }: InputProps<AnswerValue<"q21">> & PerProblemProps) {
  const { t } = useT();
  return (
    <div className="flex flex-col gap-3">
      <PerProblem problems={problems} onGo={onGo}>
        {({ id }) => {
          const row = value.figures.find((f) => f.problemId === id) ?? { problemId: id, times: null, per: "week", minutes: null, people: null };
          const change = (next: Partial<typeof row>) => onChange({ figures: withRow(value.figures, { ...row, ...next }, problems) });
          const number = (key: "times" | "minutes" | "people") => (
            <div className={fieldLabel}>
              <span aria-hidden>{t(`bootcamp.figures.${key}`)}</span>
              <NumberInput label={t(`bootcamp.figures.${key}`)} max={100_000} value={row[key]} onChange={(n) => change({ [key]: n })} />
            </div>
          );
          return (
            <div className="grid gap-3 sm:grid-cols-4">
              {number("times")}
              <label className={fieldLabel}>
                {t("bootcamp.figures.per")}
                <select aria-label={t("bootcamp.figures.per")} value={row.per} onChange={(e) => isUnit(e.target.value) && change({ per: e.target.value })} className={inputClass}>
                  {FREQUENCY_UNITS.map((unit) => (
                    <option key={unit} value={unit}>
                      {t(`bootcamp.per.${unit}`)}
                    </option>
                  ))}
                </select>
              </label>
              {number("minutes")}
              {number("people")}
            </div>
          );
        }}
      </PerProblem>
      {problems.length > 0 && <p className="text-[13px] text-muted">{t("bootcamp.figures.empty")}</p>}
    </div>
  );
}

/** Question 22: what each problem leads to. */
export function EffectsInput({ question, problems, value, onChange, onGo }: InputProps<AnswerValue<"q22">> & PerProblemProps & { question: BootcampQuestion }) {
  const { t, lang } = useT();
  return (
    <PerProblem problems={problems} onGo={onGo}>
      {({ id, name }) => {
        const row = value.effects.find((e) => e.problemId === id) ?? { problemId: id, chips: [], text: "" };
        const change = (next: Partial<typeof row>) => onChange({ effects: withRow(value.effects, { ...row, ...next }, problems) });
        return (
          <div className="flex flex-col gap-3">
            <Chips label={t("bootcamp.about", { name })} options={(question.chips ?? []).map((c) => c[lang])} value={row.chips} onChange={(chips) => change({ chips })} />
            <label className={fieldLabel}>
              {t("bootcamp.more")}
              <textarea rows={2} maxLength={1000} value={row.text} onChange={(e) => change({ text: e.target.value })} className={textareaClass} />
            </label>
          </div>
        );
      }}
    </PerProblem>
  );
}

/** Question 23: why each problem happens, and what was tried. */
export function CausesInput({ problems, value, onChange, onGo }: InputProps<AnswerValue<"q23">> & PerProblemProps) {
  const { t } = useT();
  return (
    <PerProblem problems={problems} onGo={onGo}>
      {({ id }) => {
        const row = value.causes.find((c) => c.problemId === id) ?? { problemId: id, why: "", tried: "" };
        const field = (key: "why" | "tried") => (
          <label className={fieldLabel}>
            {t(`bootcamp.cause.${key}`)}
            <textarea rows={3} maxLength={1500} value={row[key]} onChange={(e) => onChange({ causes: withRow(value.causes, { ...row, [key]: e.target.value }, problems) })} className={textareaClass} />
          </label>
        );
        return (
          <div className="grid gap-3 sm:grid-cols-2">
            {field("why")}
            {field("tried")}
          </div>
        );
      }}
    </PerProblem>
  );
}
