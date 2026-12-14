/**
 * The frame in B+ "Paper plus" (BRIEF §1, §3; the prototype's `.b-root`, `.b-top`, `.b-nav`,
 * `.b-bnav`, `.b-ask`): warm grained paper, a tall airy top bar with no rule under it, a raised
 * paper pill for "you are here", serif display titles, a floating ask bar with a serif italic
 * prompt. Layout numbers come from layout.ts; colours, type, sizes and motion from tokens.
 */
import { keyframes, style, styleVariants } from "@vanilla-extract/css";
import { vars } from "../design/theme.css";
import { SIZES, Z } from "./layout";

const px = (n: number) => `${String(n)}px`;

/** Keyboard focus: a real outline, so it survives forced colours and never paints a halo. */
const focusRing = {
  outline: `${vars.size.focus} solid ${vars.color.focus}`,
  outlineOffset: vars.size.focusGap,
} as const;

/** The paper grain (B+ `.b-root`): a faint dot every few px over the surface. */
const grain = {
  backgroundImage: `radial-gradient(${vars.color.grain} ${vars.size.hairline}, transparent ${vars.size.grainDot})`,
  backgroundSize: `${vars.size.grainTile} ${vars.size.grainTile}`,
} as const;

export const app = style({
  ...grain,
  display: "flex",
  flexDirection: "column",
  height: "100dvh",
  backgroundColor: vars.color.bg,
  color: vars.color.text,
  fontFamily: vars.font.sans,
  overflow: "hidden",
});

const at = (cls: string) => `${app}[data-size='${cls}'] &`;
const wide = `${at("expanded")}, ${at("large")}`;

export const column = styleVariants({
  chatList: { flex: "none", borderRight: `${vars.size.hairline} solid ${vars.color.line}`, overflow: "auto" },
  center: { flex: "none", minWidth: 0, overflow: "auto", display: "flex", justifyContent: "center" },
  side: {
    flex: "none",
    overflow: "auto",
    transition: `width ${vars.duration.card} ${vars.curve.soft}`,
  },
});

export const page = style({
  width: "100%",
  maxWidth: vars.size.page,
  padding: `${vars.space.s7} ${vars.space.s8} ${vars.space.s9}`,
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
  selectors: {
    // Room under the last section for the floating ask bar (compact).
    [at("compact")]: {
      padding: `${vars.space.s5} ${vars.space.s6} calc(${vars.size.control} + ${vars.space.s5} * 3)`,
    },
  },
});

export const h1 = style({
  margin: 0,
  fontFamily: vars.type.h1.family,
  fontSize: vars.type.h1.size,
  fontWeight: vars.type.h1.weight,
  lineHeight: vars.type.h1.line,
  letterSpacing: vars.type.h1.tracking,
  color: vars.color.fg,
  selectors: {
    [wide]: {
      fontFamily: vars.type.display.family,
      fontSize: vars.type.display.size,
      fontWeight: vars.type.display.weight,
      lineHeight: vars.type.display.line,
      letterSpacing: vars.type.display.tracking,
    },
  },
});

export const lede = style({
  margin: 0,
  maxWidth: vars.size.lede,
  color: vars.color.mut,
  fontSize: vars.type.body.size,
  lineHeight: vars.type.body.line,
  textWrap: "pretty",
});

/** The page's sections, a clear step below the heading. */
export const sections = style({ display: "flex", flexDirection: "column", gap: vars.space.s5, marginTop: vars.space.s7 });

// ── bars ─────────────────────────────────────────────────────────────────────

export const topBar = style({
  flex: "none",
  height: px(SIZES.topBar),
  display: "flex",
  alignItems: "center",
  gap: vars.space.s5,
  padding: `0 ${vars.space.s7}`,
  background: "transparent",
  position: "relative",
  zIndex: Z.float,
  selectors: { [at("medium")]: { gap: vars.space.s3, padding: `0 ${vars.space.s5}` } },
});

export const bottomBar = style({
  flex: "none",
  height: `calc(${px(SIZES.bottomBar)} + env(safe-area-inset-bottom))`,
  display: "flex",
  alignItems: "stretch",
  padding: `0 max(${vars.space.s3}, env(safe-area-inset-right)) env(safe-area-inset-bottom) max(${vars.space.s3}, env(safe-area-inset-left))`,
  backgroundColor: vars.color.bg,
  borderTop: `${vars.size.hairline} solid ${vars.color.line}`,
  position: "relative",
  zIndex: Z.float,
});

export const navWrap = style({ flex: "none" });

export const navList = style({ display: "flex", alignItems: "center", gap: vars.space.s1, listStyle: "none", margin: 0, padding: 0 });
export const navListBottom = style({ display: "flex", flex: 1, alignItems: "stretch", gap: 0, listStyle: "none", margin: 0, padding: 0 });
export const navItemBottom = style({ flex: 1, display: "flex", minWidth: 0 });

export const navLink = style({
  position: "relative",
  isolation: "isolate",
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s2,
  height: vars.size.chip,
  padding: `0 ${vars.space.s5}`,
  borderRadius: vars.radius.pill,
  color: vars.color.mut,
  textDecoration: "none",
  fontSize: vars.type.chip.size,
  fontWeight: vars.weight.medium,
  whiteSpace: "nowrap",
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}, color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    "&:hover": { color: vars.color.fg, background: vars.color.s4 },
    "&:focus-visible": focusRing,
    // The raised paper pill (navActive) marks it; hover never looks the same.
    "&[data-status='active'], &[data-status='active']:hover": { color: vars.color.fg, fontWeight: vars.weight.semibold, background: "transparent" },
    [at("medium")]: { padding: `0 ${vars.space.s3}` },
  },
});

export const navLinkBottom = style({
  position: "relative",
  flex: 1,
  width: "100%",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  gap: vars.space.s1,
  padding: 0,
  color: vars.color.mut,
  textDecoration: "none",
  fontSize: vars.type.small.size,
  fontWeight: vars.weight.medium,
  transition: `color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    "&:hover": { color: vars.color.fg },
    "&:focus-visible": { ...focusRing, outlineOffset: `calc(-1 * ${vars.size.focus} - ${vars.size.focusGap})`, borderRadius: vars.radius.r2 },
    "&[data-status='active']": { color: vars.color.fg, fontWeight: vars.weight.semibold },
  },
});

/** The shared "you are here" pill that glides between tabs (layoutId): raised paper. */
export const navActive = style({
  position: "absolute",
  inset: 0,
  borderRadius: vars.radius.pill,
  background: vars.color.s1,
  boxShadow: vars.elevation.e1.shadow,
  zIndex: Z.under,
});

/** The bottom bar's "you are here": a small terracotta dot under the label (B+ `.b-bnav`). */
export const navDot = style({
  width: vars.size.navDot,
  height: vars.size.navDot,
  borderRadius: vars.radius.pill,
  background: vars.color.terra,
});
export const navDotSpace = style({ width: vars.size.navDot, height: vars.size.navDot });

export const navLabel = style({ position: "relative" });

export const badge = style({
  minWidth: vars.size.badge,
  height: vars.size.badge,
  padding: `0 ${vars.space.s1}`,
  borderRadius: vars.radius.pill,
  background: vars.color.terraText,
  color: vars.color.inkFg,
  fontSize: vars.type.tag.size,
  fontWeight: vars.weight.semibold,
  fontVariantNumeric: vars.type.timer.numeric,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
});

export const badgeBottom = style([badge, { position: "absolute", top: vars.space.s2, left: `calc(50% + ${vars.space.s4})` }]);

/** The status, STOP and the face: never pushed off-screen; only the status line gives way. */
export const right = style({
  marginLeft: "auto",
  flex: "0 1 auto",
  minWidth: 0,
  display: "flex",
  alignItems: "center",
  gap: vars.space.s3,
});

export const fixed = style({ flexShrink: 0 });

// ── ask bar ──────────────────────────────────────────────────────────────────

const askBase = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space.s3,
  borderRadius: vars.radius.pill,
  border: `${vars.size.hairline} solid ${vars.color.line2}`,
  background: vars.color.s1,
  color: vars.color.faint,
  cursor: "text",
  transition: `border-color ${vars.duration.tap} ${vars.curve.out}, background-color ${vars.duration.tap} ${vars.curve.out}, box-shadow ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    "&:hover": { borderColor: vars.color.controlLine },
    "&:focus-visible": focusRing,
    "&:active": { transform: `scale(${vars.pressScale})` },
  },
});

/** In the top bar: takes the free space up to its width; when space is short it shrinks to its icon. */
export const askButton = style([
  askBase,
  {
    flex: "1 1 0",
    minWidth: vars.size.chip,
    maxWidth: vars.size.askBar,
    height: vars.size.chip,
    padding: `0 ${vars.space.s5}`,
    overflow: "hidden",
  },
]);

export const askFloat = style({
  position: "absolute",
  left: 0,
  right: 0,
  bottom: 0,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: vars.space.s3,
  padding: `${vars.space.s7} max(${vars.space.s5}, env(safe-area-inset-right)) ${vars.space.s5} max(${vars.space.s5}, env(safe-area-inset-left))`,
  background: `linear-gradient(to top, ${vars.color.bg} 60%, transparent)`,
  pointerEvents: "none",
  zIndex: Z.float,
});

export const askFloatButton = style([
  askBase,
  {
    pointerEvents: "auto",
    width: "100%",
    maxWidth: vars.size.askBar,
    height: vars.size.control,
    padding: `0 ${vars.space.s6}`,
    boxShadow: vars.elevation.e3.shadow,
  },
]);

/** The prompt in the ask bar: serif italic, like the B+ ask bar's placeholder. */
export const askWords = style({
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  fontFamily: vars.type.ask.family,
  fontStyle: "italic",
  fontSize: vars.type.ask.size,
  lineHeight: vars.type.ask.line,
});

export const askIcon = style({ flex: "none", color: vars.color.mut });

export const kbd = style({
  flex: "none",
  marginLeft: "auto",
  whiteSpace: "nowrap",
  fontFamily: vars.font.mono,
  fontSize: vars.type.tiny.size,
  color: vars.color.mut,
  border: `${vars.size.hairline} solid ${vars.color.line2}`,
  borderRadius: vars.radius.r1,
  padding: `0 ${vars.space.s2}`,
  selectors: { [at("medium")]: { display: "none" } },
});

/** The compact Now pill, above the floating ask bar. */
export const floatItem = style({ pointerEvents: "auto" });

// ── overlays ─────────────────────────────────────────────────────────────────

export const scrim = style({
  position: "fixed",
  inset: 0,
  background: vars.color.scrim,
  backdropFilter: `blur(${vars.tint.blur})`,
  zIndex: Z.scrim,
});

const paperCard = {
  ...grain,
  backgroundColor: vars.color.s1,
  boxShadow: vars.elevation.e4.shadow,
} as const;

export const askDialog = style({
  ...paperCard,
  position: "fixed",
  top: "12vh",
  left: 0,
  right: 0,
  marginInline: "auto",
  width: `min(${vars.size.askDialog}, calc(100vw - ${vars.space.s6} * 2))`,
  display: "flex",
  flexDirection: "column",
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  borderRadius: vars.radius.modal,
  padding: `${vars.space.s6} ${vars.space.s7} ${vars.space.s7}`,
  zIndex: Z.overlay,
  selectors: {
    // A quiet paper line, not terra: terra means "needs you" (BRIEF §1), and the blue focus ring
    // stays on controls reached with Tab. The active row carries the accent (S10 review).
    "&:focus-within": { boxShadow: `0 0 0 ${vars.size.hairline} ${vars.color.line2}, ${vars.elevation.e4.shadow}` },
  },
});

/**
 * Compact: Ask rises from the floating ask bar, so it sits at the bottom, with the field at the
 * bottom near the thumb and the keyboard, and the results above it (S10 review).
 */
export const askDialogBottom = style({
  top: "auto",
  bottom: `calc(${px(SIZES.bottomBar)} + ${vars.space.s5} + env(safe-area-inset-bottom))`,
  flexDirection: "column-reverse",
});

export const askInput = style({
  width: "100%",
  minHeight: vars.size.control,
  border: "none",
  outline: "none",
  background: "transparent",
  color: vars.color.fg,
  fontFamily: vars.font.sans,
  fontSize: vars.type.h2.size,
  lineHeight: vars.type.body.line,
  selectors: {
    "&:focus-visible": { outline: "none" },
    "&::placeholder": { color: vars.color.faint, fontFamily: vars.type.ask.family, fontStyle: "italic", fontSize: vars.type.title.size },
  },
});

const resultsHeight = `min(${vars.size.askResults}, 50dvh)`;

/** S10: one scrolling listbox of groups under the input. */
export const askResults = style({
  marginTop: vars.space.s4,
  maxHeight: resultsHeight,
  overflowY: "auto",
  position: "relative",
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
});

/** With results, the box keeps one height, so the card doesn't snap with each keystroke. */
export const askResultsFull = style({ height: resultsHeight });

/** Compact: above the field, best hits nearest it, scrolled from the bottom. */
export const askResultsBottom = style({
  marginTop: 0,
  marginBottom: vars.space.s4,
  flexDirection: "column-reverse",
});

/** A group's title stays on top while its rows scroll under it. */
export const askGroupTitle = style({
  position: "sticky",
  top: 0,
  zIndex: 1,
  padding: `${vars.space.s1} ${vars.space.s3}`,
  background: vars.color.s1,
  color: vars.color.faint,
  fontFamily: vars.type.label.family,
  fontSize: vars.type.label.size,
  fontWeight: vars.type.label.weight,
  letterSpacing: vars.type.label.tracking,
  textTransform: vars.type.label.transform,
});

export const askOption = style({
  position: "relative",
  display: "flex",
  alignItems: "center",
  gap: vars.space.s3,
  minHeight: vars.size.control,
  padding: `${vars.space.s2} ${vars.space.s3}`,
  borderRadius: vars.radius.r1,
  color: vars.color.text,
  cursor: "pointer",
  WebkitTapHighlightColor: "transparent",
  // Kept in view clear of the sticky group title and Ask Cindro.
  scrollMarginBlock: vars.size.control,
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    "&:active": { background: vars.color.s4Hover },
    // The active row: a raised fill and a straight bar in the text colour (not terra, which
    // means "needs you").
    '&[aria-selected="true"]': { background: vars.color.s4 },
    '&[aria-selected="true"]::before': {
      content: '""',
      position: "absolute",
      left: 0,
      top: vars.space.s2,
      bottom: vars.space.s2,
      width: vars.size.focus,
      borderRadius: vars.radius.pill,
      background: vars.color.fg,
    },
  },
});

/** Desktop: denser rows (a pointer, not a thumb), and the ↵ keycap on the active row. */
export const askOptionWide = style({
  minHeight: vars.size.chip,
  selectors: {
    '&[aria-selected="true"]::after': {
      content: "attr(data-enter)",
      flex: "none",
      marginLeft: "auto",
      fontFamily: vars.font.mono,
      fontSize: vars.type.tiny.size,
      color: vars.color.mut,
      border: `${vars.size.hairline} solid ${vars.color.line2}`,
      borderRadius: vars.radius.r1,
      padding: `0 ${vars.space.s2}`,
    },
  },
});

/** A row's kind: a small stroke icon, or the bot's face. */
export const askOptionIcon = style({
  flex: "none",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  width: vars.size.faceSub,
  height: vars.size.faceSub,
  color: vars.color.mut,
});

export const askOptionTitle = style({
  flexShrink: 0,
  maxWidth: "60%",
  selectors: { "&:last-child": { flexShrink: 1, maxWidth: "100%" } },
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

/** The words that matched, in a title. */
export const askMatch = style({
  background: "transparent",
  color: vars.color.fg,
  fontWeight: vars.weight.semibold,
});

export const askOptionDetail = style({
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  color: vars.color.mut,
  fontSize: vars.type.small.size,
});

/** The last row, always there and always in view: hand the words to Cindro. */
export const askCindro = style([
  askOption,
  {
    position: "sticky",
    bottom: 0,
    zIndex: 1,
    flex: "none",
    // At the box's far end even when the rows don't fill it, so it never moves.
    marginTop: "auto",
    background: vars.color.s1,
    borderTop: `${vars.size.hairline} solid ${vars.color.line}`,
    borderRadius: 0,
    fontFamily: vars.type.ask.family,
    fontStyle: "italic",
  },
]);

/** Compact: the results run upward, so Ask Cindro is pinned at their top. */
export const askCindroTop = style({
  top: 0,
  bottom: "auto",
  marginTop: 0,
  marginBottom: "auto",
  borderTop: "none",
  borderBottom: `${vars.size.hairline} solid ${vars.color.line}`,
});

/** Under the results: the coverage line (quiet, honest) and, on desktop, the keys hint. */
export const askFooter = style({
  display: "flex",
  justifyContent: "space-between",
  alignItems: "baseline",
  gap: vars.space.s4,
  marginTop: vars.space.s4,
  color: vars.color.faint,
  fontSize: vars.type.tiny.size,
  lineHeight: vars.type.tiny.line,
});

export const askFooterBottom = style({ marginTop: 0, marginBottom: vars.space.s3 });

export const askCoverage = style({ margin: 0 });

export const askHint = style({ flex: "none", margin: 0, marginLeft: "auto" });

/**
 * S10: `?` shows the keys (DESIGN §3.5), as keycaps in one two-column grid: every group's rows
 * share the columns (subgrid), so the keys line up from group to group.
 */
export const askKeys = style({
  marginTop: vars.space.s4,
  display: "grid",
  gridTemplateColumns: "max-content 1fr",
  columnGap: vars.space.s6,
  rowGap: vars.space.s5,
  fontSize: vars.type.small.size,
});

export const askKeysBottom = style({ marginTop: 0, marginBottom: vars.space.s4 });

export const askKeyGroup = style({
  display: "grid",
  gridColumn: "1 / -1",
  gridTemplateColumns: "subgrid",
  rowGap: vars.space.s2,
});

export const askKeyGroupTitle = style({
  gridColumn: "1 / -1",
  margin: 0,
  color: vars.color.faint,
  fontFamily: vars.type.label.family,
  fontSize: vars.type.label.size,
  fontWeight: vars.type.label.weight,
  letterSpacing: vars.type.label.tracking,
  textTransform: vars.type.label.transform,
});

export const askKeyGrid = style({
  display: "grid",
  gridColumn: "1 / -1",
  gridTemplateColumns: "subgrid",
  rowGap: vars.space.s3,
  margin: 0,
  alignItems: "center",
});

/** One key and what it does: the grid's two cells. */
export const askKeyRow = style({ display: "contents" });

export const askKeyCaps = style({ display: "flex", alignItems: "center", gap: vars.space.s1, margin: 0 });

export const askCap = style({
  minWidth: vars.size.badge,
  textAlign: "center",
  fontFamily: vars.font.mono,
  fontSize: vars.type.tiny.size,
  color: vars.color.fg,
  border: `${vars.size.hairline} solid ${vars.color.line2}`,
  borderRadius: vars.radius.r1,
  padding: `0 ${vars.space.s2}`,
});

export const askKeyThen = style({ color: vars.color.faint, fontSize: vars.type.tiny.size });

export const askKeyDoes = style({ margin: 0, color: vars.color.mut });

export const sheet = style({
  ...paperCard,
  position: "fixed",
  top: vars.space.s3,
  right: vars.space.s3,
  bottom: vars.space.s3,
  width: `min(${px(SIZES.sheet)}, calc(100vw - ${vars.space.s3} * 2))`,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  borderRadius: vars.radius.modal,
  padding: vars.space.s7,
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s6,
  overflow: "auto",
  zIndex: Z.overlay,
});

export const sheetBottom = style({
  ...paperCard,
  position: "fixed",
  left: 0,
  right: 0,
  bottom: 0,
  maxHeight: "88dvh",
  overflow: "auto",
  borderTop: `${vars.size.hairline} solid ${vars.color.line}`,
  borderRadius: `${vars.radius.sheet} ${vars.radius.sheet} 0 0`,
  padding: `${vars.space.s3} max(${vars.space.s6}, env(safe-area-inset-right)) calc(${vars.space.s7} + env(safe-area-inset-bottom)) max(${vars.space.s6}, env(safe-area-inset-left))`,
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s5,
  zIndex: Z.overlay,
  selectors: {
    // The B+ grab handle.
    "&::before": {
      content: "",
      alignSelf: "center",
      flex: "none",
      width: vars.size.handleW,
      height: vars.size.handleH,
      borderRadius: vars.radius.pill,
      background: vars.color.line2,
    },
  },
});

export const sheetHead = style({ display: "flex", alignItems: "center", gap: vars.space.s5 });

export const iconButton = style({
  marginLeft: "auto",
  flex: "none",
  display: "inline-grid",
  placeItems: "center",
  width: vars.size.chip,
  height: vars.size.chip,
  borderRadius: vars.radius.pill,
  border: "none",
  background: vars.color.s4,
  color: vars.color.fg,
  cursor: "pointer",
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: { "&:hover": { background: vars.color.s4Hover }, "&:focus-visible": focusRing, "&:active": { transform: `scale(${vars.pressScale})` } },
});

// ── face, pill, stop ─────────────────────────────────────────────────────────

export const faceButton = style({
  flex: "none",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: vars.size.chip,
  height: vars.size.chip,
  padding: 0,
  border: "none",
  borderRadius: vars.radius.pill,
  background: "transparent",
  cursor: "pointer",
  transition: `transform ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    // The face squashes on hover itself; the button only presses.
    "&:active": { transform: `scale(${vars.pressScale})` },
    "&:focus-visible": focusRing,
  },
});

const pulse = keyframes({ "0%, 100%": { opacity: 1 }, "50%": { opacity: vars.opacity.track } });

/** The status pill (B+ `.b-pill`): raised paper, chip height, one line that gives way first. */
export const pill = style({
  flex: "0 1 auto",
  minWidth: 0,
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s3,
  height: vars.size.chip,
  padding: `0 ${vars.space.s1} 0 ${vars.space.s5}`,
  borderRadius: vars.radius.pill,
  background: vars.color.s1,
  boxShadow: vars.elevation.e1.shadow,
  fontSize: vars.type.status.size,
  fontWeight: vars.type.status.weight,
  color: vars.color.softFg,
  whiteSpace: "nowrap",
});

export const pillQuiet = style({ paddingRight: vars.space.s5 });

const dotBase = { flex: "none", width: vars.size.dot, height: vars.size.dot, borderRadius: vars.radius.pill } as const;
export const dot = styleVariants({
  ok: { ...dotBase, background: vars.color.green },
  busy: { ...dotBase, background: vars.color.amber, animation: `${pulse} ${vars.duration.breathe} ${vars.curve.soft} infinite` },
  bad: { ...dotBase, background: vars.color.terra },
  off: { ...dotBase, background: vars.color.mut },
});

export const pillText = style({ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" });

export const pillAction = style({
  flex: "none",
  height: vars.size.pillAction,
  padding: `0 ${vars.space.s4}`,
  borderRadius: vars.radius.pill,
  border: "none",
  background: vars.color.s4,
  color: vars.color.fg,
  fontSize: vars.type.buttonSm.size,
  fontWeight: vars.type.buttonSm.weight,
  whiteSpace: "nowrap",
  cursor: "pointer",
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: { "&:hover": { background: vars.color.s4Hover }, "&:focus-visible": focusRing, "&:active": { transform: `scale(${vars.pressScale})` } },
});

export const toaster = style({
  position: "fixed",
  left: 0,
  right: 0,
  bottom: vars.space.s8,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: vars.space.s3,
  zIndex: Z.toast,
  pointerEvents: "none",
  selectors: {
    // Above the bottom bar and the floating ask bar.
    [at("compact")]: { bottom: `calc(${px(SIZES.bottomBar)} + ${vars.size.control} + ${vars.space.s5} * 3 + env(safe-area-inset-bottom))` },
  },
});

export const toast = style({
  pointerEvents: "auto",
  padding: `${vars.space.s4} ${vars.space.s6}`,
  borderRadius: vars.radius.pill,
  background: vars.color.fg,
  color: vars.color.inkFg,
  fontSize: vars.type.small.size,
  fontWeight: vars.weight.medium,
  boxShadow: vars.elevation.e3.shadow,
  display: "flex",
  alignItems: "center",
  gap: vars.space.s5,
});

/** A toast's one action (Undo, or a failure's Try again): a quiet link in the toast's own ink. */
export const toastAction = style({
  border: "none",
  background: "transparent",
  padding: 0,
  color: "inherit",
  font: "inherit",
  fontWeight: vars.weight.semibold,
  textDecoration: "underline",
  textUnderlineOffset: vars.size.underline,
  cursor: "pointer",
  selectors: { "&:focus-visible": focusRing },
});

export const section = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
  padding: `${vars.space.s6} ${vars.space.s7}`,
  borderRadius: vars.radius.card,
  background: vars.color.s1,
  boxShadow: vars.elevation.e1.shadow,
});

export const sectionTitle = style({
  margin: 0,
  fontFamily: vars.type.label.family,
  fontSize: vars.type.label.size,
  fontWeight: vars.type.label.weight,
  letterSpacing: vars.type.label.tracking,
  textTransform: vars.type.label.transform,
  color: vars.color.mut,
});

export const sectionBody = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.body.size, lineHeight: vars.type.body.line });

/** A section's one next step, at its start edge. */
export const sectionAction = style({ alignSelf: "flex-start" });

/** The compact top strip: the face, the status, STOP. Clear of the status bar (safe area). */
export const strip = style({
  flex: "none",
  height: `calc(${px(SIZES.topBar)} + env(safe-area-inset-top))`,
  display: "flex",
  alignItems: "center",
  gap: vars.space.s3,
  padding: `env(safe-area-inset-top) max(${vars.space.s5}, env(safe-area-inset-right)) 0 max(${vars.space.s5}, env(safe-area-inset-left))`,
  position: "relative",
  zIndex: Z.float,
});

export const centerWrap = style({ position: "relative", flex: 1, display: "flex", minHeight: 0 });

/** What's running (blue is live). */
export const nowPill = style({
  flex: "0 1 auto",
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s3,
  height: vars.size.chip,
  padding: `0 ${vars.space.s5}`,
  borderRadius: vars.radius.pill,
  background: vars.color.blueDim,
  color: vars.color.blueText,
  fontSize: vars.type.status.size,
  fontWeight: vars.type.status.weight,
  fontVariantNumeric: vars.type.timer.numeric,
  whiteSpace: "nowrap",
  border: "none",
  cursor: "pointer",
  maxWidth: vars.size.nowPillMax,
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}, color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    '&[data-needs="true"]': { background: vars.color.amberDim, color: vars.color.amberText },
    "&:disabled": { cursor: "default" },
    "&:focus-visible": { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.hairline },
  },
});

/** The Now pill's dot: blue while work is live, amber when a bot needs an OK. */
export const nowDot = styleVariants({
  live: { ...dotBase, background: vars.color.blue, animation: `${pulse} ${vars.duration.breathe} ${vars.curve.soft} infinite` },
  needs: { ...dotBase, background: vars.color.amber },
});

export const sheetTitle = style({
  margin: 0,
  fontFamily: vars.type.h1.family,
  fontSize: vars.type.h1.size,
  fontWeight: vars.type.h1.weight,
  lineHeight: vars.type.h1.line,
  letterSpacing: vars.type.h1.tracking,
  color: vars.color.fg,
});

export const sheetTiles = style({ display: "grid", gridTemplateColumns: "1fr 1fr", gap: vars.space.s4 });

export const tile = style({
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: vars.space.s2,
  padding: `${vars.space.s6} ${vars.space.s6} ${vars.space.s5}`,
  borderRadius: vars.radius.tile,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  background: vars.color.s2,
  color: vars.color.fg,
  textAlign: "left",
  cursor: "pointer",
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}, transform ${vars.duration.tap} ${vars.curve.out}, box-shadow ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    "&:hover": { background: vars.color.s4 },
    "&:active": { transform: `scale(${vars.pressScale})` },
    "&:focus-visible": focusRing,
    "&[aria-current='true']": { borderColor: vars.color.controlLine, background: vars.color.s1, boxShadow: vars.elevation.e1.shadow },
  },
});

export const tileTitle = style({
  fontFamily: vars.type.title.family,
  fontSize: vars.type.title.size,
  fontWeight: vars.type.title.weight,
  lineHeight: vars.type.title.line,
  letterSpacing: vars.type.title.tracking,
});

export const tileHint = style({ fontSize: vars.type.small.size, lineHeight: vars.type.small.line, color: vars.color.mut });

/** The side column: one quiet placeholder card until live work fills it. */
export const sidePanel = style({ display: "flex", flexDirection: "column", gap: vars.space.s7, padding: vars.space.s7 });

export const sidePlaceholder = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
  padding: vars.space.s6,
  borderRadius: vars.radius.card,
  border: `${vars.size.hairline} dashed ${vars.color.line2}`,
  color: vars.color.mut,
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
});

/** Text only screen readers get. */
export const srOnly = style({
  position: "absolute",
  width: vars.size.hairline,
  height: vars.size.hairline,
  overflow: "hidden",
  clipPath: "inset(50%)",
  whiteSpace: "nowrap",
});

/** A row of page actions (Connect). */
export const actions = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s3 });

// ── S01: device dots, latency, mode chip ─────────────────────────────────────

export const deviceDots = style({
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s2,
  margin: 0,
  padding: 0,
  listStyle: "none",
});

export const deviceDot = styleVariants({
  on: { ...dotBase, background: vars.color.green },
  off: { ...dotBase, background: vars.color.mut },
});

export const latency = style({
  fontSize: vars.type.status.size,
  fontWeight: vars.type.status.weight,
  color: vars.color.mut,
  fontVariantNumeric: vars.type.timer.numeric,
  whiteSpace: "nowrap",
});

export const modeWrap = style({ position: "relative", flex: "none" });

export const modeChip = style({
  display: "inline-flex",
  alignItems: "center",
  height: vars.size.chip,
  padding: `0 ${vars.space.s5}`,
  borderRadius: vars.radius.pill,
  border: "none",
  background: vars.color.s1,
  boxShadow: vars.elevation.e1.shadow,
  color: vars.color.fg,
  fontSize: vars.type.status.size,
  fontWeight: vars.type.status.weight,
  fontVariantNumeric: vars.type.timer.numeric,
  whiteSpace: "nowrap",
  cursor: "pointer",
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: { "&:hover": { background: vars.color.s4Hover }, "&:focus-visible": focusRing },
});

export const modePopover = style({
  position: "absolute",
  top: `calc(100% + ${vars.space.s2})`,
  right: 0,
  zIndex: Z.overlay,
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
  padding: vars.space.s4,
  borderRadius: vars.radius.card,
  background: vars.color.s2,
  boxShadow: vars.elevation.e2.shadow,
  whiteSpace: "nowrap",
});
