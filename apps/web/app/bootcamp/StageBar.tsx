"use client";

import { BOOTCAMP_QUESTIONS, BOOTCAMP_STAGES, stageOfPosition, type BootcampAnswers, type BootcampStage } from "@platform/contracts";
import { useT } from "@platform/ui";

const questionsOf = (stage: BootcampStage) => BOOTCAMP_QUESTIONS.filter((q) => q.stage === stage);

/** The six stages: where the person is, what is done, and a way to jump to another stage. */
export function StageBar({ position, answers, onGo }: { position: string; answers: BootcampAnswers; onGo: (position: string) => void }) {
  const { t } = useT();
  const current = stageOfPosition(position) ?? 1;
  return (
    <nav aria-label={t("bootcamp.stages")} className="mb-5">
      <ol className="m-0 flex list-none flex-wrap gap-1.5 p-0">
        {BOOTCAMP_STAGES.map((stage) => {
          const questions = questionsOf(stage);
          const done = questions.every((q) => answers[q.id] !== undefined);
          const target = questions.find((q) => answers[q.id] === undefined) ?? questions[0];
          return (
            <li key={stage}>
              <button
                type="button"
                aria-current={stage === current ? "step" : undefined}
                onClick={() => target && onGo(target.id)}
                className={`flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold ${stage === current ? "border-brand bg-brand-soft text-brand" : "border-line bg-surface text-ink-2 hover:border-line-strong"}`}
              >
                <span aria-hidden>{done ? "✓" : stage}</span>
                {t(`bootcamp.stage.${stage}`)}
                {done && <span className="sr-only">{t("bootcamp.stageDone")}</span>}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
