/**
 * Setup cards (S11, SETUP-CHAT §3): a paper card with the asking bot's small face, a serif title,
 * a one-line why, fields, one ink main action and Later. Done squishes into a green pill.
 */
import { keyframes, style } from "@vanilla-extract/css";
import { vars } from "../../design/theme.css";
import * as ui from "../../ui/ui.css";
import { cardShell } from "../cards.css";

const focus = { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap };

export const card = style({ ...cardShell, width: "100%" });
/** On the Wake page a fix card fills the column it sits in. */
export const cardWide = style({ ...cardShell, width: "100%", maxWidth: "none" });
/**
 * A card's place in the thread: the open card and its pill share it, so the thread squishes, never
 * jumps. They cross in one grid cell (`stage`): AnimatePresence's popLayout would place the leaving
 * card with an inline <style>, which the strict style-src blocks.
 */
export const slot = style({ display: "grid", justifyItems: "start", transformOrigin: "left center" });
export const stage = style({ gridArea: "1 / 1", minWidth: 0 });

export const head = style({ display: "flex", alignItems: "center", gap: vars.space.s3 });
export const titles = style({ display: "flex", flexDirection: "column", gap: vars.space.s1, minWidth: 0 });
export const title = style({ margin: 0, color: vars.color.fg, fontFamily: vars.type.title.family, fontSize: vars.type.title.size, lineHeight: vars.type.title.line, fontWeight: vars.type.title.weight });
export const why = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.small.size, lineHeight: vars.type.small.line });

const glowPulse = keyframes({ "0%, 100%": { opacity: vars.opacity.track }, "50%": { opacity: 1 } });
/**
 * The face's glow pulses only on the card that waits for you. Reduced motion keeps the meaning as
 * a still terracotta ring (MOTION §2), not a frozen blur.
 */
export const faceWrap = style({
  position: "relative",
  display: "inline-grid",
  flexShrink: 0,
  borderRadius: vars.radius.pill,
  selectors: {
    "&[data-waiting='true']::after": {
      content: "''",
      position: "absolute",
      inset: `calc(-1 * ${vars.space.s2})`,
      borderRadius: vars.radius.pill,
      boxShadow: `0 0 ${vars.space.s7} ${vars.color.glow}`,
      animation: `${glowPulse} ${vars.duration.breathe} ${vars.curve.soft} infinite`,
      pointerEvents: "none",
    },
  },
  "@media": {
    "(prefers-reduced-motion: reduce)": {
      selectors: { "&[data-waiting='true']::after": { animation: "none", inset: 0, boxShadow: `0 0 0 ${vars.size.underline} ${vars.semantic.needsYou}` } },
    },
  },
});

export const fields = style({ display: "flex", flexDirection: "column", gap: vars.space.s3 });
export const field = style({ display: "flex", flexDirection: "column", gap: vars.space.s1 });
export const label = style({ color: vars.color.mut, fontSize: vars.type.small.size, fontWeight: vars.weight.medium });
export const input = style({
  minHeight: vars.size.control,
  padding: `0 ${vars.space.s4}`,
  borderRadius: vars.radius.pill,
  border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
  background: vars.color.bg,
  color: vars.color.fg,
  fontFamily: vars.font.sans,
  fontSize: vars.type.body.size,
  selectors: { "&:focus-visible": focus },
});
export const textarea = style([input, { minHeight: 0, padding: `${vars.space.s3} ${vars.space.s4}`, borderRadius: vars.radius.card, resize: "vertical", lineHeight: vars.type.body.line }]);
export const details = style({ display: "flex", flexDirection: "column", gap: vars.space.s1, margin: 0, padding: 0, listStyle: "none", color: vars.color.text, fontSize: vars.type.small.size, lineHeight: vars.type.small.line });
export const timeChips = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s2 });
export const timeChip = style([
  ui.chip,
  {
    minHeight: vars.size.control,
    borderStyle: "solid",
    borderColor: vars.color.controlLine,
    color: vars.color.fg,
    fontVariantNumeric: vars.type.timer.numeric,
    selectors: {
      "&[aria-checked='true']": { background: vars.color.fg, color: vars.color.inkFg, borderColor: vars.color.fg },
      "&:focus-visible": focus,
    },
  },
]);
export const text = style({ margin: 0, color: vars.color.text, fontSize: vars.type.body.size, lineHeight: vars.type.body.line });

export const actions = style({ display: "flex", flexWrap: "wrap", alignItems: "center", gap: vars.space.s3 });
export const main = style([ui.button.primary]);
export const quiet = style([ui.button.quiet]);
export const error = style({ margin: 0, color: vars.color.redText, fontSize: vars.type.small.size });
export const waiting = style({
  display: "inline-flex",
  alignItems: "center",
  alignSelf: "flex-start",
  minHeight: vars.size.control,
  padding: `0 ${vars.space.s6}`,
  borderRadius: vars.radius.pill,
  background: vars.color.amberDim,
  color: vars.color.amberText,
  fontSize: vars.type.button.size,
});
export const pill = style({ display: "flex", transformOrigin: "left center" });
/** Skipped: a quiet line, no fill and no "stop" glyph (DESIGN §4.5 uses "–"). */
export const skipped = style({ color: vars.color.faint, fontSize: vars.type.small.size, lineHeight: vars.type.small.line });
export const signed = style({ display: "inline-flex", alignItems: "center", gap: vars.space.s3, transformOrigin: "left center" });
export const srOnly = ui.srOnly;

// ── a connection's scopes ──────────────────────────────────────────────────
export const scopes = style({ display: "flex", flexWrap: "wrap", alignItems: "center", gap: vars.space.s3 });
export const fixedScope = style([ui.pillBase, { gap: vars.space.s1, color: vars.color.mut, background: vars.color.s3 }]);
export const scopeToggle = style([
  ui.chip,
  {
    minHeight: vars.size.control,
    borderStyle: "solid",
    borderColor: vars.color.controlLine,
    color: vars.color.fg,
    selectors: {
      "&[aria-pressed='true']": { background: vars.color.fg, color: vars.color.inkFg, borderColor: vars.color.fg },
      "&:focus-visible": focus,
    },
  },
]);

// ── the vault card's key ───────────────────────────────────────────────────
export const keyBadge = style({ display: "inline-grid", placeItems: "center", flexShrink: 0, width: vars.size.faceRow, height: vars.size.faceRow, borderRadius: vars.radius.pill, background: vars.color.s3, color: vars.color.mut });
export const keyIcon = style({ width: vars.size.glyph, height: vars.size.glyph, strokeWidth: vars.size.dotLine });

// ── a card on its way ──────────────────────────────────────────────────────
const appear = keyframes({ from: { opacity: 0 }, to: { opacity: 1 } });
export const ghost = style({
  ...cardShell,
  width: "100%",
  minHeight: vars.size.threadRow,
  boxShadow: "none",
  background: "transparent",
  borderStyle: "dashed",
  // Shown only after skeletonDelay, so a quick answer never flashes an outline.
  animation: `${appear} ${vars.duration.fade} linear ${vars.duration.skeletonDelay} both`,
});
const bar = { display: "block", height: vars.size.skeletonBar, borderRadius: vars.radius.pill, background: vars.color.s3 } as const;
export const ghostHead = style({ ...bar, width: "40%" });
export const ghostLine = style({ ...bar, width: "80%" });
export const ghostLineShort = style({ ...bar, width: "60%" });

// ── the device code card ───────────────────────────────────────────────────
export const codeRow = style({ display: "flex", alignItems: "center", gap: vars.space.s5 });
export const ring = style({ position: "relative", display: "inline-grid", placeItems: "center", flexShrink: 0, width: vars.size.ring, height: vars.size.ring });
export const ringSvg = style({ position: "absolute", inset: 0, width: "100%", height: "100%", transform: "rotate(-90deg)" });
export const ringTrack = style({ fill: "none", stroke: vars.color.line, strokeWidth: vars.size.ringStroke });
export const ringLeft = style({
  fill: "none",
  stroke: vars.color.terra,
  strokeWidth: vars.size.ringStroke,
  strokeLinecap: "round",
  // The ring runs down smoothly between the seconds; reduced motion steps it.
  transition: `stroke-dashoffset ${vars.duration.tick} linear`,
  "@media": { "(prefers-reduced-motion: reduce)": { transition: "none" } },
});
export const code = style({
  margin: 0,
  color: vars.color.fg,
  fontFamily: vars.font.mono,
  fontSize: vars.type.title.size,
  letterSpacing: vars.type.label.tracking,
  fontVariantNumeric: vars.type.timer.numeric,
});
export const timer = style({ color: vars.color.mut, fontSize: vars.type.small.size, fontVariantNumeric: vars.type.timer.numeric });


// ── the brain picker ───────────────────────────────────────────────────────
export const brains = style({ display: "grid", gridTemplateColumns: `repeat(auto-fill, minmax(${vars.size.brainTile}, 1fr))`, gap: vars.space.s3 });
export const brainTile = style({
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: vars.space.s1,
  minHeight: vars.size.control,
  padding: vars.space.s4,
  borderRadius: vars.radius.card,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  background: vars.color.s2,
  color: vars.color.fg,
  textAlign: "start",
  cursor: "pointer",
  transition: `background ${vars.duration.tap}, border-color ${vars.duration.tap}`,
  selectors: {
    "&:hover": { background: vars.color.s3 },
    "&:focus-visible": focus,
    "&[aria-checked='true']": { borderColor: vars.color.fg, background: vars.color.s3, boxShadow: `inset 0 0 0 ${vars.size.hairline} ${vars.color.fg}` },
  },
});
export const brainName = style({ fontSize: vars.type.body.size, fontWeight: vars.weight.medium });
export const brainPick = style({ display: "flex", flexDirection: "column", gap: vars.space.s3 });
export const empty = style({ display: "flex", alignItems: "center", flexWrap: "wrap", gap: vars.space.s3 });
export const vendors = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s2 });
export const vendor = style([
  ui.chip,
  {
    minHeight: vars.size.control,
    borderStyle: "solid",
    borderColor: vars.color.controlLine,
    color: vars.color.fg,
    selectors: {
      "&[aria-checked='true']": { background: vars.color.fg, color: vars.color.inkFg, borderColor: vars.color.fg },
      "&:focus-visible": focus,
    },
  },
]);
export const brainStatus = style({
  color: vars.color.mut,
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
  selectors: { "[data-ready='true'] &": { color: vars.color.greenText } },
});
