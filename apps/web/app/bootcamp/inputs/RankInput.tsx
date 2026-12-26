"use client";

import { MAX_RANKED_PROBLEMS, type AnswerValue, type BootcampQuestion } from "@platform/contracts";
import { useT } from "@platform/ui";
import { Chip, type InputProps } from "./BasicInputs";
import { iconButton, moved, type Named } from "./ListInput";
import { NeedsEarlier } from "./NeedsEarlier";

/** Question 24: at most three problems, the worst first. */
export function RankInput({ question, problems, value, onChange, onGo }: InputProps<AnswerValue<"q24">> & { question: BootcampQuestion; problems: readonly Named[]; onGo: (position: string) => void }) {
  const { t, lang } = useT();
  if (problems.length === 0) return <NeedsEarlier ids={["q20"]} onGo={onGo} />;
  // A problem removed since loses its place.
  const ranked = value.problemIds.flatMap((id) => problems.find((p) => p.id === id) ?? []);
  const set = (next: readonly Named[]) => onChange({ problemIds: next.map((p) => p.id) });
  const isRanked = (p: Named) => ranked.some((r) => r.id === p.id);
  return (
    <div className="flex flex-col gap-4">
      <div role="group" aria-label={question.text[lang]} className="flex flex-wrap gap-1.5">
        {problems.map((p) => (
          <Chip key={p.id} name={p.name} on={isRanked(p)} disabled={!isRanked(p) && ranked.length >= MAX_RANKED_PROBLEMS} onToggle={() => set(isRanked(p) ? ranked.filter((r) => r.id !== p.id) : [...ranked, p])} />
        ))}
      </div>
      {ranked.length > 0 && (
        <ol aria-label={t("bootcamp.worstFirst")} className="m-0 flex list-none flex-col gap-2 p-0">
          {ranked.map((p, i) => (
            <li key={p.id} className="flex items-center gap-2 rounded-[10px] border border-line bg-canvas px-3 py-1.5">
              <span className="min-w-0 flex-1 font-semibold break-words">
                {i + 1}. {p.name}
              </span>
              <button type="button" aria-label={t("bootcamp.moveUp", { name: p.name })} disabled={i === 0} onClick={() => set(moved(ranked, i, i - 1))} className={iconButton}>
                ↑
              </button>
              <button type="button" aria-label={t("bootcamp.moveDown", { name: p.name })} disabled={i === ranked.length - 1} onClick={() => set(moved(ranked, i, i + 1))} className={iconButton}>
                ↓
              </button>
            </li>
          ))}
        </ol>
      )}
      <p className="text-[13px] text-muted">{t("bootcamp.worstFirstHint")}</p>
    </div>
  );
}
