/** F13: the call state machine and the phone state reducer (ARCHITECTURE 4.6). */
import { describe, expect, it } from "vitest";
import { CALL_STATES, emptyPhone, isTerminal, reducePhone, TERMINAL_STATES, type PhoneState } from "./callState";
import { decodeIn, type InFrame } from "./frames";

const ME = "100";
const call = (id: string, state: string, from = "101", to = ME) => ({ id, from_extension: from, to_extension: to, state });

function frame(raw: unknown): InFrame {
  const got = decodeIn(raw);
  if (!got.ok) throw new Error(`bad test frame: ${got.error}`);
  return got.frame;
}

function run(...raws: unknown[]): PhoneState {
  return raws.reduce<PhoneState>((s, r) => reducePhone(s, frame(r), ME), emptyPhone());
}

describe("call states", () => {
  it("are Core's 14, five of them terminal", () => {
    expect(CALL_STATES).toEqual([
      "created", "ringing", "accepted", "active", "listening", "transcribing", "agent_thinking", "speaking", "waiting_for_user",
      "ended", "missed", "rejected", "failed", "timeout",
    ]);
    expect([...TERMINAL_STATES].sort()).toEqual(["ended", "failed", "missed", "rejected", "timeout"]);
    expect(isTerminal("speaking")).toBe(false);
    expect(isTerminal("timeout")).toBe(true);
  });
});

describe("reducePhone", () => {
  it("an incoming call rings and is the incoming call", () => {
    const s = run({ type: "incoming_call", call: { ...call("c1", "ringing"), reason: "Build finished" } });
    expect(s.calls.c1).toMatchObject({ id: "c1", state: "ringing", peer: "101", direction: "in", reason: "Build finished" });
    expect(s.incoming).toBe("c1");
    expect(s.active).toBeUndefined();
  });

  it("created → ringing → accepted → active → thinking → speaking → ended", () => {
    let s = run({ type: "dial_result", call: call("c2", "created", ME, "101") });
    expect(s.calls.c2).toMatchObject({ state: "created", direction: "out", peer: "101" });
    s = reducePhone(s, frame({ type: "call_state", callId: "c2", state: "ringing" }), ME);
    s = reducePhone(s, frame({ type: "call_accept", call: call("c2", "accepted", ME, "101") }), ME);
    expect(s.active).toBe("c2");
    for (const st of ["active", "agent_thinking", "speaking"]) {
      s = reducePhone(s, frame({ type: "call_state", callId: "c2", state: st }), ME);
      expect(s.calls.c2?.state).toBe(st);
    }
    s = reducePhone(s, frame({ type: "call_end", callId: "c2" }), ME);
    expect(s.calls.c2?.state).toBe("ended");
    expect(s.active).toBeUndefined();
  });

  it.each([
    ["call_timeout", "timeout"],
    ["call_failed", "failed"],
    ["call_reject", "rejected"],
    ["missed_call", "missed"],
    ["call_end", "ended"],
  ])("%s ends the call as %s even when the record lags", (type, state) => {
    const s = run(
      { type: "incoming_call", call: call("c1", "ringing") },
      { type, call: call("c1", "ringing") },
    );
    expect(s.calls.c1?.state).toBe(state);
    expect(s.incoming).toBeUndefined();
  });

  it("a terminal call never moves again (late frames are dropped)", () => {
    const s = run(
      { type: "incoming_call", call: call("c1", "ringing") },
      { type: "call_end", callId: "c1" },
      { type: "call_state", callId: "c1", state: "speaking" },
      { type: "call_accept", call: call("c1", "accepted") },
    );
    expect(s.calls.c1?.state).toBe("ended");
    expect(s.active).toBeUndefined();
  });

  it("a dial that fails before a call exists changes no call", () => {
    const a = run({ type: "incoming_call", call: call("c1", "ringing") });
    expect(reducePhone(a, frame({ type: "call_failed", reason: "cannot_direct_dial_group", message: "group" }), ME)).toBe(a);
  });

  it("a call state the app does not know keeps the call as it was; a new call in one is live", () => {
    const s = run(
      { type: "call_accept", call: call("c1", "active") },
      { type: "call_state", callId: "c1", state: "on_hold", call: call("c1", "on_hold") },
    );
    expect(s.calls.c1?.state).toBe("active");
    expect(s.active).toBe("c1");
    const t = run({ type: "call_state", callId: "c2", state: "on_hold", call: call("c2", "on_hold") });
    expect(t.calls.c2?.state).toBe("active");
    const ended = reducePhone(s, frame({ type: "call_end", call: call("c1", "on_hold") }), ME);
    expect(ended.calls.c1?.state).toBe("ended");
  });

  it("a call_state for a call it has not seen adds it", () => {
    const s = run({ type: "call_state", callId: "c5", state: "listening", call: call("c5", "listening") });
    expect(s.calls.c5).toMatchObject({ state: "listening", peer: "101" });
    expect(s.active).toBe("c5");
  });

  it("incoming is the newest ringing call addressed to me; a call I placed is never incoming", () => {
    const s = run(
      { type: "incoming_call", call: call("a", "ringing") },
      { type: "incoming_call", call: call("b", "ringing", "102") },
      { type: "dial_result", call: call("c", "ringing", ME, "103") },
    );
    expect(s.incoming).toBe("b");
    const after = reducePhone(s, frame({ type: "call_reject", call: call("b", "rejected", "102") }), ME);
    expect(after.incoming).toBe("a");
  });

  it("keeps the transcript from call messages and final transcripts, newest 200", () => {
    let s = run(
      { type: "call_accept", call: call("c1", "accepted") },
      { type: "call_message", callId: "c1", fromExtension: "101", content: "On it." },
      { type: "transcript_final", callId: "c1", fromExtension: ME, text: "thanks" },
    );
    expect(s.calls.c1?.lines).toEqual([
      { from: "101", text: "On it.", mine: false },
      { from: ME, text: "thanks", mine: true },
    ]);
    for (let i = 0; i < 250; i++) s = reducePhone(s, frame({ type: "call_message", callId: "c1", fromExtension: "101", content: `l${String(i)}` }), ME);
    expect(s.calls.c1?.lines).toHaveLength(200);
    expect(s.calls.c1?.lines.at(-1)?.text).toBe("l249");
  });

  it("a speech-to-text echo of my own words is not added twice", () => {
    const s = run(
      { type: "call_accept", call: call("c1", "accepted") },
      { type: "transcript_final", callId: "c1", fromExtension: ME, text: "hi" },
      { type: "call_message", callId: "c1", fromExtension: ME, content: "hi", source: "stt" },
    );
    expect(s.calls.c1?.lines).toEqual([{ from: ME, text: "hi", mine: true }]);
  });

  it("screening keeps lines by seq, drops repeats and ends with the outcome", () => {
    const s = run(
      { type: "screening_started", callId: "c9", callSid: "CA1", callerNumber: "+15550100", forwardedFrom: null, seq: 0 },
      { type: "screening_update", callId: "c9", seq: 1, speaker: "caller", speakerExtension: "990", text: "Dentist here" },
      { type: "screening_update", callId: "c9", seq: 1, speaker: "caller", speakerExtension: "990", text: "Dentist here" },
      { type: "screening_update", callId: "c9", seq: 2, speaker: "agent", speakerExtension: "101", text: "What is it about?" },
    );
    expect(s.screening.c9).toMatchObject({ callerNumber: "+15550100", status: "live" });
    expect(s.screening.c9?.lines.map((l) => [l.seq, l.speaker])).toEqual([[1, "caller"], [2, "agent"]]);
    const done = reducePhone(s, frame({ type: "screening_ended", callId: "c9", seq: 3, reason: "call_end", outcome: "taken_over" }), ME);
    expect(done.screening.c9).toMatchObject({ status: "taken_over" });
  });

  it("messages are kept by id; updates merge", () => {
    const s = run(
      { type: "message_new", message: { id: "m1", from_extension: "101", body: "PR is green", status: "unread" } },
      { type: "message_updated", message: { id: "m1", status: "read" } },
      { type: "missed_call_fallback", message: { id: "m3", body: "Call me back" } },
    );
    expect(s.messages.m1).toMatchObject({ body: "PR is green", status: "read" });
    expect(s.messages.m3).toMatchObject({ body: "Call me back" });
  });

  it("is pure: the old state is untouched", () => {
    const a = run({ type: "incoming_call", call: call("c1", "ringing") });
    const snapshot = JSON.stringify(a);
    reducePhone(a, frame({ type: "call_end", callId: "c1" }), ME);
    expect(JSON.stringify(a)).toBe(snapshot);
  });

  it("frames that change nothing return the same state object", () => {
    const a = run({ type: "incoming_call", call: call("c1", "ringing") });
    expect(reducePhone(a, frame({ type: "pong", time: 1 }), ME)).toBe(a);
    expect(reducePhone(a, frame({ type: "tts_chunk", callId: "c1", fromExtension: "101", messageId: "m", audioBase64: "AA" }), ME)).toBe(a);
  });
});
