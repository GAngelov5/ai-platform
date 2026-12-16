"use client";

import { useEffect, useState } from "react";
import {
  PROTOCOL_LABELS,
  type MeetingDetail,
  type MeetingProtocol,
  type MeetingView,
  type ProtocolLabel,
  type ProtocolQuestion,
  type UpdateMeetingProtocolRequest,
} from "@platform/contracts";
import { useT } from "@platform/ui";
import { api } from "../../lib/api";
import { MeetingDetailsBox } from "./MeetingDetailsBox";
import { buttonClass, clock, dangerClass, inputClass, newId, primaryClass, textareaClass } from "./ui";

const detailsBox = "flex flex-col gap-2 rounded-xl border border-line bg-surface px-4 py-3";

type Body = UpdateMeetingProtocolRequest["protocol"];

/** The document's own words: the company's protocol format, in the meeting's language. */
const DOC = {
  bg: {
    title: "ПРОТОКОЛ",
    of: "от",
    attended: "В настоящата среща взеха участие:",
    secretary: "Протоколчик",
    lead: { task: "Задача:", important: "!!! Важно:", decision: "Решение:" } as Partial<Record<ProtocolLabel, string>>,
    labels: { decision: "РЕШЕНИЕ", task: "ЗАДАЧА", important: "ВАЖНО", data: "ДАННИ", campaign: "КАМПАНИЯ", info: "ИНФОРМАЦИЯ" } as Record<ProtocolLabel, string>,
    tasks: "Отчитане изпълнението на задачите",
    columns: ["№", "ЗАДАЧИ", "Отговорник", "Срок за изпълнение"],
    origin: "Произход",
    point: "т.",
    preparedBy: "Изготвил",
    approvedBy: "Утвърдил",
  },
  en: {
    title: "MINUTES",
    of: "of the",
    attended: "Present at the meeting:",
    secretary: "Minutes taken by",
    lead: { task: "Task:", important: "!!! Important:", decision: "Decision:" } as Partial<Record<ProtocolLabel, string>>,
    labels: { decision: "DECISION", task: "TASK", important: "IMPORTANT", data: "DATA", campaign: "CAMPAIGN", info: "INFORMATION" } as Record<ProtocolLabel, string>,
    tasks: "Progress on tasks",
    columns: ["No.", "TASKS", "Owner", "Deadline"],
    origin: "Origin",
    point: "pt.",
    preparedBy: "Prepared by",
    approvedBy: "Approved by",
  },
};

const LABEL_STYLE: Record<ProtocolLabel, string> = {
  decision: "bg-brand-soft text-brand",
  task: "bg-[#e6eef8] text-[#1d3f66]",
  important: "bg-alert-bg text-alert-ink",
  data: "bg-panel text-ink-2",
  campaign: "bg-[#f3e9f7] text-[#5b2a73]",
  info: "bg-panel text-muted",
};

const bodyOf = (p: MeetingProtocol): Body => ({
  meetingType: p.meetingType,
  date: p.date,
  time: p.time,
  participants: p.participants,
  points: p.points,
  tasks: p.tasks,
  questions: p.questions,
});

/** The meeting's protocol in the company's format: read, correct, answer the model's questions, approve. */
export function ProtocolPanel({
  detail,
  logo,
  onDetail,
  onMeeting,
  onJump,
  errorText,
}: {
  detail: MeetingDetail;
  /** The company logo is configured. */
  logo: boolean;
  onDetail: (d: MeetingDetail) => void;
  onMeeting: (m: MeetingView) => void;
  onJump: (at: number) => void;
  errorText: (err: unknown) => string;
}) {
  const { t, when } = useT();
  const { meeting, protocol, details } = detail;
  const D = DOC[meeting.language === "en" ? "en" : "bg"];
  const locked = !!meeting.approvedAt;
  const [draft, setDraft] = useState<Body>();
  const [showLabels, setShowLabels] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);

  // A new or rewritten protocol resets the editor.
  useEffect(() => {
    setDraft(undefined);
    setError(undefined);
  }, [meeting.id, protocol?.generatedAt]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const rewrite = () =>
    run(async () => {
      if (protocol?.editedAt && !window.confirm(t("meetings.protocol.rewriteConfirm"))) return;
      onMeeting(await api<MeetingView>(`/api/meetings/${meeting.id}/protocol`, { method: "POST" }));
    });

  const save = (raw: Body, done?: () => void) =>
    run(async () => {
      // Empty lines people left are dropped rather than refused.
      const body: Body = {
        ...raw,
        participants: raw.participants.map((x) => x.trim()).filter(Boolean),
        points: raw.points.map((pt) => ({ ...pt, items: pt.items.filter((it) => it.text.trim()) })),
        tasks: raw.tasks.filter((x) => x.task.trim()),
      };
      onDetail(await api<MeetingDetail>(`/api/meetings/${meeting.id}/protocol`, { method: "PATCH", body: { protocol: body } }));
      done?.();
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    });

  const approve = (on: boolean) => run(async () => onDetail(await api<MeetingDetail>(`/api/meetings/${meeting.id}/${on ? "approve" : "unapprove"}`, { method: "POST" })));

  const answer = (q: ProtocolQuestion, status: ProtocolQuestion["status"]) => {
    if (!protocol) return;
    const base = draft ?? bodyOf(protocol);
    const questions = base.questions.map((x) => (x.id === q.id ? { ...x, status } : x));
    if (draft) setDraft({ ...draft, questions });
    void save({ ...bodyOf(protocol), questions });
  };

  if (meeting.protocolStatus === "pending") {
    return (
      <div role="status" className="flex items-center gap-3 rounded-xl bg-panel px-4 py-5">
        <span className="size-5 animate-spin rounded-full border-2 border-line-strong border-t-brand" aria-hidden />
        <div>
          <p className="m-0 font-semibold text-ink">{t("meetings.protocol.pending")}</p>
          <p className="m-0 text-[13px] text-muted">{t("meetings.protocol.pendingHint")}</p>
        </div>
      </div>
    );
  }
  if (!protocol) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-xl bg-panel px-4 py-5">
        {detail.protocolError ? (
          <>
            <p role="alert" className="m-0 font-semibold text-danger">
              {t("meetings.protocol.failed")}
            </p>
            <p className="m-0 text-sm text-ink-2">{detail.protocolError}</p>
          </>
        ) : (
          <p className="m-0 text-ink-2">{t("meetings.protocol.none")}</p>
        )}
        {detail.segments.length > 0 && (
          <button type="button" onClick={() => void rewrite()} disabled={busy} className={primaryClass}>
            {t("meetings.protocol.write")}
          </button>
        )}
        {error && <p className="m-0 text-sm text-danger">{error}</p>}
        <MeetingDetailsBox key={meeting.id} meeting={meeting} details={details} onDetail={onDetail} errorText={errorText} className={`${detailsBox} self-stretch`} />
      </div>
    );
  }

  const p = draft ?? bodyOf(protocol);
  const editing = !!draft && !locked;
  const open = p.questions.filter((q) => q.status === "open");
  const at = (s: number | null) =>
    s == null ? null : (
      <button
        type="button"
        onClick={() => onJump(s)}
        title={t("meetings.protocol.jump", { time: clock(s) })}
        className="ml-1.5 cursor-pointer rounded border-0 bg-transparent px-1 align-baseline text-[12px] text-muted tabular-nums underline-offset-2 hover:text-brand hover:underline print:hidden"
      >
        {clock(s)}
      </button>
    );
  const set = (change: Partial<Body>) => setDraft({ ...p, ...change });
  const setPoint = (i: number, change: Partial<Body["points"][number]>) => set({ points: p.points.map((x, j) => (j === i ? { ...x, ...change } : x)) });
  const setTask = (i: number, change: Partial<Body["tasks"][number]>) => set({ tasks: p.tasks.map((x, j) => (j === i ? { ...x, ...change } : x)) });

  const document = (
    <article aria-label={D.title} className="protocol-doc min-w-0 rounded-xl border border-line bg-white px-7 py-6 text-[15px] leading-relaxed text-[#1a1a1a] print:border-0 print:p-0">
      {logo && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src="/api/meetings/protocol-logo" alt="" className="mb-4 h-auto w-[260px] max-w-full" />
      )}
      <header className="mb-5 text-center">
        <h1 className="m-0 text-[24px] font-bold tracking-wide">{D.title}</h1>
        <p className="m-0">{D.of}</p>
        {editing ? (
          <div className="mx-auto mt-2 flex max-w-[520px] flex-col gap-2 text-left">
            <input aria-label={t("meetings.details.meetingType")} value={p.meetingType} onChange={(e) => set({ meetingType: e.target.value })} className={inputClass} />
            <div className="grid grid-cols-2 gap-2">
              <input aria-label={t("meetings.details.date")} value={p.date} onChange={(e) => set({ date: e.target.value })} className={inputClass} />
              <input aria-label={t("meetings.details.time")} value={p.time} onChange={(e) => set({ time: e.target.value })} className={inputClass} />
            </div>
          </div>
        ) : (
          <>
            {p.meetingType && <p className="m-0">{p.meetingType},</p>}
            <p className="m-0">{[p.date, p.time].filter(Boolean).join(", ")}</p>
          </>
        )}
      </header>

      <p className="mb-4">
        <b>{D.attended}</b>
        <br />
        {editing ? (
          <input
            aria-label={t("meetings.details.participants")}
            value={p.participants.join(", ")}
            onChange={(e) => set({ participants: e.target.value.split(",").map((x) => x.trimStart()) })}
            className={inputClass}
          />
        ) : (
          <>
            {p.participants.join(", ") || "—"}
            {details.secretary ? ` ; ${D.secretary}: ${details.secretary}` : ""}
          </>
        )}
      </p>

      {p.points.map((pt, i) => (
        <section key={pt.id} className="mt-5 break-inside-avoid-page">
          {editing ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <b>{i + 1}.</b>
                <input aria-label={t("meetings.protocol.pointTitle")} value={pt.title} onChange={(e) => setPoint(i, { title: e.target.value })} className={`${inputClass} font-bold`} />
                <button type="button" onClick={() => set({ points: p.points.filter((x) => x.id !== pt.id) })} className={dangerClass} title={t("meetings.protocol.removePoint")}>
                  ✕
                </button>
              </div>
              <textarea aria-label={t("meetings.protocol.summary")} rows={3} value={pt.summary} onChange={(e) => setPoint(i, { summary: e.target.value })} className={textareaClass} />
              {pt.items.map((it) => (
                <div key={it.id} className="flex items-start gap-2">
                  <select
                    aria-label={t("meetings.protocol.label")}
                    value={it.label}
                    onChange={(e) => setPoint(i, { items: pt.items.map((x) => (x.id === it.id ? { ...x, label: e.target.value as ProtocolLabel } : x)) })}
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
                    onChange={(e) => setPoint(i, { items: pt.items.map((x) => (x.id === it.id ? { ...x, text: e.target.value } : x)) })}
                    className={textareaClass}
                  />
                  <button type="button" onClick={() => setPoint(i, { items: pt.items.filter((x) => x.id !== it.id) })} className={dangerClass} title={t("meetings.protocol.remove")}>
                    ✕
                  </button>
                </div>
              ))}
              <div>
                <button type="button" onClick={() => setPoint(i, { items: [...pt.items, { id: newId(), label: "info", text: "", at: null }] })} className={buttonClass}>
                  {t("meetings.protocol.addItem")}
                </button>
              </div>
            </div>
          ) : (
            <>
              <h2 className="m-0 mb-1.5 text-[16px] font-bold underline underline-offset-2">
                {i + 1}. {pt.title}
              </h2>
              {pt.summary && <p className="m-0 mb-2">{pt.summary}</p>}
              {pt.items.map((it) => (
                <div key={it.id} className="mb-1.5 flex items-baseline gap-2">
                  {showLabels && <span className={`shrink-0 rounded px-1.5 py-px text-[10.5px] font-bold tracking-wide print:hidden ${LABEL_STYLE[it.label]}`}>{D.labels[it.label]}</span>}
                  <p className="m-0">
                    {D.lead[it.label] && <b className={it.label === "task" ? "underline" : undefined}>{D.lead[it.label]} </b>}
                    {it.text}
                    {at(it.at)}
                  </p>
                </div>
              ))}
            </>
          )}
        </section>
      ))}
      {editing && (
        <button type="button" onClick={() => set({ points: [...p.points, { id: newId(), title: "", summary: "", items: [] }] })} className={`${buttonClass} mt-3`}>
          {t("meetings.protocol.addPoint")}
        </button>
      )}

      <section className="mt-6 break-inside-avoid-page">
        <h2 className="m-0 mb-2 text-[16px] font-bold underline underline-offset-2">
          {p.points.length + 1}. {D.tasks}
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[14px]">
            <thead>
              <tr className="bg-[#e7efe9]">
                {D.columns.map((c) => (
                  <th key={c} className="border border-[#9aa] px-2 py-1.5 text-left font-bold">
                    {c}
                  </th>
                ))}
                {showLabels && <th className="border border-[#9aa] px-2 py-1.5 text-left font-bold text-muted print:hidden">{D.origin}</th>}
                {editing && <th className="border border-[#9aa] print:hidden" />}
              </tr>
            </thead>
            <tbody>
              {p.tasks.map((task, i) => (
                <tr key={task.id} className={task.done && !editing ? "text-muted" : undefined}>
                  <td className="border border-[#9aa] px-2 py-1.5 align-top">
                    {editing ? (
                      i + 1
                    ) : (
                      <label className="flex items-center gap-1.5">
                        {!locked && (
                          <input
                            type="checkbox"
                            className="print:hidden"
                            checked={task.done}
                            aria-label={t("meetings.protocol.done")}
                            disabled={busy}
                            onChange={(e) => void save({ ...p, tasks: p.tasks.map((x) => (x.id === task.id ? { ...x, done: e.target.checked } : x)) })}
                          />
                        )}
                        {i + 1}
                      </label>
                    )}
                  </td>
                  {editing ? (
                    <>
                      <td className="min-w-[240px] border border-[#9aa] p-1">
                        <textarea aria-label={D.columns[1]} rows={2} value={task.task} onChange={(e) => setTask(i, { task: e.target.value })} className={textareaClass} />
                      </td>
                      <td className="border border-[#9aa] p-1">
                        <input aria-label={D.columns[2]} value={task.owner} onChange={(e) => setTask(i, { owner: e.target.value })} className={inputClass} />
                      </td>
                      <td className="border border-[#9aa] p-1">
                        <input aria-label={D.columns[3]} value={task.deadline} onChange={(e) => setTask(i, { deadline: e.target.value })} className={inputClass} />
                      </td>
                      {showLabels && (
                        <td className="border border-[#9aa] p-1 print:hidden">
                          <input aria-label={D.origin} value={task.origin} onChange={(e) => setTask(i, { origin: e.target.value })} className={inputClass} />
                        </td>
                      )}
                      <td className="border border-[#9aa] p-1 print:hidden">
                        <button type="button" onClick={() => set({ tasks: p.tasks.filter((x) => x.id !== task.id) })} className={dangerClass} title={t("meetings.protocol.remove")}>
                          ✕
                        </button>
                      </td>
                    </>
                  ) : (
                    <>
                      <td className={`border border-[#9aa] px-2 py-1.5 align-top ${task.done ? "line-through" : ""}`}>
                        {task.task}
                        {at(task.at)}
                      </td>
                      <td className="border border-[#9aa] px-2 py-1.5 align-top">{task.owner || "—"}</td>
                      <td className="border border-[#9aa] px-2 py-1.5 align-top">{task.deadline || "—"}</td>
                      {showLabels && (
                        <td className="border border-[#9aa] px-2 py-1.5 align-top text-[13px] text-muted print:hidden">
                          {[task.origin, task.point ? `${D.point} ${task.point}` : ""].filter(Boolean).join(" · ")}
                        </td>
                      )}
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {editing && (
          <button
            type="button"
            onClick={() => set({ tasks: [...p.tasks, { id: newId(), task: "", owner: "", deadline: "", point: 0, origin: t("meetings.protocol.addedByHand"), at: null, done: false }] })}
            className={`${buttonClass} mt-2`}
          >
            {t("meetings.protocol.addTask")}
          </button>
        )}
        {showLabels && !editing && <p className="mt-2 mb-0 text-[12px] text-muted print:hidden">{t("meetings.protocol.screenOnly")}</p>}
      </section>

      <div className="mt-10 flex justify-between gap-6 font-bold">
        <span>
          {D.preparedBy}: {details.secretary || "……………………"}
        </span>
        <span className="text-right">
          {D.approvedBy}: {details.approver || "……………………"}
        </span>
      </div>
    </article>
  );

  const box = detailsBox;
  return (
    <div className="flex flex-wrap items-start gap-4">
      <div className="min-w-0 flex-[999_1_520px]">
        {editing && (
          <div className="sticky top-2 z-10 mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 shadow-sm print:hidden">
            <span className="text-sm font-semibold text-ink-2">{t("meetings.protocol.editing")}</span>
            <button type="button" disabled={busy} onClick={() => void save(p, () => setDraft(undefined))} className={`${primaryClass} ml-auto`}>
              {busy ? t("meetings.protocol.saving") : t("meetings.protocol.save")}
            </button>
            <button type="button" disabled={busy} onClick={() => setDraft(undefined)} className={buttonClass}>
              {t("meetings.protocol.discard")}
            </button>
          </div>
        )}
        {document}
      </div>

      <aside className="flex min-w-0 flex-[1_1_250px] flex-col gap-3 print:hidden">
        <section className={box}>
          <h3 className="m-0 text-[14px] font-bold">{locked ? t("meetings.protocol.approvedTitle") : t("meetings.protocol.draftTitle")}</h3>
          <p className="m-0 text-[13px] text-muted">{locked ? t("meetings.protocol.lockedNote") : protocol.editedAt ? t("meetings.protocol.editedNote") : t("meetings.protocol.draftNote")}</p>
          <dl className="m-0 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-sm">
            <dt className="text-ink-2">{t("meetings.protocol.points")}</dt>
            <dd className="m-0 font-bold">{p.points.length}</dd>
            <dt className="text-ink-2">{t("meetings.protocol.tasks")}</dt>
            <dd className="m-0 font-bold">{p.tasks.length}</dd>
            <dt className="text-ink-2">{t("meetings.protocol.openQuestions")}</dt>
            <dd className={`m-0 font-bold ${open.length ? "text-warn-ink" : ""}`}>{open.length}</dd>
          </dl>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={showLabels} onChange={(e) => setShowLabels(e.target.checked)} />
            {t("meetings.protocol.showLabels")}
          </label>
          {!locked && !editing && (
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setDraft(bodyOf(protocol))} className={buttonClass}>
                {t("meetings.protocol.edit")}
              </button>
              <button type="button" onClick={() => void rewrite()} disabled={busy} className={buttonClass}>
                {t("meetings.protocol.rewrite")}
              </button>
            </div>
          )}
          {saved && (
            <p role="status" className="m-0 text-sm text-brand">
              {t("meetings.protocol.saved")}
            </p>
          )}
        </section>

        <MeetingDetailsBox key={meeting.id} meeting={meeting} details={details} onDetail={onDetail} errorText={errorText} className={box} />

        {p.questions.length > 0 && (
          <section className={`${box} ${open.length ? "border-warn-line bg-warn-bg" : ""}`} aria-label={t("meetings.protocol.questionsTitle")}>
            <h3 className="m-0 text-[14px] font-bold">{t("meetings.protocol.questionsTitle")}</h3>
            <p className="m-0 text-[13px] text-ink-2">{t("meetings.protocol.questionsHint")}</p>
            <ul className="m-0 flex flex-col gap-2.5 p-0">
              {p.questions.map((q) => (
                <li key={q.id} className="flex list-none flex-col gap-1.5 border-t border-line pt-2 first:border-t-0 first:pt-0">
                  {q.point && <span className="text-[12px] font-bold text-ink-2">{t("meetings.protocol.questionPoint", { point: q.point })}</span>}
                  <span className="text-sm text-ink">{q.question}</span>
                  {q.status === "open" && !locked ? (
                    <div className="flex flex-wrap gap-1.5">
                      <button type="button" disabled={busy} onClick={() => answer(q, "resolved")} className={buttonClass}>
                        {t("meetings.protocol.resolve")}
                      </button>
                      <button type="button" disabled={busy} onClick={() => answer(q, "dismissed")} className={buttonClass}>
                        {t("meetings.protocol.dismiss")}
                      </button>
                    </div>
                  ) : (
                    <span className="text-[12px] text-muted">
                      {q.status === "resolved" ? t("meetings.protocol.resolved") : q.status === "dismissed" ? t("meetings.protocol.dismissed") : ""}
                      {q.status !== "open" && !locked && (
                        <button type="button" disabled={busy} onClick={() => answer(q, "open")} className="ml-2 cursor-pointer border-0 bg-transparent p-0 text-[12px] text-brand underline">
                          {t("meetings.protocol.reopen")}
                        </button>
                      )}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className={box}>
          <h3 className="m-0 text-[14px] font-bold">{t("meetings.protocol.approval")}</h3>
          <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-ink-2">{D.preparedBy}</dt>
            <dd className="m-0 font-semibold">{details.secretary || "—"}</dd>
            <dt className="text-ink-2">{D.approvedBy}</dt>
            <dd className={`m-0 font-semibold ${locked ? "text-brand" : "text-warn-ink"}`}>{locked ? `✓ ${details.approver}` : t("meetings.protocol.waitingSignature")}</dd>
          </dl>
          {locked ? (
            <>
              <p className="m-0 text-sm font-semibold text-brand">{t("meetings.protocol.approvedAt", { when: when(meeting.approvedAt!) })}</p>
              <button type="button" disabled={busy} onClick={() => void approve(false)} className={buttonClass}>
                {t("meetings.protocol.unlock")}
              </button>
            </>
          ) : open.length ? (
            <p className="m-0 text-[13px] text-muted">{t("meetings.protocol.answerFirst")}</p>
          ) : (
            <button type="button" disabled={busy || editing} onClick={() => void approve(true)} className={primaryClass}>
              {t("meetings.protocol.approve")}
            </button>
          )}
        </section>

        <section className={box}>
          <h3 className="m-0 text-[14px] font-bold">{t("meetings.protocol.downloads")}</h3>
          <div className="flex flex-wrap gap-2">
            <a href={`/api/meetings/${meeting.id}/protocol.docx`} download className={`${buttonClass} flex items-center !text-ink no-underline`}>
              {t("meetings.protocol.word")}
            </a>
            <button type="button" onClick={() => window.print()} className={buttonClass}>
              {t("meetings.protocol.pdf")}
            </button>
          </div>
        </section>
        {error && (
          <p role="alert" className="m-0 rounded-xl border border-danger-line bg-surface px-3.5 py-2.5 text-sm text-danger">
            {error}
          </p>
        )}
      </aside>
    </div>
  );
}
