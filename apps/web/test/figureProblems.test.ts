import assert from "node:assert/strict";
import { test } from "node:test";
import type { MapItem } from "@platform/contracts";
import { figureProblems } from "../app/bootcamp/figureProblems.ts";

const item = (id: string, more: Partial<MapItem> = {}): MapItem => ({
  id,
  kind: "problem",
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
  ...more,
});
const row = (problemId: string) => ({ problemId, times: 1, per: "week" as const, minutes: 1, people: 1 });

void test("figures are asked for every problem the plan counts, also one added on the map", () => {
  const items = [item("problem:a", { name: "Late" }), item("problem:zz", { name: "Added", status: "confirmed" }), item("problem:s-1", { status: "suggested" }), item("team:t", { kind: "team" })];
  assert.deepEqual(figureProblems({ items, links: [] }, []), [{ id: "a", name: "Late" }, { id: "zz", name: "Added" }]);
});

void test("a merged problem is asked once, and keeps the figures it has", () => {
  const map = { items: [item("problem:zz", { merged: ["problem:a", "problem:b"] })], links: [] };
  assert.deepEqual(figureProblems(map, []).map((p) => p.id), ["zz"]);
  assert.deepEqual(figureProblems(map, [row("b")]).map((p) => p.id), ["b"]);
  assert.deepEqual(figureProblems(map, [row("b"), row("zz")]).map((p) => p.id), ["zz"]);
});
