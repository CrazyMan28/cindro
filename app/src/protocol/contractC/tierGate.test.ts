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
  it("asks a phone for the fingerprint before a biometric call, with the reason", async () => {
    const confirm = vi.fn(() => Promise.resolve(true));
    await new TierGate(caps, { role: "phone", confirm }).check("auth.approve", "Approve sign-in on Laptop");
    expect(confirm).toHaveBeenCalledWith("Approve sign-in on Laptop");
  });

  it("a declined fingerprint stops the call", async () => {
    const gate = new TierGate(caps, { role: "phone", confirm: () => Promise.resolve(false) });
    const err = await gate.check("auth.approve", "x").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CoreError);
    expect((err as CoreError).code).toBe("not_confirmed");
  });

  it("a failing fingerprint prompt fails closed", async () => {
    const gate = new TierGate(caps, { role: "phone", confirm: () => Promise.reject(new Error("no sensor")) });
    const err = await gate.check("auth.approve", "x").catch((e: unknown) => e);
    expect((err as CoreError).code).toBe("not_confirmed");
  });

  it("read and action calls never ask", async () => {
    const confirm = vi.fn(() => Promise.resolve(true));
    const gate = new TierGate(caps, { role: "phone", confirm });
    await gate.check("session.list", "x");
    await gate.check("jobs.cancel", "x");
    expect(confirm).not.toHaveBeenCalled();
  });

  it("stop actions are never gated, whatever the map says or lacks", async () => {
    const confirm = vi.fn(() => Promise.resolve(false));
    const gate = new TierGate(caps, { role: "phone", confirm });
    await gate.check("emergency.stop", "x");
    await gate.check("killswitch.set", "x");
    expect(confirm).not.toHaveBeenCalled();
  });

  // Corrected: the F05 green commit refused a method missing from the map, but Core serves
  // ping, status.get, ui.prefs.get, approval.list and more that are not in it. Like Android,
  // a missing method is treated as action: it is sent, and Core's `forbidden` decides.
  it("a method missing from the map is treated as action: sent without asking", async () => {
    const confirm = vi.fn(() => Promise.resolve(false));
    for (const gate of [new TierGate(caps, { role: "phone", confirm }), new TierGate(caps, { role: "client" })]) {
      await expect(gate.check("ping", "x")).resolves.toBeUndefined();
      await expect(gate.check("status.get", "x")).resolves.toBeUndefined();
      await expect(gate.check("devices.revoke", "x")).resolves.toBeUndefined();
    }
    expect(confirm).not.toHaveBeenCalled();
  });

  // P06 review: Core's tierFor calls these biometric, but its capability map leaves them out, so
  // a phone would Put back a file or turn a bot back on with no fingerprint. The app keeps a floor
  // for them when the map is silent; what the map says still wins.
  it("Put back, Turn back on and website rules still ask a phone when Core's map leaves them out", async () => {
    const confirm = vi.fn(() => Promise.resolve(true));
    const gate = new TierGate(caps, { role: "phone", confirm });
    for (const m of ["snapshot.restore", "killswitch.clear", "domains.set", "domains.clear"]) await gate.check(m, m);
    expect(confirm.mock.calls.map((c) => c[0])).toEqual(["snapshot.restore", "killswitch.clear", "domains.set", "domains.clear"]);
    await gate.check("killswitch.set", "x");
    await new TierGate(caps, { role: "client" }).check("snapshot.restore", "x");
    expect(confirm).toHaveBeenCalledTimes(4);
  });

  it("a desktop client is never asked: Core does not ask clients for a fingerprint", async () => {
    await expect(new TierGate(caps, { role: "client" }).check("auth.approve", "x")).resolves.toBeUndefined();
  });

  it("a phone without a fingerprint prompt cannot be built (it would let biometric calls through)", () => {
    expect(() => new TierGate(caps, { role: "phone" } as never)).toThrow(/confirm/);
    expect(() => new TierGate(caps, { role: "admin" } as never)).toThrow(/role/);
  });

  it("a new map from the server replaces the old one", async () => {
    const confirm = vi.fn(() => Promise.resolve(true));
    const gate = new TierGate(caps, { role: "phone", confirm });
    await gate.check("jobs.cancel", "x");
    expect(confirm).not.toHaveBeenCalled();
    gate.update(parseCapabilities({ "jobs.cancel": "biometric" }));
    await gate.check("jobs.cancel", "Stop the job");
    expect(confirm).toHaveBeenCalledWith("Stop the job");
  });
});
