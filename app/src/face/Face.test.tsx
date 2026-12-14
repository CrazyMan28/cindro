import { act, fireEvent, render, screen } from "@testing-library/react";
import { createRef, Profiler } from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { tokens } from "../design/tokens";
import { Face, type FaceHandle, type FaceProps } from "./Face";
import * as s from "./face.css";
import { easing, keyframesFor } from "./faceMath";
import { faceSpec } from "./spec";

/**
 * Element.animate is mocked like the Web Animations spec (and happy-dom): `finished` resolves on
 * finish() and REJECTS with an AbortError on cancel(). An unhandled rejection fails the run.
 */
interface Call {
  el: SVGElement;
  keyframes: Keyframe[];
  opts: KeyframeAnimationOptions;
  cancel: Mock<() => void>;
  commitStyles: Mock<() => void>;
  finish: () => void;
  settled: boolean;
  cancelled: boolean;
}
let calls: Call[];
let reduce: boolean;

const C = tokens.botPalette[0];
const calm = faceSpec.personalities.calm.tempo;
const T = faceSpec.timers;

beforeEach(() => {
  vi.useFakeTimers();
  calls = [];
  reduce = false;
  vi.spyOn(Math, "random").mockReturnValue(0);
  Object.defineProperty(Element.prototype, "animate", {
    configurable: true,
    value: function (this: SVGElement, keyframes: Keyframe[], opts: KeyframeAnimationOptions) {
      let resolve: () => void = () => undefined;
      let reject: (e: unknown) => void = () => undefined;
      const finished = new Promise<void>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      const call: Call = {
        el: this,
        keyframes,
        opts,
        settled: false,
        cancelled: false,
        finish: () => {
          if (call.settled) return;
          call.settled = true;
          resolve();
        },
        cancel: vi.fn(() => {
          call.cancelled = true;
          // Cancelling drops the animated value: the state layer falls back to its own style.
          if (this.dataset.layer === "state") this.style.transform = "";
          if (call.settled) return;
          call.settled = true;
          reject(new DOMException("The animation was cancelled.", "AbortError"));
        }),
        commitStyles: vi.fn(() => {
          const last = keyframes.at(-1);
          if (typeof last?.transform === "string") this.style.transform = last.transform;
        }),
      };
      calls.push(call);
      return { cancel: call.cancel, commitStyles: call.commitStyles, finished };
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

const props = (p: Partial<FaceProps> = {}): FaceProps => ({ name: "Ada", body: "blob", color: C, personality: "calm", state: "working", ...p });
const face = (p: Partial<FaceProps> = {}) => render(<Face {...props(p)} />);

const svgOf = (c: HTMLElement) => c.querySelector("svg") as SVGSVGElement;
const layerOf = (c: HTMLElement, name: string) => c.querySelector(`[data-layer="${name}"]`) as SVGGElement;
const on = (name: string) => calls.filter((c) => c.el.dataset.layer === name);
const loopCalls = () => calls.filter((c) => c.opts.iterations === Infinity);
const trickCalls = () => on("react").filter((c) => c.opts.iterations !== Infinity);
const eyeCalls = () => on("eyes");
const advance = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};
/** Let `finished` handlers run. */
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
};
const finishAll = async (cs: Call[]) => {
  cs.forEach((c) => {
    c.finish();
  });
  await flush();
};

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
    rerender(<Face {...props({ body: "squircle", state: "idle" })} />);
    expect(container.querySelector('[data-part="body"] path')).toHaveAttribute("d", faceSpec.bodies.blob.path);
  });

  it("picks the expression from the state", () => {
    const { container, rerender } = face({ state: "happy" });
    const svg = svgOf(container);
    expect(svg).toHaveAttribute("data-expr", "happy");
    rerender(<Face {...props({ state: "sleeping" })} />);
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

  it("can leave out its decor and its ground shadow (the wake, S01: no sleep Zs on a waking light)", () => {
    const plain = face({ state: "sleeping" });
    expect(plain.container.querySelector('[data-decor="zz"]')).not.toBeNull();
    expect(plain.container.querySelector(`.${s.shadow}`)).not.toBeNull();
    plain.unmount();
    const { container } = face({ state: "sleeping", decor: false, shadow: false });
    expect(container.querySelector("[data-decor]")).toBeNull();
    expect(container.querySelector(`.${s.shadow}`)).toBeNull();
  });

  it("plays the state loop on the compositor, scaled by the personality tempo", () => {
    face({ state: "working" });
    const [loop] = loopCalls();
    expect(loop?.keyframes).toEqual(keyframesFor("working", "loop"));
    expect(loop?.opts.duration).toBeCloseTo(faceSpec.stateLoops.working.ms * calm);
  });

  it("does not tempo-scale loops without tempo (talking)", () => {
    face({ state: "talking" });
    expect(loopCalls()[0]?.opts.duration).toBe(faceSpec.stateLoops.talking.ms);
  });

  it("restarts the loop when the state changes and cancels the old one", async () => {
    const { rerender } = face({ state: "working" });
    const first = loopCalls()[0];
    rerender(<Face {...props({ state: "thinking" })} />);
    expect(first?.cancel).toHaveBeenCalled();
    await finishAll(on("state").filter((c) => c.opts.iterations !== Infinity));
    expect(loopCalls().at(-1)?.keyframes).toEqual(keyframesFor("thinking", "loop"));
  });

  it("plays idle tricks from its personality and swaps the expression without a React render", async () => {
    let commits = 0;
    const { container } = render(
      <Profiler id="f" onRender={() => commits++}>
        <Face {...props({ state: "idle" })} />
      </Profiler>,
    );
    const after = commits;
    const svg = svgOf(container);
    // Math.random() = 0: the first trick of calm (breathe) after trickMs[0] * tempo.
    advance(T.trickMs[0] * calm);
    expect(trickCalls()).toHaveLength(1);
    expect(trickCalls()[0]?.keyframes).toEqual(keyframesFor("breathe"));
    advance(60_000);
    await finishAll(trickCalls());
    advance(T.trickDurationMs);
    expect(svg.dataset.expr).toBe("normal");
    expect(commits).toBe(after);
  });

  it("a trick that changes the eyes shows them for the spec's trick duration", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.99);
    const { container } = face({ state: "idle" });
    const svg = svgOf(container);
    advance(T.trickMs[1] * calm);
    expect(svg.dataset.expr).toBe("wink");
    await finishAll(trickCalls());
    // The expression holds for trickDurationMs from the start, not just while the body moves.
    expect(svg.dataset.expr).toBe("wink");
    advance(T.trickDurationMs);
    expect(svg.dataset.expr).toBe("normal");
  });

  it("does not play idle tricks while the state is not a trick state", () => {
    face({ state: "blocked" });
    advance(60_000);
    expect(trickCalls()).toHaveLength(0);
  });

  it("a tap plays a tap trick", () => {
    face({ state: "idle" });
    fireEvent.click(screen.getByRole("img"));
    expect(trickCalls()[0]?.keyframes).toEqual(keyframesFor(faceSpec.tapTricks[0] ?? ""));
  });

  it("a tap trick holds its expression for tapTrickDurationMs", async () => {
    // Pick "wink" from tapTricks.
    const i = faceSpec.tapTricks.indexOf("wink");
    vi.spyOn(Math, "random").mockReturnValue((i + 0.5) / faceSpec.tapTricks.length);
    const { container } = face({ state: "idle" });
    const svg = svgOf(container);
    fireEvent.click(svg);
    expect(trickCalls()[0]?.keyframes).toEqual(keyframesFor("wink"));
    expect(svg.dataset.expr).toBe("wink");
    await finishAll(trickCalls());
    advance(T.tapTrickDurationMs - 1);
    expect(svg.dataset.expr).toBe("wink");
    advance(1);
    expect(svg.dataset.expr).toBe("normal");
  });

  it("a tap while a trick plays is ignored, and the idle schedule carries on", async () => {
    face({ state: "idle" });
    advance(T.trickMs[0] * calm);
    expect(trickCalls()).toHaveLength(1);
    fireEvent.click(screen.getByRole("img"));
    expect(trickCalls()).toHaveLength(1);
    expect(trickCalls()[0]?.cancel).not.toHaveBeenCalled();
    await finishAll(trickCalls());
    advance(T.trickMs[0] * calm);
    expect(trickCalls()).toHaveLength(2);
  });

  it("an idle trick due while a tap trick plays is skipped, not cancelling it, and is rescheduled", async () => {
    face({ state: "idle" });
    advance(T.trickMs[0] * calm - 100);
    fireEvent.click(screen.getByRole("img"));
    expect(trickCalls()).toHaveLength(1);
    advance(100);
    expect(trickCalls()).toHaveLength(1);
    expect(trickCalls()[0]?.cancel).not.toHaveBeenCalled();
    await finishAll(trickCalls());
    advance(T.trickMs[0] * calm);
    expect(trickCalls()).toHaveLength(2);
  });

  it("the idle schedule survives a trick that is cancelled from outside", async () => {
    face({ state: "idle" });
    advance(T.trickMs[0] * calm);
    trickCalls()[0]?.cancel();
    await flush();
    advance(T.trickDurationMs + T.trickMs[0] * calm);
    expect(trickCalls()).toHaveLength(2);
  });

  it("handles every cancelled animation's rejected `finished` (no unhandled rejections)", async () => {
    const seen: unknown[] = [];
    const onRejection = (r: unknown) => seen.push(r);
    process.on("unhandledRejection", onRejection);
    try {
      const { rerender, unmount } = face({ state: "idle" });
      advance(T.trickMs[0] * calm);
      rerender(<Face {...props({ state: "working" })} />);
      rerender(<Face {...props({ state: "thinking" })} />);
      advance(10_000);
      unmount();
      vi.useRealTimers();
      await new Promise((r) => setTimeout(r, 20));
    } finally {
      process.off("unhandledRejection", onRejection);
    }
    expect(calls.some((c) => c.cancelled)).toBe(true);
    expect(seen).toEqual([]);
  });

  it("keeps live animations bounded: finished glances are committed and dropped", async () => {
    const { unmount } = face({ state: "idle" });
    const settledEarly = new Set<Call>();
    for (let i = 0; i < 120; i++) {
      advance(1000);
      await finishAll(calls.filter((c) => !c.settled && c.opts.iterations !== Infinity));
    }
    const glances = on("look");
    expect(glances.length).toBeGreaterThan(10);
    expect(glances.filter((c) => !c.cancelled).length).toBeLessThanOrEqual(1);
    expect(glances.at(-1)?.commitStyles).toHaveBeenCalled();
    calls.filter((c) => c.settled).forEach((c) => settledEarly.add(c));
    unmount();
    // Nothing that already ended is still held (and cancelled again) by the face.
    for (const c of settledEarly) expect(c.cancel.mock.calls.length, c.el.dataset.layer).toBeLessThanOrEqual(c.el.dataset.layer === "look" ? 1 : 0);
  });

  describe("blinks", () => {
    it("blinks on its own timer: close over blinkMs, hold until blinkCloseMs, open over blinkMs", () => {
      const { container } = face({ state: "idle" });
      advance(T.blinkMs[0] * calm);
      const [b] = eyeCalls();
      expect(b?.el).toBe(layerOf(container, "eyes"));
      const d = faceSpec.details;
      const total = T.blinkCloseMs + d.blinkMs;
      expect(b?.opts.duration).toBe(total);
      expect(b?.keyframes.map((k) => k.offset)).toEqual([0, d.blinkMs / total, T.blinkCloseMs / total, 1]);
      const [open, shut, held, reopened] = (b?.keyframes ?? []).map((k) => k.transform);
      expect(shut).toContain(`scale(1, ${String(d.blinkScaleY)})`);
      expect(held).toBe(shut);
      expect(reopened).toBe(open);
      expect(open).toContain("scale(1, 1)");
    });

    it("blinks twice when the plan says so (double blink after doubleBlinkGapMs)", async () => {
      // Math.random() = 0 < doubleBlinkChance: a double blink.
      face({ state: "idle" });
      advance(T.blinkMs[0] * calm);
      expect(eyeCalls()).toHaveLength(1);
      await finishAll(eyeCalls());
      advance(T.doubleBlinkGapMs - 1);
      expect(eyeCalls()).toHaveLength(1);
      advance(1);
      expect(eyeCalls()).toHaveLength(2);
    });

    it("a single blink does not repeat after the gap", async () => {
      vi.spyOn(Math, "random").mockReturnValue(0.5);
      face({ state: "idle" });
      const first = (T.blinkMs[0] + (T.blinkMs[1] - T.blinkMs[0]) * 0.5) * calm;
      advance(first);
      expect(eyeCalls()).toHaveLength(1);
      await finishAll(eyeCalls());
      advance(T.doubleBlinkGapMs);
      expect(eyeCalls()).toHaveLength(1);
    });

    it.each(["happy", "sleeping"] as const)("never squashes arc eyes (%s)", (state) => {
      face({ state });
      advance(60_000);
      expect(eyeCalls()).toHaveLength(0);
    });

    it("blinks wide eyes (surprised)", () => {
      face({ state: "surprised" });
      advance(T.blinkMs[0] * calm);
      expect(eyeCalls()).toHaveLength(1);
    });

    it("does not blink while a trick shows other eyes (wink)", () => {
      const handle = createRef<FaceHandle>();
      face({ state: "idle", handle });
      act(() => {
        handle.current?.play("wink");
        handle.current?.blink();
      });
      expect(eyeCalls()).toHaveLength(0);
      advance(T.tapTrickDurationMs);
      act(() => handle.current?.blink());
      expect(eyeCalls()).toHaveLength(1);
    });
  });

  describe("the look layer", () => {
    it("glances on the look layer from where the eyes are, over lookTransitionMs on lookCurve", () => {
      let commits = 0;
      const { container } = render(
        <Profiler id="f" onRender={() => commits++}>
          <Face {...props({ state: "idle" })} />
        </Profiler>,
      );
      const after = commits;
      advance(T.glanceMs[0] * calm);
      const [g] = on("look");
      const [rx, ry] = T.glanceRange;
      expect(g?.el).toBe(layerOf(container, "look"));
      expect(g?.keyframes).toEqual([{ transform: "translate(0px, 0px)" }, { transform: `translate(${String(-rx)}px, ${String(-ry)}px)` }]);
      expect(g?.opts.duration).toBe(faceSpec.interaction.lookTransitionMs);
      expect(g?.opts.easing).toBe(easing(faceSpec.details.lookCurve));
      expect(commits).toBe(after);
    });

    it.each(["thinking", "sleeping"] as const)("does not glance while %s (thinkingLook holds)", (state) => {
      face({ state });
      advance(60_000);
      expect(on("look")).toHaveLength(0);
    });

    it("plays look-layer tricks (scan) on the look layer, not the whole face", () => {
      const handle = createRef<FaceHandle>();
      const { container } = face({ state: "idle", handle });
      act(() => {
        handle.current?.play("scan");
      });
      const [scan] = on("look");
      expect(scan?.el).toBe(layerOf(container, "look"));
      expect(scan?.keyframes).toEqual(keyframesFor("scan"));
      expect(trickCalls()).toHaveLength(0);
    });

    it("offsets the look by thinkingLook only while thinking", () => {
      const { container, rerender } = face({ state: "thinking" });
      const [x, y] = faceSpec.expressions.thinkingLook;
      expect(layerOf(container, "look").parentElement).toHaveAttribute("transform", `translate(${String(x)} ${String(y)})`);
      rerender(<Face {...props({ state: "idle" })} />);
      expect(layerOf(container, "look").parentElement).not.toHaveAttribute("transform");
    });

    describe("pointer tracking (interaction.pointerTrack)", () => {
      const box = (svg: SVGSVGElement) => {
        svg.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 64, height: 64 });
      };
      const move = (x: number, y: number) => {
        act(() => {
          fireEvent.pointerMove(window, { clientX: x, clientY: y });
          vi.advanceTimersToNextFrame();
        });
      };

      it("the eyes follow a pointer over or near the face, clamped, without React renders", () => {
        let commits = 0;
        const { container } = render(
          <Profiler id="f" onRender={() => commits++}>
            <Face {...props({ state: "idle", size: 64 })} />
          </Profiler>,
        );
        const after = commits;
        box(svgOf(container));
        const look = layerOf(container, "look");
        const { x, y } = faceSpec.interaction.pointerTrack;
        move(96, 32);
        expect(look.style.transform).toBe(`translate(${String(x)}px, 0px)`);
        move(32, 96);
        expect(look.style.transform).toBe(`translate(0px, ${String(y)}px)`);
        move(32 + 64 * 1.4, 32 - 64 * 1.4);
        expect(look.style.transform).toBe(`translate(${String(x)}px, ${String(-y)}px)`);
        move(48, 32);
        expect(look.style.transform).toBe(`translate(${String(x / 4)}px, 0px)`);
        expect(commits).toBe(after);
      });

      it("glances pause while tracking and resume, easing back, when the pointer leaves", () => {
        const { container } = face({ state: "idle", size: 64 });
        box(svgOf(container));
        move(32, 96);
        advance(T.glanceMs[1] * calm * 2);
        expect(on("look")).toHaveLength(0);
        move(1000, 1000);
        const [back] = on("look");
        expect(back?.keyframes[0]).toEqual({ transform: `translate(0px, ${String(faceSpec.interaction.pointerTrack.y)}px)` });
        expect(back?.keyframes[1]).toEqual({ transform: "translate(0px, 0px)" });
        advance(T.glanceMs[1] * calm);
        expect(on("look").length).toBeGreaterThan(1);
      });

      it("is off when the face is still", () => {
        reduce = true;
        const { container } = face({ state: "idle", size: 64 });
        box(svgOf(container));
        move(96, 32);
        expect(layerOf(container, "look").style.transform).toBe("");
      });

      it("stops listening on unmount", () => {
        const { container, unmount } = face({ state: "idle", size: 64 });
        box(svgOf(container));
        const look = layerOf(container, "look");
        unmount();
        move(96, 32);
        expect(look.style.transform).toBe("");
      });
    });
  });

  describe("state changes never snap (MOTION §2)", () => {
    it("eases from the current pose to the new loop's first frame, then starts the new loop", async () => {
      const { container, rerender } = face({ state: "working" });
      const first = loopCalls()[0];
      const layer = layerOf(container, "state");
      // Mid-pose: what getComputedStyle reports while the old loop runs.
      layer.style.transform = "matrix(1, 0, 0, 1, 0, -2)";
      rerender(<Face {...props({ state: "thinking" })} />);
      expect(first?.cancel).toHaveBeenCalled();
      const ease = on("state").at(-1);
      expect(ease?.opts.iterations).toBeUndefined();
      expect(ease?.keyframes).toEqual([
        { transform: "matrix(1, 0, 0, 1, 0, -2)" },
        { transform: keyframesFor("thinking", "loop")[0]?.transform },
      ]);
      expect(ease?.opts.duration).toBe(faceSpec.interaction.lookTransitionMs);
      expect(ease?.opts.easing).toBe(easing(faceSpec.details.lookCurve));
      expect(loopCalls()).toHaveLength(1);
      await finishAll(ease ? [ease] : []);
      expect(loopCalls()).toHaveLength(2);
      expect(loopCalls()[1]?.keyframes).toEqual(keyframesFor("thinking", "loop"));
      expect(calls.indexOf(ease as Call)).toBeLessThan(calls.indexOf(loopCalls()[1] as Call));
    });

    it("a second change mid-ease eases on from wherever the face is", async () => {
      const { container, rerender } = face({ state: "working" });
      rerender(<Face {...props({ state: "thinking" })} />);
      const ease1 = on("state").at(-1);
      layerOf(container, "state").style.transform = "matrix(1, 0, 0, 1, 0, -1)";
      rerender(<Face {...props({ state: "idle" })} />);
      expect(ease1?.cancel).toHaveBeenCalled();
      const ease2 = on("state").at(-1);
      expect(ease2?.keyframes[0]).toEqual({ transform: "matrix(1, 0, 0, 1, 0, -1)" });
      await finishAll(ease2 ? [ease2] : []);
      expect(loopCalls().at(-1)?.keyframes).toEqual(keyframesFor("idle", "loop"));
    });
  });

  describe("still faces", () => {
    it("reduced motion (OS setting) renders a static pose: no loops, tricks or blinks", () => {
      reduce = true;
      const { container } = face({ state: "working" });
      advance(60_000);
      expect(calls).toHaveLength(0);
      expect(svgOf(container)).toHaveAttribute("data-motion", "still");
    });

    it("reduced motion (Cindro setting on the root) is a static pose too", () => {
      document.documentElement.dataset.motion = "reduced";
      face({ state: "working" });
      advance(60_000);
      expect(calls).toHaveLength(0);
    });

    it("switching the Cindro setting to reduced while mounted stops everything", async () => {
      const { container } = face({ state: "idle" });
      const loop = loopCalls()[0];
      expect(svgOf(container)).toHaveAttribute("data-motion", "live");
      document.documentElement.dataset.motion = "reduced";
      await flush();
      expect(svgOf(container)).toHaveAttribute("data-motion", "still");
      expect(loop?.cancel).toHaveBeenCalled();
      const n = calls.length;
      advance(60_000);
      expect(calls).toHaveLength(n);
    });

    it("tiny faces stay still (below minLiveSizePx)", () => {
      face({ state: "working", size: T.minLiveSizePx - 1 });
      advance(60_000);
      expect(calls).toHaveLength(0);
    });

    it("offline is a still, dimmed face: no life, no tap, no decor", () => {
      const { container } = face({ state: "offline" });
      const svg = svgOf(container);
      expect(svg).toHaveAttribute("data-state", "offline");
      expect(svg).toHaveAttribute("data-motion", "still");
      fireEvent.click(svg);
      advance(60_000);
      expect(calls).toHaveLength(0);
      expect(container.querySelector("[data-decor]")).toBeNull();
      expect(svg.getAttribute("class")).toContain(s.root);
    });

    it("stops every animation and timer on unmount", () => {
      const { unmount } = face({ state: "idle" });
      const loop = loopCalls()[0];
      unmount();
      expect(loop?.cancel).toHaveBeenCalled();
      const n = calls.length;
      advance(60_000);
      expect(calls).toHaveLength(n);
    });
  });

  describe("hooks for later motion units", () => {
    it("carries botId and className, and passes its ref to the svg", () => {
      const ref = createRef<SVGSVGElement>();
      const { container } = face({ botId: "bot-7", className: "extra", ref });
      const svg = svgOf(container);
      expect(svg).toHaveAttribute("data-bot-id", "bot-7");
      expect(svg).toHaveClass("extra");
      expect(svg).toHaveClass(s.root);
      expect(ref.current).toBe(svg);
    });

    it("a callback ref gets the svg too", () => {
      const got: (SVGSVGElement | null)[] = [];
      const { unmount } = face({ ref: (el) => void got.push(el) });
      expect(got[0]).toBeInstanceOf(SVGSVGElement);
      unmount();
      expect(got.at(-1)).toBeNull();
    });

    it("an imperative handle plays a trick and blinks", () => {
      const handle = createRef<FaceHandle>();
      face({ state: "idle", handle });
      act(() => {
        handle.current?.play("hop");
      });
      expect(trickCalls()[0]?.keyframes).toEqual(keyframesFor("hop"));
      act(() => handle.current?.blink());
      expect(eyeCalls()).toHaveLength(1);
    });

    it("the handle does nothing when the face is still", () => {
      reduce = true;
      const handle = createRef<FaceHandle>();
      face({ state: "idle", handle });
      act(() => {
        handle.current?.play("hop");
        handle.current?.blink();
      });
      expect(calls).toHaveLength(0);
    });
  });
});

describe("Face drawing", () => {
  it("only the svg is exposed: every child is aria-hidden", () => {
    const { container } = face({ state: "blocked" });
    const kids = [...svgOf(container).children];
    expect(kids.length).toBeGreaterThan(0);
    for (const k of kids) expect(k, k.tagName).toHaveAttribute("aria-hidden", "true");
  });

  it("sets the personality tempo variable on the svg", () => {
    const { container } = face({ personality: "zippy" });
    expect(svgOf(container).style.getPropertyValue(s.tempo.slice(4, -1))).toBe(String(faceSpec.personalities.zippy.tempo));
  });

  it.each([
    ["blocked", "?", s.badgeNeedsYou],
    ["approval", "!", s.badgeNeedsYou],
    ["alert", "!", s.badgeFailed],
  ] as const)("the %s badge shows %s in ink on its semantic colour (needs you, or failed)", (state, glyph, cls) => {
    const { container } = face({ state });
    const badge = container.querySelector('[data-decor="badge"]');
    expect(badge?.querySelector("circle")).toHaveClass(cls);
    expect(badge?.querySelector("text")).toHaveTextContent(glyph);
    expect(badge?.querySelector("text")).toHaveClass(s.badgeGlyph);
  });

  it("small faces keep a minimum badge size (badgeMinPx)", () => {
    const { container } = face({ state: "blocked", size: 24 });
    const [, , r] = faceSpec.stateDecor.blocked.badge;
    const circle = container.querySelector('[data-decor="badge"] circle');
    expect(Number(circle?.getAttribute("r"))).toBeCloseTo((r * faceSpec.details.badgeMinPx) / 24);
  });

  it.each([
    ["working", "orbit", false],
    ["listening", "waves", false],
    ["sleeping", "zz", false],
    ["thinking", "dots", true],
    ["blocked", "badge", true],
  ] as const)("below minDecorSizePx, %s %s shows: %s", (state, decor, shows) => {
    const { container } = face({ state, size: T.minDecorSizePx - 1 });
    expect(container.querySelector(`[data-decor="${decor}"]`) !== null).toBe(shows);
  });

  it("decor dots, waves, zz and orbit wear the bot's colour", () => {
    const at = (state: FaceProps["state"], sel: string) => face({ state }).container.querySelectorAll(sel);
    for (const d of at("thinking", '[data-decor="dots"] circle')) expect(d).toHaveAttribute("fill", C);
    for (const w of at("listening", '[data-decor="waves"] path')) expect(w).toHaveAttribute("stroke", C);
    for (const z of at("sleeping", '[data-decor="zz"] text')) expect(z).toHaveAttribute("fill", C);
    const orbit = at("using_tool", '[data-decor="orbit"] circle');
    expect([...orbit].map((c) => [c.getAttribute("cx"), c.getAttribute("cy")])).toEqual(
      faceSpec.stateDecor.using_tool.orbit.map(([x, y]) => [String(x), String(y)]),
    );
    for (const c of orbit) expect(c).toHaveAttribute("fill", C);
  });

  it("outlines path bodies with a stroke two wider than the rounding stroke, behind the body", () => {
    const { container } = face({ body: "blob" });
    const outline = container.querySelector('[data-part="outline"] path');
    expect(outline).toHaveClass(s.outline);
    expect(outline).toHaveAttribute("d", faceSpec.bodies.blob.path);
    expect(outline).toHaveAttribute("stroke-width", String(faceSpec.bodies.blob.strokeRound + 2));
    const body = container.querySelector('[data-part="body"]');
    expect(outline?.compareDocumentPosition(body as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("outlines circle bodies with circles one unit bigger", () => {
    const { container } = face({ body: "cloud" });
    const rings = [...container.querySelectorAll('[data-part="outline"] circle')];
    expect(rings.map((c) => Number(c.getAttribute("r")))).toEqual(faceSpec.bodies.cloud.circles.map(([, , r]) => r + 1));
    for (const c of rings) expect(c).toHaveClass(s.outline);
  });

  it.each(["star", "cloud"])("clips the shine and blush to the %s body", (body) => {
    const { container } = face({ body, state: "happy" });
    const clip = container.querySelector("clipPath");
    const id = clip?.getAttribute("id") ?? "";
    expect(id).toMatch(/^[\w-]+$/);
    const shape = faceSpec.bodies[body as "star" | "cloud"];
    if ("path" in shape) expect(clip?.querySelector("path")).toHaveAttribute("d", shape.path);
    else expect(clip?.querySelectorAll("circle")).toHaveLength(shape.circles.length);
    const clipped = [...container.querySelectorAll(`[clip-path="url(#${id})"]`)];
    expect(clipped.some((g) => g.querySelector(`.${s.shine}`))).toBe(true);
    expect(clipped.some((g) => g.querySelector(`.${s.blush}`))).toBe(true);
  });

  it("each face gets its own clip id", () => {
    const { container } = render(
      <>
        <Face {...props()} />
        <Face {...props()} />
      </>,
    );
    const ids = [...container.querySelectorAll("clipPath")].map((c) => c.id);
    expect(new Set(ids).size).toBe(2);
  });

  it("brows, mouth and blush sit in the look group so they follow glances", () => {
    const { container } = face({ state: "blocked" });
    const look = layerOf(container, "look");
    expect(look.querySelector("[data-brows] path")).not.toBeNull();
    expect(look.querySelector("[data-mouth]")).not.toBeNull();
    expect(look.querySelector(`.${s.blush}`)).not.toBeNull();
  });

  it("brows show only when blocked", () => {
    const { container, rerender } = face({ state: "blocked" });
    expect(container.querySelectorAll("[data-brows] path")).toHaveLength(faceSpec.expressions.brows.blocked.length);
    rerender(<Face {...props({ state: "idle" })} />);
    expect(container.querySelector("[data-brows]")).toBeNull();
  });

  it("mouths: talking flaps, wide is an o, happy and love smile, other faces have none", () => {
    const { container, rerender } = face({ state: "talking" });
    const mouths = () => [...container.querySelectorAll("[data-mouth]")].map((m) => [m.getAttribute("data-mouth"), m.getAttribute("data-expr-part")]);
    expect(mouths()).toEqual([["talking", null]]);
    rerender(<Face {...props({ state: "idle" })} />);
    expect(mouths()).toEqual([
      ["smile", "happy love"],
      ["wide", "wide"],
    ]);
  });

  it("hearts beat about their own centre and blush uses the blush colour classes", () => {
    const { container } = face({ state: "idle" });
    for (const h of container.querySelectorAll('[data-expr-part="love"] path')) expect(h).toHaveClass(s.heart);
    expect(container.querySelectorAll(`.${s.blush}`)).toHaveLength(faceSpec.expressions.blush.ellipses.length);
  });
});
