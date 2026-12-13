/**
 * F08: the one activity ladder (ARCHITECTURE 5.1, FEATURES P.activity-status-line):
 * needs-OK > call > coding event > worker step > start_job label > thinking > done,
 * with "Still working · m:ss" after 30 s of silence.
 */
import { describe, expect, it } from "vitest";
import ev from "../../../tests/vectors/events.json";
import type { CoreEvent } from "../../protocol/link/CoreLink";
import { emptyState, ingest, type AppState, type Input } from "../ingest";
import { makeActivitySelector, selectActivity, STILL_WORKING_MS } from "./activity";

const e = (x: { event: string; data: unknown }, at = 10_000): Input => ({ type: "event", event: x as CoreEvent, at });
const se = (seq: number | undefined, body: Record<string, unknown>, ts: number): Input =>
  e({ event: "session.event", data: { session_id: "s_exec", ...(seq === undefined ? {} : { seq }), ts, ev: body } }, ts);
const bots: Input = { type: "rpc", method: "bots.list", params: {}, result: { bots: [{ id: "exec", standing_session_id: "s_exec" }, { id: "mia", standing_session_id: "s_mia" }] }, at: 0 };
const state = (...inputs: Input[]): AppState => [bots, ...inputs].reduce(ingest, emptyState());

describe("selectActivity ladder", () => {
  const T = 10_000;
  const rungs: [string, Input[], { kind: string; text?: string }][] = [
    ["nothing known is idle", [], { kind: "idle" }],
    ["a finished turn is done", [se(1, { kind: "turn_started" }, T), se(2, { kind: "final" }, T)], { kind: "done" }],
    ["a turn that is thinking", [se(1, { kind: "turn_started" }, T), se(2, { kind: "thinking", text: "hmm" }, T)], { kind: "thinking", text: "Thinking" }],
    ["a tool call shows its plain status", [se(1, { kind: "turn_started" }, T), se(2, { kind: "tool_call", name: "files.list", status: "Looking at your files" }, T)], { kind: "thinking", text: "Looking at your files" }],
    ["a queued job shows its title", [e(ev.job_queued, T)], { kind: "starting", text: "Book the dentist" }],
    ["a running worker shows its step", [e(ev.job_queued, T), e(ev.job_running, T)], { kind: "step", text: "Sorting 40 files" }],
    ["a coding job beats a worker step", [e(ev.job_running, T), e(ev.job_coding, T)], { kind: "coding", text: "Editing auth.ts" }],
    ["a call beats work", [e(ev.job_coding, T), e(ev.call_active, T)], { kind: "call" }],
    ["a ringing call counts", [e(ev.call_ringing, T)], { kind: "call" }],
    ["an ended call does not", [e(ev.call_ringing, T), e(ev.call_ended, T)], { kind: "idle" }],
    ["a pending approval beats everything", [e(ev.call_active, T), e(ev.job_coding, T), e(ev.approval_requested, T)], { kind: "needs_ok", text: "Run rm -rf build?" }],
    ["an open question needs an OK", [e(ev.job_running, T), e(ev.question_asked, T)], { kind: "needs_ok", text: "Which folder?" }],
    ["a job waiting for input needs an OK", [e(ev.job_needs_input, T)], { kind: "needs_ok", text: "Delete the old installers?" }],
    ["a resolved approval lets the ladder fall back", [e(ev.job_running, T), e(ev.approval_requested, T), e(ev.approval_resolved, T)], { kind: "step" }],
  ];
  it.each(rungs)("%s", (_name, inputs, want) => {
    expect(selectActivity(state(...inputs), "exec", T + 1000)).toMatchObject(want);
  });

  it("another bot's work is not this bot's", () => {
    const s = state(e(ev.approval_requested), e(ev.job_coding));
    expect(selectActivity(s, "mia", 11_000)).toEqual({ kind: "idle", text: "" });
  });

  it("after 30 s of silence a working turn says Still working with the elapsed time", () => {
    const s = state(se(1, { kind: "turn_started" }, 1_000), se(2, { kind: "thinking", text: "…" }, 2_000));
    expect(selectActivity(s, "exec", 2_000 + STILL_WORKING_MS - 1).kind).toBe("thinking");
    expect(selectActivity(s, "exec", 46_000)).toEqual({ kind: "still_working", text: "Still working · 0:45", since: 1_000 });
  });

  it("a silent worker step also turns into Still working, timed from its start", () => {
    const s = state(e(ev.job_running));
    expect(selectActivity(s, "exec", 1_000 + 31_000).kind).toBe("step");
    expect(selectActivity(s, "exec", 950 + 95_000)).toMatchObject({ kind: "still_working", text: "Still working · 1:35" });
  });

  it("needs-OK is never replaced by Still working", () => {
    const s = state(e(ev.approval_requested, 5_000));
    expect(selectActivity(s, "exec", 500_000).kind).toBe("needs_ok");
  });
});

describe("memoised per bot", () => {
  it("returns the same object for the same state, bot and second", () => {
    const select = makeActivitySelector();
    const s = state(e(ev.job_running));
    const a = select(s, "exec", 12_000);
    expect(select(s, "exec", 12_400)).toBe(a);
    expect(select(s, "mia", 12_000)).not.toBe(a);
    expect(select(s, "exec", 12_000)).toBe(a);
    expect(select(ingest(s, e(ev.job_done)), "exec", 12_000)).not.toBe(a);
  });
});
