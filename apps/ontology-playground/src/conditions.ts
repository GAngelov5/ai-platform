import { addDays } from "./expr.js";
import type { Json } from "./expr.js";
import type { Condition, Where } from "./metamodel.js";

/**
 * Macros in conditions: $today, $today-30d, $today+14d, $user.branches,
 * $user.regions, $user.name. Resolved before a condition is evaluated in
 * memory (derived properties) or compiled to SQL (queries, row rules).
 */
export interface MacroContext {
  today: string;
  user?: { name: string; branches: string[]; regions: string[] };
}

export type Resolved = string | number | boolean | (string | number | boolean)[];

export function resolveMacro(value: string | number | boolean, ctx: MacroContext): Resolved {
  if (typeof value !== "string" || !value.startsWith("$")) return value;
  const day = /^\$today(?:([+-])(\d+)d)?$/.exec(value);
  if (day !== null) {
    const n = Number(day[2] ?? "0");
    return addDays(ctx.today, day[1] === "-" ? -n : n);
  }
  if (value === "$user.branches") return ctx.user?.branches ?? [];
  if (value === "$user.regions") return ctx.user?.regions ?? [];
  if (value === "$user.name") return ctx.user?.name ?? "";
  throw new Error(`непознат макрос ${value}`);
}

export type Op = "eq" | "ne" | "in" | "lt" | "lte" | "gt" | "gte" | "contains" | "exists";
export interface Clause {
  op: Op;
  value: Resolved;
}

export interface ClauseSet {
  clauses: Clause[];
  orMissing: boolean;
}

/** Normalizes a condition to clauses joined by AND, plus the orMissing flag. */
export function clausesOf(cond: Condition, ctx: MacroContext): ClauseSet {
  if (typeof cond !== "object") return { clauses: [{ op: "eq", value: resolveMacro(cond, ctx) }], orMissing: false };
  const clauses: Clause[] = [];
  const ops: Op[] = ["eq", "ne", "in", "lt", "lte", "gt", "gte", "contains", "exists"];
  for (const op of ops) {
    const v = cond[op];
    if (v === undefined) continue;
    if (Array.isArray(v)) clauses.push({ op, value: v.map((x) => { const r = resolveMacro(x, ctx); return Array.isArray(r) ? String(r) : r; }) });
    else clauses.push({ op, value: resolveMacro(v, ctx) });
  }
  return { clauses, orMissing: cond.orMissing === true };
}

function compare(a: Json, b: string | number | boolean): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  const sa = typeof a === "string" || typeof a === "number" || typeof a === "boolean" ? String(a) : "";
  const sb = String(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

function scalar(v: Resolved): string | number | boolean {
  return Array.isArray(v) ? (v[0] ?? "") : v;
}

export function matches(doc: { [k: string]: Json }, where: Where | undefined, ctx: MacroContext): boolean {
  if (where === undefined) return true;
  for (const [prop, cond] of Object.entries(where)) {
    const value = doc[prop];
    const { clauses, orMissing } = clausesOf(cond, ctx);
    const missing = value === undefined || value === null;
    if (missing && orMissing) continue;
    for (const c of clauses) {
      let ok: boolean;
      switch (c.op) {
        case "exists":
          ok = scalar(c.value) === !missing;
          break;
        case "eq":
          ok = !missing && compare(value, scalar(c.value)) === 0;
          break;
        case "ne":
          ok = missing || compare(value, scalar(c.value)) !== 0;
          break;
        case "in":
          ok = !missing && (Array.isArray(c.value) ? c.value : [c.value]).some((x) => compare(value, x) === 0);
          break;
        case "lt":
          ok = !missing && compare(value, scalar(c.value)) < 0;
          break;
        case "lte":
          ok = !missing && compare(value, scalar(c.value)) <= 0;
          break;
        case "gt":
          ok = !missing && compare(value, scalar(c.value)) > 0;
          break;
        case "gte":
          ok = !missing && compare(value, scalar(c.value)) >= 0;
          break;
        case "contains":
          ok = typeof value === "string" && value.toLowerCase().includes(String(scalar(c.value)).toLowerCase());
          break;
        default: {
          const never: never = c.op;
          throw new Error(`unknown operator ${String(never)}`);
        }
      }
      if (!ok) return false;
    }
  }
  return true;
}
