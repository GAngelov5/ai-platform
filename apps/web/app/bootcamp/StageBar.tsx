"use client";

import { BOOTCAMP_QUESTIONS, BOOTCAMP_STAGES, stageOfPosition, type BootcampDetail, type BootcampStage } from "@platform/contracts";
import { useT } from "@platform/ui";
import { openIn } from "./StageReview";

const questionsOf = (stage: BootcampStage) => BOOTCAMP_QUESTIONS.filter((q) => q.stage === stage);

/** The six stages: where the person is, what is done, and a way to jump to another stage. */
export function StageBar({ detail, onGo }: { detail: BootcampDetail; onGo: (position: string) => void }) {
  const { t } = useT();
  const { answers } = detail;
  const current = stageOfPosition(detail.bootcamp.position) ?? 1;
  return (
    <nav aria-label={t("bootcamp.stages")} className="mb-5">
      <ol className="m-0 flex list-none flex-wrap gap-1.5 p-0">
        {BOOTCAMP_STAGES.map((stage) => {
          const questions = questionsOf(stage);
          const done = questions.every((q) => answers[q.id] !== undefined);
          // Follow-ups and suggestions that came in after the person went on.
          const { count } = openIn(detail.reviews.find((r) => r.stage === stage), answers, detail.map);
          const target = count > 0 ? `end${stage}` : (questions.find((q) => answers[q.id] === undefined) ?? questions[0])?.id;
          return (
            <li key={stage}>
              <button
                type="button"
                aria-current={stage === current ? "step" : undefined}
                onClick={() => target !== undefined && onGo(target)}
                className={`flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold ${stage === current ? "border-brand bg-brand-soft text-brand" : "border-line bg-surface text-ink-2 hover:border-line-strong"}`}
              >
                <span aria-hidden>{done ? "✓" : stage}</span>
                {t(`bootcamp.stage.${stage}`)}
                {done && <span className="sr-only">{t("bootcamp.stageDone")}</span>}
                {count > 0 && (
                  <span className="rounded-full border border-warn-line bg-warn-bg px-1.5 text-[11.5px] text-warn-ink">
                    <span aria-hidden>{count}</span>
                    <span className="sr-only">{t("bootcamp.stageOpen", { n: count })}</span>
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
