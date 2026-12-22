"use client";

import type { MeetingDetail, MeetingProtocol } from "@platform/contracts";
import { useT } from "@platform/ui";
import { docWords, LABEL_STYLE } from "./protocol";
import { clock } from "./ui";

/**
 * The protocol in the company's format, read only: what is printed as the PDF. Times jump to the
 * transcript; ticking a task done is the one change made here.
 */
export function ProtocolDocument({
  detail,
  protocol,
  logo,
  showLabels,
  busy,
  onJump,
  onTaskDone,
}: {
  detail: MeetingDetail;
  protocol: MeetingProtocol;
  /** The company logo is configured. */
  logo: boolean;
  showLabels: boolean;
  busy: boolean;
  onJump: (at: number) => void;
  onTaskDone: (taskId: string, done: boolean) => void;
}) {
  const { t } = useT();
  const { meeting, details } = detail;
  const D = docWords(meeting);
  const locked = !!meeting.approvedAt;
  const p = protocol;
  const at = (s: number | null) =>
    s === null ? null : (
      <button
        type="button"
        onClick={() => onJump(s)}
        title={t("meetings.protocol.jump", { time: clock(s) })}
        aria-label={t("meetings.protocol.jump", { time: clock(s) })}
        className="ml-1.5 cursor-pointer rounded border-0 bg-transparent px-1 align-baseline text-[12px] text-muted tabular-nums underline-offset-2 hover:text-brand hover:underline print:hidden"
      >
        {clock(s)}
      </button>
    );

  return (
    <article aria-label={D.title} className="protocol-doc min-w-0 rounded-xl border border-line bg-white px-7 py-6 text-[15px] leading-relaxed text-[#1a1a1a] print:border-0 print:p-0">
      {logo && <img src="/api/meetings/protocol-logo" alt="" className="mb-4 h-auto w-[260px] max-w-full" />}
      <header className="mb-5 text-center">
        <h1 className="m-0 text-[24px] font-bold tracking-wide">{D.title}</h1>
        <p className="m-0">{D.of}</p>
        {p.meetingType && <p className="m-0">{p.meetingType},</p>}
        <p className="m-0">{[p.date, p.time].filter(Boolean).join(", ")}</p>
      </header>

      <p className="mb-4">
        <b>{D.attended}</b>
        <br />
        {p.participants.join(", ") || "—"}
        {details.secretary ? ` ; ${D.secretary}: ${details.secretary}` : ""}
      </p>

      {p.points.map((pt, i) => (
        <section key={pt.id} id={`point-${pt.id}`} className="mt-5 break-inside-avoid-page">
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
        </section>
      ))}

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
              </tr>
            </thead>
            <tbody>
              {p.tasks.map((task, i) => (
                <tr key={task.id} className={task.done ? "text-muted" : undefined}>
                  <td className="border border-[#9aa] px-2 py-1.5 align-top">
                    <label className="flex items-center gap-1.5">
                      {!locked && (
                        <input
                          type="checkbox"
                          className="print:hidden"
                          checked={task.done}
                          aria-label={t("meetings.protocol.done")}
                          disabled={busy}
                          onChange={(e) => onTaskDone(task.id, e.target.checked)}
                        />
                      )}
                      {i + 1}
                    </label>
                  </td>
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
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {showLabels && <p className="mt-2 mb-0 text-[12px] text-muted print:hidden">{t("meetings.protocol.screenOnly")}</p>}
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
}
