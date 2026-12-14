/** Settings in the Cindro sheet (S12): tiles with summaries, search, the panel and its rows. */
import { style } from "@vanilla-extract/css";
import { vars } from "../../design/theme.css";
import * as ui from "../../ui/ui.css";

const text = (t: keyof typeof vars.type) => ({
  fontFamily: vars.type[t].family,
  fontSize: vars.type[t].size,
  fontWeight: vars.type[t].weight,
  lineHeight: vars.type[t].line,
  letterSpacing: vars.type[t].tracking,
});

export const body = style({ display: "flex", flexDirection: "column", gap: vars.space.s5, minHeight: 0 });

export const tiles = style({ display: "grid", gridTemplateColumns: "1fr 1fr", gap: vars.space.s3 });

export const tile = style({
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: vars.space.s1,
  minHeight: vars.size.control,
  padding: `${vars.space.s4} ${vars.space.s5}`,
  borderRadius: vars.radius.tile,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  background: vars.color.s2,
  color: vars.color.fg,
  textAlign: "left",
  cursor: "pointer",
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}, border-color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    "&:hover": { background: vars.color.s4 },
    "&[aria-current='true']": { background: vars.color.s4, borderColor: vars.color.line2 },
    "&:focus-visible": { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap },
  },
});

export const tileTitle = style(text("title"));

export const tileSummary = style({
  ...text("small"),
  color: vars.color.mut,
  selectors: {
    "&[data-tone='needs']": { color: vars.color.terraText },
    "&[data-tone='wait']": { color: vars.color.amberText },
  },
});

/** A quiet bar while Core hasn't said: never a made-up value (F02's skeleton bar). */
export const summaryWait = style([ui.skeletonBarLast]);

export const search = style({
  ...text("body"),
  width: "100%",
  minHeight: vars.size.control,
  padding: `0 ${vars.space.s5}`,
  borderRadius: vars.radius.pill,
  border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
  background: vars.color.s2,
  color: vars.color.fg,
  selectors: {
    "&::placeholder": { color: vars.color.mut },
    "&:focus-visible": { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap },
  },
});

export const panel = style({ display: "flex", flexDirection: "column", gap: vars.space.s3 });

export const panelTitle = style({ ...text("h2"), margin: 0, color: vars.color.fg });

export const rows = style({ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: vars.space.s2 });

export const row = style({
  ...text("body"),
  display: "flex",
  alignItems: "center",
  gap: vars.space.s3,
  width: "100%",
  minHeight: vars.size.control,
  padding: `${vars.space.s3} ${vars.space.s5}`,
  borderRadius: vars.radius.r3,
  border: "none",
  background: "transparent",
  color: vars.color.fg,
  textAlign: "left",
  cursor: "pointer",
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: {
    "&:hover": { background: vars.color.s3 },
    "&:focus-visible": { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap },
  },
});

export const rowTile = style({ ...text("small"), marginLeft: "auto", color: vars.color.mut });

/** The computer switch's row: the switch, one live note, and the note's one fix. */
export const toggleItem = style({
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: vars.space.s2,
  padding: `${vars.space.s2} ${vars.space.s5}`,
});

/** The live note under a switch: quiet for a no, amber for a run-out, red only for a failure. */
export const status = style({
  ...text("small"),
  margin: 0,
  display: "flex",
  flexDirection: "column",
  color: vars.color.mut,
  selectors: {
    "&:empty": { display: "none" },
    "&[data-tone='needs']": { color: vars.color.terraText },
    "&[data-tone='ran_out']": { color: vars.color.amberText },
    "&[data-tone='failed']": { color: vars.color.redText },
  },
});

export const noteLine = style({ display: "block" });

export const pinForm = style({ display: "flex", flexDirection: "column", alignItems: "stretch", gap: vars.space.s3, width: "100%" });

/** The switch's outline while Core hasn't said (content-shaped, MOTION §4). */
export const switchWait = style({ display: "inline-flex", alignItems: "center", gap: vars.space.s5, minHeight: vars.size.control, width: "100%" });

export const switchWaitTrack = style({ flex: "none", width: vars.size.toggleW, height: vars.size.toggleH, borderRadius: vars.radius.pill, background: vars.color.s4 });

export const note = style({ ...text("small"), margin: 0, color: vars.color.mut });

export const refusal = style({ ...text("small"), margin: 0, color: vars.color.redText });

export const mark = style({ background: vars.color.terraDim, color: vars.color.fg, borderRadius: vars.radius.r1 });

export const foot = style({ display: "flex", justifyContent: "flex-start", paddingTop: vars.space.s3 });

export const empty = style({ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: vars.space.s3 });
