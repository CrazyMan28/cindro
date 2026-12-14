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
