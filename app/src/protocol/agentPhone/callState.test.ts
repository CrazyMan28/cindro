/** F13: the call state machine and the phone state reducer (ARCHITECTURE 4.6). */
import { describe, expect, it } from "vitest";
import {
  addMyLine,
  CALL_STATES,
  emptyPhone,
  isTerminal,
  liveCallIds,
  MAX_CALLS,
  MAX_MESSAGES,
  MAX_SCREENING,
  putMessages,
  reducePhone,
  syncCall,
  TERMINAL_STATES,
  type PhoneState,
} from "./callState";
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

  // Review #4: the old case modelled my own words echoed back, which the hub never sends (speech
  // to text goes to the other party). What it does send to the listener is transcript_final plus a
  // call_message with source "stt" for the same words: one line, from transcript_final.
  it("speech to text arrives twice (transcript_final and an stt call_message): one line", () => {
    const s = run(
      { type: "call_accept", call: call("c1", "active") },
      { type: "transcript_final", callId: "c1", fromExtension: "101", text: "hi" },
      { type: "call_message", callId: "c1", fromExtension: "101", toExtension: ME, content: "hi", source: "stt" },
    );
    expect(s.calls.c1?.lines).toEqual([{ from: "101", text: "hi", mine: false }]);
  });

  it("the same words said twice are two lines", () => {
    const s = run(
      { type: "call_accept", call: call("c1", "active") },
      { type: "transcript_final", callId: "c1", fromExtension: "101", text: "yes" },
      { type: "call_message", callId: "c1", fromExtension: "101", content: "yes", source: "stt" },
      { type: "transcript_final", callId: "c1", fromExtension: "101", text: "yes" },
      { type: "call_message", callId: "c1", fromExtension: "101", content: "yes", source: "stt" },
      { type: "call_message", callId: "c1", fromExtension: "101", content: "ok" },
      { type: "call_message", callId: "c1", fromExtension: "101", content: "ok" },
    );
    expect(s.calls.c1?.lines.map((l) => l.text)).toEqual(["yes", "yes", "ok", "ok"]);
  });

  it("my own words are added locally (the hub sends them only to the other side)", () => {
    const a = run({ type: "call_accept", call: call("c1", "active") });
    const b = addMyLine(a, "c1", ME, "check the build");
    expect(b.calls.c1?.lines).toEqual([{ from: ME, text: "check the build", mine: true }]);
    expect(addMyLine(b, "nope", ME, "x")).toBe(b);
    expect(addMyLine(b, "c1", ME, "   ")).toBe(b);
  });

  it("a frame that changes nothing about a call returns the same state object", () => {
    const a = run({ type: "call_accept", call: call("c1", "active") }, { type: "call_state", callId: "c1", state: "speaking" });
    expect(reducePhone(a, frame({ type: "call_state", callId: "c1", state: "speaking" }), ME)).toBe(a);
    expect(reducePhone(a, frame({ type: "call_state", callId: "c1", state: "speaking", call: call("c1", "speaking") }), ME)).toBe(a);
  });

  it("an error frame from the hub is the last error", () => {
    const a = run({ type: "error", message: "call cannot be accepted from state ended" });
    expect(a.lastError).toEqual({ message: "call cannot be accepted from state ended" });
    const b = reducePhone(a, frame({ type: "error", code: "unknown_event", message: "Unhandled event x" }), ME);
    expect(b.lastError).toEqual({ code: "unknown_event", message: "Unhandled event x" });
  });

  it("keeps at most MAX_CALLS calls, dropping the oldest ended ones first and never a live one", () => {
    let s = run({ type: "incoming_call", call: call("live", "ringing") });
    for (let i = 0; i < MAX_CALLS + 20; i++) {
      s = reducePhone(s, frame({ type: "dial_result", call: call(`c${String(i)}`, "ringing", ME, "101") }), ME);
      s = reducePhone(s, frame({ type: "call_end", callId: `c${String(i)}` }), ME);
    }
    expect(s.order).toHaveLength(MAX_CALLS);
    expect(Object.keys(s.calls)).toHaveLength(MAX_CALLS);
    expect(s.calls.live?.state).toBe("ringing");
    expect(s.incoming).toBe("live");
    expect(s.calls.c0).toBeUndefined();
    expect(s.calls[`c${String(MAX_CALLS + 19)}`]).toBeDefined();
  });

  it("keeps at most MAX_MESSAGES messages and MAX_SCREENING screening sessions, oldest dropped", () => {
    let s = emptyPhone();
    for (let i = 0; i < MAX_MESSAGES + 5; i++) s = reducePhone(s, frame({ type: "message_new", message: { id: `m${String(i)}`, body: "x" } }), ME);
    expect(Object.keys(s.messages)).toHaveLength(MAX_MESSAGES);
    expect(s.messages.m0).toBeUndefined();
    expect(s.messages[`m${String(MAX_MESSAGES + 4)}`]).toBeDefined();
    for (let i = 0; i < MAX_SCREENING + 5; i++) s = reducePhone(s, frame({ type: "screening_started", callId: `s${String(i)}`, seq: 0 }), ME);
    expect(Object.keys(s.screening)).toHaveLength(MAX_SCREENING);
    expect(s.screening.s0).toBeUndefined();
  });

  it("a repeated screening_started keeps the session's lines (review N5)", () => {
    const s = run(
      { type: "screening_started", callId: "c9", callSid: "CA1", callerNumber: "+15550100", seq: 0 },
      { type: "screening_update", callId: "c9", seq: 1, speaker: "caller", text: "Dentist here" },
      { type: "screening_started", callId: "c9", callSid: "CA1", callerNumber: "+15550100", seq: 0 },
    );
    expect(s.screening.c9?.lines.map((l) => l.text)).toEqual(["Dentist here"]);
    expect(s.screening.c9?.lastSeq).toBe(1);
  });

  it("listed messages merge in without events", () => {
    const s = putMessages(emptyPhone(), [{ id: "m1", body: "PR is green", status: "delivered" }, { id: "m2", body: "x" }]);
    expect(Object.keys(s.messages)).toEqual(["m1", "m2"]);
    const t = putMessages(s, [{ id: "m1", status: "read" }]);
    expect(t.messages.m1).toMatchObject({ body: "PR is green", status: "read" });
    expect(putMessages(t, [])).toBe(t);
  });

  it("after a gap, a live call syncs from the server's record: ended there ends it here, gone fails it", () => {
    const s = run(
      { type: "call_accept", call: call("a", "active") },
      { type: "incoming_call", call: call("b", "ringing") },
      { type: "dial_result", call: call("c", "ringing", ME, "102") },
      { type: "call_accept", call: call("d", "active") },
      { type: "call_end", callId: "d" },
    );
    expect(liveCallIds(s)).toEqual(["a", "b", "c"]);
    let t = syncCall(s, "a", call("a", "ended"), ME);
    expect(t.calls.a?.state).toBe("ended");
    t = syncCall(t, "b", call("b", "missed"), ME);
    expect(t.calls.b?.state).toBe("missed");
    t = syncCall(t, "c", undefined, ME);
    expect(t.calls.c?.state).toBe("failed");
    expect(t.active).toBeUndefined();
    expect(t.incoming).toBeUndefined();
    const same = syncCall(s, "a", call("a", "active"), ME);
    expect(same).toBe(s);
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
