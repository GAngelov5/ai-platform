"use client";

import { useEffect, useRef, useState } from "react";
import { useT } from "@platform/ui";
import { buttonClass } from "./ui";

export interface MenuItem {
  key: string;
  label: string;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
}

/** The ⋯ menu in the meeting's header: the rarer, heavier actions (write again, transcribe again, delete). */
export function MeetingMenu({ items }: { items: MenuItem[] }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const el = root.current;
    el?.querySelector<HTMLButtonElement>("[role=menuitem]:not([disabled])")?.focus();
    const onDoc = (e: MouseEvent) => {
      if (el !== null && !e.composedPath().includes(el)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        toggle.current?.focus();
        return;
      }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const all = [...(el?.querySelectorAll<HTMLButtonElement>("[role=menuitem]:not([disabled])") ?? [])];
      const active = el?.querySelector<HTMLButtonElement>("[role=menuitem]:focus");
      const i = active ? all.indexOf(active) : -1;
      all.at((i + (e.key === "ArrowDown" ? 1 : -1)) % all.length)?.focus();
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (items.length === 0) return null;
  return (
    <div ref={root} className="relative">
      <button
        ref={toggle}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("meetings.more")}
        title={t("meetings.more")}
        onClick={() => setOpen((o) => !o)}
        className={`${buttonClass} min-h-10 px-3 text-[18px] leading-none`}
      >
        ⋯
      </button>
      {open && (
        <div role="menu" aria-label={t("meetings.more")} className="absolute right-0 z-30 mt-1 flex min-w-[220px] flex-col rounded-xl border border-line bg-surface p-1 shadow-lg">
          {items.map((item) => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
              className={`min-h-9 cursor-pointer rounded-lg border-0 bg-transparent px-3 text-left text-sm font-semibold hover:bg-panel disabled:cursor-default disabled:opacity-50 ${item.danger ? "text-danger" : "text-ink"}`}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
