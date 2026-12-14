import type { ColorToken } from "../design/tokens";

/**
 * The colours a chosen segment or chip is drawn in (P01 review B4): an ink fill with ink text on
 * the paper track, so the choice stands out by well over 3:1 in dark and light.
 */
export const SEGMENT_COLORS = {
  track: "s3",
  chosen: "fg",
  chosenText: "inkFg",
} as const satisfies Record<string, ColorToken>;
