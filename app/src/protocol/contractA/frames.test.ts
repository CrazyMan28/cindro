import { describe, expect, it } from "vitest";
import vectors from "../../../tests/vectors/frames.json";
import { encodeRequest, parseFrame } from "./frames";

describe("Contract A frames (tests/vectors/frames.json, shared with Rust)", () => {
  for (const c of vectors.cases) {
    it(`parses: ${c.name}`, () => {
      expect(parseFrame(c.text)).toEqual(c.want);
    });
  }
  for (const r of vectors.requests) {
    it(`encodes ${r.method}`, () => {
      expect(encodeRequest(r.id, r.method, r.params)).toBe(r.want);
    });
  }
});
