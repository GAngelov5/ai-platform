/** Run with `node --test` (Node strips the types); the module under test is pure. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ProtocolBody } from "../app/meetings/protocol.ts";
import { movePoint, removePoint } from "../app/meetings/protocolEdits.ts";

const point = (id: string) => ({ id, title: id, summary: "", items: [] });
const task = (id: string, n: number) => ({ id, kind: "task" as const, task: id, owners: [], deadline: "", point: n, origin: "", at: null, done: false });
const question = (id: string, n: string) => ({ id, point: n, question: id, status: "open" as const });

const body = (): ProtocolBody => ({
  meetingType: "",
  date: "",
  time: "",
  participants: [],
  times: { start: "", break: "", end: "" },
  points: [point("a"), point("b"), point("c")],
  tasks: [task("t0", 0), task("t1", 1), task("t2", 2), task("t3", 3)],
  questions: [question("q1", "1"), question("q3", "3"), question("qx", "Бюджет")],
});

void describe("movePoint", () => {
  void it("swaps two points and the tasks and questions follow them", () => {
    const p = movePoint(body(), 0, 1);
    assert.deepEqual(p.points.map((x) => x.id), ["b", "a", "c"]);
    assert.deepEqual(p.tasks.map((x) => [x.id, x.point]), [["t0", 0], ["t1", 2], ["t2", 1], ["t3", 3]]);
    assert.deepEqual(p.questions.map((x) => [x.id, x.point]), [["q1", "2"], ["q3", "3"], ["qx", "Бюджет"]]);
  });

  void it("leaves the protocol as it is when the point can't move further", () => {
    const before = body();
    assert.equal(movePoint(before, 0, -1), before);
    assert.equal(movePoint(before, 2, 1), before);
  });
});

void describe("removePoint", () => {
  void it("drops the point, unlinks what pointed at it, and renumbers the rest", () => {
    const p = removePoint(body(), "a");
    assert.deepEqual(p.points.map((x) => x.id), ["b", "c"]);
    assert.deepEqual(p.tasks.map((x) => [x.id, x.point]), [["t0", 0], ["t1", 0], ["t2", 1], ["t3", 2]]);
    assert.deepEqual(p.questions.map((x) => [x.id, x.point]), [["q1", ""], ["q3", "2"], ["qx", "Бюджет"]]);
  });

  void it("keeps a number that never matched a point", () => {
    const p = removePoint({ ...body(), tasks: [task("t9", 9)] }, "a");
    assert.equal(p.tasks[0]?.point, 9);
  });
});
