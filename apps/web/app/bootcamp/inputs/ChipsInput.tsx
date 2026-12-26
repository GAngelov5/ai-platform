"use client";

import { useState } from "react";
import { MAX_DETAILS, type AnswerValue, type BootcampQuestion } from "@platform/contracts";
import { useT } from "@platform/ui";
import { newId, textareaClass } from "../../meetings/ui";
import { Chip, fieldLabel, type InputProps } from "./BasicInputs";
import { EditableList, type Named } from "./ListInput";
import { NeedsEarlier } from "./NeedsEarlier";

const itself = (item: Named) => item;

/**
 * Ready names to tap, over a list where they can be corrected and people add their own. A name
 * tapped off and on again gets its old id back, so what is attached to it isn't lost by a slip.
 */
export function NamedChips({ label, addLabel, options, items, onChange, max }: { label: string; addLabel: string; options: readonly string[]; items: readonly Named[]; onChange: (items: Named[]) => void; max: number }) {
  const [known] = useState(() => new Map(items.map((i) => [i.name, i.id])));
  const change = (next: Named[]) => {
    for (const i of next) known.set(i.name, i.id);
    onChange(next);
  };
  const toggle = (name: string) => {
    if (items.some((i) => i.name === name)) {
      change(items.filter((i) => i.name !== name));
      return;
    }
    const old = known.get(name);
    change([...items, { id: old === undefined || items.some((i) => i.id === old) ? newId() : old, name }]);
  };
  return (
    <div className="flex flex-col gap-3">
      <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
        {options.map((name) => {
          const on = items.some((i) => i.name === name);
          return <Chip key={name} name={name} on={on} disabled={!on && items.length >= max} onToggle={() => toggle(name)} />;
        })}
      </div>
      <EditableList label={label} addLabel={addLabel} items={items} onChange={change} make={itself} max={max} />
    </div>
  );
}

/** Questions 7 and 10: tools, and the things records are kept of. */
export function ItemsInput({ question, value, onChange }: InputProps<AnswerValue<"q7">> & { question: BootcampQuestion }) {
  const { t, lang } = useT();
  return <NamedChips label={question.text[lang]} addLabel={t("bootcamp.addOwn")} options={(question.chips ?? []).map((c) => c[lang])} items={value.items} onChange={(items) => onChange({ items })} max={40} />;
}

type Rows = readonly { thingId: string; items: Named[] }[];

/** Questions 12 and 13: names per thing (what is written down, or its stages in order). */
export function PerThingInput({
  question,
  things,
  rows,
  onChange,
  onGo,
}: {
  question: BootcampQuestion;
  things: readonly Named[];
  rows: Rows;
  onChange: (rows: Rows) => void;
  onGo: (position: string) => void;
}) {
  const { t, lang } = useT();
  if (things.length === 0) return <NeedsEarlier ids={["q10"]} onGo={onGo} />;
  const of = (thingId: string) => rows.find((r) => r.thingId === thingId)?.items ?? [];
  const used = rows.reduce((n, r) => n + r.items.length, 0);
  return (
    <div className="flex flex-col gap-2">
      {things.map((thing, i) => {
        const items = of(thing.id);
        return (
          <details key={thing.id} open={i === 0 || undefined} className="rounded-[12px] border border-line px-3.5 py-2.5">
            <summary className="cursor-pointer font-bold wrap-anywhere">
              {thing.name} <span className="font-normal text-muted">{items.length > 0 ? `· ${items.map((x) => x.name).join(", ")}` : ""}</span>
            </summary>
            <div className="pt-3">
              <NamedChips
                label={t("bootcamp.about", { name: thing.name })}
                addLabel={t("bootcamp.addFor", { name: thing.name })}
                options={(question.chips ?? []).map((c) => c[lang])}
                items={items}
                onChange={(next) => onChange([...rows.filter((r) => r.thingId !== thing.id), { thingId: thing.id, items: next }])}
                max={Math.min(40, items.length + MAX_DETAILS - used)}
              />
            </div>
          </details>
        );
      })}
    </div>
  );
}

/** Question 15: which things have duplicates or several names. */
export function DuplicatesInput({ question, things, value, onChange, onGo }: InputProps<AnswerValue<"q15">> & { question: BootcampQuestion; things: readonly Named[]; onGo: (position: string) => void }) {
  const { t, lang } = useT();
  const toggle = (id: string) => onChange({ ...value, thingIds: value.thingIds.includes(id) ? value.thingIds.filter((x) => x !== id) : [...value.thingIds, id] });
  return (
    <div className="flex flex-col gap-4">
      {things.length === 0 ? (
        <NeedsEarlier ids={["q10"]} onGo={onGo} />
      ) : (
        <div role="group" aria-label={question.text[lang]} className="flex flex-wrap gap-1.5">
          {things.map((x) => (
            <Chip key={x.id} name={x.name} on={value.thingIds.includes(x.id)} onToggle={() => toggle(x.id)} />
          ))}
        </div>
      )}
      <label className={fieldLabel}>
        {t("bootcamp.more")}
        <textarea rows={3} maxLength={4000} value={value.text} onChange={(e) => onChange({ ...value, text: e.target.value })} className={textareaClass} />
      </label>
    </div>
  );
}
