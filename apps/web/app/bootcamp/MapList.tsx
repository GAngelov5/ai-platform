"use client";

import type { ReactNode } from "react";
import type { BootcampMap, MapItem } from "@platform/contracts";
import { useT } from "@platform/ui";
import { StatusBadge } from "./ItemDetails";
import { MAP_COLUMNS } from "./mapLayout";

/** The same map as a list; an item opens in place, so it works well with the keyboard and a screen reader. */
export function MapList({ map, selected, onSelect, details }: { map: BootcampMap; selected: string | undefined; onSelect: (id: string | undefined) => void; details: (item: MapItem) => ReactNode }) {
  const { t } = useT();
  return (
    <div className="flex flex-col gap-4">
      {MAP_COLUMNS.map((kind) => {
        const items = map.items.filter((i) => i.kind === kind);
        if (items.length === 0) return null;
        return (
          <section key={kind}>
            <h3 className="mb-1.5 text-[13px] font-bold text-ink-2">{t(`bootcamp.kinds.${kind}`)}</h3>
            <ul aria-label={t(`bootcamp.kinds.${kind}`)} className="m-0 flex list-none flex-col gap-1 p-0">
              {items.map((item) => {
                const open = item.id === selected;
                return (
                  <li key={item.id} className={`rounded-[10px] border bg-surface ${open ? "border-brand" : item.status === "suggested" ? "border-dashed border-warn-line" : "border-line"}`}>
                    <button
                      type="button"
                      id={`list-${item.id}`}
                      aria-expanded={open}
                      onClick={() => onSelect(open ? undefined : item.id)}
                      className="flex min-h-10 w-full cursor-pointer items-center gap-2 border-0 bg-transparent px-3 text-left font-semibold"
                    >
                      <span className="min-w-0 flex-1 break-words">{item.name}</span>
                      <StatusBadge status={item.status} />
                      <span aria-hidden className="text-muted">
                        {open ? "−" : "+"}
                      </span>
                    </button>
                    {open && <div className="px-3 pb-3">{details(item)}</div>}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
