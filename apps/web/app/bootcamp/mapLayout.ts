import type { BootcampMap, MapItem, MapKind, MapLink } from "@platform/contracts";

/**
 * Where everything on the map goes. Every kind has its own column, also while it is empty, so
 * nothing jumps sideways as the map grows. The order follows the work: who, does what, with what
 * things, kept where, and what goes wrong.
 */

export const MAP_COLUMNS = ["team", "step", "entity", "system", "problem"] as const satisfies readonly MapKind[];

interface Sizes {
  column: number;
  height: number;
  gap: number;
  margin: number;
  /** How far a link within one column bends out. */
  bend: number;
}
const SPACIOUS: Sizes = { column: 168, height: 64, gap: 84, margin: 16, bend: 40 };
const ROW_GAP = 14;
const HEADER = 34;
/** The spacious drawing may be shrunk to this width; any smaller and its text can't be read. */
const SHRINKS_TO = 1040;
/** Names don't fit in narrower columns than this gives; with less room the drawing scrolls sideways. */
const NARROWEST = 540;
/** The verbs of connections need this much room between the columns. */
const LABEL_GAP = 45;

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
  /** The width it can be shrunk to. */
  minWidth: number;
  /** Whether the verbs fit between the columns; the details have them too. */
  hasLabels: boolean;
  columns: { kind: MapKind; x: number; width: number }[];
  items: PlacedItem[];
  links: PlacedLink[];
}

const widthOf = ({ column, gap, margin, bend }: Sizes) => margin * 2 + MAP_COLUMNS.length * column + (MAP_COLUMNS.length - 1) * gap + bend;

/** All five columns side by side in the room there is, with the text at its normal size. */
function sizesFor(room: number): Sizes {
  if (room >= SHRINKS_TO) return SPACIOUS;
  const width = Math.max(NARROWEST, Math.floor(room));
  // Names need the room first; the gaps get what is left over.
  const gap = Math.round(14 + Math.max(0, width - 640) * 0.15);
  const sizes = { column: 0, height: 72, gap, margin: 8, bend: Math.round(gap * 0.6) };
  return { ...sizes, column: Math.floor((width - widthOf(sizes)) / MAP_COLUMNS.length) };
}

/** The middle of a cubic curve. */
const middle = (a: number, b: number, c: number, d: number) => (a + 3 * b + 3 * c + d) / 8;

function placeLink(link: MapLink, from: PlacedItem, to: PlacedItem, { column, height, gap, bend }: Sizes): PlacedLink {
  let y1 = from.y + from.height / 2;
  let y2 = to.y + to.height / 2;
  let x1 = from.x + from.width;
  let x2 = to.x;
  let bend1 = x1 + gap / 2;
  let bend2 = x2 - gap / 2;
  if (from.x === to.x) {
    // Within a column (or to itself): out on the right and back in.
    x2 = x1;
    bend2 = bend1 = x1 + bend;
    if (from === to) {
      y1 -= height / 4;
      y2 += height / 4;
    }
  } else if (from.x > to.x) {
    x1 = from.x;
    x2 = to.x + to.width;
    bend1 = x1 - gap / 2;
    bend2 = x2 + gap / 2;
  }
  const halfway = { x: middle(x1, bend1, bend2, x2), y: middle(y1, y1, y2, y2) };
  // A link over a whole column has its middle on that column's items; the gaps beside its ends are free.
  const long = Math.abs(from.x - to.x) > column + gap;
  const labels = long ? { from: { x: bend1, y: y1 }, to: { x: bend2, y: y2 } } : { from: halfway, to: halfway };
  return { link, labels, path: `M ${x1} ${y1} C ${bend1} ${y1} ${bend2} ${y2} ${x2} ${y2}` };
}

export function layoutMap(map: BootcampMap, /** The width there is for it. */ room = Infinity): MapLayout {
  const sizes = sizesFor(room);
  const { column, height, gap, margin } = sizes;
  const columns = MAP_COLUMNS.map((kind, i) => ({ kind, x: margin + i * (column + gap), width: column }));
  const items = columns.flatMap(({ kind, x }) =>
    map.items.filter((i) => i.kind === kind).map((item, row): PlacedItem => ({ item, x, y: margin + HEADER + row * (height + ROW_GAP), width: column, height })),
  );
  const byId = new Map(items.map((i) => [i.item.id, i]));
  const links = map.links.flatMap((link) => {
    const from = byId.get(link.from);
    const to = byId.get(link.to);
    return from === undefined || to === undefined ? [] : [placeLink(link, from, to, sizes)];
  });
  const rows = Math.max(1, ...MAP_COLUMNS.map((kind) => map.items.filter((i) => i.kind === kind).length));
  const width = widthOf(sizes);
  return {
    width,
    height: margin * 2 + HEADER + rows * (height + ROW_GAP) - ROW_GAP,
    minWidth: Math.min(width, SHRINKS_TO),
    hasLabels: gap >= LABEL_GAP,
    columns,
    items,
    links,
  };
}
