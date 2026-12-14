/**
 * F08: reminder dedupe (FEATURES N.scheduled-reminders): a `notify.event` shows exactly once
 * per Core, kept in a persisted set of the last 128 ids per server fingerprint.
 */
import { describe, expect, it } from "vitest";
import { memoryStore } from "../protocol/outbox";
import { ReminderDedupe, DEDUPE_MAX } from "./reminders";

describe("reminder dedupe", () => {
  it("shows an id once per server and remembers it across restarts", () => {
    const store = memoryStore();
    const d = new ReminderDedupe(store);
    expect(d.firstTime("fpA", 41)).toBe(true);
    expect(d.firstTime("fpA", 41)).toBe(false);
    expect(d.firstTime("fpB", 41)).toBe(true);
    expect(new ReminderDedupe(store).firstTime("fpA", 41)).toBe(false);
  });

  it("keeps the newest 128 per server", () => {
    const d = new ReminderDedupe(memoryStore());
    for (let i = 0; i < DEDUPE_MAX + 2; i++) d.firstTime("fp", i);
    expect(DEDUPE_MAX).toBe(128);
    expect(d.firstTime("fp", 0)).toBe(true);
    expect(d.firstTime("fp", DEDUPE_MAX + 1)).toBe(false);
    expect(d.size("fp")).toBe(DEDUPE_MAX);
  });

  it("starts empty from junk", () => {
    for (const junk of [undefined, 3, "x", { fpA: "nope" }, { fpA: [1, "two", null] }]) {
      const d = new ReminderDedupe(memoryStore(junk));
      expect(d.firstTime("fpA", 1)).toBe(true);
    }
  });
});
