# Transcriber

Bulgarian speech recognition for meeting recordings uploaded on the Meetings page. People upload a recording
after the meeting; the API hands it to this service and gets back the transcript, split by speaker
("Говорител 1", "Говорител 2", …). The platform then writes the meeting's protocol in the company's format
(numbered points, decisions, tasks table), which people correct and approve.

- **Model:** [bgmasr](https://huggingface.co/monydochev/bgmasr) (MIT), with its KenLM spelling model and speaker
  split. The code is vendored unchanged in `vendor/bgmasr` (reviewed); the weights are downloaded on first start
  at the same pinned commit, plus Google's EmbeddingGemma 2 audio encoder (Apache 2.0) and SpeechBrain's ECAPA
  voice model (Apache 2.0). About 4.6 GB in all.
- **Runs on the CPU**, on your own machine: recordings never leave it. On an Apple M1 Pro (Docker, 6 CPUs) a
  35-second two-person recording took 7 seconds with the speaker split.
- **Privacy:** this service deletes its copy of a recording as soon as it is transcribed or cancelled; the
  transcript is held in memory only until the API takes it (at most 24 hours). Logs carry job ids, sizes and
  timings, never words. The platform keeps its own copy for playback only when `MEETING_RECORDINGS_DIR` is set,
  until the meeting is deleted.
- **Limits:** Bulgarian only (English words come out in Cyrillic, numbers as words). Speaker split handles up
  to 4 people talking within any 16 seconds. Up to 1 GB and 4 hours per recording by default.

## Run it on this machine

```bash
docker build -t ai-platform/transcriber services/transcriber
```

```bash
docker run -d --name ai-platform-transcriber --restart unless-stopped -p 127.0.0.1:8090:8090 \
  -v transcriber-models:/models -e TRANSCRIBER_API_KEY=<a random string of 16+ characters> ai-platform/transcriber
```

The first start downloads the model (a few minutes); later starts load it in about 30 seconds.
`curl localhost:8090/health` answers `{"status": "ready"}` once it is ready. Then, in the platform's `.env`:

```
TRANSCRIBER_API_URL=http://localhost:8090
TRANSCRIBER_API_KEY=<the same string>
```

With Docker Compose: `docker compose --profile transcriber up` (see `infra/compose/compose.yaml`), with
`TRANSCRIBER_API_URL=http://transcriber:8090`.

## API (used by the platform's API only)

Every `/v1` call needs `Authorization: Bearer <TRANSCRIBER_API_KEY>`.

| | |
|---|---|
| `POST /v1/jobs` | body = the recording (any audio or video ffmpeg reads). 202 with the job; 413 too large, 422 `not_audio` / `too_long` |
| `GET /v1/jobs/{id}` | `status` queued / running / done / failed, `position`, `estimate_s`, and when done `result.segments` [{speaker, start, end, text}] |
| `DELETE /v1/jobs/{id}` | cancels the job, or forgets a finished one |
| `GET /health` | `{"status": "ready", "queue": n}` |

Settings: `TRANSCRIBER_MAX_MB` (1024), `TRANSCRIBER_MAX_HOURS` (4), `TRANSCRIBER_JOB_TTL_HOURS` (24),
`TRANSCRIBER_LM` (1 = spelling model on), `TRANSCRIBER_WORK_DIR` (where recordings wait).
