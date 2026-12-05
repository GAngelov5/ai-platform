"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useT } from "@platform/ui";
import { buttonClass, clock, dangerClass, primaryClass } from "./ui";

/*
 * Records a meeting in the browser (MediaRecorder): a microphone, and optionally the sound of
 * a browser tab or window (Teams or Meet in the browser) mixed into one recording; pause and
 * resume; a level meter. Every 5 seconds the recording so far is saved in the browser
 * (IndexedDB), so a closed tab or a crash loses nothing: it can be restored and uploaded.
 */

const DB = "meeting-recorder";
const CHUNKS = "chunks";
const META = "meta";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore(CHUNKS, { keyPath: "seq" });
      r.result.createObjectStore(META);
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function inStore<T>(stores: string[], mode: IDBTransactionMode, fn: (t: IDBTransaction) => Promise<T> | T): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(stores, mode);
      let out: T;
      Promise.resolve(fn(t)).then((v) => (out = v), reject);
      t.oncomplete = () => resolve(out);
      t.onerror = () => reject(t.error);
    });
  } finally {
    db.close();
  }
}

const done = <T,>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => ((r.onsuccess = () => resolve(r.result)), (r.onerror = () => reject(r.error))));

const saveChunk = (seq: number, blob: Blob) => inStore([CHUNKS], "readwrite", (t) => void t.objectStore(CHUNKS).put({ seq, blob }));
const saveMeta = (meta: { mime: string; startedAt: string }) => inStore([META], "readwrite", (t) => void t.objectStore(META).put(meta, "current"));
/** Forgets the recording kept in the browser (once it is uploaded, or thrown away). */
export const clearSavedRecording = () =>
  inStore([CHUNKS, META], "readwrite", (t) => {
    t.objectStore(CHUNKS).clear();
    t.objectStore(META).clear();
  }).catch(() => {});
const loadSaved = () =>
  inStore([CHUNKS, META], "readonly", async (t) => {
    const meta = (await done(t.objectStore(META).get("current"))) as { mime: string; startedAt: string } | undefined;
    const rows = (await done(t.objectStore(CHUNKS).getAll())) as { seq: number; blob: Blob }[];
    return { meta, rows };
  });

const pickMime = () =>
  ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) ?? "";
const extFor = (mime: string) => (mime.includes("mp4") ? "m4a" : mime.includes("ogg") ? "ogg" : "webm");
const stamp = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}_${String(d.getHours()).padStart(2, "0")}-${String(d.getMinutes()).padStart(2, "0")}`;

type Phase = "idle" | "recording" | "paused" | "done";

export function Recorder({ onFile, onBusy }: { onFile: (file: File | undefined, startedAt?: Date) => void; onBusy: (busy: boolean) => void }) {
  const { t, when } = useT();
  const [phase, setPhase] = useState<Phase>("idle");
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [mic, setMic] = useState("");
  const [withTab, setWithTab] = useState(false);
  const [mixed, setMixed] = useState(false);
  const [error, setError] = useState<string>();
  const [note, setNote] = useState<string>();
  const [saved, setSaved] = useState<{ startedAt?: string; seconds: number }>();
  const [result, setResult] = useState<{ file: File; url: string; seconds: number }>();
  const [, setTick] = useState(0);

  const rec = useRef<MediaRecorder | null>(null);
  const streams = useRef<MediaStream[]>([]);
  const audio = useRef<AudioContext | null>(null);
  const analyser = useRef<AnalyserNode | null>(null);
  const chunks = useRef<Blob[]>([]);
  const seq = useRef(0);
  const startedAt = useRef<Date>(new Date());
  const mime = useRef("");
  const elapsedBefore = useRef(0);
  const runningSince = useRef(0);
  const level = useRef<HTMLDivElement>(null);

  const elapsed = () => elapsedBefore.current + (phase === "recording" ? (Date.now() - runningSince.current) / 1000 : 0);

  useEffect(() => onBusy(phase === "recording" || phase === "paused"), [phase, onBusy]);

  const listMics = useCallback(async () => {
    try {
      setMics((await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput"));
    } catch {
      setMics([]);
    }
  }, []);

  useEffect(() => {
    void listMics();
    void loadSaved()
      .then(({ meta, rows }) => rows.length && setSaved({ startedAt: meta?.startedAt, seconds: rows.length * 5 }))
      .catch(() => {});
  }, [listMics]);

  const release = useCallback(() => {
    for (const s of streams.current) for (const tr of s.getTracks()) tr.stop();
    streams.current = [];
    void audio.current?.close().catch(() => {});
    audio.current = null;
    analyser.current = null;
  }, []);

  const finish = useCallback(
    (blobs: Blob[], type: string, at: Date, seconds: number) => {
      const blob = new Blob(blobs, { type: type || "audio/webm" });
      const file = new File([blob], `recording_${stamp(at)}.${extFor(type)}`, { type: blob.type });
      setResult((r) => {
        if (r) URL.revokeObjectURL(r.url);
        return { file, url: URL.createObjectURL(blob), seconds };
      });
      setPhase("done");
      onFile(file, at);
    },
    [onFile],
  );

  // Leaving the page while recording: the browser asks first. Leaving within the app stops the
  // recording; what was recorded stays in the browser and can be restored.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (rec.current && rec.current.state !== "inactive") {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      if (rec.current && rec.current.state !== "inactive") {
        rec.current.onstop = null;
        rec.current.stop();
      }
      release();
    };
  }, [release]);

  // The timer and the level meter.
  useEffect(() => {
    if (phase !== "recording" && phase !== "paused") return;
    const timer = setInterval(() => setTick((n) => n + 1), 500);
    const buf = new Uint8Array(1024);
    let raf = 0;
    const loop = () => {
      const a = analyser.current;
      if (a && level.current) {
        a.getByteTimeDomainData(buf);
        let peak = 0;
        for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
        level.current.style.width = `${phase === "recording" ? Math.min(100, (peak / 128) * 140) : 0}%`;
      }
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => {
      clearInterval(timer);
      cancelAnimationFrame(raf);
    };
  }, [phase]);

  const start = async () => {
    setError(undefined);
    setNote(undefined);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") return setError(t("meetings.record.unsupported"));
    try {
      const micStream = await navigator.mediaDevices.getUserMedia({
        audio: { deviceId: mic ? { exact: mic } : undefined, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      streams.current = [micStream];
      if (withTab) {
        try {
          const display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
          for (const tr of display.getVideoTracks()) tr.stop(); // the sound only
          if (display.getAudioTracks().length) streams.current.push(display);
          else setNote(t("meetings.record.noTabSound"));
        } catch {
          setNote(t("meetings.record.noTabSound"));
        }
      }
    } catch (e) {
      release();
      return setError((e as Error).name === "NotAllowedError" ? t("meetings.record.denied") : t("meetings.record.failed"));
    }
    void listMics(); // names appear once the microphone is allowed
    // All sources mixed into one stream, and a meter on it.
    const ctx = new AudioContext();
    audio.current = ctx;
    const dest = ctx.createMediaStreamDestination();
    const meter = ctx.createAnalyser();
    meter.fftSize = 1024;
    analyser.current = meter;
    for (const s of streams.current) {
      if (!s.getAudioTracks().length) continue;
      const src = ctx.createMediaStreamSource(s);
      src.connect(dest);
      src.connect(meter);
    }
    setMixed(streams.current.length > 1);
    const type = pickMime();
    const recorder = new MediaRecorder(dest.stream, type ? { mimeType: type, audioBitsPerSecond: 64_000 } : undefined);
    mime.current = recorder.mimeType || type;
    chunks.current = [];
    seq.current = 0;
    elapsedBefore.current = 0;
    startedAt.current = new Date();
    runningSince.current = Date.now();
    await clearSavedRecording();
    setSaved(undefined);
    await saveMeta({ mime: mime.current, startedAt: startedAt.current.toISOString() }).catch(() => {});
    recorder.ondataavailable = (ev) => {
      if (!ev.data?.size) return;
      chunks.current.push(ev.data);
      void saveChunk(seq.current++, ev.data).catch(() => {});
    };
    recorder.onstop = () => {
      release();
      finish(chunks.current, mime.current, startedAt.current, elapsedBefore.current);
    };
    rec.current = recorder;
    recorder.start(5000);
    setPhase("recording");
  };

  const pause = () => {
    if (rec.current?.state !== "recording") return;
    rec.current.pause();
    elapsedBefore.current = elapsed();
    setPhase("paused");
  };
  const resume = () => {
    if (rec.current?.state !== "paused") return;
    rec.current.resume();
    runningSince.current = Date.now();
    setPhase("recording");
  };
  const stop = () => {
    if (!rec.current || rec.current.state === "inactive") return;
    elapsedBefore.current = elapsed();
    rec.current.stop();
  };

  const discard = async () => {
    if (!window.confirm(t("meetings.record.discardConfirm"))) return;
    if (rec.current && rec.current.state !== "inactive") {
      rec.current.onstop = () => release();
      rec.current.stop();
    }
    rec.current = null;
    if (result) URL.revokeObjectURL(result.url);
    setResult(undefined);
    setSaved(undefined);
    setPhase("idle");
    onFile(undefined);
    await clearSavedRecording();
  };

  const restore = async () => {
    const { meta, rows } = await loadSaved().catch(() => ({ meta: undefined, rows: [] as { seq: number; blob: Blob }[] }));
    if (!rows.length) return setSaved(undefined);
    rows.sort((a, b) => a.seq - b.seq);
    setSaved(undefined);
    finish(
      rows.map((r) => r.blob),
      meta?.mime ?? "audio/webm",
      meta?.startedAt ? new Date(meta.startedAt) : new Date(),
      0,
    );
  };

  if (phase === "recording" || phase === "paused") {
    const live = phase === "recording";
    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-canvas px-4 py-3">
          <span className={`size-3 rounded-full ${live ? "animate-pulse bg-live" : "bg-line-strong"}`} aria-hidden />
          <span className="font-mono text-[20px] font-bold tabular-nums" role="timer">
            {clock(elapsed())}
          </span>
          <span className="text-sm text-muted" role="status">
            {live ? t("meetings.record.recording") : t("meetings.record.paused")}
            {mixed ? ` · ${t("meetings.record.micAndTab")}` : ""}
          </span>
          <div className="ml-auto h-2 w-[160px] overflow-hidden rounded-full bg-panel" aria-hidden>
            <div ref={level} className="h-full bg-brand transition-[width] duration-75" style={{ width: 0 }} />
          </div>
        </div>
        {note && <p className="m-0 rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm text-warn-ink">{note}</p>}
        <div className="flex flex-wrap gap-2">
          {live ? (
            <button type="button" onClick={pause} className={buttonClass}>
              {t("meetings.record.pause")}
            </button>
          ) : (
            <button type="button" onClick={resume} className={buttonClass}>
              {t("meetings.record.resume")}
            </button>
          )}
          <button type="button" onClick={stop} className={primaryClass}>
            {t("meetings.record.stop")}
          </button>
        </div>
        <p className="m-0 text-[13px] text-muted">{t("meetings.record.keepOpen")}</p>
      </div>
    );
  }

  if (phase === "done" && result) {
    return (
      <div className="flex flex-col gap-3 rounded-xl border border-line bg-brand-soft px-4 py-3">
        <p className="m-0 font-semibold text-brand">
          {t("meetings.record.ready", { size: (result.file.size / 1048576).toFixed(1) })}
          {result.seconds >= 1 ? ` · ${clock(result.seconds)}` : ""}
        </p>
        <audio controls src={result.url} className="w-full" />
        <div className="flex flex-wrap gap-2">
          <a href={result.url} download={result.file.name} className={`${buttonClass} flex items-center !text-ink no-underline`}>
            {t("meetings.record.saveCopy")}
          </a>
          <button type="button" onClick={() => void discard()} className={dangerClass}>
            {t("meetings.record.again")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {saved && (
        <div role="alert" className="flex flex-col gap-2 rounded-xl border border-warn-line bg-warn-bg px-4 py-3 text-warn-ink">
          <p className="m-0 font-semibold">{t("meetings.record.savedTitle")}</p>
          <p className="m-0 text-sm">{t("meetings.record.savedText", { when: saved.startedAt ? when(saved.startedAt) : "—", length: clock(saved.seconds) })}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void restore()} className={primaryClass}>
              {t("meetings.record.restore")}
            </button>
            <button type="button" onClick={() => void discard()} className={dangerClass}>
              {t("meetings.record.dropSaved")}
            </button>
          </div>
        </div>
      )}
      <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-ink-2">
        {t("meetings.record.mic")}
        <select value={mic} onChange={(e) => setMic(e.target.value)} className="min-h-10 rounded-[10px] border border-line-strong bg-canvas px-2.5 text-[14px] font-normal text-ink">
          <option value="">{t("meetings.record.defaultMic")}</option>
          {mics
            .filter((d) => d.deviceId && d.deviceId !== "default")
            .map((d, i) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || t("meetings.record.micN", { n: i + 1 })}
              </option>
            ))}
        </select>
      </label>
      <label className="flex items-start gap-2 text-sm text-ink-2">
        <input type="checkbox" checked={withTab} onChange={(e) => setWithTab(e.target.checked)} className="mt-1" />
        <span>
          {t("meetings.record.withTab")} <span className="text-[13px] text-muted">{t("meetings.record.withTabHint")}</span>
        </span>
      </label>
      <div>
        <button type="button" onClick={() => void start()} className={primaryClass}>
          {t("meetings.record.start")}
        </button>
      </div>
      {error && (
        <p role="alert" className="m-0 rounded-xl border border-danger-line bg-surface px-3.5 py-2.5 text-sm text-danger">
          {error}
        </p>
      )}
      <p className="m-0 text-[13px] text-muted">{t("meetings.record.note")}</p>
    </div>
  );
}
