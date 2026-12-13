/**
 * F06: Core's events, typed (ARCHITECTURE 4.1 "Events are declared the same way in events.ts").
 * A frame the app does not know is never a crash: it comes back as unknown, for a NoticeCard.
 */
import { describe, expect, it } from "vitest";
import { BRAIN_EVENT_KINDS, eventNames, parseEvent } from "./events";

describe("Core events", () => {
  it("lists every NormalizedBrainEvent kind Core sends (core/src/Protocol.cpp kindToString)", () => {
    expect([...BRAIN_EVENT_KINDS].sort()).toEqual(
      ["approval", "attachment", "chat_card", "diff", "driving.state", "error", "final", "message", "message_delta",
        "thinking", "thread_started", "tool_call", "tool_result", "turn_started", "unknown", "usage", "widget_state"].sort(),
    );
  });

  it("declares the events F06 relies on", () => {
    expect(eventNames()).toEqual(expect.arrayContaining([
      "session.event", "session.replayed", "approval.requested", "approval.resolved", "question.asked", "question.resolved",
    ]));
  });

  it("parses a live session.event with its seq", () => {
    const p = parseEvent({ event: "session.event", data: { session_id: "s", seq: 4, ts: 9, ev: { kind: "message", role: "assistant", text: "hi" } } });
    expect(p.known).toBe(true);
    if (p.known && p.event === "session.event") {
      expect(p.data.seq).toBe(4);
      expect(p.data.ev.kind).toBe("message");
    }
  });

  it("keeps an ephemeral session.event (no seq) and a kind the app does not know yet", () => {
    expect(parseEvent({ event: "session.event", data: { session_id: "s", ev: { kind: "message_delta", text: "h" } } }).known).toBe(true);
    const odd = parseEvent({ event: "session.event", data: { session_id: "s", seq: 1, ev: { kind: "hologram" } } });
    expect(odd.known).toBe(true);
    expect(odd.known && odd.event === "session.event" && odd.unknownKind).toBe(true);
  });

  it("parses session.replayed with or without the link's count", () => {
    expect(parseEvent({ event: "session.replayed", data: { session_id: "s", last_seq: 3 } }).known).toBe(true);
    expect(parseEvent({ event: "session.replayed", data: { session_id: "s", last_seq: 3, count: 2 } }).known).toBe(true);
  });

  it("returns unknown, never throws, for an event it does not know or a frame of the wrong shape", () => {
    for (const e of [
      { event: "space.weather", data: {} },
      { event: "session.event", data: { ev: { kind: "message" } } },
      { event: "session.event", data: null },
      { event: "session.replayed", data: { session_id: 4 } },
    ]) {
      const p = parseEvent(e);
      expect(p.known).toBe(false);
      expect(p.event).toBe(e.event);
    }
  });
});
