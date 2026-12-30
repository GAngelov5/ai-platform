"use client";

import type { AnswerValue, BootcampQuestion } from "@platform/contracts";
import { useT } from "@platform/ui";
import { inputClass, textareaClass } from "../../meetings/ui";
import { fieldLabel, type InputProps } from "./BasicInputs";
import type { Named } from "./ListInput";
import { NeedsEarlier } from "./NeedsEarlier";

interface StepProps {
  question: BootcampQuestion;
  steps: readonly Named[];
  onGo: (position: string) => void;
}

const optionClass = "flex wrap-anywhere min-h-10 cursor-pointer items-center gap-2.5 rounded-[10px] border border-line bg-surface px-3 py-2 hover:border-line-strong has-checked:border-brand has-checked:bg-brand-soft";

function More({ text, onChange }: { text: string; onChange: (text: string) => void }) {
  const { t } = useT();
  return (
    <label className={fieldLabel}>
      {t("bootcamp.more")}
      <textarea rows={3} maxLength={1000} value={text} onChange={(e) => onChange(e.target.value)} className={textareaClass} />
    </label>
  );
}

const without = (ids: readonly string[], id: string) => ids.filter((x) => x !== id);

/** Question 17: the step where work waits longest. */
export function StepPicker({ question, steps, value, onChange, onGo }: InputProps<AnswerValue<"q17">> & StepProps) {
  const { lang } = useT();
  return (
    <div className="flex flex-col gap-4">
      {steps.length === 0 ? (
        <NeedsEarlier ids={["q16"]} onGo={onGo} />
      ) : (
        <div role="radiogroup" aria-label={question.text[lang]} className="flex flex-col gap-1.5">
          {steps.map((s) => (
            <label key={s.id} className={optionClass}>
              <input type="radio" name={question.id} checked={value.stepId === s.id} onChange={() => onChange({ ...value, stepId: s.id })} className="size-4 shrink-0 accent-brand" />
              {s.name}
            </label>
          ))}
        </div>
      )}
      <More text={value.text} onChange={(text) => onChange({ ...value, text })} />
    </div>
  );
}

/** Question 18: the steps where something is typed in twice. */
export function StepsPicker({ question, steps, value, onChange, onGo }: InputProps<AnswerValue<"q18">> & StepProps) {
  const { lang } = useT();
  const toggle = (id: string) => onChange({ ...value, stepIds: value.stepIds.includes(id) ? without(value.stepIds, id) : [...value.stepIds, id] });
  return (
    <div className="flex flex-col gap-4">
      {steps.length === 0 ? (
        <NeedsEarlier ids={["q16"]} onGo={onGo} />
      ) : (
        <div role="group" aria-label={question.text[lang]} className="flex flex-col gap-1.5">
          {steps.map((s) => (
            <label key={s.id} className={optionClass}>
              <input type="checkbox" checked={value.stepIds.includes(s.id)} onChange={() => toggle(s.id)} className="size-4 shrink-0 accent-brand" />
              {s.name}
            </label>
          ))}
        </div>
      )}
      <More text={value.text} onChange={(text) => onChange({ ...value, text })} />
    </div>
  );
}

/** Question 19: the steps that need an approval, and whose. */
export function ApprovalsInput({ question, steps, value, onChange, onGo }: InputProps<AnswerValue<"q19">> & StepProps) {
  const { t, lang } = useT();
  if (steps.length === 0) return <NeedsEarlier ids={["q16"]} onGo={onGo} />;
  const others = (id: string) => value.approvals.filter((a) => a.stepId !== id);
  return (
    <div role="group" aria-label={question.text[lang]} className="flex flex-col gap-1.5">
      {steps.map((s) => {
        const approval = value.approvals.find((a) => a.stepId === s.id);
        return (
          <div key={s.id} className="flex flex-wrap items-center gap-2">
            <label className={`${optionClass} min-w-[220px] flex-1`}>
              <input type="checkbox" checked={approval !== undefined} onChange={() => onChange({ approvals: approval === undefined ? [...value.approvals, { stepId: s.id, who: "" }] : others(s.id) })} className="size-4 shrink-0 accent-brand" />
              {s.name}
            </label>
            {approval !== undefined && (
              <input
                aria-label={t("bootcamp.approverOf", { name: s.name })}
                placeholder={t("bootcamp.approver")}
                maxLength={120}
                value={approval.who}
                onChange={(e) => onChange({ approvals: value.approvals.map((a) => (a.stepId === s.id ? { ...a, who: e.target.value } : a)) })}
                className={`${inputClass} !w-[220px]`}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
