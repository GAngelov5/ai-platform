"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useT } from "@platform/ui";
import { useSession } from "../../../../lib/useSession";
import { Header } from "../../../Header";
import { titleOf, useErrorText } from "../../meetingView";
import { ProtocolEditor } from "../../ProtocolEditor";
import { buttonClass } from "../../ui";
import { useMeeting } from "../../useMeeting";

/** The protocol's own editing page. Only a draft can be edited: an approved protocol, or none yet, sends you back to the meeting. */
export default function EditProtocolPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { me, config, refresh: refreshSession } = useSession();
  const { t } = useT();
  const errorText = useErrorText();
  const { detail, missing, unreachable, onDetail, onMeeting } = useMeeting(me ? id : undefined);
  const meetingPage = `/meetings/${id}`;
  const editable = !!detail?.protocol && detail.meeting.approvedAt === null;

  useEffect(() => {
    if (me === null) window.location.href = "/";
  }, [me]);

  useEffect(() => {
    if (detail && !editable) router.replace(meetingPage);
  }, [detail, editable, router, meetingPage]);

  return (
    <>
      <Header me={me} config={config} onLogout={() => void refreshSession()} active="meetings" />
      <main className="mx-auto max-w-[1400px] px-6 py-6">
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
              <span className="text-ink-2">{t("meetings.protocol.editProtocol")}</span>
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
        ) : detail?.protocol && editable ? (
          <ProtocolEditor
            key={`${detail.meeting.id}:${detail.protocol.generatedAt}`}
            detail={detail}
            protocol={detail.protocol}
            errorText={errorText}
            onSaved={() => router.push(`${meetingPage}?saved=1`)}
            onCancel={() => router.push(meetingPage)}
            onDetail={onDetail}
            onMeeting={onMeeting}
          />
        ) : (
          <p className="text-muted">{unreachable ? t("meetings.unavailable") : t("common.loading")}</p>
        )}
      </main>
    </>
  );
}
