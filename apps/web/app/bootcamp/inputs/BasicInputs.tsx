"use client";

import { useId, useState, type KeyboardEvent } from "react";
import type { AnswerValue, BootcampQuestion } from "@platform/contracts";
import { localeOf, useT } from "@platform/ui";
import { buttonClass, inputClass, textareaClass } from "../../meetings/ui";
import { readNumber } from "./typedNumber";

/** Every input shows a value and reports the whole changed value; saving is the form's job. */
export interface InputProps<V> {
  value: V;
  onChange: (value: V) => void;
}

export const fieldLabel = "flex flex-col gap-1 text-[13px] font-semibold text-ink-2";

/** Runs `action` on Enter instead of sending the form. */
export const onEnter = (action: () => void) => (e: KeyboardEvent) => {
  // Enter also confirms a word in an input method editor; that one isn't ours.
  if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
  e.preventDefault();
  action();
};

/**
 * A number that may stay empty, which means "not known" and isn't the same as 0. It says so when
 * what was typed isn't a number, or counts as another number than it may look like.
 */
export function NumberInput({ value, onChange, label, max, whole, className = "" }: { value: number | null; onChange: (n: number | null) => void; label: string; max: number; whole?: boolean; className?: string }) {
  const { t, lang } = useT();
  const noteId = useId();
  const [initial] = useState(value === null ? "" : String(value));
  /** What was typed here; undefined until then. */
  const [typed, setTyped] = useState<string>();
  const counted = (read: number) => Math.min(max, whole ? Math.round(read) : read);
  const change = (text: string) => {
    setTyped(text);
    const read = readNumber(text).value;
    onChange(read === null ? null : counted(read));
  };
  const read = readNumber(typed ?? "");
  let note = read.invalid ? t("bootcamp.number.invalid") : "";
  if (read.value !== null && (read.unclear || counted(read.value) !== read.value)) {
    // Every decimal: a rounded note would state another number than the one that counts.
    note = t("bootcamp.number.countedAs", { n: counted(read.value).toLocaleString(localeOf(lang), { maximumFractionDigits: 20 }) });
  }
  return (
    <>
      <input
        inputMode="decimal"
        aria-label={label}
        aria-invalid={read.invalid}
        aria-describedby={note === "" ? undefined : noteId}
        value={typed ?? initial}
        onChange={(e) => change(e.target.value)}
        className={`${inputClass} ${className}`}
      />
      {note !== "" && (
        <span id={noteId} className={`max-w-[220px] text-[12.5px] ${read.invalid ? "text-alert-ink" : "text-ink-2"}`}>
          {note}
        </span>
      )}
    </>
  );
}

export function TextInput({ value, onChange, labelledBy }: InputProps<AnswerValue<"q1">> & { labelledBy: string }) {
  return <textarea rows={6} maxLength={4000} aria-labelledby={labelledBy} value={value.text} onChange={(e) => onChange({ text: e.target.value })} className={textareaClass} />;
}

/** Chips to tap, and people's own ones; also used where each chip is only a word (not a thing with an id). */
export function Chips({ options, value, onChange, label, max = 20 }: { options: readonly string[]; value: readonly string[]; onChange: (v: string[]) => void; label: string; max?: number }) {
  const { t } = useT();
  const [own, setOwn] = useState("");
  const full = value.length >= max;
  const add = () => {
    const name = own.trim();
    if (name !== "" && !full && !value.includes(name)) onChange([...value, name]);
    setOwn("");
  };
  const toggle = (name: string) => onChange(value.includes(name) ? value.filter((v) => v !== name) : [...value, name]);
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-2.5">
      <div className="flex flex-wrap gap-1.5">
        {[...new Set([...options, ...value])].map((name) => (
          <Chip key={name} name={name} on={value.includes(name)} disabled={full && !value.includes(name)} onToggle={() => toggle(name)} />
        ))}
      </div>
      <div className="flex max-w-[420px] gap-2">
        <input maxLength={60} value={own} onChange={(e) => setOwn(e.target.value)} onKeyDown={onEnter(add)} onBlur={add} aria-label={t("bootcamp.addOwn")} placeholder={t("bootcamp.addOwn")} className={inputClass} />
        <button type="button" onClick={add} disabled={own.trim() === "" || full} className={buttonClass}>
          {t("bootcamp.add")}
        </button>
      </div>
    </div>
  );
}

export function Chip({ name, on, disabled, onToggle }: { name: string; on: boolean; disabled?: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={onToggle}
      className={`min-h-9 cursor-pointer rounded-[18px] border px-3.5 text-[13.5px] font-semibold wrap-anywhere disabled:cursor-default disabled:opacity-50 ${on ? "border-brand bg-brand-soft text-brand" : "border-line-strong bg-surface text-ink-2 hover:border-brand"}`}
    >
      {on && <span aria-hidden>✓ </span>}
      {name}
    </button>
  );
}

export function ChipsTextInput({ question, value, onChange }: InputProps<AnswerValue<"q2">> & { question: BootcampQuestion }) {
  const { t, lang } = useT();
  return (
    <div className="flex flex-col gap-4">
      <Chips label={question.text[lang]} options={(question.chips ?? []).map((c) => c[lang])} value={value.chips} onChange={(chips) => onChange({ ...value, chips })} />
      <label className={fieldLabel}>
        {t("bootcamp.more")}
        <textarea rows={3} maxLength={4000} value={value.text} onChange={(e) => onChange({ ...value, text: e.target.value })} className={textareaClass} />
      </label>
    </div>
  );
}

export function ChoiceTextInput({ question, value, onChange }: InputProps<AnswerValue<"q4">> & { question: BootcampQuestion }) {
  const { t, lang } = useT();
  return (
    <div className="flex flex-col gap-4">
      <div role="radiogroup" aria-label={question.text[lang]} className="grid gap-1.5 sm:grid-cols-2">
        {(question.choices ?? []).map((c) => (
          <label key={c.id} className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-[10px] border border-line bg-surface px-3 hover:border-line-strong has-checked:border-brand has-checked:bg-brand-soft">
            <input type="radio" name={question.id} checked={value.choice === c.id} onChange={() => onChange({ ...value, choice: c.id })} className="size-4 accent-brand" />
            {c[lang]}
          </label>
        ))}
      </div>
      <label className={fieldLabel}>
        {t("bootcamp.ownWords")}
        <textarea rows={3} maxLength={4000} value={value.text} onChange={(e) => onChange({ ...value, text: e.target.value })} className={textareaClass} />
      </label>
    </div>
  );
}

export function MeasureInput({ value, onChange }: InputProps<AnswerValue<"q5">>) {
  const { t } = useT();
  const field = (key: "measure" | "now" | "target", max: number) => (
    <label className={fieldLabel}>
      {t(`bootcamp.measure.${key}`)}
      <input maxLength={max} value={value[key]} onChange={(e) => onChange({ ...value, [key]: e.target.value })} placeholder={t(`bootcamp.measure.${key}Example`)} className={inputClass} />
    </label>
  );
  return (
    <div className="flex flex-col gap-3">
      {field("measure", 300)}
      <div className="grid gap-3 sm:grid-cols-2">
        {field("now", 120)}
        {field("target", 120)}
      </div>
    </div>
  );
}

export function LeadInput({ value, onChange }: InputProps<AnswerValue<"q26">>) {
  const { t } = useT();
  return (
    <div className="grid gap-3 sm:grid-cols-[1fr_180px]">
      <label className={fieldLabel}>
        {t("bootcamp.lead.who")}
        <input maxLength={1000} value={value.text} onChange={(e) => onChange({ ...value, text: e.target.value })} className={inputClass} />
      </label>
      <div className={fieldLabel}>
        <span aria-hidden>{t("bootcamp.lead.hours")}</span>
        <NumberInput label={t("bootcamp.lead.hours")} max={168} value={value.hours} onChange={(hours) => onChange({ ...value, hours })} />
      </div>
    </div>
  );
}
