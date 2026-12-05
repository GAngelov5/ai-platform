"""Transcriber: Bulgarian speech recognition (bgmasr) for meeting recordings, as a small HTTP service.

The platform's API uploads a recording, polls the job, takes the transcript and deletes the job. Recordings are
deleted as soon as they are transcribed (or the job is cancelled); transcripts stay in memory until the API takes
them, at most TRANSCRIBER_JOB_TTL_HOURS. One recording is transcribed at a time; others wait in a queue.

    POST   /v1/jobs            body = the recording (any audio or video format ffmpeg reads; Content-Length required)
    GET    /v1/jobs/{id}       {"id", "status": queued|running|done|failed, "position", "audio_s", "estimate_s",
                                "error", "result": {"audio_s", "speakers", "segments": [{speaker, start, end, text}]}}
    DELETE /v1/jobs/{id}       cancels and forgets the job
    GET    /health             {"status": "ready", "queue": n} (no key needed; says nothing about any job)

Every /v1 call needs "Authorization: Bearer <TRANSCRIBER_API_KEY>". Logs carry job ids, sizes and timings only,
never the words.
"""

import hmac
import json
import logging
import os
import queue
import shutil
import subprocess
import tempfile
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("transcriber")

API_KEY = os.environ.get("TRANSCRIBER_API_KEY", "")
MODEL_REPO = "monydochev/bgmasr"
MODEL_REVISION = "1a389422e89cb40eede1ec956b68e9cbb7a40338"  # the reviewed commit; the vendored code is the same
MODEL_DIR = Path(os.environ.get("BGMASR_MODEL_DIR", "/models/bgmasr"))
MAX_BYTES = int(float(os.environ.get("TRANSCRIBER_MAX_MB", "1024")) * 1024 * 1024)
MAX_AUDIO_S = float(os.environ.get("TRANSCRIBER_MAX_HOURS", "4")) * 3600
JOB_TTL_S = float(os.environ.get("TRANSCRIBER_JOB_TTL_HOURS", "24")) * 3600
USE_LM = os.environ.get("TRANSCRIBER_LM", "1") == "1"
PORT = int(os.environ.get("PORT", "8090"))
WORK = Path(tempfile.mkdtemp(prefix="recordings-", dir=os.environ.get("TRANSCRIBER_WORK_DIR")))

# A segment ends at a sentence end once it is this long, and always at this length or at a pause.
SENTENCE_S, MAX_SEGMENT_S, PAUSE_S = 12.0, 40.0, 3.0

jobs: dict[str, dict] = {}
lock = threading.Lock()
work: "queue.Queue[str]" = queue.Queue()
# Seconds of processing per second of audio, learnt from finished jobs (for "about N minutes left").
speed = {"factor": 0.25}


def segments_of(words: list[dict]) -> list[dict]:
    """Words (with "spk" when speakers were told apart) -> transcript lines of one speaker each, cut at sentence
    ends once a line is SENTENCE_S long, and always at MAX_SEGMENT_S or a pause of PAUSE_S."""
    out, cur = [], None
    for w in words:
        text = w["w"].strip()
        if not text:
            continue
        spk = w.get("spk", 0)
        if cur and (spk != cur["speaker"] or w["start"] - cur["end"] > PAUSE_S or w["end"] - cur["start"] > MAX_SEGMENT_S):
            out.append(cur)
            cur = None
        if cur is None:
            cur = {"speaker": spk, "start": w["start"], "end": w["end"], "words": []}
        cur["words"].append(text)
        cur["end"] = max(cur["end"], w["end"])
        if text[-1] in ".?!…" and cur["end"] - cur["start"] >= SENTENCE_S:
            out.append(cur)
            cur = None
    if cur:
        out.append(cur)
    return [{"speaker": s["speaker"], "start": round(s["start"], 2), "end": round(s["end"], 2), "text": " ".join(s["words"])} for s in out]


def probe(path: Path) -> float | None:
    """Seconds of audio in the file, or None when it has no sound ffmpeg can read."""
    p = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "stream=codec_type:format=duration",
                        "-of", "json", str(path)], capture_output=True, text=True, timeout=60)
    try:
        d = json.loads(p.stdout or "{}")
    except ValueError:
        return None
    if p.returncode or not d.get("streams"):
        return None
    try:
        return float(d.get("format", {}).get("duration"))
    except (TypeError, ValueError):
        return 0.0  # a stream without a known length (some webm): transcribed anyway


def public(job: dict) -> dict:
    out = {k: job.get(k) for k in ("id", "status", "audio_s", "error")}
    if job["status"] == "queued":
        with lock:
            ahead = [j for j in jobs.values() if j["status"] in ("queued", "running") and j["created"] < job["created"]]
        out["position"] = len(ahead) + 1
        out["estimate_s"] = round(sum((j["audio_s"] or 0) for j in ahead + [job]) * speed["factor"])
    elif job["status"] == "running":
        out["estimate_s"] = max(5, round((job["audio_s"] or 0) * speed["factor"] - (time.time() - job["started"])))
    if job["status"] == "done":
        out["result"] = job["result"]
    return out


def load_model():
    from bgmasr import BgASR

    if not (MODEL_DIR / "model.safetensors").exists():
        from huggingface_hub import snapshot_download

        log.info("downloading the model (%s@%s) to %s", MODEL_REPO, MODEL_REVISION[:12], MODEL_DIR)
        snapshot_download(MODEL_REPO, revision=MODEL_REVISION, local_dir=str(MODEL_DIR),
                          allow_patterns=["config.json", "units.json", "model.safetensors", "speakers.json",
                                          "speakers.safetensors", "lm.json", "lm/*"])
    t = time.time()
    asr = BgASR.from_pretrained(str(MODEL_DIR), device="cpu", lm=USE_LM, lm_workers=max(1, min(4, (os.cpu_count() or 2) - 1)))
    asr.speaker_model()._ecapa_model()  # the voice model is fetched now, not during the first meeting
    log.info("model ready in %.1fs (language model %s)", time.time() - t, "on" if USE_LM else "off")
    return asr


def transcribe(asr, path: Path) -> dict:
    try:
        r = asr.transcribe(str(path), speakers=True, lm=USE_LM, speaker_marks=False)
    except Exception:  # noqa: BLE001 - the text is worth more than the speaker split
        log.exception("speaker split failed; transcribing without it")
        r = asr.transcribe(str(path), speakers=False, lm=USE_LM, speaker_marks=False)
    segs = segments_of(r["words"])
    return {"audio_s": r["audio_s"], "speakers": len({s["speaker"] for s in segs}), "segments": segs}


def worker(asr):
    while True:
        jid = work.get()
        with lock:
            job = jobs.get(jid)
            if not job or job["status"] != "queued":
                continue
            job["status"], job["started"] = "running", time.time()
        try:
            result = transcribe(asr, job["path"])
            took = time.time() - job["started"]
            with lock:
                if jid in jobs:
                    job.update(status="done", result=result, finished=time.time())
            if result["audio_s"] > 30:
                speed["factor"] = 0.7 * speed["factor"] + 0.3 * (took / result["audio_s"])
            log.info("job %s done: %.0fs of audio in %.0fs, %d lines, %d speakers", jid, result["audio_s"], took,
                     len(result["segments"]), result["speakers"])
        except Exception as e:  # noqa: BLE001
            log.exception("job %s failed", jid)
            with lock:
                job.update(status="failed", error="The recording couldn't be transcribed." if not isinstance(e, ValueError)
                           else "The recording's sound couldn't be read.", finished=time.time())
        finally:
            job["path"].unlink(missing_ok=True)


def sweeper():
    while True:
        time.sleep(600)
        now = time.time()
        with lock:
            old = [j for j in jobs.values() if now - j["created"] > JOB_TTL_S]
            for j in old:
                jobs.pop(j["id"], None)
        for j in old:
            j["path"].unlink(missing_ok=True)


class Handler(BaseHTTPRequestHandler):
    server_version = "transcriber"
    sys_version = ""

    def log_message(self, fmt, *args):  # paths carry job ids only; health checks are not logged
        if self.path != "/health":
            log.info("%s %s", self.command, self.path.split("?")[0])

    def send(self, status: int, body: dict):
        data = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json; charset=utf-8")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def authorised(self) -> bool:
        given = self.headers.get("authorization", "")
        if hmac.compare_digest(given.encode(), f"Bearer {API_KEY}".encode()):
            return True
        self.send(401, {"error": "unauthorized"})
        return False

    def job(self) -> dict | None:
        jid = self.path.split("?")[0].removeprefix("/v1/jobs/")
        with lock:
            job = jobs.get(jid)
        if job is None:
            self.send(404, {"error": "not_found"})
        return job

    def do_GET(self):
        if self.path == "/health":
            return self.send(200, {"status": "ready", "queue": work.qsize()})
        if not self.path.startswith("/v1/jobs/") or not self.authorised():
            return None if self.path.startswith("/v1/jobs/") else self.send(404, {"error": "not_found"})
        job = self.job()
        if job:
            self.send(200, public(job))

    def do_DELETE(self):
        if not self.path.startswith("/v1/jobs/"):
            return self.send(404, {"error": "not_found"})
        if not self.authorised():
            return None
        job = self.job()
        if job:
            with lock:
                jobs.pop(job["id"], None)
                job["status"] = "cancelled"
            if job.get("started") is None:
                job["path"].unlink(missing_ok=True)
            self.send(200, {"id": job["id"], "status": "cancelled"})

    def do_POST(self):
        if self.path.split("?")[0] != "/v1/jobs":
            return self.send(404, {"error": "not_found"})
        if not self.authorised():
            return None
        try:
            size = int(self.headers.get("content-length", ""))
        except ValueError:
            return self.send(411, {"error": "length_required"})
        if size <= 0:
            return self.send(400, {"error": "empty", "message": "The file is empty."})
        if size > MAX_BYTES:
            return self.send(413, {"error": "too_large", "message": f"The file is larger than {MAX_BYTES // (1024 * 1024)} MB."})
        jid = uuid.uuid4().hex
        path = WORK / jid
        left = size
        with open(path, "wb") as f:
            while left > 0:
                chunk = self.rfile.read(min(1 << 20, left))
                if not chunk:
                    break
                f.write(chunk)
                left -= len(chunk)
        if left:
            path.unlink(missing_ok=True)
            return self.send(400, {"error": "incomplete", "message": "The upload was interrupted."})
        audio_s = probe(path)
        if audio_s is None:
            path.unlink(missing_ok=True)
            return self.send(422, {"error": "not_audio", "message": "The file has no sound that can be read."})
        if audio_s > MAX_AUDIO_S:
            path.unlink(missing_ok=True)
            return self.send(422, {"error": "too_long", "message": f"The recording is longer than {MAX_AUDIO_S / 3600:g} hours."})
        job = {"id": jid, "status": "queued", "created": time.time(), "started": None, "audio_s": round(audio_s, 1) or None,
               "path": path, "error": None, "result": None}
        with lock:
            jobs[jid] = job
        work.put(jid)
        log.info("job %s queued: %d bytes, %.0fs of audio", jid, size, audio_s)
        self.send(202, public(job))


def main():
    if len(API_KEY) < 16:
        raise SystemExit("set TRANSCRIBER_API_KEY (at least 16 characters)")
    if not shutil.which("ffprobe"):
        raise SystemExit("ffmpeg is not installed")
    # The model (and the language model's worker processes) load before the server starts any thread.
    asr = load_model()
    threading.Thread(target=worker, args=(asr,), daemon=True).start()
    threading.Thread(target=sweeper, daemon=True).start()
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    log.info("listening on :%d", PORT)
    server.serve_forever()


if __name__ == "__main__":
    main()
