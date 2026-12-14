/**
 * The mode chip (FEATURES A.modes, S01): hidden in normal, the mode's label otherwise, and a
 * countdown while an override with an end time runs. Core's `mode.get_active` shape:
 * `{mode, label?, source, reason, until, next_transition, next_mode}`.
 */
import { describe, expect, it } from "vitest";
import { modeChipText } from "./modeChipText";

const now = Date.UTC(2026, 11, 14, 15, 0, 0);
const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
const min = 60_000;

describe("modeChipText", () => {
  it("is hidden in normal and when Core sent nothing", () => {
    expect(modeChipText({ mode: "normal" }, now, time)).toBeNull();
    expect(modeChipText({}, now, time)).toBeNull();
    expect(modeChipText(undefined, now, time)).toBeNull();
  });

  it("shows the mode's label", () => {
    expect(modeChipText({ mode: "driving", label: "Driving", until: 0 }, now, time)).toBe("Driving");
  });

  it("capitalises the mode id when there is no label", () => {
    expect(modeChipText({ mode: "focus" }, now, time)).toBe("Focus");
  });

  it("counts down the last hour in whole minutes, rounding up", () => {
    expect(modeChipText({ mode: "focus", label: "Focus", until: now + 42 * min }, now, time)).toBe("Focus · 42 min left");
    expect(modeChipText({ mode: "focus", label: "Focus", until: now + 41 * min + 1 }, now, time)).toBe("Focus · 42 min left");
    expect(modeChipText({ mode: "focus", label: "Focus", until: now + 20_000 }, now, time)).toBe("Focus · 1 min left");
  });

  it("names the end time when it is more than an hour away", () => {
    expect(modeChipText({ mode: "focus", label: "Focus", until: now + 150 * min }, now, time)).toBe("Focus · until 5:30 PM");
  });

  it("drops a countdown that has already passed", () => {
    expect(modeChipText({ mode: "focus", label: "Focus", until: now - 1 }, now, time)).toBe("Focus");
  });
});
