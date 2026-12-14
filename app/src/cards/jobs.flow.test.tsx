/**
 * S07 job cards, the status line and Now through the real app and a FakeCore shaped like a live
 * jarvisd (PLAN S07 build notes): a `start_job` call is a ghost card that becomes the real job in
 * place; Stop on a card stops that job (`jobs.cancel`), the composer's Stop stops the turn
 * (`session.cancel`) and the status line above it reads the bot's line; the coding variant shows its agent, laptop, tail and permission.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../app";
import { FakeCore, FakeLink } from "../protocol/link/FakeLink";
import { memoryStore } from "../protocol/outbox";

type Obj = Record<string, unknown>;

const BOTS: Obj[] = [
  { id: "exec", name: "Cindro", kind: "executive", standing_session_id: "s_exec", face: { body: "blob", colour: "#E8EAED", state: "idle" } },
  { id: "forge", name: "Forge", kind: "specialist", standing_session_id: "s_forge", face: { body: "orb", colour: "#7FB3FF", state: "idle" } },
];

interface Opts {
  detail?: string;
  jobs?: Obj[];
  steps?: Obj[];
  /** What `jobs.get` answers for a job (default: a running "Fix CI" with `steps`). */
  getJob?: (id: string) => Obj;
}

function core(opts: Opts = {}) {
  const c = new FakeCore();
  c.handle("ping", () => ({ pong: true }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => ({ bots: BOTS }));
  c.handle("bots.standing", (p) => ({ bot_id: p.id, session_id: p.id === "exec" ? "s_exec" : `s_${String(p.id)}` }));
  c.handle("bots.panel", (p) => ({ bot: { id: p.id }, tasks: [] }));
  c.handle("jobs.list", () => ({ jobs: opts.jobs ?? [] }));
  c.handle("approval.pending", () => ({ approvals: [] }));
  c.handle("question.list", () => ({ questions: [] }));
  c.handle("phone.calls.list", () => ({ live: [] }));
  c.handle("agents.running", () => ({ agents: [] }));
  c.handle("ui.prefs.get", () => ({ boot: true, pins: [], rev: 1, detail: opts.detail ?? "simple" }));
  c.handle("ui.prefs.set", (p) => ({ ...p, rev: 2 }));
  c.handle("session.history", (p) => ({ events: [], session: { id: p.session_id, model: "big-model", brain: "api", state: "idle" }, last_seq: -1 }));
  c.handle("devices.overview", () => ({ devices: [] }));
  c.handle("mode.get_active", () => ({ mode: "normal" }));
  c.handle("schedule.list", () => ({ schedules: [] }));
  c.handle("checkin.list", () => ({ checkins: [] }));
  c.handle("onboarding.get", () => ({ done: true, objectives: {} }));
  c.handle("ui.manifest.get", () => ({ commands: [] }));
  c.handle("command.list", () => ({ commands: [] }));
  c.handle("skills.list", () => ({ skills: [] }));
  c.handle("plan.status", () => ({ active: false }));
  c.handle("recovery_pin.status", () => ({ set: false, locked_until: 0, usable: true, approval_phones: [] }));
  c.handle("session.cancel", () => ({}));
  c.handle("jobs.cancel", (p) => ({ cancelled: true, id: p.id, state: "cancelled" }));
  c.handle("jobs.respond", () => ({ ok: true }));
  c.handle("jobs.get", (p) => ({ job: opts.getJob?.(String(p.id)) ?? { id: p.id, session_id: "s_forge", title: "Fix CI", state: "running", steps: opts.steps ?? [] } }));
  c.handle("session.send", () => ({ accepted: true }));
  return c;
}

function setWidth(w: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: w });
  window.dispatchEvent(new Event("resize"));
}

function open(path = "/team/forge", c = core(), width = 1280) {
  setWidth(width);
  const link = new FakeLink(c, { outbox: memoryStore() });
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App link={link} history={history} />);
  return { c, link, history };
}

afterEach(() => {
  vi.useRealTimers();
  setWidth(1024);
});

let seq = 0;
const ev = (c: FakeCore, e: Obj, sid = "s_forge") => {
  act(() => { c.emit("session.event", { session_id: sid, seq: seq++, ts: Date.now(), ev: e }); });
};
const startJob = (c: FakeCore, title = "Fix CI", extra: Obj = {}) => {
  ev(c, { kind: "turn_started" });
  ev(c, { kind: "tool_call", name: "start_job", call_id: "c1", args: { title, prompt: "go", ...extra } });
};
const job = (c: FakeCore, j: Obj) => {
  act(() => { c.emit("job.changed", { id: "j1", session_id: "s_forge", title: "Fix CI", state: "running", status: "", active: true, ...j }); });
};
const card = (name = "Fix CI") => screen.findByRole("article", { name });

describe("the job card (S07)", () => {
  it("a start_job call is a ghost card that becomes the real job in place", async () => {
    const { c } = open();
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c);
    const ghost = await card();
    expect(ghost).toHaveAttribute("aria-busy", "true");
    expect(ghost).toHaveTextContent("Starting");
    job(c, { status: "Reading CI logs" });
    await waitFor(() => { expect(ghost).toHaveTextContent("Reading CI logs"); });
    expect(await card()).toBe(ghost);
    expect(ghost).toHaveAttribute("aria-busy", "false");
    ev(c, { kind: "tool_result", call_id: "c1", ok: true, output: { job_id: "j1", state: "running" } });
    expect(await card()).toBe(ghost);
  });

  it("Stop on the card stops that job only; the cancelled job says so", async () => {
    const { c } = open();
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c);
    ev(c, { kind: "tool_result", call_id: "c1", ok: true, output: { job_id: "j1", state: "running" } });
    job(c, { status: "Reading CI logs" });
    const el = await card();
    fireEvent.click(within(el).getByRole("button", { name: "Stop" }));
    await waitFor(() => { expect(c.seen("jobs.cancel")).toEqual([{ id: "j1" }]); });
    expect(c.seen("session.cancel")).toEqual([]);
    job(c, { state: "cancelled", active: false, error: "Stopped by the user." });
    await waitFor(() => { expect(el).toHaveTextContent("The task was stopped."); });
    expect(within(el).queryByRole("button", { name: "Stop" })).toBeNull();
  });

  it("a ghost with no job after 20 s says it didn't start", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 5_000_000 });
    const { c } = open();
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c);
    const el = await card();
    expect(el).toHaveTextContent("Starting");
    vi.setSystemTime(5_000_000 + 19_000);
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(el).not.toHaveTextContent("Didn't start");
    vi.setSystemTime(5_000_000 + 20_500);
    await waitFor(() => { expect(el).toHaveTextContent("Didn't start"); });
    expect(el).toHaveAttribute("aria-busy", "false");
  });

  it("a call from long ago with no job didn't start, at once", async () => {
    const { c } = open();
    await screen.findByRole("log", { name: /Forge/ });
    act(() => { c.emit("session.event", { session_id: "s_forge", seq: seq++, ts: Date.now() - 60_000, ev: { kind: "tool_call", name: "start_job", call_id: "old", args: { title: "Fix CI", prompt: "go" } } }); });
    const el = await card();
    expect(el).toHaveTextContent("Didn't start");
    expect(el).toHaveAttribute("aria-busy", "false");
  });

  it("a call whose turn ended with no result didn't start, at once", async () => {
    const { c } = open();
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c);
    const el = await card();
    expect(el).toHaveTextContent("Starting");
    ev(c, { kind: "final" });
    await waitFor(() => { expect(el).toHaveTextContent("Didn't start"); });
  });

  it("a call that failed, or answered without a job, didn't start and says why", async () => {
    const { c } = open();
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c, "Fix CI", { agent: "codex" });
    ev(c, { kind: "tool_result", call_id: "c1", ok: true, output: "No laptop with coding agents is online and shared with this bot." });
    const el = await card();
    await waitFor(() => { expect(el).toHaveTextContent("Didn't start"); });
    expect(el).toHaveTextContent("No laptop with coding agents is online");
  });

  it("a finished job shows its result; a failed one its error", async () => {
    const { c } = open();
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c);
    ev(c, { kind: "tool_result", call_id: "c1", ok: true, output: { job_id: "j1", state: "running" } });
    job(c, { state: "done", active: false, result: "CI is green again." });
    const el = await card();
    await waitFor(() => { expect(el).toHaveTextContent("CI is green again."); });
    job(c, { state: "failed", active: false, error: "The build server is down." });
    await waitFor(() => { expect(el).toHaveTextContent("The build server is down."); });
  });

  it("Simple doesn't ask for a job's steps, even when the call's result comes before the job", async () => {
    const steps = [
      { job_id: "j1", seq: 1, call_id: "x1", tool: "shell", status: "Listed the files", args: {}, output: "", started: 1, ended: 2, ok: true },
      { job_id: "j1", seq: 2, call_id: "x2", tool: "web_fetch", status: "", args: {}, output: "", started: 2, ended: 0 },
    ];
    const simple = core({ steps });
    const one = open("/team/forge", simple);
    await screen.findByRole("log", { name: /Forge/ });
    startJob(one.c);
    ev(one.c, { kind: "tool_result", call_id: "c1", ok: true, output: { job_id: "j1", state: "running" } });
    job(one.c, { status: "Working" });
    await card();
    expect(simple.seen("jobs.get")).toEqual([]);
  });

  it("Simple doesn't ask for a job's steps when the job comes before the call's result", async () => {
    const c = core();
    open("/team/forge", c);
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c);
    job(c, { status: "Working" });
    ev(c, { kind: "tool_result", call_id: "c1", ok: true, output: { job_id: "j1", state: "running" } });
    const el = await card();
    await waitFor(() => { expect(el).toHaveTextContent("Working"); });
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(c.seen("jobs.get")).toEqual([]);
  });

  it("a job the store doesn't hold is read with jobs.get, and never shown from a stale answer once the store lets it go", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 3_000_000 });
    let state = "running";
    const c = core({ getJob: (id) => ({ id, session_id: "s_forge", title: "Fix CI", state, active: state === "running", status: "", steps: [] }) });
    open("/team/forge", c);
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c);
    ev(c, { kind: "tool_result", call_id: "c1", ok: true, output: { job_id: "j1", state: "running" } });
    const el = await card();
    // Not at once: Core may still announce it.
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(c.seen("jobs.get")).toEqual([]);
    vi.setSystemTime(3_000_000 + 5_000);
    await waitFor(() => { expect(c.seen("jobs.get")).toHaveLength(1); });
    await waitFor(() => { expect(within(el).getByRole("button", { name: "Stop" })).toBeInTheDocument(); });
    // The store learns it ended, then lets it go (50 newer ended jobs).
    state = "done";
    job(c, { state: "done", active: false, result: "CI is green again." });
    act(() => {
      for (let i = 0; i < 51; i++) c.emit("job.changed", { id: `old${String(i)}`, session_id: "s_other", title: "x", state: "done", status: "", active: false });
    });
    await waitFor(() => { expect(c.seen("jobs.get").length).toBeGreaterThan(1); });
    await waitFor(() => { expect(within(el).queryByRole("button", { name: "Stop" })).toBeNull(); });
  });

  it("Detailed lists each step (its words, else the tool)", async () => {
    const steps = [
      { job_id: "j1", seq: 1, call_id: "x1", tool: "shell", status: "Listed the files", args: {}, output: "", started: 1, ended: 2, ok: true },
      { job_id: "j1", seq: 2, call_id: "x2", tool: "web_fetch", status: "", args: {}, output: "", started: 2, ended: 0 },
    ];
    const c = core({ steps, detail: "detailed" });
    open("/team/forge", c);
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c);
    ev(c, { kind: "tool_result", call_id: "c1", ok: true, output: { job_id: "j1", state: "running" } });
    job(c, { status: "Working", step_count: 2 });
    const el = await card();
    const list = await within(el).findByRole("list", { name: "Steps" });
    await waitFor(() => { expect(within(list).getAllByRole("listitem")).toHaveLength(2); });
    expect(list).toHaveTextContent("Listed the files");
    expect(list).toHaveTextContent("web_fetch");
    expect(c.seen("jobs.get")[0]).toMatchObject({ id: "j1" });
  });
});

describe("the coding job card (S07)", () => {
  const coding: Obj = { agent: "codex", agent_label: "Codex", device_name: "Work laptop", device_online: true, repo: "cindro", tail: ["one", "two", "three", "four"] };

  it("shows the agent, the laptop, Live and only the last three lines", async () => {
    const { c } = open();
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c, "Fix CI", { agent: "codex" });
    job(c, { ...coding, status: "Editing files" });
    const el = await card();
    await waitFor(() => { expect(el).toHaveTextContent("Codex"); });
    expect(el).toHaveTextContent("Work laptop");
    expect(el).toHaveTextContent("Live");
    const tail = within(el).getByRole("log", { name: "Latest output" });
    expect(tail).toHaveTextContent("two");
    expect(tail).toHaveTextContent("four");
    expect(tail).not.toHaveTextContent("one");
  });

  it("says when the laptop is offline", async () => {
    const { c } = open();
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c, "Fix CI", { agent: "codex" });
    job(c, { ...coding, device_online: false, status: "Laptop offline: waiting for it to come back" });
    const el = await card();
    await waitFor(() => { expect(el).toHaveTextContent("Laptop offline"); });
    expect(el).not.toHaveTextContent("Live");
  });

  it("a permission is answered with Allow or Deny through jobs.respond", async () => {
    const { c } = open();
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c, "Fix CI", { agent: "codex" });
    const waiting = { ...coding, state: "needs_input", question: "Codex wants to: run npm test", options: ["Allow", "Deny"], permission: { summary: "run npm test" } };
    job(c, waiting);
    const el = await card();
    await waitFor(() => { expect(el).toHaveTextContent("Codex wants to: run npm test"); });
    fireEvent.click(within(el).getByRole("button", { name: "Allow" }));
    await waitFor(() => { expect(c.seen("jobs.respond")).toEqual([{ id: "j1", allow: true }]); });
    // One answer per permission: the next one comes with Core's next ask.
    job(c, { ...coding, status: "Running npm test" });
    job(c, { ...waiting, question: "Codex wants to: push to main", permission: { summary: "push to main" } });
    await waitFor(() => { expect(el).toHaveTextContent("Codex wants to: push to main"); });
    fireEvent.click(within(el).getByRole("button", { name: "Deny" }));
    await waitFor(() => { expect(c.seen("jobs.respond")[1]).toEqual({ id: "j1", allow: false }); });
    // The permission is the job card's, not a second question card.
    expect(screen.queryByRole("article", { name: /asks$/ })).toBeNull();
  });
});

describe("the job card's end (S07, DESIGN 8.4)", () => {
  it("holds Done for 6 s, then collapses into a receipt; the full result is a tap away", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 4_000_000 });
    const { c } = open();
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c);
    ev(c, { kind: "tool_result", call_id: "c1", ok: true, output: { job_id: "j1", state: "running" } });
    job(c, { status: "Reading CI logs", started: 1_000 });
    const el = await card();
    job(c, { state: "done", active: false, started: 1_000, ended: 9_000, result: "CI is green again.\nThe flaky test is skipped." });
    await waitFor(() => { expect(el).toHaveTextContent("The flaky test is skipped."); });
    vi.setSystemTime(4_000_000 + 5_000);
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(el).toHaveTextContent("The flaky test is skipped.");
    vi.setSystemTime(4_000_000 + 6_500);
    const receipt = await within(el).findByRole("button", { name: /Done · CI is green again\. · 0:08/ });
    expect(el).not.toHaveTextContent("The flaky test is skipped.");
    expect(receipt).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(receipt);
    await waitFor(() => { expect(el).toHaveTextContent("The flaky test is skipped."); });
  });

  it("a job that had already ended when the chat opened is a receipt at once; a stopped one reads Stopped", async () => {
    const c = core({ getJob: (id) => ({ id, session_id: "s_forge", title: "Fix CI", state: "cancelled", active: false, error: "Stopped by the user.", steps: [] }) });
    open("/team/forge", c);
    await screen.findByRole("log", { name: /Forge/ });
    act(() => { c.emit("session.event", { session_id: "s_forge", seq: seq++, ts: Date.now() - 60_000, ev: { kind: "tool_call", name: "start_job", call_id: "c0", args: { title: "Fix CI", prompt: "go" } } }); });
    act(() => { c.emit("session.event", { session_id: "s_forge", seq: seq++, ts: Date.now() - 59_000, ev: { kind: "tool_result", call_id: "c0", ok: true, output: { job_id: "j0" } } }); });
    const el = await card();
    expect(await within(el).findByRole("button", { name: /^Stopped/ }, { timeout: 4000 })).toBeInTheDocument();
  });
});

describe("the job card's steps (Detailed, S07)", () => {
  const step = (seq: number, extra: Obj = {}): Obj => ({ job_id: "j1", seq, call_id: `x${String(seq)}`, tool: "shell", status: `Step ${String(seq)} words`, args: { cmd: "ls" }, output: `out ${String(seq)}`, started: 1, ended: 0, ...extra });

  it("keeps the list while a new step is read, and reads the last step again when the job ends", async () => {
    let steps: Obj[] = [step(1, { ended: 2, ok: true })];
    const c = core({ detail: "detailed", getJob: (id) => ({ id, session_id: "s_forge", title: "Fix CI", state: "running", steps }) });
    open("/team/forge", c);
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c);
    ev(c, { kind: "tool_result", call_id: "c1", ok: true, output: { job_id: "j1", state: "running" } });
    job(c, { status: "Working", step_count: 1 });
    const el = await card();
    const list = await within(el).findByRole("list", { name: "Steps" });
    await waitFor(() => { expect(list).toHaveTextContent("Step 1 words"); });
    c.handle("jobs.get", () => c.defer());
    steps = [step(1, { ended: 2, ok: true }), step(2)];
    job(c, { status: "Working", step_count: 2 });
    await waitFor(() => { expect(c.seen("jobs.get").length).toBeGreaterThan(1); });
    expect(within(el).getByRole("list", { name: "Steps" })).toHaveTextContent("Step 1 words");
    act(() => { c.settle("jobs.get", { job: { id: "j1", session_id: "s_forge", title: "Fix CI", state: "running", steps } }); });
    await waitFor(() => { expect(within(el).getByRole("list", { name: "Steps" })).toHaveTextContent("Step 2 words"); });
    // The last step ends without the count moving.
    const asked = c.seen("jobs.get").length;
    steps = [step(1, { ended: 2, ok: true }), step(2, { ended: 3, ok: true })];
    job(c, { state: "done", active: false, step_count: 2, result: "ok" });
    await waitFor(() => { expect(c.seen("jobs.get").length).toBeGreaterThan(asked); });
    act(() => { c.settle("jobs.get", { job: { id: "j1", session_id: "s_forge", title: "Fix CI", state: "done", steps } }); });
    await waitFor(() => { expect(within(el).getAllByText("✓")).toHaveLength(2); });
  });

  it("marks the current step ● and shows each step's output", async () => {
    const c = core({ detail: "detailed", steps: [step(1, { ended: 2, ok: true }), step(2)] });
    open("/team/forge", c);
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c);
    ev(c, { kind: "tool_result", call_id: "c1", ok: true, output: { job_id: "j1", state: "running" } });
    job(c, { status: "Working", step_count: 2 });
    const el = await card();
    const list = await within(el).findByRole("list", { name: "Steps" });
    await waitFor(() => { expect(list).toHaveTextContent("●"); });
    expect(list).toHaveTextContent("out 1");
  });

  it("an ended job with no steps says No steps., not No steps yet.", async () => {
    const c = core({ detail: "detailed", steps: [] });
    open("/team/forge", c);
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c);
    ev(c, { kind: "tool_result", call_id: "c1", ok: true, output: { job_id: "j1", state: "running" } });
    job(c, { state: "done", active: false, result: "ok" });
    const el = await card();
    await waitFor(() => { expect(el).toHaveTextContent("No steps."); });
    expect(el).not.toHaveTextContent("No steps yet.");
  });

  it("a running card shows which step it is on, a fresh element per step", async () => {
    const { c } = open();
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c);
    ev(c, { kind: "tool_result", call_id: "c1", ok: true, output: { job_id: "j1", state: "running" } });
    job(c, { status: "Working", step_count: 2 });
    const el = await card();
    const two = await within(el).findByText("Step 2");
    job(c, { status: "Working", step_count: 3 });
    const three = await within(el).findByText("Step 3");
    expect(three).not.toBe(two);
  });
});

describe("the coding card's tail (S07)", () => {
  it("a new line keeps the lines already shown (they slide up), and a ✓ line is marked", async () => {
    const { c } = open();
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c, "Fix CI", { agent: "codex" });
    job(c, { agent: "codex", agent_label: "Codex", device_online: true, status: "Testing", tail: ["one", "two", "✓ three"] });
    const el = await card();
    const tail = await within(el).findByRole("log", { name: "Latest output" });
    const before = within(tail).getByText("two");
    expect(within(tail).getByText("✓ three")).toHaveAttribute("data-ok", "true");
    job(c, { agent: "codex", agent_label: "Codex", device_online: true, status: "Testing", tail: ["one", "two", "✓ three", "four"] });
    await waitFor(() => { expect(tail).toHaveTextContent("four"); });
    expect(within(tail).getByText("two")).toBe(before);
  });
});

describe("a coding permission with no card in the thread (S07)", () => {
  it("still gets a job card with Allow and Deny", async () => {
    const c = core({ jobs: [{ id: "j5", session_id: "s_forge", title: "Fix CI", state: "needs_input", active: true, agent: "codex", agent_label: "Codex", device_online: true, question: "Codex wants to: run npm test", permission: { summary: "run npm test" } }] });
    open("/team/forge", c);
    await screen.findByRole("log", { name: /Forge/ });
    const el = await card();
    fireEvent.click(await within(el).findByRole("button", { name: "Allow" }));
    await waitFor(() => { expect(c.seen("jobs.respond")).toEqual([{ id: "j5", allow: true }]); });
  });
});

describe("the job card's next steps (S07)", () => {
  const setupCard = "No laptop with coding agents is online and shared with this bot. A coding setup card with the buttons is now in this chat (the same buttons are in Settings → Devices → Coding agents). Tell the user in one short line to use it; do not list steps.";

  it("Didn't start, after 20 s or from a failed call, offers Try again, which asks the bot once", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 6_000_000 });
    const { c } = open();
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c);
    const el = await card();
    vi.setSystemTime(6_000_000 + 21_000);
    await waitFor(() => { expect(el).toHaveTextContent("Didn't start"); });
    expect(el.querySelector('[data-tone="bad"]')).toHaveTextContent("Didn't start");
    const retry = within(el).getByRole("button", { name: "Try again" });
    fireEvent.click(retry);
    fireEvent.click(retry);
    await waitFor(() => { expect(c.seen("session.send")).toHaveLength(1); });
    expect(c.seen("session.send")[0]).toMatchObject({ session_id: "s_forge", text: 'Try starting "Fix CI" again' });
  });

  it("a failed call says why in plain words in Simple, with the fix; Core's own words only in Detailed", async () => {
    const { c } = open();
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c, "Fix CI", { agent: "codex" });
    ev(c, { kind: "tool_result", call_id: "c1", ok: false, output: setupCard });
    const el = await card();
    await waitFor(() => { expect(el).toHaveTextContent("No laptop with coding agents is online."); });
    expect(el).not.toHaveTextContent("Settings →");
    expect(el).not.toHaveTextContent("Tell the user");
    expect(within(el).getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(within(el).getByRole("link", { name: "Open Connected" })).toHaveAttribute("href", expect.stringContaining("sheet=connected"));
  });

  it("model-facing words never reach Simple; Detailed shows them, sentence-cased", async () => {
    const c = core();
    open("/team/forge", c);
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c);
    ev(c, { kind: "tool_result", call_id: "c1", ok: false, output: "title and instructions are required. No device is shared with this bot, so leave device_hint out." });
    const el = await card();
    await waitFor(() => { expect(el).toHaveTextContent("Didn't start"); });
    expect(el).not.toHaveTextContent("device_hint");
    expect(el).not.toHaveTextContent("title and instructions");
    fireEvent.click(screen.getByRole("switch", { name: /Detailed/ }));
    await waitFor(() => { expect(el).toHaveTextContent("Title and instructions are required."); });
  });

  it("a failed job shows its error and what came of it, without Core's resume hint, and offers Try again", async () => {
    const { c } = open();
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c, "Fix CI", { agent: "codex" });
    ev(c, { kind: "tool_result", call_id: "c1", ok: true, output: { job_id: "j1", state: "running" } });
    job(c, { agent: "codex", agent_label: "Codex", state: "failed", active: false, error: 'The coding session stopped before it finished. It can be resumed: start_job with resume_session "abc123"', result: "Two of five files were fixed." });
    const el = await card();
    await waitFor(() => { expect(el).toHaveTextContent("stopped before it finished."); });
    expect(el).toHaveTextContent("Two of five files were fixed.");
    expect(el).not.toHaveTextContent("resume_session");
    expect(el).not.toHaveTextContent("abc123");
    expect(el).not.toHaveTextContent("session");
    fireEvent.click(within(el).getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(c.seen("session.send")).toHaveLength(1); });
  });
});

describe("the job card answers a press at once (S07)", () => {
  it("Stop reads Stopping… until Core says; a refusal says so and gives Stop back", async () => {
    const c = core();
    c.handle("jobs.cancel", () => c.defer());
    open("/team/forge", c);
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c);
    ev(c, { kind: "tool_result", call_id: "c1", ok: true, output: { job_id: "j1", state: "running" } });
    job(c, { status: "Reading CI logs" });
    const el = await card();
    fireEvent.click(within(el).getByRole("button", { name: "Stop" }));
    await waitFor(() => { expect(el).toHaveTextContent("Stopping…"); });
    expect(within(el).queryByRole("button", { name: "Stop" })).toBeNull();
    act(() => { c.settle("jobs.cancel", { error: { code: "internal", message: "nope" } }); });
    expect(await screen.findByText("Couldn't stop that task. Try again.")).toBeInTheDocument();
    await waitFor(() => { expect(within(el).getByRole("button", { name: "Stop" })).toBeInTheDocument(); });
  });

  it("Allow reads Allowing… and Deny can't be sent as well; Stop waits while a permission is asked", async () => {
    const c = core();
    c.handle("jobs.respond", () => c.defer());
    open("/team/forge", c);
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c, "Fix CI", { agent: "codex" });
    job(c, { agent: "codex", agent_label: "Codex", device_name: "Work laptop", device_online: true, state: "needs_input", question: "Codex wants to: run npm test", permission: { summary: "run npm test" } });
    const el = await card();
    await waitFor(() => { expect(within(el).getByRole("button", { name: "Allow" })).toBeInTheDocument(); });
    expect(within(el).queryByRole("button", { name: "Stop" })).toBeNull();
    fireEvent.click(within(el).getByRole("button", { name: "Allow" }));
    await waitFor(() => { expect(el).toHaveTextContent("Allowing…"); });
    const deny = within(el).queryByRole("button", { name: "Deny" });
    if (deny) fireEvent.click(deny);
    expect(c.seen("jobs.respond")).toEqual([{ id: "j1", allow: true }]);
  });
});

describe("the coding card's head (S07, P.coding-workers)", () => {
  const base: Obj = { agent: "claude_code", agent_label: "Claude Code", device_name: "Work laptop", device_online: true, repo: "cindro", status: "Editing files" };

  it("a terminal icon and agent · repo · laptop · no window, with the mode in plain words; no second state chip", async () => {
    const { c } = open();
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c, "Fix CI", { agent: "claude_code" });
    job(c, { ...base, mode: "ask" });
    const el = await card();
    await waitFor(() => { expect(el).toHaveTextContent("Claude Code · cindro · Work laptop · no window · Asks first"); });
    expect(el.querySelector('[data-icon="terminal"]')).not.toBeNull();
    expect(within(el).queryByText("Working")).toBeNull();
    expect(within(el).getByText("Live")).toBeInTheDocument();
  });

  it("while the laptop is offline the timer stops", async () => {
    const { c } = open();
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c, "Fix CI", { agent: "claude_code" });
    job(c, { ...base, device_online: false, status: "Laptop offline: waiting for it to come back" });
    const el = await card();
    await waitFor(() => { expect(el).toHaveTextContent("Laptop offline: waiting for it to come back"); });
    expect(el).not.toHaveTextContent(/back · \d+:\d\d/);
  });
});

describe("the live card's words (S07)", () => {
  it("with no status it says how long it has run, not the state again; quiet for 30 s, Still working", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 8_000_000 });
    const { c } = open();
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c);
    ev(c, { kind: "tool_result", call_id: "c1", ok: true, output: { job_id: "j1", state: "running" } });
    job(c, { status: "" });
    const el = await card();
    vi.setSystemTime(8_000_000 + 5_000);
    await waitFor(() => { expect(el).toHaveTextContent("Running for 0:05"); });
    expect(el).not.toHaveTextContent("Working · 0:05");
    vi.setSystemTime(8_000_000 + 32_000);
    await waitFor(() => { expect(el).toHaveTextContent("Still working · 0:32"); });
  });
});

describe("the status line (S07)", () => {
  it("shows the bot's line above the composer; the composer's Stop stops the turn, not a job", async () => {
    const { c } = open();
    await screen.findByRole("log", { name: /Forge/ });
    ev(c, { kind: "turn_started" });
    ev(c, { kind: "thinking", text: "hm" });
    const line = await screen.findByRole("status", { name: "What Forge is doing" });
    await waitFor(() => { expect(line).toHaveTextContent("Thinking"); });
    // DESIGN 6.5: the turn's Stop sits beside Send; the line itself has no second Stop.
    expect(within(line).queryByRole("button")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop this reply" }));
    await waitFor(() => { expect(c.seen("session.cancel")).toEqual([{ session_id: "s_forge" }]); });
    expect(c.seen("jobs.cancel")).toEqual([]);
  });

  it("once the turn ends with a task still running, its Stop stops the chat (session.cancel): Stopping…, then Stopped", async () => {
    const { c } = open();
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c);
    ev(c, { kind: "tool_result", call_id: "c1", ok: true, output: { job_id: "j1", state: "running" } });
    job(c, { status: "Reading CI logs" });
    ev(c, { kind: "final" });
    const el = await card();
    const stop = await screen.findByRole("button", { name: "Stop Forge's tasks" });
    // The composer's Stop is for a running turn: there is none now.
    expect(screen.getAllByRole("button", { name: "Stop" }).filter((b) => !el.contains(b))).toEqual([]);
    expect(screen.queryByRole("button", { name: "Stop this reply" })).toBeNull();
    fireEvent.click(stop);
    await waitFor(() => { expect(c.seen("session.cancel")).toEqual([{ session_id: "s_forge" }]); });
    expect(c.seen("jobs.cancel")).toEqual([]);
    expect(stop).toHaveTextContent("Stopping…");
    expect(stop).toBeDisabled();
    job(c, { state: "cancelled", active: false, error: "Stopped by the user." });
    const line = screen.getByRole("status", { name: "What Forge is doing" });
    await waitFor(() => { expect(line).toHaveTextContent("Stopped"); });
    expect(screen.queryByRole("button", { name: "Stop Forge's tasks" })).toBeNull();
  });

  it("while a turn runs the composer has the Stop, so the status line has none", async () => {
    const { c } = open();
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c);
    ev(c, { kind: "tool_result", call_id: "c1", ok: true, output: { job_id: "j1", state: "running" } });
    job(c, { status: "Reading CI logs" });
    await card();
    expect(screen.queryByRole("button", { name: "Stop Forge's tasks" })).toBeNull();
  });

  it("shows the bot's face, and a tap on the line jumps to the task's card", async () => {
    const { c } = open();
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c);
    ev(c, { kind: "tool_result", call_id: "c1", ok: true, output: { job_id: "j1", state: "running" } });
    job(c, { status: "Reading CI logs" });
    const el = await card();
    const bar = await screen.findByTestId("status-line");
    await waitFor(() => { expect(within(bar).getByRole("img", { name: /Forge/ })).toBeInTheDocument(); });
    fireEvent.click(within(bar).getByRole("button", { name: "Show the task" }));
    await waitFor(() => { expect(document.activeElement).toBe(el); });
  });

  it("while a permission waits on a card in this chat, the line points at it", async () => {
    const { c } = open();
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c, "Fix CI", { agent: "codex" });
    job(c, { agent: "codex", agent_label: "Codex", device_name: "Work laptop", device_online: true, state: "needs_input", question: "Codex wants to: run npm test", permission: { summary: "run npm test" } });
    await card();
    const line = screen.getByRole("status", { name: "What Forge is doing" });
    await waitFor(() => { expect(line).toHaveTextContent("Waiting for your OK above"); });
  });

  it("after a task is stopped, the bot's follow-up turn reads Stopped, not Done", async () => {
    const { c } = open();
    await screen.findByRole("log", { name: /Forge/ });
    startJob(c);
    ev(c, { kind: "tool_result", call_id: "c1", ok: true, output: { job_id: "j1", state: "running" } });
    job(c, { status: "Reading CI logs" });
    ev(c, { kind: "final" });
    job(c, { state: "cancelled", active: false, error: "Stopped by the user." });
    ev(c, { kind: "turn_started" });
    ev(c, { kind: "final" });
    const line = screen.getByRole("status", { name: "What Forge is doing" });
    await waitFor(() => { expect(line).toHaveTextContent("Stopped"); });
    expect(line).not.toHaveTextContent("Done");
  });

  it("is empty when the bot is idle", async () => {
    open();
    await screen.findByRole("log", { name: /Forge/ });
    const line = await screen.findByRole("status", { name: "What Forge is doing" });
    expect(line.textContent).toBe("");
  });

  it("times work from the shared clock and holds Done for 6 s", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 9_000_000 });
    const { c } = open();
    await screen.findByRole("log", { name: /Forge/ });
    job(c, { status: "Reading CI logs" });
    const line = await screen.findByRole("status", { name: "What Forge is doing" });
    await waitFor(() => { expect(line).toHaveTextContent("Reading CI logs · 0:00"); });
    vi.setSystemTime(9_000_000 + 12_000);
    await waitFor(() => { expect(line).toHaveTextContent("Reading CI logs · 0:12"); });
    job(c, { state: "done", active: false });
    ev(c, { kind: "turn_started" });
    ev(c, { kind: "final" });
    await waitFor(() => { expect(line).toHaveTextContent("Done"); });
    vi.setSystemTime(9_000_000 + 12_000 + 5_000);
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(line).toHaveTextContent("Done");
    vi.setSystemTime(9_000_000 + 12_000 + 6_500);
    await waitFor(() => { expect(line).not.toHaveTextContent("Done"); });
  });
});

describe("the header's line (S07)", () => {
  it("keeps its timer apart from its words, so a long line never loses the time", async () => {
    const { c } = open();
    await screen.findByRole("log", { name: /Forge/ });
    job(c, { status: "Renaming IMG_20190714_183245_HDR_BURST_COVER.jpg and 300 more photos" });
    const header = (await screen.findByRole("heading", { level: 1, name: "Forge" })).closest("header") as HTMLElement;
    await waitFor(() => { expect(header.querySelector('[data-part="time"]')).toHaveTextContent(/^· \d+:\d\d$/); });
  });
});

describe("one activity line everywhere (S07 DoD)", () => {
  it("the header, the Team row, the rail and the Now pill show the same words", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 7_000_000 });
    const c = core({ jobs: [{ id: "j1", session_id: "s_forge", title: "Fix CI", state: "running", status: "Reading CI logs", active: true }] });
    const { history } = open("/team", c, 1600);
    const want = "Reading CI logs · 0:00";
    const side = await waitFor(() => document.querySelector<HTMLElement>('[data-region="side"]') ?? Promise.reject(new Error("no side")));
    await waitFor(() => { expect(within(side).getByText(want)).toBeInTheDocument(); });
    const row = await screen.findByRole("listitem", { name: "Forge" });
    expect(within(row).getByText(want)).toBeInTheDocument();
    const pill = screen.getByRole("button", { name: /^Now/ });
    expect(pill).toHaveTextContent(want);
    act(() => { history.push("/team/forge"); });
    const header = (await screen.findByRole("heading", { level: 1, name: "Forge" })).closest("header") as HTMLElement;
    await waitFor(() => { expect(header).toHaveTextContent(want); });
  });
});
