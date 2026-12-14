/**
 * Arrow keys through a list of rows (BRIEF §4: "Arrow keys move through lists, Enter opens"; S09
 * M14). The list is one Tab stop: only the row that holds focus (the first, until one has) keeps
 * its controls in the Tab order. ArrowUp and ArrowDown move to the row before or after, Home and
 * End to the ends, landing on the row's first control (its title, where it has one). Keys typed
 * into a field (a reply) are left alone.
 */
import { useEffect, useState } from "react";

const CONTROLS = "button, a[href], input, textarea, select, [tabindex]";
const ROW = ":scope > [data-row]";

const rowsOf = (list: HTMLElement): HTMLElement[] => [...list.querySelectorAll<HTMLElement>(ROW)];
const controlsOf = (row: HTMLElement): HTMLElement[] => [...row.querySelectorAll<HTMLElement>(CONTROLS)];
const typing = (el: Element | null): boolean => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el instanceof HTMLElement && el.isContentEditable);

export function useListKeys(): (el: HTMLElement | null) => void {
  const [list, setList] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!list) return;
    let active: HTMLElement | null = null;
    let applying = false;
    const apply = () => {
      const rows = rowsOf(list);
      if (!active || !rows.includes(active)) active = rows[0] ?? null;
      applying = true;
      for (const row of rows) for (const c of controlsOf(row)) c.tabIndex = row === active ? 0 : -1;
      // The observer sees our own tabindex writes as attribute changes only, which it ignores.
      applying = false;
    };
    const rowOf = (el: EventTarget | null): HTMLElement | null => {
      if (!(el instanceof Element)) return null;
      const row = el.closest<HTMLElement>("[data-row]");
      return row?.parentElement === list ? row : null;
    };
    const onFocus = (e: FocusEvent) => {
      const row = rowOf(e.target);
      if (row && row !== active) {
        active = row;
        apply();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (typing(e.target as Element | null)) return;
      const row = rowOf(e.target);
      if (!row) return;
      const rows = rowsOf(list);
      const at = rows.indexOf(row);
      const to = e.key === "ArrowDown" ? Math.min(at + 1, rows.length - 1) : e.key === "ArrowUp" ? Math.max(at - 1, 0) : e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : -1;
      if (to < 0) return;
      e.preventDefault();
      const next = rows[to];
      if (!next) return;
      active = next;
      apply();
      controlsOf(next)[0]?.focus();
    };
    const watch = new MutationObserver(() => { if (!applying) apply(); });
    watch.observe(list, { childList: true, subtree: true });
    list.addEventListener("focusin", onFocus);
    list.addEventListener("keydown", onKey);
    apply();
    return () => {
      watch.disconnect();
      list.removeEventListener("focusin", onFocus);
      list.removeEventListener("keydown", onKey);
    };
  }, [list]);
  return setList;
}
