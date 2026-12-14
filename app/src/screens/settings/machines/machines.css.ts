/** Remote machines and Virtual machines (P05): a command row, the output well, the screen, the add card. */
import { globalStyle, style } from "@vanilla-extract/css";
import { vars } from "../../../design/theme.css";

export const run = style({ display: "flex", flexDirection: "column", gap: vars.space.s2, margin: 0, minWidth: 0 });

export const runRow = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s2, alignItems: "flex-end", minWidth: 0 });

export const cmd = style({ flex: "1 1 12em" });
globalStyle(`${cmd} input`, { fontFamily: vars.font.mono, fontSize: vars.type.mono.size, fontVariantLigatures: "none" });

/** A command's output: the terminal well, kept whole (no mid-token wraps), scrolled sideways. */
export const output = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s2,
  minWidth: 0,
});
export const well = style({
  margin: 0,
  maxHeight: vars.size.qr,
  overflow: "auto",
  padding: vars.space.s3,
  borderRadius: vars.radius.r2,
  background: vars.color.term,
  color: vars.color.termFg,
  fontFamily: vars.font.mono,
  fontSize: vars.type.mono.size,
  fontVariantLigatures: "none",
  whiteSpace: "pre",
});

export const wellHead = style({ display: "flex", alignItems: "center", justifyContent: "space-between", gap: vars.space.s2, minWidth: 0 });

/** The install command: wraps only between words, never splits "https://", no ligatures. */
export const install = style({
  margin: 0,
  padding: vars.space.s3,
  borderRadius: vars.radius.r2,
  background: vars.color.term,
  color: vars.color.termFg,
  fontFamily: vars.font.mono,
  fontSize: vars.type.mono.size,
  fontVariantLigatures: "none",
  whiteSpace: "pre-wrap",
  wordBreak: "normal",
  overflowWrap: "break-word",
  minWidth: 0,
});

export const codeLine = style({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: vars.space.s3,
  color: vars.color.mut,
  fontSize: vars.type.small.size,
  fontFamily: vars.font.mono,
  fontVariantNumeric: vars.type.timer.numeric,
});

export const screen = style({
  display: "block",
  maxWidth: "100%",
  height: "auto",
  borderRadius: vars.radius.r3,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
});

/** A machine's name: one line, the whole name in `title` (and in the open group's label). */
export const name = style({ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" });

export const answerRow = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s2, alignItems: "flex-end", minWidth: 0 });

/** The helper's question: what needs you, first. */
export const ask = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
  margin: 0,
  padding: vars.space.s4,
  borderRadius: vars.radius.r3,
  border: "none",
  background: vars.color.terraDim,
  minWidth: 0,
});
/** Floated, the legend sits inside the card as its first line, not on its edge. */
export const askText = style({ float: "left", width: "100%", padding: 0, color: vars.color.fg, fontSize: vars.type.body.size, lineHeight: vars.type.body.line, overflowWrap: "break-word" });

/** One VM: name, state chip and use on one line; More holds Restart and Leave alone. */
export const vmMeta = style({ display: "flex", flexWrap: "wrap", alignItems: "center", gap: vars.space.s2, minWidth: 0 });
export const vmUse = style({ color: vars.color.mut, fontSize: vars.type.chip.size, whiteSpace: "nowrap" });
export const vmState = style({
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s1,
  fontSize: vars.type.chip.size,
  color: vars.color.faint,
  selectors: {
    '&[data-state="running"]': { color: vars.color.greenText },
    '&[data-state="paused"]': { color: vars.color.amberText },
  },
});

export const switchRow = style({ display: "flex", alignItems: "center", gap: vars.space.s3, minWidth: 0 });
