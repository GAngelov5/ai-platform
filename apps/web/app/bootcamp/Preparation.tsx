"use client";

import { useEffect, useState, type FormEvent } from "react";
import { BOOTCAMP_QUESTIONS, MAX_NOTES, numberOfQuestion, type BootcampDetail, type BootcampNotes } from "@platform/contracts";
import { localeOf, useT } from "@platform/ui";
import { api } from "../../lib/api";
import { buttonClass, primaryClass, textareaClass } from "../meetings/ui";
import type { Bootcamp } from "./useBootcamp";

interface PreparationProps {
  bootcamp: Bootcamp;
  detail: BootcampDetail;
  /** Opens the interview at a question. */
  onQuestion: (position: string) => void;
}

/** Optional: notes about the client, from which the model drafts answers. The interview can always start without it. */
export function Preparation({ bootcamp, detail, onQuestion }: PreparationProps) {
  const { t, lang } = useT();
  const { id, position } = detail.bootcamp;
  const { status, error, hasNotes, drafts } = detail.preparation;
  /** What was typed here; undefined while the stored notes are shown. */
  const [typed, setTyped] = useState<string>();
  const [stored, setStored] = useState("");
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!hasNotes) return;
    let cancelled = false;
    void (async () => {
      try {
        const { notes } = await api<BootcampNotes>(`/api/bootcamps/${id}/preparation`);
        if (!cancelled) setStored(notes);
      } catch {
        // The drafts are still in the interview; only the text to edit isn't shown.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, hasNotes]);

  const notes = typed ?? stored;
  const count = (n: number) => n.toLocaleString(localeOf(lang));
  const tooLong = notes.trim().length > MAX_NOTES;
  const drafted = BOOTCAMP_QUESTIONS.filter((q) => drafts[q.id] !== undefined);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setFailed((await bootcamp.prepare(notes)) !== "saved");
    setBusy(false);
  };
  return (
    <section className="max-w-[860px] rounded-[16px] border border-line bg-surface p-6">
      <h2 className="text-[21px] font-bold tracking-tight">{t("bootcamp.prep.title")}</h2>
      <p className="mt-1 text-ink-2">{t("bootcamp.prep.text")}</p>
      <form onSubmit={(e) => void submit(e)} className="mt-4">
        <label htmlFor="notes" className="mb-1.5 block text-[14px] font-semibold">
          {t("bootcamp.prep.notes")}
        </label>
        <textarea id="notes" rows={12} aria-describedby="notes-count" aria-invalid={tooLong} value={notes} onChange={(e) => setTyped(e.target.value)} className={textareaClass} />
        <p id="notes-count" className={`mt-1 text-[13px] ${tooLong ? "font-semibold text-danger" : "text-muted"}`}>
          {t(tooLong ? "bootcamp.prep.tooLong" : "bootcamp.prep.count", { n: count(notes.trim().length), max: count(MAX_NOTES) })}
        </p>
        <div role="status" className="mt-4 text-[14.5px]">
          {status === "pending" && (
            <p className="flex items-center gap-3">
              <span aria-hidden className="size-5 shrink-0 animate-spin rounded-full border-3 border-line-strong border-t-brand motion-reduce:animate-none" />
              {t("bootcamp.prep.working")}
            </p>
          )}
          {status === "ready" && drafted.length > 0 && <p className="font-semibold">{t("bootcamp.prep.ready", { n: drafted.length })}</p>}
          {status === "ready" && drafted.length === 0 && <p>{t("bootcamp.prep.nothing")}</p>}
        </div>
        {status !== "pending" && drafted.length > 0 && (
          <ul aria-label={t("bootcamp.prep.drafts")} className="m-0 mt-2 flex list-none flex-col gap-1 p-0">
            {drafted.map((q) => (
              <li key={q.id}>
                <button type="button" onClick={() => onQuestion(q.id)} className="cursor-pointer border-0 bg-transparent p-0 py-0.5 text-left text-[14px] text-brand underline underline-offset-2">
                  {t("bootcamp.goTo", { n: numberOfQuestion(q.id), question: q.text[lang] })}
                </button>
              </li>
            ))}
          </ul>
        )}
        {(failed || (status === "failed" && error !== null)) && (
          <div role="alert" className="mt-4 rounded-[12px] border border-alert-line bg-alert-bg p-3 text-[14px] text-alert-ink">
            <strong className="block">{t("bootcamp.prep.failed")}</strong>
            {failed || error === null ? t("bootcamp.prep.notSent") : t(`bootcamp.jobError.${error}`)} {t("bootcamp.prep.goOn")}
          </div>
        )}
        <div className="mt-5 flex flex-wrap gap-2">
          <button type="submit" disabled={busy || tooLong || notes.trim() === "" || status === "pending"} className={drafted.length > 0 ? buttonClass : primaryClass}>
            {t(drafted.length > 0 ? "bootcamp.prep.again" : "bootcamp.prep.start")}
          </button>
          <button type="button" onClick={() => onQuestion(position === "prep" ? "q1" : position)} className={drafted.length > 0 ? primaryClass : buttonClass}>
            {t(position !== "prep" ? "bootcamp.prep.back" : status === "none" ? "bootcamp.prep.skip" : "bootcamp.prep.interview")}
          </button>
        </div>
      </form>
    </section>
  );
}
