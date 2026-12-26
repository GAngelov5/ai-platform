"use client";

import type { ReactNode } from "react";
import { isQuestionId, numberOfQuestion, questionOf, type BootcampMap, type MapDetail, type MapItem } from "@platform/contracts";
import { useT } from "@platform/ui";
import { buttonClass } from "../meetings/ui";
import { ItemEditor, type EditMap } from "./ItemEditor";
import { useSentence } from "./useSentence";

export function StatusBadge({ status }: { status: MapItem["status"] }) {
  const { t } = useT();
  if (status !== "suggested") return null;
  return <span className="rounded-full border border-dashed border-warn-line bg-warn-bg px-2 py-px text-[11.5px] font-semibold whitespace-nowrap text-warn-ink">? {t("bootcamp.suggested")}</span>;
}

function Part({ title, id, children }: { title: string; /** For moving the focus to its heading. */ id?: string; children: ReactNode }) {
  return (
    <section className="mt-3">
      <h4 id={id} tabIndex={id === undefined ? undefined : -1} className="text-[12.5px] font-semibold text-muted outline-none">{title}</h4>
      {children}
    </section>
  );
}

function Names({ rows }: { rows: readonly MapDetail[] }) {
  return (
    <ul className="m-0 mt-1 flex list-none flex-wrap gap-1.5 p-0">
      {rows.map((r) => (
        <li key={r.id} className="flex items-center gap-1.5 rounded-lg border border-line bg-canvas px-2 py-0.5 text-[13.5px] break-words">
          {r.name} <StatusBadge status={r.status} />
        </li>
      ))}
    </ul>
  );
}

interface DetailsProps {
  item: MapItem;
  map: BootcampMap;
  onSelect: (id: string | undefined) => void;
  onQuestion: (position: string) => void;
  onEdit: EditMap;
}

/** Everything the map knows about one item: its details, its connections and the answers it came from; and what can be changed. */
export function ItemDetails({ item, map, onSelect, onQuestion, onEdit }: DetailsProps) {
  const { t, lang } = useT();
  const sentence = useSentence(map);
  const links = map.links.filter((l) => l.from === item.id || l.to === item.id);
  const { figures } = item;
  const connections = `connections-${item.id}`;
  const editLink = async (op: "confirm" | "disconnect", id: string) => {
    // The button is gone afterwards, so the focus goes to the heading above it.
    if (await onEdit({ op, id })) document.getElementById(connections)?.focus();
  };
  const known = (n: number | null) => (n === null ? "?" : n.toLocaleString(lang));
  return (
    <div className="text-[14px]">
      <p className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
        {t(`bootcamp.kind.${item.kind}`)} <StatusBadge status={item.status} />
      </p>
      {item.people !== null && <p>{t("bootcamp.peopleCount", { n: item.people })}</p>}
      {item.description !== "" && <p className="mt-1 break-words whitespace-pre-wrap">{item.description}</p>}
      {figures !== null && <p className="mt-1">{t("bootcamp.figuresText", { times: known(figures.times), per: t(`bootcamp.per.${figures.per}`).toLocaleLowerCase(lang), minutes: known(figures.minutes), people: known(figures.people) })}</p>}
      {item.marks.length > 0 && (
        <ul className="m-0 mt-1 list-disc pl-5">
          {item.marks.map((m) => (
            <li key={m}>
              {t(`bootcamp.mark.${m}`)}
              {m === "approval" && item.approver !== "" && `: ${item.approver}`}
            </li>
          ))}
        </ul>
      )}
      {item.fields.length > 0 && (
        <Part title={t("bootcamp.fields")}>
          <Names rows={item.fields} />
        </Part>
      )}
      {item.stages.length > 0 && (
        <Part title={t("bootcamp.itemStages")}>
          <Names rows={item.stages} />
        </Part>
      )}
      <Part id={connections} title={t("bootcamp.connections")}>
        {links.length === 0 && <p className="text-muted">{t("bootcamp.noConnections")}</p>}
        <ul className="m-0 mt-1 flex list-none flex-col gap-1 p-0">
          {links.map((l) => {
            const other = map.items.find((i) => i.id === (l.from === item.id ? l.to : l.from));
            return (
              <li key={l.id} className="flex flex-wrap items-center gap-2">
                {other !== undefined && other.id !== item.id ? (
                  <button type="button" onClick={() => onSelect(other.id)} className="cursor-pointer border-0 bg-transparent p-0 py-0.5 text-left text-brand underline underline-offset-2">
                    {sentence(l)}
                  </button>
                ) : (
                  sentence(l)
                )}
                <StatusBadge status={l.status} />
                {l.status === "suggested" && (
                  <button type="button" aria-label={t("bootcamp.edit.keepLink", { sentence: sentence(l) })} onClick={() => void editLink("confirm", l.id)} className={`${buttonClass} !px-2 py-0.5 !text-[13px]`}>
                    {t("bootcamp.edit.keep")}
                  </button>
                )}
                <button type="button" title={t("bootcamp.edit.remove")} aria-label={t("bootcamp.edit.disconnect", { sentence: sentence(l) })} onClick={() => void editLink("disconnect", l.id)} className={`${buttonClass} !px-2 py-0.5 !text-[13px]`}>
                  <span aria-hidden>✕</span>
                </button>
              </li>
            );
          })}
        </ul>
      </Part>
      <Part title={t("bootcamp.cameFrom")}>
        <ul className="m-0 mt-1 flex list-none flex-col items-start gap-1 p-0">
          {item.sources.map((source) =>
            isQuestionId(source) ? (
              <li key={source}>
                <button type="button" onClick={() => onQuestion(source)} className={`${buttonClass} py-1 text-left !text-[13px]`}>
                  {t("bootcamp.goTo", { n: numberOfQuestion(source), question: questionOf(source).text[lang] })}
                </button>
              </li>
            ) : null,
          )}
        </ul>
      </Part>
      <ItemEditor item={item} map={map} onEdit={onEdit} onSelect={onSelect} />
    </div>
  );
}
