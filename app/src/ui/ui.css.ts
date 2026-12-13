import { keyframes, style, styleVariants } from "@vanilla-extract/css";
import { vars } from "../design/theme.css";

const focusRing = {
  outline: "none",
  boxShadow: `0 0 0 2px ${vars.color.bg}, 0 0 0 4px ${vars.semantic.info}`,
} as const;

export const stack = style({ display: "inline-flex", flexDirection: "column", gap: vars.space.s1 });

const buttonBase = style({
  minHeight: 44,
  padding: `0 ${vars.space.s4}`,
  borderRadius: vars.radius.r2,
  border: `1px solid ${vars.color.line}`,
  fontFamily: vars.font.sans,
  fontSize: vars.type.button.size,
  fontWeight: vars.type.button.weight,
  lineHeight: vars.type.button.line,
  cursor: "pointer",
  transition: `transform ${vars.duration.tap} ${vars.curve.ease}, background-color ${vars.duration.fast} ${vars.curve.soft}`,
  selectors: {
    "&:focus-visible": focusRing,
    "&:active:not(:disabled)": { transform: "scale(0.95)" },
    "&:disabled": { opacity: 0.5, cursor: "not-allowed" },
  },
});

export const button = styleVariants({
  primary: [buttonBase, { background: vars.color.s4, color: vars.color.fg, borderColor: vars.color.line2 }],
  secondary: [buttonBase, { background: vars.color.s2, color: vars.color.fg }],
  quiet: [buttonBase, { background: "transparent", color: vars.color.mut, borderColor: "transparent" }],
  danger: [buttonBase, { background: vars.semantic.failedDim, color: vars.semantic.failed, borderColor: vars.semantic.failed }],
});

export const footnote = style({
  fontSize: vars.type.small.size,
  lineHeight: vars.type.small.line,
  color: vars.color.mut,
});

export const effect = style([footnote, { maxWidth: 320 }]);

const fill = keyframes({ from: { strokeDashoffset: "100" }, to: { strokeDashoffset: "0" } });

export const hold = style([
  buttonBase,
  {
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
    gap: vars.space.s2,
    background: vars.semantic.failedDim,
    color: vars.semantic.failed,
    borderColor: vars.semantic.failed,
  },
]);

export const holdRing = style({
  width: 18,
  height: 18,
  transform: "rotate(-90deg)",
  stroke: vars.semantic.failed,
  fill: "none",
  strokeWidth: 3,
  strokeDasharray: "100",
  strokeDashoffset: "100",
  selectors: {
    [`${hold}[data-holding="true"] &`]: {
      animation: `${fill} ${vars.duration.hold} linear forwards`,
    },
  },
});

export const toggleRow = style({ display: "inline-flex", alignItems: "center", gap: vars.space.s3 });

export const toggle = style({
  position: "relative",
  width: 44,
  height: 26,
  borderRadius: vars.radius.pill,
  border: `1px solid ${vars.color.line2}`,
  background: vars.color.s4,
  cursor: "pointer",
  transition: `background-color ${vars.duration.fast} ${vars.curve.soft}`,
  selectors: {
    "&:focus-visible": focusRing,
    '&[data-state="on"]': { background: vars.semantic.verified, borderColor: vars.semantic.verified },
    '&[data-state="pending"]': {
      background: `linear-gradient(90deg, ${vars.semantic.needsYou} 50%, ${vars.color.s4} 50%)`,
      borderColor: vars.semantic.needsYou,
      cursor: "progress",
    },
    "&::after": {
      content: "",
      position: "absolute",
      top: 3,
      left: 3,
      width: 18,
      height: 18,
      borderRadius: vars.radius.pill,
      background: vars.color.fg,
      transition: `transform ${vars.duration.fast} ${vars.curve.ease}`,
    },
    '&[data-state="on"]::after': { transform: "translateX(18px)" },
    '&[data-state="pending"]::after': { transform: "translateX(9px)" },
  },
});

export const toggleLabel = style({ fontSize: vars.type.body.size, color: vars.color.fg });
export const pendingText = style({ fontSize: vars.type.small.size, color: vars.semantic.needsYou });

export const state = style({
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: vars.space.s3,
  padding: vars.space.s5,
  borderRadius: vars.radius.r3,
  background: vars.elevation.e2.bg,
  border: `1px solid ${vars.elevation.e2.border}`,
  boxShadow: vars.elevation.e2.shadow,
});

export const stateTitle = style({
  margin: 0,
  fontSize: vars.type.h2.size,
  fontWeight: vars.type.h2.weight,
  lineHeight: vars.type.h2.line,
  color: vars.color.fg,
});

export const stateBody = style({ margin: 0, fontSize: vars.type.small.size, color: vars.color.mut });

const shimmer = keyframes({ from: { backgroundPosition: "200% 0" }, to: { backgroundPosition: "-200% 0" } });

export const skeleton = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.space.s2,
});

export const skeletonBar = style({
  height: 14,
  borderRadius: vars.radius.r1,
  background: `linear-gradient(90deg, ${vars.color.s2} 25%, ${vars.color.s3} 50%, ${vars.color.s2} 75%)`,
  backgroundSize: "200% 100%",
  animation: `${shimmer} ${vars.duration.shimmer} linear infinite`,
  "@media": { "(prefers-reduced-motion: reduce)": { animation: "none" } },
  selectors: { ':root[data-motion="reduced"] &': { animation: "none" } },
});

export const lane = style({ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: vars.space.s2 });
export const laneItem = style({
  display: "flex",
  alignItems: "center",
  gap: vars.space.s2,
  fontSize: vars.type.small.size,
  color: vars.color.mut,
  selectors: {
    '&[aria-current="step"]': { color: vars.color.fg },
    '&[data-state="done"]': { color: vars.semantic.verified },
  },
});
export const glyph = style({ width: 16, textAlign: "center" });

export const srOnly = style({
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clipPath: "inset(50%)",
  whiteSpace: "nowrap",
});

export const chip = style({
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s1,
  minHeight: 32,
  padding: `0 ${vars.space.s3}`,
  borderRadius: vars.radius.pill,
  border: `1px dashed ${vars.color.line2}`,
  background: "transparent",
  color: vars.color.mut,
  fontSize: vars.type.chip.size,
  fontWeight: vars.type.chip.weight,
  cursor: "pointer",
  selectors: { "&:focus-visible": focusRing, "&:hover": { color: vars.color.fg } },
});

export const pill = styleVariants({
  done: { color: vars.semantic.verified, background: vars.semantic.verifiedDim },
  stopped: { color: vars.color.mut, background: vars.color.s2 },
  failed: { color: vars.semantic.failed, background: vars.semantic.failedDim },
  waiting: { color: vars.semantic.needsYou, background: vars.semantic.needsYouDim },
});

export const pillBase = style({
  display: "inline-flex",
  alignItems: "center",
  gap: vars.space.s1,
  padding: `${vars.space.s1} ${vars.space.s3}`,
  borderRadius: vars.radius.pill,
  fontSize: vars.type.chip.size,
  fontWeight: vars.type.chip.weight,
});

export const note = style({ display: "flex", flexDirection: "column", gap: vars.space.s2, fontSize: vars.type.small.size, color: vars.color.mut });

export const link = style({
  alignSelf: "flex-start",
  background: "none",
  border: "none",
  padding: 0,
  minHeight: 44,
  color: vars.semantic.info,
  fontSize: vars.type.small.size,
  cursor: "pointer",
  textDecoration: "underline",
  selectors: { "&:focus-visible": focusRing },
});
