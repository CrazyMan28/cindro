/**
 * Settings › Connected (P03): paper rows like You's that fold open in place. One field style
 * (the app's pill), forms without boxes, 44 px targets, an s7 rhythm between groups. On a desktop
 * the sheet widens to a reading width while Connected is open (no shell file changes).
 */
import { globalStyle, keyframes, style } from "@vanilla-extract/css";
import { vars } from "../../../design/theme.css";
import { sheet } from "../../../shell/shell.css";
import * as ui from "../../../ui/ui.css";

const focus = {
  outline: `${vars.size.focus} solid ${vars.color.focus}`,
  outlineOffset: vars.size.focusGap,
} as const;

/** A control waiting for Core keeps the keyboard: aria-disabled, never `disabled`. */
const waits = { "&[aria-disabled='true']": { opacity: vars.opacity.disabled, cursor: "progress" } } as const;

export const panel = style({ display: "flex", flexDirection: "column", gap: vars.space.s7, minWidth: 0 });

// The desktop sheet is narrow for tiles; Connected's rows and forms read better wider.
globalStyle(`${sheet}:has(${panel})`, { width: `min(${vars.size.setupPage}, calc(100vw - ${vars.space.s3} * 2))` });

export const line = style({ margin: 0, color: vars.color.text, fontSize: vars.type.body.size, lineHeight: vars.type.body.line, overflowWrap: "break-word" });
export const hint = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.small.size, lineHeight: vars.type.small.line, overflowWrap: "break-word" });
export const mono = style({ fontFamily: vars.font.mono });
export const error = style({ margin: 0, color: vars.color.redText, fontSize: vars.type.small.size, lineHeight: vars.type.small.line, overflowWrap: "anywhere" });
export const waiting = style({ margin: 0, color: vars.color.terraText, fontSize: vars.type.small.size, lineHeight: vars.type.small.line });
/** Always mounted, so a screen reader hears what lands in it; empty takes no room. */
export const live = style({ display: "flex", flexDirection: "column", gap: vars.space.s2, selectors: { "&:empty": { display: "none" } } });
export const good = style({ margin: 0, color: vars.color.greenText, fontSize: vars.type.small.size });
/** Live progress and info (P05): blue, never the needs-you terracotta; the seconds don't jitter. */
export const progress = style({
  margin: 0,
  color: vars.color.blueText,
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
  fontVariantNumeric: vars.type.timer.numeric,
  overflowWrap: "break-word",
});
/** What needs you, as a chip: "1 to compare" (terracotta) or "1 not syncing" (red). */
export const attention = style({
  display: "inline-flex",
  alignItems: "center",
  minHeight: vars.size.badge,
  padding: `0 ${vars.space.s3}`,
  borderRadius: vars.radius.pill,
  background: vars.color.terraDim,
  color: vars.color.terraText,
  fontSize: vars.type.chip.size,
  fontWeight: vars.weight.medium,
  whiteSpace: "nowrap",
  selectors: { '&[data-tone="bad"]': { background: vars.color.redDim, color: vars.color.redText } },
});
/** One short state on a closed row, only when it isn't fine. */
export const state = style({
  margin: 0,
  fontSize: vars.type.chip.size,
  lineHeight: vars.type.small.line,
  color: vars.color.terraText,
  selectors: { '&[data-tone="bad"]': { color: vars.color.redText }, '&[data-tone="live"]': { color: vars.color.blueText } },
});

/** A group's heading inside a section: the label type, like You's. */
export const subhead = style({
  margin: 0,
  color: vars.color.mut,
  fontFamily: vars.type.label.family,
  fontSize: vars.type.label.size,
  fontWeight: vars.type.label.weight,
  letterSpacing: vars.type.label.tracking,
  lineHeight: vars.type.label.line,
  textTransform: vars.type.label.transform,
  minWidth: 0,
  overflowWrap: "break-word",
});
export const subheadNeeds = style([subhead, { color: vars.color.terraText }]);

export const group = style({ display: "flex", flexDirection: "column", gap: vars.space.s3, minWidth: 0 });
export const groups = style({ display: "flex", flexDirection: "column", gap: vars.space.s7, minWidth: 0 });

export const list = style({ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: vars.space.s2, minWidth: 0 });

export const item = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s4,
  padding: `${vars.space.s4} ${vars.space.s5}`,
  borderRadius: vars.radius.r3,
  background: vars.color.s1,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  minWidth: 0,
});
/** Something that needs you: a terracotta edge. */
export const itemNeeds = style([item, { borderColor: vars.color.terra, background: vars.color.terraDim }]);

export const itemHead = style({ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", alignItems: "center", gap: vars.space.s3, minHeight: vars.size.control });
export const itemText = style({ display: "flex", flexDirection: "column", gap: vars.space.s1, minWidth: 0, overflowWrap: "break-word" });
export const itemName = style({ margin: 0, color: vars.color.fg, fontSize: vars.type.body.size, lineHeight: vars.type.body.line, fontWeight: vars.weight.semibold, overflowWrap: "anywhere" });
export const itemSub = style({ color: vars.color.mut, fontSize: vars.type.small.size, lineHeight: vars.type.small.line, overflowWrap: "break-word" });
export const itemSubNeeds = style([itemSub, { color: vars.color.terraText, fontWeight: vars.weight.medium }]);
/** A one-line sub-line that ends in … (its full text is its title). */
export const clip = style([itemSub, { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }]);

/** A tool row: its switch and name, then the one ⋯ button. */
export const toolRow = style({ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", alignItems: "center", gap: vars.space.s3, minWidth: 0 });

export const buttons = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s3, alignItems: "center" });
export const small = style([ui.button.secondary, { selectors: { ...waits, "&:focus-visible": focus } }]);
export const quiet = style([ui.button.quiet, { selectors: { ...waits, "&:focus-visible": focus } }]);
/** A text-only quiet button that starts a column: its word lines up with the column's edge. */
export const quietStart = style([quiet, { marginInlineStart: `calc(${vars.space.s6} * -1)` }]);
export const primary = style([ui.button.primary, { selectors: { ...waits, "&:focus-visible": focus } }]);
export const danger = style([ui.button.danger, { selectors: { ...waits, "&:focus-visible": focus } }]);
/** ⋯: a 44 px round target. */
export const moreButton = style([
  ui.button.quiet,
  { width: vars.size.control, padding: 0, fontSize: vars.type.body.size, selectors: { "&:focus-visible": focus } },
]);

/** What Open, More or Browse shows. Its motion is motion/react's (reduced motion: a fade). */
export const fold = style({ display: "flex", flexDirection: "column", gap: vars.space.s5, minWidth: 0, overflow: "hidden" });

const foldIn = keyframes({ from: { opacity: 0, transform: `translateY(calc(${vars.space.s2} * -1))` }, to: { opacity: 1, transform: "none" } });
/** The app's own reduced motion (`data-motion="reduced"`): every move becomes a fade (MOTION §2). */
const fadeIn = keyframes({ from: { opacity: 0 }, to: { opacity: 1 } });

/** A fold that is simply shown (P05's Folders and Remote machines), entering softly; nothing clips its focus rings. */
export const foldSoft = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
  minWidth: 0,
  "@media": {
    "(prefers-reduced-motion: no-preference)": {
      animation: `${foldIn} ${vars.duration.card} ${vars.curve.out}`,
    },
  },
  // In-app reduced motion (Settings › You) too, not only the system's: the move becomes a fade (MOTION §2).
  selectors: { ":root[data-motion='reduced'] &": { animationName: fadeIn } },
});

/** A form inside a row: a hairline above, no box, no notch. */
export const form = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s4,
  paddingTop: vars.space.s5,
  borderTop: `${vars.size.hairline} solid ${vars.color.line}`,
  minWidth: 0,
});
export const formTitle = style({ margin: 0, color: vars.color.fg, fontSize: vars.type.small.size, fontWeight: vars.weight.semibold, lineHeight: vars.type.small.line });
export const label = style({ display: "flex", flexDirection: "column", gap: vars.space.s2, color: vars.color.mut, fontSize: vars.type.chip.size, minWidth: 0 });

/** The one field style: the app's pill, on the page colour, in the app's font. */
export const input = style([ui.secure, { fontFamily: vars.font.sans, letterSpacing: "normal" }]);
// Keys use SecureField (ui.secure, in mono): inside Connected they take the same font as every field.
globalStyle(`${panel} input[type="password"]`, { fontFamily: vars.font.sans, letterSpacing: "normal" });
// Where it runs: the segmented choice at full control height inside a form.
globalStyle(`${form} [role="radio"]`, { minHeight: vars.size.control });

/** Who can use an account: one line per bot. */
export const whoRow = style({ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", alignItems: "center", gap: vars.space.s3, minHeight: vars.size.control, minWidth: 0 });
export const whoName = style({ color: vars.color.fg, fontSize: vars.type.small.size, fontWeight: vars.weight.medium });
export const editor = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
  padding: vars.space.s4,
  borderRadius: vars.radius.r2,
  background: vars.color.s2,
  minWidth: 0,
});

/** A status, not a button: small, outlined in its own colour. */
export const badge = style({
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s1,
  minHeight: vars.size.badge,
  padding: `${vars.space.s1} ${vars.space.s3}`,
  borderRadius: vars.radius.pill,
  border: `${vars.size.hairline} solid currentColor`,
  background: "transparent",
  color: vars.color.mut,
  fontSize: vars.type.tag.size,
  fontWeight: vars.type.tag.weight,
  lineHeight: vars.type.tag.line,
  width: "fit-content",
});
export const badgeGood = style([badge, { background: vars.color.greenDim, color: vars.color.greenText }]);
export const badgeWarn = style([badge, { background: vars.color.amberDim, color: vars.color.amberText }]);
export const badgeNeeds = style([badge, { background: vars.color.terraDim, color: vars.color.terraText }]);

/** An on/off switch drawn in place (P05's "Leave alone" on a virtual machine). */
export const switchTrack = style({
  position: "relative",
  flex: "none",
  width: `calc(${vars.size.chip} * 1.75)`,
  height: vars.size.chip,
  borderRadius: vars.radius.pill,
  border: "none",
  background: vars.color.s4,
  // The off track's edge keeps 3:1 against the card in both themes (review fix: s4 alone was 1.1–1.3).
  boxShadow: `inset 0 0 0 ${vars.size.hairline} ${vars.color.controlLine}`,
  cursor: "pointer",
  transition: `background ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    "&[aria-checked='true']": { background: vars.color.greenText, boxShadow: "none" },
    "&:focus-visible": focus,
    "&:disabled": { cursor: "progress" },
    "&[aria-disabled='true']": { opacity: vars.opacity.disabled, cursor: "default" },
  },
});
export const switchKnob = style({
  position: "absolute",
  top: vars.size.hairline,
  left: vars.size.hairline,
  width: `calc(${vars.size.chip} - ${vars.size.hairline} * 2)`,
  height: `calc(${vars.size.chip} - ${vars.size.hairline} * 2)`,
  borderRadius: vars.radius.pill,
  background: vars.color.fg,
  transition: `transform ${vars.duration.tap} ${vars.curve.out}`,
  selectors: { [`${switchTrack}[aria-checked='true'] &`]: { transform: `translateX(calc(${vars.size.chip} * 0.75))`, background: vars.color.inkFg } },
});
