/**
 * F12 decode-speed probe (tests/e2e/frames.spec.ts): puts the real decodeFrame, encodeFrame and
 * splitFrame on the page, so the Playwright check times the shipped code. Only the test bundle
 * (VITE_GALLERY=1) loads it, at `/?frames-probe`; release builds drop that branch.
 */
import { decodeFrame, encodeFrame, splitFrame } from "../protocol/frames/binaryFrame";

export interface FramesProbe {
  decodeFrame: typeof decodeFrame;
  encodeFrame: typeof encodeFrame;
  splitFrame: typeof splitFrame;
}

/** Sets `target.cindroFrames` (the page's `window`). */
export function installFramesProbe(target: object): void {
  const cindroFrames: FramesProbe = { decodeFrame, encodeFrame, splitFrame };
  Object.assign(target, { cindroFrames });
}
