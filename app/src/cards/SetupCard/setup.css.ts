/**
 * Setup cards (S11, SETUP-CHAT §3): a paper card with the asking bot's small face, a serif title,
 * a one-line why, fields, one ink main action and Later. Done squishes into a green pill.
 */
import { keyframes, style } from "@vanilla-extract/css";
import { vars } from "../../design/theme.css";
import * as ui from "../../ui/ui.css";

const focus = { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap };

export const card = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s4,
  margin: 0,
  width: "100%",
  maxWidth: vars.size.measure,
  padding: vars.space.s5,
  borderRadius: vars.radius.card,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  background: vars.color.s1,
  boxShadow: vars.elevation.e1.shadow,
});

export const head = style({ display: "flex", alignItems: "center", gap: vars.space.s3 });
export const titles = style({ display: "flex", flexDirection: "column", gap: vars.space.s1, minWidth: 0 });
export const title = style({ margin: 0, color: vars.color.fg, fontFamily: vars.type.title.family, fontSize: vars.type.title.size, lineHeight: vars.type.title.line, fontWeight: "normal" });
export const why = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.small.size, lineHeight: vars.type.small.line });

const glowPulse = keyframes({ "0%, 100%": { opacity: vars.opacity.track }, "50%": { opacity: 1 } });
/** The face's glow pulses only while the card waits for you. */
export const faceWrap = style({
  position: "relative",
  display: "inline-grid",
  flexShrink: 0,
  borderRadius: vars.radius.pill,
  selectors: {
    "&[data-waiting='true']::after": {
      content: "''",
      position: "absolute",
      inset: `calc(-1 * ${vars.space.s1})`,
      borderRadius: vars.radius.pill,
      boxShadow: `0 0 ${vars.space.s4} ${vars.color.glow}`,
      animation: `${glowPulse} ${vars.duration.breathe} ${vars.curve.soft} infinite`,
      pointerEvents: "none",
    },
  },
  "@media": { "(prefers-reduced-motion: reduce)": { selectors: { "&[data-waiting='true']::after": { animation: "none" } } } },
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
export const pill = style({ display: "flex" });

export const ticks = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s4, border: "none", margin: 0, padding: 0 });
export const tick = style({ display: "inline-flex", alignItems: "center", gap: vars.space.s2, minHeight: vars.size.control, color: vars.color.fg, fontSize: vars.type.body.size, cursor: "pointer" });
export const box = style({ width: vars.size.check, height: vars.size.check, accentColor: vars.color.fg, cursor: "pointer" });

// ── the device code card ───────────────────────────────────────────────────
export const codeRow = style({ display: "flex", alignItems: "center", gap: vars.space.s5 });
export const ring = style({ position: "relative", display: "inline-grid", placeItems: "center", flexShrink: 0, width: vars.size.ring, height: vars.size.ring });
export const ringSvg = style({ position: "absolute", inset: 0, width: "100%", height: "100%", transform: "rotate(-90deg)" });
export const ringTrack = style({ fill: "none", stroke: vars.color.line, strokeWidth: vars.size.ringStroke });
export const ringLeft = style({ fill: "none", stroke: vars.color.terra, strokeWidth: vars.size.ringStroke, strokeLinecap: "round" });
export const code = style({
  margin: 0,
  color: vars.color.fg,
  fontFamily: vars.font.mono,
  fontSize: vars.type.title.size,
  letterSpacing: vars.type.label.tracking,
  fontVariantNumeric: vars.type.timer.numeric,
});
export const timer = style({ color: vars.color.mut, fontSize: vars.type.small.size, fontVariantNumeric: vars.type.timer.numeric });
export const lock = style({ color: vars.color.mut, fontSize: vars.type.title.size });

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
export const brainStatus = style({
  color: vars.color.mut,
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
  selectors: { "[data-ready='true'] &": { color: vars.color.greenText } },
});
