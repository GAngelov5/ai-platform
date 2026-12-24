"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { MeetingDetail, MeetingDetails, MeetingProtocol, MeetingView, ProtocolLabel, UpdateMeetingProtocolRequest } from "@platform/contracts";
import { useT } from "@platform/ui";
import { api } from "../../lib/api";
import { rewriteProtocol } from "./meetingActions";

/** The protocol as people change it: everything but the server's own stamps. */
export type ProtocolBody = UpdateMeetingProtocolRequest["protocol"];
export type ProtocolPointBody = ProtocolBody["points"][number];
export type ProtocolTaskBody = ProtocolBody["tasks"][number];

/** When the meeting started, paused and ended, in the order printed. */
export const TIME_KEYS = ["start", "break", "end"] as const;
type TimeKey = (typeof TIME_KEYS)[number];

export interface DocWords {
  title: string;
  of: string;
  attended: string;
  secretary: string;
  /** Bold words before an item's text; "" for labels that have none. */
  lead: Record<ProtocolLabel, string>;
  labels: Record<ProtocolLabel, string>;
  tasks: string;
  columns: readonly [string, string, string, string];
  origin: string;
  point: string;
  preparedBy: string;
  approvedBy: string;
  /** The roles from the agenda, in the header. */
  chair: string;
  timekeeper: string;
  keptBy: string;
  /** Before the owners of an agenda topic. */
  owners: string;
  /** Heads the points that were not on the agenda. */
  extra: string;
  times: Record<TimeKey, string>;
}

/** The document's own words: the company's protocol format, in the meeting's language. */
export const DOC = {
  bg: {
    title: "ПРОТОКОЛ",
    of: "от",
    attended: "В настоящата среща взеха участие:",
    secretary: "Протоколчик",
    lead: { decision: "Решение:", task: "Задача:", important: "!!! Важно:", data: "", campaign: "", info: "" },
    labels: { decision: "РЕШЕНИЕ", task: "ЗАДАЧА", important: "ВАЖНО", data: "ДАННИ", campaign: "КАМПАНИЯ", info: "ИНФОРМАЦИЯ" },
    tasks: "Отчитане изпълнението на задачите",
    columns: ["№", "ЗАДАЧИ", "Отговорник", "Срок за изпълнение"],
    origin: "Произход",
    point: "т.",
    preparedBy: "Изготвил",
    approvedBy: "Утвърдил",
    chair: "Водещ на срещата",
    timekeeper: "Отговорник за времето",
    keptBy: "Протокол води",
    owners: "Собственик на темата",
    extra: "Допълнителни теми извън дневния ред",
    times: { start: "Старт", break: "Почивка", end: "Край" },
  },
  en: {
    title: "MINUTES",
    of: "of the",
    attended: "Present at the meeting:",
    secretary: "Minutes taken by",
    lead: { decision: "Decision:", task: "Task:", important: "!!! Important:", data: "", campaign: "", info: "" },
    labels: { decision: "DECISION", task: "TASK", important: "IMPORTANT", data: "DATA", campaign: "CAMPAIGN", info: "INFORMATION" },
    tasks: "Progress on tasks",
    columns: ["No.", "TASKS", "Owner", "Deadline"],
    origin: "Origin",
    point: "pt.",
    preparedBy: "Prepared by",
    approvedBy: "Approved by",
    chair: "Chair",
    timekeeper: "Timekeeper",
    keptBy: "Minutes taken by",
    owners: "Topic owner",
    extra: "Topics outside the agenda",
    times: { start: "Start", break: "Break", end: "End" },
  },
} as const satisfies Record<"bg" | "en", DocWords>;
export const docWords = (m: MeetingView): DocWords => DOC[m.language === "en" ? "en" : "bg"];

export const LABEL_STYLE = {
  decision: "bg-brand-soft text-brand",
  task: "bg-[#e6eef8] text-[#1d3f66]",
  important: "bg-alert-bg text-alert-ink",
  data: "bg-panel text-ink-2",
  campaign: "bg-[#f3e9f7] text-[#5b2a73]",
  info: "bg-panel text-muted",
} as const satisfies Record<ProtocolLabel, string>;

export const bodyOf = (p: MeetingProtocol): ProtocolBody => ({
  meetingType: p.meetingType,
  date: p.date,
  time: p.time,
  participants: p.participants,
  times: p.times,
  points: p.points,
  tasks: p.tasks,
  questions: p.questions,
});

/** The rows of the task table. An older protocol's decision rows are left out: they are already in their points. */
export const tasksOf = (p: Pick<ProtocolBody, "tasks">) => p.tasks.filter((x) => x.kind !== "decision");

/** Who takes the minutes: from the details, else from the agenda's roles. */
export const secretaryOf = (d: MeetingDetails) => d.secretary || d.agendaPlan?.roles.secretary || "";

/** Empty lines people left are dropped rather than refused by the API. */
export const cleanBody = (raw: ProtocolBody): ProtocolBody => ({
  ...raw,
  participants: raw.participants.map((x) => x.trim()).filter(Boolean),
  points: raw.points.map((pt) => ({ ...pt, items: pt.items.filter((it) => it.text.trim()) })),
  tasks: raw.tasks.flatMap((x) => (x.task.trim() ? [{ ...x, owners: x.owners.map((o) => o.trim()).filter(Boolean) }] : [])),
});

/** Saves the whole protocol as it now reads (the same request from the meeting page and from the editor). */
export const saveProtocol = (meetingId: string, raw: ProtocolBody) => api<MeetingDetail>(`/api/meetings/${meetingId}/protocol`, { method: "PATCH", body: { protocol: cleanBody(raw) } });

/** How long "Saved." stays after a save. */
export const SAVED_MS = 2500;

/**
 * The protocol's light actions on the meeting page: tick a task, answer a question, approve,
 * start a new version of an approved one, write it again. One busy flag and one error for all of them, as they change the same protocol.
 */
export function useProtocolActions({
  detail,
  onDetail,
  onMeeting,
  errorText,
}: {
  detail: MeetingDetail;
  onDetail: (d: MeetingDetail) => void;
  onMeeting: (m: MeetingView) => void;
  errorText: (error: unknown) => string;
}) {
  const { t } = useT();
  const router = useRouter();
  const { meeting, protocol } = detail;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);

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

  const save = (change: (body: ProtocolBody) => ProtocolBody) =>
    run(async () => {
      if (!protocol) return;
      onDetail(await saveProtocol(meeting.id, change(bodyOf(protocol))));
      setSaved(true);
      setTimeout(() => setSaved(false), SAVED_MS);
    });

  return {
    busy,
    error,
    saved,
    setTaskDone: (taskId: string, done: boolean) => save((p) => ({ ...p, tasks: p.tasks.map((x) => (x.id === taskId ? { ...x, done } : x)) })),
    answer: (questionId: string, status: ProtocolBody["questions"][number]["status"]) =>
      save((p) => ({ ...p, questions: p.questions.map((x) => (x.id === questionId ? { ...x, status } : x)) })),
    /** Approval is final, so it is asked about first. */
    approve: () =>
      run(async () => {
        if (!window.confirm(t("meetings.protocol.approveConfirm"))) return;
        onDetail(await api<MeetingDetail>(`/api/meetings/${meeting.id}/approve`, { method: "POST" }));
      }),
    /** A draft copy of the approved protocol to change, opened straight away (a draft already made is opened again). */
    newVersion: () =>
      run(async () => {
        const d = await api<MeetingDetail>(`/api/meetings/${meeting.id}/versions`, { method: "POST" });
        router.push(`/meetings/${d.meeting.id}`);
      }),
    rewrite: () =>
      run(async () => {
        if (protocol?.editedAt && !window.confirm(t("meetings.protocol.rewriteConfirm"))) return;
        onMeeting(await rewriteProtocol(meeting.id));
      }),
  };
}
