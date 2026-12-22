/**
 * Changes to a protocol's points that keep its references right. Tasks name their point by number
 * (1-based) and questions often do ("2"), so moving or removing a point renumbers them. Pure and
 * React-free, so `node --test` can run it.
 */

import type { ProtocolBody } from "./protocol";

/** The protocol with its points in a new order (or some removed); references to a removed point are cleared. */
function withPoints(p: ProtocolBody, points: ProtocolBody["points"]): ProtocolBody {
  const numberOf = new Map(points.map((pt, i) => [pt.id, i + 1]));
  /** A number that never matched a point is left as the model wrote it. */
  const renumber = (n: number) => {
    const old = p.points.at(n - 1);
    return n < 1 || old === undefined ? n : (numberOf.get(old.id) ?? 0);
  };
  return {
    ...p,
    points,
    tasks: p.tasks.map((task) => ({ ...task, point: renumber(task.point) })),
    questions: p.questions.map((q) => {
      if (!/^\d+$/.test(q.point.trim())) return q;
      const n = renumber(Number(q.point));
      return { ...q, point: n === 0 ? "" : String(n) };
    }),
  };
}

/** Moves the point at `from` one place up (-1) or down (+1); unchanged at either end. */
export function movePoint(p: ProtocolBody, from: number, by: -1 | 1): ProtocolBody {
  const to = from + by;
  const a = p.points.at(from);
  const b = p.points.at(to);
  if (from < 0 || to < 0 || to >= p.points.length || a === undefined || b === undefined) return p;
  const points = [...p.points];
  points[from] = b;
  points[to] = a;
  return withPoints(p, points);
}

/** Removes a point; tasks and questions about it no longer name a point. */
export const removePoint = (p: ProtocolBody, pointId: string): ProtocolBody =>
  withPoints(
    p,
    p.points.filter((pt) => pt.id !== pointId),
  );
