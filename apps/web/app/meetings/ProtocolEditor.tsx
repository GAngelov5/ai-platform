"use client";

import { useMemo, useState } from "react";
import { PROTOCOL_LABELS, type MeetingDetail, type MeetingProtocol, type MeetingView } from "@platform/contracts";
import { useT } from "@platform/ui";
import { bodyOf, docWords, saveProtocol, tasksOf, TIME_KEYS, type ProtocolBody, type ProtocolPointBody, type ProtocolTaskBody } from "./protocol";
import { movePoint, removePoint } from "./protocolEdits";
import { TranscriptPanel } from "./TranscriptPanel";
import { buttonClass, clock, dangerClass, inputClass, newId, primaryClass, textareaClass } from "./ui";
import { useUnsavedGuard } from "./useUnsavedGuard";

const card = "rounded-[14px] border border-line bg-surface p-4";
const fieldLabel = "flex min-w-0 flex-col gap-1 text-[13px] font-semibold text-ink-2";
const sectionTitle = "m-0 mb-3 text-[12px] font-bold tracking-wide text-muted uppercase";

const labelOf = (value: string) => PROTOCOL_LABELS.find((l) => l === value) ?? "info";
const outlineButton = "w-full min-w-0 cursor-pointer truncate rounded-lg border-0 bg-transparent px-2 py-1.5 text-left text-[13px] text-ink-2 hover:bg-panel hover:text-ink";
const moveButton = "flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-line bg-surface text-[12px] text-ink-2 hover:bg-panel disabled:cursor-default disabled:opacity-40";

/** A task always shows at least one owner field, empty when nobody was named. */
const ownersOf = (task: ProtocolTaskBody) => (task.owners.length ? task.owners : [""]);

/** Brings a part of the form into view and puts the cursor in its first field. */
const reveal = (elementId: string) => {
  const el = document.getElementById(elementId);
  el?.scrollIntoView({ block: "start", behavior: "smooth" });
  el?.querySelector<HTMLElement>("input,textarea,select")?.focus({ preventScroll: true });
};

/**
 * The protocol as a form: header, participants, each point with its typed items, and the task
 * table; an outline to move between points and reorder them; and the transcript to check what was
 * said. Nothing is saved until Save; Save sends the whole protocol, as the API expects. Unsaved
 * changes are guarded.
 */
export function ProtocolEditor({
  detail,
  protocol,
  errorText,
  onSaved,
  onCancel,
  onDetail,
  onMeeting,
}: {
  detail: MeetingDetail;
  protocol: MeetingProtocol;
  errorText: (error: unknown) => string;
  onSaved: () => void;
  /** Leave without saving (already confirmed when there were changes). */
  onCancel: () => void;
  /** For the reference transcript (naming voices). */
  onDetail: (d: MeetingDetail) => void;
  onMeeting: (m: MeetingView) => void;
}) {
  const { t } = useT();
  const { meeting } = detail;
  const D = docWords(meeting);
  const original = useMemo(() => bodyOf(protocol), [protocol]);
  const [p, setP] = useState<ProtocolBody>(original);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const dirty = useMemo(() => JSON.stringify(p) !== JSON.stringify(original), [p, original]);
  const [focus, setFocus] = useState<{ at: number; n: number }>();
  useUnsavedGuard(dirty && !busy, t("meetings.editor.leaveConfirm"));

  const cancel = () => {
    if (dirty && !window.confirm(t("meetings.editor.leaveConfirm"))) return;
    onCancel();
  };
  /** Plays the transcript on the right from the moment an item was said. */
  const at = (s: number | null) =>
    s === null ? null : (
      <button
        type="button"
        onClick={() => setFocus((f) => ({ at: s, n: (f?.n ?? 0) + 1 }))}
        title={t("meetings.protocol.jump", { time: clock(s) })}
        aria-label={t("meetings.protocol.jump", { time: clock(s) })}
        className="mt-2 shrink-0 cursor-pointer rounded border-0 bg-transparent px-1 text-[12px] text-muted tabular-nums underline-offset-2 hover:text-brand hover:underline"
      >
        {clock(s)}
      </button>
    );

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
          <button type="button" disabled={busy} onClick={cancel} className={buttonClass}>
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

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[220px_minmax(0,1fr)] xl:grid-cols-[220px_minmax(0,1fr)_400px]">
        <nav aria-label={t("meetings.editor.outline")} className="flex flex-col gap-1 rounded-[14px] border border-line bg-surface p-3 lg:sticky lg:top-20">
          <h2 className={sectionTitle}>{t("meetings.editor.outline")}</h2>
          <button type="button" onClick={() => reveal("editor-header")} className={outlineButton}>
            {t("meetings.editor.headerAndParticipants")}
          </button>
          <ol className="m-0 flex flex-col gap-0.5 p-0">
            {p.points.map((pt, i) => (
              <li key={pt.id} className="flex list-none items-center gap-1">
                <button type="button" onClick={() => reveal(`editor-point-${pt.id}`)} className={outlineButton}>
                  {i + 1}. {pt.title.trim() || t("meetings.editor.untitledPoint")}
                </button>
                <button
                  type="button"
                  disabled={i === 0}
                  onClick={() => setP((x) => movePoint(x, i, -1))}
                  className={moveButton}
                  aria-label={`${t("meetings.editor.moveUp")}: ${i + 1}`}
                  title={t("meetings.editor.moveUp")}
                >
                  ↑
                </button>
                <button
                  type="button"
                  disabled={i === p.points.length - 1}
                  onClick={() => setP((x) => movePoint(x, i, 1))}
                  className={moveButton}
                  aria-label={`${t("meetings.editor.moveDown")}: ${i + 1}`}
                  title={t("meetings.editor.moveDown")}
                >
                  ↓
                </button>
              </li>
            ))}
          </ol>
          <button type="button" onClick={() => reveal("editor-tasks")} className={outlineButton}>
            {t("meetings.editor.tasks")} · {tasksOf(p).length}
          </button>
          <button type="button" onClick={() => set({ points: [...p.points, { id: newId(), title: "", summary: "", items: [] }] })} className={`${buttonClass} mt-2`}>
            {t("meetings.protocol.addPoint")}
          </button>
        </nav>

        <div className="flex min-w-0 flex-col gap-4">
          <section id="editor-header" aria-labelledby="editor-header-title" className={`${card} scroll-mt-20`}>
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
            <div className="mt-3 grid grid-cols-3 gap-3">
              {TIME_KEYS.map((k) => (
                <label key={k} className={fieldLabel}>
                  {D.times[k]}
                  <input value={p.times[k]} onChange={(e) => set({ times: { ...p.times, [k]: e.target.value } })} className={inputClass} />
                </label>
              ))}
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
                <button type="button" onClick={() => setP((x) => removePoint(x, pt.id))} className={dangerClass} title={t("meetings.protocol.removePoint")} aria-label={t("meetings.protocol.removePoint")}>
                  ✕
                </button>
              </div>
              <label className={`${fieldLabel} mt-3`}>
                {t("meetings.protocol.summary")}
                <textarea rows={Math.min(12, Math.max(3, pt.summary.split("\n").length + 1))} value={pt.summary} onChange={(e) => setPoint(pt.id, { summary: e.target.value })} className={textareaClass} />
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
                      {/* Tasks go in the table; an older protocol's task line can still be relabelled or removed. */}
                      {PROTOCOL_LABELS.filter((l) => l !== "task" || it.label === "task").map((l) => (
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
                    {at(it.at)}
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
                  {tasksOf(p).map((task, i) => (
                    <tr key={task.id} className="align-top">
                      <td className="px-1 py-1.5 text-muted">{i + 1}</td>
                      <td className="min-w-[240px] px-1 py-1">
                        <div className="flex items-start gap-1">
                          <textarea aria-label={D.columns[1]} rows={2} value={task.task} onChange={(e) => setTask(task.id, { task: e.target.value })} className={textareaClass} />
                          {at(task.at)}
                        </div>
                      </td>
                      <td className="min-w-[140px] px-1 py-1">
                        <div className="flex flex-col gap-1">
                          {ownersOf(task).map((owner, j) => (
                            // Owners are plain names without an id; their place in the list is what people edit.
                            <div key={j} className="flex gap-1">
                              <input
                                aria-label={D.columns[2]}
                                value={owner}
                                onChange={(e) => setTask(task.id, { owners: ownersOf(task).map((x, k) => (k === j ? e.target.value : x)) })}
                                className={inputClass}
                              />
                              {task.owners.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => setTask(task.id, { owners: task.owners.filter((_, k) => k !== j) })}
                                  className={dangerClass}
                                  title={t("meetings.protocol.removeOwner")}
                                  aria-label={t("meetings.protocol.removeOwner")}
                                >
                                  ✕
                                </button>
                              )}
                            </div>
                          ))}
                          <button type="button" onClick={() => setTask(task.id, { owners: [...ownersOf(task), ""] })} className="cursor-pointer self-start border-0 bg-transparent p-0 text-[12px] text-brand underline">
                            {t("meetings.protocol.addOwner")}
                          </button>
                        </div>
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
              onClick={() => set({ tasks: [...p.tasks, { id: newId(), kind: "task", task: "", owners: [], deadline: "", point: 0, origin: t("meetings.protocol.addedByHand"), at: null, done: false }] })}
              className={`${buttonClass} mt-2`}
            >
              {t("meetings.protocol.addTask")}
            </button>
          </section>
        </div>

        <aside
          aria-label={t("meetings.editor.reference")}
          className="min-w-0 rounded-[14px] border border-line bg-surface p-4 lg:col-span-2 xl:sticky xl:top-20 xl:col-span-1 xl:max-h-[calc(100vh-6rem)] xl:overflow-y-auto"
        >
          <h2 className={sectionTitle}>{t("meetings.editor.reference")}</h2>
          <TranscriptPanel detail={detail} meeting={meeting} focus={focus} actions={false} errorText={errorText} onDetail={onDetail} onMeeting={onMeeting} onDeleted={onCancel} />
        </aside>
      </div>
    </div>
  );
}
