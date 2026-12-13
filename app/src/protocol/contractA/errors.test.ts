import { describe, expect, it } from "vitest";
import { CoreError, errorCopy, KNOWN_CODES, OfflineError, TimeoutError, toCoreError } from "./errors";

describe("error table (FEATURES X3)", () => {
  it("covers every Contract A code", () => {
    expect([...KNOWN_CODES].sort()).toEqual(
      [
        "forbidden", "bad_request", "unknown_method", "not_found", "unavailable", "no_session", "stale",
        "in_progress", "proof_required", "bad_proof", "bad_pin", "locked_out",
        "independent_authorization_required", "channel_not_allowed", "emergency_stop",
      ].sort(),
    );
  });

  it("every code has plain words, and the ones you can act on have a fix", () => {
    for (const code of KNOWN_CODES) {
      const c = errorCopy(code);
      expect(c.title.length).toBeGreaterThan(0);
      expect(c.title).not.toMatch(/_/);
    }
    expect(errorCopy("independent_authorization_required").fix).toEqual({ label: "Set a recovery PIN", action: "recovery_pin.set" });
    expect(errorCopy("unavailable")).toMatchObject({ title: "Cindro Core is restarting", fix: { label: "Retry", action: "retry" } });
    expect(errorCopy("forbidden").fix).toEqual({ label: "Repair", action: "repair_admin_key" });
  });

  it("an unknown code gets generic words, never the raw code", () => {
    expect(errorCopy("weird_thing").title).toBe("Something went wrong");
  });

  it("toCoreError keeps code and message and attaches the copy", () => {
    const e = toCoreError({ code: "stale", message: "seq moved" });
    expect(e).toBeInstanceOf(CoreError);
    expect(e).toBeInstanceOf(Error);
    expect(e.code).toBe("stale");
    expect(e.message).toBe("seq moved");
    expect(e.copy.title).toBe(errorCopy("stale").title);
  });

  it("timeouts and offline are their own errors with plain words", () => {
    const t = new TimeoutError("ping", 15_000);
    expect(t.code).toBe("timeout");
    expect(t.copy.title).toBe("Cindro Core didn't answer");
    expect(new OfflineError().copy.title).toBe("Connect to Cindro Core first");
  });
});
