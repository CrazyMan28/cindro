import { act, fireEvent, render, screen } from "@testing-library/react";
import { Profiler } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokens } from "../design/tokens";
import { Face } from "./Face";
import { keyframesFor } from "./faceMath";
import { faceSpec } from "./spec";

type Call = { el: Element; keyframes: unknown; opts: KeyframeAnimationOptions; cancel: ReturnType<typeof vi.fn>; finish: () => void };
let calls: Call[];
let reduce: boolean;

const C = tokens.botPalette[0];

beforeEach(() => {
  vi.useFakeTimers();
  calls = [];
  reduce = false;
  vi.spyOn(Math, "random").mockReturnValue(0);
  Object.defineProperty(Element.prototype, "animate", {
    configurable: true,
    value: function (this: Element, keyframes: unknown, opts: KeyframeAnimationOptions) {
      let resolve: () => void = () => undefined;
      const finished = new Promise<void>((r) => (resolve = r));
      const call: Call = { el: this, keyframes, opts, cancel: vi.fn(), finish: () => {
        resolve();
      } };
      calls.push(call);
      return { cancel: call.cancel, finished };
    },
  });
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: q.includes("reduce") && reduce,
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete document.documentElement.dataset.motion;
});

const face = (props: Partial<Parameters<typeof Face>[0]> = {}) =>
  render(<Face name="Ada" body="blob" color={C} personality="calm" state="working" {...props} />);

const loopCalls = () => calls.filter((c) => c.opts.iterations === Infinity);
const trickCalls = () => calls.filter((c) => c.opts.iterations !== Infinity && (c.el as HTMLElement).dataset.layer === "react");

describe("Face", () => {
  it("is one image whose label has the name, state word and activity", () => {
    face({ activity: "Editing app.tsx" });
    expect(screen.getByRole("img", { name: "Ada, Working, Editing app.tsx" })).toBeInTheDocument();
  });

  it("draws the bot's body in its colour", () => {
    const { container } = face();
    const body = container.querySelector('[data-part="body"] path');
    expect(body).toHaveAttribute("d", faceSpec.bodies.blob.path);
    expect(body).toHaveAttribute("fill", C);
  });

  it("draws circle bodies (cloud) and accepts aliases", () => {
    const { container, rerender } = face({ body: "cloud" });
    expect(container.querySelectorAll('[data-part="body"] circle')).toHaveLength(faceSpec.bodies.cloud.circles.length);
    rerender(<Face name="Ada" body="squircle" color={C} personality="calm" state="idle" />);
    expect(container.querySelector('[data-part="body"] path')).toHaveAttribute("d", faceSpec.bodies.blob.path);
  });

  it("picks the expression from the state", () => {
    const { container, rerender } = face({ state: "happy" });
    const svg = container.querySelector("svg");
    expect(svg).toHaveAttribute("data-expr", "happy");
    rerender(<Face name="Ada" body="blob" color={C} personality="calm" state="sleeping" />);
    expect(svg).toHaveAttribute("data-expr", "sleep");
  });

  it.each([
    ["working", "orbit"],
    ["using_tool", "orbit"],
    ["thinking", "dots"],
    ["listening", "waves"],
    ["sleeping", "zz"],
    ["blocked", "badge"],
    ["approval", "badge"],
    ["alert", "badge"],
  ] as const)("shows the %s decor (%s)", (state, decor) => {
    const { container } = face({ state });
    expect(container.querySelector(`[data-decor="${decor}"]`)).not.toBeNull();
  });

  it("plays the state loop on the compositor, scaled by the personality tempo", () => {
    face({ state: "working" });
    const [loop] = loopCalls();
    expect(loop?.keyframes).toEqual(keyframesFor("working", "loop"));
    expect(loop?.opts.duration).toBeCloseTo(faceSpec.stateLoops.working.ms * faceSpec.personalities.calm.tempo);
  });

  it("does not tempo-scale loops without tempo (talking)", () => {
    face({ state: "talking" });
    expect(loopCalls()[0]?.opts.duration).toBe(faceSpec.stateLoops.talking.ms);
  });

  it("offline is a still, dimmed face", () => {
    const { container } = face({ state: "offline" });
    expect(loopCalls()).toHaveLength(0);
    expect(container.querySelector("svg")).toHaveAttribute("data-state", "offline");
  });

  it("restarts the loop when the state changes and cancels the old one", () => {
    const { rerender } = face({ state: "working" });
    const first = loopCalls()[0];
    rerender(<Face name="Ada" body="blob" color={C} personality="calm" state="thinking" />);
    expect(first?.cancel).toHaveBeenCalled();
    expect(loopCalls().at(-1)?.keyframes).toEqual(keyframesFor("thinking", "loop"));
  });

  it("plays idle tricks from its personality and swaps the expression without a React render", async () => {
    let commits = 0;
    const { container } = render(
      <Profiler id="f" onRender={() => commits++}>
        <Face name="Ada" body="blob" color={C} personality="calm" state="idle" />
      </Profiler>,
    );
    const after = commits;
    const svg = container.querySelector("svg") as SVGSVGElement;
    // Math.random() = 0: the first trick of calm (breathe) after trickMs[0] * tempo.
    act(() => { vi.advanceTimersByTime(faceSpec.timers.trickMs[0] * faceSpec.personalities.calm.tempo); });
    expect(trickCalls()).toHaveLength(1);
    expect(trickCalls()[0]?.keyframes).toEqual(keyframesFor("breathe"));
    act(() => { vi.advanceTimersByTime(60_000); });
    await act(async () => { trickCalls().forEach((c) => {
      c.finish();
    }); await Promise.resolve(); });
    expect(svg.dataset.expr).toBe("normal");
    expect(commits).toBe(after);
  });

  it("a trick that changes the eyes shows them while it plays", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.99);
    const { container } = face({ personality: "calm", state: "idle" });
    const svg = container.querySelector("svg") as SVGSVGElement;
    act(() => { vi.advanceTimersByTime(faceSpec.timers.trickMs[1] * faceSpec.personalities.calm.tempo); });
    expect(svg.dataset.expr).toBe("wink");
    await act(async () => { trickCalls()[0]?.finish(); await Promise.resolve(); });
    expect(svg.dataset.expr).toBe("normal");
  });

  it("does not play idle tricks while the state is not a trick state", () => {
    face({ state: "blocked" });
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(trickCalls()).toHaveLength(0);
  });

  it("a tap plays a tap trick", () => {
    face({ state: "idle" });
    fireEvent.click(screen.getByRole("img"));
    expect(trickCalls()[0]?.keyframes).toEqual(keyframesFor(faceSpec.tapTricks[0] ?? ""));
  });

  it("blinks on its own timer", () => {
    const { container } = face({ state: "idle" });
    act(() => { vi.advanceTimersByTime(faceSpec.timers.blinkMs[0] * faceSpec.personalities.calm.tempo); });
    expect(calls.some((c) => c.el === container.querySelector('[data-layer="eyes"]'))).toBe(true);
  });

  it("reduced motion (OS setting) renders a static pose: no loops, tricks or blinks", () => {
    reduce = true;
    const { container } = face({ state: "working" });
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(calls).toHaveLength(0);
    expect(container.querySelector("svg")).toHaveAttribute("data-motion", "still");
  });

  it("reduced motion (Cindro setting on the root) is a static pose too", () => {
    document.documentElement.dataset.motion = "reduced";
    face({ state: "working" });
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(calls).toHaveLength(0);
  });

  it("tiny faces stay still (below minLiveSizePx)", () => {
    face({ state: "working", size: faceSpec.timers.minLiveSizePx - 1 });
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(calls).toHaveLength(0);
  });

  it("stops every animation and timer on unmount", () => {
    const { unmount } = face({ state: "idle" });
    const loop = loopCalls()[0];
    unmount();
    expect(loop?.cancel).toHaveBeenCalled();
    const n = calls.length;
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(calls).toHaveLength(n);
  });
});
