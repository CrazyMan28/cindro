/**
 * Connect (S01): one paper card whose content changes (BRIEF §4) — the two tiles, the servers, the
 * address, the six code cells, the lend cards — with errors inline in the card's own colours.
 */
import { globalStyle, keyframes, style } from "@vanilla-extract/css";
import { vars } from "../../design/theme.css";
import { app } from "../../shell/shell.css";

/** Under the app's size class (shell.css sets data-size on its root). */
const atSize = (cls: string) => `${app}[data-size='${cls}'] &`;

const focus = { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap };
const reducedOff = {
  "@media": { "(prefers-reduced-motion: reduce)": { transition: "none", animation: "none" } },
} as const;

/** The card: one e2 surface; its steps swap inside it. */
export const card = style({
  position: "relative",
  width: "100%",
  maxWidth: vars.size.connectCard,
  padding: vars.space.s7,
  borderRadius: vars.radius.card,
  background: vars.elevation.e2.bg,
  border: `${vars.size.hairline} solid ${vars.elevation.e2.border}`,
  boxShadow: vars.elevation.e2.shadow,
  selectors: { [atSize("compact")]: { padding: vars.space.s6 } },
});

/** One step's content. */
export const step = style({ display: "flex", flexDirection: "column", gap: vars.space.s5 });

/** Back to Today, under the card. */
export const after = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s3 });

export const title = style({
  margin: 0,
  fontFamily: vars.type.title.family,
  fontSize: vars.type.title.size,
  fontWeight: vars.type.title.weight,
  lineHeight: vars.type.title.line,
  color: vars.color.fg,
  // Focused only to keep the place when a step appears (tabindex -1), never a stop: no ring.
  selectors: { "&:focus, &:focus-visible": { outline: "none" } },
});

export const hint = style({ margin: 0, fontSize: vars.type.small.size, lineHeight: vars.type.small.line, color: vars.color.mut });

export const note = style([hint, { color: vars.color.text }]);

/** Two tiles side by side where they fit, else stacked full width. */
export const tiles = style({
  display: "grid",
  gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, calc((${vars.size.connectTiles} - ${vars.space.s4}) / 2)), 1fr))`,
  gap: vars.space.s4,
});

const tileBase = {
  display: "grid",
  gridTemplateColumns: "auto 1fr auto",
  alignItems: "center",
  columnGap: vars.space.s4,
  width: "100%",
  padding: vars.space.s5,
  borderRadius: vars.radius.tile,
  background: vars.color.s1,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  color: vars.color.fg,
  font: "inherit",
  textAlign: "start",
} as const;

export const tile = style({
  ...tileBase,
  cursor: "pointer",
  transition: `transform ${vars.duration.tap} ${vars.curve.out}, box-shadow ${vars.duration.tap} ${vars.curve.out}, background-color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    "&:hover": {
      background: vars.color.s1Hover,
      boxShadow: vars.elevation.e3.shadow,
      transform: `translateY(calc(${vars.size.hairline} * -1))`,
    },
    "&:active": { transform: `scale(${vars.pressScale})` },
    "&:focus-visible": focus,
    "&[data-offline]": { color: vars.color.mut },
  },
  ...reducedOff,
});

const appear = keyframes({ from: { opacity: 0 }, to: { opacity: 1 } });
const shimmer = keyframes({ from: { backgroundPosition: "200% 0" }, to: { backgroundPosition: "-200% 0" } });

/** A tile's outline while it looks: the same box, its content hidden, shown after skeletonDelay. */
export const tileSkeleton = style({
  ...tileBase,
  background: `linear-gradient(90deg, ${vars.color.s4} 25%, ${vars.color.s4Hover} 50%, ${vars.color.s4} 75%)`,
  backgroundSize: "200% 100%",
  borderColor: "transparent",
  animation: `${appear} ${vars.duration.fade} ${vars.curve.out} ${vars.duration.skeletonDelay} both, ${shimmer} ${vars.duration.shimmer} linear infinite`,
  "@media": { "(prefers-reduced-motion: reduce)": { animation: `${appear} ${vars.duration.fade} linear ${vars.duration.skeletonDelay} both` } },
});

globalStyle(`${tileSkeleton} > *`, { visibility: "hidden" });

export const tileIcon = style({
  display: "grid",
  placeItems: "center",
  width: vars.size.tileIcon,
  height: vars.size.tileIcon,
  borderRadius: vars.radius.pill,
  background: vars.color.s3,
  color: vars.color.fg,
});

export const icon = style({ width: vars.size.glyph, height: vars.size.glyph });

export const tileText = style({ display: "flex", flexDirection: "column", gap: vars.space.s1, minWidth: 0 });

export const tileTitle = style({
  fontSize: vars.type.body.size,
  fontWeight: vars.weight.semibold,
  lineHeight: vars.type.body.line,
  color: vars.color.fg,
});

export const tileHint = style({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: vars.space.s2,
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
  color: vars.color.mut,
  overflowWrap: "anywhere",
});

/** "offline" beside a server that doesn't answer. */
export const chip = style({
  padding: `0 ${vars.space.s2}`,
  borderRadius: vars.radius.pill,
  background: vars.color.s3,
  fontSize: vars.type.tiny.size,
  lineHeight: vars.type.tiny.line,
  color: vars.color.mut,
});

export const chevron = style({ width: vars.size.iconSm, height: vars.size.iconSm, color: vars.color.faint });

/** The card's last row: Back on the left, the main action on the right. */
export const footer = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: vars.space.s4,
  marginTop: vars.space.s2,
});

export const footerEnd = style({ display: "flex", flexWrap: "wrap", justifyContent: "flex-end", gap: vars.space.s3 });

/** An inline error: terra-tinted, above what was typed. */
export const alert = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s1,
  padding: `${vars.space.s4} ${vars.space.s5}`,
  borderRadius: vars.radius.r2,
  background: vars.color.terraDim,
  color: vars.color.terraText,
});

export const alertWhat = style({ margin: 0, fontSize: vars.type.body.size, fontWeight: vars.weight.semibold, lineHeight: vars.type.body.line });

export const alertWhy = style({ margin: 0, fontSize: vars.type.small.size, lineHeight: vars.type.small.line, color: vars.color.text });

export const alertActions = style({ display: "flex", gap: vars.space.s3, marginTop: vars.space.s3 });

/** A step that is only a problem: its heading and why. */
export const problem = style({ display: "flex", flexDirection: "column", gap: vars.space.s2 });

export const form = style({ display: "flex", flexDirection: "column", gap: vars.space.s5 });

export const field = style({ display: "flex", flexDirection: "column", gap: vars.space.s2 });

export const label = style({ fontSize: vars.type.small.size, fontWeight: vars.weight.medium, color: vars.color.fg });

export const input = style({
  width: "100%",
  height: vars.size.field,
  padding: `0 ${vars.space.s5}`,
  borderRadius: vars.radius.r2,
  border: "none",
  background: vars.color.s2,
  boxShadow: `inset 0 0 0 ${vars.size.hairline} ${vars.color.controlLine}`,
  color: vars.color.fg,
  font: "inherit",
  fontSize: vars.type.body.size,
  selectors: {
    "&::placeholder": { color: vars.color.faint },
    "&:focus-visible": focus,
    '&[aria-invalid="true"]': { boxShadow: `inset 0 0 0 ${vars.size.focus} ${vars.color.terra}` },
  },
});

/** The example in an error ("like cindro-core:8796"). */
export const example = style({ fontFamily: vars.font.mono, fontSize: vars.type.mono.size, color: vars.color.fg, whiteSpace: "nowrap" });

/** The six cells, with the real input laid over them. */
export const code = style({ position: "relative", display: "flex", gap: vars.space.s3, width: "fit-content", maxWidth: "100%" });

export const cell = style({
  display: "grid",
  placeItems: "center",
  flex: "0 1 auto",
  minWidth: 0,
  width: vars.size.codeCellW,
  height: vars.size.codeCellH,
  borderRadius: vars.radius.r2,
  background: vars.color.s2,
  boxShadow: `inset 0 0 0 ${vars.size.hairline} ${vars.color.controlLine}`,
  color: vars.color.fg,
  fontFamily: vars.font.mono,
  fontSize: vars.size.codeType,
  fontVariantNumeric: vars.type.timer.numeric,
  transition: `box-shadow ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    "&[data-filled]": { background: vars.color.s3 },
    "&[data-active]": { boxShadow: `inset 0 0 0 ${vars.size.focus} ${vars.color.focus}` },
    // Two groups of three, the way a code is read out.
    "&:nth-child(4)": { marginInlineStart: vars.space.s3 },
  },
  ...reducedOff,
});

/** The real field: over the cells, unseen, so typing, paste and one-time-code autofill all work. */
export const codeInput = style({
  position: "absolute",
  inset: 0,
  width: "100%",
  height: "100%",
  padding: 0,
  border: "none",
  background: "transparent",
  color: "transparent",
  caretColor: "transparent",
  fontSize: vars.type.body.size,
  opacity: 0,
  cursor: "text",
});

export const lendList = style({ display: "flex", flexDirection: "column", gap: vars.space.s3 });

export const lendCard = style({
  ...tileBase,
  padding: vars.space.s4,
  cursor: "default",
  transition: `border-color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    "&[data-lend-card]": { cursor: "pointer" },
    "&[data-lend-card]:hover": { background: vars.color.s1Hover },
    "&[data-on]": { borderColor: vars.color.controlLine },
  },
  ...reducedOff,
});

/** The real screen's choice sits under its words, so they keep the width on a phone. */
export const realChoice = style({ gridColumn: "2 / -1", justifySelf: "start", marginTop: vars.space.s3 });

export const lendTitle = style({
  fontSize: vars.type.body.size,
  fontWeight: vars.weight.medium,
  lineHeight: vars.type.body.line,
  color: vars.color.fg,
});

/** A two-option pill. */
export const segmented = style({
  display: "inline-flex",
  padding: vars.space.s1,
  gap: vars.space.s1,
  borderRadius: vars.radius.pill,
  background: vars.color.s3,
});

export const segment = style({
  padding: `${vars.space.s2} ${vars.space.s4}`,
  border: "none",
  borderRadius: vars.radius.pill,
  background: "transparent",
  color: vars.color.mut,
  font: "inherit",
  fontSize: vars.type.small.size,
  fontWeight: vars.weight.medium,
  whiteSpace: "nowrap",
  cursor: "pointer",
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}, color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    '&[aria-checked="true"]': { background: vars.elevation.e2.bg, color: vars.color.fg, boxShadow: vars.elevation.e2.shadow },
    "&:focus-visible": focus,
  },
  ...reducedOff,
});
