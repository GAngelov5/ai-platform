"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useT } from "@platform/ui";
import { useSession } from "../../../../lib/useSession";
import { Header } from "../../../Header";
import { MeetingDetailsBox } from "../../MeetingDetailsBox";
import { titleOf, useErrorText } from "../../meetingView";
import { buttonClass } from "../../ui";
import { useMeeting } from "../../useMeeting";

/** The meeting's details and its agenda table, on a page wide enough for them. An approved meeting's are read only. */
export default function MeetingDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const { me, config, refresh: refreshSession } = useSession();
  const { t } = useT();
  const errorText = useErrorText();
  const { detail, missing, unreachable, onDetail } = useMeeting(me ? id : undefined);
  const meetingPage = `/meetings/${id}`;

  useEffect(() => {
    if (me === null) window.location.href = "/";
  }, [me]);

  return (
    <>
      <Header me={me} config={config} onLogout={() => void refreshSession()} active="meetings" />
      <main className="mx-auto max-w-[1100px] px-6 py-6">
        <nav aria-label={t("meetings.breadcrumb")} className="mb-3 text-[13px] text-muted">
          <Link href="/meetings" className="text-muted hover:text-brand">
            {t("meetings.title")}
          </Link>
          {detail && (
            <>
              <span aria-hidden> / </span>
              <Link href={meetingPage} className="text-muted hover:text-brand">
                {titleOf(t, detail.meeting)}
              </Link>
              <span aria-hidden> / </span>
              <span className="text-ink-2">{t("meetings.details.title")}</span>
            </>
          )}
        </nav>
        {missing ? (
          <div className="rounded-[16px] border border-dashed border-line-strong p-8 text-center">
            <h1 className="text-[20px] font-bold">{t("meetings.notFound")}</h1>
            <p className="mt-1 text-muted">{t("meetings.notFoundText")}</p>
            <Link href="/meetings" className={`${buttonClass} mt-4 inline-flex items-center !text-ink no-underline`}>
              {t("meetings.back")}
            </Link>
          </div>
        ) : detail ? (
          <>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h1 className="text-[24px] font-bold tracking-tight">{t("meetings.details.title")}</h1>
              <Link href={meetingPage} className={`${buttonClass} inline-flex items-center !text-ink no-underline`}>
                {t("meetings.details.back")}
              </Link>
            </div>
            <MeetingDetailsBox
              key={detail.meeting.id}
              meeting={detail.meeting}
              details={detail.details}
              onDetail={onDetail}
              errorText={errorText}
              className="flex flex-col gap-3 rounded-[14px] border border-line bg-surface p-5"
            />
          </>
        ) : (
          <p className="text-muted">{unreachable ? t("meetings.unavailable") : t("common.loading")}</p>
        )}
      </main>
    </>
  );
}
