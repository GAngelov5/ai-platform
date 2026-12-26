import assert from "node:assert/strict";
import { test } from "node:test";
import type { MapItem, MapKind, MapLink } from "@platform/contracts";
import { layoutMap, type PlacedItem } from "../app/bootcamp/mapLayout.ts";

const KINDS: readonly MapKind[] = ["entity", "team", "system", "step", "problem"];

const item = (kind: MapKind, id: string): MapItem => ({
  id: `${kind}:${id}`,
  kind,
  name: id,
  status: "answered",
  sources: [],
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
const link = (from: string, to: string): MapLink => ({ id: `${from}/${to}`, kind: "relation", from, to, verb: "has", fromMany: false, toMany: true, status: "answered", sources: [] });

const placed = (items: readonly PlacedItem[], id: string): PlacedItem => {
  const found = items.find((i) => i.item.id === id);
  assert.ok(found, `${id} is on the map`);
  return found;
};
const overlap = (a: PlacedItem, b: PlacedItem) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

void test("an empty map has its columns and a size, and nothing in them", () => {
  const map = layoutMap({ items: [], links: [] });
  assert.equal(map.items.length, 0);
  assert.equal(map.columns.length, KINDS.length);
  assert.ok(map.width > 0 && map.height > 0);
});

void test("one item lies inside the map", () => {
  const map = layoutMap({ items: [item("entity", "order")], links: [] });
  const [only] = map.items;
  assert.ok(only);
  assert.ok(only.x >= 0 && only.y >= 0 && only.x + only.width <= map.width && only.y + only.height <= map.height);
});

void test("60 items don't overlap", () => {
  const items = Array.from({ length: 60 }, (_, i) => item(KINDS[i % 3] ?? "entity", String(i)));
  const map = layoutMap({ items, links: [] });
  assert.equal(map.items.length, 60);
  for (const [i, a] of map.items.entries()) {
    for (const b of map.items.slice(i + 1)) assert.ok(!overlap(a, b), `${a.item.id} and ${b.item.id} overlap`);
    assert.ok(a.y + a.height <= map.height);
  }
});

void test("an item keeps its column when others are added", () => {
  const before = layoutMap({ items: [item("entity", "order")], links: [] });
  const after = layoutMap({ items: [...KINDS.map((k) => item(k, "new")), item("entity", "order")], links: [] });
  assert.equal(placed(after.items, "entity:order").x, placed(before.items, "entity:order").x);
});

void test("with less room the columns get narrower, so all five are in sight", () => {
  const items = KINDS.flatMap((k) => [item(k, "a"), item(k, "b")]);
  for (const room of [560, 596, 700, 960, 1039]) {
    const map = layoutMap({ items, links: [link("problem:a", "problem:b")] }, room);
    assert.ok(map.width <= room, `${map.width} fits in ${room}`);
    for (const [i, a] of map.items.entries()) {
      assert.ok(a.width >= 90 && a.x >= 0 && a.x + a.width <= room, `${a.item.id} in ${room}`);
      for (const b of map.items.slice(i + 1)) assert.ok(!overlap(a, b));
    }
  }
});

void test("on a phone the columns stay wide enough to read, and with much room nothing changes", () => {
  const map = { items: [item("entity", "a")], links: [] };
  assert.ok(layoutMap(map, 320).width > 320);
  assert.deepEqual(layoutMap(map, 1300), layoutMap(map));
});

void test("links in a circle, to itself and within a column are all drawn", () => {
  const items = [item("entity", "a"), item("entity", "b"), item("system", "c")];
  const map = layoutMap({ items, links: [link("entity:a", "entity:b"), link("entity:b", "system:c"), link("system:c", "entity:a"), link("entity:a", "entity:a")] });
  assert.equal(map.links.length, 4);
  for (const l of map.links) {
    assert.match(l.path, /^M [\d.-]+ [\d.-]+ C /);
    assert.ok(!l.path.includes("NaN"));
  }
});

void test("the middle of a label is never on an item", () => {
  const items = KINDS.flatMap((k) => [item(k, "a"), item(k, "b")]);
  const map = layoutMap({ items, links: items.flatMap((a) => items.map((b) => link(a.id, b.id))) });
  for (const { link: l, labels } of map.links) {
    for (const { x, y } of [labels.from, labels.to]) {
      assert.ok(x >= 0 && x <= map.width && y >= 0 && y <= map.height);
      assert.ok(!map.items.some((i) => x > i.x && x < i.x + i.width && y > i.y && y < i.y + i.height), `${l.id} has its label on an item`);
    }
  }
});

void test("a link to something that isn't on the map is left out", () => {
  assert.equal(layoutMap({ items: [item("entity", "a")], links: [link("entity:a", "entity:gone")] }).links.length, 0);
});
