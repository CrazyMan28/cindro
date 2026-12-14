export type ThemeChoice = "dark" | "light" | "system";

/** This device's copy of the last theme Core gave (PrefsSync writes it, main.tsx reads it first). */
export const THEME_KEY = "cindro.theme";

const choices: readonly string[] = ["dark", "light", "system"] satisfies ThemeChoice[];
export const isChoice = (v: unknown): v is ThemeChoice => typeof v === "string" && choices.includes(v);

/** Sets `data-theme` on <html>; tokens.css resolves "system" with prefers-color-scheme. */
export function applyTheme(theme: ThemeChoice, doc: Document = document): void {
  doc.documentElement.dataset.theme = theme;
}

/**
 * The theme to start in: `?theme=` first, then the saved choice, else dark (BRIEF §1.1: dark is
 * the default; light and system are choices).
 */
export function initialTheme(search: string, saved?: string | null): ThemeChoice {
  const asked = new URLSearchParams(search).get("theme");
  if (isChoice(asked)) return asked;
  return isChoice(saved) ? saved : "dark";
}

/** The theme asked for at launch with `?theme=` (the dev and test hook), only if it is a real choice. */
export function launchTheme(search: string): ThemeChoice | undefined {
  const asked = new URLSearchParams(search).get("theme");
  return isChoice(asked) ? asked : undefined;
}
