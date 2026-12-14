/**
 * The setup page (S11): Stage mode, no bars. The look and the brain on one calm paper column;
 * then the setup chat with its glance strip; then You're set.
 */
import { globalStyle, style } from "@vanilla-extract/css";
import { vars } from "../../design/theme.css";
import { Z } from "../../shell/layout";
import * as ui from "../../ui/ui.css";

const focus = { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap };

export const stage = style({
  flex: 1,
  minHeight: 0,
  // The frame's centre column lets a page grow with its content (S02); setup fills the height and
  // scrolls itself, so Paused centres and the setup chat's composer sits at the foot.
  alignSelf: "stretch",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  overflowY: "auto",
  // No fill of its own: the shell's grained paper shows through (BRIEF §2).
});
/** Paused: the same stage, its column centred in the height. */
export const stageCentred = style([stage, { justifyContent: "center" }]);

export const column = style({
  width: "100%",
  maxWidth: vars.size.setupPage,
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s6,
  padding: `${vars.space.s8} ${vars.space.s6} ${vars.space.s9}`,
});

/** While Core answers: the page's shape (a face, then lines), not a generic list. */
export const loadingFace = style({ alignSelf: "center", width: vars.size.facePanel, height: vars.size.facePanel, borderRadius: vars.radius.pill, background: vars.color.s3 });
/** The hero face, with room for the wake particles around it. */
export const heroFace = style({ position: "relative", display: "inline-grid", placeItems: "center" });
export const faceSlot = style({ display: "inline-grid", placeItems: "center" });
export const hero = style({ display: "flex", flexDirection: "column", alignItems: "center", gap: vars.space.s4, textAlign: "center" });
export const h1 = style({
  margin: 0,
  fontFamily: vars.type.display.family,
  fontSize: vars.type.h1.size,
  fontWeight: vars.type.h1.weight,
  lineHeight: vars.type.h1.line,
  letterSpacing: vars.type.h1.tracking,
  color: vars.color.fg,
});
export const lede = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.body.size, lineHeight: vars.type.body.line, textWrap: "pretty" });

export const section = style({ display: "flex", flexDirection: "column", gap: vars.space.s3 });
export const sectionTitle = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.label.size, letterSpacing: vars.type.label.tracking, textTransform: vars.type.label.transform, fontWeight: vars.type.label.weight });

export const chips = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s2 });
export const chip = style([
  ui.chip,
  {
    // A choice, not a suggestion: a solid edge at full touch height (the dashed chip is S05's prompt chip).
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

export const swatches = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s3 });
export const swatch = style({
  width: vars.size.control,
  height: vars.size.control,
  borderRadius: vars.radius.pill,
  border: "none",
  cursor: "pointer",
  transition: `transform ${vars.duration.tap}`,
  selectors: {
    "&[aria-checked='true']": { outline: `${vars.size.underline} solid ${vars.color.fg}`, outlineOffset: vars.size.focusGap, transform: `scale(${vars.swellScale})` },
    "&:focus-visible": focus,
  },
  "@media": { "(prefers-reduced-motion: reduce)": { transition: "none", selectors: { "&[aria-checked='true']": { transform: "none" } } } },
});

export const input = style({
  minHeight: vars.size.control,
  padding: `0 ${vars.space.s4}`,
  borderRadius: vars.radius.pill,
  border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
  background: vars.color.s1,
  color: vars.color.fg,
  fontFamily: vars.font.sans,
  fontSize: vars.type.body.size,
  selectors: { "&:focus-visible": focus },
});
export const textarea = style([
  input,
  {
    minHeight: vars.size.control,
    padding: `${vars.space.s3} ${vars.space.s4}`,
    borderRadius: vars.radius.card,
    lineHeight: vars.type.body.line,
    resize: "none",
    fieldSizing: "content",
  },
]);
export const hint = style({ margin: 0, color: vars.color.faint, fontSize: vars.type.small.size });

export const wake = style([ui.button.primary, { alignSelf: "center", width: "100%", maxWidth: vars.size.measure }]);
/** Wake stays in reach while the page scrolls (UI M4): it sits on a paper fade at the bottom. */
export const wakeBar = style({
  position: "sticky",
  bottom: 0,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: vars.space.s2,
  paddingBlock: vars.space.s4,
  background: `linear-gradient(to bottom, transparent, ${vars.color.bg} ${vars.space.s4})`,
});
export const fixNote = style({ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: vars.space.s2 });
export const details = style({ color: vars.color.mut, fontSize: vars.type.small.size });
globalStyle(`${details} > summary`, { cursor: "pointer", minHeight: vars.size.chip, display: "flex", alignItems: "center" });
export const stack = style({ display: "flex", flexDirection: "column", alignItems: "center", gap: vars.space.s3 });
export const progress = style({ margin: 0, color: vars.color.fg, fontSize: vars.type.body.size, fontVariantNumeric: vars.type.timer.numeric });
export const pills = style({ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: vars.space.s2, margin: 0, padding: 0, listStyle: "none" });
export const donePill = style([ui.pillBase, { gap: vars.space.s1, background: vars.color.greenDim, color: vars.color.greenText }]);
export const quiet = style([ui.button.quiet]);
export const secondary = style([ui.button.secondary]);
export const error = style({ margin: 0, color: vars.color.redText, fontSize: vars.type.small.size, textAlign: "center" });
export const note = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.small.size });

// ── the setup chat ─────────────────────────────────────────────────────────
// minWidth 0 everywhere a flex child holds the chat: without it the chat's own min-content width
// pushes the page wider than the window below ~985px and on a phone (UI B1).
export const chatPage = style({ flex: 1, alignSelf: "stretch", minHeight: 0, minWidth: 0, width: "100%", display: "flex", flexDirection: "column" });
/** The chat under the bar: its own inline margin, so bubbles and cards never touch the window's edge. */
export const chatBody = style({ flex: 1, minHeight: 0, minWidth: 0, display: "flex", flexDirection: "column", paddingInline: vars.space.s4 });
export const bar = style({
  flex: "none",
  display: "flex",
  alignItems: "center",
  gap: vars.space.s4,
  minWidth: 0,
  padding: `${vars.space.s3} ${vars.space.s6}`,
  borderBottom: `${vars.size.hairline} solid ${vars.color.line}`,
  selectors: {
    // A phone: the actions on top, right-aligned; the glance strip under them, full width.
    "&[data-compact='true']": { flexDirection: "column-reverse", alignItems: "stretch", gap: vars.space.s2, padding: `${vars.space.s2} ${vars.space.s4}` },
  },
});
export const glance = style({ position: "relative", flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: vars.space.s2 });
const glancePill = {
  flex: "none",
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s1,
  minHeight: vars.size.chip,
  padding: `0 ${vars.space.s3}`,
  borderRadius: vars.radius.pill,
  border: "none",
  fontFamily: vars.font.sans,
  fontSize: vars.type.chip.size,
  cursor: "pointer",
  selectors: { "&:focus-visible": focus },
} as const;
export const glanceDone = style({ ...glancePill, background: vars.color.greenDim, color: vars.color.greenText });
export const glanceLeft = style({
  ...glancePill,
  background: "transparent",
  border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
  color: vars.color.fg,
  selectors: { ...glancePill.selectors, "&[aria-expanded='true']": { background: vars.color.s3 } },
});
export const glancePop = style({
  position: "absolute",
  top: `calc(100% + ${vars.space.s2})`,
  insetInlineStart: 0,
  zIndex: Z.float,
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s1,
  minWidth: vars.size.brainTile,
  maxWidth: `calc(100vw - 2 * ${vars.space.s4})`,
  margin: 0,
  padding: vars.space.s2,
  listStyle: "none",
  borderRadius: vars.radius.card,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  background: vars.color.s1,
  boxShadow: vars.elevation.e2.shadow,
});
export const glanceItem = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space.s3,
  width: "100%",
  minHeight: vars.size.control,
  padding: `0 ${vars.space.s3}`,
  borderRadius: vars.radius.pill,
  border: "none",
  background: "transparent",
  color: vars.color.fg,
  fontFamily: vars.font.sans,
  fontSize: vars.type.body.size,
  textAlign: "start",
  cursor: "pointer",
  selectors: { "&:hover": { background: vars.color.s3 }, "&:focus-visible": focus },
});
export const glanceState = ui.srOnly;
export const dots = style({ display: "inline-flex", alignItems: "center", gap: vars.space.s1, minWidth: 0 });
export const dot = style({
  width: vars.size.dot,
  height: vars.size.dot,
  borderRadius: vars.radius.pill,
  border: `${vars.size.dotLine} solid ${vars.color.mut}`,
  selectors: {
    "&[data-state='addressed']": { background: vars.color.greenText, borderColor: vars.color.greenText },
    "&[data-state='skipped']": { borderColor: vars.color.faint },
  },
});
export const barActions = style({ flex: "none", display: "flex", alignItems: "center", justifyContent: "flex-end", gap: vars.space.s2 });
export const retry = style({ display: "flex", justifyContent: "center", padding: vars.space.s3 });

// ── ticks: ✓ done, – skipped, an open ring ──────────────────────────────────
export const tickDone = style({ width: vars.size.glyph, textAlign: "center", color: vars.color.greenText });
export const tickSkipped = style({ width: vars.size.glyph, textAlign: "center", color: vars.color.faint });
export const ring = style({
  display: "inline-block",
  flexShrink: 0,
  width: vars.size.dot,
  height: vars.size.dot,
  marginInline: `calc((${vars.size.glyph} - ${vars.size.dot}) / 2)`,
  borderRadius: vars.radius.pill,
  border: `${vars.size.dotLine} solid ${vars.color.mut}`,
});

// ── you're set ─────────────────────────────────────────────────────────────
export const rowItem = style({ display: "flex" });
export const tickSlot = style({ display: "inline-grid", placeItems: "center", width: vars.size.glyph });
export const chevron = style({ color: vars.color.faint, fontSize: vars.type.body.size });
export const list = style({ display: "flex", flexDirection: "column", gap: vars.space.s2, margin: 0, padding: 0, listStyle: "none" });
export const row = style({
  flex: 1,
  minWidth: 0,
  display: "flex",
  alignItems: "center",
  gap: vars.space.s3,
  minHeight: vars.size.control,
  padding: `0 ${vars.space.s4}`,
  borderRadius: vars.radius.card,
  background: vars.color.s1,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
});
/** Anything left is one whole 44px row you can press (UI M12), not a small link at its end. */
export const rowButton = style([
  row,
  {
    width: "100%",
    color: vars.color.fg,
    fontFamily: vars.font.sans,
    textAlign: "start",
    cursor: "pointer",
    transition: `background ${vars.duration.tap}`,
    selectors: { "&:hover": { background: vars.color.s3 }, "&:focus-visible": focus },
  },
]);
export const rowLabel = style({ flex: 1, minWidth: 0, color: vars.color.fg, fontSize: vars.type.body.size });
export const rowState = style({ color: vars.color.mut, fontSize: vars.type.small.size });
export const next = style({ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: vars.space.s3 });
