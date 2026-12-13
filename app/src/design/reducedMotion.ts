const QUERY = "(prefers-reduced-motion: reduce)";

/**
 * True when motion is reduced: by the OS (prefers-reduced-motion) or by Cindro's own setting
 * (`data-motion="reduced"` on <html>). Read at the moment it matters, e.g. when a hold starts.
 */
export function prefersReducedMotion(doc: Document = document): boolean {
  if (doc.documentElement.dataset.motion === "reduced") return true;
  const view = doc.defaultView;
  return typeof view?.matchMedia === "function" && view.matchMedia(QUERY).matches;
}
