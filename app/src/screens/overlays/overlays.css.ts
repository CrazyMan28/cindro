/** The approval sheet (S06): e4, 480 px centred on desktop, a bottom sheet on compact. */
import { globalStyle, style } from "@vanilla-extract/css";
import { vars } from "../../design/theme.css";
import { Z } from "../../shell/layout";
import * as ui from "../../ui/ui.css";

const paper = {
  backgroundColor: vars.color.s1,
  boxShadow: vars.elevation.e4.shadow,
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s4,
  zIndex: Z.overlay,
} as const;

export const scrim = style({ position: "fixed", inset: 0, background: vars.color.scrim, zIndex: Z.scrim });

export const sheet = style({
  ...paper,
  position: "fixed",
  top: "50%",
  left: "50%",
  translate: "-50% -50%",
  width: `min(${vars.size.approvalSheet}, calc(100vw - ${vars.space.s4} * 2))`,
  maxHeight: vars.viewport.sheetMax,
  overflow: "auto",
  padding: vars.space.s7,
  borderRadius: vars.radius.modal,
  border: `${vars.size.hairline} solid ${vars.color.line}`,
});

export const sheetBottom = style({
  ...paper,
  position: "fixed",
  left: 0,
  right: 0,
  bottom: 0,
  maxHeight: vars.viewport.sheetMax,
  overflow: "auto",
  padding: `${vars.space.s6} max(${vars.space.s6}, env(safe-area-inset-right)) calc(${vars.space.s7} + env(safe-area-inset-bottom)) max(${vars.space.s6}, env(safe-area-inset-left))`,
  paddingTop: vars.space.s3,
  borderTop: `${vars.size.hairline} solid ${vars.color.line}`,
  borderRadius: `${vars.radius.sheet} ${vars.radius.sheet} 0 0`,
  selectors: {
    // The grab handle: it rose from the bottom and goes back down.
    "&::before": {
      content: "",
      alignSelf: "center",
      flex: "none",
      width: vars.size.handleW,
      height: vars.size.handleH,
      borderRadius: vars.radius.pill,
      background: vars.color.line2,
    },
  },
});

export const head = style({ display: "flex", alignItems: "center", gap: vars.space.s3 });
export const title = style({ flex: 1, minWidth: 0, margin: 0, fontFamily: vars.type.ask.family, fontSize: vars.type.ask.size, lineHeight: vars.type.ask.line, fontWeight: vars.type.ask.weight, letterSpacing: vars.type.ask.tracking, color: vars.color.fg });
export const body = style({ margin: 0, color: vars.color.text, fontSize: vars.type.body.size, lineHeight: vars.type.body.line });
export const ask = style({ margin: 0, color: vars.color.mut, fontSize: vars.type.small.size });
export const error = style({ margin: 0, color: vars.color.redText, fontSize: vars.type.small.size });
/** How long it still waits: a chip by the title, amber in its last fifth. */
export const expires = style({
  flex: "none",
  display: "inline-flex",
  alignItems: "center",
  minHeight: vars.size.chip,
  padding: `0 ${vars.space.s3}`,
  borderRadius: vars.radius.pill,
  background: vars.color.s3,
  color: vars.color.mut,
  fontSize: vars.type.small.size,
  fontVariantNumeric: vars.type.timer.numeric,
});
export const expiresLow = style([expires, { background: vars.color.amberDim, color: vars.color.amberText }]);
export const ring = style({ width: vars.size.glyph, height: vars.size.glyph, marginInlineEnd: vars.space.s2, transform: "rotate(-90deg)", flex: "none", overflow: "visible" });
export const ringTrack = style({ fill: "none", stroke: "currentColor", strokeOpacity: vars.opacity.track, strokeWidth: vars.size.focus });
export const ringFill = style({ fill: "none", stroke: "currentColor", strokeWidth: vars.size.focus, strokeLinecap: "round" });
export const refused = style({ display: "flex", flexWrap: "wrap", alignItems: "center", gap: vars.space.s3, color: vars.color.redText, fontSize: vars.type.small.size });
export const link = style([ui.link]);
export const danger = style([ui.button.danger]);
export const fields = style({ display: "flex", flexDirection: "column", gap: vars.space.s3 });
export const actions = style({ display: "flex", justifyContent: "flex-end", gap: vars.space.s3 });
// On compact the actions fill the row: a thumb reaches a wide button.
globalStyle(`${sheetBottom} ${actions} > *`, { flex: 1 });
export const primary = style([ui.button.primary]);
export const quiet = style([ui.button.quiet]);
export const close = style([ui.button.quiet, { minWidth: vars.size.control, padding: 0 }]);
