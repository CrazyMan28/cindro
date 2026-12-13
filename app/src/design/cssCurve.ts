/**
 * Curve numbers (from tokens or the face spec) as CSS / Web Animations easing text. The only
 * place that writes `cubic-bezier(` by hand (the cindro/no-raw-style-values rule exempts it).
 */
export const cssCurve = (c: readonly number[]): string => `cubic-bezier(${c.join(", ")})`;
