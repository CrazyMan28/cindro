/**
 * Applies Core's look prefs to <html> (P01): `data-theme` from `ui.prefs.theme` and
 * `data-motion="reduced"` from `ui.prefs.motion`. Another client's change arrives as
 * `ui.prefs.changed`, which refreshes the prefs, so every client follows. A real `?theme=` at
 * launch (the dev and test hook) wins for that page. A `data-motion` this did not set (the
 * reduced-motion launch flag, a test) is left alone. The theme applied is remembered on this
 * device, so the next launch starts in it before Core answers (main.tsx).
 */
import { useEffect, useState } from "react";
import { isChoice, launchTheme, THEME_KEY } from "../design/applyTheme";
import { switchTheme } from "../design/themeSwitch";
import { usePrefs } from "../services/you";

export function PrefsSync() {
  const prefs = usePrefs();
  const theme = prefs?.theme;
  const motion = prefs?.motion;
  const [launch] = useState(() => launchTheme(window.location.search));

  useEffect(() => {
    if (launch || !isChoice(theme)) return;
    switchTheme(theme);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // A refused store: the next launch starts dark, then follows Core.
    }
  }, [theme, launch]);

  useEffect(() => {
    const root = document.documentElement;
    if (motion === "reduced") {
      if (root.dataset.motion === undefined) {
        root.dataset.motion = "reduced";
        root.dataset.motionBy = "prefs";
      }
    } else if (motion === "full" && root.dataset.motionBy === "prefs") {
      delete root.dataset.motion;
      delete root.dataset.motionBy;
    }
  }, [motion]);

  return null;
}
