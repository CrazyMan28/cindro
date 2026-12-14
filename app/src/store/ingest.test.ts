/**
 * F08: event-in/state-out for every slice (ARCHITECTURE 5.1). The fixtures are Core's own
 * payloads (tests/vectors/events.json) and a cassette recorded from live jarvisd.
 */
import { describe, expect, it } from "vitest";
import ev from "../../tests/vectors/events.json";
import { readCassette } from "../../tests/fake-daemon/cassette";
import type { CoreEvent } from "../protocol/link/CoreLink";
import { createAppStore, emptyState, ingest, KEEP, type AppState, type Input } from "./ingest";
import { selectSecurity } from "./selectors/security";

const e = (x: { event: string; data: unknown }, at = 10_000): Input => ({ type: "event", event: x, at });
const run = (inputs: Input[], s: AppState = emptyState()) => inputs.reduce(ingest, s);
const rpc = (method: string, params: unknown, result: unknown, at = 20_000): Input => ({ type: "rpc", method, params, result, at });
const sessionEvent = (sid: string, seq: number | undefined, evBody: Record<string, unknown>, ts?: number, at?: number): Input =>
  e({ event: "session.event", data: { session_id: sid, ...(seq === undefined ? {} : { seq }), ...(ts === undefined ? {} : { ts }), ev: evBody } }, at);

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
  // Times that drive liveness are this app's receipt times (`at`); Core's ts is kept on
  // messages for display only, so a skewed Core clock cannot fake silence.
  it("keeps messages once each by seq, tracks the turn, the tool and streaming text", () => {
    const s = run([
      sessionEvent("s1", 1, { kind: "message", role: "user", text: "hi" }, 100, 5_100),
      sessionEvent("s1", 2, { kind: "turn_started" }, 110, 5_110),
      sessionEvent("s1", undefined, { kind: "message_delta", text: "Hel" }, undefined, 5_111),
      sessionEvent("s1", undefined, { kind: "message_delta", text: "lo" }, undefined, 5_112),
      sessionEvent("s1", 3, { kind: "tool_call", call_id: "c1", name: "files.list", args: {} }, 120, 5_120),
    ]);
    const s1 = s.sessions.s1;
    expect(s1?.lastSeq).toBe(3);
    expect(s1?.messages).toEqual([{ seq: 1, role: "user", text: "hi", ts: 100 }]);
    expect(s1?.working).toBe(true);
    expect(s1?.streaming).toBe("Hello");
    expect(s1?.tool).toEqual({ name: "files.list", since: 5_120 });
    expect(s1?.turnStartedAt).toBe(5_110);
    expect(s1?.lastEventAt).toBe(5_120);
    const done = run([
      sessionEvent("s1", 4, { kind: "tool_result", call_id: "c1", ok: true, output: "" }, 130, 5_130),
      sessionEvent("s1", 5, { kind: "message", role: "assistant", text: "Hello", aside: true }, 140, 5_140),
      sessionEvent("s1", 5, { kind: "message", role: "assistant", text: "Hello", aside: true }, 140, 5_141),
      sessionEvent("s1", 6, { kind: "final" }, 150, 5_150),
    ], s).sessions.s1;
    expect(done?.messages.map((m) => m.seq)).toEqual([1, 5]);
    expect(done?.messages[1]).toEqual({ seq: 5, role: "assistant", text: "Hello", aside: true, ts: 140 });
    expect(done).toMatchObject({ working: false, thinking: false, streaming: "", lastSeq: 6, finishedAt: 5_150 });
    expect(done?.tool).toBeUndefined();
  });

  // Core's tool_call carries call_id, name, args and server only (core/src/Protocol.cpp toolCall).
  it("a start_job tool call keeps the title the bot gave the job", () => {
    const s = run([sessionEvent("s", 1, { kind: "turn_started" }, 1, 7_000), sessionEvent("s", 2, { kind: "tool_call", call_id: "c", name: "start_job", args: { title: "Investigate the build", instructions: "…" } }, 2, 7_010)]);
    expect(s.sessions.s?.tool).toEqual({ name: "start_job", since: 7_010, title: "Investigate the build" });
  });

  // Stop publishes final{cancelled:true} (ControlServer.cpp cancelSession): that turn stopped.
  it("a cancelled final is a stop, not a finish", () => {
    const s = run([sessionEvent("s", 1, { kind: "turn_started" }, 1, 100), sessionEvent("s", 2, { kind: "final", cancelled: true }, 2, 200)]);
    expect(s.sessions.s).toMatchObject({ working: false, stoppedAt: 200 });
    expect(s.sessions.s?.finishedAt).toBeUndefined();
  });

  it("a turn that had an error is not finished by its final", () => {
    const s = run([sessionEvent("s", 1, { kind: "turn_started" }, 1, 100), sessionEvent("s", 2, { kind: "error", message: "boom" }, 2, 200), sessionEvent("s", 3, { kind: "final" }, 3, 300)]);
    expect(s.sessions.s?.error).toBe("boom");
    expect(s.sessions.s?.finishedAt).toBeUndefined();
  });

  it("the next turn clears the last turn's stop", () => {
    const s = run([sessionEvent("s", 1, { kind: "final", cancelled: true }, 1, 100), sessionEvent("s", 2, { kind: "turn_started" }, 2, 200)]);
    expect(s.sessions.s?.stoppedAt).toBeUndefined();
  });

  it("a history's final is not a fresh finish: opening an old chat shows no Done", () => {
    const s = ingest(emptyState(), rpc("session.history", { session_id: "s" }, { session: { id: "s", state: "idle" }, events: [{ seq: 0, ts: 1, ev: { kind: "turn_started" } }, { seq: 1, ts: 2, ev: { kind: "final" } }, { seq: 2, ts: 3, ev: { kind: "turn_started" } }, { seq: 3, ts: 4, ev: { kind: "final", cancelled: true } }] }));
    expect(s.sessions.s?.finishedAt).toBeUndefined();
    expect(s.sessions.s?.stoppedAt).toBeUndefined();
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

  const history = (events: { seq: number; ts?: number; ev: Record<string, unknown> }[], session: Record<string, unknown> = {}, extra: Record<string, unknown> = {}): Input =>
    rpc("session.history", { session_id: "s" }, { session: { id: "s", ...session }, events: events.map((r) => ({ ts: 1, ...r })), ...extra });

  // Core's session row says whether a turn runs (SessionStore state: running while a turn runs,
  // then idle / error / waiting_action). A daemon that died mid-turn leaves no final in history.
  it("a history that ends mid-turn is not working when Core says the session is not running", () => {
    const rows = [{ seq: 0, ev: { kind: "turn_started" } }, { seq: 1, ev: { kind: "thinking", text: "hm" } }];
    const idle = ingest(emptyState(), history(rows, { state: "idle" })).sessions.s;
    expect(idle).toMatchObject({ working: false, thinking: false, lastSeq: 1 });
    const running = ingest(emptyState(), history(rows, { state: "running" })).sessions.s;
    expect(running).toMatchObject({ working: true, thinking: true });
  });

  it("Core's idle state does not end a live turn the history has not seen yet", () => {
    const live = run([sessionEvent("s", 8, { kind: "turn_started" }, 100)]);
    const merged = ingest(live, history([{ seq: 7, ev: { kind: "final" } }], { state: "idle" })).sessions.s;
    expect(merged).toMatchObject({ working: true, lastSeq: 8 });
  });

  it("a history page newer than live replays its rows on top of the live turn", () => {
    const live = run([
      sessionEvent("s", 5, { kind: "turn_started" }, 1000),
      sessionEvent("s", 6, { kind: "tool_call", call_id: "c", name: "files.list", args: {} }, 1100),
    ]);
    const before = live.sessions.s;
    const merged = ingest(live, history([{ seq: 7, ts: 1200, ev: { kind: "message", role: "assistant", text: "partial" } }], { state: "running" }, { last_seq: 7 })).sessions.s;
    expect(merged).toMatchObject({ working: true, lastSeq: 7, turnStartedAt: before?.turnStartedAt });
    expect(merged?.tool?.name).toBe("files.list");
    expect(merged?.messages.map((m) => m.text)).toEqual(["partial"]);
  });

  it("a live error survives a history page", () => {
    const live = run([sessionEvent("s", 2, { kind: "turn_started" }, 10), sessionEvent("s", 3, { kind: "error", message: "boom" }, 20)]);
    const merged = ingest(live, history([{ seq: 1, ev: { kind: "message", role: "user", text: "go" } }], { state: "error" })).sessions.s;
    expect(merged?.error).toBe("boom");
    expect(merged?.messages.map((m) => m.text)).toEqual(["go"]);
  });

  // A compact history caps long fields (capField), so the live copy of a row is the better one.
  it("on a duplicate seq the live copy wins over the history copy", () => {
    const live = run([sessionEvent("s", 3, { kind: "message", role: "assistant", text: "FULL LONG ANSWER" }, 10)]);
    const merged = ingest(live, history([{ seq: 3, ev: { kind: "message", role: "assistant", text: "FULL", truncated: true } }], { state: "idle" })).sessions.s;
    expect(merged?.messages.map((m) => m.text)).toEqual(["FULL LONG ANSWER"]);
  });

  it("older history rows slot in by seq and unsequenced messages keep their place", () => {
    const live = run([
      sessionEvent("s", 5, { kind: "message", role: "user", text: "five" }, 10),
      sessionEvent("s", undefined, { kind: "message", role: "system", text: "local" }),
      sessionEvent("s", 9, { kind: "message", role: "assistant", text: "nine" }, 20),
    ]);
    const merged = ingest(live, history([1, 5, 7, 9].map((seq) => ({ seq, ev: { kind: "message", role: "user", text: `h${String(seq)}` } })), { state: "idle" })).sessions.s;
    expect(merged?.messages.map((m) => m.text)).toEqual(["h1", "five", "local", "h7", "nine"]);
    expect(merged?.lastSeq).toBe(9);
  });

  it("bots.list maps each bot's standing session", () => {
    const s = ingest(emptyState(), { type: "rpc", method: "bots.list", params: {}, result: { bots: [{ id: "exec", standing_session_id: "s_exec" }, { id: "mia", standing_session_id: "s_mia" }, { id: "x" }] }, at: 1 });
    expect(s.sessionBots).toEqual({ s_exec: "exec", s_mia: "mia" });
  });

  it("bots.list gives asks with no chat (session_id \"\") to the executive", () => {
    const s = ingest(emptyState(), { type: "rpc", method: "bots.list", params: {}, result: { bots: [{ id: "boss", kind: "executive", standing_session_id: "s_boss" }, { id: "mia", standing_session_id: "s_mia" }] }, at: 1 });
    expect(s.sessionBots).toEqual({ s_boss: "boss", s_mia: "mia", "": "boss" });
  });

  it("counts seq 0: Core numbers a session's events from 0", () => {
    const s = run([sessionEvent("s", 0, { kind: "message", role: "user", text: "first" }, 1)]);
    expect(s.sessions.s?.messages.map((m) => m.text)).toEqual(["first"]);
    expect(s.sessions.s?.lastSeq).toBe(0);
    expect(run([sessionEvent("s", 0, { kind: "message", role: "user", text: "first" }, 1)], s)).toBe(s);
  });

  it("plays the recorded live turn: every RPC result and event, the user line and the answer once each", () => {
    const frames = readCassette("api-chat-turn.json").frames;
    const sent = new Map<number, { method: string; params: unknown }>();
    for (const f of frames) {
      const m = JSON.parse(f.text) as { id?: number; method?: string; params?: unknown };
      if (f.dir === "send" && typeof m.id === "number" && m.method) sent.set(m.id, { method: m.method, params: m.params });
    }
    const inputs: Input[] = [];
    for (const f of frames.filter((x) => x.dir === "recv")) {
      const m = JSON.parse(f.text) as { id?: number; ok?: boolean; result?: unknown; event?: string; data?: unknown };
      if (m.event) inputs.push(e({ event: m.event, data: m.data }));
      else if (typeof m.id === "number" && m.ok) {
        const req = sent.get(m.id);
        if (req) inputs.push({ type: "rpc", method: req.method, params: req.params, result: m.result, at: 1 });
      }
    }
    const once = run(inputs);
    const twice = run(inputs, once);
    const sessions = Object.values(twice.sessions);
    expect(sessions).toHaveLength(1);
    const msgs = sessions[0]?.messages ?? [];
    expect(msgs.filter((m) => m.role === "user").map((m) => m.text)).toEqual(["CASSETTE_HELLO, say hi"]);
    expect(msgs.filter((m) => m.role === "assistant")).toHaveLength(1);
    expect(new Set(msgs.map((m) => m.seq)).size).toBe(msgs.length);
    expect(sessions[0]?.working).toBe(false);
  });
});

describe("sessions slice: the thread's rows (S04)", () => {
  it("keeps every sequenced event once, in seq order, from live events and history pages", () => {
    const s = run([
      sessionEvent("s1", 5, { kind: "message", role: "assistant", text: "live" }, 500),
      sessionEvent("s1", 5, { kind: "message", role: "assistant", text: "live" }, 500),
      sessionEvent("s1", undefined, { kind: "message_delta", text: "x" }),
      rpc("session.history", { session_id: "s1", limit: 60 }, {
        session: { id: "s1", state: "idle" },
        events: [
          { seq: 3, ts: 300, ev: { kind: "message", role: "user", text: "old" } },
          { seq: 4, ts: 400, ev: { kind: "thinking", text: "hm" } },
          { seq: 5, ts: 500, ev: { kind: "message", role: "assistant", text: "live" } },
        ],
        last_seq: 5,
      }),
    ]);
    expect(s.sessions.s1?.rows.map((r) => r.seq)).toEqual([3, 4, 5]);
    expect(s.sessions.s1?.rows[1]).toEqual({ seq: 4, ts: 400, ev: { kind: "thinking", text: "hm" } });
    expect(s.sessions.s1?.oldestSeq).toBe(3);
  });

  it("says there is more to load only when the last page came back full", () => {
    const page = (n: number, from: number) => Array.from({ length: n }, (_, i) => ({ seq: from + i, ts: 1, ev: { kind: "message", role: "user", text: String(i) } }));
    const full = run([rpc("session.history", { session_id: "s1", limit: 60 }, { session: { id: "s1" }, events: page(60, 100), last_seq: 159 })]);
    expect(full.sessions.s1?.hasOlder).toBe(true);
    const more = run([rpc("session.history", { session_id: "s1", limit: 60, before_seq: 100 }, { session: { id: "s1" }, events: page(10, 90), last_seq: 159 })], full);
    expect(more.sessions.s1?.hasOlder).toBe(false);
    expect(more.sessions.s1?.oldestSeq).toBe(90);
    expect(more.sessions.s1?.rows).toHaveLength(70);
  });

  it("a late row a replay fills in (below the cursor, not held) joins the thread without replaying the turn", () => {
    const s = run([
      sessionEvent("s1", 3, { kind: "message", role: "user", text: "go" }, 300),
      sessionEvent("s1", 5, { kind: "final" }, 500),
      // Replayed after a gap: 4 was never seen, 5 was.
      sessionEvent("s1", 4, { kind: "message", role: "assistant", text: "the missing reply" }, 400),
      sessionEvent("s1", 5, { kind: "final" }, 500),
    ]);
    const v = s.sessions.s1;
    expect(v?.rows.map((r) => r.seq)).toEqual([3, 4, 5]);
    expect(v?.messages.map((m) => m.text)).toEqual(["go", "the missing reply"]);
    expect(v?.lastSeq).toBe(5);
    expect(v?.working).toBe(false);
  });

  it("trusts Core's has_more over the page's length", () => {
    const page = (n: number, from: number) => Array.from({ length: n }, (_, i) => ({ seq: from + i, ts: 1, ev: { kind: "message", role: "user", text: String(i) } }));
    // A full first page that starts at seq 0: nothing is older.
    const all = run([rpc("session.history", { session_id: "s1", limit: 60 }, { session: { id: "s1" }, events: page(60, 0), has_more: false, oldest_seq: 0, last_seq: 59 })]);
    expect(all.sessions.s1?.hasOlder).toBe(false);
    // A short page (Core folded thinking runs) that still has more before it.
    const short = run([rpc("session.history", { session_id: "s1", limit: 60 }, { session: { id: "s1" }, events: page(30, 100), has_more: true, oldest_seq: 100, last_seq: 160 })]);
    expect(short.sessions.s1?.hasOlder).toBe(true);
  });

  it("says whether there is more from the first page even when older rows were already held", () => {
    // A resume replay brought rows 5..7 before the first page (90..149) landed.
    const s = run([
      sessionEvent("s1", 5, { kind: "message", role: "user", text: "replayed" }, 50),
      rpc("session.history", { session_id: "s1", limit: 60 }, {
        session: { id: "s1" },
        events: Array.from({ length: 60 }, (_, i) => ({ seq: 90 + i, ts: 1, ev: { kind: "message", role: "user", text: String(i) } })),
        has_more: true,
        last_seq: 149,
      }),
    ]);
    expect(s.sessions.s1?.hasOlder).toBe(true);
  });

  it("drops held thinking chunks a compact page folded into one row, so the text is not doubled", () => {
    const s = run([
      sessionEvent("s1", 10, { kind: "thinking", text: "Let me " }, 100),
      sessionEvent("s1", 11, { kind: "thinking", text: "look at " }, 110),
      sessionEvent("s1", 12, { kind: "thinking", text: "the logs" }, 120),
      rpc("session.history", { session_id: "s1", limit: 60 }, {
        session: { id: "s1", state: "idle" },
        events: [
          { seq: 9, ts: 90, ev: { kind: "turn_started" } },
          { seq: 10, ts: 100, ev: { kind: "thinking", text: "Let me look at the logs" } },
          { seq: 13, ts: 130, ev: { kind: "message", role: "assistant", text: "Found it" } },
        ],
        last_seq: 13,
      }),
    ]);
    const rows = s.sessions.s1?.rows ?? [];
    expect(rows.map((r) => r.seq)).toEqual([9, 10, 13]);
    expect(rows[1]?.ev.text).toBe("Let me look at the logs");
  });

  it("keeps when this app heard each live row, for live counters on one clock", () => {
    const s = run([
      sessionEvent("s1", 1, { kind: "thinking", text: "hm" }, 999_999, 5_000),
      rpc("session.history", { session_id: "s1" }, { session: { id: "s1" }, events: [{ seq: 0, ts: 10, ev: { kind: "turn_started" } }], last_seq: 1 }),
    ]);
    expect(s.sessions.s1?.rows).toEqual([
      { seq: 0, ts: 10, ev: { kind: "turn_started" } },
      { seq: 1, ts: 999_999, at: 5_000, ev: { kind: "thinking", text: "hm" } },
    ]);
  });

  it("freezes the turn as Stopping… once Core accepts session.cancel, until the turn ends", () => {
    const running = run([sessionEvent("s1", 1, { kind: "turn_started" })]);
    const stopping = run([rpc("session.cancel", { session_id: "s1" }, {})], running);
    expect(stopping.sessions.s1?.stopping).toBe(true);
    const ended = run([sessionEvent("s1", 2, { kind: "final", cancelled: true })], stopping);
    expect(ended.sessions.s1?.stopping).toBeUndefined();
    // Nothing running: an accepted cancel freezes nothing.
    expect(run([rpc("session.cancel", { session_id: "s2" }, {})]).sessions.s2).toBeUndefined();
  });

  it("keeps the text that was streaming when a turn is stopped, under the stop's seq", () => {
    const s = run([
      sessionEvent("s1", 1, { kind: "turn_started" }),
      sessionEvent("s1", undefined, { kind: "message_delta", text: "Here are the " }),
      sessionEvent("s1", undefined, { kind: "message_delta", text: "release notes" }),
      sessionEvent("s1", 2, { kind: "final", cancelled: true }),
    ]);
    expect(s.sessions.s1?.streaming).toBe("");
    expect(s.sessions.s1?.partials).toEqual({ 2: "Here are the release notes" });
  });

  it("keeps the session's model and state from history for the model chip", () => {
    const s = run([rpc("session.history", { session_id: "s1" }, { session: { id: "s1", model: "m-2", brain: "api", state: "idle" }, events: [] })]);
    expect(s.sessions.s1?.model).toBe("m-2");
  });
});

describe("jobs slice", () => {
  it("a job's work is timed from when this app heard it start, kept across status updates", () => {
    const s = run([e(ev.job_queued, 1_000), e({ event: "job.changed", data: { ...ev.job_queued.data, state: "running", status: "Calling" } }, 2_000), e({ event: "job.changed", data: { ...ev.job_queued.data, state: "running", status: "On hold" } }, 3_000)]);
    expect(s.jobs.job_2).toMatchObject({ since: 2_000, seenAt: 3_000, status: "On hold" });
  });

  it("keeps the latest job.changed per id and drops nothing that ended", () => {
    const s = run([e(ev.job_running), e(ev.job_queued), e(ev.job_needs_input), e(ev.job_done)]);
    expect(Object.keys(s.jobs).sort()).toEqual(["job_1", "job_2"]);
    expect(s.jobs.job_1).toMatchObject({ state: "done", active: false, result: "Moved 40 files" });
    expect(s.jobs.job_2?.state).toBe("queued");
  });

  // Core's jobs.list with no session_id is exactly activeJobs() (ControlServerJobs.cpp), so an
  // active job it leaves out ended while this app was not listening.
  it("jobs.list with no session lists every active job: an active job it leaves out is stale", () => {
    const s = ingest(run([e(ev.job_running)]), rpc("jobs.list", {}, { jobs: [ev.job_coding.data] }));
    expect(Object.keys(s.jobs).sort()).toEqual(["job_3"]);
  });

  it("jobs.list with no session keeps the ended jobs it does not cover", () => {
    const s = ingest(run([e(ev.job_running), e(ev.job_done)]), rpc("jobs.list", {}, { jobs: [] }));
    expect(s.jobs.job_1?.state).toBe("done");
  });

  it("a session's jobs.list replaces only that session's jobs", () => {
    const other = { event: "job.changed", data: { ...ev.job_queued.data, id: "job_9", session_id: "s_mia" } };
    const s = ingest(run([e(ev.job_running), e(other)]), rpc("jobs.list", { session_id: "s_exec" }, { jobs: [] }));
    expect(Object.keys(s.jobs)).toEqual(["job_9"]);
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

  // approval.list covers ask/plan/install only; approval.pending covers every kind and leaves
  // out expired ones (ControlServer.cpp pendingApprovalsForDevices). Core erases expired asks
  // without an event, so only approval.pending can repair the slice.
  it("approval.list only adds: it does not cover every kind", () => {
    const s = ingest(run([e(ev.approval_requested)]), rpc("approval.list", {}, { approvals: [] }));
    expect(Object.keys(s.approvals)).toEqual(["ap_1"]);
  });

  it("approval.pending replaces the approvals", () => {
    const other = { ...ev.approval_requested.data, approval_id: "ap_2", question: "Send it?" };
    const s = ingest(run([e(ev.approval_requested)]), rpc("approval.pending", {}, { approvals: [other], daemon_fp: "fp" }));
    expect(Object.keys(s.approvals)).toEqual(["ap_2"]);
    expect(s.approvals.ap_2).toMatchObject({ question: "Send it?", approval_kind: "ask" });
  });

  it("question.list replaces the questions; a session's list replaces only that session's", () => {
    const mia = { event: "question.asked", data: { ...ev.question_asked.data, question_id: "q-2", session_id: "s_mia" } };
    const both = run([e(ev.question_asked), e(mia)]);
    expect(Object.keys(ingest(both, rpc("question.list", {}, { questions: [] })).questions)).toEqual([]);
    expect(Object.keys(ingest(both, rpc("question.list", { session_id: "s_exec" }, { questions: [] })).questions)).toEqual(["q-2"]);
    const fresh = ingest(both, rpc("question.list", {}, { questions: [ev.question_asked.data] }));
    expect(Object.keys(fresh.questions)).toEqual(["q-1"]);
  });

  it("a question waits until it is resolved", () => {
    const s = run([e(ev.question_asked)]);
    expect(s.questions["q-1"]).toMatchObject({ question: "Which folder?", options: ["Downloads", "Desktop"], job_id: "job_1" });
    expect(run([e(ev.question_resolved)], s).questions).toEqual({});
  });
});

describe("calls slice", () => {
  // Core keeps live calls in memory (m_phoneCalls): a restart drops them with no event.
  it("phone.calls.list's live calls replace the calls that are not over", () => {
    const s = ingest(run([e(ev.call_ringing)]), rpc("phone.calls.list", {}, { live: [], recent: [], bots: [], reachable: true }));
    expect(s.calls.c_1).toBeUndefined();
    const again = ingest(emptyState(), rpc("phone.calls.list", {}, { live: [ev.call_active.data], recent: [], bots: [], reachable: true }));
    expect(again.calls.c_1?.state).toBe("active");
  });

  it("follows a call from ringing to ended", () => {
    expect(run([e(ev.call_ringing)]).calls.c_1?.state).toBe("ringing");
    expect(run([e(ev.call_ringing), e(ev.call_active)]).calls.c_1?.state).toBe("active");
    expect(run([e(ev.call_ringing), e(ev.call_active), e(ev.call_ended)]).calls.c_1).toMatchObject({ state: "ended", outcome: "completed" });
  });
});

describe("security slice (X5)", () => {
  it("an authority mutation that needs approval waits, then lands on security.configuration_applied", () => {
    const pending = ingest(emptyState(), { type: "rpc", method: "settings.set", params: { patch: {} }, result: ev.authority_result, at: 1 });
    expect(pending.security.ap_sec).toEqual({ approval_id: "ap_sec", method: "settings.set", state: "awaiting", card: { title: "Turn on remote control" }, params: { patch: {} }, startedAt: 1 });
    const applied = run([e(ev.security_applied)], pending);
    expect(applied.security.ap_sec).toMatchObject({ state: "applied" });
  });

  it("an apply that Core refuses is kept with Core's error", () => {
    const pending = ingest(emptyState(), { type: "rpc", method: "mcp.enable", params: {}, result: { ...ev.authority_result, approval_id: "ap_sec2" }, at: 1 });
    expect(run([e(ev.security_refused)], pending).security.ap_sec2).toMatchObject({ state: "failed", error: "denied" });
  });

  it("an ordinary result is not an authority wait", () => {
    expect(ingest(emptyState(), { type: "rpc", method: "settings.set", params: {}, result: { applied: true }, at: 1 }).security).toEqual({});
  });

  // Only the host security path answers state:"awaiting_authorization"
  // (ControlServerSecurityApproval.cpp). Install approvals (needsInstallApproval) and workspace
  // approvals also say needs_approval, but never get security.configuration_applied.
  it("an install or workspace approval is not an authority wait", () => {
    expect(ingest(emptyState(), rpc("mcp.add", {}, { ok: false, needs_approval: true, approval_id: "ap_inst" })).security).toEqual({});
    expect(ingest(emptyState(), rpc("workspace.set", {}, { needs_approval: true, approval_id: "ap_ws" })).security).toEqual({});
  });

  // A deny resolves the approval with no configuration_applied (ControlServer.cpp: a denied
  // host_security_change is just dropped); reapResolvedApprovals expires it silently.
  it.each(["deny", "expired", "cancelled"])("a %s ends the wait as failed with that decision", (decision) => {
    const pending = ingest(emptyState(), rpc("settings.set", { patch: {} }, ev.authority_result));
    const out = run([e({ event: "approval.resolved", data: { approval_id: "ap_sec", session_id: "", decision, by_device: "admin" } })], pending);
    expect(out.security.ap_sec).toMatchObject({ state: "failed", error: decision });
  });

  it("an allow keeps waiting for security.configuration_applied", () => {
    const pending = ingest(emptyState(), rpc("settings.set", { patch: {} }, ev.authority_result));
    const allowed = run([e({ event: "approval.resolved", data: { approval_id: "ap_sec", session_id: "", decision: "allow", by_device: "device:p" } })], pending);
    expect(allowed.security.ap_sec?.state).toBe("awaiting");
    expect(run([e(ev.security_applied)], allowed).security.ap_sec?.state).toBe("applied");
  });

  // S12 review (B2, M1): the wait remembers which switches it changes, so the sheet finds it again
  // after a remount, and Core reading the wanted value can settle it. Only true/false values are
  // kept: a patch may also hold secrets (api_keys), which never reach the store.
  it("a settings.set wait keeps the switches it changes, and nothing else", () => {
    const params = { patch: { let_jarvis_use_computer: true, api_keys: { openai: "sk-secret" }, user_name: "Ana" } };
    const s = ingest(emptyState(), rpc("settings.set", params, ev.authority_result));
    expect(s.security.ap_sec?.patch).toEqual({ let_jarvis_use_computer: true });
    expect(JSON.stringify(s.security)).not.toContain("sk-secret");
    expect(ingest(emptyState(), rpc("settings.set", { patch: {} }, ev.authority_result)).security.ap_sec?.patch).toBeUndefined();
  });

  // approval.status (admin and client only) says how a held change ended after a missed event.
  it.each([
    [{ ok: true, error: "" }, { state: "applied" }],
    [{ ok: false, error: "The security configuration or requesting device changed." }, { state: "failed", error: "The security configuration or requesting device changed." }],
  ] as const)("approval.status with Core's action result settles the wait (%o)", (actionResult, want) => {
    const pending = ingest(emptyState(), rpc("settings.set", { patch: { let_jarvis_use_computer: true } }, ev.authority_result));
    const out = ingest(pending, rpc("approval.status", { approval_id: "ap_sec" }, { approval_id: "ap_sec", state: "allow", action_state: "completed", action_result: { approval_id: "ap_sec", method: "settings.set", ...actionResult } }));
    expect(out.security.ap_sec).toMatchObject(want);
  });

  it("approval.status of an allow with no result yet keeps waiting", () => {
    const pending = ingest(emptyState(), rpc("settings.set", { patch: { let_jarvis_use_computer: true } }, ev.authority_result));
    const out = ingest(pending, rpc("approval.status", { approval_id: "ap_sec" }, { approval_id: "ap_sec", state: "allow", action_state: "approved" }));
    expect(out.security.ap_sec?.state).toBe("awaiting");
  });

  // Core announces the approval (registerAsk) before it answers the RPC, so either order works.
  it.each([["event first", true], ["result first", false]] as const)("a wait runs out at its approval's expiry (%s)", (_name, eventFirst) => {
    const ask: Input = e({ event: "approval.requested", data: { ...ev.approval_requested.data, approval_id: "ap_sec", session_id: "", kind: "security-configuration", created_at: 1_000, expires_at: 301_000 } }, 50_000);
    const result = rpc("settings.set", { patch: {} }, ev.authority_result, 50_000);
    const s = run(eventFirst ? [ask, result] : [result, ask]);
    expect(selectSecurity(s, "ap_sec", 50_000 + 300_000)?.state).toBe("awaiting");
    expect(selectSecurity(s, "ap_sec", 50_000 + 300_001)).toMatchObject({ state: "failed", error: "expired" });
    expect(selectSecurity(s, "missing", 0)).toBeUndefined();
  });
});

// P06 review fixes: Safety reads a held change from this slice, not from a component's listener,
// so a wait survives closing a section and no event can arrive before anyone listens.
describe("security slice: held Safety changes (P06)", () => {
  const held = (id: string) => ({ needs_approval: true, state: "awaiting_authorization", approval_id: id });

  it("keeps the change's params and when it started, so Ask again works after a section reopens", () => {
    const s = ingest(emptyState(), rpc("policy.mode.set", { mode: "Ask" }, held("ap_m"), 7_000));
    expect(s.security.ap_m).toMatchObject({ method: "policy.mode.set", state: "awaiting", params: { mode: "Ask" }, startedAt: 7_000 });
  });

  it("an end that arrives before Core's reply is kept (applied, said no)", () => {
    const applied = run([
      e({ event: "security.configuration_applied", data: { approval_id: "ap_a", method: "policy.mode.set", ok: true, error: "" } }, 1),
      rpc("policy.mode.set", { mode: "Ask" }, held("ap_a"), 2),
    ]);
    expect(applied.security.ap_a).toMatchObject({ state: "applied", params: { mode: "Ask" } });
    const denied = run([
      e({ event: "approval.resolved", data: { approval_id: "ap_d", session_id: "", decision: "deny", by_device: "admin" } }, 1),
      rpc("policy.mode.set", { mode: "Ask" }, held("ap_d"), 2),
    ]);
    expect(denied.security.ap_d).toMatchObject({ state: "failed", error: "deny" });
  });

  it("an allow whose change failed carries Core's apply_error; a clean allow is marked allowed", () => {
    const pending = ingest(emptyState(), rpc("constitution.set", { rule: { id: "r" } }, held("ap_x")));
    const failed = run([e({ event: "approval.resolved", data: { approval_id: "ap_x", decision: "allow", by_device: "phone1", apply_error: "Core restarted" } })], pending);
    expect(failed.security.ap_x).toMatchObject({ state: "failed", error: "Core restarted" });
    const ok = run([e({ event: "approval.resolved", data: { approval_id: "ap_x", decision: "allow", by_device: "phone1" } })], pending);
    expect(ok.security.ap_x).toMatchObject({ state: "awaiting", allowed: true });
  });

  it("keeps Core's receipt_error on an applied change", () => {
    const pending = ingest(emptyState(), rpc("policy.mode.set", { mode: "Ask" }, held("ap_r")));
    const out = run([e({ event: "security.configuration_applied", data: { approval_id: "ap_r", method: "policy.mode.set", ok: true, error: "", receipt_error: "Refresh the actual configuration before retrying." } })], pending);
    expect(out.security.ap_r).toMatchObject({ state: "applied", receiptError: "Refresh the actual configuration before retrying." });
  });

  it("turning the Safety reviewer on is an ask Core answers with only its id: it waits too", () => {
    const s = ingest(emptyState(), rpc("judge.promote", { mode: "evaluated" }, { approval_id: "ap_j" }, 5));
    expect(s.security.ap_j).toMatchObject({ method: "judge.promote", state: "awaiting", startedAt: 5 });
  });

  it("a wait the person has seen end is marked seen", () => {
    const store = createAppStore({ now: () => 9 });
    store.getState().applyResult("policy.mode.set", { mode: "Ask" }, held("ap_s"));
    store.getState().ingest(e({ event: "approval.resolved", data: { approval_id: "ap_s", decision: "deny", by_device: "admin" } }));
    store.getState().seenSecurity("ap_s");
    expect(store.getState().data.security.ap_s).toMatchObject({ state: "failed", seen: true });
    const before = store.getState().data;
    store.getState().seenSecurity("missing");
    expect(store.getState().data).toBe(before);
  });
});

describe("ended records are capped", () => {
  const ids = (n: number, from = 0) => Array.from({ length: n }, (_, i) => i + from);

  it("an ended call keeps no transcript, and only the latest ended calls stay", () => {
    const one = run([e(ev.call_active), e(ev.call_ended)]);
    expect(one.calls.c_1?.transcript).toBeUndefined();
    const many = run(ids(KEEP.endedCalls + 5).map((i) => e({ event: "phone.call.changed", data: { ...ev.call_ended.data, call_id: `c${String(i)}` } }, 1_000 + i)));
    const kept = Object.keys(many.calls);
    expect(kept).toHaveLength(KEEP.endedCalls);
    expect(kept).not.toContain("c0");
    expect(kept).toContain(`c${String(KEEP.endedCalls + 4)}`);
  });

  it("only the latest ended jobs stay; active jobs are never dropped", () => {
    const done = ids(KEEP.endedJobs + 5).map((i) => e({ event: "job.changed", data: { ...ev.job_done.data, id: `j${String(i)}` } }, 1_000 + i));
    const s = run([e(ev.job_running, 500), ...done]);
    expect(Object.values(s.jobs).filter((j) => !j.active)).toHaveLength(KEEP.endedJobs);
    expect(s.jobs.j0).toBeUndefined();
    expect(s.jobs.job_1?.state).toBe("running");
  });

  it("only the latest settled security changes stay; waiting ones are never dropped", () => {
    let s = ingest(emptyState(), rpc("settings.set", {}, { ...ev.authority_result, approval_id: "waiting" }, 1));
    for (const i of ids(KEEP.settledSecurity + 5)) {
      const id = `sec${String(i)}`;
      s = ingest(s, rpc("settings.set", {}, { ...ev.authority_result, approval_id: id }, 10 + i));
      s = ingest(s, e({ event: "security.configuration_applied", data: { approval_id: id, method: "settings.set", ok: true, error: "" } }, 100 + i));
    }
    expect(Object.values(s.security).filter((c) => c.state !== "awaiting")).toHaveLength(KEEP.settledSecurity);
    expect(s.security.sec0).toBeUndefined();
    expect(s.security.waiting?.state).toBe("awaiting");
  });
});

describe("the app store", () => {
  it("ingests link events and RPC results, and stops when disconnected", () => {
    const fns = new Set<(e: CoreEvent) => void>();
    const link = { onEvent: (fn: (e: CoreEvent) => void) => { fns.add(fn); return () => { fns.delete(fn); }; } };
    const store = createAppStore({ now: () => 42 });
    const off = store.getState().attach(link);
    for (const fn of fns) fn(ev.job_running);
    expect(store.getState().data.jobs.job_1?.state).toBe("running");
    store.getState().applyResult("bots.list", {}, { bots: [{ id: "exec", standing_session_id: "s_exec" }] });
    expect(store.getState().data.sessionBots).toEqual({ s_exec: "exec" });
    off();
    expect(fns.size).toBe(0);
  });
});

describe("S06: resolved approvals, answered questions and actions", () => {
  it("a resolved approval leaves the pending slice and is kept as a receipt with its question", () => {
    const s = run([e(ev.approval_requested, 10_000), e(ev.approval_resolved, 12_000)]);
    expect(s.approvals).toEqual({});
    expect(s.resolved.ap_1).toEqual({ approval_id: "ap_1", session_id: "s_exec", question: "Run rm -rf build?", decision: "allow", by: "admin", at: 12_000, seenAt: 10_000 });
  });

  it("a withdrawal is a cancel by policy, kept as a receipt", () => {
    const s = run([e(ev.approval_requested), e({ event: "approval.resolved", data: { approval_id: "ap_1", decision: "cancelled", by_device: "policy", session_id: "s_exec" } })]);
    expect(s.resolved.ap_1).toMatchObject({ decision: "cancelled", by: "policy" });
  });

  it("an approval resolved before this app saw it is still a receipt (no question known)", () => {
    const s = run([e(ev.approval_resolved, 12_000)]);
    expect(s.resolved.ap_1).toMatchObject({ approval_id: "ap_1", session_id: "s_exec", question: "", decision: "allow", seenAt: 12_000 });
  });

  it("approval.status that says it is over resolves it; pending changes nothing", () => {
    const s0 = run([e(ev.approval_requested)]);
    expect(ingest(s0, rpc("approval.status", { approval_id: "ap_1" }, { approval_id: "ap_1", state: "pending" }))).toBe(s0);
    const s1 = ingest(s0, rpc("approval.status", { approval_id: "ap_1" }, { approval_id: "ap_1", state: "deny" }, 30_000));
    expect(s1.approvals).toEqual({});
    expect(s1.resolved.ap_1).toMatchObject({ decision: "deny", by: "", at: 30_000 });
  });

  it("approval.status unknown is not an answer: Core says it for live kinds it doesn't track (proxmox-op, takeover, brain)", () => {
    const s0 = run([e(ev.approval_requested)]);
    expect(ingest(s0, rpc("approval.status", { approval_id: "ap_1" }, { approval_id: "ap_1", state: "unknown" }))).toBe(s0);
  });

  it("only Core's final states resolve from approval.status (always counts as allow)", () => {
    const s0 = run([e(ev.approval_requested)]);
    expect(ingest(s0, rpc("approval.status", { approval_id: "ap_1" }, { approval_id: "ap_1", state: "always" })).resolved.ap_1).toMatchObject({ decision: "allow" });
    expect(ingest(s0, rpc("approval.status", { approval_id: "ap_1" }, { approval_id: "ap_1", state: "expired" })).resolved.ap_1).toMatchObject({ decision: "expired" });
    expect(ingest(s0, rpc("approval.status", { approval_id: "ap_1" }, { approval_id: "ap_1", state: "mystery" }))).toBe(s0);
  });

  it("keeps apply_error, the note and the chat link on the receipt", () => {
    const worker = { ...ev.approval_requested.data, session_id: "s_worker", chat_session_id: "s_forge", job_id: "job_4", job_title: "Clean the build" };
    const s = run([
      e({ event: "approval.requested", data: worker }),
      e({ event: "approval.resolved", data: { approval_id: "ap_1", decision: "allow", by_device: "admin", session_id: "s_worker", apply_error: "the workspace is gone" } }, 12_000),
    ]);
    expect(s.resolved.ap_1).toMatchObject({ session_id: "s_worker", chat_session_id: "s_forge", job_id: "job_4", job_title: "Clean the build", apply_error: "the workspace is gone" });
    const stop = run([e({ event: "approval.resolved", data: { approval_id: "ap_2", decision: "deny", session_id: "s_exec", note: "emergency stop", chat_session_id: "s_forge" } })]);
    expect(stop.resolved.ap_2).toMatchObject({ by: "", note: "emergency stop", chat_session_id: "s_forge" });
  });

  it("keeps an approval's chat link from approval.requested", () => {
    const s = run([e({ event: "approval.requested", data: { ...ev.approval_requested.data, session_id: "s_worker", chat_session_id: "s_forge", job_id: "job_4", job_title: "Clean the build" } })]);
    expect(s.approvals.ap_1).toMatchObject({ chat_session_id: "s_forge", job_id: "job_4", job_title: "Clean the build" });
  });

  it("an answer Core took is recorded on the approval and its receipt, with the scope it got", () => {
    const params = { session_id: "s_exec", approval_id: "ap_1", decision: "allow", scope: "task" };
    // Core announces the resolve before it answers (ControlServer.cpp announceApprovalResolved, then success).
    const s = run([e(ev.approval_requested), e(ev.approval_resolved, 12_000), rpc("approval.respond", params, {})]);
    expect(s.resolved.ap_1).toMatchObject({ decision: "allow", scope: "task" });
    // A grant Core couldn't save: approved once only (handleApprovalRespond's warning).
    const w = run([e(ev.approval_requested), e(ev.approval_resolved, 12_000), rpc("approval.respond", params, { warning: "The action was approved once. disk full" })]);
    expect(w.resolved.ap_1).toMatchObject({ scope: "once", warning: "The action was approved once. disk full" });
  });

  it("an approval Core took an answer for and no longer lists is resolved by approval.pending (kinds Core settles without approval.resolved)", () => {
    const params = { session_id: "s_exec", approval_id: "ap_1", decision: "deny" };
    const s0 = run([e(ev.approval_requested), rpc("approval.respond", params, {}, 11_000)]);
    // Still pending until Core's own list says otherwise: nothing optimistic.
    expect(s0.approvals.ap_1).toBeDefined();
    const s1 = ingest(s0, rpc("approval.pending", {}, { approvals: [] }, 12_000));
    expect(s1.approvals).toEqual({});
    expect(s1.resolved.ap_1).toMatchObject({ decision: "deny", by: "admin", question: "Run rm -rf build?", at: 12_000 });
    // One that just ran out (no answer sent) simply leaves.
    const s2 = ingest(run([e(ev.approval_requested)]), rpc("approval.pending", {}, { approvals: [] }));
    expect(s2.resolved).toEqual({});
  });

  it("keeps only the newest finished actions; waiting ones are never dropped", () => {
    let s = run([e({ event: "action.updated", data: { action_id: "live", approval_id: "ap_live", session_id: "s", status: "awaiting_approval" } }, 500)]);
    for (let i = 0; i < KEEP.endedActions + 5; i++) {
      s = ingest(s, e({ event: "action.updated", data: { action_id: `act_${String(i)}`, session_id: "s", status: "completed" } }, 1_000 + i));
    }
    expect(Object.values(s.actions).filter((a) => a.status === "completed")).toHaveLength(KEEP.endedActions);
    expect(s.actions.act_0).toBeUndefined();
    expect(s.actions.live?.status).toBe("awaiting_approval");
  });

  it("an approval and a question remember where the chat was when this app first saw them; their receipts keep it", () => {
    const s0 = run([
      sessionEvent("s_forge", 0, { kind: "message", role: "user", text: "hi" }),
      sessionEvent("s_forge", 1, { kind: "message", role: "assistant", text: "hello" }),
      e({ event: "approval.requested", data: { ...ev.approval_requested.data, session_id: "s_worker", chat_session_id: "s_forge", card: { bot_id: "forge" } } }),
      e({ event: "question.asked", data: { ...ev.question_asked.data, session_id: "s_forge" } }),
      sessionEvent("s_forge", 2, { kind: "message", role: "assistant", text: "later" }),
    ]);
    expect(s0.approvals.ap_1?.afterSeq).toBe(1);
    expect(s0.questions["q-1"]?.afterSeq).toBe(1);
    const s1 = run([e(ev.question_resolved), e({ event: "approval.resolved", data: { approval_id: "ap_1", decision: "allow", by_device: "admin", session_id: "s_worker" } })], s0);
    expect(s1.resolved.ap_1).toMatchObject({ afterSeq: 1, bot_id: "forge" });
    expect(s1.answered["q-1"]?.afterSeq).toBe(1);
    // A chat this app hasn't loaded: no anchor (the card sits at the end).
    expect(run([e(ev.approval_requested)]).approvals.ap_1?.afterSeq).toBeUndefined();
  });

  it("keeps only the newest receipts", () => {
    let s = emptyState();
    for (let i = 0; i < KEEP.resolvedApprovals + 5; i++) {
      s = ingest(s, e({ event: "approval.resolved", data: { approval_id: `ap_${String(i)}`, decision: "allow", by_device: "admin", session_id: "s" } }, 1_000 + i));
    }
    expect(Object.keys(s.resolved)).toHaveLength(KEEP.resolvedApprovals);
    expect(s.resolved.ap_0).toBeUndefined();
  });

  it("a question's answer is kept with the resolve, so the card can say what was answered", () => {
    const s = run([e(ev.question_asked), e(ev.question_resolved, 13_000)]);
    expect(s.questions).toEqual({});
    expect(s.answered["q-1"]).toMatchObject({ question_id: "q-1", session_id: "s_exec", question: "Which folder?", reason: "answered", at: 13_000, job_id: "job_1" });
  });

  it("action.updated keeps managed actions by id, newest wins", () => {
    const a = { action_id: "act_1", approval_id: "ap_9", session_id: "s_exec", status: "awaiting_approval", label: "Delete old logs", approval_required: true };
    const s = run([e({ event: "action.updated", data: a }), e({ event: "action.updated", data: { ...a, status: "executing" } }, 11_000)]);
    expect(s.actions.act_1).toMatchObject({ action_id: "act_1", approval_id: "ap_9", status: "executing", label: "Delete old logs" });
  });

  it("ignores an action without an id", () => {
    const s = emptyState();
    expect(ingest(s, e({ event: "action.updated", data: { status: "queued" } }))).toBe(s);
  });
});

describe("rows Core skips live (S05: a chat that isn't a talker's)", () => {
  // Core stores such a chat's user messages but pushes no session.event for them, so the live seqs
  // jump; the first missing seq is kept as `hole` until a history page reaches past it.
  const page = (events: { seq: number; ev: Record<string, unknown> }[], last = events.at(-1)?.seq ?? -1) =>
    rpc("session.history", { session_id: "s", limit: 60 }, { session: { id: "s", state: "running" }, events: events.map((r) => ({ ts: 1, ...r })), last_seq: last });

  it("marks the first seq a paged chat skipped live", () => {
    const s = run([page([]), sessionEvent("s", 1, { kind: "turn_started" }), sessionEvent("s", 2, { kind: "thread_started" })]);
    expect(s.sessions.s?.hole).toBe(0);
  });

  it("keeps no hole while the seqs follow on, nor for a chat no page was loaded for", () => {
    expect(run([page([{ seq: 0, ev: { kind: "message", role: "user", text: "go" } }]), sessionEvent("s", 1, { kind: "turn_started" })]).sessions.s?.hole).toBeUndefined();
    expect(run([sessionEvent("s", 5, { kind: "turn_started" })]).sessions.s?.hole).toBeUndefined();
  });

  it("a page that reaches past the hole fills it and clears it", () => {
    const s = run([
      page([]),
      sessionEvent("s", 1, { kind: "turn_started" }),
      page([{ seq: 0, ev: { kind: "message", role: "user", text: "go" } }, { seq: 1, ev: { kind: "turn_started" } }]),
    ]);
    expect(s.sessions.s?.hole).toBeUndefined();
    expect(s.sessions.s?.rows.map((r) => r.seq)).toEqual([0, 1]);
  });

  it("keeps the first hole when another opens before it is filled", () => {
    const s = run([page([]), sessionEvent("s", 1, { kind: "turn_started" }), sessionEvent("s", 4, { kind: "final" })]);
    expect(s.sessions.s?.hole).toBe(0);
  });
});
