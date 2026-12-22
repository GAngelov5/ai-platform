"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { MEETING_LANGUAGES, type MeetingDetail, type MeetingDetails, type MeetingView } from "@platform/contracts";
import { useT } from "@platform/ui";
import { api, ApiRequestError, uploadFile } from "../../lib/api";
import { useSession } from "../../lib/useSession";
import { Header } from "../Header";
import { DetailsForm, EMPTY_DETAILS } from "./DetailsForm";
import { ProtocolPanel } from "./ProtocolPanel";
import { clearSavedRecording, Recorder } from "./Recorder";
import { badgeOf, hintOf, LANG_KEY, sizeText, sourceOf, statusText, steps, titleOf, useErrorText } from "./meetingView";
import { isTerminalMeeting as isTerminal } from "./status";
import { TranscriptPanel } from "./TranscriptPanel";
import { bgDate, bgTime, buttonClass, primaryClass } from "./ui";
import { useMeeting } from "./useMeeting";

/** Recordings people make of meetings: any audio, and video (only its sound is used). */
const ACCEPT = "audio/*,video/*,.m4a,.mp3,.wav,.ogg,.oga,.opus,.webm,.mp4,.m4v,.mov,.mkv,.aac,.flac,.amr,.3gp,.wma";

/** Transcripts people add: Teams, Zoom and Meet exports, or any text. */
const TRANSCRIPT_ACCEPT = ".txt,.vtt,.srt,.md,text/plain,text/vtt";
/** The API takes transcripts of up to 2 MB. */
const MAX_TRANSCRIPT_BYTES = 2 * 1024 * 1024;

export default function MeetingsPage() {
  const { me, config, refresh } = useSession();
  const { t, when } = useT();
  const errorText = useErrorText();
  const [meetings, setMeetings] = useState<MeetingView[]>();
  const [selectedId, setSelectedId] = useState<string>();
  const [link, setLink] = useState("");
  const [language, setLanguage] = useState<(typeof MEETING_LANGUAGES)[number]>("bg");
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string>();
  const [tab, setTab] = useState<"protocol" | "transcript">();
  const [focus, setFocus] = useState<{ at: number; n: number }>();

  // A new meeting: a file or a recording made here, or its transcript, and what people know about the meeting.
  const [source, setSource] = useState<"upload" | "record" | "transcript">("upload");
  const [transcript, setTranscript] = useState<{ text: string; name?: string }>({ text: "" });
  const transcriptInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ file: File; recorded: boolean }>();
  const [recording, setRecording] = useState(false);
  const [recorderKey, setRecorderKey] = useState(0);
  const [details, setDetails] = useState<MeetingDetails>(EMPTY_DETAILS);
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<{ name: string; fraction: number; abort: AbortController }>();
  const [uploadError, setUploadError] = useState<string>();
  const [dragging, setDragging] = useState(false);
  const maxUpload = config?.meetingUploadMaxBytes;

  const freshDetails = useCallback(
    (): MeetingDetails => ({ ...EMPTY_DETAILS, meetingType: config?.meetingDefaults?.meetingType ?? "", approver: config?.meetingDefaults?.approver ?? "", date: bgDate() }),
    [config],
  );
  useEffect(() => setDetails(freshDetails()), [freshDetails]);
  // Without the transcriber, a transcript is the only way in.
  useEffect(() => {
    if (config && !config.meetingUploadsEnabled) setSource("transcript");
  }, [config]);

  useEffect(() => {
    if (me === null) window.location.href = "/";
  }, [me]);

  const loadList = useCallback(async () => {
    const list = await api<MeetingView[]>("/api/meetings");
    setMeetings(list);
    setSelectedId((id) => id ?? list[0]?.id);
  }, []);

  useEffect(() => {
    if (me) void loadList().catch(() => setMeetings([]));
  }, [me, loadList]);

  const { detail, unreachable, refresh: follow, onDetail, onMeeting, onMeetingView } = useMeeting(selectedId, (m) => setMeetings((list) => list?.map((x) => (x.id === m.id ? m : x))));

  useEffect(() => {
    setTab(undefined);
    setFocus(undefined);
  }, [selectedId]);

  /** Opens the transcript at the moment a point was said, and plays it. */
  const jump = (at: number) => {
    setTab("transcript");
    setFocus((f) => ({ at, n: (f?.n ?? 0) + 1 }));
  };

  const pick = (f: File | undefined, recorded: boolean) => {
    setUploadError(undefined);
    if (!f) return setFile(undefined);
    if (maxUpload && f.size > maxUpload) return setUploadError(t("meetings.upload.tooLarge", { size: sizeText(maxUpload) }));
    setFile({ file: f, recorded });
  };

  const onRecorded = useCallback((f: File | undefined, startedAt?: Date) => {
    setFile(f ? { file: f, recorded: true } : undefined);
    if (f && startedAt) setDetails((d) => ({ ...d, time: d.time || bgTime(startedAt), date: d.date || bgDate(startedAt) }));
  }, []);

  /** Uploads the recording with the meeting's details; once accepted it is selected and followed while it is transcribed. */
  const upload = async () => {
    if (!file || uploading || recording) return;
    setUploadError(undefined);
    const abort = new AbortController();
    setUploading({ name: file.file.name, fraction: 0, abort });
    try {
      let m = await uploadFile<MeetingView>("/api/meetings/recordings", file.file, (fraction) => setUploading((u) => u && { ...u, fraction }), abort.signal);
      // The details go with it before the transcript is ready (the protocol is written from them).
      m = (await api<MeetingDetail>(`/api/meetings/${m.id}`, { method: "PATCH", body: { details } }).catch(() => undefined))?.meeting ?? m;
      if (file.recorded) {
        await clearSavedRecording();
        setRecorderKey((k) => k + 1);
      }
      setFile(undefined);
      setDetails(freshDetails());
      setMeetings((list) => [m, ...(list ?? []).filter((x) => x.id !== m.id)]);
      setSelectedId(m.id);
      follow();
    } catch (err) {
      if ((err as Error).name !== "AbortError") setUploadError(err instanceof ApiRequestError && err.status === 0 ? t("meetings.upload.failed") : errorText(err));
    } finally {
      setUploading(undefined);
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  /** A transcript file is read here, into the text box, so people can check or trim it first. */
  const pickTranscript = async (f: File | undefined) => {
    setUploadError(undefined);
    if (!f) return;
    if (f.size > MAX_TRANSCRIPT_BYTES) return setUploadError(t("meetings.error.meeting_too_large_transcript"));
    setTranscript({ text: await f.text(), name: f.name });
    if (transcriptInput.current) transcriptInput.current.value = "";
  };

  /** Adds the transcript with the meeting's details; the protocol is written from it straight away. */
  const addTranscript = async () => {
    if (!transcript.text.trim() || uploading) return;
    setUploadError(undefined);
    const name = transcript.name ?? t("meetings.transcriptTab.pastedName", { date: bgDate() });
    const body = new File([transcript.text], name, { type: "text/plain" });
    if (body.size > MAX_TRANSCRIPT_BYTES) return setUploadError(t("meetings.error.meeting_too_large_transcript"));
    const abort = new AbortController();
    setUploading({ name, fraction: 0, abort });
    try {
      let m = await uploadFile<MeetingView>("/api/meetings/transcripts", body, (fraction) => setUploading((u) => u && { ...u, fraction }), abort.signal);
      m = (await api<MeetingDetail>(`/api/meetings/${m.id}`, { method: "PATCH", body: { details } }).catch(() => undefined))?.meeting ?? m;
      setTranscript({ text: "" });
      setDetails(freshDetails());
      setMeetings((list) => [m, ...(list ?? []).filter((x) => x.id !== m.id)]);
      setSelectedId(m.id);
      follow();
    } catch (err) {
      if ((err as Error).name !== "AbortError") setUploadError(err instanceof ApiRequestError && err.status === 0 ? t("meetings.upload.failed") : errorText(err));
    } finally {
      setUploading(undefined);
    }
  };

  const invite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!link.trim()) return;
    setSending(true);
    setError(undefined);
    try {
      const m = await api<MeetingView>("/api/meetings", { method: "POST", body: { meetingUrl: link.trim(), language } });
      setLink("");
      setMeetings((list) => [m, ...(list ?? []).filter((x) => x.id !== m.id)]);
      setSelectedId(m.id);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSending(false);
    }
  };

  const stop = async (id: string) => {
    setStopping(true);
    setError(undefined);
    try {
      onMeetingView(await api<MeetingView>(`/api/meetings/${id}/stop`, { method: "POST" }));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setStopping(false);
    }
  };

  const onDeleted = () => {
    const rest = (meetings ?? []).filter((x) => x.id !== selectedId);
    setMeetings(rest);
    setSelectedId(rest[0]?.id);
  };

  const selected = detail?.meeting.id === selectedId ? detail : undefined;
  const sel = selected?.meeting ?? meetings?.find((m) => m.id === selectedId);
  const ended = !!sel && isTerminal(sel.status) && (selected?.segments.length ?? 0) > 0;
  const shownTab = ended ? (tab ?? "protocol") : "transcript";
  const sourceTab = (k: "upload" | "record" | "transcript") => (
    <button
      key={k}
      type="button"
      role="tab"
      aria-selected={source === k}
      disabled={!!uploading || (recording && k !== source)}
      onClick={() => {
        setSource(k);
        setFile((f) => (f && f.recorded === (k === "record") ? f : undefined));
        setUploadError(undefined);
      }}
      className={`-mb-px min-h-10 cursor-pointer border-0 border-b-2 bg-transparent px-3 text-sm font-semibold disabled:cursor-default disabled:opacity-60 ${source === k ? "border-brand text-brand" : "border-transparent text-muted hover:text-ink"}`}
    >
      {t(k === "upload" ? "meetings.new.uploadTab" : k === "record" ? "meetings.new.recordTab" : "meetings.new.transcriptTab")}
    </button>
  );

  return (
    <>
      <div className="print:hidden">
        <Header me={me} config={config} onLogout={refresh} active="meetings" />
      </div>
      <div className="mx-auto max-w-[1400px] px-6 py-7 print:max-w-none print:p-0">
        <div className="mb-5 print:hidden">
          <h1 className="text-[26px] font-bold tracking-tight">{t("meetings.title")}</h1>
          <p className="mt-1 max-w-[760px] text-muted">{t("meetings.subtitle")}</p>
        </div>

        {config?.meetingsEnabled && (
          <section aria-label={t("meetings.new.title")} className="mb-6 rounded-[16px] border border-line bg-surface p-5 print:hidden">
            <h2 className="mb-2 text-[17px] font-bold">{t("meetings.new.title")}</h2>
            <div className="flex flex-wrap items-start gap-6">
              <div className="flex min-w-0 flex-[1_1_380px] flex-col gap-3">
                <div role="tablist" aria-label={t("meetings.new.title")} className="flex gap-1 border-b border-line">
                  {config.meetingUploadsEnabled && sourceTab("upload")}
                  {config.meetingUploadsEnabled && sourceTab("record")}
                  {sourceTab("transcript")}
                </div>
                {source === "transcript" ? (
                  <div className="flex flex-col gap-2">
                    <textarea
                      value={transcript.text}
                      onChange={(e) => setTranscript((x) => ({ ...x, text: e.target.value }))}
                      disabled={!!uploading}
                      rows={10}
                      aria-label={t("meetings.transcriptTab.label")}
                      placeholder={t("meetings.transcriptTab.placeholder")}
                      className="min-h-[200px] w-full resize-y rounded-[12px] border border-line-strong bg-canvas px-3 py-2.5 text-[14px] leading-relaxed text-ink outline-none focus:border-brand"
                    />
                    <div className="flex flex-wrap items-center gap-3">
                      <button type="button" onClick={() => transcriptInput.current?.click()} disabled={!!uploading} className={buttonClass}>
                        {t("meetings.transcriptTab.choose")}
                      </button>
                      {transcript.name && <span className="min-w-0 truncate text-[13px] text-muted">{transcript.name}</span>}
                      <input
                        ref={transcriptInput}
                        type="file"
                        accept={TRANSCRIPT_ACCEPT}
                        className="hidden"
                        aria-label={t("meetings.transcriptTab.choose")}
                        onChange={(e) => void pickTranscript(e.target.files?.[0])}
                      />
                    </div>
                  </div>
                ) : source === "upload" ? (
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (!uploading) setDragging(true);
                    }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragging(false);
                      if (!uploading) pick(e.dataTransfer.files[0], false);
                    }}
                    className={`flex min-h-[150px] flex-col items-center justify-center gap-3 rounded-[12px] border-2 border-dashed px-4 py-6 text-center ${dragging ? "border-brand bg-brand-soft" : "border-line-strong bg-canvas"}`}
                  >
                    {file && !file.recorded ? (
                      <>
                        <p className="m-0 max-w-full truncate font-semibold text-ink">{file.file.name}</p>
                        <p className="m-0 text-[13px] text-muted">{sizeText(file.file.size)}</p>
                        {!uploading && (
                          <button type="button" onClick={() => fileInput.current?.click()} className={buttonClass}>
                            {t("meetings.new.chooseAnother")}
                          </button>
                        )}
                      </>
                    ) : (
                      <>
                        <p className="m-0 text-[15px] text-ink-2">{t("meetings.upload.drop")}</p>
                        <button type="button" onClick={() => fileInput.current?.click()} className={primaryClass}>
                          {t("meetings.upload.choose")}
                        </button>
                      </>
                    )}
                    <input
                      ref={fileInput}
                      type="file"
                      accept={ACCEPT}
                      className="hidden"
                      aria-label={t("meetings.upload.choose")}
                      onChange={(e) => pick(e.target.files?.[0], false)}
                    />
                  </div>
                ) : (
                  <Recorder key={recorderKey} onFile={onRecorded} onBusy={setRecording} />
                )}
                <p className="m-0 text-[13px] text-muted">
                  {source === "transcript"
                    ? t("meetings.transcriptTab.note")
                    : t(config.meetingRecordingsKept ? "meetings.upload.noteKept" : "meetings.upload.note", { size: sizeText(maxUpload ?? 1024 ** 3) })}
                </p>
              </div>

              <details open className="min-w-0 flex-[1_1_420px]">
                <summary className="mb-3 cursor-pointer text-[15px] font-bold">
                  {t("meetings.details.title")} <span className="text-[13px] font-normal text-muted">{t("meetings.details.optional")}</span>
                </summary>
                <DetailsForm value={details} onChange={setDetails} disabled={!!uploading} />
              </details>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-4">
              {source === "transcript" ? (
                <button type="button" onClick={() => void addTranscript()} disabled={!transcript.text.trim() || !!uploading} className={`${primaryClass} min-h-11 px-5`}>
                  {t("meetings.transcriptTab.submit")}
                </button>
              ) : (
                <button type="button" onClick={() => void upload()} disabled={!file || !!uploading || recording} className={`${primaryClass} min-h-11 px-5`}>
                  {t("meetings.new.submit")}
                </button>
              )}
              {uploading ? (
                <div className="flex min-w-0 flex-[1_1_300px] items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="m-0 mb-1 truncate text-sm font-semibold text-ink" role="status">
                      {source === "transcript"
                        ? t("meetings.transcriptTab.adding")
                        : uploading.fraction < 1
                          ? t("meetings.upload.uploading", { name: uploading.name, percent: Math.floor(uploading.fraction * 100) })
                          : t("meetings.upload.checking")}
                    </p>
                    <div role="progressbar" aria-label={uploading.name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(uploading.fraction * 100)} className="h-2 overflow-hidden rounded-full bg-panel">
                      <div className={`h-full bg-brand transition-[width] ${uploading.fraction >= 1 ? "animate-pulse" : ""}`} style={{ width: `${Math.max(2, uploading.fraction * 100)}%` }} />
                    </div>
                  </div>
                  {uploading.fraction < 1 && (
                    <button type="button" onClick={() => uploading.abort.abort()} className={buttonClass}>
                      {t("meetings.upload.cancel")}
                    </button>
                  )}
                </div>
              ) : (
                <span className="text-[13px] text-muted">
                  {source === "transcript" ? (!transcript.text.trim() ? t("meetings.transcriptTab.need") : "") : recording ? t("meetings.new.stopFirst") : !file ? t("meetings.new.needFile") : ""}
                </span>
              )}
            </div>
            {uploadError && (
              <p role="alert" className="mt-3 rounded-xl border border-danger-line bg-surface px-3.5 py-2.5 text-sm text-danger">
                {uploadError}
              </p>
            )}
          </section>
        )}

        {config?.meetingBotEnabled && (
          <form onSubmit={invite} aria-label={t("meetings.invite.title")} className="mb-6 rounded-[16px] border border-line bg-surface p-5 print:hidden">
            <h2 className="mb-3 text-[17px] font-bold">{t("meetings.invite.title")}</h2>
            <div className="flex flex-wrap items-end gap-3">
              <label className="flex min-w-0 flex-[1_1_420px] flex-col gap-1.5 text-[13px] font-semibold text-ink-2">
                {t("meetings.invite.label")}
                <input
                  type="url"
                  inputMode="url"
                  required
                  value={link}
                  onChange={(e) => setLink(e.target.value)}
                  placeholder={t("meetings.invite.placeholder")}
                  className="min-h-11 rounded-[10px] border border-line-strong bg-canvas px-3 text-[15px] font-normal text-ink outline-none focus:border-brand"
                />
              </label>
              <div className="flex flex-col gap-1.5">
                <span id="meeting-lang" className="text-[13px] font-semibold text-ink-2">
                  {t("meetings.invite.language")}
                </span>
                <div role="group" aria-labelledby="meeting-lang" className="flex gap-0.5 rounded-[10px] bg-panel p-0.5">
                  {MEETING_LANGUAGES.map((l) => (
                    <button
                      key={l}
                      type="button"
                      aria-pressed={language === l}
                      onClick={() => setLanguage(l)}
                      className={`min-h-10 cursor-pointer rounded-lg border-0 px-3 text-sm font-semibold ${language === l ? "bg-surface text-brand shadow-sm" : "bg-transparent text-muted hover:text-ink"}`}
                    >
                      {t(LANG_KEY[l])}
                    </button>
                  ))}
                </div>
              </div>
              <button type="submit" disabled={sending || !link.trim()} className={`${primaryClass} min-h-11 px-5`}>
                {sending ? t("meetings.invite.sending") : t("meetings.invite.button")}
              </button>
            </div>
            <p className="mt-3 text-[13px] text-muted">{t("meetings.invite.note")}</p>
            {error && (
              <p role="alert" className="mt-3 rounded-xl border border-danger-line bg-surface px-3.5 py-2.5 text-sm text-danger">
                {error}
              </p>
            )}
          </form>
        )}

        {meetings === undefined ? (
          <p className="text-muted">{t("common.loading")}</p>
        ) : meetings.length === 0 ? (
          <div className="rounded-[16px] border border-dashed border-line-strong p-8 text-center text-muted print:hidden">
            <p className="font-semibold text-ink-2">{t("meetings.emptyTitle")}</p>
            <p className="mt-1 text-[13.5px]">{t("meetings.emptyText")}</p>
          </div>
        ) : (
          <div className="flex flex-wrap items-start gap-4">
            <section aria-label={t("meetings.list")} className="flex max-w-[340px] min-w-0 flex-[1_1_260px] flex-col gap-2 print:hidden">
              <h2 className="text-[13px] font-bold tracking-wide text-muted uppercase">{t("meetings.list")}</h2>
              <ul className="m-0 flex flex-col gap-2 p-0">
                {meetings.map((m) => {
                  const isSel = m.id === selectedId;
                  return (
                    <li key={m.id} className="list-none">
                      <button
                        type="button"
                        aria-current={isSel ? "true" : undefined}
                        onClick={() => setSelectedId(m.id)}
                        className={`flex min-h-[68px] w-full cursor-pointer flex-col gap-1 rounded-[14px] bg-surface px-3.5 py-3 text-left text-ink ${isSel ? "border-2 border-brand" : "border border-line hover:border-line-strong"}`}
                      >
                        <span className="min-w-0 truncate font-bold">{titleOf(t, m)}</span>
                        <span className="flex items-center justify-between gap-2">
                          <span className="truncate text-[13px] text-muted">{when(m.createdAt)}</span>
                          <span className={`flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold whitespace-nowrap ${badgeOf(m)}`}>
                            {m.status === "active" && <span className="size-2 animate-pulse rounded-full bg-live" aria-hidden />}
                            {statusText(t, m)}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>

            {sel && (
              <section aria-label={titleOf(t, sel)} className="min-w-0 flex-[999_1_640px] rounded-[16px] border border-line bg-surface p-6 print:border-0 print:p-0">
                <div className="flex flex-wrap items-start justify-between gap-3 print:hidden">
                  <div className="min-w-0">
                    <h2 className="truncate text-[20px] font-bold tracking-tight">
                      <Link href={`/meetings/${sel.id}`} className="text-ink hover:text-brand">
                        {titleOf(t, sel)}
                      </Link>
                    </h2>
                    <p className="truncate text-[13px] text-muted">
                      {when(sel.createdAt)} · {sourceOf(t, sel)} · {t(LANG_KEY[sel.language])}
                    </p>
                  </div>
                  {!isTerminal(sel.status) && sel.status !== "stopping" && (
                    <button
                      type="button"
                      onClick={() => void stop(sel.id)}
                      disabled={stopping}
                      className="min-h-10 cursor-pointer rounded-[10px] border border-danger-line bg-surface px-4 text-sm font-semibold text-danger hover:bg-alert-bg disabled:opacity-60"
                    >
                      {stopping ? t("meetings.stopping") : sel.platform === "upload" ? t("meetings.upload.stop") : t("meetings.stop")}
                    </button>
                  )}
                </div>

                <ol aria-label={statusText(t, sel)} className="m-0 mt-5 flex flex-wrap gap-2 p-0 print:hidden">
                  {steps(sel).map(({ step, reached: stepReached, current, busy, live }, i) => {
                    const reached = sel.status === "failed" ? false : stepReached;
                    return (
                      <li
                        key={step}
                        aria-current={current ? "step" : undefined}
                        className={`flex min-h-9 flex-[1_1_130px] list-none items-center gap-2 rounded-[10px] px-3 text-[13px] font-semibold ${reached ? "bg-brand-soft text-brand" : current ? "bg-warn-bg text-warn-ink" : "bg-panel text-muted"}`}
                      >
                        <span className={`flex size-5 items-center justify-center rounded-full text-[11px] ${reached ? "bg-brand text-on-brand" : "bg-surface text-muted"}`}>{reached ? "✓" : i + 1}</span>
                        {t(step)}
                        {current && live && <span className="ml-auto size-2 animate-pulse rounded-full bg-live" aria-hidden />}
                        {current && busy && <span className="ml-auto size-3.5 animate-spin rounded-full border-2 border-line-strong border-t-brand" aria-hidden />}
                      </li>
                    );
                  })}
                </ol>

                <p
                  role="status"
                  className={`mt-4 rounded-xl px-3.5 py-3 text-sm print:hidden ${
                    sel.status === "awaiting_admission" ? "border border-warn-line bg-warn-bg font-semibold text-warn-ink" : sel.status === "failed" || sel.status === "needs_help" ? "bg-alert-bg text-alert-ink" : "bg-panel text-ink-2"
                  }`}
                >
                  {hintOf(t, sel)}
                  {sel.error && (sel.status === "failed" || sel.status === "needs_help") && <span className="mt-1 block text-[13px] opacity-80">{sel.error}</span>}
                </p>
                {unreachable && <p className="mt-2 text-[13px] text-alert-ink print:hidden">{t("meetings.unavailable")}</p>}

                {ended && (
                  <div role="tablist" aria-label={titleOf(t, sel)} className="mt-5 flex gap-1 border-b border-line print:hidden">
                    {(["protocol", "transcript"] as const).map((k) => (
                      <button
                        key={k}
                        type="button"
                        role="tab"
                        aria-selected={shownTab === k}
                        onClick={() => setTab(k)}
                        className={`-mb-px min-h-10 cursor-pointer border-0 border-b-2 bg-transparent px-3 text-sm font-semibold ${shownTab === k ? "border-brand text-brand" : "border-transparent text-muted hover:text-ink"}`}
                      >
                        {t(`meetings.tab.${k}`)}
                        {k === "protocol" && sel.protocolStatus === "pending" && <span className="ml-2 inline-block size-3 animate-spin rounded-full border-2 border-line-strong border-t-brand align-[-1px]" aria-hidden />}
                      </button>
                    ))}
                  </div>
                )}
                {ended && selected && (
                  <div role="tabpanel" className={`mt-4 ${shownTab === "protocol" ? "" : "hidden print:block"}`}>
                    <ProtocolPanel detail={selected} logo={!!config?.meetingProtocolLogo} errorText={errorText} onJump={jump} onDetail={onDetail} onMeeting={onMeeting} />
                  </div>
                )}
                <div className={`mt-4 print:hidden ${shownTab === "transcript" ? "" : "hidden"}`}>
                  <TranscriptPanel key={sel.id} detail={selected} meeting={sel} focus={focus} errorText={errorText} onDetail={onDetail} onMeeting={onMeeting} onDeleted={onDeleted} />
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </>
  );
}
