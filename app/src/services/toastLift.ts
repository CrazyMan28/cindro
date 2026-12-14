/**
 * Lifts the toaster above an on-screen composer (UI review M8): while the composer's dock is
 * mounted, its height is written to the root as `composerLift`, so a toast rises from above Send
 * instead of landing on it. Removed again when the dock unmounts.
 */
import { useEffect, type RefObject } from "react";
import { composerLift } from "../shell/shell.css";

/** The custom property's own name, from vanilla-extract's `var(--name)` reference. */
function propName(ref: string): string {
  return /^var\((--[^,)]+)/.exec(ref)?.[1] ?? ref;
}

export function useToastLift(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    const name = propName(composerLift);
    const set = () => { root.style.setProperty(name, `${String(el.getBoundingClientRect().height)}px`); };
    set();
    const watch = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(set);
    watch?.observe(el);
    return () => {
      watch?.disconnect();
      root.style.removeProperty(name);
    };
  }, [ref]);
}
