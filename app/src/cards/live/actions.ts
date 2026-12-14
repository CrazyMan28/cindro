/**
 * A live card's button actions (L03): Core allows only `set`, `validate`, `correct`, `next`,
 * `prev` and `goto` (WidgetSpec `action`). Nothing here sends anything anywhere.
 */
import { evaluate, read, truthy, type State, type Val } from "./expr";

export type Nav = { kind: "next" } | { kind: "prev" } | { kind: "goto"; to: number };

export interface ActionResult {
  state: State;
  nav?: Nav;
  /** The label of the first empty required control (validate). */
  missing?: string;
  /** A quiz answer: right or wrong. */
  correct?: boolean;
}

export interface ActionContext {
  state: State;
  bindings: Readonly<Record<string, string>>;
  required: readonly { bind: string; label: string }[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const empty = (v: Val): boolean => v === null || v === "" || v === false || (Array.isArray(v) && v.length === 0);

export function runAction(action: unknown, ctx: ActionContext): ActionResult {
  const out: ActionResult = { state: ctx.state };
  if (!isObj(action)) return out;
  if (action.validate === true) {
    const miss = ctx.required.find((r) => empty(read(ctx.state, r.bind)));
    if (miss) return { ...out, missing: miss.label };
  }
  if (isObj(action.set)) {
    const next: Record<string, Val> = { ...ctx.state };
    let changed = false;
    for (const [k, e] of Object.entries(action.set)) {
      if (!Object.hasOwn(ctx.state, k) || Object.hasOwn(ctx.bindings, k)) continue;
      const v = evaluate(e, ctx.state);
      if (Array.isArray(v)) continue;
      next[k] = v;
      changed = true;
    }
    if (changed) out.state = next;
  }
  if (typeof action.correct === "boolean") out.correct = action.correct;
  if (action.next === true) out.nav = { kind: "next" };
  else if (action.prev === true) out.nav = { kind: "prev" };
  else if (typeof action.goto === "number" && Number.isInteger(action.goto) && action.goto >= 0 && action.goto <= 31) out.nav = { kind: "goto", to: action.goto };
  return out;
}

export { truthy };
