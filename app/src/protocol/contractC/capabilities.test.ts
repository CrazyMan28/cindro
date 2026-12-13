import { describe, expect, it } from "vitest";
import { parseCapabilities, STOP_METHODS, tierOf } from "./capabilities";

describe("capability map (FEATURES C.capability-tiers)", () => {
  it("keeps the server's tiers", () => {
    const caps = parseCapabilities({ "session.list": "read", "session.send": "biometric", "jobs.cancel": "action" });
    expect(tierOf(caps, "session.list")).toBe("read");
    expect(tierOf(caps, "session.send")).toBe("biometric");
    expect(tierOf(caps, "jobs.cancel")).toBe("action");
  });

  it("an unknown tier is treated as the strictest, never as a lower one", () => {
    expect(tierOf(parseCapabilities({ "x.y": "superuser" }), "x.y")).toBe("biometric");
  });

  it("a method the server did not list has no tier", () => {
    expect(tierOf(parseCapabilities({}), "auth.approve")).toBeUndefined();
    expect(tierOf(parseCapabilities(null), "auth.approve")).toBeUndefined();
  });

  it("stop actions are listed", () => {
    expect([...STOP_METHODS].sort()).toEqual(["emergency.stop", "estop.trigger", "killswitch.set"]);
  });
});
