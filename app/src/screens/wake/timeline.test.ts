/**
 * S01 Wake (BRIEF §6.1, MOTION §3.1, FEATURES P.boot-sequence): a 2–4 s wake from real
 * `status.get{boot:true}`, skippable, a 300 ms fade under reduced motion. Nothing is invented: a
 * line exists only when Core said it.
 */
import { describe, expect, it } from "vitest";
import { ms } from "../../design/motion";
import { faceSpec } from "../../face/spec";
import { beatAt, bootLines, hintAt, reducedDoneAt, WAKE_MAX_MS, WAKE_MIN_MS, wakeBeats, wakeFace, wakeLines } from "./timeline";

describe("wakeBeats", () => {
  it("plays the point of light, two breaths, the swell, eyes, blink and burst, the name, the lines, then the glide", () => {
    expect(wakeBeats(false).map((b) => b.beat)).toEqual([
      "dot",
      "breathe",
      "breathe",
      "swell",
      "eyes",
      "blink",
      "burst",
      "name",
      "lines",
      "glide",
      "done",
    ]);
  });

  it("starts every beat after the one before it, and ends within 2–4 s", () => {
    const beats = wakeBeats(false);
    for (let i = 1; i < beats.length; i++) {
      expect(beats[i]?.at ?? 0).toBeGreaterThanOrEqual(beats[i - 1]?.at ?? 0);
    }
    const end = beats.at(-1)?.at ?? 0;
    expect(end).toBeGreaterThanOrEqual(WAKE_MIN_MS);
    expect(end).toBeLessThanOrEqual(WAKE_MAX_MS);
    expect(WAKE_MIN_MS).toBe(2000);
    expect(WAKE_MAX_MS).toBe(4000);
  });

  it("takes its times from the wake motion tokens, never raw numbers", () => {
    const beats = wakeBeats(false);
    const at = (name: string, n = 0) => beats.filter((b) => b.beat === name)[n]?.at;
    expect(at("dot")).toBe(0);
    expect(at("breathe", 1)).toBe(ms("wakeBreath"));
    expect(at("swell")).toBe(2 * ms("wakeBreath"));
    expect(at("eyes")).toBe(2 * ms("wakeBreath") + ms("wakeSwell"));
  });

  it("is one fade of the wakeFade token (300 ms) under reduced motion", () => {
    expect(ms("wakeFade")).toBe(300);
    expect(wakeBeats(true)).toEqual([
      { beat: "fade", at: 0 },
      { beat: "done", at: 300 },
    ]);
  });
});

describe("beatAt", () => {
  const beats = wakeBeats(false);
  it("names the beat playing at a time", () => {
    expect(beatAt(beats, 0)).toBe("dot");
    expect(beatAt(beats, 2 * ms("wakeBreath") + 1)).toBe("swell");
    expect(beatAt(beats, WAKE_MAX_MS + 1000)).toBe("done");
  });
  it("treats a negative time as the start", () => {
    expect(beatAt(beats, -5)).toBe("dot");
  });
});

describe("bootLines", () => {
  it("says only what Core reported", () => {
    expect(
      bootLines({
        bots_awake: 3,
        devices: [
          { name: "laptop", online: true },
          { name: "phone", online: false },
          { name: "pc", online: true },
        ],
        needs_you: 1,
      }),
    ).toEqual(["3 bots awake", "2 devices online", "1 thing needs you"]);
  });

  it("uses the singular for one", () => {
    expect(bootLines({ bots_awake: 1, devices: [{ online: true }], needs_you: 2 })).toEqual([
      "1 bot awake",
      "1 device online",
      "2 things need you",
    ]);
  });

  it("skips zeros and missing fields", () => {
    expect(bootLines({ bots_awake: 0, devices: [{ online: false }], needs_you: 0 })).toEqual([]);
    expect(bootLines({ needs_you: 4 })).toEqual(["4 things need you"]);
  });

  it("shows nothing for a missing, late or malformed reply", () => {
    expect(bootLines(undefined)).toEqual([]);
    expect(bootLines(null)).toEqual([]);
    expect(bootLines("boot")).toEqual([]);
    expect(bootLines({ bots_awake: "3", devices: "x", needs_you: -1 })).toEqual([]);
  });
});

describe("wakeFace", () => {
  it("uses the executive's name and face from the boot reply", () => {
    expect(
      wakeFace({ executive: { name: "Nova", face: { body: "pebble", colour: "#6E8BD9", state: "idle" } } }),
    ).toEqual({ name: "Nova", body: "pebble", color: "#6E8BD9" });
  });

  it("falls back to Cindro's own face", () => {
    const f = wakeFace(undefined);
    expect(f.name).toBe("Cindro");
    expect(f.body).toBe("blob");
    expect(f.color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(wakeFace({ executive: { name: "" } }).name).toBe("Cindro");
  });
});

describe("the review fixes (S01 rework)", () => {
  it("opens the eyes only after the face's look transition, so the one blink lands on open eyes (MOTION §2.1)", () => {
    expect(ms("wakeEyes")).toBeGreaterThanOrEqual(faceSpec.interaction.lookTransitionMs);
  });

  it("breathes slowly enough to read as breathing, and still ends within 4 s", () => {
    expect(ms("wakeBreath")).toBeGreaterThanOrEqual(650);
    expect(wakeBeats(false).at(-1)?.at ?? 0).toBeLessThanOrEqual(WAKE_MAX_MS);
  });

  it("shows the skip hint once the face has swelled, not over the first point of light", () => {
    const beats = wakeBeats(false);
    const swell = beats.find((b) => b.beat === "swell")?.at ?? 0;
    expect(hintAt(beats)).toBe(swell + ms("wakeSwell"));
    expect(hintAt(wakeBeats(true))).toBe(0);
  });

  it("holds the reduced-motion wake until Core's lines can be read, never past its cap", () => {
    expect(reducedDoneAt(undefined)).toBe(ms("wakeFade"));
    expect(reducedDoneAt(100)).toBe(100 + ms("wakeReducedRead"));
    expect(reducedDoneAt(ms("wakeReducedCap"))).toBe(ms("wakeReducedCap"));
    expect(ms("wakeReducedCap")).toBeLessThanOrEqual(WAKE_MIN_MS);
  });

  it("ends with an amber line when no Cindro Core answers here (DESIGN §6.1)", () => {
    expect(wakeLines({ bots_awake: 2 }, false)).toEqual([{ text: "2 bots awake", tone: "plain" }]);
    expect(wakeLines(undefined, true)).toEqual([{ text: "No Cindro Core on this computer yet", tone: "amber" }]);
    expect(wakeLines({ needs_you: 1 }, true).at(-1)).toEqual({ text: "No Cindro Core on this computer yet", tone: "amber" });
  });
});
