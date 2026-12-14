/** Devices and Coding agents (P04): the Connected tile's paper cards, plus the pairing code. */
import { globalStyle, style } from "@vanilla-extract/css";
import { vars } from "../../../design/theme.css";

export const summary = style({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) auto",
  alignItems: "center",
  gap: vars.space.s3,
});

export const summaryText = style({
  margin: 0,
  color: vars.color.text,
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
  overflowWrap: "anywhere",
});

export const dot = style({
  display: "inline-block",
  width: vars.size.dot,
  height: vars.size.dot,
  marginRight: vars.space.s2,
  borderRadius: vars.radius.pill,
  background: vars.color.faint,
  selectors: { "&[data-online='true']": { background: vars.color.greenText } },
});

export const lend = style({ display: "flex", flexDirection: "column", gap: vars.space.s3, margin: 0, padding: 0, border: "none", minWidth: 0 });

export const adds = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s2 });

export const pair = style({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: vars.space.s4,
  padding: vars.space.s4,
  borderRadius: vars.radius.r3,
  background: vars.color.s2,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  minWidth: 0,
});

export const pairText = style({ display: "flex", flexDirection: "column", gap: vars.space.s2, flex: "1 1 12em", minWidth: 0 });

/** Core's QR on cream paper with dark ink in both themes, so any camera reads it. */
export const qr = style({
  width: vars.size.qr,
  height: vars.size.qr,
  padding: vars.space.s2,
  borderRadius: vars.radius.r2,
  background: vars.color.qrPaper,
});
globalStyle(`${qr} svg`, { display: "block", width: "100%", height: "100%" });
globalStyle(`${qr} svg rect`, { fill: vars.color.qrPaper });
globalStyle(`${qr} svg path`, { fill: vars.color.qrInk });

export const code = style({
  margin: 0,
  color: vars.color.fg,
  fontFamily: vars.font.mono,
  fontSize: vars.type.title.size,
  fontWeight: vars.weight.semibold,
  fontVariantNumeric: vars.type.timer.numeric,
  letterSpacing: vars.type.chip.tracking,
});

export const address = style({ margin: 0, color: vars.color.fg, fontFamily: vars.font.mono, fontSize: vars.type.mono.size, overflowWrap: "anywhere" });

export const timer = style({
  color: vars.color.mut,
  fontSize: vars.type.timer.size,
  fontWeight: vars.type.timer.weight,
  fontVariantNumeric: vars.type.timer.numeric,
});

export const share = style({ display: "flex", alignItems: "center", justifyContent: "space-between", gap: vars.space.s3, flexWrap: "wrap" });
