/** Reduced motion, live: the OS setting or Cindro's own (`data-motion="reduced"` on <html>). */
import { useSyncExternalStore } from "react";
import { prefersReducedMotion } from "../design/reducedMotion";

const QUERY = "(prefers-reduced-motion: reduce)";

function subscribe(fn: () => void): () => void {
  const mql = typeof window.matchMedia === "function" ? window.matchMedia(QUERY) : undefined;
  mql?.addEventListener("change", fn);
  const obs = new MutationObserver(fn);
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-motion"] });
  return () => {
    mql?.removeEventListener("change", fn);
    obs.disconnect();
  };
}

export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, () => prefersReducedMotion(), () => false);
}
