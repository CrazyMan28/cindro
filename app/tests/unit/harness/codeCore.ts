/**
 * L02: a Core shaped like a live jarvisd for the Code and Browser stages (PLAN L02 build notes):
 * Forge has a Claude Code session on Sam's laptop with steps, and a browser on its computer.
 * Host internals (paths, ids, argv) are marked SECRET so a test can say they never show.
 */
import type { FakeCore } from "../../../src/protocol/link/FakeLink";
import { stageCore } from "./stageCore";

export type Obj = Record<string, unknown>;

/** A CLI coding job as `jobs.list` / `job.changed` send it, host internals included. */
export function cliJob(over: Obj = {}): Obj {
  return {
    id: "j1",
    session_id: "s_forge",
    title: "Fix CI",
    state: "running",
    status: "Running tests",
    status_at: 2000,
    active: true,
    agent: "claude_code",
    agent_label: "Claude Code",
    device_id: "dev_SECRET",
    device_name: "Sam's laptop",
    device_online: true,
    external_session: "cs_SECRET",
    worker_session_id: "ws_SECRET",
    repo: "/home/sam/SECRET/cindro",
    worktree: "/home/sam/SECRET/wt-1",
    instructions: "SECRET-INSTRUCTIONS",
    mode: "edit",
    step_count: 3,
    tail: ["▸ Running tests", "  12 passed"],
    created: 1000,
    started: 1000,
    ...over,
  };
}

/** The job's steps, oldest first, as `jobs.get` sends them. */
export function cliSteps(id = "j1"): Obj[] {
  return [
    { job_id: id, seq: 1, call_id: "msg_1", tool: "message", status: "I'll run the tests first.", args: {}, output: "I'll run the tests first.\nThen fix what fails.", started: 1, ended: 1, ok: true },
    { job_id: id, seq: 2, call_id: "t_2", tool: "Bash", status: "Running tests", args: { command: "npm test --SECRET-ARG" }, output: "12 passed\n1 failed", started: 2, ended: 3, ok: false },
    { job_id: id, seq: 3, call_id: "user_3", tool: "user", status: "try the other fix", args: {}, output: "try the other fix", started: 4, ended: 4, ok: true },
  ];
}

export interface CodeCoreOpts {
  jobs?: Obj[];
  steps?: Record<string, Obj[]>;
  detail?: "simple" | "detailed";
}

/** The Stage's Core (stageCore) plus coding jobs and the bot's browser. */
export function codeCore(opts: CodeCoreOpts = {}): FakeCore {
  const c = stageCore();
  const jobs = opts.jobs ?? [cliJob()];
  const steps: Record<string, Obj[]> = opts.steps ?? { j1: cliSteps() };
  if (opts.detail) c.handle("ui.prefs.get", () => ({ boot: true, pins: [], rev: 1, detail: opts.detail, motion: "full", theme: "dark", screens: {} }));
  // As Core: no session → only active jobs (activeJobs()); a session → its latest 50 jobs (or its active ones).
  c.handle("jobs.list", (p) => {
    const sid = typeof p.session_id === "string" ? p.session_id : undefined;
    const activeOnly = p.active_only === true;
    const mine = jobs.filter((j) => (sid === undefined ? j.active === true : j.session_id === sid && (!activeOnly || j.active === true)));
    return { jobs: mine.slice(-50) };
  });
  c.handle("jobs.get", (p) => {
    const id = String(p.id);
    const job = jobs.find((j) => j.id === id);
    if (!job) return { error: { code: "not_found", message: "SECRET no such job" } };
    const all = steps[id] ?? [];
    const last = typeof p.last === "number" ? all.slice(-p.last) : all;
    return { job: { ...job, steps: last } };
  });
  c.handle("jobs.message", (p) => ({ sent: true, id: p.id }));
  c.handle("jobs.respond", (p) => ({ sent: true, id: p.id }));
  c.handle("jobs.cancel", (p) => ({ cancelled: true, id: p.id }));
  return c;
}

/** A tiny valid PNG (1×1), base64. */
export const PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

/** What `desktop.browser status` answers, with the host fields Core passes through. */
export function browserStatus(over: Obj = {}): Obj {
  return { id: 41, windowId: 9001, title: "Example Domain", url: "https://example.com/", active: true, status: "complete", index: 0, can_back: true, can_forward: false, ...over };
}

export const BROWSER_TABS: Obj[] = [
  { id: 41, windowId: 9001, title: "Example Domain", url: "https://example.com/", active: true, status: "complete", index: 0 },
  { id: 42, windowId: 9001, title: "Docs", url: "https://docs.example.com/", active: false, status: "complete", index: 1 },
];

export const SNAPSHOT: Obj[] = [
  { ref: "n0123456789abcdef0123456789abcdef.1", role: "link", name: "More information" },
  { ref: "n0123456789abcdef0123456789abcdef.2", role: "button", name: "Sign in" },
  { ref: "n0123456789abcdef0123456789abcdef.3", role: "textbox", name: "Search" },
  { ref: "n0123456789abcdef0123456789abcdef.4", role: "heading", name: "Example Domain" },
];

/**
 * Adds the bot's browser: reads always answer; changes need the controls (as Core:
 * `user_control_required`), which stageCore's takeover begin/end hold. `fail` refuses an
 * operation with a code.
 */
export function withBrowser(c: FakeCore, fail: Record<string, string> = {}): FakeCore {
  const READS = new Set(["status", "screenshot", "snapshot", "tabs"]);
  c.handle("desktop.browser", (p) => {
    const op = String(p.operation);
    const code = fail[op];
    if (code) return { error: { code, message: "SECRET core words" } };
    const held = c.seen("desktop.takeover.begin").length > c.seen("desktop.takeover.end").length;
    if (!READS.has(op) && !held) return { error: { code: "user_control_required", message: "SECRET take the controls" } };
    switch (op) {
      case "status":
        return browserStatus();
      case "screenshot":
        return { image_b64: PNG_B64 };
      case "tabs":
        return { tabs: BROWSER_TABS };
      case "snapshot":
        return { nodes: SNAPSHOT };
      case "click":
        return { id: 41 };
      default:
        return browserStatus();
    }
  });
  return c;
}
