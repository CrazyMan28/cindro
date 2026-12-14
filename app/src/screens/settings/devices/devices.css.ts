/** Devices and Coding agents (P04): the Connected tile's paper cards, the code card and the well. */
import { globalStyle, keyframes, style } from "@vanilla-extract/css";
import { vars } from "../../../design/theme.css";

const label = {
  fontFamily: vars.type.label.family,
  fontSize: vars.type.label.size,
  fontWeight: vars.type.label.weight,
  lineHeight: vars.type.label.line,
  letterSpacing: vars.type.label.tracking,
  textTransform: vars.type.label.transform,
  color: vars.color.mut,
} as const;

const moving = (animation: string) => ({
  "@media": { "(prefers-reduced-motion: no-preference)": { animation } },
  selectors: { ":root[data-motion='reduced'] &": { animation: "none" } },
});

export const summary = style({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) auto",
  alignItems: "center",
  gap: vars.space.s3,
});

export const summaryText = style({
  margin: 0,
  color: vars.color.text,
  fontSize: vars.type.body.size,
  lineHeight: vars.type.body.line,
  overflowWrap: "anywhere",
});

export const summaryLine = style({ display: "flex", flexWrap: "wrap", alignItems: "center", gap: vars.space.s2, minWidth: 0 });

/** "1 needs sign-in": a terracotta chip, the one thing in the line that needs you. */
export const needsChip = style({
  display: "inline-flex",
  alignItems: "center",
  minHeight: vars.size.badge,
  padding: `0 ${vars.space.s3}`,
  borderRadius: vars.radius.pill,
  background: vars.color.terraDim,
  color: vars.color.terraText,
  fontSize: vars.type.tag.size,
  fontWeight: vars.type.tag.weight,
});

/** Groups in a fold (the list, the adds, Sharing): air and a hairline between them. */
export const groups = style({ display: "flex", flexDirection: "column", gap: vars.space.s7, minWidth: 0 });
export const group = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
  minWidth: 0,
  selectors: { [`${groups} > & + &`]: { borderTop: `${vars.size.hairline} solid ${vars.color.line}`, paddingTop: vars.space.s6 } },
});
export const groupHead = style({ ...label, margin: 0 });

export const dot = style({
  display: "inline-block",
  flex: "none",
  width: vars.size.dot,
  height: vars.size.dot,
  marginRight: vars.space.s2,
  borderRadius: vars.radius.pill,
  background: vars.color.faint,
  selectors: { "&[data-online='true']": { background: vars.color.greenText } },
});

/** The row's state line: never wraps (an ellipsis instead), at any sheet width. */
export const state = style({ display: "flex", alignItems: "center", minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" });
export const uses = style({ color: vars.color.mut, fontSize: vars.type.small.size, lineHeight: vars.type.small.line });

const arrive = keyframes({ from: { background: vars.color.greenDim }, to: { background: vars.color.s1 } });
/** A device that just paired: a green wash that fades into the row. */
export const fresh = style(moving(`${arrive} ${vars.duration.big} ${vars.curve.out}`));

/** What bots may use: capability rows, one column in the sheet, two where there's room. */
export const lend = style({ display: "flex", flexDirection: "column", gap: vars.space.s3, margin: 0, padding: 0, border: "none", minWidth: 0 });
export const caps = style({
  display: "grid",
  gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, calc(${vars.size.measure} * 0.9)), 1fr))`,
  gap: vars.space.s2,
  minWidth: 0,
});
export const cap = style({ display: "flex", flexDirection: "column", gap: vars.space.s1, minWidth: 0 });
/** Real computer: the dangerous one, set apart under a hairline. */
export const caution = style([cap, { borderTop: `${vars.size.hairline} solid ${vars.color.line}`, paddingTop: vars.space.s3 }]);
export const paused = style({ display: "flex", flexWrap: "wrap", alignItems: "center", gap: vars.space.s3 });

export const adds = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s2 });
globalStyle(`${adds} > button[aria-expanded='true']`, {
  background: vars.color.s1,
  boxShadow: `inset 0 0 0 ${vars.size.hairline} ${vars.color.line2}`,
});

/** The code card: centred, the QR on top, then the code with its ring, then its buttons. */
export const pair = style({
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: vars.space.s4,
  padding: `${vars.space.s3} ${vars.space.s5} ${vars.space.s5}`,
  borderRadius: vars.radius.r3,
  background: vars.color.s2,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  minWidth: 0,
  textAlign: "center",
});
/** The card's head: what it is, and Close, above the QR (never over it). */
export const pairHead = style({ alignSelf: "stretch", display: "flex", alignItems: "center", justifyContent: "space-between", gap: vars.space.s3, minWidth: 0 });
export const pairText = style({ display: "flex", flexDirection: "column", alignItems: "center", gap: vars.space.s2, minWidth: 0, maxWidth: vars.size.measure });
export const codeRow = style({ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "center", gap: vars.space.s4 });
export const codeText = style({ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: vars.space.s1 });

/** Core's QR on cream paper with dark ink in both themes, so any camera reads it. */
export const qr = style({
  width: vars.size.qr,
  maxWidth: "100%",
  aspectRatio: "1",
  padding: vars.space.s3,
  borderRadius: vars.radius.r2,
  background: vars.color.qrPaper,
  transition: `opacity ${vars.duration.card} ${vars.curve.out}`,
  selectors: { "&[data-gone='true']": { opacity: vars.opacity.disabled } },
});
globalStyle(`${qr} svg`, { display: "block", width: "100%", height: "100%" });
globalStyle(`${qr} svg rect`, { fill: vars.color.qrPaper });
globalStyle(`${qr} svg path`, { fill: vars.color.qrInk });
/** A QR-shaped outline while the code is on its way. */
export const qrWait = style({ width: vars.size.qr, maxWidth: "100%", aspectRatio: "1", borderRadius: vars.radius.r2, background: vars.color.s4 });

export const code = style({
  margin: 0,
  color: vars.color.fg,
  fontFamily: vars.font.mono,
  fontSize: vars.type.title.size,
  fontWeight: vars.weight.semibold,
  fontVariantNumeric: vars.type.timer.numeric,
  letterSpacing: vars.type.chip.tracking,
  outline: "none",
});

export const address = style({ margin: 0, color: vars.color.fg, fontFamily: vars.font.mono, fontSize: vars.type.mono.size, overflowWrap: "anywhere" });

export const timer = style({
  color: vars.color.fg,
  fontSize: vars.type.timer.size,
  fontWeight: vars.type.timer.weight,
  fontVariantNumeric: vars.type.timer.numeric,
});

/** Core's install lines: a 4-line mono well with a hairline (DESIGN §10.6). */
export const well = style({
  margin: 0,
  padding: vars.space.s3,
  listStyle: "none",
  display: "flex",
  flexDirection: "column",
  fontFamily: vars.font.mono,
  fontSize: vars.type.mono.size,
  lineHeight: vars.type.mono.line,
  maxHeight: `calc(${vars.type.mono.size} * ${vars.type.mono.line} * 4 + ${vars.space.s3} * 2)`,
  overflow: "hidden",
  borderRadius: vars.radius.r2,
  borderTop: `${vars.size.hairline} solid ${vars.color.line}`,
  background: vars.color.term,
  color: vars.color.termFg,
  overflowWrap: "anywhere",
});
const lineIn = keyframes({ from: { opacity: 0, transform: `translateY(${vars.space.s2})` }, to: { opacity: 1, transform: "none" } });
export const wellLine = style(moving(`${lineIn} ${vars.duration.card} ${vars.curve.out}`));

/** One quiet line for a computer that is offline: no cards it can't act on. */
export const offline = style({ display: "flex", flexDirection: "column", gap: vars.space.s1, minWidth: 0 });

/** A fold that moves with motion (Fold): no CSS entrance on top of it; it clips only while moving. */
export const folding = style({
  selectors: {
    "&&": { animation: "none" },
    "&[data-moving='true']": { overflow: "hidden" },
  },
});

/** Forget's first step: quiet, but red, so the way to the confirm already reads as a removal. */
export const dangerQuiet = style({ selectors: { "&&": { color: vars.color.redText } } });

/** A status that needs you ("Not signed in"): terracotta, like the summary's chip. */
export const needsYou = style({ selectors: { "&&": { color: vars.color.terraText } } });
