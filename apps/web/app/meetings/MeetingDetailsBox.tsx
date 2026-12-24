"use client";

import { useState } from "react";
import type { MeetingDetail, MeetingDetails, MeetingView } from "@platform/contracts";
import { useT } from "@platform/ui";
import { api } from "../../lib/api";
import { DetailsForm } from "./DetailsForm";
import { buttonClass } from "./ui";

/**
 * The meeting's details (type, date, participants, agenda…) to correct after the upload; the
 * protocol uses them when it is written again. Key it by the meeting so a new one starts clean.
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

  const save = async () => {
    setBusy(true);
    setError(undefined);
    try {
      onDetail(await api<MeetingDetail>(`/api/meetings/${meeting.id}`, { method: "PATCH", body: { details: draft } }));
      setDraft(undefined);
      setSaved(true);
      setTimeout(() => setSaved(false), 4000);
    } catch (error_) {
      setError(errorText(error_));
    } finally {
      setBusy(false);
    }
  };

  return (
    <details className={className}>
      <summary className="cursor-pointer text-[14px] font-bold">{t("meetings.details.title")}</summary>
      <DetailsForm compact disabled={locked} value={draft ?? details} onChange={setDraft} />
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
    </details>
  );
}
