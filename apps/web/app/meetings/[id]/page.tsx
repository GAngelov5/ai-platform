"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import type { MeetingView } from "@platform/contracts";
import { useT } from "@platform/ui";
import { api } from "../../../lib/api";
import { useSession } from "../../../lib/useSession";
import { Header } from "../../Header";
import { MeetingProgress } from "../MeetingProgress";
import { badgeOf, LANG_KEY, lengthText, sourceOf, statusText, titleOf, useErrorText } from "../meetingView";
import { isTerminalMeeting as isTerminal } from "../status";
import { TranscriptPanel } from "../TranscriptPanel";
import { buttonClass } from "../ui";
import { useMeeting } from "../useMeeting";

/** One meeting: its progress while it is live or being processed, then its protocol. */
export default function MeetingPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { me, config, refresh: refreshSession } = useSession();
  const { t, when } = useT();
  const errorText = useErrorText();
  const { detail, missing, unreachable, onDetail, onMeeting, onMeetingView } = useMeeting(me ? id : undefined);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (me === null) window.location.href = "/";
  }, [me]);

  const stop = async (meetingId: string) => {
    setStopping(true);
    setError(undefined);
    try {
      onMeetingView(await api<MeetingView>(`/api/meetings/${meetingId}/stop`, { method: "POST" }));
    } catch (error_) {
      setError(errorText(error_));
    } finally {
      setStopping(false);
    }
  };

  const meeting = detail?.meeting;
  return (
    <>
      <div className="print:hidden">
        <Header me={me} config={config} onLogout={() => void refreshSession()} active="meetings" />
      </div>
      <main className="mx-auto max-w-[1400px] px-6 py-6 print:max-w-none print:p-0">
        <nav aria-label={t("meetings.breadcrumb")} className="mb-3 text-[13px] text-muted print:hidden">
          <Link href="/meetings" className="text-muted hover:text-brand">
            {t("meetings.title")}
          </Link>
          {meeting && <span aria-hidden> / </span>}
          {meeting && <span className="text-ink-2">{titleOf(t, meeting)}</span>}
        </nav>

        {missing ? (
          <div className="rounded-[16px] border border-dashed border-line-strong p-8 text-center">
            <h1 className="text-[20px] font-bold">{t("meetings.notFound")}</h1>
            <p className="mt-1 text-muted">{t("meetings.notFoundText")}</p>
            <Link href="/meetings" className={`${buttonClass} mt-4 inline-flex items-center !text-ink no-underline`}>
              {t("meetings.back")}
            </Link>
          </div>
        ) : !meeting || !detail ? (
          <p className="text-muted">{unreachable ? t("meetings.unavailable") : t("common.loading")}</p>
        ) : (
          <>
            <div className="mb-4 flex flex-wrap items-start justify-between gap-3 print:hidden">
              <div className="min-w-0">
                <h1 className="truncate text-[24px] font-bold tracking-tight">{titleOf(t, meeting)}</h1>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[13px] text-muted">
                  <span>{[when(meeting.createdAt), sourceOf(t, meeting), t(LANG_KEY[meeting.language]), meeting.durationSeconds ? lengthText(meeting.durationSeconds) : ""].filter(Boolean).join(" · ")}</span>
                  <span className={`flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold whitespace-nowrap ${badgeOf(meeting)}`}>
                    {meeting.status === "active" && <span className="size-2 animate-pulse rounded-full bg-live" aria-hidden />}
                    {statusText(t, meeting)}
                  </span>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!isTerminal(meeting.status) && meeting.status !== "stopping" && (
                  <button
                    type="button"
                    onClick={() => void stop(meeting.id)}
                    disabled={stopping}
                    className="min-h-10 cursor-pointer rounded-[10px] border border-danger-line bg-surface px-4 text-sm font-semibold text-danger hover:bg-alert-bg disabled:opacity-60"
                  >
                    {stopping ? t("meetings.stopping") : meeting.platform === "upload" ? t("meetings.upload.stop") : t("meetings.stop")}
                  </button>
                )}
              </div>
            </div>
            {error && (
              <p role="alert" className="mb-3 rounded-xl border border-danger-line bg-surface px-3.5 py-2.5 text-sm text-danger print:hidden">
                {error}
              </p>
            )}

            <MeetingProgress meeting={meeting} unreachable={unreachable} />
            <section aria-label={t("meetings.transcript")} className="mt-5 rounded-[16px] border border-line bg-surface p-5 print:hidden">
              <TranscriptPanel detail={detail} meeting={meeting} errorText={errorText} onDetail={onDetail} onMeeting={onMeeting} onDeleted={() => router.push("/meetings")} />
            </section>
          </>
        )}
      </main>
    </>
  );
}
