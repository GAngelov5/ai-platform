/** How a meeting is shown across the Meetings pages: badges, titles, steps and hints. Pure, so every route shows a meeting the same way. */

import type { MeetingStatus, MeetingView } from "@platform/contracts";
import { useT, type MessageKey, type Translate } from "@platform/ui";
import { ApiRequestError } from "../../lib/api";
import { isTerminalMeeting as isTerminal } from "./status";

export const BADGE = {
  requested: "bg-panel text-ink-2",
  joining: "bg-panel text-ink-2",
  awaiting_admission: "bg-warn-bg text-warn-ink",
  needs_help: "bg-alert-bg text-alert-ink",
  active: "bg-ok-bg text-brand",
  stopping: "bg-panel text-ink-2",
  transcribing: "bg-ok-bg text-brand",
  completed: "bg-brand-soft text-brand",
  failed: "bg-surface text-danger border border-danger-line",
} as const satisfies Record<MeetingStatus, string>;

/** Which of the bot's steps a status has reached (0-based); failed shows where it stopped. */
const STEP_OF = { requested: 0, joining: 0, awaiting_admission: 0, needs_help: 0, active: 2, stopping: 3, transcribing: 0, completed: 3, failed: 0 } as const satisfies Record<MeetingStatus, number>;
const BOT_STEPS: MessageKey[] = ["meetings.step.invited", "meetings.step.admitted", "meetings.step.recording"];

const STATUS_KEY = {
  requested: "meetings.status.requested",
  joining: "meetings.status.joining",
  awaiting_admission: "meetings.status.awaiting_admission",
  needs_help: "meetings.status.needs_help",
  active: "meetings.status.active",
  stopping: "meetings.status.stopping",
  transcribing: "meetings.status.transcribing",
  completed: "meetings.status.completed",
  failed: "meetings.status.failed",
} as const satisfies Record<MeetingStatus, MessageKey>;

/** What the notetaker is doing, under the steps. A bot meeting being transcribed reads as an upload does. */
const BOT_HINT_KEY = {
  requested: "meetings.hint.joining",
  joining: "meetings.hint.joining",
  awaiting_admission: "meetings.hint.awaiting_admission",
  needs_help: "meetings.hint.needs_help",
  active: "meetings.hint.active",
  stopping: "meetings.hint.stopping",
  transcribing: "meetings.upload.hint.working",
  completed: "meetings.hint.completed",
  failed: "meetings.hint.failed",
} as const satisfies Record<MeetingStatus, MessageKey>;

export const PLATFORM_KEY = {
  zoom: "meetings.platform.zoom",
  teams: "meetings.platform.teams",
  google_meet: "meetings.platform.google_meet",
  upload: "meetings.platform.upload",
  transcript: "meetings.platform.transcript",
} as const satisfies Record<MeetingView["platform"], MessageKey>;

export const LANG_KEY = { bg: "meetings.lang.bg", en: "meetings.lang.en", auto: "meetings.lang.auto" } as const satisfies Record<MeetingView["language"], MessageKey>;

/** Meetings that were never live: an uploaded recording, or an added transcript. */
export const afterwards = (m: MeetingView) => m.platform === "upload" || m.platform === "transcript";

export const sizeText = (bytes: number) =>
  bytes >= 1024 ** 3 && bytes % 1024 ** 3 === 0
    ? `${bytes / 1024 ** 3} GB`
    : bytes < 1024 ** 2
      ? `${Math.max(1, Math.round(bytes / 1024))} KB`
      : bytes < 10 * 1024 ** 2
        ? `${(bytes / 1024 ** 2).toFixed(1)} MB`
        : `${Math.round(bytes / 1024 ** 2)} MB`;

/** "52 min", "1:04 h"; "—" while the length isn't known. */
export const lengthText = (seconds: number | null) => {
  if (seconds === null || seconds <= 0) return "—";
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))} min`;
  return `${Math.floor(seconds / 3600)}:${String(Math.round((seconds % 3600) / 60)).padStart(2, "0")} h`;
};

export const badgeOf = (m: MeetingView) =>
  m.status === "completed" && m.protocolStatus === "ready" && !m.approvedAt ? "bg-warn-bg text-warn-ink" : m.status === "completed" && m.protocolStatus === "failed" ? BADGE.failed : BADGE[m.status];

export interface Step {
  step: MessageKey;
  reached: boolean;
  current: boolean;
  /** Shows a spinner while current. */
  busy: boolean;
  /** Shows the red "live" dot while current. */
  live: boolean;
}

/** The way from invitation (or upload) to an approved protocol, and where the meeting is on it. */
export const steps = (m: MeetingView): Step[] => {
  const protocolReady = m.protocolStatus === "ready" || m.protocolStatus === "failed";
  const tail: Step[] = [
    { step: "meetings.step.protocol", reached: protocolReady, current: m.protocolStatus === "pending", busy: true, live: false },
    { step: "meetings.step.approved", reached: !!m.approvedAt, current: m.protocolStatus === "ready" && !m.approvedAt, busy: false, live: false },
  ];
  if (m.platform === "transcript") {
    return [{ step: "meetings.step.transcriptAdded", reached: true, current: false, busy: false, live: false }, ...tail];
  }
  if (m.platform === "upload") {
    return [
      { step: "meetings.step.uploaded", reached: m.status !== "failed", current: false, busy: false, live: false },
      { step: "meetings.step.transcribing", reached: m.status === "completed", current: m.status === "transcribing", busy: true, live: false },
      ...tail,
    ];
  }
  return [
    ...BOT_STEPS.map((step, i) => ({
      step,
      reached: m.status !== "failed" && (i <= STEP_OF[m.status] || (i === 1 && STEP_OF[m.status] >= 2)),
      current: !isTerminal(m.status) && i === STEP_OF[m.status],
      busy: false,
      live: m.status === "active",
    })),
    ...tail,
  ];
};

export const statusText = (t: Translate, m: MeetingView) => {
  if (m.status === "completed") {
    if (m.approvedAt) return t("meetings.badge.approved");
    if (m.protocolStatus === "pending") return t("meetings.badge.writing");
    if (m.protocolStatus === "ready") return t("meetings.badge.draft");
    if (m.protocolStatus === "failed") return t("meetings.badge.protocolFailed");
  }
  if (afterwards(m) && m.status === "completed") return t("meetings.upload.status.completed");
  if (afterwards(m) && m.status === "failed") return t("meetings.upload.status.failed");
  return t(STATUS_KEY[m.status]);
};

/** The badge's words; a draft says how many questions wait for an answer, when the server tells. */
export const badgeText = (t: Translate, m: MeetingView) => {
  const text = statusText(t, m);
  const open = m.openQuestions ?? 0;
  return m.status === "completed" && m.protocolStatus === "ready" && !m.approvedAt && open > 0 ? `${text} · ${t("meetings.badge.questions", { n: open })}` : text;
};

/** The list's filters. */
export const LIST_FILTERS = ["all", "attention", "approved"] as const;
export type ListFilter = (typeof LIST_FILTERS)[number];

/** Something a person has to do or look at: the bot is stuck or waiting, it failed, or a draft has open questions. */
export const needsAttention = (m: MeetingView) =>
  m.status === "failed" ||
  m.status === "needs_help" ||
  m.status === "awaiting_admission" ||
  (m.status === "completed" && m.protocolStatus === "failed") ||
  (m.status === "completed" && m.protocolStatus === "ready" && !m.approvedAt && (m.openQuestions ?? 0) > 0);

export const matchesFilter = (m: MeetingView, filter: ListFilter) => (filter === "all" ? true : filter === "approved" ? m.approvedAt !== null : needsAttention(m));

/** Every word of the query appears somewhere in what the row shows (case-insensitive). */
export const matchesSearch = (texts: string[], query: string) => {
  const hay = texts.join(" ").toLocaleLowerCase();
  return query
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => hay.includes(word));
};

/** A row of the list: a meeting's newest version, and the approved version it replaces under it. */
export interface MeetingRow {
  meeting: MeetingView;
  previous?: MeetingView;
}

/** The list as rows, newest first; a version that another one in the list replaces isn't a row of its own. */
export const versionRows = (list: MeetingView[]): MeetingRow[] => {
  const byId = new Map(list.map((m) => [m.id, m]));
  const replaced = new Set(list.map((m) => m.previousVersionId));
  return list
    .filter((m) => !replaced.has(m.id))
    .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((meeting) => ({ meeting, previous: meeting.previousVersionId === null ? undefined : byId.get(meeting.previousVersionId) }));
};

/** Still changing: the list checks again while any meeting is. */
export const inProgress = (m: MeetingView) => !isTerminal(m.status) || m.protocolStatus === "pending";

export const platformName = (t: Translate, p: MeetingView["platform"]) => t(PLATFORM_KEY[p]);

/** A meeting's title: its type from the details, else the recording's file name, or the meeting app. */
export const titleOf = (t: Translate, m: MeetingView) => m.title?.trim() || (afterwards(m) ? m.meetingLink : platformName(t, m.platform));

/** Under the title: where it came from (a recording, or the meeting link). */
export const sourceOf = (t: Translate, m: MeetingView) => (afterwards(m) ? platformName(t, m.platform) : m.meetingLink.replace(/^https:\/\//, ""));

const uploadHint = (t: Translate, m: MeetingView) => {
  if (m.status === "completed") return m.approvedAt ? t("meetings.upload.hint.approved") : t("meetings.upload.hint.completed");
  if (m.status === "failed") return m.hasRecording ? t("meetings.upload.hint.failedKept") : t("meetings.upload.hint.failed");
  const estimate = m.progress?.estimateSeconds;
  const minutes = estimate === null || estimate === undefined ? undefined : Math.max(1, Math.ceil(estimate / 60));
  const ahead = (m.progress?.queuePosition ?? 1) - 1;
  if (ahead > 0 && minutes) return t("meetings.upload.hint.queued", { n: ahead, minutes });
  return minutes ? t("meetings.upload.hint.minutes", { minutes }) : t("meetings.upload.hint.working");
};

/** The sentence under the steps: what is happening now and what to do. */
export const hintOf = (t: Translate, m: MeetingView) => (afterwards(m) ? uploadHint(t, m) : t(BOT_HINT_KEY[m.status], { name: m.botName, platform: platformName(t, m.platform) }));

/** An API error in the user's words: the known error codes are translated, anything else keeps its message. */
export function useErrorText() {
  const { tm } = useT();
  return (error: unknown) => {
    if (error instanceof ApiRequestError && error.body?.error) {
      return tm(`meetings.error.${error.body.error === "invalid_request" ? "meeting_invalid_link" : error.body.error}`, error.message);
    }
    return error instanceof Error ? error.message : String(error);
  };
}
