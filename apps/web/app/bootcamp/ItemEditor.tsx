"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { MAP_KINDS, type BootcampMap, type MapEdit, type MapItem, type MapKind } from "@platform/contracts";
import { useT } from "@platform/ui";
import { buttonClass, dangerClass, inputClass, newId, primaryClass } from "../meetings/ui";
import { fieldLabel } from "./inputs/BasicInputs";
import { HowMany } from "./inputs/ConnectionsInput";
import { MAP_COLUMNS } from "./mapLayout";
import { useSentence } from "./useSentence";

/** Saves one edit of the map; false when it couldn't be saved (the map says why). */
export type EditMap = (edit: MapEdit) => Promise<boolean>;

const ACTIONS = ["rename", "connect", "merge", "delete"] as const;
type Action = (typeof ACTIONS)[number];
/** For the only item of its kind: there is nothing to merge it with. */
const ALONE = ["rename", "connect", "delete"] as const;

interface EditorProps {
  item: MapItem;
  map: BootcampMap;
  onEdit: EditMap;
  onSelect: (id: string | undefined) => void;
}

/** Everything a person can do with one item. One form is open at a time, below its button. */
export function ItemEditor({ item, map, onEdit, onSelect }: EditorProps) {
  const { t } = useT();
  const [open, setOpen] = useState<Action>();
  const buttonId = (a: Action) => `edit-${a}-${item.id}`;
  const close = () => {
    if (open !== undefined) document.getElementById(buttonId(open))?.focus();
    setOpen(undefined);
  };
  const save = async (edit: MapEdit) => {
    if (await onEdit(edit)) close();
  };
  const others = map.items.filter((i) => i.kind === item.kind && i.id !== item.id);
  const suggested = item.status === "suggested";
  const remove = async () => {
    if (await onEdit({ op: "delete", id: item.id })) onSelect(undefined);
  };
  const keep = async () => {
    // The button is gone once it's kept, so the focus goes to the next one.
    if (await onEdit({ op: "confirm", id: item.id })) document.getElementById(buttonId("rename"))?.focus();
  };
  const labels: Record<Action, string> = { rename: t(suggested ? "bootcamp.edit.edit" : "bootcamp.edit.rename"), connect: t("bootcamp.edit.connect"), merge: t("bootcamp.edit.merge"), delete: t("bootcamp.edit.delete") };
  return (
    <div className="mt-3 border-t border-line pt-3">
      <div role="group" aria-label={t("bootcamp.edit.actions", { name: item.name })} className="flex flex-wrap gap-1.5">
        {suggested && (
          <button type="button" onClick={() => void keep()} className={primaryClass}>
            {t("bootcamp.edit.keep")}
          </button>
        )}
        {(others.length > 0 ? ACTIONS : ALONE).map((a) => (
          <button key={a} id={buttonId(a)} type="button" aria-expanded={open === a} onClick={() => setOpen(open === a ? undefined : a)} className={buttonClass}>
            {labels[a]}
          </button>
        ))}
      </div>
      {open === "rename" && <Rename item={item} onSave={save} onCancel={close} />}
      {open === "connect" && <Connect item={item} map={map} onSave={save} onCancel={close} />}
      {open === "merge" && (
        <Merge
          item={item}
          others={others}
          onCancel={close}
          onSave={async (edit) => {
            if (await onEdit(edit)) onSelect(edit.into);
          }}
        />
      )}
      {open === "delete" && <Delete item={item} map={map} onDelete={remove} onCancel={close} />}
    </div>
  );
}

function EditForm({ label, submit, onSubmit, onCancel, disabled, danger, children }: { label: string; submit: string; onSubmit: () => Promise<void>; onCancel: () => void; disabled?: boolean; danger?: boolean; children: ReactNode }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || disabled) return;
    setBusy(true);
    await onSubmit();
    setBusy(false);
  };
  return (
    <form
      aria-label={label}
      onSubmit={(e) => void send(e)}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onCancel();
      }}
      className="mt-3 flex flex-col gap-3 rounded-[12px] border border-line bg-surface p-3"
    >
      {children}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy || disabled} className={danger ? dangerClass : primaryClass}>
          {submit}
        </button>
        <button type="button" autoFocus={danger} onClick={onCancel} className={buttonClass}>
          {t("bootcamp.cancel")}
        </button>
      </div>
    </form>
  );
}

function Rename({ item, onSave, onCancel }: { item: MapItem; onSave: (edit: MapEdit) => Promise<void>; onCancel: () => void }) {
  const { t } = useT();
  const [name, setName] = useState(item.name);
  return (
    <EditForm label={t("bootcamp.edit.rename")} submit={t("bootcamp.edit.save")} disabled={name.trim() === ""} onSubmit={() => onSave({ op: "rename", id: item.id, name })} onCancel={onCancel}>
      <label className={fieldLabel}>
        {t("bootcamp.edit.name")}
        <input autoFocus maxLength={120} value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
      </label>
    </EditForm>
  );
}

type MergeEdit = Extract<MapEdit, { op: "merge" }>;
function Merge({ item, others, onSave, onCancel }: { item: MapItem; others: readonly MapItem[]; onSave: (edit: MergeEdit) => Promise<void>; onCancel: () => void }) {
  const { t } = useT();
  const [into, setInto] = useState(others[0]?.id ?? "");
  return (
    <EditForm label={t("bootcamp.edit.merge")} submit={t("bootcamp.edit.mergeDo")} onSubmit={() => onSave({ op: "merge", id: item.id, into })} onCancel={onCancel}>
      <label className={fieldLabel}>
        {t("bootcamp.edit.mergeInto", { name: item.name })}
        <select autoFocus value={into} onChange={(e) => setInto(e.target.value)} className={inputClass}>
          {others.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      </label>
      <p className="text-[13px] text-muted">{t("bootcamp.edit.mergeText")}</p>
    </EditForm>
  );
}

function ItemPicker({ label, map, value, onChange }: { label: string; map: BootcampMap; value: string; onChange: (id: string) => void }) {
  const { t } = useT();
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={`${inputClass} min-w-0 flex-1`}>
      {MAP_COLUMNS.map((kind) => {
        const items = map.items.filter((i) => i.kind === kind);
        return items.length === 0 ? null : (
          <optgroup key={kind} label={t(`bootcamp.kinds.${kind}`)}>
            {items.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </optgroup>
        );
      })}
    </select>
  );
}

function Connect({ item, map, onSave, onCancel }: { item: MapItem; map: BootcampMap; onSave: (edit: MapEdit) => Promise<void>; onCancel: () => void }) {
  const { t } = useT();
  const [link, setLink] = useState({ from: item.id, fromMany: false, verb: "", to: map.items.find((i) => i.id !== item.id)?.id ?? item.id, toMany: true });
  return (
    <EditForm label={t("bootcamp.edit.connect")} submit={t("bootcamp.edit.connectDo")} disabled={link.verb.trim() === ""} onSubmit={() => onSave({ op: "connect", id: newId(), ...link })} onCancel={onCancel}>
      <div className="flex gap-2">
        <HowMany label={t("bootcamp.howManyFrom")} many={link.fromMany} onChange={(fromMany) => setLink({ ...link, fromMany })} />
        <ItemPicker label={t("bootcamp.from")} map={map} value={link.from} onChange={(from) => setLink({ ...link, from })} />
      </div>
      <input autoFocus aria-label={t("bootcamp.verb")} placeholder={t("bootcamp.verbExample")} maxLength={60} value={link.verb} onChange={(e) => setLink({ ...link, verb: e.target.value })} className={inputClass} />
      <div className="flex gap-2">
        <HowMany label={t("bootcamp.howManyTo")} many={link.toMany} onChange={(toMany) => setLink({ ...link, toMany })} />
        <ItemPicker label={t("bootcamp.to")} map={map} value={link.to} onChange={(to) => setLink({ ...link, to })} />
      </div>
    </EditForm>
  );
}

function Delete({ item, map, onDelete, onCancel }: { item: MapItem; map: BootcampMap; onDelete: () => Promise<void>; onCancel: () => void }) {
  const { t } = useT();
  const sentence = useSentence(map);
  const lost = map.links.filter((l) => l.from === item.id || l.to === item.id);
  return (
    <EditForm danger label={t("bootcamp.edit.delete")} submit={t("bootcamp.edit.deleteDo", { name: item.name })} onSubmit={onDelete} onCancel={onCancel}>
      {lost.length === 0 ? (
        <p className="text-[14px]">{t("bootcamp.edit.deleteText")}</p>
      ) : (
        <div className="text-[14px]">
          <p>{t("bootcamp.edit.deleteLinks")}</p>
          <ul className="m-0 mt-1 list-disc pl-5">
            {lost.map((l) => (
              <li key={l.id}>{sentence(l)}</li>
            ))}
          </ul>
        </div>
      )}
    </EditForm>
  );
}

const isKind = (v: string): v is MapKind => MAP_KINDS.some((k) => k === v);

/** Adds an item of any kind. */
export function AddItem({ onEdit, onAdded }: { onEdit: EditMap; onAdded: (id: string) => void }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<MapKind>("entity");
  const [name, setName] = useState("");
  const close = () => {
    document.getElementById("map-add")?.focus();
    setOpen(false);
  };
  const add = async () => {
    const id = newId();
    if (!(await onEdit({ op: "add", kind, id, name }))) return;
    setOpen(false);
    setName("");
    onAdded(`${kind}:${id}`);
  };
  return (
    <div className="mb-3 max-w-[520px]">
      <button id="map-add" type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={buttonClass}>
        <span aria-hidden>＋ </span>
        {t("bootcamp.edit.add")}
      </button>
      {open && (
      <EditForm label={t("bootcamp.edit.add")} submit={t("bootcamp.add")} disabled={name.trim() === ""} onSubmit={add} onCancel={close}>
        <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
          <label className={fieldLabel}>
            {t("bootcamp.edit.kind")}
            <select aria-label={t("bootcamp.edit.kind")} value={kind} onChange={(e) => isKind(e.target.value) && setKind(e.target.value)} className={inputClass}>
              {MAP_COLUMNS.map((k) => (
                <option key={k} value={k}>
                  {t(`bootcamp.kind.${k}`)}
                </option>
              ))}
            </select>
          </label>
          <label className={fieldLabel}>
            {t("bootcamp.edit.name")}
            <input autoFocus maxLength={120} value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
          </label>
        </div>
      </EditForm>
      )}
    </div>
  );
}
