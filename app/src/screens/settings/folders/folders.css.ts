/** Folders (P05): a folder's places, the two copies side by side, the merge. */
import { style } from "@vanilla-extract/css";
import { vars } from "../../../design/theme.css";

export const places = style({ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: vars.space.s1 });

export const place = style({
  margin: 0,
  color: vars.color.mut,
  fontSize: vars.type.chip.size,
  lineHeight: vars.type.small.line,
  overflowWrap: "anywhere",
});

export const sync = style({ display: "flex", alignItems: "center", gap: vars.space.s2, margin: 0, fontSize: vars.type.chip.size, color: vars.color.text });

export const syncDot = style({
  flex: "none",
  width: vars.size.dot,
  height: vars.size.dot,
  borderRadius: vars.radius.pill,
  background: vars.color.greenText,
  selectors: { '&[data-bad="true"]': { background: vars.color.redText } },
});

export const conflict = style({ display: "flex", flexDirection: "column", gap: vars.space.s2, minWidth: 0 });

export const conflictHead = style({ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: vars.space.s2, minWidth: 0 });

export const path = style({ margin: 0, color: vars.color.fg, fontFamily: vars.font.mono, fontSize: vars.type.mono.size, overflowWrap: "anywhere" });

export const sides = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s3, minWidth: 0 });

export const side = style({ display: "flex", flexDirection: "column", gap: vars.space.s2, flex: "1 1 14em", minWidth: 0 });

export const text = style({
  margin: 0,
  maxHeight: vars.size.qr,
  overflow: "auto",
  padding: vars.space.s3,
  borderRadius: vars.radius.r3,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  background: vars.color.s1,
  color: vars.color.fg,
  fontFamily: vars.font.mono,
  fontSize: vars.type.mono.size,
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
});

export const merge = style([
  text,
  {
    minHeight: vars.size.qr,
    resize: "vertical",
    width: "100%",
    boxSizing: "border-box",
  },
]);
