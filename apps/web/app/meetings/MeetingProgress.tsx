"use client";

import type { MeetingView } from "@platform/contracts";
import { useT } from "@platform/ui";
import { hintOf, statusText, steps } from "./meetingView";

/** Where the meeting is on its way to an approved protocol, and what is happening now. Never printed. */
export function MeetingProgress({ meeting, unreachable, compact = false }: { meeting: MeetingView; unreachable: boolean; compact?: boolean }) {
  const { t } = useT();
  const failed = meeting.status === "failed";
  return (
    <div className="print:hidden">
      <ol aria-label={statusText(t, meeting)} className={`m-0 flex flex-wrap gap-2 p-0 ${compact ? "" : "mt-1"}`}>
        {steps(meeting).map(({ step, reached: stepReached, current, busy, live }, i) => {
          const reached = failed ? false : stepReached;
          return (
            <li
              key={step}
              aria-current={current ? "step" : undefined}
              className={`flex flex-[1_1_130px] list-none items-center gap-2 rounded-[10px] px-3 font-semibold ${compact ? "min-h-8 text-[12px]" : "min-h-9 text-[13px]"} ${reached ? "bg-brand-soft text-brand" : current ? "bg-warn-bg text-warn-ink" : "bg-panel text-muted"}`}
            >
              <span className={`flex size-5 items-center justify-center rounded-full text-[11px] ${reached ? "bg-brand text-on-brand" : "bg-surface text-muted"}`}>{reached ? "✓" : i + 1}</span>
              {t(step)}
              {current && live && <span className="ml-auto size-2 animate-pulse rounded-full bg-live" aria-hidden />}
              {current && busy && <span className="ml-auto size-3.5 animate-spin rounded-full border-2 border-line-strong border-t-brand" aria-hidden />}
            </li>
          );
        })}
      </ol>
      {!compact && (
        <p
          role="status"
          className={`mt-4 rounded-xl px-3.5 py-3 text-sm ${
            meeting.status === "awaiting_admission" ? "border border-warn-line bg-warn-bg font-semibold text-warn-ink" : failed || meeting.status === "needs_help" ? "bg-alert-bg text-alert-ink" : "bg-panel text-ink-2"
          }`}
        >
          {hintOf(t, meeting)}
          {meeting.error && (failed || meeting.status === "needs_help") && <span className="mt-1 block text-[13px] opacity-80">{meeting.error}</span>}
        </p>
      )}
      {unreachable && <p className="mt-2 text-[13px] text-alert-ink">{t("meetings.unavailable")}</p>}
    </div>
  );
}
