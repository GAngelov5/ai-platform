/**
 * The mapping expression language (M8): field access, a library of parse
 * functions, coalesce and string operations. Side-effect free; no arbitrary
 * code. Used in mappings (source → object) and bindings (action → connector).
 *
 *   excelSerialToDate(fields["Дата"])      splitRep(fields["Име"]).branch
 *   coalesce(fields.phone, "")             sourceKeyOf(params.organization, "sap", "customer")
 */

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

type Node =
  | { k: "lit"; v: Json }
  | { k: "var"; name: string }
  | { k: "member"; obj: Node; prop: string }
  | { k: "index"; obj: Node; idx: Node }
  | { k: "call"; fn: string; args: Node[] };

type Token = { t: "id" | "str" | "num" | "p"; v: string; at: number };

export class ExprError extends Error {
  constructor(message: string, readonly source: string) {
    super(`${message} in: ${source}`);
    this.name = "ExprError";
  }
}

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src.charAt(i);
    if (/\s/.test(c)) {
      i++;
    } else if (/[A-Za-z_$]/.test(c)) {
      const m = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(src.slice(i));
      const v = m?.[0] ?? c;
      out.push({ t: "id", v, at: i });
      i += v.length;
    } else if (/[0-9-]/.test(c) && /^-?[0-9]/.test(src.slice(i))) {
      const m = /^-?[0-9]+(\.[0-9]+)?/.exec(src.slice(i));
      const v = m?.[0] ?? c;
      out.push({ t: "num", v, at: i });
      i += v.length;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      let s = "";
      while (j < src.length && src.charAt(j) !== c) {
        if (src.charAt(j) === "\\" && j + 1 < src.length) j++;
        s += src.charAt(j);
        j++;
      }
      if (j >= src.length) throw new ExprError("unterminated string", src);
      out.push({ t: "str", v: s, at: i });
      i = j + 1;
    } else if ("().[],".includes(c)) {
      out.push({ t: "p", v: c, at: i });
      i++;
    } else {
      throw new ExprError(`неочакван символ „${c}“`, src);
    }
  }
  return out;
}

const cache = new Map<string, Node>();

export function parseExpr(src: string): Node {
  const cached = cache.get(src);
  if (cached !== undefined) return cached;
  const toks = tokenize(src);
  let pos = 0;
  const peek = () => toks[pos];
  const expect = (v: string) => {
    const t = toks[pos];
    if (t?.t !== "p" || t.v !== v) throw new ExprError(`expected "${v}"`, src);
    pos++;
  };
  const primary = (): Node => {
    const t = toks[pos++];
    if (t === undefined) throw new ExprError("unexpected end", src);
    if (t.t === "str") return { k: "lit", v: t.v };
    if (t.t === "num") return { k: "lit", v: Number(t.v) };
    if (t.t === "id") {
      if (t.v === "null") return { k: "lit", v: null };
      if (t.v === "true" || t.v === "false") return { k: "lit", v: t.v === "true" };
      const next = peek();
      if (next?.t === "p" && next.v === "(") {
        pos++;
        const args: Node[] = [];
        const close = peek();
        if (close?.t === "p" && close.v === ")") pos++;
        else {
          for (;;) {
            args.push(expr());
            const sep = toks[pos++];
            if (sep?.t === "p" && sep.v === ")") break;
            if (sep?.t !== "p" || sep.v !== ",") throw new ExprError('expected "," or ")"', src);
          }
        }
        if (!FUNCTIONS.has(t.v)) throw new ExprError(`непозната функция ${t.v}()`, src);
        return { k: "call", fn: t.v, args };
      }
      return { k: "var", name: t.v };
    }
    throw new ExprError(`unexpected "${t.v}"`, src);
  };
  const expr = (): Node => {
    let node = primary();
    for (;;) {
      const t = peek();
      if (t?.t === "p" && t.v === ".") {
        pos++;
        const name = toks[pos++];
        if (name?.t !== "id") throw new ExprError("expected a name after .", src);
        node = { k: "member", obj: node, prop: name.v };
      } else if (t?.t === "p" && t.v === "[") {
        pos++;
        const idx = expr();
        expect("]");
        node = { k: "index", obj: node, idx };
      } else return node;
    }
  };
  const node = expr();
  if (pos !== toks.length) throw new ExprError("unexpected trailing input", src);
  cache.set(src, node);
  return node;
}

export interface ObjectRef {
  pk: string;
  type: string;
  doc: { [key: string]: Json };
  sourceKeys: { source: string; entity: string; key: string }[];
}

export interface EvalContext {
  vars: Map<string, Json>;
  valueMaps: { [map: string]: { [from: string]: string } };
  today: string;
  /** Objects referenced by action parameters, for prop() and sourceKeyOf() in bindings. */
  objects?: Map<string, ObjectRef>;
}

export function evaluate(src: string, ctx: EvalContext): Json {
  return run(parseExpr(src), ctx, src);
}

function run(node: Node, ctx: EvalContext, src: string): Json {
  switch (node.k) {
    case "lit":
      return node.v;
    case "var": {
      const v = ctx.vars.get(node.name);
      if (v === undefined) throw new ExprError(`непознато име ${node.name}`, src);
      return v;
    }
    case "member":
    case "index": {
      const obj = run(node.obj, ctx, src);
      const key = node.k === "member" ? node.prop : run(node.idx, ctx, src);
      if (obj === null) return null;
      if (Array.isArray(obj) && typeof key === "number") return obj[key] ?? null;
      if (typeof obj === "object" && !Array.isArray(obj) && typeof key === "string") return obj[key] ?? null;
      return null;
    }
    case "call": {
      const fn = FUNCTIONS.get(node.fn);
      if (fn === undefined) throw new ExprError(`непозната функция ${node.fn}()`, src);
      return fn(
        node.args.map((a) => run(a, ctx, src)),
        ctx,
      );
    }
    default: {
      const never: never = node;
      throw new ExprError(`bad node ${JSON.stringify(never)}`, src);
    }
  }
}

// ---------------------------------------------------------------------------
// Function library
// ---------------------------------------------------------------------------

const DAY = 86_400_000;
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);
const str = (v: Json | undefined): string | null => (v === null || v === undefined ? null : typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : null);
const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function addDays(iso: string, days: number): string {
  return isoDate(Date.parse(`${iso}T00:00:00Z`) + days * DAY);
}

/** ЕИК / BULSTAT: 9 or 13 digits with check digits. */
export function validEik(digits: string): boolean {
  const d = Array.from(digits, Number);
  const check = (ws: number[], ws2: number[], at: number) => {
    let s = ws.reduce((acc, w, i) => acc + w * (d[i + (at === 8 ? 0 : 8)] ?? 0), 0) % 11;
    if (s === 10) s = ws2.reduce((acc, w, i) => acc + w * (d[i + (at === 8 ? 0 : 8)] ?? 0), 0) % 11;
    return (s === 10 ? 0 : s) === d[at];
  };
  if (digits.length !== 9 && digits.length !== 13) return false;
  if (!check([1, 2, 3, 4, 5, 6, 7, 8], [3, 4, 5, 6, 7, 8, 9, 10], 8)) return false;
  if (digits.length === 13 && !check([2, 7, 3, 5], [4, 9, 5, 7], 12)) return false;
  return true;
}

export function eikCheckDigit(first8: string): string {
  const d = Array.from(first8, Number);
  let s = d.reduce((acc, x, i) => acc + x * (i + 1), 0) % 11;
  if (s === 10) s = d.reduce((acc, x, i) => acc + x * (i + 3), 0) % 11;
  return String(s === 10 ? 0 : s);
}

type Fn = (args: Json[], ctx: EvalContext) => Json;

function objectOf(ref: Json | undefined, ctx: EvalContext): ObjectRef | undefined {
  const pk = str(ref);
  return pk === null ? undefined : ctx.objects?.get(pk);
}

export const FUNCTIONS = new Map<string, Fn>([
  ["excelSerialToDate", ([v]) => {
    const n = typeof v === "number" ? v : Number(str(v));
    return Number.isFinite(n) && n > 0 ? isoDate(EXCEL_EPOCH + Math.round(n) * DAY) : null;
  }],
  ["toExcelSerial", ([v]) => {
    const s = str(v);
    return s === null ? null : Math.round((Date.parse(`${s}T00:00:00Z`) - EXCEL_EPOCH) / DAY);
  }],
  ["sapDate", ([v]) => {
    const s = str(v);
    return s !== null && /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : null;
  }],
  // dd.mm.yyyy, as local Bulgarian ERPs export dates.
  ["bgDate", ([v]) => {
    const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(str(v) ?? "");
    return m === null ? null : `${m[3] ?? ""}-${m[2] ?? ""}-${m[1] ?? ""}`;
  }],
  // Whole days from the first ISO date to the second (negative when the second is earlier).
  ["daysBetween", ([a, b]) => {
    const x = str(a);
    const y = str(b);
    if (x === null || y === null) return null;
    return Math.round((Date.parse(`${y}T00:00:00Z`) - Date.parse(`${x}T00:00:00Z`)) / DAY);
  }],
  ["isoDate", ([v]) => {
    const s = str(v);
    return s !== null && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
  }],
  ["normalizeEik", ([v]) => {
    const s = str(v);
    if (s === null) return null;
    const digits = s.toUpperCase().replace(/^BG/, "").replaceAll(/\D/g, "");
    return validEik(digits) ? digits : null;
  }],
  ["parseSettlement", ([v]) => {
    const s = str(v);
    if (s === null) return null;
    const name = (s.split(",")[0] ?? s).replace(/^\s*(с\.|гр\.|село|град)\s*/i, "").trim();
    return name === "" ? null : name;
  }],
  ["splitRep", ([v]) => {
    const s = str(v);
    if (s === null) return null;
    const [branch = "", name = ""] = s.split("/").map((x) => x.trim());
    return name === "" ? { branch: null, name: branch } : { branch, name };
  }],
  ["joinRep", ([branch, name]) => `${str(branch) ?? ""} / ${str(name) ?? ""}`],
  ["first", ([v]) => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null))],
  ["list", (args) => args.filter((a) => a !== null)],
  ["split", ([v, sep]) => {
    const s = str(v);
    return s === null ? [] : s.split(str(sep) ?? ",").map((x) => x.trim()).filter((x) => x !== "");
  }],
  ["toNumber", ([v]) => {
    if (typeof v === "number") return v;
    const s = str(v);
    if (s === null || s.trim() === "") return null;
    const n = Number(s.replace(",", "."));
    return Number.isFinite(n) ? n : null;
  }],
  ["trim", ([v]) => str(v)?.trim() ?? null],
  ["lower", ([v]) => str(v)?.toLowerCase() ?? null],
  ["upper", ([v]) => str(v)?.toUpperCase() ?? null],
  ["coalesce", (args) => args.find((a) => a !== null && a !== "") ?? null],
  ["concat", (args) => args.map((a) => str(a) ?? "").join("")],
  ["mapValue", ([map, v], ctx) => {
    const m = ctx.valueMaps[str(map) ?? ""];
    const key = str(v);
    if (m === undefined) throw new Error(`непозната таблица със стойности ${str(map) ?? "?"}`);
    if (key === null || key === "") return null;
    const out = m[key];
    if (out === undefined) throw new Error(`таблицата със стойности ${str(map) ?? "?"} няма стойност за „${key}“`);
    return out;
  }],
  ["today", (_args, ctx) => ctx.today],
  ["addDays", ([v, n]) => {
    const s = str(v);
    return s === null || typeof n !== "number" ? null : addDays(s, n);
  }],
  ["prop", ([ref, name], ctx) => {
    const o = objectOf(ref, ctx);
    const p = str(name);
    return o === undefined || p === null ? null : (o.doc[p] ?? null);
  }],
  ["sourceKeyOf", ([ref, source, entity], ctx) => {
    const o = objectOf(ref, ctx);
    return o?.sourceKeys.find((k) => k.source === str(source) && k.entity === str(entity))?.key ?? null;
  }],
]);
