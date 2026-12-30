import { useT } from "@platform/ui";
import { buttonClass } from "../meetings/ui";
import type { SaveResult } from "./useBootcamp";

/** What went wrong with a save, and the way on. The typed answer stays on screen. */
export function SaveProblem({ problem, onRetry, onReload }: { problem: Exclude<SaveResult, "saved"> | "empty" | undefined; onRetry?: () => void; onReload: () => void }) {
  const { t } = useT();
  if (problem === undefined) return null;
  return (
    <div role="alert" className="mt-4 flex flex-wrap items-center gap-3 rounded-lg bg-alert-bg px-3 py-2 text-[13.5px] text-alert-ink">
      {problem === "empty" && <span>{t("bootcamp.emptyAnswer")}</span>}
      {problem === "failed" && (
        <>
          <span>{t("bootcamp.saveFailed")}</span>
          {onRetry && (
            <button type="button" onClick={onRetry} className={buttonClass}>
              {t("bootcamp.tryAgain")}
            </button>
          )}
        </>
      )}
      {problem === "conflict" && (
        <>
          <span>{t("bootcamp.conflictText")}</span>
          <button type="button" onClick={onReload} className={buttonClass}>
            {t("bootcamp.loadNewer")}
          </button>
        </>
      )}
    </div>
  );
}
