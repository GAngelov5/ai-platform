"use client";

import { useRef, useState, type FocusEvent } from "react";
import type { AnswerValue } from "@platform/contracts";
import { useT } from "@platform/ui";
import { buttonClass, inputClass, newId } from "../../meetings/ui";
import { onEnter, type InputProps } from "./BasicInputs";
import type { Named } from "./ListInput";
import { NeedsEarlier } from "./NeedsEarlier";

type Link = AnswerValue<"q14">["links"][number];

const MAX_LINKS = 60;

export function HowMany({ label, many, onChange }: { label: string; many: boolean; onChange: (many: boolean) => void }) {
  const { t } = useT();
  return (
    <select aria-label={label} value={many ? "many" : "one"} onChange={(e) => onChange(e.target.value === "many")} className={`${inputClass} !w-auto`}>
      <option value="one">{t("bootcamp.one")}</option>
      <option value="many">{t("bootcamp.many")}</option>
    </select>
  );
}

function ThingPicker({ label, things, value, onChange }: { label: string; things: readonly Named[]; value: string; onChange: (id: string) => void }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={`${inputClass} !w-auto max-w-[200px]`}>
      {things.map((x) => (
        <option key={x.id} value={x.id}>
          {x.name}
        </option>
      ))}
    </select>
  );
}

/** Question 14: sentences such as "One Customer places many Orders". */
export function ConnectionsInput({ things, value, onChange, onGo }: InputProps<AnswerValue<"q14">> & { things: readonly Named[]; onGo: (position: string) => void }) {
  const { t } = useT();
  const [first, second] = things;
  const blank = (): Link => ({ id: newId(), fromId: first?.id ?? "", fromMany: false, verb: "", toId: second?.id ?? first?.id ?? "", toMany: true });
  /** A new sentence, or a saved one being changed; that one stays in the answer until its change replaces it. */
  const [draft, setDraft] = useState<Link>(blank);
  const verb = useRef<HTMLInputElement>(null);
  if (first === undefined) return <NeedsEarlier ids={["q10"]} onGo={onGo} />;

  const name = (id: string) => things.find((x) => x.id === id)?.name;
  // Things removed since take their sentences with them.
  const links = value.links.filter((l) => name(l.fromId) !== undefined && name(l.toId) !== undefined);
  const changing = links.some((l) => l.id === draft.id);
  const full = links.length >= MAX_LINKS && !changing;
  const add = () => {
    if (draft.verb.trim() === "" || full) return;
    onChange({ links: changing ? links.map((l) => (l.id === draft.id ? draft : l)) : [...links, draft] });
    setDraft(blank());
  };
  /** A finished sentence is kept when the person moves on without pressing Add. */
  const leave = (e: FocusEvent<HTMLFieldSetElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget)) add();
  };
  const sentence = (l: Link) => t("bootcamp.sentence", { fromCount: t(l.fromMany ? "bootcamp.many" : "bootcamp.one"), from: name(l.fromId) ?? "", verb: l.verb, toCount: t(l.toMany ? "bootcamp.manyLower" : "bootcamp.oneLower"), to: name(l.toId) ?? "" });

  return (
    <div className="flex flex-col gap-4">
      {links.length > 0 && (
        <ul aria-label={t("bootcamp.connections")} className="m-0 flex list-none flex-col gap-1.5 p-0">
          {links.map((l) => (
            <li key={l.id} className="flex items-center gap-2 rounded-[10px] border border-line bg-canvas px-3 py-1.5">
              <span className="min-w-0 flex-1 break-words">{sentence(l)}</span>
              <button
                type="button"
                onClick={() => {
                  setDraft(l);
                  verb.current?.focus();
                }}
                aria-label={t("bootcamp.changeNamed", { name: sentence(l) })}
                className={buttonClass}
              >
                {t("bootcamp.change")}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (draft.id === l.id) setDraft(blank());
                  onChange({ links: links.filter((x) => x.id !== l.id) });
                }}
                aria-label={t("bootcamp.removeNamed", { name: sentence(l) })}
                className={buttonClass}
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      {!full && (
        <fieldset onBlur={leave} className="m-0 flex flex-wrap items-center gap-2 rounded-[12px] border border-line p-3">
          <legend className="px-1 text-[13px] font-semibold text-ink-2">{t("bootcamp.newSentence")}</legend>
          <HowMany label={t("bootcamp.howManyFrom")} many={draft.fromMany} onChange={(fromMany) => setDraft({ ...draft, fromMany })} />
          <ThingPicker label={t("bootcamp.from")} things={things} value={draft.fromId} onChange={(fromId) => setDraft({ ...draft, fromId })} />
          <input ref={verb} aria-label={t("bootcamp.verb")} placeholder={t("bootcamp.verbExample")} maxLength={60} value={draft.verb} onChange={(e) => setDraft({ ...draft, verb: e.target.value })} onKeyDown={onEnter(add)} className={`${inputClass} !w-[170px]`} />
          <HowMany label={t("bootcamp.howManyTo")} many={draft.toMany} onChange={(toMany) => setDraft({ ...draft, toMany })} />
          <ThingPicker label={t("bootcamp.to")} things={things} value={draft.toId} onChange={(toId) => setDraft({ ...draft, toId })} />
          <button type="button" onClick={add} disabled={draft.verb.trim() === ""} className={buttonClass}>
            {t(changing ? "bootcamp.edit.save" : "bootcamp.add")}
          </button>
        </fieldset>
      )}
    </div>
  );
}
