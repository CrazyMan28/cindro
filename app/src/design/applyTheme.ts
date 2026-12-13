export type ThemeChoice = "dark" | "light" | "system";

const choices: readonly string[] = ["dark", "light", "system"] satisfies ThemeChoice[];
const isChoice = (v: string | null | undefined): v is ThemeChoice => v != null && choices.includes(v);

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
