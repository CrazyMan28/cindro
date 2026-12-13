/** F13: the agent-phone /ws frames (ARCHITECTURE 4.6), against tests/vectors/agent-phone-frames.json. */
import { describe, expect, it } from "vitest";
import vectors from "../../../tests/vectors/agent-phone-frames.json";
import { decodeIn, encodeOut, OUT_TYPES, IN_TYPES, PhoneFrameError, type OutFrame } from "./frames";

describe("outbound frames (what this app may send)", () => {
  it.each(vectors.out.map((c) => [c.name, c] as const))("%s encodes to the same JSON", (_name, c) => {
    expect(JSON.parse(encodeOut(c.frame as OutFrame))).toEqual(c.frame);
  });

  it.each(vectors.outBad.map((c) => [c.name, c] as const))("%s is refused", (_name, c) => {
    let err: unknown;
    try {
      encodeOut(c.frame as unknown as OutFrame);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(PhoneFrameError);
    expect((err as PhoneFrameError).reason).toBe(c.error);
  });

  it("covers every type the vectors send, and never auth", () => {
    expect(new Set(OUT_TYPES)).toEqual(new Set(vectors.out.map((c) => c.frame.type)));
    expect(OUT_TYPES).not.toContain("auth");
  });
});

describe("inbound frames (what the server sends)", () => {
  it.each(vectors.in.map((c) => [c.name, c] as const))("%s decodes", (_name, c) => {
    const got = decodeIn(c.raw);
    expect(got.ok).toBe(true);
    expect(got.ok && got.frame).toMatchObject(c.want);
  });

  it.each(vectors.inBad.map((c) => [c.name, c] as const))("%s is rejected without throwing", (_name, c) => {
    const got = decodeIn(c.raw);
    expect(got).toMatchObject({ ok: false, error: c.error });
  });

  it("covers every type FEATURES M names for calls, screening and messages", () => {
    for (const t of [
      "incoming_call", "dial_result", "call_state", "call_message", "call_live_log", "transcript_final",
      "tts_start", "tts_chunk", "tts_end", "tts_local", "audio_error", "missed_call", "call_timeout", "call_failed",
      "screening_started", "screening_update", "screening_ended",
      "message_new", "message_updated", "message_read", "message_reply", "missed_call_fallback", "callback_request",
    ]) expect(IN_TYPES).toContain(t);
    expect(new Set(IN_TYPES)).toEqual(new Set(vectors.in.map((c) => (typeof c.raw === "string" ? "pong" : c.raw.type))));
  });

  it("keeps fields the server adds later (loose objects)", () => {
    const got = decodeIn({ type: "call_live_log", callId: "c1", message: "x", extra: 7 });
    expect(got.ok && got.frame).toMatchObject({ extra: 7 });
  });

  it("a call id comes from callId or call.id", () => {
    const a = decodeIn({ type: "call_end", callId: "c1" });
    const b = decodeIn({ type: "call_end", call: { id: "c2", from_extension: "100", to_extension: "101", state: "ended" } });
    expect(a.ok && a.frame.type === "call_end" && a.frame.callId).toBe("c1");
    expect(b.ok && b.frame.type === "call_end" && b.frame.callId).toBe("c2");
  });
});
