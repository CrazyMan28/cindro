import { describe, expect, it } from "vitest";
import { redact, REDACTED } from "./redact";

describe("redaction (ARCHITECTURE 4.7)", () => {
  it("masks secret keys at any depth", () => {
    const got = redact({
      token: "abc",
      params: { api_key: "k", nested: [{ sig: "s", proof: "p", ok: 1 }], recovery_pin: "1234" },
      audio_b64: "AAAA",
      data_b64: "BBBB",
      b64: "CCCC",
      text: "hello",
    });
    expect(got).toEqual({
      token: REDACTED,
      params: { api_key: REDACTED, nested: [{ sig: REDACTED, proof: REDACTED, ok: 1 }], recovery_pin: REDACTED },
      audio_b64: REDACTED,
      data_b64: REDACTED,
      b64: REDACTED,
      text: "hello",
    });
  });

  it("masks a recovery PIN under every key Core takes it as (recovery_pin.set pin and current_pin)", () => {
    expect(redact({ pin: "246801", current_pin: "135790", name: "x" })).toEqual({ pin: REDACTED, current_pin: REDACTED, name: "x" });
  });

  it("masks every param of a secure call", () => {
    expect(redact({ value: "secret", name: "x" }, { secure: true })).toEqual({ value: REDACTED, name: REDACTED });
  });

  it("masks a token in a URL query", () => {
    expect(redact("ws://127.0.0.1:8795/control/ws?token=abc123&x=1")).toBe(`ws://127.0.0.1:8795/control/ws?token=${REDACTED}&x=1`);
  });

  it("leaves plain values alone and does not mutate its input", () => {
    const input = { token: "t", n: 1 };
    redact(input);
    expect(input.token).toBe("t");
    expect(redact(3)).toBe(3);
    expect(redact(null)).toBeNull();
  });
});
