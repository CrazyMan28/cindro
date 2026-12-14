import { describe, expect, it } from "vitest";
import { newRequestId } from "./requestId";

const V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("request ids (FEATURES X4)", () => {
  it("is a UUIDv7, at most 128 characters", () => {
    const id = newRequestId();
    expect(id).toMatch(V7);
    expect(id.length).toBeLessThanOrEqual(128);
  });

  it("encodes the time in its first 48 bits", () => {
    const id = newRequestId(() => 0x0123456789ab);
    expect(id.replace(/-/g, "").slice(0, 12)).toBe("0123456789ab");
  });

  it("is unique and sorts by time", () => {
    const ids = Array.from({ length: 500 }, (_, i) => newRequestId(() => 1_700_000_000_000 + i));
    expect(new Set(ids).size).toBe(500);
    expect([...ids].sort()).toEqual(ids);
  });
});
