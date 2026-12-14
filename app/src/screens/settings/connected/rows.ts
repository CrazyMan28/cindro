/** Arrow keys between a list's rows, for both Connected sections. */
import type { KeyboardEvent } from "react";

/** Arrow keys move between the rows' first controls (`data-head`). */
export function moveRows(e: KeyboardEvent<HTMLElement>) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!step) return;
  const heads = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-head]")];
  const at = heads.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  e.preventDefault();
  heads[(at + step + heads.length) % heads.length]?.focus();
}
