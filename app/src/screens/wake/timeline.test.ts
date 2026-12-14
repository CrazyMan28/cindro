/**
 * S01 Wake (BRIEF §6.1, MOTION §3.1, FEATURES P.boot-sequence): a 2–4 s wake from real
 * `status.get{boot:true}`, skippable, a 300 ms fade under reduced motion. Nothing is invented: a
 * line exists only when Core said it.
 */
import { describe, expect, it } from "vitest";
import { ms } from "../../design/motion";
import { beatAt, bootLines, WAKE_MAX_MS, WAKE_MIN_MS, wakeBeats, wakeFace } from "./timeline";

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
