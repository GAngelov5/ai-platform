"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import type { MeetingDetail, MeetingView } from "@platform/contracts";
import { useT } from "@platform/ui";
import { api } from "../../../lib/api";
import { useSession } from "../../../lib/useSession";
import { Header } from "../../Header";
import { deleteMeeting, retranscribe } from "../meetingActions";
import { MeetingDetailsBox } from "../MeetingDetailsBox";
import { MeetingMenu, type MenuItem } from "../MeetingMenu";
import { MeetingProgress } from "../MeetingProgress";
import { badgeOf, LANG_KEY, lengthText, sourceOf, statusText, titleOf, useErrorText } from "../meetingView";
import { SAVED_MS, useProtocolActions } from "../protocol";
import { ProtocolDocument } from "../ProtocolDocument";
import { ProtocolSidebar, sideBox } from "../ProtocolSidebar";
import { isTerminalMeeting as isTerminal } from "../status";
import { TranscriptDrawer } from "../TranscriptDrawer";
import { TranscriptPanel } from "../TranscriptPanel";
import { buttonClass, primaryClass } from "../ui";
import { useMeeting } from "../useMeeting";

type Follow = ReturnType<typeof useMeeting>;

/** The moment asked for in the URL (`?t=<seconds>`), if any. */
const momentOf = (raw: string | null) => {
  if (raw === null || raw.trim() === "") return undefined;
  const at = Number(raw);
  return Number.isFinite(at) && at >= 0 ? at : undefined;
};

/** One meeting: its progress while it is live or being processed, then its protocol. */
export default function MeetingPage() {
  const { id } = useParams<{ id: string }>();
  const { me, config, refresh: refreshSession } = useSession();
  const { t } = useT();
  const follow = useMeeting(me ? id : undefined);
  const { detail, missing, unreachable } = follow;

  useEffect(() => {
    if (me === null) window.location.href = "/";
  }, [me]);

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
          {detail && <span aria-hidden> / </span>}
          {detail && <span className="text-ink-2">{titleOf(t, detail.meeting)}</span>}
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
          <MeetingBody key={detail.meeting.id} detail={detail} follow={follow} logo={!!config?.meetingProtocolLogo} letterhead={!!config?.meetingProtocolLetterhead} />
        ) : (
          <p className="text-muted">{unreachable ? t("meetings.unavailable") : t("common.loading")}</p>
        )}
      </main>
    </>
  );
}

function MeetingBody({ detail, follow, logo, letterhead }: { detail: MeetingDetail; follow: Follow; logo: boolean; letterhead: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { t, when } = useT();
  const errorText = useErrorText();
  const { unreachable, onDetail, onMeeting, onMeetingView } = follow;
  const { meeting, protocol } = detail;
  const actions = useProtocolActions({ detail, onDetail, onMeeting, errorText });
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string>();
  const [showLabels, setShowLabels] = useState(true);
  const [busy, setBusy] = useState(false);
  // The transcript drawer lives in the URL, so a moment can be linked to: ?t=<seconds>, or ?transcript=1.
  const urlMoment = momentOf(params.get("t"));
  const [focus, setFocus] = useState<{ at: number; n: number } | undefined>(() => (urlMoment === undefined ? undefined : { at: urlMoment, n: 1 }));
  const drawerOpen = urlMoment !== undefined || params.get("transcript") === "1";
  // Back from the editor after a save: say so for a moment, then tidy the URL.
  const justSaved = params.get("saved") === "1";
  useEffect(() => {
    if (!justSaved) return;
    const off = setTimeout(() => router.replace(pathname, { scroll: false }), SAVED_MS);
    return () => clearTimeout(off);
  }, [justSaved, router, pathname]);

  const stop = async () => {
    setStopping(true);
    setError(undefined);
    try {
      onMeetingView(await api<MeetingView>(`/api/meetings/${meeting.id}/stop`, { method: "POST" }));
    } catch (error_) {
      setError(errorText(error_));
    } finally {
      setStopping(false);
    }
  };

  /** Opens the transcript at the moment a point was said, and plays it. */
  const jump = (at: number) => {
    setFocus((f) => ({ at, n: (f?.n ?? 0) + 1 }));
    router.replace(`${pathname}?t=${Math.floor(at)}`, { scroll: false });
  };
  const openTranscript = () => router.replace(`${pathname}?transcript=1`, { scroll: false });
  const closeTranscript = () => {
    setFocus(undefined);
    router.replace(pathname, { scroll: false });
  };

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
    } catch (error_) {
      setError(errorText(error_));
    } finally {
      setBusy(false);
    }
  };
  const locked = meeting.approvedAt !== null;
  const ended = isTerminal(meeting.status) && detail.segments.length > 0;
  const menu: MenuItem[] = [];
  if (ended && !locked && meeting.protocolStatus !== "pending" && protocol) {
    menu.push({ key: "rewrite", label: t("meetings.protocol.rewrite"), disabled: actions.busy, onSelect: () => void actions.rewrite() });
  }
  if (meeting.hasRecording && isTerminal(meeting.status) && !locked) {
    menu.push({
      key: "retranscribe",
      label: t("meetings.retranscribe.button"),
      disabled: busy || meeting.protocolStatus === "pending",
      onSelect: () =>
        void run(async () => {
          if (!window.confirm(t("meetings.retranscribe.confirm"))) return;
          onMeeting(await retranscribe(meeting.id));
        }),
    });
  }
  // An approved protocol is final: it can't be deleted either.
  if (!locked) {
    menu.push({
      key: "delete",
      label: t("meetings.delete.button"),
      danger: true,
      disabled: busy,
      onSelect: () =>
        void run(async () => {
          if (!window.confirm(t("meetings.delete.confirm"))) return;
          await deleteMeeting(meeting.id);
          router.push("/meetings");
        }),
    });
  }

  const panel = (inDrawer: boolean) => (
    <TranscriptPanel key={meeting.id} detail={detail} meeting={meeting} focus={inDrawer ? focus : undefined} actions={false} errorText={errorText} onDetail={onDetail} onMeeting={onMeeting} onDeleted={() => router.push("/meetings")} />
  );

  return (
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
            {meeting.version > 1 && <span>{t("meetings.version", { n: meeting.version })}</span>}
            {meeting.previousVersionId && (
              <Link href={`/meetings/${meeting.previousVersionId}`} className="text-brand underline">
                {t("meetings.previousVersion", { n: meeting.version - 1 })}
              </Link>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {protocol && (
            <button type="button" onClick={openTranscript} className={`${buttonClass} min-h-10`}>
              {t("meetings.openTranscript")}
            </button>
          )}
          {protocol && !locked && (
            <Link href={`/meetings/${meeting.id}/protocol`} className={`${primaryClass} inline-flex items-center !text-on-brand no-underline`}>
              {t("meetings.protocol.editProtocol")}
            </Link>
          )}
          {!isTerminal(meeting.status) && meeting.status !== "stopping" && (
            <button
              type="button"
              onClick={() => void stop()}
              disabled={stopping}
              className="min-h-10 cursor-pointer rounded-[10px] border border-danger-line bg-surface px-4 text-sm font-semibold text-danger hover:bg-alert-bg disabled:opacity-60"
            >
              {stopping ? t("meetings.stopping") : meeting.platform === "upload" ? t("meetings.upload.stop") : t("meetings.stop")}
            </button>
          )}
          <MeetingMenu items={menu} />
        </div>
      </div>
      {error && (
        <p role="alert" className="mb-3 rounded-xl border border-danger-line bg-surface px-3.5 py-2.5 text-sm text-danger print:hidden">
          {error}
        </p>
      )}

      {protocol ? (
        <>
          <MeetingProgress meeting={meeting} unreachable={unreachable} compact />
          {meeting.approvedAt !== null && (
            <div role="note" className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-brand bg-brand-soft px-4 py-3 print:hidden">
              <p className="m-0 min-w-0 flex-1 text-sm text-ink">
                {meeting.approvedByName
                  ? t("meetings.protocol.lockedBanner", { when: when(meeting.approvedAt), name: meeting.approvedByName })
                  : t("meetings.protocol.lockedBannerNoName", { when: when(meeting.approvedAt) })}
              </p>
              <button type="button" disabled={actions.busy} onClick={() => void actions.newVersion()} title={t("meetings.protocol.newVersionHint")} className={buttonClass}>
                {t("meetings.protocol.newVersion")}
              </button>
            </div>
          )}
          <div className="mt-4 flex flex-wrap items-start gap-5">
            <div className="min-w-0 flex-[999_1_640px]">
              <ProtocolDocument detail={detail} protocol={protocol} logo={logo} letterhead={letterhead} showLabels={showLabels} busy={actions.busy} onJump={jump} onTaskDone={(taskId, done) => void actions.setTaskDone(taskId, done)} />
            </div>
            <div className="min-w-0 flex-[1_1_300px]">
              <ProtocolSidebar detail={detail} protocol={protocol} actions={actions} saved={actions.saved || justSaved} showLabels={showLabels} onShowLabels={setShowLabels} />
            </div>
          </div>
          {drawerOpen && (
            <TranscriptDrawer title={t("meetings.transcript")} subtitle={titleOf(t, meeting)} onClose={closeTranscript}>
              {panel(true)}
            </TranscriptDrawer>
          )}
        </>
      ) : (
        <>
          <MeetingProgress meeting={meeting} unreachable={unreachable} />
          {ended && <ProtocolState detail={detail} actions={actions} onDetail={onDetail} errorText={errorText} />}
          <section aria-label={t("meetings.transcript")} className="mt-5 rounded-[16px] border border-line bg-surface p-5 print:hidden">
            {panel(false)}
          </section>
        </>
      )}
    </>
  );
}

/** A meeting that has a transcript but no protocol (yet): being written, failed, or never written. */
function ProtocolState({
  detail,
  actions,
  onDetail,
  errorText,
}: {
  detail: MeetingDetail;
  actions: ReturnType<typeof useProtocolActions>;
  onDetail: (d: MeetingDetail) => void;
  errorText: (error: unknown) => string;
}) {
  const { t } = useT();
  const { meeting, details } = detail;
  if (meeting.protocolStatus === "pending") {
    return (
      <div role="status" className="mt-5 flex items-center gap-3 rounded-xl bg-panel px-4 py-5 print:hidden">
        <span className="size-5 animate-spin rounded-full border-2 border-line-strong border-t-brand" aria-hidden />
        <div>
          <p className="m-0 font-semibold text-ink">{t("meetings.protocol.pending")}</p>
          <p className="m-0 text-[13px] text-muted">{t("meetings.protocol.pendingHint")}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="mt-5 flex flex-col items-start gap-3 rounded-xl bg-panel px-4 py-5 print:hidden">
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
        <button type="button" onClick={() => void actions.rewrite()} disabled={actions.busy} className={primaryClass}>
          {t("meetings.protocol.write")}
        </button>
      )}
      {actions.error && <p className="m-0 text-sm text-danger">{actions.error}</p>}
      <p className="m-0 text-[13px] text-muted">{t("meetings.details.beforeWriting")}</p>
      <h2 className="m-0 mt-1 text-[14px] font-bold">{t("meetings.details.title")}</h2>
      <MeetingDetailsBox key={meeting.id} meeting={meeting} details={details} onDetail={onDetail} errorText={errorText} className={`${sideBox} self-stretch`} />
    </div>
  );
}
