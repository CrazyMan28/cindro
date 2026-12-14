/** Home (S02): the header, the rows inside Needs you, Happening now and Coming up, the briefing and the setup tray. */
import { style } from "@vanilla-extract/css";
import { vars } from "../../design/theme.css";
import { app, sectionTitle } from "../../shell/shell.css";

const focus = { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap };
const compact = `${app}[data-size='compact'] &`;

// ── the header ───────────────────────────────────────────────────────────────

/** The executive's face beside "Today", the greeting line and the live summary. */
export const hero = style({ display: "flex", alignItems: "center", gap: vars.space.s7 });

export const heroFace = style({
  flex: "none",
  display: "inline-flex",
  padding: 0,
  border: "none",
  borderRadius: vars.radius.pill,
  background: "transparent",
  cursor: "pointer",
  selectors: { "&:focus-visible": focus },
});

export const heroWords = style({ display: "flex", flexDirection: "column", gap: vars.space.s2, minWidth: 0 });

/** "Good morning · Monday 14 December · 9:41 AM · Focus". */
export const greet = style({
  margin: 0,
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
  color: vars.color.mut,
  fontVariantNumeric: vars.type.timer.numeric,
});

// ── a part's header ──────────────────────────────────────────────────────────

/** A part's kicker on the left, its one quiet way out (Open Inbox, the age line) on the right. */
export const head = style({ display: "flex", alignItems: "center", justifyContent: "space-between", gap: vars.space.s4, minHeight: vars.size.pillAction });

/** Needs you's kicker while something waits: the count, in the colour of waiting on you. */
export const kickerWaiting = style([sectionTitle, { color: vars.color.terraText }]);

/** A quiet header button keeps the header's height and lines its words up with the card's edge. */
export const headAction = style({ minHeight: vars.size.pillAction, marginBlock: `calc(-1 * ${vars.space.s2})`, marginInlineEnd: `calc(-1 * ${vars.space.s4})` });

// ── rows ─────────────────────────────────────────────────────────────────────

export const list = style({ display: "flex", flexDirection: "column", gap: vars.space.s1, margin: 0, padding: 0, listStyle: "none" });

/**
 * One row: the face, what it is (and its second line), then when or what to do. Its text sits on
 * the kicker's edge (UI 7). On the phone what to do drops under the words, so titles keep wide (UI 6).
 */
export const row = style({
  display: "grid",
  gridTemplateColumns: "auto minmax(0, 1fr) auto",
  alignItems: "center",
  columnGap: vars.space.s4,
  rowGap: vars.space.s1,
  width: "100%",
  padding: `${vars.space.s3} 0`,
  borderRadius: vars.radius.r2,
  border: "none",
  background: "transparent",
  color: vars.color.fg,
  font: "inherit",
  textAlign: "start",
  selectors: { [compact]: { gridTemplateColumns: "auto minmax(0, 1fr)", columnGap: vars.space.s3 } },
});

/**
 * A row you can open. The hover fill bleeds past the text (UI 7), shows on the card in both
 * themes (UI 11), and a press barely shrinks a row this wide (UI 12).
 */
export const action = style([
  row,
  {
    width: `calc(100% + ${vars.space.s4} * 2)`,
    marginInline: `calc(-1 * ${vars.space.s4})`,
    paddingInline: vars.space.s4,
    cursor: "pointer",
    transition: `background-color ${vars.duration.tap} ${vars.curve.out}, transform ${vars.duration.tap} ${vars.curve.out}`,
    selectors: {
      "&:hover": { background: vars.color.s4 },
      "&:active": { transform: `scale(${vars.pressScaleWide})` },
      "&:focus-visible": focus,
      [compact]: {
        width: `calc(100% + ${vars.space.s3} * 2)`,
        marginInline: `calc(-1 * ${vars.space.s3})`,
        paddingInline: vars.space.s3,
      },
    },
  },
]);

export const faceSlot = style({ display: "inline-flex", width: vars.size.faceHomeRow, height: vars.size.faceHomeRow });

export const words = style({ display: "flex", flexDirection: "column", gap: vars.space.s1, minWidth: 0 });

export const title = style({ fontSize: vars.type.body.size, lineHeight: vars.type.body.line, color: vars.color.fg, textWrap: "pretty" });

export const meta = style({ fontSize: vars.type.small.size, lineHeight: vars.type.small.line, color: vars.color.mut, whiteSpace: "nowrap" });

/** A row's second line: who and when, the live status, or what kind it is. */
export const sub = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space.s2,
  // A long status wraps rather than pushing the row wide (S07).
  minWidth: 0,
  overflowWrap: "anywhere",
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
  color: vars.color.mut,
});

/** A Coming up row's kind glyph, beside its words. */
export const glyph = style({ flex: "none", color: vars.color.mut });

/** Work waiting on you: the colour of waiting on you. */
export const waiting = style([sub, { color: vars.color.terraText }]);

/** The small blue dot before live work's status (blue is "live", BRIEF §1). */
export const live = style({ flex: "none", width: vars.size.dot, height: vars.size.dot, borderRadius: vars.radius.pill, background: vars.semantic.live });

/** A Needs you row's end: what kind of ask, and what the row does. */
export const end = style({
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-end",
  gap: vars.space.s1,
  selectors: { [compact]: { gridColumn: "2", flexDirection: "row", alignItems: "center", gap: vars.space.s3 } },
});

/** Needs you's kind tag: a small terracotta pill, the colour of waiting on you. */
export const kind = style({
  padding: `0 ${vars.space.s3}`,
  borderRadius: vars.radius.pill,
  background: vars.color.terraDim,
  color: vars.color.terraText,
  fontSize: vars.type.tiny.size,
  lineHeight: vars.type.small.line,
  whiteSpace: "nowrap",
});

/** What the row does ("Open", "Fix", "Review"). */
export const go = style({ fontSize: vars.type.small.size, color: vars.color.mut, whiteSpace: "nowrap" });

export const when = style([
  meta,
  { fontVariantNumeric: vars.type.timer.numeric, selectors: { [compact]: { gridColumn: "2", justifySelf: "start" } } },
]);

/** "Nothing needs you": a small green check before the words. */
export const calm = style({
  color: vars.color.greenText,
  selectors: { "&::before": { content: '"\\2713"' } },
});

// ── the briefing ─────────────────────────────────────────────────────────────

export const briefRow = style({ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: vars.space.s4 });

// ── offline ──────────────────────────────────────────────────────────────────

/** Offline: how many things were waiting, with the way to them. */
export const offlineNote = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  flexWrap: "wrap",
  gap: vars.space.s3,
  padding: `${vars.space.s5} ${vars.space.s7}`,
  borderRadius: vars.radius.card,
  background: vars.color.s1,
});

// ── the setup tray ───────────────────────────────────────────────────────────

export const trayWrap = style({ alignSelf: "flex-start" });

/**
 * The quiet "Finish setting up · N left" tray (BRIEF §3 Setup chat): a neutral pill, not the
 * colour of waiting on you (UI 9).
 */
export const tray = style({
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s3,
  minHeight: vars.size.chip,
  padding: `0 ${vars.space.s4}`,
  borderRadius: vars.radius.pill,
  border: "none",
  background: vars.color.s4,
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
});

export const trayRing = style({ width: vars.size.setupRing, height: vars.size.setupRing, transform: "rotate(-90deg)" });

export const trayTrack = style({ fill: "none", stroke: vars.color.line2, strokeWidth: vars.size.ringStroke });

export const trayDone = style({ fill: "none", stroke: vars.color.green, strokeWidth: vars.size.ringStroke, strokeLinecap: "round" });

/** A small chevron: where the tray goes. */
export const chevron = style({
  width: vars.size.navDot,
  height: vars.size.navDot,
  borderTop: `${vars.size.dotLine} solid currentColor`,
  borderRight: `${vars.size.dotLine} solid currentColor`,
  transform: "rotate(45deg)",
});

// ── the rail ─────────────────────────────────────────────────────────────────

export const fresh = style({ margin: 0, fontSize: vars.type.small.size, color: vars.color.mut });

export const dot = style({
  width: vars.size.dot,
  height: vars.size.dot,
  borderRadius: vars.radius.pill,
  background: vars.color.faint,
  selectors: { '&[data-online="true"]': { background: vars.semantic.verified } },
});

/** A device row, in the same rhythm as the rail's other rows (UI 7). */
export const device = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space.s3,
  padding: `${vars.space.s2} 0`,
  minHeight: vars.size.faceRail,
  boxSizing: "content-box",
  fontSize: vars.type.small.size,
  color: vars.color.fg,
});

/** One part of the activity rail: its label, then its rows. */
export const railPart = style({ display: "flex", flexDirection: "column", gap: vars.space.s2 });

/** A rail row: a small face, one line of title (the whole title on hover) and a second line. */
export const railAction = style([action, { gridTemplateColumns: "auto minmax(0, 1fr) auto", columnGap: vars.space.s3 }]);

export const railFace = style({ display: "inline-flex", width: vars.size.faceRail, height: vars.size.faceRail });

export const railTitle = style([title, { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }]);

export const railSub = style([sub, { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }]);
