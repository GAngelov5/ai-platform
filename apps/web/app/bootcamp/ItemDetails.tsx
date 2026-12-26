"use client";

import type { ReactNode } from "react";
import { isQuestionId, numberOfQuestion, questionOf, type BootcampMap, type MapDetail, type MapItem, type MapLink } from "@platform/contracts";
import { useT } from "@platform/ui";
import { buttonClass } from "../meetings/ui";

/** A connection as a sentence; people's own ones also say how many: "One Customer places many Orders". */
export function useSentence(map: BootcampMap) {
  const { t } = useT();
  const name = (id: string) => map.items.find((i) => i.id === id)?.name ?? "";
  return (l: MapLink): string =>
    l.kind === "relation"
      ? t("bootcamp.sentence", { fromCount: t(l.fromMany ? "bootcamp.many" : "bootcamp.one"), from: name(l.from), verb: l.verb, toCount: t(l.toMany ? "bootcamp.manyLower" : "bootcamp.oneLower"), to: name(l.to) })
      : `${name(l.from)} ${l.verb} ${name(l.to)}`;
}

export function StatusBadge({ status }: { status: MapItem["status"] }) {
  const { t } = useT();
  if (status !== "suggested") return null;
  return <span className="rounded-full border border-dashed border-warn-line bg-warn-bg px-2 py-px text-[11.5px] font-semibold whitespace-nowrap text-warn-ink">? {t("bootcamp.suggested")}</span>;
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-3">
      <h4 className="text-[12.5px] font-semibold text-muted">{title}</h4>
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

/** Everything the map knows about one item: its details, its connections and the answers it came from. */
export function ItemDetails({ item, map, onSelect, onQuestion }: { item: MapItem; map: BootcampMap; onSelect: (id: string) => void; onQuestion: (position: string) => void }) {
  const { t, lang } = useT();
  const sentence = useSentence(map);
  const links = map.links.filter((l) => l.from === item.id || l.to === item.id);
  const { figures } = item;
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
      <Part title={t("bootcamp.connections")}>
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
    </div>
  );
}
