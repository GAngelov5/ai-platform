"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { BootcampMap, MapItem } from "@platform/contracts";
import { useT } from "@platform/ui";
import { buttonClass } from "../meetings/ui";
import { ItemDetails } from "./ItemDetails";
import { MapList } from "./MapList";
import { layoutMap, type PlacedItem } from "./mapLayout";

/** The business map as a drawing or a list, with the details of the item selected in it. */
export function MapView({ map, onQuestion, wide, initial }: { map: BootcampMap; /** The item selected when it opens. */ initial?: string; onQuestion: (position: string) => void; /** Room for the details beside the drawing. */ wide?: boolean }) {
  const { t } = useT();
  const [view, setView] = useState<"map" | "list">("map");
  const [selected, setSelected] = useState(initial);
  const item = map.items.find((i) => i.id === selected);
  const details = (of: MapItem) => <ItemDetails item={of} map={map} onSelect={setSelected} onQuestion={onQuestion} />;
  return (
    <section aria-label={t("bootcamp.map")} className="rounded-[16px] border border-line bg-surface p-4">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="text-[16px] font-bold">{t("bootcamp.map")}</h2>
        <p role="status" className="text-[13px] text-muted">
          {t("bootcamp.mapCount", { items: map.items.length, links: map.links.length })}
        </p>
        <div role="group" aria-label={t("bootcamp.mapView")} className="ml-auto flex gap-1">
          {(["map", "list"] as const).map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={`${buttonClass} ${view === v ? "!border-brand !bg-brand-soft !text-brand" : ""}`}>
              {t(`bootcamp.view.${v}`)}
            </button>
          ))}
        </div>
      </div>
      {map.items.length === 0 && <p className="py-8 text-center text-muted">{t("bootcamp.mapEmpty")}</p>}
      {map.items.length > 0 && view === "list" && <MapList map={map} selected={selected} onSelect={setSelected} details={details} />}
      {map.items.length > 0 && view === "map" && (
        <div className={wide ? "grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]" : "flex flex-col gap-4"}>
          <Drawing map={map} selected={item?.id} onSelect={setSelected} />
          {item === undefined ? (
            <p className="text-[13.5px] text-muted">{t("bootcamp.selectHint")}</p>
          ) : (
            <SelectedItem key={item.id} item={item} onClose={() => setSelected(undefined)}>
              {details(item)}
            </SelectedItem>
          )}
        </div>
      )}
    </section>
  );
}

/** The details beside the drawing. They take the focus, and give it back to the item when closed. */
function SelectedItem({ item, onClose, children }: { item: MapItem; onClose: () => void; children: React.ReactNode }) {
  const { t } = useT();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  const close = () => {
    document.getElementById(`map-${item.id}`)?.focus();
    onClose();
  };
  return (
    <aside aria-label={t("bootcamp.details")} onKeyDown={(e) => e.key === "Escape" && close()} className="self-start rounded-[12px] border border-line bg-canvas p-3.5">
      <div className="flex items-start gap-2">
        <h3 ref={heading} tabIndex={-1} className="min-w-0 flex-1 text-[16px] font-bold break-words outline-none">
          {item.name}
        </h3>
        <button type="button" onClick={close} aria-label={t("bootcamp.closeDetails")} className={`${buttonClass} min-w-9 px-2`}>
          ✕
        </button>
      </div>
      {children}
    </aside>
  );
}

function Drawing({ map, selected, onSelect }: { map: BootcampMap; selected: string | undefined; onSelect: (id: string) => void }) {
  const { t } = useT();
  const layout = useMemo(() => layoutMap(map), [map]);
  const near = new Set(map.links.flatMap((l) => (l.from === selected || l.to === selected ? [l.from, l.to] : [])));
  const active = layout.links.filter(({ link }) => link.from === selected || link.to === selected);
  return (
    <div className="max-h-[70vh] w-full self-start overflow-auto rounded-[12px] border border-line bg-canvas">
      <svg viewBox={`0 0 ${layout.width} ${layout.height}`} width={layout.width} height={layout.height} className="block h-auto w-full min-w-[1040px]">
        {layout.columns.map((c) => (
          <text key={c.kind} x={c.x} y={34} className="fill-muted text-[13px] font-bold">
            {t(`bootcamp.kinds.${c.kind}`)}
          </text>
        ))}
        <g aria-hidden fill="none">
          {layout.links.map(({ link, path }) => {
            const on = link.from === selected || link.to === selected;
            return <path key={link.id} d={path} strokeDasharray={link.status === "suggested" ? "5 4" : undefined} className={on ? "stroke-brand" : "stroke-line-strong"} strokeWidth={on ? 2.5 : 1.5} opacity={selected === undefined || on ? 1 : 0.5} />;
          })}
        </g>
        {layout.items.map((placed) => (
          <Node key={placed.item.id} placed={placed} selected={placed.item.id === selected} faded={selected !== undefined && placed.item.id !== selected && !near.has(placed.item.id)} onSelect={onSelect} />
        ))}
        <g aria-hidden className="pointer-events-none">
          {active.map(({ link, labels }) => {
            const { x, y } = link.from === selected ? labels.to : labels.from;
            return (
              <text key={link.id} x={x} y={y + 4} textAnchor="middle" strokeWidth={5} paintOrder="stroke" className="fill-brand stroke-canvas text-[12.5px] font-bold">
                {link.verb}
              </text>
            );
          })}
        </g>
      </svg>
    </div>
  );
}

function Node({ placed: { item, ...box }, selected, faded, onSelect }: { placed: PlacedItem; selected: boolean; faded: boolean; onSelect: (id: string) => void }) {
  const { t } = useT();
  const suggested = item.status === "suggested";
  const [mark] = item.marks;
  const note = suggested ? `? ${t("bootcamp.suggested")}` : mark !== undefined ? t(`bootcamp.markShort.${mark}`) : item.stages.length > 0 ? item.stages.map((s) => s.name).join(" → ") : item.fields.map((f) => f.name).join(", ");
  const look = selected ? "border-2 border-brand bg-brand-soft" : suggested ? "border-2 border-dashed border-warn-line bg-warn-bg" : item.kind === "problem" ? "border border-alert-line bg-alert-bg" : "border border-line-strong bg-surface";
  return (
    <foreignObject {...box}>
      <button
        type="button"
        id={`map-${item.id}`}
        title={item.name}
        aria-pressed={selected}
        onClick={() => onSelect(item.id)}
        className={`flex h-full w-full cursor-pointer flex-col justify-center overflow-hidden rounded-[10px] px-2.5 text-left text-ink hover:border-brand focus-visible:-outline-offset-2 ${look} ${faded ? "opacity-60" : ""}`}
      >
        <span className="line-clamp-2 text-[13.5px] leading-tight font-semibold break-words">{item.name}</span>
        {note !== "" && <span className={`mt-0.5 truncate text-[11.5px] ${suggested ? "font-semibold text-warn-ink" : "text-muted"}`}>{note}</span>}
      </button>
    </foreignObject>
  );
}
