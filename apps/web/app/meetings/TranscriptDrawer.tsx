"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { useT } from "@platform/ui";

/**
 * A panel from the right over the meeting page, for the transcript: the protocol stays readable on
 * the left. Esc, ✕ or a click outside closes it; focus goes back to whatever opened it. Never printed.
 */
export function TranscriptDrawer({ title, subtitle, onClose, children }: { title: string; subtitle?: string; onClose: () => void; children: ReactNode }) {
  const { t } = useT();
  const panel = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const opener = document.querySelector<HTMLElement>(":focus");
    closeButton.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close.current();
        return;
      }
      // Keep Tab inside the drawer while it is open.
      const root = panel.current;
      if (e.key !== "Tab" || root === null) return;
      const focusable = [...root.querySelectorAll<HTMLElement>("a[href],button:not([disabled]),input:not([disabled]),audio[controls],[tabindex]:not([tabindex='-1'])")];
      const first = focusable.at(0);
      const last = focusable.at(-1);
      if (first === undefined || last === undefined) return;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  return (
    <div className="fixed inset-0 z-40 print:hidden">
      <div className="absolute inset-0 bg-black/20" onClick={onClose} aria-hidden />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="transcript-drawer-title"
        className="absolute inset-y-0 right-0 flex w-[min(640px,100vw)] flex-col border-l border-line bg-surface shadow-xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-3">
          <div className="min-w-0">
            <h2 id="transcript-drawer-title" className="m-0 text-[17px] font-bold">
              {title}
            </h2>
            {subtitle && <p className="m-0 truncate text-[13px] text-muted">{subtitle}</p>}
          </div>
          <button
            ref={closeButton}
            type="button"
            onClick={onClose}
            aria-label={t("meetings.drawer.close")}
            title={t("meetings.drawer.close")}
            className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border border-line-strong bg-surface text-ink hover:bg-panel"
          >
            ✕
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
      </div>
    </div>
  );
}
