export type ThemeChoice = "dark" | "light" | "system";

/** Sets `data-theme` on <html>; tokens.css resolves "system" with prefers-color-scheme. */
export function applyTheme(theme: ThemeChoice, doc: Document = document): void {
  doc.documentElement.dataset.theme = theme;
}
