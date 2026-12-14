/**
 * Markdown drawn in B+ "Paper plus" (P08 review M4): a serif heading, uppercase small labels
 * under it, real bullets and a quiet code block. A long page folds with a fade, never a box
 * that scrolls inside a panel that already scrolls.
 */
import { globalStyle, style } from "@vanilla-extract/css";
import { vars } from "../design/theme.css";

const type = (t: keyof typeof vars.type) => ({
  fontFamily: vars.type[t].family,
  fontSize: vars.type[t].size,
  fontWeight: vars.type[t].weight,
  lineHeight: vars.type[t].line,
  letterSpacing: vars.type[t].tracking,
});

export const doc = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s3,
  minWidth: 0,
  color: vars.color.fg,
  ...type("small"),
  overflowWrap: "anywhere",
  selectors: {
    '&[data-folded="true"]': {
      maxHeight: "14rem",
      overflow: "hidden",
      maskImage: "linear-gradient(to bottom, black 65%, transparent)",
    },
  },
});

globalStyle(`${doc} > *`, { margin: 0 });
globalStyle(`${doc} h4`, { ...type("ask"), color: vars.color.fg });
globalStyle(`${doc} h5, ${doc} h6`, { ...type("label"), color: vars.color.mut, textTransform: vars.type.label.transform, marginTop: vars.space.s2 });
globalStyle(`${doc} ul, ${doc} ol`, { display: "flex", flexDirection: "column", gap: vars.space.s1, paddingLeft: vars.space.s5 });
globalStyle(`${doc} ul`, { listStyle: "disc" });
globalStyle(`${doc} ol`, { listStyle: "decimal" });
globalStyle(`${doc} li::marker`, { color: vars.color.mut });
globalStyle(`${doc} pre`, {
  padding: vars.space.s3,
  borderRadius: vars.radius.r2,
  background: vars.color.s1,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
  fontFamily: vars.font.mono,
  fontSize: vars.type.tiny.size,
  lineHeight: vars.type.tiny.line,
  whiteSpace: "pre-wrap",
});
globalStyle(`${doc} hr`, { alignSelf: "stretch", border: "none", borderTop: `${vars.size.hairline} solid ${vars.color.line}` });
