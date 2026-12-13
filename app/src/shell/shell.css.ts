/**
 * The frame in B+ "Paper plus" (BRIEF §1, §3): a slim warm top bar on desktop, a bottom bar and
 * a floating ask bar on compact. Sizes come from layout.ts; colours, type and motion from tokens.
 */
import { keyframes, style, styleVariants } from "@vanilla-extract/css";
import { vars } from "../design/theme.css";
import { SIZES, Z } from "./layout";

const px = (n: number) => `${String(n)}px`;

const focusRing = {
  outline: "none",
  boxShadow: `0 0 0 ${vars.size.focusGap} ${vars.color.bg}, 0 0 0 calc(${vars.size.focusGap} + ${vars.size.focus}) ${vars.color.focus}`,
} as const;

export const app = style({
  display: "flex",
  flexDirection: "column",
  height: "100dvh",
  background: vars.color.bg,
  color: vars.color.text,
  fontFamily: vars.font.sans,
  overflow: "hidden",
});

export const body = style({ flex: 1, display: "flex", minHeight: 0 });

export const column = styleVariants({
  chatList: { flex: "none", borderRight: `${vars.size.hairline} solid ${vars.color.line}`, background: vars.color.s3, overflow: "auto" },
  center: { flex: "none", minWidth: 0, overflow: "auto", display: "flex", justifyContent: "center" },
  side: {
    flex: "none",
    borderLeft: `${vars.size.hairline} solid ${vars.color.line}`,
    background: vars.color.s3,
    overflow: "auto",
    transition: `width ${vars.duration.card} ${vars.curve.soft}`,
  },
});

export const page = style({
  width: "100%",
  maxWidth: px(SIZES.contentMax),
  padding: `${vars.space.s8} ${vars.space.s7}`,
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s5,
});

export const h1 = style({
  margin: 0,
  fontFamily: vars.type.h1.family,
  fontSize: vars.type.h1.size,
  fontWeight: vars.type.h1.weight,
  lineHeight: vars.type.h1.line,
  letterSpacing: vars.type.h1.tracking,
  color: vars.color.fg,
});

export const lede = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.body.size, lineHeight: vars.type.body.line });

// ── bars ─────────────────────────────────────────────────────────────────────

export const topBar = style({
  flex: "none",
  height: px(SIZES.topBar),
  display: "flex",
  alignItems: "center",
  gap: vars.space.s5,
  padding: `0 ${vars.space.s5}`,
  background: vars.color.s2,
  borderBottom: `${vars.size.hairline} solid ${vars.color.line}`,
});

export const bottomBar = style({
  flex: "none",
  height: px(SIZES.bottomBar),
  display: "flex",
  alignItems: "stretch",
  justifyContent: "space-around",
  background: vars.color.s2,
  borderTop: `${vars.size.hairline} solid ${vars.color.line}`,
  paddingBottom: "env(safe-area-inset-bottom)",
});

export const navList = style({ display: "flex", alignItems: "center", gap: vars.space.s1, listStyle: "none", margin: 0, padding: 0 });
export const navListBottom = style([navList, { flex: 1, justifyContent: "space-around", alignItems: "stretch" }]);

export const navLink = style({
  position: "relative",
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s2,
  height: vars.size.chip,
  padding: `0 ${vars.space.s5}`,
  borderRadius: vars.radius.pill,
  color: vars.color.mut,
  textDecoration: "none",
  fontSize: vars.type.button.size,
  fontWeight: vars.type.button.weight,
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}, color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    "&:hover": { color: vars.color.fg, background: vars.color.s4 },
    "&:focus-visible": focusRing,
    "&[data-status='active']": { color: vars.color.fg, background: vars.color.s4 },
  },
});

export const navLinkBottom = style([
  navLink,
  {
    flexDirection: "column",
    justifyContent: "center",
    height: "100%",
    gap: vars.space.s1,
    borderRadius: 0,
    fontSize: vars.type.tiny.size,
    background: "transparent",
    selectors: { "&[data-status='active']": { background: "transparent", color: vars.color.fg } },
  },
]);

/** The shared "you are here" pill that glides between tabs (layoutId). */
export const navActive = style({
  position: "absolute",
  inset: 0,
  borderRadius: vars.radius.pill,
  background: vars.color.s4,
  zIndex: Z.under,
});

export const navLabel = style({ position: "relative" });

export const badge = style({
  minWidth: px(SIZES.badge),
  height: px(SIZES.badge),
  padding: `0 ${vars.space.s1}`,
  borderRadius: vars.radius.pill,
  background: vars.color.terra,
  color: vars.color.inkFg,
  fontSize: vars.type.tiny.size,
  fontWeight: vars.weight.semibold,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
});

export const spacer = style({ flex: 1 });
export const right = style({ display: "flex", alignItems: "center", gap: vars.space.s3 });

// ── ask bar ──────────────────────────────────────────────────────────────────

export const askButton = style({
  flex: "1 1 auto",
  maxWidth: px(SIZES.askBarMax),
  height: vars.size.chip,
  display: "flex",
  alignItems: "center",
  gap: vars.space.s3,
  padding: `0 ${vars.space.s5}`,
  borderRadius: vars.radius.pill,
  border: `${vars.size.hairline} solid ${vars.color.line2}`,
  background: vars.color.s1,
  color: vars.color.mut,
  fontFamily: vars.font.sans,
  fontSize: vars.type.body.size,
  cursor: "text",
  transition: `border-color ${vars.duration.tap} ${vars.curve.out}, background-color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    "&:hover": { borderColor: vars.color.controlLine, background: vars.color.s4 },
    "&:focus-visible": focusRing,
  },
});

export const askFloat = style({
  position: "absolute",
  left: vars.space.s5,
  right: vars.space.s5,
  bottom: `calc(${px(SIZES.bottomBar)} + ${vars.space.s5} + env(safe-area-inset-bottom))`,
  display: "flex",
  alignItems: "center",
  gap: vars.space.s3,
  zIndex: Z.float,
});

export const askFloatButton = style([askButton, { maxWidth: "none", height: vars.size.control, boxShadow: vars.elevation.e3.shadow }]);

export const kbd = style({
  marginLeft: "auto",
  fontFamily: vars.font.mono,
  fontSize: vars.type.tiny.size,
  color: vars.color.faint,
  border: `${vars.size.hairline} solid ${vars.color.line2}`,
  borderRadius: vars.radius.r1,
  padding: `0 ${vars.space.s2}`,
});

// ── overlays ─────────────────────────────────────────────────────────────────

export const scrim = style({
  position: "fixed",
  inset: 0,
  background: vars.color.scrim,
  backdropFilter: `blur(${vars.tint.blur})`,
  zIndex: Z.scrim,
});

export const askDialog = style({
  position: "fixed",
  top: "12vh",
  left: "50%",
  width: `min(${px(SIZES.askDialog)}, calc(100vw - ${vars.space.s8}))`,
  translate: "-50% 0",
  background: vars.color.s1,
  border: `${vars.size.hairline} solid ${vars.color.line2}`,
  borderRadius: vars.radius.modal,
  boxShadow: vars.elevation.e3.shadow,
  padding: vars.space.s5,
  zIndex: Z.overlay,
});

export const askInput = style({
  width: "100%",
  minHeight: px(SIZES.askInputMin),
  resize: "none",
  border: "none",
  outline: "none",
  background: "transparent",
  color: vars.color.fg,
  fontFamily: vars.font.sans,
  fontSize: vars.type.title.size,
  lineHeight: vars.type.body.line,
  selectors: { "&::placeholder": { color: vars.color.faint } },
});

export const sheet = style({
  position: "fixed",
  top: 0,
  right: 0,
  bottom: 0,
  width: `min(${px(SIZES.sheet)}, 100vw)`,
  background: vars.color.s1,
  borderLeft: `${vars.size.hairline} solid ${vars.color.line2}`,
  boxShadow: vars.elevation.e3.shadow,
  padding: vars.space.s7,
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s5,
  zIndex: Z.overlay,
});

export const sheetBottom = style({
  position: "fixed",
  left: 0,
  right: 0,
  bottom: 0,
  maxHeight: "88dvh",
  background: vars.color.s1,
  borderTop: `${vars.size.hairline} solid ${vars.color.line2}`,
  borderRadius: `${vars.radius.sheet} ${vars.radius.sheet} 0 0`,
  boxShadow: vars.elevation.e3.shadow,
  padding: vars.space.s7,
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s5,
  zIndex: Z.overlay,
});

export const sheetHead = style({ display: "flex", alignItems: "center", gap: vars.space.s5 });

export const iconButton = style({
  marginLeft: "auto",
  width: vars.size.chip,
  height: vars.size.chip,
  borderRadius: vars.radius.pill,
  border: "none",
  background: vars.color.s4,
  color: vars.color.fg,
  cursor: "pointer",
  selectors: { "&:hover": { background: vars.color.s4Hover }, "&:focus-visible": focusRing },
});

// ── face, pill, stop ─────────────────────────────────────────────────────────

export const faceButton = style({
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
    "&:hover": { transform: `translateY(calc(-1 * ${vars.size.hairline}))` },
    "&:active": { transform: `scale(${vars.pressScale})` },
    "&:focus-visible": focusRing,
  },
});

const pulse = keyframes({ "0%, 100%": { opacity: 1 }, "50%": { opacity: vars.opacity.track } });

export const pill = style({
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s3,
  height: px(SIZES.pill),
  padding: `0 ${vars.space.s2} 0 ${vars.space.s4}`,
  borderRadius: vars.radius.pill,
  background: vars.color.s1,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  fontSize: vars.type.status.size,
  fontWeight: vars.type.status.weight,
  color: vars.color.mut,
  whiteSpace: "nowrap",
});

export const pillQuiet = style({ paddingRight: vars.space.s4 });

export const dot = styleVariants({
  ok: { width: vars.size.dot, height: vars.size.dot, borderRadius: vars.radius.pill, background: vars.color.green },
  busy: { width: vars.size.dot, height: vars.size.dot, borderRadius: vars.radius.pill, background: vars.color.amber, animation: `${pulse} ${vars.duration.breathe} ${vars.curve.soft} infinite` },
  bad: { width: vars.size.dot, height: vars.size.dot, borderRadius: vars.radius.pill, background: vars.color.terra },
  off: { width: vars.size.dot, height: vars.size.dot, borderRadius: vars.radius.pill, background: vars.color.faint },
});

export const pillAction = style({
  height: px(SIZES.pillAction),
  padding: `0 ${vars.space.s4}`,
  borderRadius: vars.radius.pill,
  border: "none",
  background: vars.color.s4,
  color: vars.color.fg,
  fontSize: vars.type.buttonSm.size,
  fontWeight: vars.type.buttonSm.weight,
  cursor: "pointer",
  selectors: { "&:hover": { background: vars.color.s4Hover }, "&:focus-visible": focusRing },
});

export const toaster = style({
  position: "fixed",
  left: "50%",
  bottom: vars.space.s8,
  translate: "-50% 0",
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
  zIndex: Z.toast,
  pointerEvents: "none",
});

export const toast = style({
  pointerEvents: "auto",
  padding: `${vars.space.s4} ${vars.space.s6}`,
  borderRadius: vars.radius.pill,
  background: vars.color.fg,
  color: vars.color.inkFg,
  fontSize: vars.type.small.size,
  boxShadow: vars.elevation.e3.shadow,
});

export const section = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
  padding: vars.space.s6,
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

export const sectionEmpty = style({ margin: 0, color: vars.color.faint, fontSize: vars.type.body.size });

export const navItemBottom = style({ flex: 1, display: "flex" });

export const strip = style({
  flex: "none",
  height: px(SIZES.topBar),
  display: "flex",
  alignItems: "center",
  gap: vars.space.s3,
  padding: `0 ${vars.space.s5}`,
  background: vars.color.bg,
});

export const centerWrap = style({ position: "relative", flex: 1, display: "flex", minHeight: 0 });

export const nowPill = style([
  {
    display: "inline-flex",
    alignItems: "center",
    gap: vars.space.s3,
    height: px(SIZES.pill),
    padding: `0 ${vars.space.s4}`,
    borderRadius: vars.radius.pill,
    background: vars.color.blueDim,
    color: vars.color.blueText,
    fontSize: vars.type.status.size,
    fontWeight: vars.type.status.weight,
    whiteSpace: "nowrap",
  },
]);

export const sheetTiles = style({ display: "grid", gridTemplateColumns: "1fr 1fr", gap: vars.space.s3 });

export const tile = style({
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: vars.space.s2,
  padding: vars.space.s5,
  borderRadius: vars.radius.tile,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  background: vars.color.s2,
  color: vars.color.fg,
  textAlign: "left",
  fontFamily: vars.font.sans,
  fontSize: vars.type.title.size,
  cursor: "pointer",
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}, transform ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    "&:hover": { background: vars.color.s4 },
    "&:active": { transform: `scale(${vars.pressScale})` },
    "&:focus-visible": focusRing,
    "&[aria-current='true']": { borderColor: vars.color.controlLine, background: vars.color.s4 },
  },
});

export const tileHint = style({ fontSize: vars.type.small.size, color: vars.color.mut });
export const sheetTitle = style([h1, { fontSize: vars.type.title.size }]);

export const sidePanel = style({ display: "flex", flexDirection: "column", gap: vars.space.s3, padding: `${vars.space.s8} ${vars.space.s6}` });

/** Text only screen readers get. */
export const srOnly = style({
  position: "absolute",
  width: vars.size.hairline,
  height: vars.size.hairline,
  overflow: "hidden",
  clipPath: "inset(50%)",
  whiteSpace: "nowrap",
});

export const pillText = style({ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" });
