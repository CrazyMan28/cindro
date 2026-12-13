import { globalFontFace, globalStyle } from "@vanilla-extract/css";
import geistMono from "../../../design/fonts/GeistMono-Variable.ttf";
import geist from "../../../design/fonts/Geist-Variable.ttf";
import { vars } from "./theme.css";

globalFontFace("Geist", { src: `url(${geist}) format("truetype")`, fontWeight: "100 900", fontDisplay: "swap" });
globalFontFace("Geist Mono", { src: `url(${geistMono}) format("truetype")`, fontWeight: "100 900", fontDisplay: "swap" });

globalStyle("html, body", {
  margin: 0,
  background: vars.color.bg,
  color: vars.color.fg,
  fontFamily: vars.font.sans,
  fontSize: vars.font.sizeBase,
  lineHeight: vars.font.lineHeight,
  WebkitFontSmoothing: "antialiased",
});

globalStyle("*, *::before, *::after", { boxSizing: "border-box" });

globalStyle(':root[data-motion="reduced"] *', {
  animation: "none !important",
  transition: "none !important",
});
