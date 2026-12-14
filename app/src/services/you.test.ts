/**
 * P01 review fixes: the pure parts of Settings › You. Core's voice-changing calls answer with
 * only your own voices (the library), so the stock voices must survive every change; a rename
 * changes the voice's id; names slug the way Core does; a picked file's format comes from its type.
 */
import { describe, expect, it } from "vitest";
import { you as t } from "../copy/strings";
import {
  audioFormat,
  mergeVoices,
  modeName,
  ruleWords,
  toVoiceData,
  voiceIdFor,
  voiceSlug,
} from "./you";

const PAUL = { id: "en_paul_neutral", label: "Paul — neutral (EN)", custom: false };
const EMMA = { id: "en_emma_neutral", label: "Emma — neutral (EN)", custom: false };
const JARVIS = { id: "clone:jarvis", label: "Jarvis", custom: true, is_default: true };

describe("mergeVoices: Core's answer to a voice change lists only your own voices", () => {
  const before = { voices: [JARVIS, PAUL, EMMA], default: "clone:jarvis" };

  it("picking a stock voice keeps every stock voice and marks the pick", () => {
    const r = mergeVoices(before, { default: "en_paul_neutral", voices: [{ ...JARVIS, is_default: false }] });
    expect(r.voices?.map((v) => v.id)).toEqual(["clone:jarvis", "en_paul_neutral", "en_emma_neutral"]);
    expect(toVoiceData(r).defaultId).toBe("en_paul_neutral");
  });

  it("an empty library answer keeps the stock voices", () => {
    const r = mergeVoices({ voices: [PAUL, EMMA], default: "jarvice" }, { default: "en_emma_neutral", voices: [] });
    expect(r.voices?.map((v) => v.id)).toEqual(["en_paul_neutral", "en_emma_neutral"]);
    expect(toVoiceData(r).defaultId).toBe("en_emma_neutral");
  });

  it("adding a voice adds it and keeps the stock voices", () => {
    const mine = { id: "clone:me", label: "Me", custom: true, is_default: false };
    const r = mergeVoices(before, { voices: [JARVIS, mine], default: "clone:jarvis" });
    expect(r.voices?.map((v) => v.id)).toEqual(["clone:jarvis", "clone:me", "en_paul_neutral", "en_emma_neutral"]);
  });

  it("a rename changes the id and has no default: the flagged voice is chosen", () => {
    const r = mergeVoices(before, { voices: [{ id: "clone:jay", label: "Jay", custom: true, is_default: true }] });
    const d = toVoiceData(r);
    expect(d.voices.map((v) => v.id)).toEqual(["clone:jay", "en_paul_neutral", "en_emma_neutral"]);
    expect(d.defaultId).toBe("clone:jay");
  });

  it("removing your voice leaves the stock voices and Core's new default", () => {
    const r = mergeVoices(before, { voices: [], default: "jarvice" });
    expect(r.voices?.map((v) => v.id)).toEqual(["en_paul_neutral", "en_emma_neutral"]);
  });

  it("with nothing cached yet, takes Core's answer as it is", () => {
    expect(mergeVoices(undefined, { voices: [JARVIS] }).voices).toEqual([JARVIS]);
  });
});

describe("toVoiceData", () => {
  it("prefers a flagged voice over a default that isn't in the list", () => {
    expect(toVoiceData({ voices: [JARVIS, PAUL], default: "clone:gone" }).defaultId).toBe("clone:jarvis");
  });

  it("repairs Core's garbled stock labels but never your own names", () => {
    const d = toVoiceData({
      voices: [
        { id: "en_paul_neutral", label: "Paul â\u0080\u0094 neutral (EN)", custom: false },
        { id: "clone:x", label: "Ã©cole", custom: true },
      ],
    });
    expect(d.voices.map((v) => v.label)).toEqual(["Ã©cole", "Paul — neutral (EN)"]);
  });
});

describe("voice names slug the way Core does", () => {
  it("lower-cases letters and digits, and turns spaces, / and . into _", () => {
    expect(voiceSlug("Morning Me")).toBe("morning_me");
    expect(voiceSlug("  a/b.c  ")).toBe("a_b_c");
    expect(voiceSlug("Zoë-2")).toBe("zoë-2");
    expect(voiceSlug("!!!")).toBe("");
  });

  it("names the id Core would give (the seeded jarvice keeps its bare slug)", () => {
    expect(voiceIdFor("Jarvis")).toBe("clone:jarvis");
    expect(voiceIdFor("Jarvice")).toBe("jarvice");
    expect(voiceIdFor("...")).toBeUndefined();
  });
});

describe("audioFormat: a picked file's format", () => {
  it("comes from the file's type first", () => {
    expect(audioFormat({ name: "clip", type: "audio/mpeg" })).toBe("mpeg");
    expect(audioFormat({ name: "clip.wav", type: "audio/x-m4a" })).toBe("x-m4a");
  });

  it("falls back to the extension, else is left to Core", () => {
    expect(audioFormat({ name: "me.WAV", type: "" })).toBe("wav");
    expect(audioFormat({ name: "recording", type: "" })).toBe("");
  });
});

describe("modeName: Core's name for a mode you label", () => {
  it("keeps letters in any script and drops the rest", () => {
    expect(modeName("Deep work")).toBe("deep_work");
    expect(modeName("Тишина")).toBe("тишина");
    expect(modeName("Normal!")).toBe("normal");
    expect(modeName("!!")).toBe("");
  });
});

describe("ruleWords", () => {
  const w = (r: Parameters<typeof ruleWords>[0]) => ruleWords(r, "Sleep", t);
  it("reads days", () => {
    expect(w({ kind: "schedule", days: [6, 7], start_min: 540, end_min: 720 })).toMatch(/^Sleep · Sat–Sun · /);
    expect(w({ kind: "schedule", days: [1, 3], start_min: 540, end_min: 720 })).toMatch(/^Sleep · Mon, Wed · /);
    expect(w({ kind: "schedule", days: [], start_min: 540, end_min: 720 })).toMatch(/^Sleep · every day · /);
    expect(w({ kind: "schedule", days: [1, 2, 3, 4, 5, 6, 7], start_min: 540, end_min: 720 })).toMatch(/^Sleep · every day · /);
    expect(w({ kind: "schedule", days: [1, 2, 3, 4, 5], start_min: 1320, end_min: 420 })).toMatch(/^Sleep · Mon–Fri · /);
  });

  it("reads overnight and same-day times", () => {
    expect(w({ kind: "schedule", days: [], start_min: 1320, end_min: 420 })).toBe("Sleep · every day · 22:00–07:00");
    expect(w({ kind: "schedule", days: [], start_min: 540, end_min: 720 })).toBe("Sleep · every day · 09:00–12:00");
  });

  it("reads calendar and signal rules, and marks a rule that is off", () => {
    expect(w({ kind: "calendar", days: [], calendar_match: "Gym" })).toBe("Sleep · when your calendar says “Gym”");
    expect(w({ kind: "signal", days: [], signal: "driving" })).toBe("Sleep · when your phone says driving");
    expect(w({ kind: "signal", days: [], signal: "driving", enabled: false })).toBe("Sleep · when your phone says driving · off");
  });
});
