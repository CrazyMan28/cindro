import { globalFontFace, globalStyle } from "@vanilla-extract/css";
import inter from "../assets/fonts/Inter-Variable.woff2";
import serifItalic from "../assets/fonts/InstrumentSerif-Italic.woff2";
import serif from "../assets/fonts/InstrumentSerif-Regular.woff2";
import { vars } from "./theme.css";

// Self-hosted, SIL OFL 1.1 (licences next to the files in src/assets/fonts).
globalFontFace("Inter", { src: `url(${inter}) format("woff2")`, fontWeight: "100 900", fontDisplay: "swap" });
globalFontFace("Instrument Serif", { src: `url(${serif}) format("woff2")`, fontWeight: "400", fontStyle: "normal", fontDisplay: "swap" });
globalFontFace("Instrument Serif", { src: `url(${serifItalic}) format("woff2")`, fontWeight: "400", fontStyle: "italic", fontDisplay: "swap" });

globalStyle("html, body", {
  margin: 0,
  background: vars.color.bg,
  color: vars.color.text,
  fontFamily: vars.font.sans,
  fontSize: vars.font.sizeBase,
  lineHeight: vars.font.lineHeight,
  fontFeatureSettings: '"cv11", "ss01"',
  WebkitFontSmoothing: "antialiased",
  textRendering: "optimizeLegibility",
});

globalStyle("*, *::before, *::after", { boxSizing: "border-box" });

globalStyle("::selection", { background: vars.semantic.needsYouDim, color: vars.color.fg });

// Keyboard users see focus; pointer users don't get rings on click.
globalStyle(":focus-visible", { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap });
globalStyle(":focus:not(:focus-visible)", { outline: "none" });

// Reduced motion (OS setting or Cindro sheet → You): every move becomes a short fade.
globalStyle(':root[data-motion="reduced"] *, :root[data-motion="reduced"] *::before, :root[data-motion="reduced"] *::after', {
  animationDuration: `${vars.duration.fade} !important`,
  animationIterationCount: "1 !important",
  transitionProperty: "opacity !important",
  transitionDuration: `${vars.duration.fade} !important`,
});
