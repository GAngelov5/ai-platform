"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { isTerminalMeeting } from "./status";
import type { MeetingDetail, MeetingDetails, MeetingView, TranscriptSegment } from "@platform/contracts";
import { useT } from "@platform/ui";
import { api } from "../../lib/api";
import { DetailsForm } from "./DetailsForm";
import { buttonClass, clock, dangerClass, inputClass, VOICE_COLORS } from "./ui";

/**
 * Consecutive lines of one speaker read as one paragraph. An added transcript without times keeps
 * its own paragraphs when it names no speakers.
 */
export function paragraphs(segments: TranscriptSegment[]) {
  const out: { key: string; speaker: string | null; start: number; end: number; lines: TranscriptSegment[] }[] = [];
  for (const seg of segments) {
    const last = out[out.length - 1];
    const untimed = !!last && last.end === 0 && seg.end === 0;
    if (last && last.speaker === seg.speaker && (untimed ? seg.speaker !== null : seg.start - last.end < 6)) {
      last.lines.push(seg);
      last.end = seg.end;
    } else out.push({ key: seg.id, speaker: seg.speaker, start: seg.start, end: seg.end, lines: [seg] });
  }
  return out;
}

const fmtDuration = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.round((s % 3600) / 60)).padStart(2, "0")} h` : s >= 60 ? `${Math.round(s / 60)} min` : `${Math.round(s)} s`);

/**
 * The transcript, with the recording to listen to (click a time to hear that moment), the names
 * of the voices, the meeting's details, and transcribing again or deleting the meeting.
 */
export function TranscriptPanel({
  detail,
  meeting,
  focus,
  onDetail,
  onMeeting,
  onDeleted,
  errorText,
}: {
  detail: MeetingDetail | undefined;
  meeting: MeetingView;
  /** A moment to show (from the protocol); `n` changes with every request. */
  focus?: { at: number; n: number };
  onDetail: (d: MeetingDetail) => void;
  onMeeting: (m: MeetingView) => void;
  onDeleted: () => void;
  errorText: (err: unknown) => string;
}) {
  const { t, lang } = useT();
  const segments = detail?.segments ?? [];
  const names = detail?.speakerNames ?? {};
  const paras = useMemo(() => paragraphs(segments), [segments]);
  // An added transcript may have no times, or no speakers.
  const timed = segments.some((s) => s.end > 0);
  const named = segments.some((s) => s.speaker);
  const voices = useMemo(() => {
    const talk = new Map<string, number>();
    for (const s of segments) if (s.speaker) talk.set(s.speaker, (talk.get(s.speaker) ?? 0) + Math.max(0, s.end - s.start));
    return [...talk.entries()];
  }, [segments]);
  const colorOf = (speaker: string | null) => (speaker ? VOICE_COLORS[Math.max(0, voices.findIndex(([v]) => v === speaker)) % VOICE_COLORS.length] : undefined);
  const nameOf = (speaker: string | null) => (speaker ? names[speaker]?.trim() || speaker : t("meetings.unknownSpeaker"));

  const player = useRef<HTMLAudioElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [highlight, setHighlight] = useState<string>();
  const [speakerDraft, setSpeakerDraft] = useState<Record<string, string>>();
  const [detailsDraft, setDetailsDraft] = useState<MeetingDetails>();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState<string>();
  const locked = !!meeting.approvedAt;

  useEffect(() => {
    setSpeakerDraft(undefined);
    setDetailsDraft(undefined);
    setError(undefined);
    stick.current = true;
  }, [meeting.id]);

  // Keep the newest line in view while a meeting is live, unless the reader scrolled up.
  useEffect(() => {
    const el = list.current;
    if (el && stick.current && !isTerminalMeeting(meeting.status)) el.scrollTop = el.scrollHeight;
  }, [segments.length, meeting.status]);

  const seek = (at: number) => {
    const a = player.current;
    if (!a) return;
    a.currentTime = at;
    void a.play().catch(() => {});
  };

  useEffect(() => {
    if (!focus) return;
    const target = [...paras].reverse().find((p) => p.start <= focus.at + 1) ?? paras[0];
    if (!target) return;
    stick.current = false;
    setHighlight(target.key);
    setTimeout(() => document.getElementById(`para-${target.key}`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 50);
    seek(focus.at);
    const off = setTimeout(() => setHighlight((h) => (h === target.key ? undefined : h)), 3000);
    return () => clearTimeout(off);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.n]);

  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what);
    setError(undefined);
    try {
      await fn();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(undefined);
    }
  };
  const flash = (what: string) => {
    setSaved(what);
    setTimeout(() => setSaved((s) => (s === what ? undefined : s)), 2500);
  };

  const saveSpeakers = () =>
    run("speakers", async () => {
      onDetail(await api<MeetingDetail>(`/api/meetings/${meeting.id}`, { method: "PATCH", body: { speakerNames: speakerDraft } }));
      setSpeakerDraft(undefined);
      flash("speakers");
    });
  const saveDetails = () =>
    run("details", async () => {
      onDetail(await api<MeetingDetail>(`/api/meetings/${meeting.id}`, { method: "PATCH", body: { details: detailsDraft } }));
      setDetailsDraft(undefined);
      flash("details");
    });
  const retranscribe = () =>
    run("retranscribe", async () => {
      if (!window.confirm(t("meetings.retranscribe.confirm"))) return;
      onMeeting(await api<MeetingView>(`/api/meetings/${meeting.id}/retranscribe`, { method: "POST" }));
    });
  const remove = () =>
    run("delete", async () => {
      if (!window.confirm(t("meetings.delete.confirm"))) return;
      await api(`/api/meetings/${meeting.id}`, { method: "DELETE" });
      onDeleted();
    });

  const box = "flex flex-col gap-2.5 rounded-xl border border-line bg-surface px-4 py-3";
  return (
    <div className="flex flex-wrap items-start gap-4">
      <div className="min-w-0 flex-[999_1_480px]">
        {meeting.hasRecording && (
          <audio ref={player} controls preload="metadata" src={`/api/meetings/${meeting.id}/recording`} className="mb-3 w-full" aria-label={t("meetings.player")} />
        )}
        <div className="flex items-baseline justify-between">
          <h3 className="m-0 text-[15px] font-bold">{t("meetings.transcript")}</h3>
          {segments.length > 0 && <span className="text-[13px] text-muted">{t("meetings.segments", { n: segments.length })}</span>}
        </div>
        <div
          ref={list}
          onScroll={(e) => {
            const el = e.currentTarget;
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
          }}
          aria-live="polite"
          className="mt-2 max-h-[560px] min-h-[160px] overflow-y-auto rounded-xl border border-line bg-canvas px-4 py-3"
        >
          {segments.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted">
              {meeting.platform === "upload" ? t("meetings.upload.transcriptWaiting") : meeting.status === "active" ? t("meetings.transcript.empty") : t("meetings.transcript.waiting")}
            </p>
          ) : (
            paras.map((p) => (
              <div key={p.key} id={`para-${p.key}`} className={`border-b border-line py-2.5 transition-colors last:border-b-0 ${highlight === p.key ? "-mx-2 rounded-lg bg-warn-bg px-2" : ""}`}>
                {(named || timed) && (
                <div className="mb-0.5 flex items-baseline gap-2 text-[13px]">
                  {named && (
                  <span className="flex items-center gap-1.5 font-bold" style={{ color: colorOf(p.speaker) }}>
                    <span className="size-2 rounded-full" style={{ background: colorOf(p.speaker) ?? "currentColor" }} aria-hidden />
                    {nameOf(p.speaker)}
                  </span>
                  )}
                  {!timed ? null : meeting.hasRecording ? (
                    <button
                      type="button"
                      onClick={() => seek(p.start)}
                      title={t("meetings.listenAt", { time: clock(p.start) })}
                      className="cursor-pointer border-0 bg-transparent p-0 text-[13px] text-muted tabular-nums underline-offset-2 hover:text-brand hover:underline"
                    >
                      {clock(p.start)}
                    </button>
                  ) : (
                    <span className="text-muted tabular-nums">{clock(p.start)}</span>
                  )}
                </div>
                )}
                <p className="m-0 text-[15px] leading-relaxed text-ink-2">
                  {p.lines.map((l) => (
                    <span key={l.id} className={l.final ? undefined : "text-muted italic"} title={l.final ? undefined : t("meetings.transcript.draft")}>
                      {l.text}{" "}
                    </span>
                  ))}
                </p>
              </div>
            ))
          )}
        </div>
      </div>

      <aside className="flex min-w-0 flex-[1_1_260px] flex-col gap-3">
        {voices.length > 0 && (
          <section className={box} aria-label={t("meetings.speakers.title")}>
            <h3 className="m-0 text-[14px] font-bold">{t("meetings.speakers.title")}</h3>
            <p className="m-0 text-[13px] text-muted">{t("meetings.speakers.hint")}</p>
            {voices.map(([voice, seconds]) => (
              <div key={voice} className="flex items-center gap-2">
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: colorOf(voice) }} aria-hidden />
                <input
                  aria-label={voice}
                  placeholder={voice}
                  disabled={locked}
                  value={(speakerDraft ?? names)[voice] ?? ""}
                  onChange={(e) => setSpeakerDraft({ ...(speakerDraft ?? names), [voice]: e.target.value })}
                  className={inputClass}
                />
                {timed && <span className="shrink-0 text-[12px] whitespace-nowrap text-muted">{fmtDuration(seconds)}</span>}
              </div>
            ))}
            {speakerDraft && (
              <div className="flex gap-2">
                <button type="button" disabled={!!busy} onClick={() => void saveSpeakers()} className={buttonClass}>
                  {t("meetings.speakers.save")}
                </button>
                <button type="button" onClick={() => setSpeakerDraft(undefined)} className="cursor-pointer border-0 bg-transparent text-sm text-muted underline">
                  {t("meetings.protocol.discard")}
                </button>
              </div>
            )}
            {saved === "speakers" && <p className="m-0 text-[13px] text-brand">{t("meetings.speakers.saved")}</p>}
          </section>
        )}

        {detail && (
          <details className={box}>
            <summary className="cursor-pointer text-[14px] font-bold">{t("meetings.details.title")}</summary>
            <DetailsForm compact disabled={locked} value={detailsDraft ?? detail.details} onChange={setDetailsDraft} />
            {detailsDraft && (
              <div className="flex gap-2">
                <button type="button" disabled={!!busy} onClick={() => void saveDetails()} className={buttonClass}>
                  {t("meetings.details.save")}
                </button>
                <button type="button" onClick={() => setDetailsDraft(undefined)} className="cursor-pointer border-0 bg-transparent text-sm text-muted underline">
                  {t("meetings.protocol.discard")}
                </button>
              </div>
            )}
            {saved === "details" && <p className="m-0 text-[13px] text-brand">{t("meetings.details.saved")}</p>}
            {locked && <p className="m-0 text-[13px] text-muted">{t("meetings.protocol.lockedNote")}</p>}
          </details>
        )}

        <section className={box}>
          {segments.length > 0 && (
            <a href={`/api/meetings/${meeting.id}/transcript.md?lang=${lang}`} download className={`${buttonClass} flex items-center justify-center !text-ink no-underline`}>
              {meeting.protocolStatus === "ready" ? t("meetings.downloadProtocol") : t("meetings.download")}
            </a>
          )}
          {meeting.hasRecording && isTerminalMeeting(meeting.status) && !locked && (
            <button type="button" disabled={!!busy || meeting.protocolStatus === "pending"} onClick={() => void retranscribe()} className={buttonClass}>
              {t("meetings.retranscribe.button")}
            </button>
          )}
          <button type="button" disabled={!!busy} onClick={() => void remove()} className={dangerClass}>
            {t("meetings.delete.button")}
          </button>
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
