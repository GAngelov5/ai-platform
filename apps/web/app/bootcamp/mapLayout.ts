import type { BootcampMap, MapItem, MapKind, MapLink } from "@platform/contracts";

/**
 * Where everything on the map goes. Every kind has its own column, also while it is empty, so
 * nothing jumps sideways as the map grows. The order follows the work: who, does what, with what
 * things, kept where, and what goes wrong.
 */

export const MAP_COLUMNS = ["team", "step", "entity", "system", "problem"] as const satisfies readonly MapKind[];

const WIDTH = 168;
const HEIGHT = 64;
const COLUMN_GAP = 84;
const ROW_GAP = 14;
const MARGIN = 16;
const HEADER = 34;
/** How far a link within one column bends out. */
const BEND = 40;

export interface PlacedItem {
  item: MapItem;
  x: number;
  y: number;
  width: number;
  height: number;
}
interface Point {
  x: number;
  y: number;
}
export interface PlacedLink {
  link: MapLink;
  path: string;
  /** Where the verb can stand without covering an item, seen from the item at the other end. */
  labels: { from: Point; to: Point };
}
export interface MapLayout {
  width: number;
  height: number;
  columns: { kind: MapKind; x: number; width: number }[];
  items: PlacedItem[];
  links: PlacedLink[];
}

/** The middle of a cubic curve. */
const middle = (a: number, b: number, c: number, d: number) => (a + 3 * b + 3 * c + d) / 8;

function placeLink(link: MapLink, from: PlacedItem, to: PlacedItem): PlacedLink {
  let y1 = from.y + from.height / 2;
  let y2 = to.y + to.height / 2;
  let x1 = from.x + from.width;
  let x2 = to.x;
  let bend1 = x1 + COLUMN_GAP / 2;
  let bend2 = x2 - COLUMN_GAP / 2;
  if (from.x === to.x) {
    // Within a column (or to itself): out on the right and back in.
    x2 = x1;
    bend2 = bend1 = x1 + BEND;
    if (from === to) {
      y1 -= HEIGHT / 4;
      y2 += HEIGHT / 4;
    }
  } else if (from.x > to.x) {
    x1 = from.x;
    x2 = to.x + to.width;
    bend1 = x1 - COLUMN_GAP / 2;
    bend2 = x2 + COLUMN_GAP / 2;
  }
  const halfway = { x: middle(x1, bend1, bend2, x2), y: middle(y1, y1, y2, y2) };
  // A link over a whole column has its middle on that column's items; the gaps beside its ends are free.
  const long = Math.abs(from.x - to.x) > WIDTH + COLUMN_GAP;
  const labels = long ? { from: { x: bend1, y: y1 }, to: { x: bend2, y: y2 } } : { from: halfway, to: halfway };
  return { link, labels, path: `M ${x1} ${y1} C ${bend1} ${y1} ${bend2} ${y2} ${x2} ${y2}` };
}

export function layoutMap(map: BootcampMap): MapLayout {
  const columns = MAP_COLUMNS.map((kind, i) => ({ kind, x: MARGIN + i * (WIDTH + COLUMN_GAP), width: WIDTH }));
  const items = columns.flatMap(({ kind, x }) =>
    map.items.filter((i) => i.kind === kind).map((item, row): PlacedItem => ({ item, x, y: MARGIN + HEADER + row * (HEIGHT + ROW_GAP), width: WIDTH, height: HEIGHT })),
  );
  const byId = new Map(items.map((i) => [i.item.id, i]));
  const links = map.links.flatMap((link) => {
    const from = byId.get(link.from);
    const to = byId.get(link.to);
    return from === undefined || to === undefined ? [] : [placeLink(link, from, to)];
  });
  const rows = Math.max(1, ...MAP_COLUMNS.map((kind) => map.items.filter((i) => i.kind === kind).length));
  return {
    width: MARGIN * 2 + MAP_COLUMNS.length * WIDTH + (MAP_COLUMNS.length - 1) * COLUMN_GAP + BEND,
    height: MARGIN * 2 + HEADER + rows * (HEIGHT + ROW_GAP) - ROW_GAP,
    columns,
    items,
    links,
  };
}
