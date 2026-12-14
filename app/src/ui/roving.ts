/**
 * Arrow keys move through a list (BRIEF §4, MOTION §4): put `onKeyDown={moveInList}` on the list
 * and `data-row` on each row's control. ArrowDown and ArrowUp step, Home and End jump to the ends;
 * every row keeps its Tab stop, so Tab still walks the page.
 */
import type { KeyboardEvent } from "react";

const KEYS = new Set(["ArrowDown", "ArrowUp", "Home", "End"]);

export function moveInList(e: KeyboardEvent<HTMLElement>): void {
  if (!KEYS.has(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-row]")];
  if (rows.length === 0) return;
  const at = rows.findIndex((r) => r === document.activeElement || r.contains(document.activeElement));
  const last = rows.length - 1;
  const next = e.key === "Home" ? 0 : e.key === "End" ? last : e.key === "ArrowDown" ? Math.min(at + 1, last) : Math.max(at - 1, 0);
  e.preventDefault();
  rows[next]?.focus();
}
