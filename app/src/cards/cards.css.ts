/** Chat cards (S04): a diff, an attachment, a file offer. Paper cards with a mono header. */
import { style } from "@vanilla-extract/css";
import { vars } from "../design/theme.css";

const focus = { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap };

/** A card in the thread: as wide as the column allows, up to the reading width. */
export const card = style({
  margin: 0,
  width: "fit-content",
  minWidth: 0,
  maxWidth: `min(100%, ${vars.size.lede})`,
  borderRadius: vars.radius.card,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  background: vars.color.s1,
  boxShadow: vars.elevation.e1.shadow,
  overflow: "hidden",
  // A diff fills the column, so its code is not cut at a narrow box.
  selectors: { "&[data-wide]": { width: "100%" } },
});

export const head = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space.s3,
  padding: `${vars.space.s2} ${vars.space.s4}`,
  borderBottom: `${vars.size.hairline} solid ${vars.color.line}`,
  fontSize: vars.type.small.size,
  color: vars.color.mut,
});

/** The path: the folder shrinks first (it ellipsises), the file name stays whole. */
export const path = style({ flex: 1, minWidth: 0, display: "flex", fontFamily: vars.font.mono, whiteSpace: "nowrap" });
export const dir = style({ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", color: vars.color.mut });
export const base = style({ flex: "none", color: vars.color.fg });
export const added = style({ color: vars.color.greenText, fontVariantNumeric: vars.type.timer.numeric });
export const removed = style({ color: vars.color.redText, fontVariantNumeric: vars.type.timer.numeric });

export const lines = style({
  margin: 0,
  padding: `${vars.space.s2} 0`,
  maxHeight: vars.size.diffMax,
  overflow: "auto",
  fontFamily: vars.font.mono,
  fontSize: vars.type.mono.size,
  lineHeight: vars.type.mono.line,
});

export const ln = style({
  display: "block",
  padding: `0 ${vars.space.s4}`,
  whiteSpace: "pre",
  color: vars.color.mut,
  selectors: {
    '&[data-k="+"]': { background: vars.color.greenDim, color: vars.color.greenText },
    '&[data-k="-"]': { background: vars.color.redDim, color: vars.color.redText },
    '&[data-k="@"]': { color: vars.color.blueText },
  },
});

export const body = style({ display: "flex", alignItems: "center", gap: vars.space.s4, padding: vars.space.s4 });
export const glyph = style({ flex: "none", color: vars.color.mut });
export const file = style({ display: "flex", flexDirection: "column", minWidth: 0, flex: 1 });
export const fileName = style({ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: vars.color.fg, fontSize: vars.type.body.size });
export const fileMeta = style({ color: vars.color.mut, fontSize: vars.type.small.size });

/** A picture: in the same box it kept while loading (nothing jumps), fitted, on a soft ground. */
export const image = style({
  display: "block",
  width: vars.size.measure,
  maxWidth: "100%",
  height: vars.size.imageMax,
  objectFit: "contain",
  background: vars.color.s2,
  borderBottom: `${vars.size.hairline} solid ${vars.color.line}`,
});

/** The box a picture keeps while it loads (no layout shift when it lands). */
export const imageBox = style({
  width: vars.size.measure,
  maxWidth: "100%",
  height: vars.size.imageMax,
  background: vars.color.s2,
  borderBottom: `${vars.size.hairline} solid ${vars.color.line}`,
});

export const caption = style({ padding: `0 ${vars.space.s4} ${vars.space.s4}`, color: vars.color.mut, fontSize: vars.type.small.size });

export const save = style({
  position: "relative",
  border: "none",
  borderRadius: vars.radius.pill,
  minHeight: vars.size.pillAction,
  padding: `0 ${vars.space.s4}`,
  background: vars.color.s4,
  boxShadow: `inset 0 0 0 ${vars.size.hairline} ${vars.color.line2}`,
  color: vars.color.fg,
  font: "inherit",
  fontSize: vars.type.small.size,
  cursor: "pointer",
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}, transform ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    "&:hover": { background: vars.color.s4Hover },
    "&:active": { transform: `scale(${vars.pressScale})` },
    "&:focus-visible": focus,
  },
  // Touch: a 44 px hit area around the pill, the look unchanged (MOTION §4).
  "@media": {
    "(pointer: coarse)": {
      selectors: { "&::after": { content: '""', position: "absolute", inset: `calc((${vars.size.pillAction} - ${vars.size.control}) / 2) 0` } },
    },
  },
});
