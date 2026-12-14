/**
 * S09: the Inbox in B+ "Paper plus". Segments are a quiet pill bar; filters are small chips; each
 * row is paper with the bot's face, a source line, its words and a time. Amber marks what waits
 * on you (BRIEF §1). A deep-linked row rings once so the eye finds it (#10).
 */
import { globalStyle, keyframes, style } from "@vanilla-extract/css";
import { vars } from "../../design/theme.css";
import { tokens } from "../../design/tokens";
import { FLOAT_CLEARANCE } from "../../shell/shell.css";
import * as ui from "../../ui/ui.css";

const focusRing = { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap } as const;

/** Touch (DESIGN §4.3): 48 dp targets where the pointer is a finger. */
const TOUCH = "(pointer: coarse)";

export const segments = style({
  display: "flex",
  flexWrap: "wrap",
  gap: vars.space.s2,
  padding: vars.space.s1,
  borderRadius: vars.radius.pill,
  background: vars.color.s2,
  alignSelf: "flex-start",
  maxWidth: "100%",
});
export const segment = style({
  position: "relative",
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s2,
  minHeight: vars.size.control,
  padding: `0 ${vars.space.s5}`,
  borderRadius: vars.radius.pill,
  color: vars.color.mut,
  "@media": { [TOUCH]: { minHeight: vars.size.controlTouch } },
  fontSize: vars.type.small.size,
  fontWeight: vars.weight.medium,
  textDecoration: "none",
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}, color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    '&[aria-current="page"]': { color: vars.color.fg },
    "&:hover": { color: vars.color.fg },
    "&:focus-visible": focusRing,
  },
});
/** The raised pill under the current segment: one shape that glides to the one you pick (S09 m7). */
export const segPill = style({
  position: "absolute",
  inset: 0,
  borderRadius: vars.radius.pill,
  background: vars.color.s1,
  boxShadow: vars.elevation.e1.shadow,
});
/** A segment's words and count sit over its pill. */
export const segLabel = style({ position: "relative", display: "inline-flex", alignItems: "center", gap: vars.space.s2 });
export const count = style({
  display: "inline-grid",
  placeItems: "center",
  minWidth: vars.size.badge,
  height: vars.size.badge,
  padding: `0 ${vars.space.s1}`,
  borderRadius: vars.radius.pill,
  // Terracotta is "needs you" (BRIEF §1), the same as the top bar's count.
  background: vars.color.terraText,
  color: vars.color.inkFg,
  fontSize: vars.type.tiny.size,
  fontWeight: vars.weight.semibold,
  fontVariantNumeric: vars.type.timer.numeric,
});

export const filters = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s3 });
export const filter = style({
  minHeight: vars.size.control,
  minWidth: vars.size.control,
  "@media": { [TOUCH]: { minHeight: vars.size.controlTouch, minWidth: vars.size.controlTouch } },
  padding: `0 ${vars.space.s4}`,
  borderRadius: vars.radius.pill,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  background: "transparent",
  color: vars.color.text,
  font: "inherit",
  fontSize: vars.type.small.size,
  cursor: "pointer",
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    '&[aria-pressed="true"]': { background: vars.color.fg, color: vars.color.inkFg, borderColor: vars.color.fg },
    "&:hover": { background: vars.color.s2 },
    '&[aria-pressed="true"]:hover': { background: vars.color.fg },
    "&:focus-visible": focusRing,
  },
});

export const list = style({ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: vars.space.s2 });

export const row = style({
  display: "grid",
  gridTemplateColumns: "auto 1fr auto",
  alignItems: "start",
  columnGap: vars.space.s4,
  rowGap: vars.space.s2,
  padding: `${vars.space.s3} ${vars.space.s4}`,
  borderRadius: vars.radius.card,
  background: vars.color.s1,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  color: vars.color.text,
  position: "relative",
  scrollMarginTop: vars.space.s8,
  // Clear of the floating ask layer on compact (S09 B2); it costs nothing wider up.
  scrollMarginBottom: FLOAT_CLEARANCE,
  // `translate` and `scale`, not `transform`: motion owns the row's transform (its arrival).
  transition: `border-color ${vars.duration.card} ${vars.curve.out}, box-shadow ${vars.duration.tap} ${vars.curve.out}, translate ${vars.duration.tap} ${vars.curve.out}, scale ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    '&[data-new="true"]': { borderColor: vars.color.line2 },
  },
});
const breathe = keyframes({ "0%": { opacity: vars.opacity.breatheLow }, "50%": { opacity: 1 }, "100%": { opacity: vars.opacity.breatheLow } });

/** BRIEF §1: the one glow, behind the face of a bot that waits on you. */
export const faceGlow = style({
  position: "relative",
  display: "inline-grid",
  borderRadius: vars.radius.pill,
  selectors: {
    "&[data-glow]::before": {
      content: '""',
      position: "absolute",
      inset: `calc(-1 * ${vars.space.s1})`,
      borderRadius: vars.radius.pill,
      background: vars.color.terraDim,
      boxShadow: `0 0 ${vars.space.s3} ${vars.space.s1} ${vars.color.terraDim}`,
      pointerEvents: "none",
    },
    '&[data-glow="breathe"]::before': { animation: `${breathe} ${vars.duration.breathe} ${vars.curve.soft} infinite` },
  },
});
export const inPlace = style({ gridColumn: "1 / -1", position: "relative", zIndex: 1 });
export const main = style({ minWidth: 0, display: "flex", flexDirection: "column", gap: vars.space.s1 });
export const source = style({
  color: vars.color.mut,
  fontSize: vars.type.chip.size,
  fontWeight: vars.type.chip.weight,
  letterSpacing: vars.type.chip.tracking,
  selectors: { [`${row}[data-tone="urgent"] &`]: { color: vars.color.terraText } },
});
export const title = style({
  display: "flex",
  alignItems: "flex-start",
  gap: vars.space.s2,
  padding: 0,
  border: "none",
  background: "transparent",
  color: vars.color.fg,
  font: "inherit",
  fontSize: vars.type.body.size,
  lineHeight: vars.type.body.line,
  fontWeight: vars.weight.medium,
  textAlign: "start",
  cursor: "pointer",
  overflowWrap: "anywhere",
  borderRadius: vars.radius.r1,
  maxWidth: "100%",
  selectors: {
    // The whole card is the row's target, not just its words (S09 M4); its own controls sit above.
    "&::after": { content: '""', position: "absolute", inset: 0, borderRadius: vars.radius.card },
    "&:focus-visible": focusRing,
  },
});
/** A title's words; an open thread shows its last message below, so they keep one line. */
export const titleText = style({
  minWidth: 0,
  selectors: { [`${title}[data-open="true"] &`]: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } },
});
export const chevron = style({
  display: "inline-grid",
  placeItems: "center",
  flex: "none",
  height: vars.type.body.line,
  color: vars.color.mut,
  transition: `rotate ${vars.duration.tap} ${vars.curve.out}`,
  selectors: { [`${title}[aria-expanded="true"] &`]: { rotate: "180deg" } },
});
/** Hover lifts the card a hair with a deeper shadow; a press squeezes it (MOTION §4). */
globalStyle(`${row}:has(> div > ${title}:hover)`, { translate: `0 calc(-1 * ${vars.size.hairline} * ${String(tokens.motion.hoverLift)})`, boxShadow: vars.elevation.e2.shadow });
globalStyle(`${row}:has(> div > ${title}:active)`, { scale: vars.pressScale });
export const unfold = style({ position: "relative", zIndex: 1 });
export const unfoldWide = style({ position: "relative", zIndex: 1, gridColumn: "1 / -1" });
export const plainTitle = style({ margin: 0, color: vars.color.fg, fontWeight: vars.weight.medium, overflowWrap: "anywhere" });
export const body = style({ margin: 0, color: vars.color.text, fontSize: vars.type.small.size, lineHeight: vars.type.small.line, whiteSpace: "pre-wrap", overflowWrap: "anywhere" });
export const meta = style({ display: "flex", alignItems: "center", gap: vars.space.s2, color: vars.color.mut, fontSize: vars.type.chip.size, fontVariantNumeric: vars.type.timer.numeric, whiteSpace: "nowrap" });
export const dot = style({ width: vars.size.dot, height: vars.size.dot, borderRadius: vars.radius.pill, background: vars.color.amber, flex: "none" });
export const actions = style({ gridColumn: "2 / -1", position: "relative", zIndex: 1, display: "flex", flexWrap: "wrap", gap: vars.space.s3 });
/**
 * An item's chips show on hover or focus where there is a mouse (S09 M5), so a list of items isn't
 * a wall of buttons; on touch they stay, and the card also swipes.
 */
globalStyle(`${actions}[data-reveal="hover"]`, {
  "@media": { "(hover: hover) and (pointer: fine)": { opacity: 0, transition: `opacity ${vars.duration.tap} ${vars.curve.out}` } },
});
globalStyle(`${row}:hover ${actions}[data-reveal="hover"], ${row}:focus-within ${actions}[data-reveal="hover"]`, {
  "@media": { "(hover: hover) and (pointer: fine)": { opacity: 1 } },
});
/** A real chip (DESIGN §4.3): quiet and small, with a full 44 px target from its ::before. */
export const chip = style({
  position: "relative",
  display: "inline-flex",
  alignItems: "center",
  height: vars.size.chip,
  padding: `0 ${vars.space.s3}`,
  borderRadius: vars.radius.pill,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  background: "transparent",
  color: vars.color.text,
  font: "inherit",
  fontSize: vars.type.chip.size,
  fontWeight: vars.type.chip.weight,
  cursor: "pointer",
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}, transform ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    "&::before": { content: '""', position: "absolute", inset: `calc((${vars.size.chip} - ${vars.size.control}) / 2) 0` },
    "&:hover": { background: vars.color.s2 },
    "&:active": { transform: `scale(${String(tokens.motion.pressScale)})` },
    "&:focus-visible": focusRing,
  },
  // A finger gets the full 48 (DESIGN §4.3).
  "@media": { [TOUCH]: { selectors: { "&::before": { inset: `calc((${vars.size.chip} - ${vars.size.controlTouch}) / 2) 0` } } } },
});
export const primary = style([ui.button.primary]);

export const thread = style({
  gridColumn: "1 / -1",
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
  paddingTop: vars.space.s3,
  borderTop: `${vars.size.hairline} solid ${vars.color.line}`,
});
export const bubbles = style({ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: vars.space.s2 });
export const bubble = style({
  maxWidth: "85%",
  padding: `${vars.space.s2} ${vars.space.s4}`,
  borderRadius: vars.radius.r3,
  background: vars.color.s2,
  color: vars.color.text,
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
  alignSelf: "flex-start",
  selectors: {
    '&[data-mine="true"]': { alignSelf: "flex-end", background: vars.color.fg, color: vars.color.inkFg },
    // A call: the bot on the left on paper, the other side on the right; the ink bubble is only ever you.
    '&[data-who="bot"]': { alignSelf: "flex-start", background: vars.color.s2 },
    '&[data-who="peer"]': { alignSelf: "flex-end", background: vars.color.s3 },
  },
});
export const speaker = style({ display: "block", color: vars.color.mut, fontSize: vars.type.chip.size, fontWeight: vars.type.chip.weight });
export const replyForm = style({ display: "flex", gap: vars.space.s2, alignItems: "flex-end" });
export const field = style({
  flex: 1,
  minWidth: 0,
  minHeight: vars.size.control,
  padding: `${vars.space.s2} ${vars.space.s4}`,
  borderRadius: vars.radius.r2,
  border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
  background: vars.color.bg,
  color: vars.color.fg,
  font: "inherit",
  fontSize: vars.type.small.size,
  selectors: { "&:focus-visible": focusRing, "&::placeholder": { color: vars.color.mut } },
});

export const drop = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
  padding: vars.space.s5,
  borderRadius: vars.radius.card,
  border: `${vars.size.hairline} dashed ${vars.color.line2}`,
  background: vars.color.s1,
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}, border-color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: { '&[data-over="true"]': { background: vars.color.s2, borderColor: vars.color.blue } },
});
globalStyle(`${drop} ${row}`, { border: "none", background: "transparent", paddingInline: 0 });
export const hint = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.small.size, lineHeight: vars.type.small.line });
export const hiddenInput = style({ position: "absolute", width: vars.size.hairline, height: vars.size.hairline, opacity: 0, overflow: "hidden" });
export const status = style({
  display: "inline-flex",
  alignItems: "center",
  height: vars.size.chip,
  padding: `0 ${vars.space.s3}`,
  borderRadius: vars.radius.pill,
  fontSize: vars.type.chip.size,
  fontWeight: vars.type.chip.weight,
  alignSelf: "flex-start",
  background: vars.color.greenDim,
  color: vars.color.greenText,
  selectors: {
    '&[data-tone="needs"]': { background: vars.color.amberDim, color: vars.color.amberText },
    '&[data-tone="bad"]': { height: "auto", minHeight: vars.size.chip, background: vars.color.redDim, color: vars.color.redText, overflowWrap: "anywhere" },
  },
});
/** A capture's file glyph (or its picture) where a face would be. */
export const glyph = style({
  display: "inline-grid",
  placeItems: "center",
  width: vars.size.faceRow,
  height: vars.size.faceRow,
  borderRadius: vars.radius.pill,
  background: vars.color.s2,
  color: vars.color.mut,
  objectFit: "cover",
});
/** Send to: the team's faces, each a full target. */
export const faceButton = style({
  display: "inline-grid",
  placeItems: "center",
  minWidth: vars.size.control,
  minHeight: vars.size.control,
  padding: 0,
  border: "none",
  borderRadius: vars.radius.pill,
  background: "transparent",
  cursor: "pointer",
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: { "&:hover": { background: vars.color.s2 }, "&:focus-visible": focusRing },
});
/** The whole Inbox takes a dropped file (P.inbox-capture). */
export const dropPage = style({
  borderRadius: vars.radius.card,
  outline: `${vars.size.hairline} dashed transparent`,
  outlineOffset: vars.space.s2,
  transition: `outline-color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: { '&[data-over="true"]': { outlineColor: vars.color.blue } },
});
export const sendTo = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s2 });
