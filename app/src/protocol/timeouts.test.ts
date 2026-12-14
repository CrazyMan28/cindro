import { describe, expect, it } from "vitest";
import { timeoutFor } from "./timeouts";

describe("per-method timeouts (FEATURES X2, ARCHITECTURE 4.1)", () => {
  it.each([
    ["ping", 15_000],
    ["status.get", 15_000],
    ["session.send", 15_000],
    ["outpost.run", 300_000],
    ["proxmox.vm.list", 300_000],
    ["proxmoxop.plan", 300_000],
    ["voice.transcribe", 60_000],
    // F12: Core answers a watch at once (waking a live desktop can take a while); bounded so a
    // lost answer cannot leave a watch "being made" for ever.
    ["desktop.watch", 60_000],
  ] as const)("%s -> %s", (m, want) => {
    expect(timeoutFor(m)).toBe(want);
  });

  it("does not match a family by prefix alone", () => {
    expect(timeoutFor("outposts.list")).toBe(15_000);
    expect(timeoutFor("voicemail.get")).toBe(15_000);
  });
});
