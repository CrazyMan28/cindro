/**
 * P08: the Library's memory, skills and / commands in B+ "Paper plus". An open memory or skill is
 * a raised paper card under its row; a confirm says exactly what goes; a change shows its lines
 * in green and red, with a sign so colour is never the only signal.
 */
import { globalStyle, style } from "@vanilla-extract/css";
import { vars } from "../../../design/theme.css";
import * as ui from "../../../ui/ui.css";
import * as s from "../panel.css";

const focusRing = { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap } as const;
const live = ':hover:not(:disabled):not([aria-disabled="true"])';

/**
 * A memory or skill row that opens: it reacts under the pointer, and once open it and its card
 * read as one sheet (the row's bottom corners square off, the card hangs from it).
 */
export const row = style([
  s.row,
  {
    transition: `background-color ${vars.duration.tap} ${vars.curve.out}`,
    selectors: {
      "&:has(> button:hover)": { background: vars.color.s2 },
      '&:has(> button[aria-expanded="true"])': {
        background: vars.color.s2,
        borderColor: vars.color.line2,
        borderBottomLeftRadius: 0,
        borderBottomRightRadius: 0,
      },
      // The ring goes round the rounded row, not the square button inside it.
      "&:has(> button:focus-visible)": focusRing,
    },
  },
]);
globalStyle(`${row} > button:focus-visible`, { outline: "none" });

export const reveal = style({ overflow: "hidden" });
/** An add form's reveal: like `reveal`, but its card keeps all its corners. */
export const unfold = style({ overflow: "hidden" });

export const openCard = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
  margin: `${vars.space.s1} 0 ${vars.space.s2}`,
  padding: vars.space.s5,
  borderRadius: vars.radius.card,
  background: vars.color.s2,
  border: `${vars.size.hairline} solid ${vars.color.line2}`,
  boxShadow: vars.elevation.e1.shadow,
});
/** The open card under its row: no gap, square top corners, no top edge of its own. */
globalStyle(`${reveal} > ${openCard}`, {
  marginTop: 0,
  borderTop: "none",
  borderTopLeftRadius: 0,
  borderTopRightRadius: 0,
});
/** Where an open card's last, quiet actions sit: under a hairline. */
export const footer = style({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: vars.space.s2,
  paddingTop: vars.space.s3,
  borderTop: `${vars.size.hairline} solid ${vars.color.line}`,
});
/** A quiet text disclosure ("Earlier versions", "Tidied away"); its chevron turns when open. */
export const disclosure = style([
  ui.button.quiet,
  {
    gap: vars.space.s2,
    paddingLeft: vars.space.s3,
    paddingRight: vars.space.s3,
  },
]);
export const chevron = style({ flex: "none", transition: `transform ${vars.duration.tap} ${vars.curve.out}` });
globalStyle(`${disclosure}[aria-expanded="true"] ${chevron}`, { transform: "rotate(90deg)" });
/** "Forget for good…": quiet red text; the solid red is kept for the confirm. */
export const dangerQuiet = style([
  ui.button.quiet,
  {
    color: vars.color.redText,
    selectors: { [`&${live}`]: { color: vars.color.redText, background: vars.color.redDim } },
  },
]);
/** A small uppercase heading inside a card ("Earlier versions"). */
export const label = style({
  margin: 0,
  color: vars.color.mut,
  fontSize: vars.type.label.size,
  fontWeight: vars.type.label.weight,
  letterSpacing: vars.type.label.tracking,
  textTransform: vars.type.label.transform,
});
export const actions = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s2, alignItems: "center" });
export const meta = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.small.size });
/** "On top": a neutral chip with a pin, never the amber that means "waits on you". */
export const marker = style({
  flex: "none",
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s1,
  padding: `0 ${vars.space.s2}`,
  borderRadius: vars.radius.pill,
  background: vars.color.s3,
  color: vars.color.softFg,
  fontSize: vars.type.chip.size,
  lineHeight: vars.type.chip.line,
});
export const confirm = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
  padding: vars.space.s4,
  borderRadius: vars.radius.r2,
  background: vars.color.redDim,
  color: vars.color.fg,
});
export const confirmText = style({ margin: 0, fontSize: vars.type.small.size });
/** The confirm itself ("Forget", "Delete for good", "Remove"): the app's solid red button. */
export const danger = style([ui.button.dangerSolid]);
/** What a save can't keep: said before saving, never as an error. */
export const warn = style({ margin: 0, color: vars.color.amberText, fontSize: vars.type.small.size });
export const refusal = style({ margin: 0, color: vars.color.redText, fontSize: vars.type.small.size });
export const hint = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.chip.size });
export const versions = style({ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: vars.space.s2 });
export const version = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s1,
  paddingLeft: vars.space.s3,
  borderLeft: `${vars.size.hairline} solid ${vars.color.line2}`,
  color: vars.color.softFg,
  fontSize: vars.type.small.size,
});
export const diff = style({
  margin: 0,
  padding: vars.space.s3,
  listStyle: "none",
  borderRadius: vars.radius.r2,
  background: vars.color.s1,
  fontFamily: vars.font.mono,
  fontSize: vars.type.chip.size,
});
/** One line of a diff: the sign in its own column, so wrapped text hangs past it. */
export const diffLine = style({
  display: "grid",
  gridTemplateColumns: "1.5ch minmax(0, 1fr)",
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
  padding: `0 ${vars.space.s2}`,
  selectors: {
    '&[data-change="add"]': { background: vars.color.greenDim, color: vars.color.greenText },
    '&[data-change="del"]': { background: vars.color.redDim, color: vars.color.redText, textDecoration: "line-through" },
    '&[data-change="same"]': { color: vars.color.mut },
  },
});
export const sign = style({ userSelect: "none" });
/** "… 4 lines the same": the unchanged run a diff folds away. */
export const diffFold = style({ padding: `0 ${vars.space.s2}`, color: vars.color.mut, fontFamily: vars.font.sans, fontStyle: "italic" });

export const mono = style({ fontFamily: vars.font.mono, fontSize: vars.type.chip.size });

/** A form field with its name kept in sight once it's filled (P08 review m16). */
export const fieldLabel = style({ display: "flex", flexDirection: "column", gap: vars.space.s1, color: vars.color.mut, fontSize: vars.type.tiny.size, minWidth: 0 });
/** A description held to two lines in the narrow side slot (the words are clipped first, `clip`). */
export const clamp = style({
  lineHeight: vars.type.small.line,
  maxHeight: `calc(2em * ${vars.type.small.line})`,
  overflow: "hidden",
});
