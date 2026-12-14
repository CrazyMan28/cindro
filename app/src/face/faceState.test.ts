import { describe, expect, it } from "vitest";
import {
  clientFaceState,
  faceLabel,
  HAPPY_WINDOW_MS,
  LADDER,
  stateLabel,
  SURPRISED_WINDOW_MS,
  toFaceState,
  truthfulState,
  type FaceSignals,
} from "./faceState";
import { faceSpec } from "./spec";

const NOW = 1_000_000;
const quiet: FaceSignals = { now: NOW };

describe("truthfulStates ladder (first match wins)", () => {
  it("follows the spec's rule order exactly", () => {
    expect(LADDER).toEqual(faceSpec.truthfulStates.rules.map((r) => r.state));
  });

  // One row per rule: the signal on its own gives that rule's state.
  it.each<[Partial<FaceSignals>, string]>([
    [{ unavailable: true }, "offline"],
    [{ urgent: true }, "alert"],
    [{ approvalWaiting: true }, "approval"],
    [{ needsAnswer: true }, "blocked"],
    [{ paused: true }, "sleeping"],
    [{ listening: true }, "listening"],
    [{ talking: true }, "talking"],
    [{ toolInFlight: true }, "using_tool"],
    [{ workerRunning: true }, "working"],
    [{ modelTurn: true }, "thinking"],
    [{ verifiedAt: NOW - 29_999 }, "happy"],
    [{ lastEventAt: NOW - 999 }, "surprised"],
    [{}, "idle"],
  ])("%o -> %s", (sig, want) => {
    expect(truthfulState({ ...quiet, ...sig })).toBe(want);
  });

  it("the higher rule wins when several are true", () => {
    expect(truthfulState({ ...quiet, unavailable: true, urgent: true, workerRunning: true })).toBe("offline");
    expect(truthfulState({ ...quiet, approvalWaiting: true, workerRunning: true, modelTurn: true })).toBe("approval");
    expect(truthfulState({ ...quiet, toolInFlight: true, workerRunning: true })).toBe("using_tool");
    expect(truthfulState({ ...quiet, workerRunning: true, verifiedAt: NOW })).toBe("working");
  });

  it("happy lasts 30 s and surprised 1 s, then fall back to idle", () => {
    expect(truthfulState({ ...quiet, verifiedAt: NOW - 30_001 })).toBe("idle");
    expect(truthfulState({ ...quiet, lastEventAt: NOW - 1_001 })).toBe("idle");
  });

  it("keeps Core's windows (core/BotFaceState: kHappyWindowMs 30 s, kSurprisedWindowMs 1 s)", () => {
    expect(HAPPY_WINDOW_MS).toBe(30_000);
    expect(SURPRISED_WINDOW_MS).toBe(1_000);
  });

  it("matches Core's within(): the window end is exclusive, 0 means never, a future time is not recent", () => {
    expect(truthfulState({ ...quiet, verifiedAt: NOW - HAPPY_WINDOW_MS })).toBe("idle");
    expect(truthfulState({ ...quiet, lastEventAt: NOW - SURPRISED_WINDOW_MS })).toBe("idle");
    expect(truthfulState({ ...quiet, verifiedAt: NOW })).toBe("happy");
    expect(truthfulState({ now: 10_000, verifiedAt: 0 })).toBe("idle");
    expect(truthfulState({ now: 500, lastEventAt: 0 })).toBe("idle");
    expect(truthfulState({ ...quiet, verifiedAt: NOW + 5 })).toBe("idle");
    expect(truthfulState({ ...quiet, lastEventAt: NOW + 5 })).toBe("idle");
  });
});

describe("clientFaceState: the client adds only offline, listening and talking", () => {
  it("passes Core's face_state through", () => {
    for (const s of faceSpec.states) expect(clientFaceState(s, {})).toBe(s);
  });

  it("offline beats everything Core says", () => {
    expect(clientFaceState("alert", { offline: true })).toBe("offline");
  });

  it("listening and talking slot into the ladder: above work, below needs-you", () => {
    expect(clientFaceState("working", { listening: true })).toBe("listening");
    expect(clientFaceState("thinking", { talking: true })).toBe("talking");
    expect(clientFaceState("idle", { listening: true, talking: true })).toBe("listening");
    expect(clientFaceState("approval", { listening: true })).toBe("approval");
    expect(clientFaceState("blocked", { talking: true })).toBe("blocked");
    expect(clientFaceState("sleeping", { talking: true })).toBe("sleeping");
  });

  it("never invents a state: unknown or missing face_state reads as idle", () => {
    expect(clientFaceState(undefined, {})).toBe("idle");
    expect(clientFaceState("partying", {})).toBe("idle");
    expect(toFaceState("working")).toBe("working");
    expect(toFaceState(42)).toBe("idle");
  });
});

describe("labels", () => {
  it("uses the spec's state words", () => {
    expect(stateLabel("blocked")).toBe("Needs you");
    expect(stateLabel("happy")).toBe("Done");
  });

  it("the a11y label has the name, the state word and the activity", () => {
    expect(faceLabel("Ada", "working", "Editing app.tsx")).toBe("Ada, Working, Editing app.tsx");
    expect(faceLabel("Ada", "idle")).toBe("Ada, Idle");
    expect(faceLabel("Ada", "idle", "  ")).toBe("Ada, Idle");
  });
});
