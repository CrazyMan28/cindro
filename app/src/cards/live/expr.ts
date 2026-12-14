/**
 * A live card's expressions (L03): `{get:key}` or `{op, args}` with Core's 16 operations
 * (core/src/WidgetSpec.cpp). Anything Core wouldn't take evaluates to null; a card never runs
 * code, only these.
 */
export type Prim = string | number | boolean | null;
/** A state value: a primitive, or a number list from a `_samples` live source. */
export type Val = Prim | readonly number[];
export type State = Readonly<Record<string, Val>>;

const MAX_NODES = 128;
const MAX_DEPTH = 6;

const ARITY: Readonly<Record<string, readonly [number, number]>> = {
  add: [2, 8], subtract: [2, 2], multiply: [2, 8], divide: [2, 2], min: [2, 8], max: [2, 8],
  eq: [2, 2], lt: [2, 2], gt: [2, 2], and: [2, 8], or: [2, 8], not: [1, 1],
  round: [1, 2], concat: [2, 8], if: [3, 3], format_duration: [1, 1],
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
export const isPrim = (v: unknown): v is Prim => v === null || typeof v === "string" || typeof v === "boolean" || isNum(v);

/** Reads a key the state owns (never the prototype). */
export const read = (state: State, key: string): Val => (Object.hasOwn(state, key) ? (state[key] ?? null) : null);

export function truthy(v: Val): boolean {
  if (Array.isArray(v)) return v.length > 0;
  return v !== null && v !== false && v !== 0 && v !== "";
}

/** "45m", "3h 30m", "2d 4h" from hours. */
export function formatDuration(hours: number): string {
  const mins = Math.max(0, Math.round(hours * 60));
  if (mins < 60) return `${String(mins)}m`;
  const h = Math.floor(mins / 60);
  if (h < 24) return `${String(h)}h ${String(mins % 60)}m`;
  return `${String(Math.floor(h / 24))}d ${String(h % 24)}h`;
}

/** A value as words: numbers to two places at most, true/false as Yes/No, null as nothing. */
export function display(v: Val): string {
  if (v === null) return "";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "number") return String(Math.round(v * 100) / 100);
  if (typeof v === "object") return v.map((n) => display(n)).join(", ");
  return v;
}

const text = (v: Val): string => (v === null ? "" : typeof v === "number" ? String(v) : Array.isArray(v) ? "" : String(v));

class Budget {
  n = 0;
  over = false;
}

function walk(e: unknown, state: State, depth: number, b: Budget): Val {
  if (++b.n > MAX_NODES || depth > MAX_DEPTH) {
    b.over = true;
    return null;
  }
  if (isPrim(e)) return e;
  if (!isObj(e)) return null;
  const keys = Object.keys(e);
  if (keys.length === 1 && keys[0] === "get") return typeof e.get === "string" ? read(state, e.get) : null;
  if (keys.length !== 2 || typeof e.op !== "string" || !Array.isArray(e.args) || !Object.hasOwn(ARITY, e.op)) return null;
  const [lo, hi] = ARITY[e.op] ?? [0, 0];
  const raw = e.args as unknown[];
  if (raw.length < lo || raw.length > hi) return null;
  const args = raw.map((a) => walk(a, state, depth + 1, b));
  if (b.over) return null;
  const nums = (): number[] | undefined => (args.every(isNum) ? args : undefined);
  switch (e.op) {
    case "add": { const n = nums(); return n ? n.reduce((x, y) => x + y, 0) : null; }
    case "multiply": { const n = nums(); return n ? n.reduce((x, y) => x * y, 1) : null; }
    case "subtract": { const n = nums(); return n ? (n[0] ?? 0) - (n[1] ?? 0) : null; }
    case "divide": { const n = nums(); return n && n[1] !== 0 ? (n[0] ?? 0) / (n[1] ?? 1) : null; }
    case "min": { const n = nums(); return n ? Math.min(...n) : null; }
    case "max": { const n = nums(); return n ? Math.max(...n) : null; }
    case "round": {
      const [x, d] = args;
      if (!isNum(x) || (d !== undefined && !isNum(d))) return null;
      const p = 10 ** Math.max(0, Math.min(6, Math.trunc(d ?? 0)));
      return Math.round(x * p) / p;
    }
    case "eq": return args[0] === args[1];
    case "lt": return isNum(args[0]) && isNum(args[1]) ? args[0] < args[1] : false;
    case "gt": return isNum(args[0]) && isNum(args[1]) ? args[0] > args[1] : false;
    case "and": return args.every(truthy);
    case "or": return args.some(truthy);
    case "not": return !truthy(args[0] ?? null);
    case "if": return truthy(args[0] ?? null) ? (args[1] ?? null) : (args[2] ?? null);
    case "concat": return args.map(text).join("");
    case "format_duration": return isNum(args[0]) ? formatDuration(args[0]) : null;
    default: return null;
  }
}

/** The expression's value against `state`; null for anything Core wouldn't take. */
export function evaluate(e: unknown, state: State): Val {
  const b = new Budget();
  const v = walk(e, state, 0, b);
  return b.over ? null : v;
}

/** Whether an expression (or a literal) reads a key, so a bound reading can be waited for. */
export function readsKey(e: unknown, keys: ReadonlySet<string>, depth = 0): boolean {
  if (depth > MAX_DEPTH || !isObj(e)) return false;
  if (typeof e.get === "string") return keys.has(e.get);
  return Array.isArray(e.args) && e.args.some((a) => readsKey(a, keys, depth + 1));
}
