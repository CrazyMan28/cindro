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

  it("every code, the link's own included, offers one action", () => {
    for (const code of [...KNOWN_CODES, "timeout", "offline", "no_token", "no_admin_key", "unknown"]) {
      expect(errorCopy(code).fix, code).toBeDefined();
    }
    expect(errorCopy("locked_out").fix?.action).toBe("retry");
    expect(errorCopy("in_progress").fix?.action).toBe("retry");
    expect(errorCopy("not_found").fix?.action).toBe("go_back");
    expect(errorCopy("no_session").fix?.action).toBe("go_back");
    expect(errorCopy("bad_request").fix?.action).toBe("go_back");
    expect(errorCopy("channel_not_allowed").fix?.action).toBe("open_settings");
  });

  it("a refused or missing admin key says so and offers Repair", () => {
    expect(errorCopy("no_token")).toMatchObject({ fix: { label: "Repair", action: "repair_admin_key" } });
    expect(errorCopy("no_admin_key")).toMatchObject({ fix: { label: "Repair", action: "repair_admin_key" } });
    expect(errorCopy("no_token").title).not.toBe(errorCopy("unknown").title);
    expect(errorCopy("no_admin_key").title).not.toBe(errorCopy("unknown").title);
  });

  it("forbidden depends on the role: the admin repairs its key, a client device cannot", () => {
    expect(errorCopy("forbidden")).toEqual({ title: "This app needs Cindro's admin key", fix: { label: "Repair", action: "repair_admin_key" } });
    expect(errorCopy("forbidden", { role: "admin" })).toEqual(errorCopy("forbidden"));
    const client = errorCopy("forbidden", { role: "client" });
    expect(client.title).toBe("This device can't do that");
    expect(client.fix?.action).not.toBe("repair_admin_key");
  });

  it("an older Core reads as ARCHITECTURE §11 says", () => {
    expect(errorCopy("unknown_method")).toEqual({
      title: "This app is newer than your Cindro Core",
      fix: { label: "Update Cindro Core", action: "update_core" },
    });
  });
});
