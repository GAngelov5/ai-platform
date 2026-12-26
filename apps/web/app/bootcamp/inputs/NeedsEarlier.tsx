"use client";

import { numberOfQuestion, questionOf, type QuestionId } from "@platform/contracts";
import { useT } from "@platform/ui";
import { buttonClass } from "../../meetings/ui";

/** This question builds on earlier ones that have no answer yet: says so and leads there. */
export function NeedsEarlier({ ids, onGo }: { ids: readonly QuestionId[]; onGo: (position: string) => void }) {
  const { t, lang } = useT();
  return (
    <div className="rounded-[12px] border border-dashed border-line-strong p-4 text-[14px] text-ink-2">
      <p>{t("bootcamp.needsEarlier")}</p>
      <ul className="m-0 mt-2 flex list-none flex-col items-start gap-2 p-0">
        {ids.map((id) => (
          <li key={id}>
            <button type="button" onClick={() => onGo(id)} className={`${buttonClass} py-1.5 text-left`}>
              {t("bootcamp.goTo", { n: numberOfQuestion(id), question: questionOf(id).text[lang] })}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
