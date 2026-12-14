/**
 * P08: the Library's memory, skills and / commands in B+ "Paper plus". An open memory or skill is
 * a raised paper card under its row; a confirm says exactly what goes; a change shows its lines
 * in green and red, with a sign so colour is never the only signal.
 */
import { style } from "@vanilla-extract/css";
import { vars } from "../../../design/theme.css";

export const openCard = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
  margin: `${vars.space.s1} 0 ${vars.space.s2}`,
  padding: vars.space.s5,
  borderRadius: vars.radius.card,
  background: vars.color.s2,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
});
export const actions = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s2, alignItems: "center" });
export const meta = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.small.size });
export const marker = style({
  flex: "none",
  padding: `0 ${vars.space.s2}`,
  borderRadius: vars.radius.pill,
  background: vars.color.amberDim,
  color: vars.color.amberText,
  fontSize: vars.type.chip.size,
  lineHeight: vars.type.chip.line,
});
export const confirm = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
  padding: vars.space.s4,
  borderRadius: vars.radius.r2,
  background: vars.color.redDim,
  color: vars.color.fg,
});
export const confirmText = style({ margin: 0, fontSize: vars.type.small.size });
export const danger = style({
  minHeight: vars.size.control,
  padding: `0 ${vars.space.s5}`,
  borderRadius: vars.radius.pill,
  border: "none",
  background: vars.color.red,
  color: vars.color.inkFg,
  fontWeight: vars.type.chip.weight,
  cursor: "pointer",
});
/** What a save can't keep: said before saving, never as an error. */
export const warn = style({ margin: 0, color: vars.color.amberText, fontSize: vars.type.small.size });
export const refusal = style({ margin: 0, color: vars.color.redText, fontSize: vars.type.small.size });
export const hint = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.chip.size });
export const versions = style({ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: vars.space.s2 });
export const version = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s1,
  paddingLeft: vars.space.s3,
  borderLeft: `${vars.size.hairline} solid ${vars.color.line2}`,
  color: vars.color.softFg,
  fontSize: vars.type.small.size,
});
export const diff = style({
  margin: 0,
  padding: vars.space.s3,
  listStyle: "none",
  borderRadius: vars.radius.r2,
  background: vars.color.s1,
  fontFamily: vars.font.mono,
  fontSize: vars.type.chip.size,
  maxHeight: "16rem",
  overflow: "auto",
});
export const diffLine = style({
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
  padding: `0 ${vars.space.s2}`,
  selectors: {
    '&[data-change="add"]': { background: vars.color.greenDim, color: vars.color.greenText },
    '&[data-change="del"]': { background: vars.color.redDim, color: vars.color.redText, textDecoration: "line-through" },
    '&[data-change="same"]': { color: vars.color.mut },
  },
});
export const sign = style({ display: "inline-block", width: "1.5ch", userSelect: "none" });
export const page = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s2,
  maxHeight: "22rem",
  overflow: "auto",
  color: vars.color.fg,
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
});
export const mono = style({ fontFamily: vars.font.mono, fontSize: vars.type.chip.size });
export const reveal = style({ overflow: "hidden" });
