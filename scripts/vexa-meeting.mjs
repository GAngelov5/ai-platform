#!/usr/bin/env node
// Send a Vexa notetaker bot to a Zoom, Teams or Google Meet meeting, follow it live, and save
// the transcript (JSON + Markdown) and the audio recording when the meeting ends.
// Phase 0 tool: talks to a Vexa instance directly; nothing goes through the platform.
//
//   node scripts/vexa-meeting.mjs join "<zoom, teams or meet link>" [--name "Notetaker"] [--language bg|en|auto]
//   node scripts/vexa-meeting.mjs save <platform> <native_meeting_id>
//   node scripts/vexa-meeting.mjs stop <platform> <native_meeting_id>
//   node scripts/vexa-meeting.mjs status
//
// Configuration (environment, or the repository .env):
//   VEXA_API_URL   default http://localhost:8056 (Vexa Lite)
//   VEXA_API_KEY   an API key of the Vexa instance (required)
//   VEXA_OUT_DIR   default .local/meetings
//
// While `join` runs: Ctrl+C once asks the bot to leave and keeps waiting for the
// final transcript; Ctrl+C twice exits at once (the bot keeps running).
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

try { process.loadEnvFile(".env"); } catch { /* no .env: environment only */ }

const BASE = (process.env.VEXA_API_URL ?? "http://localhost:8056").replace(/\/$/, "");
const KEY = process.env.VEXA_API_KEY;
const OUT_ROOT = process.env.VEXA_OUT_DIR ?? ".local/meetings";
const POLL_MS = 5000; // each poll also rewrites the saved transcript
const TERMINAL = new Set(["completed", "failed"]);

function fail(message) {
  console.error(`error: ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) flags[argv[i].slice(2)] = argv[++i];
    else positional.push(argv[i]);
  }
  return { positional, flags };
}

async function api(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { "X-API-Key": KEY, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    const detail = typeof data === "string" ? data : JSON.stringify(data?.detail ?? data);
    throw new Error(`${method} ${path} → ${res.status} ${detail}`);
  }
  return data;
}

const clock = (seconds) => {
  const s = Math.max(0, Math.round(seconds ?? 0));
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((n) => String(n).padStart(2, "0")).join(":");
};

// Confirmed segments in time order; a pending draft is kept only when no confirmed
// segment replaced it yet.
function orderedSegments(segments = []) {
  const byId = new Map();
  for (const seg of segments) {
    const id = seg.segment_id ?? `${seg.start}:${seg.speaker}`;
    const prev = byId.get(id);
    if (!prev || seg.completed || !prev.completed) byId.set(id, seg);
  }
  return [...byId.values()].sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
}

function toMarkdown(meeting, segments) {
  const started = meeting.start_time ? new Date(meeting.start_time) : null;
  const lines = [
    `# Meeting transcript — ${meeting.platform} ${meeting.native_meeting_id}`,
    "",
    `- Status: ${meeting.status ?? "unknown"}`,
    `- Started: ${started ? started.toISOString() : "unknown"}`,
    `- Ended: ${meeting.end_time ?? "not yet"}`,
    `- Segments: ${segments.length} (${segments.filter((s) => !s.completed).length} still drafts)`,
    "",
  ];
  let last = null;
  for (const seg of segments) {
    const speaker = seg.speaker || "Unknown speaker";
    const text = (seg.text ?? "").trim();
    if (!text) continue;
    if (last && last.speaker === speaker && (seg.start ?? 0) - last.end < 4) {
      last.lines.push(text);
      last.end = seg.end ?? seg.start ?? last.end;
      continue;
    }
    if (last) lines.push(`**[${clock(last.start)}] ${last.speaker}:** ${last.lines.join(" ")}`, "");
    last = { speaker, start: seg.start ?? 0, end: seg.end ?? seg.start ?? 0, lines: [text] };
  }
  if (last) lines.push(`**[${clock(last.start)}] ${last.speaker}:** ${last.lines.join(" ")}`, "");
  return lines.join("\n");
}

function outDirFor(platform, nativeId, startTime) {
  const day = (startTime ? new Date(startTime) : new Date()).toISOString().slice(0, 10);
  return join(OUT_ROOT, `${day}-${platform}-${nativeId}`.replace(/[^\w.-]+/g, "_"));
}

async function saveTranscript(platform, nativeId, { quiet = false } = {}) {
  const data = await api("GET", `/transcripts/${platform}/${encodeURIComponent(nativeId)}`);
  const segments = orderedSegments(data.segments);
  const dir = outDirFor(platform, nativeId, data.start_time);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "transcript.json"), JSON.stringify(data, null, 2));
  await writeFile(join(dir, "transcript.md"), toMarkdown(data, segments));
  if (!quiet) console.log(`saved ${segments.length} segments to ${dir}/transcript.{json,md}`);
  return { data, segments, dir };
}

async function saveRecordings(meeting, dir) {
  const recordings = meeting.recordings ?? [];
  if (!recordings.length) {
    console.log("no audio recording attached to this meeting (yet)");
    return;
  }
  for (const rec of recordings) {
    try {
      const master = await api("GET", `/recordings/${rec.id}/master?type=audio`);
      const rawUrl = master?.raw_url;
      if (!rawUrl) throw new Error("no raw_url in the recording's master metadata");
      const url = new URL(rawUrl, BASE + "/");
      url.searchParams.set("download", "1");
      const res = await fetch(url, { headers: { "X-API-Key": KEY } });
      if (!res.ok) throw new Error(`download → ${res.status}`);
      const name = /filename="?([^";]+)"?/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? `recording-${rec.id}.audio`;
      const file = join(dir, name.replace(/[^\w.-]+/g, "_"));
      await writeFile(file, Buffer.from(await res.arrayBuffer()));
      console.log(`saved audio recording to ${file}`);
    } catch (err) {
      console.log(`could not download recording ${rec.id}: ${err.message}`);
    }
  }
}

async function join_(link, flags) {
  const language = flags.language ?? "auto";
  const body = {
    meeting_url: link,
    bot_name: flags.name ?? "Notetaker",
    recording_enabled: true,
    // Vexa 0.12 passes `language` straight to Whisper: omit it for per-window detection.
    ...(language === "auto" ? {} : { language }),
  };
  const bot = await api("POST", "/bots", body);
  const platform = bot.platform;
  const nativeId = bot.native_meeting_id;
  console.log(`bot requested: ${platform} ${nativeId} (meeting record ${bot.id ?? "?"})`);
  console.log("admit the bot from the waiting room / lobby when it knocks. Ctrl+C asks it to leave.\n");

  let stopping = false;
  process.on("SIGINT", async () => {
    if (stopping) {
      console.log("\nexiting without waiting; the bot may still be in the meeting.");
      process.exit(130);
    }
    stopping = true;
    console.log("\nasking the bot to leave… (Ctrl+C again to exit now)");
    try { await api("DELETE", `/bots/${platform}/${encodeURIComponent(nativeId)}`); }
    catch (err) { console.log(`stop failed: ${err.message}`); }
  });

  let lastStatus = null;
  const printed = new Set();
  for (;;) {
    let result;
    try {
      result = await saveTranscript(platform, nativeId, { quiet: true });
    } catch (err) {
      console.log(`(transcript not available yet: ${err.message})`);
      await new Promise((r) => setTimeout(r, POLL_MS));
      continue;
    }
    const { data, segments, dir } = result;
    if (data.status !== lastStatus) {
      console.log(`[${new Date().toLocaleTimeString()}] status: ${data.status}`);
      if (data.status === "awaiting_admission") console.log("  → the bot is waiting: admit it in Zoom/Teams/Meet.");
      if (data.status === "needs_help" || data.status === "failed") {
        const why = data.data?.last_error ?? data.data?.error_details ?? data.data?.status_transition?.at?.(-1);
        if (why) console.log(`  → ${JSON.stringify(why)}`);
      }
      lastStatus = data.status;
    }
    for (const seg of segments) {
      if (!seg.completed || printed.has(seg.segment_id)) continue;
      printed.add(seg.segment_id);
      console.log(`  [${clock(seg.start)}] ${seg.speaker || "?"}: ${(seg.text ?? "").trim()}`);
    }
    if (TERMINAL.has(data.status)) {
      console.log(`\nmeeting ${data.status}. transcript: ${dir}/transcript.md`);
      // The audio master is finalised shortly after the bot leaves.
      await new Promise((r) => setTimeout(r, 5000));
      const final = await saveTranscript(platform, nativeId);
      await saveRecordings(final.data, final.dir);
      return;
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

const { positional, flags } = parseArgs(process.argv.slice(2));
const [command, ...rest] = positional;
if (!command || command === "help") {
  console.log("usage: join <link> [--name N] [--language bg|en|auto] | save <platform> <id> | stop <platform> <id> | status");
  process.exit(0);
}
if (!KEY) fail("set VEXA_API_KEY (an API key of your Vexa instance)");

try {
  if (command === "join") {
    if (!rest[0]) fail("join needs a meeting link");
    await join_(rest[0], flags);
  } else if (command === "save") {
    if (rest.length < 2) fail("save needs <platform> <native_meeting_id>");
    const { data, dir } = await saveTranscript(rest[0], rest[1]);
    await saveRecordings(data, dir);
  } else if (command === "stop") {
    if (rest.length < 2) fail("stop needs <platform> <native_meeting_id>");
    console.log(await api("DELETE", `/bots/${rest[0]}/${encodeURIComponent(rest[1])}`));
  } else if (command === "status") {
    console.log(JSON.stringify(await api("GET", "/bots/status"), null, 2));
  } else {
    fail(`unknown command ${command}`);
  }
} catch (err) {
  fail(err.message);
}
