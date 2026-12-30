import { useT } from "@platform/ui";
import { buttonClass } from "../meetings/ui";

interface DraftNoteProps {
  quote: string;
  /** The draft is filled in below; false when it arrived after the question was opened. */
  used: boolean;
  onUse: () => void;
  onClear: () => void;
  busy: boolean;
}

/** Says that an answer is only a draft from the notes, and which part of them it rests on. */
export function DraftNote({ quote, used, onUse, onClear, busy }: DraftNoteProps) {
  const { t } = useT();
  return (
    <aside aria-label={t("bootcamp.draft.title")} className="mb-4 rounded-[12px] border border-dashed border-warn-line bg-warn-bg p-3 text-[14px] text-warn-ink">
      <strong>{t("bootcamp.draft.title")}</strong>
      <p className="mt-1">{t("bootcamp.draft.from")}</p>
      <blockquote className="m-0 mt-1 border-l-3 border-warn-line pl-3 break-words italic">{quote}</blockquote>
      <p className="mt-2">{t(used ? "bootcamp.draft.confirm" : "bootcamp.draft.arrived")}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {!used && (
          <button type="button" onClick={onUse} className={buttonClass}>
            {t("bootcamp.draft.use")}
          </button>
        )}
        <button type="button" disabled={busy} onClick={onClear} className={buttonClass}>
          {t("bootcamp.draft.clear")}
        </button>
      </div>
    </aside>
  );
}
