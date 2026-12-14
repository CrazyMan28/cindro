/** Chat cards (S04): a diff, an attachment, a file offer. Paper cards with a mono header. */
import { style } from "@vanilla-extract/css";
import { vars } from "../design/theme.css";
import * as ui from "../ui/ui.css";

const focus = { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap };

export const card = style({
  margin: 0,
  maxWidth: vars.size.measure,
  borderRadius: vars.radius.card,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  background: vars.color.s1,
  overflow: "hidden",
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

export const path = style({ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontFamily: vars.font.mono, color: vars.color.fg });
export const added = style({ color: vars.color.greenText, fontVariantNumeric: vars.type.timer.numeric });
export const removed = style({ color: vars.color.redText, fontVariantNumeric: vars.type.timer.numeric });

export const lines = style({
  margin: 0,
  padding: `${vars.space.s2} 0`,
  maxHeight: vars.size.measure,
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
export const file = style({ display: "flex", flexDirection: "column", minWidth: 0, flex: 1 });
export const fileName = style({ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: vars.color.fg, fontSize: vars.type.body.size });
export const fileMeta = style({ color: vars.color.mut, fontSize: vars.type.small.size });
export const image = style({ display: "block", maxWidth: "100%", height: "auto", borderBottom: `${vars.size.hairline} solid ${vars.color.line}` });
export const caption = style({ padding: `0 ${vars.space.s4} ${vars.space.s4}`, color: vars.color.mut, fontSize: vars.type.small.size });

export const save = style({
  border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
  borderRadius: vars.radius.pill,
  padding: `${vars.space.s1} ${vars.space.s4}`,
  background: vars.color.bg,
  color: vars.color.fg,
  font: "inherit",
  fontSize: vars.type.small.size,
  cursor: "pointer",
  transition: `background-color ${vars.duration.tap} ${vars.curve.out}`,
  selectors: { "&:hover": { background: vars.color.s3 }, "&:focus-visible": focus },
});

// ── S06: approvals, questions, ghosts and the fallback notice ────────────────

/** The paper card every ask and setup card shares (S06, S11). */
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
const askBase = cardShell;

/** An approval: the amber edge says "waiting on you" (BRIEF §1). */
export const approval = style({
  ...askBase,
  borderInlineStart: `${vars.size.underline} solid ${vars.color.amber}`,
  selectors: { '&[aria-busy="true"]': { borderInlineStartColor: vars.color.line2 } },
});
export const question = style({
  ...askBase,
  borderInlineStart: `${vars.size.underline} solid ${vars.color.blue}`,
  selectors: { '&[aria-busy="true"]': { borderInlineStartColor: vars.color.line2 } },
});

export const askHead = style({ display: "flex", alignItems: "center", gap: vars.space.s3 });
export const askWho = style({ flex: 1, minWidth: 0, color: vars.color.mut, fontSize: vars.type.small.size });
export const askQuestion = style({ margin: 0, color: vars.color.fg, fontFamily: vars.type.title.family, fontSize: vars.type.title.size, lineHeight: vars.type.title.line });
export const askLine = style({ margin: 0, color: vars.color.text, fontSize: vars.type.body.size, lineHeight: vars.type.body.line });
export const askLabel = style({ color: vars.color.mut, fontWeight: vars.weight.medium });
export const askSafer = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.small.size });
export const askFrom = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.small.size });
export const askFailed = style({ margin: 0, color: vars.color.redText, fontSize: vars.type.small.size });
export const ghostLine = style({ margin: 0, color: vars.color.faint, fontSize: vars.type.small.size });

export const risk = style({
  padding: `${vars.space.s1} ${vars.space.s3}`,
  borderRadius: vars.radius.pill,
  fontSize: vars.type.small.size,
  background: vars.color.s3,
  color: vars.color.mut,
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

export const scopes = style({ display: "inline-flex", alignSelf: "flex-start", padding: vars.space.s1, gap: vars.space.s1, borderRadius: vars.radius.pill, background: vars.color.s3 });
export const scope = style({
  minHeight: vars.size.chip,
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
    '&[aria-checked="true"]': { background: vars.color.s1, color: vars.color.fg, boxShadow: vars.elevation.e1.shadow },
    "&:focus-visible": focus,
    "&:disabled": { opacity: vars.opacity.disabled, cursor: "not-allowed" },
  },
});

export const askActions = style({ display: "flex", flexWrap: "wrap", alignItems: "flex-start", justifyContent: "flex-end", gap: vars.space.s3 });
export const approveStack = ui.stack;
export const approve = style([ui.button.primary]);
export const deny = style([ui.button.danger]);
export const quiet = style([ui.button.quiet]);
export const footnote = ui.footnote;
export const waiting = style({
  display: "inline-flex",
  alignItems: "center",
  minHeight: vars.size.control,
  padding: `0 ${vars.space.s6}`,
  borderRadius: vars.radius.pill,
  background: vars.color.blueDim,
  color: vars.color.blueText,
  fontSize: vars.type.button.size,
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
export const count = style({ alignSelf: "flex-end", color: vars.color.mut, fontSize: vars.type.small.size, fontVariantNumeric: vars.type.timer.numeric });
export const countBad = style([count, { color: vars.color.redText }]);

export const options = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s2 });
export const option = style([ui.button.secondary]);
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
  maxWidth: vars.size.measure,
  padding: `${vars.space.s3} ${vars.space.s4}`,
  borderRadius: vars.radius.r2,
  border: `${vars.size.hairline} dashed ${vars.color.line2}`,
  color: vars.color.mut,
  fontSize: vars.type.small.size,
});
export const receipt = style({ display: "flex" });
