"use client";

import { Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { MEETING_LANGUAGES, type MeetingDetail, type MeetingDetails, type MeetingView, type PublicConfig } from "@platform/contracts";
import { useT, type MessageKey } from "@platform/ui";
import { api, ApiRequestError, uploadFile } from "../../../lib/api";
import { useSession } from "../../../lib/useSession";
import { Header } from "../../Header";
import { DetailsForm, EMPTY_DETAILS } from "../DetailsForm";
import { LANG_KEY, sizeText, useErrorText } from "../meetingView";
import { clearSavedRecording, Recorder } from "../Recorder";
import { bgDate, bgTime, buttonClass, primaryClass } from "../ui";

/** Recordings people make of meetings: any audio, and video (only its sound is used). */
const ACCEPT = "audio/*,video/*,.m4a,.mp3,.wav,.ogg,.oga,.opus,.webm,.mp4,.m4v,.mov,.mkv,.aac,.flac,.amr,.3gp,.wma";
/** Transcripts people add: Teams, Zoom and Meet exports, or any text. */
const TRANSCRIPT_ACCEPT = ".txt,.vtt,.srt,.md,text/plain,text/vtt";
/** The API takes transcripts of up to 2 MB. */
const MAX_TRANSCRIPT_BYTES = 2 * 1024 * 1024;

const SOURCES = ["upload", "record", "transcript", "invite"] as const;
type Source = (typeof SOURCES)[number];

const CARD: Record<Source, { icon: string; title: MessageKey; text: MessageKey }> = {
  upload: { icon: "⬆", title: "meetings.new.card.upload", text: "meetings.new.card.uploadText" },
  record: { icon: "●", title: "meetings.new.card.record", text: "meetings.new.card.recordText" },
  transcript: { icon: "¶", title: "meetings.new.card.transcript", text: "meetings.new.card.transcriptText" },
  invite: { icon: "⇢", title: "meetings.new.card.invite", text: "meetings.new.card.inviteText" },
};

/** The ways in this server offers: uploads and recording need the transcriber, inviting needs the bot. */
const sourcesOf = (config: PublicConfig): Source[] =>
  SOURCES.filter((s) => (s === "upload" || s === "record" ? !!config.meetingUploadsEnabled : s === "invite" ? !!config.meetingBotEnabled : true));

const isAbort = (error: unknown) => typeof error === "object" && error !== null && "name" in error && error.name === "AbortError";

export default function NewMeetingPage() {
  const { me, config, refresh } = useSession();
  useEffect(() => {
    if (me === null) window.location.href = "/";
  }, [me]);
  return (
    <>
      <Header me={me} config={config} onLogout={() => void refresh()} active="meetings" />
      <main className="mx-auto max-w-[1100px] px-6 py-6">
        <Suspense>{config && me ? <NewMeeting config={config} /> : null}</Suspense>
      </main>
    </>
  );
}

/** A new meeting: where it comes from (four choices), then what people know about it. */
function NewMeeting({ config }: { config: PublicConfig }) {
  const { t } = useT();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const errorText = useErrorText();
  const offered = sourcesOf(config);
  const asked = SOURCES.find((s) => s === params.get("source"));
  // Without the transcriber, a transcript is the only way in.
  const source: Source = asked !== undefined && offered.includes(asked) ? asked : config.meetingUploadsEnabled ? "upload" : "transcript";
  const maxUpload = config.meetingUploadMaxBytes;

  const [details, setDetails] = useState<MeetingDetails>(() => ({
    ...EMPTY_DETAILS,
    meetingType: config.meetingDefaults?.meetingType ?? "",
    approver: config.meetingDefaults?.approver ?? "",
    date: bgDate(),
  }));

  const [transcript, setTranscript] = useState<{ text: string; name?: string }>({ text: "" });
  const transcriptInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ file: File; recorded: boolean }>();
  const [recording, setRecording] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<{ name: string; fraction: number; abort: AbortController }>();
  const [uploadError, setUploadError] = useState<string>();
  const [dragging, setDragging] = useState(false);

  const [link, setLink] = useState("");
  const [language, setLanguage] = useState<(typeof MEETING_LANGUAGES)[number]>("bg");
  const [sending, setSending] = useState(false);
  const [inviteError, setInviteError] = useState<string>();

  useEffect(() => {
    if (!config.meetingsEnabled) router.replace("/meetings");
  }, [config.meetingsEnabled, router]);

  const choose = (k: Source) => {
    if (k === source) return;
    setFile((f) => (f && f.recorded === (k === "record") ? f : undefined));
    setUploadError(undefined);
    router.replace(`${pathname}?source=${k}`, { scroll: false });
  };

  const pick = (f: File | undefined, recorded: boolean) => {
    setUploadError(undefined);
    if (!f) {
      setFile(undefined);
      return;
    }
    if (maxUpload && f.size > maxUpload) {
      setUploadError(t("meetings.upload.tooLarge", { size: sizeText(maxUpload) }));
      return;
    }
    setFile({ file: f, recorded });
  };

  const onRecorded = (f: File | undefined, startedAt?: Date) => {
    setFile(f ? { file: f, recorded: true } : undefined);
    if (f && startedAt) setDetails((d) => ({ ...d, time: d.time || bgTime(startedAt), date: d.date || bgDate(startedAt) }));
  };

  /** The details go with it before the transcript is ready (the protocol is written from them). */
  const withDetails = async (m: MeetingView) => (await api<MeetingDetail>(`/api/meetings/${m.id}`, { method: "PATCH", body: { details } }).catch(() => undefined))?.meeting ?? m;

  const failed = (error_: unknown) => {
    if (!isAbort(error_)) setUploadError(error_ instanceof ApiRequestError && error_.status === 0 ? t("meetings.upload.failed") : errorText(error_));
  };

  /** Uploads the recording with the meeting's details; once accepted, its page follows it while it is transcribed. */
  const upload = async () => {
    if (!file || uploading || recording) return;
    setUploadError(undefined);
    const abort = new AbortController();
    setUploading({ name: file.file.name, fraction: 0, abort });
    try {
      const m = await withDetails(await uploadFile<MeetingView>("/api/meetings/recordings", file.file, (fraction) => setUploading((u) => u && { ...u, fraction }), abort.signal));
      if (file.recorded) await clearSavedRecording();
      router.push(`/meetings/${m.id}`);
    } catch (error_) {
      failed(error_);
      setUploading(undefined);
    } finally {
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  /** A transcript file is read here, into the text box, so people can check or trim it first. */
  const pickTranscript = async (f: File | undefined) => {
    setUploadError(undefined);
    if (!f) return;
    if (f.size > MAX_TRANSCRIPT_BYTES) {
      setUploadError(t("meetings.error.meeting_too_large_transcript"));
      return;
    }
    setTranscript({ text: await f.text(), name: f.name });
    if (transcriptInput.current) transcriptInput.current.value = "";
  };

  /** Adds the transcript with the meeting's details; the protocol is written from it straight away. */
  const addTranscript = async () => {
    if (!transcript.text.trim() || uploading) return;
    setUploadError(undefined);
    const name = transcript.name ?? t("meetings.transcriptTab.pastedName", { date: bgDate() });
    const body = new File([transcript.text], name, { type: "text/plain" });
    if (body.size > MAX_TRANSCRIPT_BYTES) {
      setUploadError(t("meetings.error.meeting_too_large_transcript"));
      return;
    }
    const abort = new AbortController();
    setUploading({ name, fraction: 0, abort });
    try {
      const m = await withDetails(await uploadFile<MeetingView>("/api/meetings/transcripts", body, (fraction) => setUploading((u) => u && { ...u, fraction }), abort.signal));
      router.push(`/meetings/${m.id}`);
    } catch (error_) {
      failed(error_);
      setUploading(undefined);
    }
  };

  const invite = async (e: FormEvent) => {
    e.preventDefault();
    if (!link.trim()) return;
    setSending(true);
    setInviteError(undefined);
    try {
      const m = await api<MeetingView>("/api/meetings", { method: "POST", body: { meetingUrl: link.trim(), language } });
      router.push(`/meetings/${m.id}`);
    } catch (error_) {
      setInviteError(errorText(error_));
      setSending(false);
    }
  };

  return (
    <>
      <nav aria-label={t("meetings.breadcrumb")} className="mb-3 text-[13px] text-muted">
        <Link href="/meetings" className="text-muted hover:text-brand">
          {t("meetings.title")}
        </Link>
        <span aria-hidden> / </span>
        <span className="text-ink-2">{t("meetings.new.title")}</span>
      </nav>
      <h1 className="mb-5 text-[26px] font-bold tracking-tight">{t("meetings.new.title")}</h1>

      <section aria-labelledby="new-where" className="rounded-[16px] border border-line bg-surface p-5">
        <h2 id="new-where" className="m-0 mb-3 text-[17px] font-bold">
          {t("meetings.new.where")}
        </h2>
        <div role="radiogroup" aria-labelledby="new-where" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {offered.map((k) => {
            const on = k === source;
            return (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={on}
                disabled={!!uploading || sending || (recording && !on)}
                onClick={() => choose(k)}
                className={`flex min-h-[92px] cursor-pointer flex-col items-start gap-1 rounded-[14px] px-4 py-3 text-left disabled:cursor-default disabled:opacity-60 ${on ? "border-2 border-brand bg-brand-soft" : "border border-line bg-surface hover:border-line-strong"}`}
              >
                <span className={`text-[18px] leading-none ${on ? "text-brand" : "text-muted"}`} aria-hidden>
                  {CARD[k].icon}
                </span>
                <span className="text-[15px] font-bold text-ink">{t(CARD[k].title)}</span>
                <span className="text-[13px] text-muted">{t(CARD[k].text, { size: sizeText(maxUpload ?? 1024 ** 3) })}</span>
              </button>
            );
          })}
        </div>

        <div className="mt-4">
          {source === "invite" ? (
            <form onSubmit={(e) => void invite(e)} aria-label={t("meetings.invite.title")}>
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
              {inviteError && (
                <p role="alert" className="mt-3 rounded-xl border border-danger-line bg-surface px-3.5 py-2.5 text-sm text-danger">
                  {inviteError}
                </p>
              )}
            </form>
          ) : source === "transcript" ? (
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
                <input ref={transcriptInput} type="file" accept={TRANSCRIPT_ACCEPT} className="hidden" aria-label={t("meetings.transcriptTab.choose")} onChange={(e) => void pickTranscript(e.target.files?.[0])} />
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
              <input ref={fileInput} type="file" accept={ACCEPT} className="hidden" aria-label={t("meetings.upload.choose")} onChange={(e) => pick(e.target.files?.[0], false)} />
            </div>
          ) : (
            <Recorder onFile={onRecorded} onBusy={setRecording} />
          )}
          {source !== "invite" && (
            <p className="m-0 mt-2 text-[13px] text-muted">
              {source === "transcript"
                ? t("meetings.transcriptTab.note")
                : t(config.meetingRecordingsKept ? "meetings.upload.noteKept" : "meetings.upload.note", { size: sizeText(maxUpload ?? 1024 ** 3) })}
            </p>
          )}
        </div>
      </section>

      {source !== "invite" && (
        <section aria-labelledby="new-details" className="mt-5 rounded-[16px] border border-line bg-surface p-5">
          <h2 id="new-details" className="m-0 mb-3 text-[17px] font-bold">
            {t("meetings.new.detailsStep")} <span className="text-[13px] font-normal text-muted">{t("meetings.details.optional")}</span>
          </h2>
          <DetailsForm value={details} onChange={setDetails} disabled={!!uploading} />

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
                {source === "transcript" ? (transcript.text.trim() ? "" : t("meetings.transcriptTab.need")) : recording ? t("meetings.new.stopFirst") : file ? "" : t("meetings.new.needFile")}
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
    </>
  );
}
