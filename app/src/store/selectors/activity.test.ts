/**
 * F08: the one activity ladder (ARCHITECTURE 5.1, FEATURES P.activity-status-line):
 * needs-OK > call > coding event > worker step > start_job label > thinking > done,
 * with "Still working · m:ss" after 30 s of silence.
 */
import { describe, expect, it } from "vitest";
import ev from "../../../tests/vectors/events.json";
import { ms } from "../../design/motion";
import { emptyState, ingest, type AppState, type Input } from "../ingest";
import { formatActivity, makeActivitySelector, selectActivity, STILL_WORKING_MS } from "./activity";

const e = (x: { event: string; data: unknown }, at = 10_000): Input => ({ type: "event", event: x, at });
const se = (seq: number | undefined, body: Record<string, unknown>, ts: number): Input =>
  e({ event: "session.event", data: { session_id: "s_exec", ...(seq === undefined ? {} : { seq }), ts, ev: body } }, ts);
const bots: Input = { type: "rpc", method: "bots.list", params: {}, result: { bots: [{ id: "exec", standing_session_id: "s_exec" }, { id: "mia", standing_session_id: "s_mia" }] }, at: 0 };
const state = (...inputs: Input[]): AppState => [bots, ...inputs].reduce(ingest, emptyState());

describe("selectActivity ladder", () => {
  const T = 10_000;
  const rungs: [string, Input[], { kind: string; text?: string; title?: string; since?: number }][] = [
    ["nothing known is idle", [], { kind: "idle" }],
    ["a finished turn is done", [se(1, { kind: "turn_started" }, T), se(2, { kind: "final" }, T)], { kind: "done" }],
    ["a turn that is thinking", [se(1, { kind: "turn_started" }, T), se(2, { kind: "thinking", text: "hmm" }, T)], { kind: "thinking", text: "Thinking" }],
    ["a tool call is still thinking: Core sends no plain phrase for it", [se(1, { kind: "turn_started" }, T), se(2, { kind: "tool_call", call_id: "c", name: "files.list", args: {} }, T)], { kind: "thinking", text: "Thinking" }],
    ["a start_job call is starting, with the job's title", [se(1, { kind: "turn_started" }, T), se(2, { kind: "tool_call", call_id: "c", name: "start_job", args: { title: "Investigate the build" } }, T)], { kind: "starting", text: "Starting", title: "Investigate the build", since: T }],
    ["a queued job is starting, with its title", [e(ev.job_queued, T)], { kind: "starting", text: "Starting", title: "Book the dentist", since: T }],
    ["a running worker shows its step", [e(ev.job_queued, T), e(ev.job_running, T)], { kind: "step", text: "Sorting 40 files", since: T }],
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

  // Core's face counts asks with no session (security changes, installs:
  // ControlServerSecurityApproval.cpp registerAsk with no session) toward the exec bot
  // (ControlServer.cpp executiveFaceState).
  it("an approval with no session belongs to the exec bot", () => {
    const sec = { event: "approval.requested", data: { ...ev.approval_requested.data, approval_id: "ap_sec", session_id: "", kind: "security-configuration", question: "Confirm a change to Security & Permissions" } };
    const s = state(e(sec));
    expect(selectActivity(s, "exec", T + 1000)).toEqual({ kind: "needs_ok", text: "Confirm a change to Security & Permissions" });
    expect(selectActivity(s, "mia", T + 1000).kind).toBe("idle");
  });

  // A job's worker runs in its own session (job.worker_session_id); the bot is the job's chat's.
  it("an approval or question raised in a job's worker session is the job's bot's", () => {
    const ap = { event: "approval.requested", data: { ...ev.approval_requested.data, approval_id: "ap_w", session_id: "s_w1", question: "Delete 40 files?" } };
    expect(selectActivity(state(e(ev.job_running), e(ap)), "exec", T + 1000)).toEqual({ kind: "needs_ok", text: "Delete 40 files?" });
    const q = { event: "question.asked", data: { ...ev.question_asked.data, question_id: "q-w", session_id: "s_w1", question: "Which drive?" } };
    expect(selectActivity(state(e(ev.job_running), e(q)), "exec", T + 1000)).toEqual({ kind: "needs_ok", text: "Which drive?" });
    expect(selectActivity(state(e(ev.job_running), e(ap)), "mia", T + 1000).kind).toBe("idle");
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

  it("a silent worker step also turns into Still working, timed from when this app heard it start", () => {
    const s = state(e(ev.job_running, T));
    expect(selectActivity(s, "exec", T + STILL_WORKING_MS - 1).kind).toBe("step");
    expect(selectActivity(s, "exec", T + 95_000)).toMatchObject({ kind: "still_working", text: "Still working · 1:35", since: T });
  });

  it("a step update keeps the timer running from the step's start", () => {
    const later = { event: "job.changed", data: { ...ev.job_running.data, status: "Sorting 20 files" } };
    const s = state(e(ev.job_running, T), e(later, T + 20_000));
    expect(selectActivity(s, "exec", T + 40_000)).toMatchObject({ kind: "step", text: "Sorting 20 files", since: T });
    expect(formatActivity(selectActivity(s, "exec", T + 40_000), T + 40_000)).toBe("Sorting 20 files · 0:40");
  });

  it("Core's clock never decides silence: a Core 60 s behind still reads as fresh work", () => {
    const skewed: Input = { type: "event", event: { event: "session.event", data: { session_id: "s_exec", seq: 1, ts: 940_000, ev: { kind: "turn_started" } } }, at: 1_000_000 };
    expect(selectActivity(state(skewed), "exec", 1_001_000)).toMatchObject({ kind: "thinking", since: 1_000_000 });
  });

  it("formats the line with the time since the work started (DESIGN 10.5)", () => {
    const s = state(se(1, { kind: "turn_started" }, T), se(2, { kind: "tool_call", call_id: "c", name: "start_job", args: { title: "Investigate the build" } }, T));
    expect(formatActivity(selectActivity(s, "exec", T + 1_000), T + 1_000)).toBe("Starting · 0:01");
    expect(formatActivity({ kind: "idle", text: "" }, T)).toBe("");
    expect(formatActivity({ kind: "still_working", text: "Still working · 0:45", since: 0 }, 45_000)).toBe("Still working · 0:45");
  });

  it("needs-OK is never replaced by Still working", () => {
    // 59 s of silence, still inside the approval's 60 s life (created_at 5000, expires_at 65000).
    const s = state(e(ev.approval_requested, 5_000));
    expect(selectActivity(s, "exec", 64_000).kind).toBe("needs_ok");
  });

  // Core erases an expired ask without an event (ControlServer.cpp reapResolvedApprovals).
  // Its life is Core's expires_at - created_at, counted from when this app heard of it.
  it("an approval past its expiry no longer needs an OK", () => {
    const s = state(e(ev.job_running, 5_000), e(ev.approval_requested, 5_000));
    expect(selectActivity(s, "exec", 5_000 + 60_000).kind).toBe("needs_ok");
    expect(selectActivity(s, "exec", 5_000 + 60_001).kind).not.toBe("needs_ok");
  });

  it("a fresh approval.pending clears a needs-OK whose approval went away unannounced", () => {
    const s = state(e(ev.job_running, T), e(ev.approval_requested, T));
    const repaired = ingest(s, { type: "rpc", method: "approval.pending", params: {}, result: { approvals: [], daemon_fp: "fp" }, at: T });
    expect(selectActivity(repaired, "exec", T + 1000).kind).toBe("step");
  });

  it("a fresh jobs.list clears a needs-OK from a job that ended unannounced", () => {
    const s = state(e(ev.job_needs_input, T));
    const repaired = ingest(s, { type: "rpc", method: "jobs.list", params: {}, result: { jobs: [] }, at: T });
    expect(selectActivity(repaired, "exec", T + 1000).kind).toBe("idle");
  });
});

describe("the turn's end holds for doneHold, then the line goes idle", () => {
  const T = 10_000;
  const hold = ms("doneHold");

  it("Done shows for doneHold after a finished turn", () => {
    const s = state(se(1, { kind: "turn_started" }, T), se(2, { kind: "final" }, T));
    expect(selectActivity(s, "exec", T + hold - 1)).toEqual({ kind: "done", text: "Done" });
    expect(selectActivity(s, "exec", T + hold + 1).kind).toBe("idle");
  });

  // DESIGN 8.2: Stop resolves to "Stopped" on final{cancelled:true}, never "Done".
  it("a stopped turn reads Stopped, never Done, for the same hold", () => {
    const s = state(se(1, { kind: "turn_started" }, T), se(2, { kind: "final", cancelled: true }, T));
    expect(selectActivity(s, "exec", T + 1)).toEqual({ kind: "stopped", text: "Stopped" });
    expect(selectActivity(s, "exec", T + hold + 1).kind).toBe("idle");
  });

  it("a turn that failed is never Done", () => {
    const s = state(se(1, { kind: "turn_started" }, T), se(2, { kind: "error", message: "boom" }, T), se(3, { kind: "final" }, T));
    expect(selectActivity(s, "exec", T + 1).kind).not.toBe("done");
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
