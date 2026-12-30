import type { BootcampMap, MapDetail, MapEdit, MapItem, MapLink, ProblemFigures } from "@platform/contracts";

/**
 * A person's edits of the map. The map is calculated from the answers every time and the edits are
 * applied to it in order, so changing an answer doesn't lose them. An edit whose item is gone does
 * nothing until the item is back.
 */

export const MAX_MAP_ITEMS = 300;
export const MAX_MAP_LINKS = 1000;
export const MAX_MAP_EDITS = 1000;

export const itemIdOf = (e: Extract<MapEdit, { op: "add" }>) => `${e.kind}:${e.id}`;
export const linkIdOf = (e: Extract<MapEdit, { op: "connect" }>) => `relation/${e.id}`;

export const blankItem = (item: Pick<MapItem, "id" | "kind" | "name" | "status" | "sources">): MapItem => ({
  ...item,
  fields: [],
  stages: [],
  systemId: null,
  teamId: null,
  people: null,
  description: "",
  figures: null,
  marks: [],
  approver: "",
  merged: [],
});

const lower = (v: string) => v.toLocaleLowerCase();
const together = (a: readonly string[], b: readonly string[]) => [...new Set([...a, ...b])];
/** Both lists, without a name twice. */
const namesTogether = (a: readonly MapDetail[], b: readonly MapDetail[]) => [...a, ...b.filter((x) => !a.some((y) => lower(y.name) === lower(x.name)))];

/** `into` keeps its name; everything else of the two is combined, its own first. */
const combined = (into: MapItem, from: MapItem): MapItem => ({
  ...into,
  status: "confirmed",
  sources: together(into.sources, from.sources),
  fields: namesTogether(into.fields, from.fields),
  stages: namesTogether(into.stages, from.stages),
  people: into.people ?? from.people,
  description: into.description === "" ? from.description : into.description,
  figures: into.figures ?? from.figures,
  marks: [...new Set([...into.marks, ...from.marks])],
  approver: into.approver === "" ? from.approver : into.approver,
  merged: [...into.merged, from.id, ...from.merged],
});

/** The links with `from` replaced by `into`, without the ones that then say nothing new. */
function relinked(links: readonly MapLink[], from: string, into: string): MapLink[] {
  const kept = new Map<string, MapLink>();
  for (const link of links) {
    const moved = { ...link, from: link.from === from ? into : link.from, to: link.to === from ? into : link.to };
    const between = moved.from === moved.to && link.from !== link.to;
    if (between) continue;
    const key = JSON.stringify([moved.from, moved.to, lower(moved.verb)]);
    const same = kept.get(key);
    kept.set(key, same === undefined ? moved : { ...same, sources: together(same.sources, moved.sources) });
  }
  return [...kept.values()];
}

/** What question 21 says about a problem; undefined when nothing. */
export type FiguresOf = (problemId: string) => ProblemFigures | undefined;

function addedItem(e: Extract<MapEdit, { op: "add" }>, figuresOf: FiguresOf): MapItem {
  const item = blankItem({ id: itemIdOf(e), kind: e.kind, name: e.name, status: "confirmed", sources: [] });
  const figures = e.kind === "problem" ? figuresOf(e.id) : undefined;
  return figures === undefined ? item : { ...item, figures, sources: ["q21"] };
}

function applyEdit({ items, links }: BootcampMap, e: MapEdit, figuresOf: FiguresOf): BootcampMap {
  const has = (id: string) => items.some((i) => i.id === id);
  switch (e.op) {
    case "add":
      return has(itemIdOf(e)) ? { items, links } : { items: [...items, addedItem(e, figuresOf)], links };
    case "rename":
      return { items: items.map((i) => (i.id === e.id ? { ...i, name: e.name, status: "confirmed" } : i)), links };
    case "confirm":
      return { items: items.map((i) => (i.id === e.id ? { ...i, status: "confirmed" } : i)), links: links.map((l) => (l.id === e.id ? { ...l, status: "confirmed" } : l)) };
    case "delete":
      return { items: items.filter((i) => i.id !== e.id), links: links.filter((l) => l.from !== e.id && l.to !== e.id) };
    case "disconnect":
      return { items, links: links.filter((l) => l.id !== e.id) };
    case "connect": {
      const { op: _, ...link } = e;
      return has(e.from) && has(e.to) ? { items, links: [...links, { ...link, id: linkIdOf(e), kind: "relation", status: "confirmed", sources: [] }] } : { items, links };
    }
    case "merge": {
      const from = items.find((i) => i.id === e.id);
      if (from === undefined || !has(e.into)) return { items, links };
      return { items: items.filter((i) => i.id !== e.id).map((i) => (i.id === e.into ? combined(i, from) : i)), links: relinked(links, e.id, e.into) };
    }
  }
}

export const withEdits = (map: BootcampMap, edits: readonly MapEdit[], figuresOf: FiguresOf): BootcampMap => edits.reduce((before, e) => applyEdit(before, e, figuresOf), map);

/** Whether an edit makes sense on the map a person sees. */
export function fits({ items, links }: BootcampMap, e: MapEdit): boolean {
  const item = (id: string) => items.find((i) => i.id === id);
  const isLink = (id: string) => links.some((l) => l.id === id);
  switch (e.op) {
    case "add":
      return item(itemIdOf(e)) === undefined;
    case "rename":
    case "delete":
      return item(e.id) !== undefined;
    case "confirm":
      return item(e.id) !== undefined || isLink(e.id);
    case "disconnect":
      return isLink(e.id);
    case "connect":
      return item(e.from) !== undefined && item(e.to) !== undefined && !isLink(linkIdOf(e));
    case "merge":
      return e.id !== e.into && item(e.id) !== undefined && item(e.id)?.kind === item(e.into)?.kind;
  }
}

/** Whether an edit is about this item. */
export const touches = (e: MapEdit, id: string): boolean => {
  if (e.op === "add") return itemIdOf(e) === id;
  if (e.op === "connect") return e.from === id || e.to === id;
  return e.id === id || (e.op === "merge" && e.into === id);
};

/** The edits with one more, leaving out earlier ones it makes pointless. */
export function withEdit(edits: MapEdit[], next: MapEdit): MapEdit[] {
  if (next.op === "rename") return [...edits.filter((e) => e.op !== "rename" || e.id !== next.id), next];
  if (next.op === "confirm") return edits.some((e) => e.op === "confirm" && e.id === next.id) ? edits : [...edits, next];
  if (next.op === "disconnect" && edits.some((e) => e.op === "connect" && linkIdOf(e) === next.id)) return edits.filter((e) => e.op === "connect" ? linkIdOf(e) !== next.id : e.op !== "confirm" || e.id !== next.id);
  if (next.op === "delete") {
    const added = edits.some((e) => e.op === "add" && itemIdOf(e) === next.id);
    const merged = edits.some((e) => e.op === "merge" && touches(e, next.id));
    if (added && !merged) return edits.filter((e) => !touches(e, next.id));
  }
  return [...edits, next];
}
