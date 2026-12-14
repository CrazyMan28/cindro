/** Chat cards (S04): a diff, an attachment, a file offer. Paper cards with a mono header. */
import { keyframes, style } from "@vanilla-extract/css";
import { tokens } from "../design/tokens";
import { vars } from "../design/theme.css";
import * as ui from "../ui/ui.css";

const focus = { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap };

/** A card in the thread: as wide as the column allows, up to the reading width. */
export const card = style({
  margin: 0,
  width: "fit-content",
  minWidth: 0,
  maxWidth: `min(100%, ${vars.size.lede})`,
  borderRadius: vars.radius.card,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  background: vars.color.s1,
  boxShadow: vars.elevation.e1.shadow,
  overflow: "hidden",
  // A diff fills the column, so its code is not cut at a narrow box.
  selectors: { "&[data-wide]": { width: "100%" } },
});

export const head = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space.s3,
  padding: `${vars.space.s2} ${vars.space.s4}`,
  borderBottom: `${vars.size.hairline} solid ${vars.color.line}`,
  fontSize: vars.type.small.size,
  color: vars.color.mut,
});

/** The path: the folder shrinks first (it ellipsises), the file name stays whole. */
export const path = style({ flex: 1, minWidth: 0, display: "flex", fontFamily: vars.font.mono, whiteSpace: "nowrap" });
export const dir = style({ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", color: vars.color.mut });
export const base = style({ flex: "none", color: vars.color.fg });
export const added = style({ color: vars.color.greenText, fontVariantNumeric: vars.type.timer.numeric });
export const removed = style({ color: vars.color.redText, fontVariantNumeric: vars.type.timer.numeric });

export const lines = style({
  margin: 0,
  padding: `${vars.space.s2} 0`,
  maxHeight: vars.size.diffMax,
  overflow: "auto",
  fontFamily: vars.font.mono,
  fontSize: vars.type.mono.size,
  lineHeight: vars.type.mono.line,
});

export const ln = style({
  display: "block",
  padding: `0 ${vars.space.s4}`,
  whiteSpace: "pre",
  color: vars.color.mut,
  selectors: {
    '&[data-k="+"]': { background: vars.color.greenDim, color: vars.color.greenText },
    '&[data-k="-"]': { background: vars.color.redDim, color: vars.color.redText },
    '&[data-k="@"]': { color: vars.color.blueText },
  },
});

export const body = style({ display: "flex", alignItems: "center", gap: vars.space.s4, padding: vars.space.s4 });
export const glyph = style({ flex: "none", color: vars.color.mut });
export const file = style({ display: "flex", flexDirection: "column", minWidth: 0, flex: 1 });
export const fileName = style({ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: vars.color.fg, fontSize: vars.type.body.size });
export const fileMeta = style({ color: vars.color.mut, fontSize: vars.type.small.size });

/** A picture: in the same box it kept while loading (nothing jumps), fitted, on a soft ground. */
export const image = style({
  display: "block",
  width: vars.size.measure,
  maxWidth: "100%",
  height: vars.size.imageMax,
  objectFit: "contain",
  background: vars.color.s2,
  borderBottom: `${vars.size.hairline} solid ${vars.color.line}`,
});

/** The box a picture keeps while it loads (no layout shift when it lands). */
export const imageBox = style({
  width: vars.size.measure,
  maxWidth: "100%",
  height: vars.size.imageMax,
  background: vars.color.s2,
  borderBottom: `${vars.size.hairline} solid ${vars.color.line}`,
});

export const caption = style({ padding: `0 ${vars.space.s4} ${vars.space.s4}`, color: vars.color.mut, fontSize: vars.type.small.size });

export const save = style({
  position: "relative",
  border: "none",
  borderRadius: vars.radius.pill,
  minHeight: vars.size.pillAction,
  padding: `0 ${vars.space.s4}`,
  background: vars.color.s4,
  boxShadow: `inset 0 0 0 ${vars.size.hairline} ${vars.color.line2}`,
  color: vars.color.fg,
  font: "inherit",
  fontSize: vars.type.small.size,
  cursor: "pointer",
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}, transform ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    "&:hover": { background: vars.color.s4Hover },
    "&:active": { transform: `scale(${vars.pressScale})` },
    "&:focus-visible": focus,
  },
  // Touch: a 44 px hit area around the pill, the look unchanged (MOTION §4).
  "@media": {
    "(pointer: coarse)": {
      selectors: { "&::after": { content: '""', position: "absolute", inset: `calc((${vars.size.pillAction} - ${vars.size.control}) / 2) 0` } },
    },
  },
});

// ── S06: approvals, questions, ghosts and the fallback notice ────────────────

/** The paper card every ask and setup card shares (S06, S11): a setup card stays this plain paper. */
export const cardShell = {
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
  margin: 0,
  maxWidth: vars.size.measure,
  padding: vars.space.s5,
  borderRadius: vars.radius.card,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  background: vars.color.s1,
  boxShadow: vars.elevation.e1.shadow,
} as const;

/** "Needs you" is terracotta (BRIEF §1): a tinted whole border, never a stripe (DESIGN §10.4). */
const needsYouEdge = `color-mix(in srgb, ${vars.semantic.needsYou} 35%, transparent)`;
const needsYouRing = `0 0 0 ${vars.size.hairline} color-mix(in srgb, ${vars.semantic.needsYou} 18%, transparent)`;

const askBase = {
  ...cardShell,
  maxWidth: vars.size.cardMeasure,
  border: `${vars.size.hairline} solid ${needsYouEdge}`,
  boxShadow: `${needsYouRing}, ${vars.elevation.e1.shadow}`,
  transition: `box-shadow ${vars.duration.tap} ${vars.curve.out}, transform ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    '&:hover:not([aria-busy="true"])': { boxShadow: `${needsYouRing}, ${vars.elevation.e2.shadow}`, transform: `translateY(-${String(tokens.motion.hoverLift)}px)` },
    // A ghost: a dashed outline of the card on its way (DESIGN §7), not a finished card.
    '&[aria-busy="true"]': { borderStyle: "dashed", borderColor: vars.color.line2, background: "transparent", boxShadow: "none" },
    "&:focus-visible": { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap },
  },
} as const;

/** An approval and a question both wait on you: the same needs-you edge. */
export const approval = style(askBase);
export const question = style(askBase);

export const askHead = style({ display: "flex", alignItems: "center", gap: vars.space.s3, minWidth: 0 });
export const askWho = style({ display: "flex", gap: vars.space.s1, flex: 1, minWidth: 0, color: vars.color.mut, fontSize: vars.type.small.size });
export const askName = style({ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: vars.color.fg, fontWeight: vars.weight.medium });
export const askQuestion = style({
  margin: 0,
  color: vars.color.fg,
  fontFamily: vars.type.ask.family,
  fontSize: vars.type.ask.size,
  lineHeight: vars.type.ask.line,
  fontWeight: vars.type.ask.weight,
  letterSpacing: vars.type.ask.tracking,
  textWrap: "pretty",
});
export const askLine = style({ margin: 0, color: vars.color.text, fontSize: vars.type.body.size, lineHeight: vars.type.body.line });
export const askLabel = style({
  display: "block",
  marginBottom: vars.space.s1,
  color: vars.color.mut,
  fontSize: vars.type.label.size,
  fontWeight: vars.weight.medium,
  letterSpacing: vars.type.label.tracking,
  textTransform: vars.type.label.transform,
});
export const askSafer = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.small.size });
export const askFrom = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.small.size });
export const askFailed = style({ display: "flex", flexWrap: "wrap", alignItems: "center", gap: vars.space.s3, margin: 0, color: vars.color.redText, fontSize: vars.type.small.size });
export const fixLink = style([ui.link, { alignSelf: "center" }]);
export const ghostLine = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.small.size });
export const ghostBars = style({ display: "flex", flexDirection: "column", gap: vars.space.s2 });
export const ghostBar = ui.skeletonBar;
export const ghostBarShort = ui.skeletonBarLast;

export const risk = style({
  flex: "none",
  padding: `${vars.space.s1} ${vars.space.s3}`,
  borderRadius: vars.radius.pill,
  fontSize: vars.type.small.size,
  background: vars.color.s4,
  color: vars.color.softFg,
  selectors: {
    '&[data-risk="medium"]': { background: vars.color.amberDim, color: vars.color.amberText },
    '&[data-risk="high"]': { background: vars.color.redDim, color: vars.color.redText },
  },
});

export const askDetails = style({ display: "flex", flexDirection: "column", gap: vars.space.s2, paddingTop: vars.space.s2, borderTop: `${vars.size.hairline} solid ${vars.color.line}` });
export const askFacts = style({
  display: "grid",
  gridTemplateColumns: "max-content 1fr",
  columnGap: vars.space.s4,
  rowGap: vars.space.s1,
  margin: 0,
  fontSize: vars.type.small.size,
  color: vars.color.mut,
});
export const mono = style({ margin: 0, fontFamily: vars.font.mono, color: vars.color.fg, overflowWrap: "anywhere" });
export const askCode = style({
  margin: 0,
  padding: vars.space.s3,
  maxHeight: vars.size.measure,
  overflow: "auto",
  borderRadius: vars.radius.r1,
  background: vars.color.term,
  color: vars.color.termFg,
  fontFamily: vars.font.mono,
  fontSize: vars.type.mono.size,
  lineHeight: vars.type.mono.line,
  whiteSpace: "pre-wrap",
});

export const scopes = style({ display: "inline-flex", flexWrap: "wrap", alignSelf: "flex-start", maxWidth: "100%", padding: vars.space.s1, gap: vars.space.s1, borderRadius: vars.radius.pill, background: vars.color.s3 });
export const scope = style({
  minHeight: vars.size.control,
  padding: `0 ${vars.space.s4}`,
  border: 0,
  borderRadius: vars.radius.pill,
  background: "transparent",
  color: vars.color.mut,
  font: "inherit",
  fontSize: vars.type.small.size,
  cursor: "pointer",
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}, color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    // The chosen scope is a solid pill with an edge: a real state mark, not a 1.06:1 tint.
    '&[aria-checked="true"]': { background: vars.color.s1, color: vars.color.fg, boxShadow: `inset 0 0 0 ${vars.size.hairline} ${vars.color.controlLine}, ${vars.elevation.e1.shadow}` },
    "&:focus-visible": focus,
    "&:disabled": { opacity: vars.opacity.disabled, cursor: "not-allowed" },
  },
});

export const askActions = style({ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end", gap: vars.space.s3 });
export const approve = style([ui.button.primary, { selectors: { '&[aria-busy="true"]': { opacity: 1, cursor: "progress" } } }]);
export const deny = style([ui.button.danger, { selectors: { '&[aria-busy="true"]': { opacity: 1, cursor: "progress" } } }]);
export const quiet = style([ui.button.quiet]);
/** Its own line under the actions, so Approve and Deny… never wrap apart (UI review B1). */
export const footnote = style([ui.footnote, { margin: 0, alignSelf: "flex-end", textAlign: "end" }]);

const breathe = keyframes({ "0%, 100%": { opacity: 1 }, "50%": { opacity: vars.opacity.track } });
export const waiting = style({
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s2,
  minHeight: vars.size.chip,
  padding: `0 ${vars.space.s4}`,
  borderRadius: vars.radius.pill,
  background: vars.color.blueDim,
  color: vars.color.blueText,
  fontSize: vars.type.small.size,
  "::before": {
    content: '""',
    width: vars.size.dot,
    height: vars.size.dot,
    borderRadius: vars.radius.pill,
    background: vars.color.blue,
    // Still under reduced motion: it says "live", it isn't decoration (MOTION §5).
    animation: `${breathe} ${vars.duration.breathe} ease-in-out infinite`,
  },
});
/** Core took the answer: the card's actions squish into this pill (MOTION §3.4). */
export const sent = style({
  display: "inline-flex",
  alignItems: "center",
  minHeight: vars.size.chip,
  padding: `0 ${vars.space.s4}`,
  borderRadius: vars.radius.pill,
  background: vars.color.greenDim,
  color: vars.color.greenText,
  fontSize: vars.type.small.size,
  fontWeight: vars.weight.medium,
});

export const denyBox = style({ display: "flex", flexDirection: "column", gap: vars.space.s2 });
export const note = style({
  resize: "vertical",
  padding: vars.space.s3,
  borderRadius: vars.radius.r2,
  border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
  background: vars.color.bg,
  color: vars.color.fg,
  font: "inherit",
  fontSize: vars.type.body.size,
  selectors: { "&:focus-visible": focus },
});
export const count = style({ display: "flex", gap: vars.space.s2, margin: 0, alignSelf: "flex-end", color: vars.color.mut, fontSize: vars.type.small.size, fontVariantNumeric: vars.type.timer.numeric });
export const countBad = style([count, { color: vars.color.redText }]);

export const options = style({
  display: "flex",
  flexWrap: "wrap",
  gap: vars.space.s2,
  selectors: { "&[data-long]": { flexDirection: "column", alignItems: "stretch" } },
});
export const option = style([
  ui.button.secondary,
  {
    maxWidth: "100%",
    paddingBlock: vars.space.s3,
    lineHeight: vars.type.small.line,
    textAlign: "start",
    justifyContent: "flex-start",
    boxShadow: `inset 0 0 0 ${vars.size.hairline} ${vars.color.line2}`,
  },
]);
export const answerRow = style({ display: "flex", gap: vars.space.s2, alignItems: "center" });
export const answer = style({
  flex: 1,
  minWidth: 0,
  minHeight: vars.size.control,
  padding: `0 ${vars.space.s4}`,
  borderRadius: vars.radius.pill,
  border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
  background: vars.color.bg,
  color: vars.color.fg,
  font: "inherit",
  fontSize: vars.type.body.size,
  selectors: { "&:focus-visible": focus },
});
export const visuallyHidden = ui.srOnly;

export const notice = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space.s3,
  maxWidth: vars.size.cardMeasure,
  padding: `${vars.space.s3} ${vars.space.s4}`,
  borderRadius: vars.radius.r2,
  border: `${vars.size.hairline} dashed ${vars.color.line2}`,
  color: vars.color.mut,
  fontSize: vars.type.small.size,
});
export const noticeText = style({ display: "flex", flexDirection: "column", gap: vars.space.s1, flex: 1, minWidth: 0 });
export const noticeTitle = style({ color: vars.color.fg });
export const receipt = style({ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: vars.space.s1 });
export const receiptNote = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.small.size });
