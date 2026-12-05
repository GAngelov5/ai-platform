"use client";

import type { MeetingDetails } from "@platform/contracts";
import { useT, type MessageKey } from "@platform/ui";
import { inputClass, textareaClass } from "./ui";

export const EMPTY_DETAILS: MeetingDetails = { meetingType: "", date: "", time: "", participants: "", agenda: "", notes: "", secretary: "", approver: "" };

const label = "flex min-w-0 flex-col gap-1 text-[13px] font-semibold text-ink-2";
const hint = "font-normal text-muted";

/** What people know about the meeting before the model reads it: all optional. */
export function DetailsForm({ value, onChange, disabled, compact }: { value: MeetingDetails; onChange: (v: MeetingDetails) => void; disabled?: boolean; compact?: boolean }) {
  const { t } = useT();
  const set = (k: keyof MeetingDetails) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange({ ...value, [k]: e.target.value });
  const field = (k: keyof MeetingDetails, placeholder?: MessageKey) => (
    <label className={label}>
      {t(`meetings.details.${k}` as MessageKey)}
      <input type="text" value={value[k]} onChange={set(k)} disabled={disabled} placeholder={placeholder ? t(placeholder) : undefined} className={inputClass} />
    </label>
  );
  return (
    <div className="flex flex-col gap-3">
      <div className={`grid gap-3 ${compact ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2"}`}>
        {field("meetingType", "meetings.details.meetingTypePlaceholder")}
        <div className="grid grid-cols-2 gap-3">
          {field("date")}
          {field("time", "meetings.details.timePlaceholder")}
        </div>
        {field("secretary", "meetings.details.namePlaceholder")}
        {field("approver", "meetings.details.namePlaceholder")}
      </div>
      <label className={label}>
        <span>
          {t("meetings.details.participants")} <span className={hint}>{t("meetings.details.participantsHint")}</span>
        </span>
        <textarea rows={compact ? 2 : 3} value={value.participants} onChange={set("participants")} disabled={disabled} className={textareaClass} />
      </label>
      <label className={label}>
        <span>
          {t("meetings.details.agenda")} <span className={hint}>{t("meetings.details.agendaHint")}</span>
        </span>
        <textarea rows={compact ? 4 : 5} value={value.agenda} onChange={set("agenda")} disabled={disabled} placeholder={t("meetings.details.agendaPlaceholder")} className={textareaClass} />
      </label>
      <label className={label}>
        <span>
          {t("meetings.details.notes")} <span className={hint}>{t("meetings.details.notesHint")}</span>
        </span>
        <textarea rows={2} value={value.notes} onChange={set("notes")} disabled={disabled} placeholder={t("meetings.details.notesPlaceholder")} className={textareaClass} />
      </label>
    </div>
  );
}
