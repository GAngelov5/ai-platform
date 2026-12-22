"use client";

import { useMemo, useState } from "react";
import { PROTOCOL_LABELS, type MeetingDetail, type MeetingProtocol } from "@platform/contracts";
import { useT } from "@platform/ui";
import { bodyOf, docWords, saveProtocol, type ProtocolBody, type ProtocolPointBody, type ProtocolTaskBody } from "./protocol";
import { buttonClass, dangerClass, inputClass, newId, primaryClass, textareaClass } from "./ui";

const card = "rounded-[14px] border border-line bg-surface p-4";
const fieldLabel = "flex min-w-0 flex-col gap-1 text-[13px] font-semibold text-ink-2";
const sectionTitle = "m-0 mb-3 text-[12px] font-bold tracking-wide text-muted uppercase";

const labelOf = (value: string) => PROTOCOL_LABELS.find((l) => l === value) ?? "info";

/**
 * The protocol as a form: header, participants, each point with its typed items, and the task
 * table. Nothing is saved until Save; Save sends the whole protocol, as the API expects.
 */
export function ProtocolEditor({
  detail,
  protocol,
  errorText,
  onSaved,
  onCancel,
}: {
  detail: MeetingDetail;
  protocol: MeetingProtocol;
  errorText: (error: unknown) => string;
  onSaved: () => void;
  /** Leave without saving; `dirty` tells whether there was anything to lose. */
  onCancel: (dirty: boolean) => void;
}) {
  const { t } = useT();
  const { meeting } = detail;
  const D = docWords(meeting);
  const original = useMemo(() => bodyOf(protocol), [protocol]);
  const [p, setP] = useState<ProtocolBody>(original);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const dirty = useMemo(() => JSON.stringify(p) !== JSON.stringify(original), [p, original]);

  const set = (change: Partial<ProtocolBody>) => setP((x) => ({ ...x, ...change }));
  const setPoint = (id: string, change: Partial<ProtocolPointBody>) => setP((x) => ({ ...x, points: x.points.map((pt) => (pt.id === id ? { ...pt, ...change } : pt)) }));
  const setTask = (id: string, change: Partial<ProtocolTaskBody>) => setP((x) => ({ ...x, tasks: x.tasks.map((tk) => (tk.id === id ? { ...tk, ...change } : tk)) }));

  const save = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await saveProtocol(meeting.id, p);
      onSaved();
    } catch (error_) {
      setError(errorText(error_));
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="sticky top-0 z-20 -mx-1 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-4 py-2.5 shadow-sm">
        <h1 className="m-0 text-[17px] font-bold">{t("meetings.protocol.editing")}</h1>
        {dirty && (
          <span role="status" className="flex items-center gap-1.5 text-[13px] font-semibold text-warn-ink">
            <span className="size-2 rounded-full bg-warn-ink" aria-hidden />
            {t("meetings.editor.unsaved")}
          </span>
        )}
        <div className="ml-auto flex gap-2">
          <button type="button" disabled={busy} onClick={() => onCancel(dirty)} className={buttonClass}>
            {t("meetings.editor.cancel")}
          </button>
          <button type="button" disabled={busy} onClick={() => void save()} className={primaryClass}>
            {busy ? t("meetings.protocol.saving") : t("meetings.protocol.save")}
          </button>
        </div>
      </div>
      {error && (
        <p role="alert" className="m-0 rounded-xl border border-danger-line bg-surface px-3.5 py-2.5 text-sm text-danger">
          {error}
        </p>
      )}

      <section id="editor-header" aria-labelledby="editor-header-title" className={card}>
        <h2 id="editor-header-title" className={sectionTitle}>
          {t("meetings.editor.header")}
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[2fr_1fr_1fr]">
          <label className={fieldLabel}>
            {t("meetings.details.meetingType")}
            <input value={p.meetingType} onChange={(e) => set({ meetingType: e.target.value })} className={inputClass} />
          </label>
          <label className={fieldLabel}>
            {t("meetings.details.date")}
            <input value={p.date} onChange={(e) => set({ date: e.target.value })} className={inputClass} />
          </label>
          <label className={fieldLabel}>
            {t("meetings.details.time")}
            <input value={p.time} onChange={(e) => set({ time: e.target.value })} className={inputClass} />
          </label>
        </div>
        <label className={`${fieldLabel} mt-3`}>
          <span>
            {t("meetings.details.participants")} <span className="font-normal text-muted">{t("meetings.editor.participantsHint")}</span>
          </span>
          <input value={p.participants.join(", ")} onChange={(e) => set({ participants: e.target.value.split(",").map((x) => x.trimStart()) })} className={inputClass} />
        </label>
      </section>

      {p.points.map((pt, i) => (
        <section key={pt.id} id={`editor-point-${pt.id}`} aria-label={t("meetings.editor.point", { n: i + 1 })} className={`${card} scroll-mt-20`}>
          <div className="flex items-center gap-2">
            <b className="text-[16px]">{i + 1}.</b>
            <input aria-label={t("meetings.protocol.pointTitle")} value={pt.title} onChange={(e) => setPoint(pt.id, { title: e.target.value })} className={`${inputClass} font-bold`} />
            <button type="button" onClick={() => set({ points: p.points.filter((x) => x.id !== pt.id) })} className={dangerClass} title={t("meetings.protocol.removePoint")} aria-label={t("meetings.protocol.removePoint")}>
              ✕
            </button>
          </div>
          <label className={`${fieldLabel} mt-3`}>
            {t("meetings.protocol.summary")}
            <textarea rows={3} value={pt.summary} onChange={(e) => setPoint(pt.id, { summary: e.target.value })} className={textareaClass} />
          </label>
          <div className="mt-3 flex flex-col gap-2" role="group" aria-label={t("meetings.editor.items")}>
            {pt.items.map((it) => (
              <div key={it.id} className="flex items-start gap-2">
                <select
                  aria-label={t("meetings.protocol.label")}
                  value={it.label}
                  onChange={(e) => setPoint(pt.id, { items: pt.items.map((x) => (x.id === it.id ? { ...x, label: labelOf(e.target.value) } : x)) })}
                  className="min-h-9 rounded-lg border border-line-strong bg-canvas px-1.5 text-[13px]"
                >
                  {PROTOCOL_LABELS.map((l) => (
                    <option key={l} value={l}>
                      {D.labels[l]}
                    </option>
                  ))}
                </select>
                <textarea
                  aria-label={D.labels[it.label]}
                  rows={2}
                  value={it.text}
                  onChange={(e) => setPoint(pt.id, { items: pt.items.map((x) => (x.id === it.id ? { ...x, text: e.target.value } : x)) })}
                  className={textareaClass}
                />
                <button type="button" onClick={() => setPoint(pt.id, { items: pt.items.filter((x) => x.id !== it.id) })} className={dangerClass} title={t("meetings.protocol.remove")} aria-label={t("meetings.protocol.remove")}>
                  ✕
                </button>
              </div>
            ))}
            <div>
              <button type="button" onClick={() => setPoint(pt.id, { items: [...pt.items, { id: newId(), label: "info", text: "", at: null }] })} className={buttonClass}>
                {t("meetings.protocol.addItem")}
              </button>
            </div>
          </div>
        </section>
      ))}
      <div>
        <button type="button" onClick={() => set({ points: [...p.points, { id: newId(), title: "", summary: "", items: [] }] })} className={buttonClass}>
          {t("meetings.protocol.addPoint")}
        </button>
      </div>

      <section id="editor-tasks" aria-labelledby="editor-tasks-title" className={`${card} scroll-mt-20`}>
        <h2 id="editor-tasks-title" className={sectionTitle}>
          {t("meetings.editor.tasks")}
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[14px]">
            <thead>
              <tr className="text-left text-[12px] text-muted">
                <th className="px-1 py-1 font-semibold">{D.columns[0]}</th>
                <th className="px-1 py-1 font-semibold">{D.columns[1]}</th>
                <th className="px-1 py-1 font-semibold">{D.columns[2]}</th>
                <th className="px-1 py-1 font-semibold">{D.columns[3]}</th>
                <th className="px-1 py-1 font-semibold">{D.origin}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {p.tasks.map((task, i) => (
                <tr key={task.id} className="align-top">
                  <td className="px-1 py-1.5 text-muted">{i + 1}</td>
                  <td className="min-w-[240px] px-1 py-1">
                    <textarea aria-label={D.columns[1]} rows={2} value={task.task} onChange={(e) => setTask(task.id, { task: e.target.value })} className={textareaClass} />
                  </td>
                  <td className="min-w-[140px] px-1 py-1">
                    <input aria-label={D.columns[2]} value={task.owner} onChange={(e) => setTask(task.id, { owner: e.target.value })} className={inputClass} />
                  </td>
                  <td className="min-w-[120px] px-1 py-1">
                    <input aria-label={D.columns[3]} value={task.deadline} onChange={(e) => setTask(task.id, { deadline: e.target.value })} className={inputClass} />
                  </td>
                  <td className="min-w-[120px] px-1 py-1">
                    <input aria-label={D.origin} value={task.origin} onChange={(e) => setTask(task.id, { origin: e.target.value })} className={inputClass} />
                  </td>
                  <td className="px-1 py-1">
                    <button type="button" onClick={() => set({ tasks: p.tasks.filter((x) => x.id !== task.id) })} className={dangerClass} title={t("meetings.editor.removeTask")} aria-label={t("meetings.editor.removeTask")}>
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button
          type="button"
          onClick={() => set({ tasks: [...p.tasks, { id: newId(), task: "", owner: "", deadline: "", point: 0, origin: t("meetings.protocol.addedByHand"), at: null, done: false }] })}
          className={`${buttonClass} mt-2`}
        >
          {t("meetings.protocol.addTask")}
        </button>
      </section>
    </div>
  );
}
