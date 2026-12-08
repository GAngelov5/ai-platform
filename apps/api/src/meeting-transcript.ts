import type { TranscriptSegment } from "@platform/contracts";

/**
 * A meeting transcript people add themselves (pasted, or a file from Teams, Zoom, Google Meet or
 * a notetaker app), read into the platform's transcript lines. Understood:
 * - WebVTT and SubRip (cue times; Teams' `<v Name>` voices; "Name: text" cues).
 * - Plain text with speakers: "Name: text" lines, optionally after a time ("[00:01:02] Name: text",
 *   "00:01:02 Name: text"); Teams' copied form (a "Name   0:03" line, then what was said); time
 *   lines of their own (Google Meet's "00:05:00").
 * - Anything else: its paragraphs, without speakers.
 * Times are seconds from the start; a transcript without times has every time 0.
 */
export function parseTranscript(raw: string): TranscriptSegment[] {
  const text = raw.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const cues = /^\s*(?:\d+\s*\n)?\s*[\d:.,]+\s*-->\s*[\d:.,]+/m.test(text) ? readCues(text) : readText(text);
  const lines = cues.filter((c) => c.text);
  // Plain text has start times only: a line lasts until the next one starts.
  return lines.map((c, i) => ({
    id: `t${i}`,
    speaker: c.speaker,
    text: c.text,
    start: c.start,
    end: c.end ?? Math.max(c.start, lines[i + 1]?.start ?? c.start),
    final: true,
  }));
}

interface Cue {
  speaker: string | null;
  text: string;
  start: number;
  end?: number;
}

/** "1:02:03", "02:03", "00:00:03.120", "00:00:03,120" in seconds; null when it isn't a time. */
function seconds(v: string): number | null {
  const m = /^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?$/.exec(v.trim());
  if (!m) return null;
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + (m[4] ? Number(`0.${m[4]}`) : 0);
}

const TIME = String.raw`(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?`;
/** A name a speaker could have: up to 5 words, starting with a letter ("Мария", "Speaker 2", "Dr. J. Smith (PM)"). */
const NAME = String.raw`\p{L}[\p{L}\p{M}\d .'’()\-]{0,49}?`;
const spaces = (s: string) => s.replace(/\s+/g, " ").trim();
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;
const nameOk = (s: string) => words(s) <= 5 && !/^(https?|ftp|mailto)$/i.test(s);

/**
 * "Name: text" is a speaker only when the same name opens other lines too (so a line like
 * "Решение: …" in prose stays text), or when most lines look like that.
 */
function speakerLabels(candidates: string[], totalLines: number): Set<string> {
  const counts = new Map<string, number>();
  for (const c of candidates) counts.set(c, (counts.get(c) ?? 0) + 1);
  const most = candidates.length >= 3 && candidates.length * 2 >= totalLines;
  return new Set([...counts].filter(([, n]) => n >= 2 || most).map(([name]) => name));
}

const SPEAKER_LINE = new RegExp(String.raw`^(?:\[?(${TIME})\]?\s*[-–—]?\s*)?(${NAME})\s*:\s+(.*)$`, "u");

function readCues(text: string): Cue[] {
  const cues: Cue[] = [];
  for (const block of text.split(/\n\s*\n/)) {
    const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
    const at = lines.findIndex((l) => l.includes("-->"));
    if (at < 0) continue; // the WEBVTT header, NOTE and STYLE blocks
    const [from, to] = lines[at]!.split("-->").map((s) => s.trim().split(/\s+/)[0]!);
    const start = seconds(from!);
    if (start == null) continue;
    let speaker: string | null = null;
    const body = lines
      .slice(at + 1)
      .join(" ")
      .replace(/<v(?:\.[^\s>]+)*\s+([^>]+)>/g, (_, name: string) => {
        speaker ??= spaces(name);
        return "";
      })
      .replace(/<[^>]+>/g, "");
    cues.push({ speaker, text: spaces(body), start, end: Math.max(start, seconds(to!) ?? start) });
  }
  // Without voices: "Name: text" cues (Zoom).
  if (cues.every((c) => !c.speaker)) {
    const named = cues.map((c) => SPEAKER_LINE.exec(c.text));
    const labels = speakerLabels(named.flatMap((m) => (m && !m[1] && nameOk(m[2]!) ? [spaces(m[2]!)] : [])), cues.length);
    cues.forEach((c, i) => {
      const m = named[i];
      if (m && !m[1] && labels.has(spaces(m[2]!))) {
        c.speaker = spaces(m[2]!);
        c.text = spaces(m[3]!);
      }
    });
  }
  return cues;
}

const TIME_LINE = new RegExp(String.raw`^\[?(${TIME})\]?$`);
/** Teams' copied transcript: "Name   0:03" (or "Name 0:03:12"), then what was said on the next lines. */
const HEADER_LINE = new RegExp(String.raw`^(${NAME})\s+\[?(${TIME})\]?$`, "u");

function readText(text: string): Cue[] {
  const lines = text.split("\n").map((l) => l.trim());
  const nonEmpty = lines.filter(Boolean).length;
  const candidates = lines.flatMap((l) => {
    const m = SPEAKER_LINE.exec(l);
    return m && nameOk(m[2]!) ? [spaces(m[2]!)] : [];
  });
  const labels = speakerLabels(candidates, nonEmpty);
  const headers = lines.filter((l) => HEADER_LINE.test(l) && nameOk(HEADER_LINE.exec(l)![1]!)).length;

  const cues: Cue[] = [];
  let time = 0;
  let speaker: string | null = null;
  let open: Cue | undefined;
  for (const line of lines) {
    if (!line) {
      open = undefined;
      continue;
    }
    const t = TIME_LINE.exec(line);
    if (t) {
      time = seconds(t[1]!) ?? time;
      open = undefined;
      continue;
    }
    const h = headers >= 2 ? HEADER_LINE.exec(line) : null;
    if (h && nameOk(h[1]!)) {
      speaker = spaces(h[1]!);
      time = seconds(h[2]!) ?? time;
      open = { speaker, text: "", start: time };
      cues.push(open);
      continue;
    }
    const s = SPEAKER_LINE.exec(line);
    if (s && labels.has(spaces(s[2]!))) {
      speaker = spaces(s[2]!);
      if (s[1]) time = seconds(s[1]) ?? time;
      open = { speaker, text: spaces(s[3]!), start: time };
      cues.push(open);
      continue;
    }
    // More of what was being said, or a paragraph of its own (by the last speaker, if any).
    if (open) open.text = spaces(`${open.text} ${line}`);
    else {
      open = { speaker, text: spaces(line), start: time };
      cues.push(open);
    }
  }
  return cues;
}
