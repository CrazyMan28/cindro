/** F13: the agent-phone /ws frames (ARCHITECTURE 4.6), against tests/vectors/agent-phone-frames.json. */
import { describe, expect, it } from "vitest";
import vectors from "../../../tests/vectors/agent-phone-frames.json";
import { decodeIn, encodeOut, knownCallState, OUT_TYPES, IN_TYPES, PhoneFrameError, responseOptions, type OutFrame } from "./frames";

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

  it("covers every event FEATURES M names, and every other frame the server sends to extension 100", () => {
    // FEATURES M: agent-phone-inapp-calls, call-screening-live, phone-inbox-messages, war-room-conference, sms-agent-device-sms.
    const featuresM = [
      "incoming_call", "dial_result", "call_state", "call_message", "call_live_log", "transcript_final",
      "tts_start", "tts_chunk", "tts_end", "tts_local", "audio_error", "missed_call", "call_timeout", "call_failed",
      "call_accept", "call_reject", "call_end",
      "screening_started", "screening_update", "screening_ended",
      "message_new", "message_updated", "message_read", "message_reply", "missed_call_fallback", "callback_request",
      "red_alert", "red_alert_ack", "red_alert_empty", "war_room_join", "conference_roster", "send_sms",
    ];
    // Also sent to 100 by phone/server/src (audioGateway echoes, hub presence, mcp/tools status and approvals).
    const alsoSent = [
      "hello", "error", "pong", "session_update", "audio_start", "audio_end", "audio_chunk_ack",
      "presence_update", "agent_status", "approval_request", "approval_response",
    ];
    expect(new Set(IN_TYPES)).toEqual(new Set([...featuresM, ...alsoSent]));
    expect(new Set(IN_TYPES)).toEqual(new Set(vectors.in.map((c) => (typeof c.raw === "string" ? "pong" : c.raw.type))));
  });

  // Review #3: the old case used a text `message`; the hub sends the message row.
  it("keeps fields the server adds later (loose objects)", () => {
    const got = decodeIn({ type: "call_end", callId: "c1", extra: 7 });
    expect(got.ok && got.frame).toMatchObject({ extra: 7 });
  });

  it("a dial that fails before a call exists has no call id", () => {
    const got = decodeIn({ type: "call_failed", reason: "agent_unavailable", toExtension: "103", message: "spawn failed" });
    expect(got.ok && got.frame.type === "call_failed" && got.frame.callId).toBeUndefined();
  });

  it("knows Core's call states and tolerates new ones", () => {
    expect(knownCallState("speaking")).toBe("speaking");
    expect(knownCallState("on_hold")).toBeUndefined();
  });

  it("a message's answer buttons come from its response_options JSON", () => {
    expect(responseOptions({ id: "m1", response_options: '["Yes","No"]' })).toEqual(["Yes", "No"]);
    expect(responseOptions({ id: "m1", response_options: "[]" })).toEqual([]);
    expect(responseOptions({ id: "m1", response_options: "not json" })).toEqual([]);
    expect(responseOptions({ id: "m1", response_options: '[1,"x"]' })).toEqual(["x"]);
    expect(responseOptions({ id: "m1" })).toEqual([]);
  });

  it("a call id comes from callId or call.id", () => {
    const a = decodeIn({ type: "call_end", callId: "c1" });
    const b = decodeIn({ type: "call_end", call: { id: "c2", from_extension: "100", to_extension: "101", state: "ended" } });
    expect(a.ok && a.frame.type === "call_end" && a.frame.callId).toBe("c1");
    expect(b.ok && b.frame.type === "call_end" && b.frame.callId).toBe("c2");
  });
});
