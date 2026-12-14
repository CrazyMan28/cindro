import { type GlobalStyleRule, globalFontFace, globalStyle } from "@vanilla-extract/css";
import serifItalic from "../assets/fonts/InstrumentSerif-Italic.woff2";
import serif from "../assets/fonts/InstrumentSerif-Regular.woff2";
import inter from "../assets/fonts/Inter-Variable.woff2";
import mono from "../assets/fonts/JetBrainsMono-Regular.woff2";
import { vars } from "./theme.css";

// Self-hosted Latin subsets, SIL OFL 1.1 (licences next to the files in src/assets/fonts).
// unicode-range names what each subset holds, so any other glyph falls back cleanly. `block`:
// the files are local and Inter and Instrument Serif are preloaded (tools/font-preload.ts), so
// text waits a moment for its real face instead of swapping and shifting the serif headings.
const LATIN =
  "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+2000-206F, U+2074, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD";
// JetBrains Mono's Latin subset (from its css2 face) also carries three combining marks.
const LATIN_MONO =
  "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD";
const face = (url: string) => `url(${url}) format("woff2")`;

globalFontFace("Inter", { src: face(inter), fontWeight: "100 900", fontDisplay: "block", unicodeRange: LATIN });
globalFontFace("Instrument Serif", { src: face(serif), fontWeight: "400", fontStyle: "normal", fontDisplay: "block", unicodeRange: LATIN });
globalFontFace("Instrument Serif", { src: face(serifItalic), fontWeight: "400", fontStyle: "italic", fontDisplay: "block", unicodeRange: LATIN });
globalFontFace("JetBrains Mono", { src: face(mono), fontWeight: "400", fontStyle: "normal", fontDisplay: "block", unicodeRange: LATIN_MONO });

globalStyle("html, body", {
  margin: 0,
  background: vars.color.bg,
  color: vars.color.text,
  fontFamily: vars.font.sans,
  fontSize: vars.font.sizeBase,
  lineHeight: vars.font.lineHeight,
  WebkitFontSmoothing: "antialiased",
  textRendering: "optimizeLegibility",
});

globalStyle("*, *::before, *::after", { boxSizing: "border-box" });

globalStyle("::selection", { background: vars.semantic.needsYouDim, color: vars.color.fg });

// Keyboard users see focus; pointer users don't get rings on click.
globalStyle(":focus-visible", { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap });
globalStyle(":focus:not(:focus-visible)", { outline: "none" });

// Reduced motion (the OS setting or Cindro sheet → You): every move becomes a short fade.
// The hold ring is exempt (ui.css.ts holdRing): it is a progress bar tied to the 600 ms commit.
const reducedMotion: GlobalStyleRule = {
  animationDuration: `${vars.duration.fade} !important`,
  animationIterationCount: "1 !important",
  transitionProperty: "opacity !important",
  transitionDuration: `${vars.duration.fade} !important`,
};
globalStyle(':root[data-motion="reduced"] *, :root[data-motion="reduced"] *::before, :root[data-motion="reduced"] *::after', reducedMotion);
globalStyle("*, *::before, *::after", { "@media": { "(prefers-reduced-motion: reduce)": reducedMotion } });

// The frame the theme changes in without view transitions (themeSwitch.ts): nothing animates its
// colour, so no control is left in the old theme while the page is already in the new one.
globalStyle(':root[data-theme-switching] *, :root[data-theme-switching] *::before, :root[data-theme-switching] *::after', {
  transition: "none !important",
});
// The circle reveal draws the new theme over the old one itself: no default cross-fade under it.
globalStyle(":root[data-theme-reveal]::view-transition-old(root), :root[data-theme-reveal]::view-transition-new(root)", {
  animation: "none",
  mixBlendMode: "normal",
});
