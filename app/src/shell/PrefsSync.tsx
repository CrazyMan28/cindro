/**
 * Applies Core's look prefs to <html> (P01): `data-theme` from `ui.prefs.theme` and
 * `data-motion="reduced"` from `ui.prefs.motion`. Another client's change arrives as
 * `ui.prefs.changed`, which refreshes the prefs, so every client follows. A `?theme=` at launch
 * (the dev and test hook) wins for that page; a `data-motion` this did not set is left alone.
 */
import { useEffect } from "react";
import { applyTheme, type ThemeChoice } from "../design/applyTheme";
import { usePrefs } from "../services/you";

const THEMES: readonly string[] = ["dark", "light", "system"];
const LAUNCH_THEME =
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).has("theme");

export function PrefsSync() {
  const prefs = usePrefs();
  const theme = prefs?.theme;
  const motion = prefs?.motion;

  useEffect(() => {
    if (!LAUNCH_THEME && theme && THEMES.includes(theme))
      applyTheme(theme as ThemeChoice);
  }, [theme]);

  useEffect(() => {
    const root = document.documentElement;
    if (motion === "reduced") {
      root.dataset.motion = "reduced";
      root.dataset.motionBy = "prefs";
    } else if (motion === "full" && root.dataset.motionBy === "prefs") {
      delete root.dataset.motion;
      delete root.dataset.motionBy;
    }
  }, [motion]);

  return null;
}
