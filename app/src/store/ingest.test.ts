/**
 * F08: event-in/state-out for every slice (ARCHITECTURE 5.1). The fixtures are Core's own
 * payloads (tests/vectors/events.json) and a cassette recorded from live jarvisd.
 */
import { describe, expect, it } from "vitest";
import ev from "../../tests/vectors/events.json";
import { readCassette } from "../../tests/fake-daemon/cassette";
import type { CoreEvent } from "../protocol/link/CoreLink";
import { createAppStore, emptyState, ingest, type AppState, type Input } from "./ingest";

const e = (x: { event: string; data: unknown }, at = 10_000): Input => ({ type: "event", event: x as CoreEvent, at });
const run = (inputs: Input[], s: AppState = emptyState()) => inputs.reduce(ingest, s);
const sessionEvent = (sid: string, seq: number | undefined, evBody: Record<string, unknown>, ts?: number): Input =>
  e({ event: "session.event", data: { session_id: sid, ...(seq === undefined ? {} : { seq }), ...(ts === undefined ? {} : { ts }), ev: evBody } });

describe("ingest is pure", () => {
  it("never mutates the state it was given and returns the same state for an event no slice takes", () => {
    const s = emptyState();
    const frozen = JSON.stringify(s);
    const next = ingest(s, e(ev.job_running));
    expect(JSON.stringify(s)).toBe(frozen);
    expect(next).not.toBe(s);
    expect(ingest(next, e({ event: "space.weather", data: {} }))).toBe(next);
  });
});

describe("sessions slice", () => {
  it("keeps messages once each by seq, tracks the turn, the tool and streaming text", () => {
    const s = run([
      sessionEvent("s1", 1, { kind: "message", role: "user", text: "hi" }, 100),
      sessionEvent("s1", 2, { kind: "turn_started" }, 110),
      sessionEvent("s1", undefined, { kind: "message_delta", text: "Hel" }),
      sessionEvent("s1", undefined, { kind: "message_delta", text: "lo" }),
      sessionEvent("s1", 3, { kind: "tool_call", call_id: "c1", name: "files.list", args: {}, label: "Files", status: "Looking at your files" }, 120),
    ]);
    const s1 = s.sessions.s1;
    expect(s1?.lastSeq).toBe(3);
    expect(s1?.messages).toEqual([{ seq: 1, role: "user", text: "hi", ts: 100 }]);
    expect(s1?.working).toBe(true);
    expect(s1?.streaming).toBe("Hello");
    expect(s1?.tool).toEqual({ name: "files.list", label: "Files", status: "Looking at your files" });
    expect(s1?.turnStartedAt).toBe(110);
    expect(s1?.lastEventAt).toBe(120);
    const done = run([
      sessionEvent("s1", 4, { kind: "tool_result", call_id: "c1", ok: true, output: "" }, 130),
      sessionEvent("s1", 5, { kind: "message", role: "assistant", text: "Hello", aside: true }, 140),
      sessionEvent("s1", 5, { kind: "message", role: "assistant", text: "Hello", aside: true }, 140),
      sessionEvent("s1", 6, { kind: "final" }, 150),
    ], s).sessions.s1;
    expect(done?.messages.map((m) => m.seq)).toEqual([1, 5]);
    expect(done?.messages[1]).toEqual({ seq: 5, role: "assistant", text: "Hello", aside: true, ts: 140 });
    expect(done).toMatchObject({ working: false, thinking: false, streaming: "", lastSeq: 6, finishedAt: 150 });
    expect(done?.tool).toBeUndefined();
  });

  it("an error ends the turn", () => {
    const s = run([sessionEvent("s", 1, { kind: "turn_started" }), sessionEvent("s", 2, { kind: "thinking", text: "hmm" }), sessionEvent("s", 3, { kind: "error", message: "boom" })]);
    expect(s.sessions.s).toMatchObject({ working: false, thinking: false, error: "boom" });
  });

  it("session.history seeds messages, the cursor and which bot the session belongs to", () => {
    const s = ingest(emptyState(), {
      type: "rpc",
      method: "session.history",
      params: { session_id: "s_exec" },
      result: {
        session: { id: "s_exec", standing_bot_id: "exec" },
        events: [{ seq: 1, ts: 5, ev: { kind: "message", role: "user", text: "yo" } }, { seq: 2, ts: 6, ev: { kind: "final" } }],
      },
      at: 1,
    });
    expect(s.sessionBots).toEqual({ s_exec: "exec" });
    expect(s.sessions.s_exec?.messages).toEqual([{ seq: 1, role: "user", text: "yo", ts: 5 }]);
    expect(s.sessions.s_exec?.lastSeq).toBe(2);
  });

  it("bots.list maps each bot's standing session", () => {
    const s = ingest(emptyState(), { type: "rpc", method: "bots.list", params: {}, result: { bots: [{ id: "exec", standing_session_id: "s_exec" }, { id: "mia", standing_session_id: "s_mia" }, { id: "x" }] }, at: 1 });
    expect(s.sessionBots).toEqual({ s_exec: "exec", s_mia: "mia" });
  });

  it("plays the recorded live turn: the user line and the answer, each once", () => {
    const frames = readCassette("api-chat-turn.json").frames.filter((f) => f.dir === "recv").map((f) => JSON.parse(f.text) as { event?: string; data?: unknown });
    const s = run(frames.filter((f) => f.event).map((f) => e(f as { event: string; data: unknown })));
    const sessions = Object.values(s.sessions);
    expect(sessions.length).toBeGreaterThan(0);
    for (const sess of sessions) expect(new Set(sess.messages.map((m) => m.seq)).size).toBe(sess.messages.length);
  });
});

describe("jobs slice", () => {
  it("keeps the latest job.changed per id and drops nothing that ended", () => {
    const s = run([e(ev.job_running), e(ev.job_queued), e(ev.job_needs_input), e(ev.job_done)]);
    expect(Object.keys(s.jobs).sort()).toEqual(["job_1", "job_2"]);
    expect(s.jobs.job_1).toMatchObject({ state: "done", active: false, result: "Moved 40 files" });
    expect(s.jobs.job_2?.state).toBe("queued");
  });

  it("jobs.list replaces what it lists", () => {
    const s = ingest(run([e(ev.job_running)]), { type: "rpc", method: "jobs.list", params: {}, result: { jobs: [ev.job_coding.data] }, at: 1 });
    expect(Object.keys(s.jobs).sort()).toEqual(["job_1", "job_3"]);
  });
});

describe("approvals and questions slices", () => {
  it("an approval waits until it is resolved", () => {
    const s = run([e(ev.approval_requested)]);
    expect(s.approvals.ap_1).toMatchObject({ approval_id: "ap_1", session_id: "s_exec", question: "Run rm -rf build?", risk: "high" });
    expect(run([e(ev.approval_resolved)], s).approvals).toEqual({});
  });

  it("approval.list seeds the pending ones", () => {
    const s = ingest(emptyState(), { type: "rpc", method: "approval.list", params: {}, result: { approvals: [ev.approval_requested.data] }, at: 1 });
    expect(Object.keys(s.approvals)).toEqual(["ap_1"]);
  });

  it("a question waits until it is resolved", () => {
    const s = run([e(ev.question_asked)]);
    expect(s.questions["q-1"]).toMatchObject({ question: "Which folder?", options: ["Downloads", "Desktop"], job_id: "job_1" });
    expect(run([e(ev.question_resolved)], s).questions).toEqual({});
  });
});

describe("calls slice", () => {
  it("follows a call from ringing to ended", () => {
    expect(run([e(ev.call_ringing)]).calls.c_1?.state).toBe("ringing");
    expect(run([e(ev.call_ringing), e(ev.call_active)]).calls.c_1?.state).toBe("active");
    expect(run([e(ev.call_ringing), e(ev.call_active), e(ev.call_ended)]).calls.c_1).toMatchObject({ state: "ended", outcome: "completed" });
  });
});

describe("security slice (X5)", () => {
  it("an authority mutation that needs approval waits, then lands on security.configuration_applied", () => {
    const pending = ingest(emptyState(), { type: "rpc", method: "settings.set", params: { patch: {} }, result: ev.authority_result, at: 1 });
    expect(pending.security.ap_sec).toEqual({ approval_id: "ap_sec", method: "settings.set", state: "awaiting", card: { title: "Turn on remote control" } });
    const applied = run([e(ev.security_applied)], pending);
    expect(applied.security.ap_sec).toMatchObject({ state: "applied" });
  });

  it("a refusal is kept with Core's error", () => {
    const pending = ingest(emptyState(), { type: "rpc", method: "mcp.enable", params: {}, result: { ...ev.authority_result, approval_id: "ap_sec2" }, at: 1 });
    expect(run([e(ev.security_refused)], pending).security.ap_sec2).toMatchObject({ state: "failed", error: "denied" });
  });

  it("an ordinary result is not an authority wait", () => {
    expect(ingest(emptyState(), { type: "rpc", method: "settings.set", params: {}, result: { applied: true }, at: 1 }).security).toEqual({});
  });
});

describe("the app store", () => {
  it("ingests link events and RPC results, and stops when disconnected", () => {
    const fns = new Set<(e: CoreEvent) => void>();
    const link = { onEvent: (fn: (e: CoreEvent) => void) => { fns.add(fn); return () => { fns.delete(fn); }; } };
    const store = createAppStore({ now: () => 42 });
    const off = store.getState().attach(link);
    for (const fn of fns) fn(ev.job_running as CoreEvent);
    expect(store.getState().data.jobs.job_1?.state).toBe("running");
    store.getState().applyResult("bots.list", {}, { bots: [{ id: "exec", standing_session_id: "s_exec" }] });
    expect(store.getState().data.sessionBots).toEqual({ s_exec: "exec" });
    off();
    expect(fns.size).toBe(0);
  });
});
