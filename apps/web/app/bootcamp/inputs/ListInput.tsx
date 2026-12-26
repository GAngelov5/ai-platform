"use client";

import { useState, type ReactNode } from "react";
import type { AnswerValue } from "@platform/contracts";
import { useT } from "@platform/ui";
import { buttonClass, inputClass, newId } from "../../meetings/ui";
import { fieldLabel, NumberInput, onEnter, type InputProps } from "./BasicInputs";

export interface Named {
  id: string;
  name: string;
}

export const iconButton = `${buttonClass} min-w-9 px-2`;

/** The list with the item at `from` moved to `to`. */
export const moved = <T,>(items: readonly T[], from: number, to: number): T[] => {
  const next = [...items];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
};

/** A name that can be corrected. It is never saved empty: an emptied field gets its name back. */
function NameField({ value, label, max, onRename }: { value: string; label: string; max: number; onRename: (name: string) => void }) {
  const [raw, setRaw] = useState(value);
  const change = (text: string) => {
    setRaw(text);
    if (text.trim() !== "") onRename(text);
  };
  return <input aria-label={label} maxLength={max} value={raw} onChange={(e) => change(e.target.value)} onKeyDown={onEnter(() => setRaw(value))} onBlur={() => setRaw(value)} className={inputClass} />;
}

/** Adds what is typed on Enter, on the button, and when the field is left, so nothing typed is lost. */
export function AddField({ label, max, disabled, onAdd }: { label: string; max: number; disabled?: boolean; onAdd: (name: string) => void }) {
  const { t } = useT();
  const [raw, setRaw] = useState("");
  const add = () => {
    const name = raw.trim();
    if (name !== "" && !disabled) onAdd(name);
    setRaw("");
  };
  return (
    <div className="flex max-w-[460px] gap-2">
      <input aria-label={label} placeholder={label} maxLength={max} disabled={disabled} value={raw} onChange={(e) => setRaw(e.target.value)} onKeyDown={onEnter(add)} onBlur={add} className={inputClass} />
      <button type="button" onClick={add} disabled={disabled} className={buttonClass}>
        {t("bootcamp.add")}
      </button>
    </div>
  );
}

/** An ordered list of named things: correct a name, move with buttons, remove, add. A corrected name keeps its id. */
export function EditableList<T extends Named>({
  label,
  addLabel,
  items,
  onChange,
  make,
  extra,
  max,
  nameMax = 80,
}: {
  label: string;
  addLabel: string;
  items: readonly T[];
  onChange: (items: T[]) => void;
  make: (item: Named) => T;
  /** More controls for one item. */
  extra?: (item: T, update: (change: Partial<T>) => void) => ReactNode;
  max: number;
  nameMax?: number;
}) {
  const { t } = useT();
  const update = (id: string, change: Partial<T>) => onChange(items.map((i) => (i.id === id ? { ...i, ...change } : i)));
  const rename = (id: string, name: string) => onChange(items.map((i) => (i.id === id ? { ...i, name } : i)));
  return (
    <div className="flex flex-col gap-2.5">
      {items.length > 0 && (
        <ol aria-label={label} className="m-0 flex list-none flex-col gap-2 p-0">
          {items.map((item, i) => (
            <li key={item.id} className="flex flex-col gap-2 rounded-[10px] border border-line bg-canvas p-2">
              <div className="flex items-center gap-1.5">
                <span aria-hidden className="w-5 text-center text-[13px] text-muted tabular-nums">
                  {i + 1}
                </span>
                <NameField value={item.name} label={t("bootcamp.nameOf", { n: i + 1 })} max={nameMax} onRename={(name) => rename(item.id, name)} />
                <button type="button" aria-label={t("bootcamp.moveUp", { name: item.name })} disabled={i === 0} onClick={() => onChange(moved(items, i, i - 1))} className={iconButton}>
                  ↑
                </button>
                <button type="button" aria-label={t("bootcamp.moveDown", { name: item.name })} disabled={i === items.length - 1} onClick={() => onChange(moved(items, i, i + 1))} className={iconButton}>
                  ↓
                </button>
                <button type="button" aria-label={t("bootcamp.removeNamed", { name: item.name })} onClick={() => onChange(items.filter((x) => x.id !== item.id))} className={iconButton}>
                  ✕
                </button>
              </div>
              {extra?.(item, (change) => update(item.id, change))}
            </li>
          ))}
        </ol>
      )}
      {items.length < max ? <AddField label={addLabel} max={nameMax} onAdd={(name) => onChange([...items, make({ id: newId(), name })])} /> : <p className="text-[13px] text-muted">{t("bootcamp.listFull", { n: max })}</p>}
    </div>
  );
}

/** Question 6: teams, and how many people are in each. */
export function TeamsInput({ value, onChange }: InputProps<AnswerValue<"q6">>) {
  const { t } = useT();
  return (
    <EditableList
      label={t("bootcamp.teams")}
      addLabel={t("bootcamp.addTeam")}
      items={value.teams}
      onChange={(teams) => onChange({ teams })}
      make={(team) => ({ ...team, people: null })}
      max={30}
      extra={(team, update) => (
        <div className={`${fieldLabel} ml-6 !flex-row items-center gap-2`}>
          <span aria-hidden>{t("bootcamp.people")}</span>
          <NumberInput whole label={t("bootcamp.peopleIn", { name: team.name })} max={100_000} value={team.people} onChange={(people) => update({ people })} className="!w-24" />
        </div>
      )}
    />
  );
}
