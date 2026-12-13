import { describe, expect, it, vi } from "vitest";
import { CoreError } from "../contractA/errors";
import { parseCapabilities } from "./capabilities";
import { TierGate } from "./tierGate";

const caps = parseCapabilities({
  "session.list": "read",
  "jobs.cancel": "action",
  "auth.approve": "biometric",
  "emergency.stop": "biometric",
});

describe("TierGate (ARCHITECTURE 4.3)", () => {
  it("asks for the fingerprint before a biometric call, with the reason", async () => {
    const confirm = vi.fn(() => Promise.resolve(true));
    await new TierGate(caps, { confirm }).check("auth.approve", "Approve sign-in on Laptop");
    expect(confirm).toHaveBeenCalledWith("Approve sign-in on Laptop");
  });

  it("a declined fingerprint stops the call", async () => {
    const gate = new TierGate(caps, { confirm: () => Promise.resolve(false) });
    const err = await gate.check("auth.approve", "x").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CoreError);
    expect((err as CoreError).code).toBe("not_confirmed");
  });

  it("read and action calls never ask", async () => {
    const confirm = vi.fn(() => Promise.resolve(true));
    const gate = new TierGate(caps, { confirm });
    await gate.check("session.list", "x");
    await gate.check("jobs.cancel", "x");
    expect(confirm).not.toHaveBeenCalled();
  });

  it("stop actions are never gated, whatever the map says or lacks", async () => {
    const confirm = vi.fn(() => Promise.resolve(false));
    const gate = new TierGate(caps, { confirm });
    await gate.check("emergency.stop", "x");
    await gate.check("killswitch.set", "x");
    expect(confirm).not.toHaveBeenCalled();
  });

  it("a method missing from the map is refused without sending", async () => {
    const err = await new TierGate(caps, {}).check("devices.revoke", "x").catch((e: unknown) => e);
    expect((err as CoreError).code).toBe("channel_not_allowed");
  });

  it("a desktop client has no biometric prompt: biometric calls pass", async () => {
    await expect(new TierGate(caps, {}).check("auth.approve", "x")).resolves.toBeUndefined();
  });

  it("a new map from the server replaces the old one", async () => {
    const gate = new TierGate(caps, {});
    gate.update(parseCapabilities({ "devices.revoke": "action" }));
    await expect(gate.check("devices.revoke", "x")).resolves.toBeUndefined();
    await expect(gate.check("session.list", "x")).rejects.toBeInstanceOf(CoreError);
  });
});
