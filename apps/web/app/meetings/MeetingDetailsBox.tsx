"use client";

import { useState } from "react";
import type { MeetingDetail, MeetingDetails, MeetingView, ParseAgendaResponse } from "@platform/contracts";
import { useT } from "@platform/ui";
import { api, uploadFile } from "../../lib/api";
import { AgendaTable, cleanPlan } from "./AgendaTable";
import { DetailsForm } from "./DetailsForm";
import { buttonClass } from "./ui";
import { useUnsavedGuard } from "./useUnsavedGuard";

/**
 * The meeting's details (type, date, participants, agenda…) to correct after the upload, on
 * their own page (and under a meeting that has no protocol yet); the protocol uses them when it is written again. Key it by the meeting so a new one starts clean.
 */
export function MeetingDetailsBox({
  meeting,
  details,
  onDetail,
  errorText,
  className,
}: {
  meeting: MeetingView;
  details: MeetingDetails;
  onDetail: (d: MeetingDetail) => void;
  errorText: (err: unknown) => string;
  className: string;
}) {
  const { t } = useT();
  const locked = !!meeting.approvedAt;
  const [draft, setDraft] = useState<MeetingDetails>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  useUnsavedGuard(draft !== undefined && !busy, t("meetings.editor.leaveConfirm"));

  const save = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const body = draft?.agendaPlan ? { ...draft, agendaPlan: cleanPlan(draft.agendaPlan) } : draft;
      onDetail(await api<MeetingDetail>(`/api/meetings/${meeting.id}`, { method: "PATCH", body: { details: body } }));
      setDraft(undefined);
      setSaved(true);
      setTimeout(() => setSaved(false), 4000);
    } catch (error_) {
      setError(errorText(error_));
    } finally {
      setBusy(false);
    }
  };

  /** An agenda file read into the agenda text on the server (links and passcodes removed there). */
  const uploadAgenda = async (file: File) => {
    setBusy(true);
    setError(undefined);
    try {
      const d = await uploadFile<MeetingDetail>(`/api/meetings/${meeting.id}/agenda-file`, file, () => {});
      onDetail(d);
      // Unsaved changes to the other fields stay; the agenda text is the file's.
      if (draft) setDraft({ ...draft, agenda: d.details.agenda });
    } catch (error_) {
      setError(errorText(error_));
    } finally {
      setBusy(false);
    }
  };

  /** The agenda text (as it reads now, saved or not) read into a table to check; saved with the details. */
  const readAgenda = async () => {
    const current = draft ?? details;
    setBusy(true);
    setError(undefined);
    try {
      const r = await api<ParseAgendaResponse>(`/api/meetings/${meeting.id}/agenda/parse`, { method: "POST", body: { text: current.agenda } });
      setDraft({ ...current, agendaPlan: r.agendaPlan, date: r.date, time: r.time });
    } catch (error_) {
      setError(errorText(error_));
    } finally {
      setBusy(false);
    }
  };

  const value = draft ?? details;
  const agendaActions = locked ? undefined : (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" disabled={busy || !value.agenda.trim()} onClick={() => void readAgenda()} className={buttonClass}>
        {busy ? t("meetings.agenda.reading") : t("meetings.agenda.read")}
      </button>
      <label className={`${buttonClass} inline-flex items-center ${busy ? "pointer-events-none opacity-60" : ""}`}>
        {t("meetings.details.agendaUpload")}
        <input
          type="file"
          accept=".doc,.docx,.txt,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
          className="sr-only"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void uploadAgenda(file);
          }}
        />
      </label>
      <span className="text-[12px] text-muted">{t("meetings.details.agendaUploadHint")}</span>
    </div>
  );

  return (
    <section className={className} aria-label={t("meetings.details.title")}>
      <p className="m-0 text-[13px] text-ink-2">{t("meetings.details.pageHint")}</p>
      <DetailsForm
        disabled={locked}
        value={value}
        onChange={setDraft}
        agendaActions={agendaActions}
        agendaPlan={
          value.agendaPlan && (
            <AgendaTable
              plan={value.agendaPlan}
              disabled={locked}
              onChange={(agendaPlan) => setDraft({ ...value, agendaPlan })}
              onRemove={() => setDraft({ ...value, agendaPlan: null })}
            />
          )
        }
      />
      {draft && (
        <div className="flex gap-2">
          <button type="button" disabled={busy} onClick={() => void save()} className={buttonClass}>
            {t("meetings.details.save")}
          </button>
          <button type="button" onClick={() => setDraft(undefined)} className="cursor-pointer border-0 bg-transparent text-sm text-muted underline">
            {t("meetings.protocol.discard")}
          </button>
        </div>
      )}
      {saved && <p className="m-0 text-[13px] text-brand">{t("meetings.details.saved")}</p>}
      {locked && <p className="m-0 text-[13px] text-muted">{t("meetings.protocol.lockedNote")}</p>}
      {error && <p className="m-0 text-[13px] text-danger">{error}</p>}
    </section>
  );
}
