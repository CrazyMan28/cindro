/**
 * The shared primitives in B+ "Paper plus" (BRIEF §1, MOTION.md §2): warm paper surfaces,
 * pill buttons, serif titles, soft shadows. Terracotta means "needs you", blue "live",
 * green "done". Every value comes from the generated tokens.
 */
import { globalStyle, keyframes, style, styleVariants } from "@vanilla-extract/css";
import { vars } from "../design/theme.css";
import { tokens } from "../design/tokens";

/** Keyboard focus: a real outline, so it survives forced colours and never paints a halo. */
const focusRing = {
  outline: `${vars.size.focus} solid ${vars.color.focus}`,
  outlineOffset: vars.size.focusGap,
} as const;

/** Press feedback in the same frame, released with the tap curve (MOTION §4). */
export const pressFeedback = {
  transition: [
    `transform ${vars.duration.tap} ${vars.curve.out}`,
    `background-color ${vars.duration.tap} ${vars.curve.out}`,
    `color ${vars.duration.tap} ${vars.curve.out}`,
    `box-shadow ${vars.duration.tap} ${vars.curve.out}`,
  ].join(", "),
  selectors: {
    "&:focus-visible": focusRing,
    "&:active:not(:disabled):not([aria-disabled='true'])": { transform: `scale(${vars.pressScale})` },
    "&:disabled": { opacity: vars.opacity.disabled, cursor: "not-allowed" },
    // A busy or pending press keeps focus (aria-disabled, never disabled) and says it's working;
    // so does one that can't be used yet (P06: a held change, nothing to save).
    "&[aria-disabled='true']": { opacity: vars.opacity.disabled, cursor: "progress" },
  },
} as const;

/** A button with its footnote or effect line under it; the button keeps its own width. */
export const stack = style({ display: "inline-flex", flexDirection: "column", alignItems: "flex-start", gap: vars.space.s1 });

const buttonBase = style([
  pressFeedback,
  {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: vars.space.s3,
    minHeight: vars.size.control,
    padding: `0 ${vars.space.s6}`,
    borderRadius: vars.radius.pill,
    border: `${vars.size.hairline} solid transparent`,
    fontFamily: vars.type.button.family,
    fontSize: vars.type.button.size,
    fontWeight: vars.type.button.weight,
    lineHeight: vars.type.button.line,
    letterSpacing: vars.type.button.tracking,
    cursor: "pointer",
    userSelect: "none",
    WebkitTapHighlightColor: "transparent",
  },
]);

export const button = styleVariants({
  /** The one main action on a card: an ink pill. */
  primary: [
    buttonBase,
    {
      background: vars.color.fg,
      color: vars.color.inkFg,
      boxShadow: vars.elevation.e1.shadow,
      selectors: { "&:hover:not(:disabled):not([aria-disabled='true'])": { boxShadow: vars.elevation.e2.shadow } },
    },
  ],
  secondary: [
    buttonBase,
    {
      background: vars.color.s4,
      color: vars.color.softFg,
      selectors: { "&:hover:not(:disabled):not([aria-disabled='true'])": { background: vars.color.s4Hover } },
    },
  ],
  quiet: [
    buttonBase,
    {
      background: "transparent",
      color: vars.color.mut,
      selectors: { "&:hover:not(:disabled):not([aria-disabled='true'])": { color: vars.color.fg, background: vars.color.s4 } },
    },
  ],
  danger: [
    buttonBase,
    {
      background: vars.color.redDim,
      color: vars.color.redText,
      selectors: { "&:hover:not(:disabled):not([aria-disabled='true'])": { borderColor: vars.color.red } },
    },
  ],
});

export const footnote = style({
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
  color: vars.color.mut,
});

export const effect = style([footnote, { maxWidth: vars.size.measure }]);

const fill = keyframes({ from: { strokeDashoffset: "100" }, to: { strokeDashoffset: "0" } });

/** Hold to approve: an ink pill whose terracotta ring fills over 600 ms (MOTION §3.4). */
export const hold = style([
  buttonBase,
  {
    position: "relative",
    background: vars.color.fg,
    color: vars.color.inkFg,
    boxShadow: vars.elevation.e1.shadow,
    paddingLeft: vars.space.s5,
    selectors: { '&[data-holding="true"]': { transform: `scale(${vars.pressScale})` } },
  },
]);

/**
 * The frame's STOP (B+ `.b-btn-stop`): chip height, transparent with a red edge and red text;
 * a soft red on hover; full red only while held. Its footprint is pinned (never resizes).
 */
export const holdStop = style({
  flex: "none",
  minHeight: vars.size.chip,
  minWidth: `calc(${vars.size.chip} * 2.5)`,
  padding: `0 ${vars.space.s5} 0 ${vars.space.s3}`,
  gap: vars.space.s2,
  whiteSpace: "nowrap",
  background: "transparent",
  color: vars.color.redText,
  borderColor: "transparent",
  boxShadow: `inset 0 0 0 ${vars.size.dotLine} ${vars.color.red}`,
  fontSize: vars.type.buttonSm.size,
  letterSpacing: vars.type.label.tracking,
  selectors: {
    "&:hover": { background: vars.color.redDim },
    '&[data-holding="true"], &[data-holding="true"]:hover': { background: vars.color.red, color: vars.color.inkFg },
  },
});

/** STOP's word and its count share one cell, so swapping them moves nothing. */
export const holdFace = style({ display: "inline-grid", justifyItems: "center" });
export const holdCell = style({ gridArea: "1 / 1" });
export const holdHidden = style({ visibility: "hidden" });

export const holdRing = style({
  width: vars.size.holdRing,
  height: vars.size.holdRing,
  flex: "none",
  transform: "rotate(-90deg)",
  fill: "none",
  strokeWidth: vars.size.holdStroke,
  strokeLinecap: "round",
  // The ring's fill on the ink pill: terracotta tuned for contrast on fg (needsYouOnInk).
  stroke: vars.color.needsYouOnInk,
  strokeDasharray: "100",
  strokeDashoffset: "100",
  selectors: {
    [`${hold}[data-holding="true"] &`]: {
      animation: `${fill} ${vars.duration.hold} linear forwards`,
      // Outranks the global reduced-motion rule: the ring must fill exactly when the hold commits.
      animationDuration: `${vars.duration.hold} !important`,
    },
    // On STOP's red the terracotta ring would vanish: it fills in the ink-on-red colour.
    [`${holdStop} &`]: { stroke: vars.color.inkFg },
  },
});

/** The empty ring: the pill's own ink, faint. */
export const holdTrack = style({ stroke: "currentColor", opacity: vars.opacity.track, strokeDashoffset: "0" });

/** The whole row is the target: a label round the switch, at least a control tall (DESIGN §4.3). */
export const toggleRow = style({
  display: "inline-grid",
  gridTemplateColumns: "auto minmax(0, 1fr)",
  alignItems: "center",
  columnGap: vars.space.s5,
  minHeight: vars.size.control,
  cursor: "pointer",
  selectors: { '&[data-held="true"]': { cursor: "progress" } },
});

export const toggle = style({
  position: "relative",
  flex: "none",
  width: vars.size.toggleW,
  height: vars.size.toggleH,
  borderRadius: vars.radius.pill,
  border: "none",
  background: vars.color.line2,
  // The off state's 3:1 edge (WCAG 1.4.11); on and pending fill the track instead.
  boxShadow: `inset 0 0 0 ${vars.size.hairline} ${vars.color.controlLine}`,
  cursor: "pointer",
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}, box-shadow ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    '&[data-state="on"]': { background: vars.semantic.verified, boxShadow: "none" },
    // Waiting on you: a soft terracotta track and a terracotta ring round the knob.
    '&[data-state="pending"]': {
      background: vars.semantic.needsYouDim,
      boxShadow: `inset 0 0 0 ${vars.size.hairline} ${vars.semantic.needsYou}`,
      cursor: "progress",
    },
    // A 44 px hit row round the 28 px track (WCAG 2.5.5 / DESIGN targets).
    "&::before": {
      content: "",
      position: "absolute",
      inset: `calc((${vars.size.control} - ${vars.size.toggleH}) / -2) 0`,
    },
    "&::after": {
      content: "",
      position: "absolute",
      top: vars.size.knobInset,
      left: vars.size.knobInset,
      width: vars.size.knob,
      height: vars.size.knob,
      borderRadius: vars.radius.pill,
      background: vars.color.knob,
      boxShadow: vars.elevation.e1.shadow,
      transition: `transform ${vars.duration.tap} ${vars.curve.out}`,
    },
    '&[data-state="on"]::after': { transform: `translateX(${vars.size.knobTravel})` },
    '&[data-state="pending"]::after': {
      transform: `translateX(${vars.size.knobPending})`,
      boxShadow: `0 0 0 ${vars.size.focus} ${vars.semantic.needsYou}`,
    },
    // Last, so the ring wins over the state's own box-shadow.
    "&:focus-visible": focusRing,
  },
});

export const toggleText = style({ display: "flex", flexDirection: "column", gap: vars.space.s1, minWidth: 0 });
export const toggleLabel = style({ display: "inline-flex", alignItems: "center", gap: vars.space.s2, fontSize: vars.type.body.size, lineHeight: vars.type.body.line, color: vars.color.fg });
export const toggleIcon = style({ display: "inline-flex", color: vars.color.mut });
globalStyle(`${toggleIcon} svg`, { width: vars.size.glyph, height: vars.size.glyph });
export const toggleHint = style({ fontSize: vars.type.small.size, lineHeight: vars.type.small.line, color: vars.color.mut });
const fadeIn = keyframes({ from: { opacity: 0 }, to: { opacity: 1 } });

/** The waiting words: their own line under the label, fading in, with a slow amber pulse. */
export const pendingText = style({
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s2,
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
  color: vars.color.terraText,
  "@media": {
    "(prefers-reduced-motion: no-preference)": { animation: `${fadeIn} ${vars.duration.card} ${vars.curve.out}` },
  },
  selectors: { ":root[data-motion='reduced'] &": { animation: "none" } },
});

const breathe = keyframes({ "0%, 100%": { opacity: vars.opacity.track }, "50%": { opacity: "1" } });

export const pendingDot = style({
  flex: "none",
  width: vars.size.dot,
  height: vars.size.dot,
  borderRadius: vars.radius.pill,
  background: vars.color.amber,
  animation: `${breathe} ${vars.duration.breathe} ${vars.curve.ease} infinite`,
});

/** A paper card: the surface for empty and error states. */
export const state = style({
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: vars.space.s4,
  padding: vars.space.s7,
  borderRadius: vars.radius.card,
  background: vars.elevation.e2.bg,
  border: `${vars.size.hairline} solid ${vars.elevation.e2.border}`,
  boxShadow: vars.elevation.e2.shadow,
});

export const stateTitle = style({
  margin: 0,
  fontFamily: vars.type.title.family,
  fontSize: vars.type.title.size,
  fontWeight: vars.type.title.weight,
  lineHeight: vars.type.title.line,
  letterSpacing: vars.type.title.tracking,
  color: vars.color.fg,
});

export const stateBody = style({ margin: 0, fontSize: vars.type.small.size, lineHeight: vars.type.small.line, color: vars.color.mut });

/** An empty state as one line inside a card: the words, then a quiet action. */
export const stateInline = style({ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: vars.space.s3 });

export const stateInlineText = style({
  margin: 0,
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s3,
  color: vars.color.mut,
  fontSize: vars.type.body.size,
  lineHeight: vars.type.body.line,
});

/** The quiet action sits on the card's edge: its padding bleeds out so its words line up. */
export const stateInlineAction = style({ marginInlineEnd: `calc(-1 * ${vars.space.s4})` });

const shimmer = keyframes({ from: { backgroundPosition: "200% 0" }, to: { backgroundPosition: "-200% 0" } });

export const skeleton = style({ display: "flex", flexDirection: "column", gap: vars.space.s3, width: "100%", minWidth: 0 });

export const skeletonBar = style({
  height: vars.size.skeletonBar,
  borderRadius: vars.radius.pill,
  background: `linear-gradient(90deg, ${vars.color.s4} 25%, ${vars.color.s4Hover} 50%, ${vars.color.s4} 75%)`,
  backgroundSize: "200% 100%",
  animation: `${shimmer} ${vars.duration.shimmer} linear infinite`,
  "@media": { "(prefers-reduced-motion: reduce)": { animation: "none" } },
  selectors: { ':root[data-motion="reduced"] &': { animation: "none" } },
});

/** The last bar is shorter, like the end of a paragraph. */
export const skeletonBarLast = style([skeletonBar, { width: "60%" }]);

export const lane = style({ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: vars.space.s3 });
export const laneItem = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space.s3,
  fontSize: vars.type.small.size,
  color: vars.color.mut,
  selectors: {
    '&[aria-current="step"]': { color: vars.color.fg, fontWeight: vars.weight.medium },
    '&[data-state="done"]': { color: vars.color.greenText },
  },
});
export const glyph = style({ width: vars.size.glyph, textAlign: "center" });
/** The next step's empty ring, drawn in CSS ("◌" is not in the bundled Inter subset). */
export const glyphRing = style([
  glyph,
  {
    selectors: {
      "&::before": {
        content: "",
        display: "inline-block",
        width: vars.size.dot,
        height: vars.size.dot,
        border: `${vars.size.dotLine} solid currentColor`,
        borderRadius: vars.radius.pill,
      },
    },
  },
]);

/** Reduced motion's countdown next to the label ("Hold · 0.4 s", DESIGN §7.5). */
export const holdCount = style({
  fontSize: vars.type.timer.size,
  fontWeight: vars.type.timer.weight,
  fontVariantNumeric: vars.type.timer.numeric,
  letterSpacing: 0,
  whiteSpace: "nowrap",
});

export const srOnly = style({
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clipPath: "inset(50%)",
  whiteSpace: "nowrap",
});

/** "Say it instead": a soft pill that hands an intent to chat. */
export const chip = style([
  pressFeedback,
  {
    display: "inline-flex",
    alignItems: "center",
    gap: vars.space.s2,
    minHeight: vars.size.chip,
    padding: `0 ${vars.space.s5}`,
    borderRadius: vars.radius.pill,
    border: `${vars.size.hairline} dashed ${vars.color.line2}`,
    background: "transparent",
    color: vars.color.mut,
    fontFamily: vars.type.chip.family,
    fontSize: vars.type.chip.size,
    fontWeight: vars.type.chip.weight,
    cursor: "pointer",
    selectors: { "&:hover": { color: vars.color.fg, borderStyle: "solid", background: vars.color.s4 } },
    "@media": { "(pointer: coarse)": { minHeight: vars.size.control } },
  },
]);

/** The intent chip's sparkle, in the brand's warm accent. */
export const chipIcon = style({ flex: "none", color: vars.color.terraText });

/** The key that opens the chip (desktop only: a phone has no Tab key). */
export const chipKey = style({
  flex: "none",
  fontFamily: vars.font.mono,
  fontSize: vars.type.tiny.size,
  color: vars.color.mut,
  border: `${vars.size.hairline} solid ${vars.color.line2}`,
  borderRadius: vars.radius.r1,
  padding: `0 ${vars.space.s2}`,
  "@media": { "(pointer: coarse)": { display: "none" } },
});

export const pill = styleVariants({
  done: { color: vars.color.greenText, background: vars.color.greenDim },
  denied: { color: vars.color.redText, background: vars.color.s4 },
  withdrawn: { color: vars.color.mut, background: vars.color.s4 },
  stopped: { color: vars.color.mut, background: vars.color.s4 },
  failed: { color: vars.color.redText, background: vars.color.redDim },
  waiting: { color: vars.color.terraText, background: vars.color.terraDim },
});

export const pillBase = style({
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s1,
  padding: `${vars.space.s1} ${vars.space.s4}`,
  borderRadius: vars.radius.pill,
  fontSize: vars.type.chip.size,
  fontWeight: vars.type.chip.weight,
  maxWidth: vars.size.measure,
  minWidth: 0,
});

export const pillText = style({ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" });

export const note = style({ display: "flex", flexDirection: "column", gap: vars.space.s3, fontSize: vars.type.small.size, color: vars.color.mut });

export const link = style({
  alignSelf: "flex-start",
  background: "none",
  border: "none",
  padding: 0,
  minHeight: vars.size.control,
  color: vars.color.blueText,
  fontFamily: vars.type.link.family,
  fontSize: vars.type.link.size,
  fontWeight: vars.type.link.weight,
  lineHeight: vars.type.link.line,
  cursor: "pointer",
  textDecoration: "underline",
  textUnderlineOffset: vars.size.underline,
  selectors: { "&:focus-visible": focusRing },
});

/** A secret field (SecureField): masked, spaced digits, a pill like the other inputs. */
export const secure = style({
  width: "100%",
  minHeight: vars.size.control,
  padding: `0 ${vars.space.s4}`,
  borderRadius: vars.radius.pill,
  border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
  background: vars.color.bg,
  color: vars.color.fg,
  fontFamily: vars.font.mono,
  fontSize: vars.type.body.size,
  letterSpacing: vars.type.label.tracking,
  selectors: {
    "&:focus-visible": focusRing,
    "&:disabled": { opacity: vars.opacity.disabled },
    '&[aria-invalid="true"]': { borderColor: vars.color.red },
  },
});

/**
 * S07: the bot's one activity line (status line, header, rail, pill). The words take the ellipsis
 * and the timer never does; only the timer is in tabular numerals (plain words keep their shape).
 */
export const activityLine = style({
  display: "inline-flex",
  alignItems: "baseline",
  gap: vars.space.s1,
  minWidth: 0,
  maxWidth: "100%",
  whiteSpace: "nowrap",
  fontSize: vars.type.status.size,
  fontWeight: vars.type.status.weight,
  color: vars.color.mut,
  selectors: { '&[data-needs="true"]': { color: vars.color.amberText } },
});

/**
 * The #10 mark (DESIGN §7.4): a solid amber ring drawn by ::after, two beats of opacity and a
 * small scale, never a glow (BRIEF §1). Reduced motion holds it still instead (MOTION §2).
 */
const pulseBeat = keyframes({
  "0%": { opacity: 0, transform: `scale(${String(tokens.motion.pressScale)})` },
  "50%": { opacity: 1, transform: "scale(1)" },
  "100%": { opacity: 0, transform: "scale(1)" },
});
export const pulseRing = style({
  position: "relative",
  borderRadius: vars.radius.card,
  selectors: {
    "&::after": {
      content: '""',
      position: "absolute",
      inset: `calc(-1 * ${vars.space.s1})`,
      borderRadius: "inherit",
      border: `${vars.size.focus} solid ${vars.color.amber}`,
      opacity: 0,
      pointerEvents: "none",
    },
    '&[data-pulse="true"]::after': { animation: `${pulseBeat} ${vars.duration.pulse} ${vars.curve.out} 2` },
    '&[data-pulse="still"]::after': { opacity: 1, animation: "none" },
  },
});

export const activityWords = style({ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" });
export const activityTime = style({ flex: "none", fontVariantNumeric: vars.type.timer.numeric });
/** A PIN: short, centred, its dots spaced so you can count them. */
export const securePin = style({ maxWidth: "16ch", textAlign: "center", letterSpacing: "0.3em" });
export const secureBox = style({ display: "flex", flexDirection: "column", gap: vars.space.s2 });
/** A field's visible label: above it, never only a placeholder. */
export const fieldLabel = style({ color: vars.color.text, fontSize: vars.type.small.size, fontWeight: vars.weight.medium });
