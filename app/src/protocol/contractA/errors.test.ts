import { describe, expect, it } from "vitest";
import { errors as words } from "../../copy/strings";
import { CoreError, errorCopy, KNOWN_CODES, OfflineError, TimeoutError, toCoreError } from "./errors";

describe("error table (FEATURES X3)", () => {
  it("covers every Contract A code", () => {
    expect([...KNOWN_CODES].sort()).toEqual(
      [
        "forbidden", "bad_request", "unknown_method", "not_found", "unavailable", "no_session", "stale",
        "in_progress", "proof_required", "bad_proof", "bad_pin", "locked_out",
        "independent_authorization_required", "channel_not_allowed", "emergency_stop",
        "no_agent_desktop", "desktop_busy", "closed",
      ].sort(),
    );
  });

  it("desktop viewing codes (F12: desktop.watch) have their own words and a Retry", () => {
    for (const code of ["no_agent_desktop", "desktop_busy", "closed"]) {
      const c = errorCopy(code);
      expect(c.what, code).not.toBe(errorCopy("unknown").what);
      expect(c.why.length, code).toBeGreaterThan(0);
      expect(c.fix, code).toEqual({ label: "Retry", action: "retry" });
    }
  });

  it("every code has plain words, and the ones you can act on have a fix", () => {
    for (const code of KNOWN_CODES) {
      const c = errorCopy(code);
      expect(c.what.length).toBeGreaterThan(0);
      expect(c.what).not.toMatch(/_/);
    }
    expect(errorCopy("independent_authorization_required").fix).toEqual({ label: "Set a recovery PIN", action: "recovery_pin.set" });
    expect(errorCopy("unavailable")).toMatchObject({ what: "Cindro Core is restarting", fix: { label: "Retry", action: "retry" } });
    expect(errorCopy("forbidden").fix).toEqual({ label: "Repair", action: "repair_admin_key" });
  });

  it("an unknown code gets generic words, never the raw code", () => {
    expect(errorCopy("weird_thing").what).toBe("Something went wrong");
  });

  it("toCoreError keeps code and message and attaches the copy", () => {
    const e = toCoreError({ code: "stale", message: "seq moved" });
    expect(e).toBeInstanceOf(CoreError);
    expect(e).toBeInstanceOf(Error);
    expect(e.code).toBe("stale");
    expect(e.message).toBe("seq moved");
    expect(e.copy.what).toBe(errorCopy("stale").what);
  });

  it("timeouts and offline are their own errors with plain words", () => {
    const t = new TimeoutError("ping", 15_000);
    expect(t.code).toBe("timeout");
    expect(t.copy.what).toBe("Cindro Core didn't answer");
    // X9: no sample data, ever; an unreachable Core says so, with an action.
    expect(new OfflineError().copy).toMatchObject({ what: "cindro-core isn't reachable", fix: { label: "Retry", action: "retry" } });
  });

  it("every code, the link's own included, offers one action", () => {
    for (const code of [...KNOWN_CODES, "timeout", "offline", "no_token", "no_admin_key", "unknown"]) {
      expect(errorCopy(code).fix, code).toBeDefined();
    }
    expect(errorCopy("locked_out").fix.action).toBe("retry");
    expect(errorCopy("in_progress").fix.action).toBe("retry");
    expect(errorCopy("not_found").fix.action).toBe("go_back");
    expect(errorCopy("no_session").fix.action).toBe("go_back");
    expect(errorCopy("bad_request").fix.action).toBe("go_back");
    expect(errorCopy("channel_not_allowed").fix.action).toBe("open_settings");
  });

  it("a refused or missing admin key says so and offers Repair", () => {
    expect(errorCopy("no_token")).toMatchObject({ fix: { label: "Repair", action: "repair_admin_key" } });
    expect(errorCopy("no_admin_key")).toMatchObject({ fix: { label: "Repair", action: "repair_admin_key" } });
    expect(errorCopy("no_token").what).not.toBe(errorCopy("unknown").what);
    expect(errorCopy("no_admin_key").what).not.toBe(errorCopy("unknown").what);
  });

  it("forbidden depends on the role: the admin repairs its key, a client device cannot", () => {
    expect(errorCopy("forbidden")).toMatchObject({ what: "This app needs Cindro's admin key", fix: { label: "Repair", action: "repair_admin_key" } });
    expect(errorCopy("forbidden", { role: "admin" })).toEqual(errorCopy("forbidden"));
    expect(errorCopy("forbidden", { role: "client" }).why).not.toBe(errorCopy("forbidden").why);
    const client = errorCopy("forbidden", { role: "client" });
    expect(client.what).toBe("This device can't do that");
    expect(client.fix.action).not.toBe("repair_admin_key");
  });

  it("an older Core reads as ARCHITECTURE §11 says", () => {
    expect(errorCopy("unknown_method")).toMatchObject({
      what: "This app is newer than your Cindro Core",
      fix: { label: "Update Cindro Core", action: "update_core" },
    });
  });

  it("every code says what happened, why, and one fix (DESIGN §5)", () => {
    for (const code of [...KNOWN_CODES, "timeout", "offline", "no_token", "no_admin_key", "unknown"]) {
      const c = errorCopy(code);
      expect(c.what, code).toMatch(/\S/);
      expect(c.why, code).toMatch(/\S/);
      expect(c.why, code).not.toBe(c.what);
      expect(c.why, code).not.toMatch(/_/);
      expect(c.fix.label, code).toMatch(/\S/);
      expect(c.fix.action, code).toMatch(/\S/);
    }
    const client = errorCopy("forbidden", { role: "client" });
    expect([client.what, client.why, client.fix.label].every((t) => t.length > 0)).toBe(true);
  });

  it("CoreError carries the why", () => {
    const e = toCoreError({ code: "locked_out", message: "" });
    expect(e.copy.why).toMatch(/\S/);
    expect(e.copy.why).toBe(errorCopy("locked_out").why);
  });

  it("never tells the user to run a command or go somewhere without an action (F10 lints these)", () => {
    for (const [code, w] of Object.entries(words)) {
      for (const text of Object.values(w)) expect(text, code).not.toMatch(/run (this|a|the) command|go to settings/i);
    }
  });

  it("not_confirmed is the app's own (TierGate), not Core's, and has all three parts", () => {
    expect(KNOWN_CODES).not.toContain("not_confirmed");
    const c = errorCopy("not_confirmed");
    expect(c.what).not.toBe(errorCopy("unknown").what);
    expect(c.why.length).toBeGreaterThan(0);
    expect(c.fix).toEqual({ label: "Try again", action: "confirm" });
  });

  it("a phone, like a client, reads forbidden as host-only", () => {
    expect(errorCopy("forbidden", { role: "phone" })).toEqual(errorCopy("forbidden", { role: "client" }));
    expect(new CoreError("forbidden", "x", { role: "phone" }).copy).toEqual(errorCopy("forbidden", { role: "client" }));
  });
});
