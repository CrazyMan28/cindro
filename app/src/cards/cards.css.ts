/** Chat cards (S04): a diff, an attachment, a file offer. Paper cards with a mono header. */
import { style } from "@vanilla-extract/css";
import { vars } from "../design/theme.css";

const focus = { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap };

export const card = style({
  margin: 0,
  maxWidth: vars.size.measure,
  borderRadius: vars.radius.card,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  background: vars.color.s1,
  overflow: "hidden",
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

export const path = style({ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontFamily: vars.font.mono, color: vars.color.fg });
export const added = style({ color: vars.color.greenText, fontVariantNumeric: vars.type.timer.numeric });
export const removed = style({ color: vars.color.redText, fontVariantNumeric: vars.type.timer.numeric });

export const lines = style({
  margin: 0,
  padding: `${vars.space.s2} 0`,
  maxHeight: vars.size.measure,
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
export const file = style({ display: "flex", flexDirection: "column", minWidth: 0, flex: 1 });
export const fileName = style({ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: vars.color.fg, fontSize: vars.type.body.size });
export const fileMeta = style({ color: vars.color.mut, fontSize: vars.type.small.size });
export const image = style({ display: "block", maxWidth: "100%", height: "auto", borderBottom: `${vars.size.hairline} solid ${vars.color.line}` });
export const caption = style({ padding: `0 ${vars.space.s4} ${vars.space.s4}`, color: vars.color.mut, fontSize: vars.type.small.size });

export const save = style({
  border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
  borderRadius: vars.radius.pill,
  padding: `${vars.space.s1} ${vars.space.s4}`,
  background: vars.color.bg,
  color: vars.color.fg,
  font: "inherit",
  fontSize: vars.type.small.size,
  cursor: "pointer",
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: { "&:hover": { background: vars.color.s3 }, "&:focus-visible": focus },
});
