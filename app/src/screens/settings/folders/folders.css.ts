/** Folders (P05): where a folder lives, the two copies as one diff, the merge. */
import { globalStyle, style } from "@vanilla-extract/css";
import { vars } from "../../../design/theme.css";

/** A closed folder's states, only those that need you or are under way. */
export const states = style({ display: "flex", flexWrap: "wrap", alignItems: "center", gap: vars.space.s2 });

export const summaryChips = style({ display: "flex", flexWrap: "wrap", alignItems: "center", gap: vars.space.s2, minWidth: 0 });

export const section = style({ display: "flex", flexDirection: "column", gap: vars.space.s2, minWidth: 0 });

/** Where it lives: a row per place, the place as a heading, the path under it with Copy. */
export const places = style({ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: vars.space.s2 });

export const place = style({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) auto",
  alignItems: "center",
  gap: vars.space.s2,
  minWidth: 0,
});

export const placeName = style({ margin: 0, color: vars.color.fg, fontSize: vars.type.small.size, fontWeight: vars.weight.medium, overflowWrap: "break-word" });

const mono = {
  fontFamily: vars.font.mono,
  fontSize: vars.type.mono.size,
  fontVariantLigatures: "none",
} as const;

/** A path breaks only where a `wbr` sits (after a separator), never mid-word. */
export const path = style({ ...mono, display: "block", margin: 0, color: vars.color.text, overflowWrap: "normal", wordBreak: "normal" });

export const who = style({ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: vars.space.s2 });

export const whoRow = style({ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: vars.space.s2, minWidth: 0 });

export const syncLine = style({
  margin: 0,
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
  color: vars.color.text,
  overflowWrap: "break-word",
});

export const conflict = style({ display: "flex", flexDirection: "column", gap: vars.space.s2, minWidth: 0 });

export const conflictHead = style({ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: vars.space.s2, minWidth: 0 });

export const conflictPath = style({ ...mono, margin: 0, color: vars.color.fg, overflowWrap: "break-word", minWidth: 0 });

export const removed = style({ display: "flex", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", gap: vars.space.s2, minWidth: 0 });

/** One block for both copies: same lines muted, the original's with −, the other copy's with +. */
export const diff = style({ display: "flex", flexDirection: "column", gap: vars.space.s2, minWidth: 0 });

export const sideLine = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.chip.size, lineHeight: vars.type.small.line, overflowWrap: "break-word" });

export const lines = style({
  ...mono,
  margin: 0,
  maxHeight: vars.size.qr,
  overflow: "auto",
  padding: vars.space.s2,
  borderRadius: vars.radius.r3,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  background: vars.color.s1,
});

export const lineRow = style({
  display: "grid",
  gridTemplateColumns: "1.5ch minmax(0, 1fr)",
  gap: vars.space.s2,
  padding: `0 ${vars.space.s1}`,
  borderRadius: vars.radius.r1,
  color: vars.color.mut,
  whiteSpace: "pre-wrap",
  overflowWrap: "break-word",
  selectors: {
    '&[data-kind="original"]': { background: vars.color.redDim, color: vars.color.fg },
    '&[data-kind="copy"]': { background: vars.color.greenDim, color: vars.color.fg },
  },
});

export const merge = style({
  ...mono,
  minHeight: vars.size.qr,
  resize: "vertical",
  width: "100%",
  boxSizing: "border-box",
  padding: vars.space.s3,
  borderRadius: vars.radius.r3,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  background: vars.color.s1,
  color: vars.color.fg,
});

/** An outcome that takes the focus (a ReceiptPill after Keep both, a folder added). */
export const outcome = style({ display: "flex", outline: "none" });

globalStyle(`${lines} *`, { fontVariantLigatures: "none" });
