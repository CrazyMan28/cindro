/** P09: the phone server paths the app may ask for, the checklist count and the call speeds. */
import { describe, expect, it } from "vitest";
import { phonePathAllowed, speedId, SPEEDS, stepsDone } from "./phone";

describe("phonePathAllowed", () => {
  it.each([
    ["GET", "/api/screening"],
    ["POST", "/api/screening"],
    ["GET", "/api/sms-agent"],
    ["POST", "/api/sms-agent"],
    ["GET", "/api/voices"],
    ["GET", "/api/extensions/101/voice"],
    ["PUT", "/api/extensions/2000/voice"],
  ] as const)("allows %s %s", (method, path) => {
    expect(phonePathAllowed(method, path)).toBe(true);
  });

  it.each([
    ["POST", "/api/agents/enroll"],
    ["GET", "/api/audit"],
    ["GET", "/api/setup/status"],
    ["GET", "/api/voices/piper:amy/sample"],
    ["PUT", "/api/voices"],
    ["GET", "/api/extensions/abc/voice"],
    ["GET", "/api/extensions/101/model"],
    ["PUT", "/api/extensions/101/../../agents/enroll"],
    ["GET", "/api/screening?x=1"],
    ["DELETE", "/api/screening"],
  ] as const)("refuses %s %s", (method, path) => {
    expect(phonePathAllowed(method, path)).toBe(false);
  });
});

describe("stepsDone", () => {
  it("counts the steps that are ok", () => {
    expect(stepsDone([{ id: "mistral", ok: false }, { id: "node", ok: true }, { id: "server", ok: true }])).toBe(2);
    expect(stepsDone([])).toBe(0);
  });
});

describe("speeds", () => {
  it("are Slower, Normal and Faster", () => {
    expect(SPEEDS).toEqual({ slower: 0.85, normal: 1, faster: 1.15 });
  });
  it("names the nearest one; unset is Normal", () => {
    expect(speedId(0.85)).toBe("slower");
    expect(speedId(1.2)).toBe("faster");
    expect(speedId(null)).toBe("normal");
    expect(speedId(undefined)).toBe("normal");
  });
});

describe("P09 review fixes", () => {
  it("a read Core holds for your OK is its own error, never data (unheld)", async () => {
    const { unheld } = await import("./phone");
    const { CoreError } = await import("../protocol/contractA/errors");
    const held = { needs_approval: true, state: "awaiting_authorization", approval_id: "ap1" };
    expect(() => unheld(held)).toThrow(CoreError);
    expect(() => unheld(held)).toThrow(expect.objectContaining({ code: "read_held" }) as Error);
    expect(() => unheld({ state: "awaiting_authorization" })).toThrow(expect.objectContaining({ code: "read_held" }) as Error);
    const data: { ready: boolean; steps: unknown[]; needs_approval?: boolean } = { ready: false, steps: [] };
    expect(unheld(data)).toBe(data);
  });

  it("words each refusal by its code: a fingerprint no, a device Core won't take, a queue of asks", async () => {
    const { phoneRefusal } = await import("./phone");
    const { CoreError } = await import("../protocol/contractA/errors");
    const w = (code: string) => phoneRefusal(new CoreError(code, "Core's own words /home/sam/x"));
    expect(w("not_confirmed")).toBe("Not changed: your fingerprint wasn't confirmed.");
    expect(w("forbidden")).toBe("Only Core's computer can do that.");
    expect(w("too_many_pending")).toBe("Answer the OKs that are waiting first.");
    expect(w("approval_unavailable")).toBe("Core can't ask for your OK right now. Try again soon.");
    expect(w("read_held")).toBe("Waiting for your OK to read these settings");
    expect(w("independent_authorization_required")).toBe("Set a recovery PIN or add your phone for OKs first.");
    expect(w("write_error")).toBe("Couldn't change that. Try again.");
    for (const code of ["not_confirmed", "forbidden", "too_many_pending", "write_error"]) expect(w(code)).not.toMatch(/home/);
  });

  it("a Twilio save sends only what changed: an untouched number or address is never cleared", async () => {
    const { twilioPatch } = await import("./phone");
    const saved = { from: "+15550001111", address: "https://calls.example.com" };
    expect(twilioPatch(saved, { sid: "", token: "tok", from: "+15550001111", address: "https://calls.example.com" })).toEqual({ twilio_auth_token: "tok" });
    expect(twilioPatch(saved, { sid: "AC1", token: "", from: " +15550002222 ", address: "https://calls.example.com" })).toEqual({ twilio_account_sid: "AC1", twilio_from_number: "+15550002222" });
    expect(twilioPatch(saved, { sid: "", token: "", from: "+15550001111", address: "" })).toEqual({ twilio_public_base_url: "" });
    expect(twilioPatch(saved, { sid: "", token: "", from: "+15550001111", address: "https://calls.example.com" })).toEqual({});
  });

  it("only a whole phone number can be verified", async () => {
    const { dialable } = await import("./phone");
    expect(dialable("12")).toBe(false);
    expect(dialable("+1 555 123 4567")).toBe(true);
    expect(dialable("+15551234567")).toBe(true);
    expect(dialable("555-abc-1234")).toBe(false);
  });

  it("a line picker's option puts the line first and keeps a long name short", async () => {
    const { lineOption } = await import("./phone");
    expect(lineOption({ bot_id: "a", name: "Cindro", extension: "101", enabled: true, online: true })).toBe("Line 101 · Cindro");
    expect(lineOption({ bot_id: "b", name: "Bartholomew the Extremely Thorough", extension: "2000", enabled: true, online: true })).toBe("Line 2000 · Bartholomew the Extremel…");
    expect(lineOption({ bot_id: "c", name: "", extension: "300", enabled: true, online: true })).toBe("Line 300");
  });

  it("Core's onboarding.changed (bots joining their lines) reads who answers again", async () => {
    const { invalidationFor } = await import("../query/invalidation");
    expect(invalidationFor("onboarding.changed")).toContainEqual(["phone", "settings"]);
  });
});
