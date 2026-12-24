"use client";

import { summaryParagraphs, type MeetingDetail, type MeetingProtocol } from "@platform/contracts";
import { useT } from "@platform/ui";
import { docWords, LABEL_STYLE, secretaryOf, tasksOf, TIME_KEYS } from "./protocol";
import { clock } from "./ui";

/**
 * The protocol sits in a table whose head and foot the browser repeats on every printed page:
 * the head holds the page's top margin and the letterhead (as Word repeats a page header), the
 * foot its bottom margin. The page itself has no margin when printed, so the browser has no
 * room for its own date, title, address and page count.
 */
function PageFrame({ letterhead, children }: { letterhead: boolean; children: React.ReactNode }) {
  return (
    <table role="presentation" className="w-full border-collapse">
      <thead>
        <tr>
          <td className="p-0">
            <div className="hidden h-[1.2cm] print:block" />
            {letterhead && <img src="/api/meetings/protocol-letterhead" alt="" className="mb-6 block h-auto w-full" />}
          </td>
        </tr>
      </thead>
      <tfoot className="hidden print:table-footer-group">
        <tr>
          <td className="p-0">
            <div className="h-[1.5cm]" />
          </td>
        </tr>
      </tfoot>
      <tbody>
        <tr>
          <td className="p-0">{children}</td>
        </tr>
      </tbody>
    </table>
  );
}

/**
 * The protocol in the company's format, read only: what is printed as the PDF. Times jump to the
 * transcript; ticking a task done is the one change made here.
 */
export function ProtocolDocument({
  detail,
  protocol,
  logo,
  letterhead,
  showLabels,
  busy,
  onJump,
  onTaskDone,
}: {
  detail: MeetingDetail;
  protocol: MeetingProtocol;
  /** The company logo is configured. */
  logo: boolean;
  /** The company letterhead is configured: it heads every printed page, in place of the logo. */
  letterhead: boolean;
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
  const roles = details.agendaPlan?.roles;
  const secretary = secretaryOf(details);
  const roleLines = roles
    ? (
        [
          [D.chair, roles.chair],
          [D.timekeeper, roles.timekeeper],
          [D.keptBy, secretary],
        ] as const
      ).filter(([, name]) => name)
    : [];
  const timesText = TIME_KEYS.flatMap((k) => (p.times[k] ? [`${D.times[k]} – ${p.times[k]}`] : [])).join(", ");
  const extraAt = p.points.findIndex((pt) => pt.extra);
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
      {logo && !letterhead && <img src="/api/meetings/protocol-logo" alt="" className="mb-4 h-auto w-[260px] max-w-full" />}
      <PageFrame letterhead={letterhead}>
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
        {!roleLines.length && details.secretary ? ` ; ${D.secretary}: ${details.secretary}` : ""}
      </p>
      {roleLines.length > 0 && (
        <p className="mb-4">
          {roleLines.map(([role, name]) => (
            <span key={role} className="block">
              {role}: {name}
            </span>
          ))}
        </p>
      )}
      {timesText && <p className="mb-4">{timesText}</p>}

      {p.points.map((pt, i) => (
        <section key={pt.id} id={`point-${pt.id}`} className="mt-5">
          {i === extraAt && <h2 className="m-0 mt-8 mb-3 break-after-avoid text-[16px] font-bold">{D.extra}</h2>}
          <h2 className="m-0 mb-1.5 break-after-avoid text-[16px] font-bold underline underline-offset-2">
            {i + 1}. {pt.title}
          </h2>
          {pt.owners && pt.owners.length > 0 && (
            <p className="m-0 mb-1.5 break-after-avoid text-[13px] text-muted">
              {D.owners}: {pt.owners.join(", ")}
            </p>
          )}
          {summaryParagraphs(pt.summary).map((para, k) => (
            <p key={k} className="m-0 mb-2">
              {para.lead && <b>{para.lead}</b>}
              {para.text}
            </p>
          ))}
          {/* A point's tasks are in the table below. */}
          {pt.items.filter((it) => it.label !== "task").map((it) => (
            <div key={it.id} className="mb-1.5 flex items-baseline gap-2">
              {showLabels && <span className={`shrink-0 rounded px-1.5 py-px text-[10.5px] font-bold tracking-wide print:hidden ${LABEL_STYLE[it.label]}`}>{D.labels[it.label]}</span>}
              <p className="m-0">
                {D.lead[it.label] && <b>{D.lead[it.label]} </b>}
                {it.text}
                {at(it.at)}
              </p>
            </div>
          ))}
        </section>
      ))}

      <section className="mt-6">
        <h2 className="m-0 mb-2 break-after-avoid text-[16px] font-bold underline underline-offset-2">
          {p.points.length + 1}. {D.tasks}
        </h2>
        <div className="overflow-x-auto print:overflow-visible">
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
              {tasksOf(p).map((task, i) => (
                <tr key={task.id} className={`break-inside-avoid ${task.done ? "text-muted" : ""}`}>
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
                  <td className="border border-[#9aa] px-2 py-1.5 align-top">{task.owners.join(", ") || "—"}</td>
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
          {D.preparedBy}: {secretary || "……………………"}
        </span>
        <span className="text-right">
          {D.approvedBy}: {details.approver || "……………………"}
        </span>
      </div>
      </PageFrame>
    </article>
  );
}
