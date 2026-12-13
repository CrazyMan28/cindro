import { describe, expect, it } from "vitest";
import { decodeFrame, encodeFrame, splitFrame } from "../protocol/frames/binaryFrame";
import { installFramesProbe, type FramesProbe } from "./framesProbe";

describe("frames probe (the 8 ms check's hook into the test bundle)", () => {
  it("puts the shipped frame functions on the target", () => {
    const target: { cindroFrames?: FramesProbe } = {};
    installFramesProbe(target);
    expect(target.cindroFrames).toEqual({ decodeFrame, encodeFrame, splitFrame });
  });
});
