/**
 * Reading a live card's spec (L03), defensively and with Core's own limits
 * (core/src/WidgetSpec.cpp `componentProperties`, `validate`): known component types and their
 * props only, at most 96 nodes, depth 10, 24 children, 32 state keys and 8 live sources. Core
 * already checked the card; this never trusts that it did.
 */
import { isPrim, type Prim } from "./expr";

export interface LNode {
  type: string;
  props: Record<string, unknown>;
  children: LNode[];
}

export interface LiveSpec {
  root: LNode;
  state: Record<string, Prim>;
  bindings: Record<string, string>;
}

const PROPS: Readonly<Record<string, readonly string[]>> = {
  column: ["children"], row: ["children"], grid: ["children", "cols"],
  card: ["children", "title"], section: ["children", "title"], form: ["children", "title"],
  text: ["text", "bold", "weight", "italic", "spacing", "line", "mono", "display", "maxLines"],
  heading: ["text", "level"], markdown: ["text"], badge: ["text"], icon: ["name", "text"],
  rect: [], spacer: [], divider: ["vertical"],
  progress: ["value", "label", "track", "min", "max", "unit"],
  gauge: ["value", "label", "track", "min", "max", "unit"],
  list: ["rows"], timeline: ["rows"], table: ["rows", "headers"],
  link: ["text", "url"], image: ["url", "alt"], svg: ["svg"], canvas: ["ops"],
  button: ["text", "textColor", "action"],
  pager: ["pages", "page", "dots"], tabs: ["pages", "page", "labels"],
  accordion: ["pages", "page", "labels"], carousel: ["pages", "page", "labels", "dots"],
  checkbox: ["label", "bind", "value", "required"], switch: ["label", "bind", "value", "required"],
  slider: ["label", "bind", "value", "min", "max", "step", "unit", "required"],
  input: ["label", "bind", "value", "required", "minLength", "maxLength", "placeholder"],
  textarea: ["label", "bind", "value", "required", "minLength", "maxLength", "placeholder"],
  select: ["label", "bind", "value", "required", "options"],
  radio: ["label", "bind", "value", "required", "options"],
  segmented: ["label", "bind", "value", "required", "options"],
  date: ["label", "bind", "value", "required"], time: ["label", "bind", "value", "required"],
  chart: ["kind", "labels", "series", "title"],
};

const COMMON: ReadonlySet<string> = new Set(["w", "h", "gap", "pad", "bg", "radius", "border", "borderW", "fill", "grow", "align", "color", "size", "anim", "visibleWhen"]);

/** Core's live sources (WidgetSpec `liveSources`). */
export const LIVE_SOURCES: ReadonlySet<string> = new Set(["core.cpu_percent", "core.memory_percent", "core.storage_percent", "core.uptime_hours", "bot.status", "core.cpu_samples", "core.memory_samples"]);

/** The component types a card can use. */
export const COMPONENT_TYPES: readonly string[] = Object.keys(PROPS);

const LIMITS = { nodes: 96, depth: 10, children: 24, state: 32, bindings: 8 } as const;
const KEY = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
const RESERVED: ReadonlySet<string> = new Set(["constructor", "prototype", "toString", "toLocaleString", "valueOf", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "__proto__"]);

export const knownKey = (k: string): boolean => KEY.test(k) && !RESERVED.has(k);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

class Reader {
  nodes = 0;
  node(v: unknown, depth: number): LNode | undefined {
    if (!isObj(v) || depth > LIMITS.depth || ++this.nodes > LIMITS.nodes) return undefined;
    const type = v.type;
    if (typeof type !== "string" || !Object.hasOwn(PROPS, type)) return undefined;
    const allowed = PROPS[type] ?? [];
    const props: Record<string, unknown> = {};
    let kids: unknown[] | undefined;
    for (const [k, val] of Object.entries(v)) {
      if (k === "type" || k === "state" || k === "bindings") continue;
      if (k === "children" || k === "pages") {
        if (!allowed.includes(k)) continue;
        if (!Array.isArray(val) || val.length === 0 || val.length > LIMITS.children) return undefined;
        kids = val;
        continue;
      }
      if (allowed.includes(k) || COMMON.has(k)) props[k] = val;
    }
    if ((allowed.includes("children") || allowed.includes("pages")) && !kids) return undefined;
    const children: LNode[] = [];
    for (const k of kids ?? []) {
      const c = this.node(k, depth + 1);
      if (!c) return undefined;
      children.push(c);
    }
    return { type, props, children };
  }
}

/** The spec as a tree, or undefined when it isn't a card this app can draw. */
export function readSpec(raw: unknown): LiveSpec | undefined {
  if (!isObj(raw)) return undefined;
  const state: Record<string, Prim> = {};
  if (raw.state !== undefined) {
    if (!isObj(raw.state)) return undefined;
    const entries = Object.entries(raw.state);
    if (entries.length > LIMITS.state) return undefined;
    for (const [k, v] of entries) {
      if (!knownKey(k) || !isPrim(v)) return undefined;
      state[k] = v;
    }
  }
  const bindings: Record<string, string> = {};
  if (raw.bindings !== undefined) {
    if (!isObj(raw.bindings)) return undefined;
    const entries = Object.entries(raw.bindings);
    if (entries.length === 0 || entries.length > LIMITS.bindings) return undefined;
    for (const [k, v] of entries) {
      if (typeof v !== "string" || !LIVE_SOURCES.has(v) || !Object.hasOwn(state, k) || state[k] !== null) return undefined;
      bindings[k] = v;
    }
  }
  const root = new Reader().node(raw, 0);
  return root ? { root, state, bindings } : undefined;
}

/** Whether the card reads anything live from Core (so it needs a lease). */
export const isLive = (s: LiveSpec): boolean => Object.keys(s.bindings).length > 0;

const CONTROLS: ReadonlySet<string> = new Set(["checkbox", "switch", "slider", "input", "textarea", "select", "radio", "segmented", "date", "time"]);
export const isControl = (type: string): boolean => CONTROLS.has(type);

/** The required controls, in order, by the key they bind and their label. */
export function requiredControls(root: LNode): { bind: string; label: string }[] {
  const out: { bind: string; label: string }[] = [];
  const visit = (n: LNode) => {
    if (isControl(n.type) && n.props.required === true && typeof n.props.bind === "string") {
      out.push({ bind: n.props.bind, label: typeof n.props.label === "string" ? n.props.label : n.props.bind });
    }
    for (const c of n.children) visit(c);
  };
  visit(root);
  return out;
}
