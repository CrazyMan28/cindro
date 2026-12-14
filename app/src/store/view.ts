/**
 * Simple and Detailed (FEATURES P.simple-detailed): one pure filter over the same thread items.
 * Always shown: approvals, failures, blockers (`question`, and `needs_input` for a job waiting
 * on the user) and the user's own decision cards (`decision`). Detailed only (DESIGN 6.5): tool
 * rows, steps, policy decisions (`policy`), routing, timings, usage and evidence, plus aside
 * text. Switching never drops data and keeps the reader's place.
 */
export type DetailLevel = "simple" | "detailed";

export interface ThreadItem {
  id: string;
  kind:
    | "message" | "approval" | "error" | "question" | "needs_input" | "decision"
    | "tool" | "step" | "policy" | "routing" | "timing" | "usage" | "evidence"
    | (string & {});
  aside: boolean;
}

/** Core's `ui.prefs` as it comes: the global `detail` and per-screen `screens`, unchecked. */
export interface DetailPrefs {
  detail?: unknown;
  screens?: unknown;
}

const ALWAYS: ReadonlySet<string> = new Set(["approval", "error", "question", "needs_input", "decision"]);
const DETAILED_ONLY: ReadonlySet<string> = new Set(["tool", "step", "policy", "routing", "timing", "usage", "evidence"]);

export const shows = (item: ThreadItem, level: DetailLevel): boolean =>
  level === "detailed" || ALWAYS.has(item.kind) || (!DETAILED_ONLY.has(item.kind) && !item.aside);

export function visibleItems<T extends ThreadItem>(items: readonly T[], level: DetailLevel): T[] {
  return items.filter((i) => shows(i, level));
}

const level = (v: unknown): DetailLevel | undefined => (v === "simple" || v === "detailed" ? v : undefined);

/** A screen's level: its own override (`screens[screen]`), else the global `detail`, else Simple. */
export function detailLevel(prefs: DetailPrefs, screen: string): DetailLevel {
  const screens = prefs.screens && typeof prefs.screens === "object" ? (prefs.screens as Record<string, unknown>) : {};
  return level(screens[screen]) ?? level(prefs.detail) ?? "simple";
}

/**
 * The item to keep in view after switching: the anchor, or the nearest shown one before it, from
 * the whole list. (The chat keeps its anchor with S04's `restoreAnchor` instead: its item keys
 * carry Core's seq, so the shown list alone finds the nearest one, across pages too.)
 */
export function anchorAfterSwitch(items: readonly ThreadItem[], anchorId: string, level: DetailLevel): string | undefined {
  const at = items.findIndex((i) => i.id === anchorId);
  if (at < 0) return undefined;
  for (let i = at; i >= 0; i--) {
    const item = items[i];
    if (item && shows(item, level)) return item.id;
  }
  return items.find((i) => shows(i, level))?.id;
}
