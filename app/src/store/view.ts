/**
 * Simple and Detailed (FEATURES P.simple-detailed): one pure filter over the same thread items.
 * Simple hides aside text and tool rows; approvals, failures, questions and decisions always
 * show. Switching never drops data and keeps the reader's place.
 */
export type DetailLevel = "simple" | "detailed";

export interface ThreadItem {
  id: string;
  kind: "message" | "tool" | "approval" | "error" | "question" | "decision" | (string & {});
  aside: boolean;
}

export interface DetailPrefs {
  level?: DetailLevel;
  screens?: Record<string, DetailLevel>;
}

const ALWAYS: ReadonlySet<string> = new Set(["approval", "error", "question", "decision"]);

export const shows = (item: ThreadItem, level: DetailLevel): boolean =>
  level === "detailed" || ALWAYS.has(item.kind) || (item.kind !== "tool" && !item.aside);

export function visibleItems<T extends ThreadItem>(items: readonly T[], level: DetailLevel): T[] {
  return items.filter((i) => shows(i, level));
}

export function detailLevel(prefs: DetailPrefs, screen: string): DetailLevel {
  return prefs.screens?.[screen] ?? prefs.level ?? "simple";
}

/** The item to keep in view after switching: the anchor, or the nearest shown one before it. */
export function anchorAfterSwitch(items: readonly ThreadItem[], anchorId: string, level: DetailLevel): string | undefined {
  const at = items.findIndex((i) => i.id === anchorId);
  if (at < 0) return undefined;
  for (let i = at; i >= 0; i--) {
    const item = items[i];
    if (item && shows(item, level)) return item.id;
  }
  return items.find((i) => shows(i, level))?.id;
}
