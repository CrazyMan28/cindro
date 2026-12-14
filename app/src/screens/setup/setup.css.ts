/**
 * The setup page (S11): Stage mode, no bars. The look and the brain on one calm paper column;
 * then the setup chat with its glance strip; then You're set.
 */
import { style } from "@vanilla-extract/css";
import { vars } from "../../design/theme.css";
import * as ui from "../../ui/ui.css";

const focus = { outline: `${vars.size.focus} solid ${vars.color.focus}`, outlineOffset: vars.size.focusGap };

export const stage = style({
  flex: 1,
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  overflowY: "auto",
  background: vars.color.bg,
});

export const column = style({
  width: "100%",
  maxWidth: vars.size.setupPage,
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s6,
  padding: `${vars.space.s8} ${vars.space.s6} ${vars.space.s9}`,
});

export const hero = style({ display: "flex", flexDirection: "column", alignItems: "center", gap: vars.space.s4, textAlign: "center" });
export const h1 = style({
  margin: 0,
  fontFamily: vars.type.display.family,
  fontSize: vars.type.h1.size,
  fontWeight: vars.type.h1.weight,
  lineHeight: vars.type.h1.line,
  letterSpacing: vars.type.h1.tracking,
  color: vars.color.fg,
});
export const lede = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.body.size, lineHeight: vars.type.body.line, textWrap: "pretty" });

export const section = style({ display: "flex", flexDirection: "column", gap: vars.space.s3 });
export const sectionTitle = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.label.size, letterSpacing: vars.type.label.tracking, textTransform: vars.type.label.transform, fontWeight: vars.weight.medium });

export const chips = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s2 });
export const chip = style([
  ui.chip,
  {
    selectors: {
      "&[aria-checked='true']": { background: vars.color.fg, color: vars.color.inkFg, borderColor: vars.color.fg },
      "&:focus-visible": focus,
    },
  },
]);

export const swatches = style({ display: "flex", flexWrap: "wrap", gap: vars.space.s3 });
export const swatch = style({
  width: vars.size.control,
  height: vars.size.control,
  borderRadius: vars.radius.pill,
  border: `${vars.size.underline} solid transparent`,
  cursor: "pointer",
  boxShadow: `inset 0 0 0 ${vars.size.hairline} ${vars.color.line2}`,
  transition: `transform ${vars.duration.tap}`,
  selectors: {
    "&[aria-checked='true']": { borderColor: vars.color.fg, transform: "scale(1.08)" },
    "&:focus-visible": focus,
  },
  "@media": { "(prefers-reduced-motion: reduce)": { transition: "none", selectors: { "&[aria-checked='true']": { transform: "none" } } } },
});

export const input = style({
  minHeight: vars.size.control,
  padding: `0 ${vars.space.s4}`,
  borderRadius: vars.radius.pill,
  border: `${vars.size.hairline} solid ${vars.color.controlLine}`,
  background: vars.color.s1,
  color: vars.color.fg,
  fontFamily: vars.font.sans,
  fontSize: vars.type.body.size,
  selectors: { "&:focus-visible": focus },
});
export const hint = style({ margin: 0, color: vars.color.faint, fontSize: vars.type.small.size });

export const wake = style([ui.button.primary, { alignSelf: "center", minWidth: vars.size.measure }]);
export const quiet = style([ui.button.quiet]);
export const secondary = style([ui.button.secondary]);
export const error = style({ margin: 0, color: vars.color.redText, fontSize: vars.type.small.size, textAlign: "center" });
export const note = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.small.size });

// ── the setup chat ─────────────────────────────────────────────────────────
export const chatPage = style({ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" });
export const bar = style({
  flex: "none",
  display: "flex",
  alignItems: "center",
  gap: vars.space.s4,
  padding: `${vars.space.s3} ${vars.space.s6}`,
  borderBottom: `${vars.size.hairline} solid ${vars.color.line}`,
  background: vars.color.s1,
});
export const glance = style({ flex: 1, minWidth: 0, display: "flex", gap: vars.space.s2, margin: 0, padding: 0, listStyle: "none", overflowX: "auto", scrollbarWidth: "none" });
export const glanceItem = style({
  flex: "none",
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s1,
  padding: `${vars.space.s1} ${vars.space.s3}`,
  borderRadius: vars.radius.pill,
  background: vars.color.s3,
  color: vars.color.mut,
  fontSize: vars.type.chip.size,
  selectors: {
    "&[data-state='addressed']": { background: vars.color.greenDim, color: vars.color.greenText },
    "&[data-state='skipped']": { color: vars.color.mut },
  },
});
export const glanceState = ui.srOnly;
export const barActions = style({ flex: "none", display: "flex", gap: vars.space.s2 });
export const retry = style({ display: "flex", justifyContent: "center", padding: vars.space.s3 });

// ── you're set ─────────────────────────────────────────────────────────────
export const list = style({ display: "flex", flexDirection: "column", gap: vars.space.s2, margin: 0, padding: 0, listStyle: "none" });
export const row = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space.s3,
  minHeight: vars.size.control,
  padding: `0 ${vars.space.s4}`,
  borderRadius: vars.radius.card,
  background: vars.color.s1,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
});
export const tick = style({
  width: vars.size.glyph,
  textAlign: "center",
  color: vars.color.faint,
  selectors: { "[data-state='addressed'] &": { color: vars.color.greenText } },
});
export const rowLabel = style({ flex: 1, minWidth: 0, color: vars.color.fg, fontSize: vars.type.body.size });
export const rowState = style({ color: vars.color.mut, fontSize: vars.type.small.size });
export const next = style({ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: vars.space.s3 });
