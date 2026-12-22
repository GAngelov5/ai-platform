"use client";

import Link from "next/link";
import type { MeetingDetail, MeetingProtocol } from "@platform/contracts";
import { useT } from "@platform/ui";
import { MeetingDetailsBox } from "./MeetingDetailsBox";
import { docWords, type useProtocolActions } from "./protocol";
import { buttonClass, primaryClass } from "./ui";

export const sideBox = "flex flex-col gap-2 rounded-xl border border-line bg-surface px-4 py-3";

/**
 * Beside the protocol: its status and counts, the model's questions, approval, the meeting's
 * details and downloads. Everything here works in place; editing the text is its own page.
 */
export function ProtocolSidebar({
  detail,
  protocol,
  actions,
  saved,
  showLabels,
  onShowLabels,
  onDetail,
  errorText,
}: {
  detail: MeetingDetail;
  protocol: MeetingProtocol;
  actions: ReturnType<typeof useProtocolActions>;
  /** Just saved (here or in the editor). */
  saved: boolean;
  showLabels: boolean;
  onShowLabels: (on: boolean) => void;
  onDetail: (d: MeetingDetail) => void;
  errorText: (error: unknown) => string;
}) {
  const { t, when } = useT();
  const { meeting, details } = detail;
  const D = docWords(meeting);
  const approvedAt = meeting.approvedAt;
  const locked = approvedAt !== null;
  const open = protocol.questions.filter((q) => q.status === "open");
  const { busy, error } = actions;

  return (
    <aside className="flex min-w-0 flex-col gap-3 print:hidden">
      {protocol.questions.length > 0 && (
        <section className={`${sideBox} ${open.length ? "border-warn-line bg-warn-bg" : ""}`} aria-label={t("meetings.protocol.questionsTitle")}>
          <h2 className="m-0 text-[14px] font-bold">{t("meetings.protocol.questionsTitle")}</h2>
          <p className="m-0 text-[13px] text-ink-2">{t("meetings.protocol.questionsHint")}</p>
          <ul className="m-0 flex flex-col gap-2.5 p-0">
            {protocol.questions.map((q) => (
              <li key={q.id} className="flex list-none flex-col gap-1.5 border-t border-line pt-2 first:border-t-0 first:pt-0">
                {q.point && <span className="text-[12px] font-bold text-ink-2">{t("meetings.protocol.questionPoint", { point: q.point })}</span>}
                <span className="text-sm text-ink">{q.question}</span>
                {q.status === "open" && !locked ? (
                  <div className="flex flex-wrap gap-1.5">
                    <button type="button" disabled={busy} onClick={() => void actions.answer(q.id, "resolved")} className={buttonClass}>
                      {t("meetings.protocol.resolve")}
                    </button>
                    <button type="button" disabled={busy} onClick={() => void actions.answer(q.id, "dismissed")} className={buttonClass}>
                      {t("meetings.protocol.dismiss")}
                    </button>
                  </div>
                ) : (
                  <span className="text-[12px] text-muted">
                    {q.status === "resolved" ? t("meetings.protocol.resolved") : q.status === "dismissed" ? t("meetings.protocol.dismissed") : ""}
                    {q.status !== "open" && !locked && (
                      <button type="button" disabled={busy} onClick={() => void actions.answer(q.id, "open")} className="ml-2 cursor-pointer border-0 bg-transparent p-0 text-[12px] text-brand underline">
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

      <section className={sideBox} aria-label={t("meetings.protocol.approval")}>
        <h2 className="m-0 text-[14px] font-bold">{t("meetings.protocol.approval")}</h2>
        <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-ink-2">{D.preparedBy}</dt>
          <dd className="m-0 font-semibold">{details.secretary || "—"}</dd>
          <dt className="text-ink-2">{D.approvedBy}</dt>
          <dd className={`m-0 font-semibold ${locked ? "text-brand" : "text-warn-ink"}`}>{locked ? `✓ ${details.approver}` : t("meetings.protocol.waitingSignature")}</dd>
        </dl>
        {approvedAt !== null ? (
          <>
            <p className="m-0 text-sm font-semibold text-brand">{t("meetings.protocol.approvedAt", { when: when(approvedAt) })}</p>
            <button type="button" disabled={busy} onClick={() => void actions.approve(false)} className={buttonClass}>
              {t("meetings.protocol.unlock")}
            </button>
          </>
        ) : open.length ? (
          <p className="m-0 text-[13px] text-muted">{t("meetings.protocol.answerFirst")}</p>
        ) : (
          <button type="button" disabled={busy} onClick={() => void actions.approve(true)} className={primaryClass}>
            {t("meetings.protocol.approve")}
          </button>
        )}
      </section>

      <section className={sideBox} aria-label={t("meetings.protocol.status")}>
        <h2 className="m-0 text-[14px] font-bold">{locked ? t("meetings.protocol.approvedTitle") : t("meetings.protocol.draftTitle")}</h2>
        <p className="m-0 text-[13px] text-muted">{locked ? t("meetings.protocol.lockedNote") : protocol.editedAt ? t("meetings.protocol.editedNote") : t("meetings.protocol.draftNote")}</p>
        <dl className="m-0 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-sm">
          <dt className="text-ink-2">{t("meetings.protocol.points")}</dt>
          <dd className="m-0 font-bold">{protocol.points.length}</dd>
          <dt className="text-ink-2">{t("meetings.protocol.tasks")}</dt>
          <dd className="m-0 font-bold">{protocol.tasks.length}</dd>
          <dt className="text-ink-2">{t("meetings.protocol.openQuestions")}</dt>
          <dd className={`m-0 font-bold ${open.length ? "text-warn-ink" : ""}`}>{open.length}</dd>
        </dl>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={showLabels} onChange={(e) => onShowLabels(e.target.checked)} />
          {t("meetings.protocol.showLabels")}
        </label>
        {!locked && (
          <div className="flex flex-wrap gap-2">
            <Link href={`/meetings/${meeting.id}/protocol`} className={`${buttonClass} inline-flex items-center !text-ink no-underline`}>
              {t("meetings.protocol.editProtocol")}
            </Link>
            <button type="button" onClick={() => void actions.rewrite()} disabled={busy} className={buttonClass}>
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

      <MeetingDetailsBox key={meeting.id} meeting={meeting} details={details} onDetail={onDetail} errorText={errorText} className={sideBox} />

      <section className={sideBox} aria-label={t("meetings.protocol.downloads")}>
        <h2 className="m-0 text-[14px] font-bold">{t("meetings.protocol.downloads")}</h2>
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
  );
}
