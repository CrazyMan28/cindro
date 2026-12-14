/**
 * Switching the theme in one go (P01 review, MOTION §3.10): never a frame where the page is light
 * and the controls are still dark. Where the WebView has view transitions (Chromium, WebView2)
 * the new theme is revealed as a circle growing from the control that was pressed, or as a plain
 * cross-fade when nothing was pressed here (another client's change, or reduced motion). Where it
 * hasn't (WebKitGTK), every transition is off for the frame the theme changes in.
 */
import { applyTheme, type ThemeChoice } from "./applyTheme";
import { cssCurve } from "./cssCurve";
import { ms } from "./motion";
import { prefersReducedMotion } from "./reducedMotion";
import { tokens } from "./tokens";

interface ViewTransition {
  ready: Promise<void>;
  finished: Promise<void>;
}
type WithTransitions = Document & { startViewTransition?: (update: () => void) => ViewTransition };

let origin: { x: number; y: number } | undefined;

/** Where the next theme change was pressed (a segment's centre), so the reveal grows from it. */
export function noteThemeOrigin(x: number, y: number): void {
  origin = { x, y };
}

export function switchTheme(theme: ThemeChoice, doc: Document = document): void {
  const root = doc.documentElement;
  const at = origin;
  origin = undefined;
  if (root.dataset.theme === theme) return;
  const d = doc as WithTransitions;
  if (typeof d.startViewTransition !== "function") {
    root.dataset.themeSwitching = "";
    applyTheme(theme, doc);
    const view = doc.defaultView;
    const clear = () => { delete root.dataset.themeSwitching; };
    if (view) view.requestAnimationFrame(() => view.requestAnimationFrame(clear));
    else clear();
    return;
  }
  const reveal = at !== undefined && !prefersReducedMotion(doc);
  if (reveal) root.dataset.themeReveal = "";
  const t = d.startViewTransition(() => { applyTheme(theme, doc); });
  if (!reveal) return;
  const view = doc.defaultView;
  const r = view ? Math.hypot(Math.max(at.x, view.innerWidth - at.x), Math.max(at.y, view.innerHeight - at.y)) : 0;
  void t.ready.then(() => {
    root.animate(
      { clipPath: [`circle(0px at ${String(at.x)}px ${String(at.y)}px)`, `circle(${String(r)}px at ${String(at.x)}px ${String(at.y)}px)`] },
      { duration: ms("big"), easing: cssCurve(tokens.motion.out), pseudoElement: "::view-transition-new(root)" },
    );
  });
  void t.finished.then(() => { delete root.dataset.themeReveal; });
}
