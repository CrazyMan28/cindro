/**
 * L02 the Stage's tabs and the Code stage through the real app and a FakeCore shaped like a live
 * jarvisd (PLAN L02 build notes): the bot's coding sessions as tabs, a read-only terminal made
 * from the job's steps (xterm, loaded lazily), Allow/Deny, Stop, and telling the agent something.
 */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cliJob, cliSteps, codeCore } from "../../../tests/unit/harness/codeCore";
import { openStage } from "../../../tests/unit/harness/stageCore";
import { stateLabel } from "../../face/faceState";
import { withBrowser } from "../../../tests/unit/harness/codeCore";

const term = vi.hoisted(() => {
  const opts: Record<string, unknown> = {};
  return { written: [] as string[], opts, resets: 0, el: undefined as HTMLElement | undefined };
});
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    options: Record<string, unknown> = {};
    constructor(opts: Record<string, unknown> = {}) { term.opts = opts; this.options = { ...opts }; }
    cols = 80;
    rows = 24;
    open(el: HTMLElement) { term.el = el; }
    write(s: string) { term.written.push(s); }
    writeln(s: string) { term.written.push(`${s}\r\n`); }
    reset() { term.written.length = 0; term.resets += 1; }
    clear() { /* nothing to clear */ }
    loadAddon() { /* the fit addon */ }
    dispose() { /* nothing held */ }
  },
}));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() { /* sized by the browser */ } activate() { /* loaded */ } dispose() { /* nothing held */ } } }));
vi.mock("@xterm/xterm/css/xterm.css", () => ({}));

const code = () => screen.findByRole("region", { name: "Forge's code" });
const terminal = async () => within(await code()).findByRole("log", { name: "Claude Code's terminal" });

afterEach(() => {
  vi.useRealTimers();
  term.written.length = 0;
  term.resets = 0;
});

describe("the Stage's tabs", () => {
  it("the Stage has Computer, Code and Browser tabs, each its own address", async () => {
    const { history } = openStage("/team/forge/task/computer", codeCore());
    const tabs = await screen.findByRole("tablist", { name: "Forge's stage" });
    expect(within(tabs).getByRole("tab", { name: "Computer" })).toHaveAttribute("aria-selected", "true");
    fireEvent.click(within(tabs).getByRole("tab", { name: "Code" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/forge/task/code"); });
    expect(await code()).toBeInTheDocument();
    expect(within(await screen.findByRole("tablist", { name: "Forge's stage" })).getByRole("tab", { name: "Code" })).toHaveAttribute("aria-selected", "true");
  });
});

describe("the Code stage", () => {
  it("lists the bot's coding sessions by agent and title, and says what the open one is doing", async () => {
    openStage("/team/forge/task/code", codeCore());
    const s = await code();
    const sessions = await within(s).findByRole("tablist", { name: "Coding tasks" });
    expect(within(sessions).getByRole("tab", { name: "Claude Code · Fix CI" })).toHaveAttribute("aria-selected", "true");
    expect(s).toHaveTextContent("cindro");
    expect(s).toHaveTextContent("Sam's laptop");
    expect(s).toHaveTextContent("Running tests");
    expect(s).toHaveTextContent("Working");
    expect(s).not.toHaveTextContent("SECRET");
    expect(s).not.toHaveTextContent("cs_");
  });

  it("a bot with no coding sessions says so", async () => {
    openStage("/team/forge/task/code", codeCore({ jobs: [] }));
    expect(await within(await code()).findByText("Forge has no coding tasks yet")).toBeInTheDocument();
  });

  it("?job= opens that session", async () => {
    const c = codeCore({
      jobs: [cliJob(), cliJob({ id: "j2", title: "Write docs", agent_label: "Codex", created: 3000 })],
      steps: { j1: cliSteps("j1"), j2: [] },
    });
    openStage("/team/forge/task/code?job=j2", c);
    const sessions = await within(await code()).findByRole("tablist", { name: "Coding tasks" });
    expect(within(sessions).getByRole("tab", { name: "Codex · Write docs" })).toHaveAttribute("aria-selected", "true");
    await waitFor(() => { expect(c.seen("jobs.get")).toContainEqual({ id: "j2", last: 200 }); });
  });

  it("the terminal shows the agent's words, each tool and its output, and what you said", async () => {
    const c = codeCore();
    openStage("/team/forge/task/code", c);
    const log = await terminal();
    await waitFor(() => { expect(log).toHaveTextContent("I'll run the tests first."); });
    expect(log).toHaveTextContent("▸ Running tests");
    expect(log).toHaveTextContent("12 passed");
    expect(log).toHaveTextContent("› try the other fix");
    expect(log).not.toHaveTextContent("SECRET");
    expect(c.seen("jobs.get")).toEqual([{ id: "j1", last: 200 }]);
    await waitFor(() => { expect(term.written.join("")).toContain("▸ Running tests"); });
  });

  it("reads the steps again when Core says the step count moved", async () => {
    const steps = { j1: cliSteps() };
    const c = codeCore({ steps });
    openStage("/team/forge/task/code", c);
    const log = await terminal();
    await waitFor(() => { expect(log).toHaveTextContent("› try the other fix"); });
    steps.j1.push({ job_id: "j1", seq: 4, call_id: "msg_4", tool: "message", status: "All green now.", args: {}, output: "All green now.", ok: true });
    act(() => { c.emit("job.changed", cliJob({ step_count: 4 })); });
    await waitFor(() => { expect(log).toHaveTextContent("All green now."); });
    expect(c.seen("jobs.get")).toHaveLength(2);
  });

  it("an ended coding task shows on a direct load (Core's seed lists only active jobs)", async () => {
    const c = codeCore({ jobs: [cliJob({ state: "done", active: false })] });
    openStage("/team/forge/task/code", c);
    const sessions = await within(await code()).findByRole("tablist", { name: "Coding tasks" });
    expect(within(sessions).getByRole("tab", { name: "Claude Code · Fix CI" })).toBeInTheDocument();
    expect(c.seen("jobs.list")).toContainEqual({ session_id: "s_forge" });
  });

  it("a tool's output filled in after its step started shows (Core's step count stays the same)", async () => {
    const steps = { j1: cliSteps() };
    steps.j1.push({ job_id: "j1", seq: 4, call_id: "t_4", tool: "Bash", status: "Building", args: {}, output: "", started: 5, ended: 0 });
    const c = codeCore({ jobs: [cliJob({ step_count: 4 })], steps });
    openStage("/team/forge/task/code", c);
    const log = await terminal();
    await waitFor(() => { expect(log).toHaveTextContent("▸ Building"); });
    const last = steps.j1[3];
    if (last) last.output = "built in 3s";
    act(() => { c.emit("job.changed", cliJob({ step_count: 4, status_at: 3000, tail: ["▸ Building", "  built in 3s"] })); });
    await waitFor(() => { expect(log).toHaveTextContent("built in 3s"); });
  });

  it("the same job.changed again reads nothing more", async () => {
    const c = codeCore();
    openStage("/team/forge/task/code", c);
    const log = await terminal();
    await waitFor(() => { expect(log).toHaveTextContent("› try the other fix"); });
    act(() => { c.emit("job.changed", cliJob()); });
    act(() => { c.emit("job.changed", cliJob()); });
    await new Promise((r) => setTimeout(r, 50));
    expect(c.seen("jobs.get")).toHaveLength(1);
  });

  it("a bot whose chat can't be read says so, with Try again (not \"no coding tasks\")", async () => {
    const c = codeCore();
    c.handle("bots.list", () => ({ bots: [{ id: "exec", name: "Cindro", kind: "executive" }, { id: "forge", name: "Forge", kind: "specialist" }] }));
    let fail = true;
    c.handle("bots.standing", (p) => (fail ? { error: { code: "internal", message: "SECRET" } } : { bot_id: p.id, session_id: `s_${String(p.id)}` }));
    openStage("/team/forge/task/code", c);
    const s = await code();
    expect(await within(s).findByText("Couldn't read Forge's coding tasks.")).toBeInTheDocument();
    expect(within(s).queryByText("Forge has no coding tasks yet")).toBeNull();
    fail = false;
    fireEvent.click(within(s).getByRole("button", { name: "Try again" }));
    expect(await within(s).findByRole("tab", { name: "Claude Code · Fix CI" })).toBeInTheDocument();
  });

  it("a step's command shows only in Detailed", async () => {
    openStage("/team/forge/task/code", codeCore({ detail: "detailed" }));
    const log = await terminal();
    await waitFor(() => { expect(log).toHaveTextContent("$ npm test"); });
  });

  it("Stop stops the session (jobs.cancel)", async () => {
    const c = codeCore();
    openStage("/team/forge/task/code", c);
    fireEvent.click(await within(await code()).findByRole("button", { name: "Stop" }));
    await waitFor(() => { expect(c.seen("jobs.cancel")).toEqual([expect.objectContaining({ id: "j1" })]); });
  });

  it("a laptop that went away is said", async () => {
    openStage("/team/forge/task/code", codeCore({ jobs: [cliJob({ device_online: false })] }));
    expect(await within(await code()).findByText("Laptop offline: waiting for it to come back")).toBeInTheDocument();
  });

  it("a permission is asked with Allow and Deny, and the message box waits for the answer", async () => {
    const c = codeCore({ jobs: [cliJob({ state: "needs_input", permission: { summary: "Run npm install" } })] });
    openStage("/team/forge/task/code", c);
    const s = await code();
    expect(await within(s).findByText("Claude Code wants to: Run npm install")).toBeInTheDocument();
    expect(within(s).getByRole("textbox", { name: "Tell Claude Code something…" })).toBeDisabled();
    expect(s).toHaveTextContent("Answer Claude Code first");
    fireEvent.click(within(s).getByRole("button", { name: "Allow" }));
    await waitFor(() => { expect(c.seen("jobs.respond")).toEqual([expect.objectContaining({ id: "j1", allow: true })]); });
  });

  it("Deny says no (jobs.respond allow:false)", async () => {
    const c = codeCore({ jobs: [cliJob({ state: "needs_input", permission: { summary: "Run npm install" } })] });
    openStage("/team/forge/task/code", c);
    fireEvent.click(await within(await code()).findByRole("button", { name: "Deny" }));
    await waitFor(() => { expect(c.seen("jobs.respond")).toEqual([expect.objectContaining({ id: "j1", allow: false })]); });
  });

  it("telling the agent something sends it (jobs.message) and shows it until the agent has it", async () => {
    const c = codeCore();
    openStage("/team/forge/task/code", c);
    const s = await code();
    const box = await within(s).findByRole("textbox", { name: "Tell Claude Code something…" });
    fireEvent.change(box, { target: { value: "use pnpm" } });
    fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
    expect(c.seen("jobs.message")).toEqual([]);
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => { expect(c.seen("jobs.message")).toEqual([{ id: "j1", text: "use pnpm", request_id: expect.any(String) as unknown }]); });
    expect(box).toHaveValue("");
    expect(await within(await terminal()).findByText("› use pnpm")).toBeInTheDocument();
  });

  it("says when the agent may not have got it after 15 s", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const c = codeCore();
    openStage("/team/forge/task/code", c);
    const s = await code();
    const box = await within(s).findByRole("textbox", { name: "Tell Claude Code something…" });
    fireEvent.change(box, { target: { value: "use pnpm" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => { expect(c.seen("jobs.message")).toHaveLength(1); });
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(await within(s).findByText("Claude Code may not have got that.")).toBeInTheDocument();
  });

  it("says nothing more once the agent has it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const steps = { j1: cliSteps() };
    const c = codeCore({ steps });
    openStage("/team/forge/task/code", c);
    const s = await code();
    const box = await within(s).findByRole("textbox", { name: "Tell Claude Code something…" });
    fireEvent.change(box, { target: { value: "use pnpm" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => { expect(c.seen("jobs.message")).toHaveLength(1); });
    steps.j1.push({ job_id: "j1", seq: 4, call_id: "user_4", tool: "user", status: "use pnpm", args: {}, output: "use pnpm", ok: true });
    act(() => { c.emit("job.changed", cliJob({ step_count: 4 })); });
    await waitFor(() => { expect(c.seen("jobs.get")).toHaveLength(2); });
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(within(s).queryByText("Claude Code may not have got that.")).toBeNull();
  });

  it("what you said shows cleaned, like every other line (no escapes, one line per line)", async () => {
    const c = codeCore();
    openStage("/team/forge/task/code", c);
    const s = await code();
    const box = await within(s).findByRole("textbox", { name: "Tell Claude Code something…" });
    fireEvent.change(box, { target: { value: "use\u009b2J pnpm\nand bun" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => { expect(c.seen("jobs.message")).toHaveLength(1); });
    const log = await terminal();
    expect(await within(log).findByText("› use2J pnpm")).toBeInTheDocument();
    expect(within(log).getByText("and bun")).toBeInTheDocument();
    await waitFor(() => { expect(term.written.join("")).toContain("use2J pnpm"); });
    expect(term.written.join("")).not.toContain("\u009b");
  });

  it("the permission's summary and the status line are cleaned of bidi and C1 controls", async () => {
    openStage("/team/forge/task/code", codeCore({ jobs: [cliJob({ state: "needs_input", status: "Asking\u009b2J", permission: { summary: "Run \u202Enpm\u202C install" } })] }));
    const s = await code();
    expect(await within(s).findByText("Claude Code wants to: Run npm install")).toBeInTheDocument();
    expect(s.textContent).not.toMatch(/[\u0080-\u009f\u202a-\u202e]/);
  });

  it("the terminal never opens a link a tool's output wrote", async () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    openStage("/team/forge/task/code", codeCore());
    await waitFor(() => { expect(term.written.join("")).toContain("▸ Running tests"); });
    const handler = term.opts.linkHandler as { activate: (e: unknown, uri: string) => void; allowNonHttpProtocols?: boolean } | undefined;
    expect(handler).toBeDefined();
    expect(handler?.allowNonHttpProtocols).toBe(false);
    handler?.activate(new MouseEvent("click"), "https://evil.example/");
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
  });

  it("saying what an earlier step already said still waits for its own step", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const c = codeCore();
    openStage("/team/forge/task/code", c);
    const s = await code();
    await waitFor(() => { expect(c.seen("jobs.get")).toHaveLength(1); });
    const log = await terminal();
    await waitFor(() => { expect(log).toHaveTextContent("› try the other fix"); });
    const box = await within(s).findByRole("textbox", { name: "Tell Claude Code something…" });
    fireEvent.change(box, { target: { value: "try the other fix" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => { expect(c.seen("jobs.message")).toHaveLength(1); });
    expect(await within(log).findAllByText("› try the other fix")).toHaveLength(2);
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(await within(s).findByText("Claude Code may not have got that.")).toBeInTheDocument();
  });

  it("a refusal is said in words, never Core's", async () => {
    const c = codeCore();
    c.handle("jobs.message", () => ({ error: { code: "ended", message: "SECRET core words" } }));
    openStage("/team/forge/task/code", c);
    const s = await code();
    const box = await within(s).findByRole("textbox", { name: "Tell Claude Code something…" });
    fireEvent.change(box, { target: { value: "hello" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(await within(s).findByText("This task has finished.")).toBeInTheDocument();
    expect(s).not.toHaveTextContent("SECRET");
  });

  it("a finished session has no message box", async () => {
    openStage("/team/forge/task/code", codeCore({ jobs: [cliJob({ state: "done", active: false })] }));
    const s = await code();
    expect(await within(s).findByText("Finished")).toBeInTheDocument();
    expect(within(s).queryByRole("textbox", { name: "Tell Claude Code something…" })).toBeNull();
    expect(within(s).queryByRole("button", { name: "Stop" })).toBeNull();
  });
});

describe("the Code stage by keyboard and in its edge states", () => {
  it("Tab never gets stuck in the terminal: xterm's box is inert, so Tab reaches the message box", async () => {
    openStage("/team/forge/task/code", codeCore());
    await waitFor(() => { expect(term.el).toBeDefined(); });
    expect(term.el).toHaveAttribute("inert");
  });

  it("arrow keys move focus along the coding tasks, and Home and End go to the ends", async () => {
    const c = codeCore({
      jobs: [cliJob(), cliJob({ id: "j2", title: "Write docs", agent_label: "Codex", created: 3000 }), cliJob({ id: "j3", title: "Tidy", agent_label: "Cursor", created: 2000 })],
      steps: { j1: cliSteps("j1"), j2: [], j3: [] },
    });
    const { history } = openStage("/team/forge/task/code", c);
    const sessions = await within(await code()).findByRole("tablist", { name: "Coding tasks" });
    const first = within(sessions).getByRole("tab", { name: "Codex · Write docs" });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowRight" });
    await waitFor(() => { expect(document.activeElement).toHaveAccessibleName("Cursor · Tidy"); });
    expect(history.location.search).toContain("job=j3");
    fireEvent.keyDown(document.activeElement ?? first, { key: "End" });
    await waitFor(() => { expect(document.activeElement).toHaveAccessibleName("Claude Code · Fix CI"); });
    fireEvent.keyDown(document.activeElement ?? first, { key: "Home" });
    await waitFor(() => { expect(document.activeElement).toHaveAccessibleName("Codex · Write docs"); });
  });

  it("Enter while an input method is composing sends nothing", async () => {
    const c = codeCore();
    openStage("/team/forge/task/code", c);
    const box = await within(await code()).findByRole("textbox", { name: "Tell Claude Code something…" });
    fireEvent.change(box, { target: { value: "日本" } });
    fireEvent.keyDown(box, { key: "Enter", keyCode: 229 });
    fireEvent.keyDown(box, { key: "Process" });
    await new Promise((r) => setTimeout(r, 30));
    expect(c.seen("jobs.message")).toEqual([]);
  });

  it("the message box takes at most what Core takes (8000 characters)", async () => {
    openStage("/team/forge/task/code", codeCore());
    const box = await within(await code()).findByRole("textbox", { name: "Tell Claude Code something…" });
    expect(box).toHaveAttribute("maxlength", "8000");
  });

  it("Esc in the message box with words in it keeps them and the Stage; empty, it closes the Stage", async () => {
    const { history } = openStage("/team/forge/task/code", codeCore());
    const box = await within(await code()).findByRole("textbox", { name: "Tell Claude Code something…" });
    fireEvent.change(box, { target: { value: "half a thought" } });
    fireEvent.keyDown(box, { key: "Escape" });
    await new Promise((r) => setTimeout(r, 30));
    expect(history.location.pathname).toBe("/team/forge/task/code");
    expect(box).toHaveValue("half a thought");
    fireEvent.change(box, { target: { value: "" } });
    fireEvent.keyDown(box, { key: "Escape" });
    await waitFor(() => { expect(history.location.pathname).toBe("/team/forge"); });
  });

  it("a task that didn't finish says why", async () => {
    openStage("/team/forge/task/code", codeCore({ jobs: [cliJob({ state: "failed", active: false, error: "The tests\u009b2J would not run" })] }));
    expect(await within(await code()).findByText("The tests2J would not run")).toBeInTheDocument();
  });

  it("a task with no steps says there's no output yet", async () => {
    openStage("/team/forge/task/code", codeCore({ jobs: [cliJob({ state: "done", active: false })], steps: { j1: [] } }));
    expect(await within(await code()).findByText("No output yet")).toBeInTheDocument();
  });

  it("no coding tasks offers to ask the bot to code something, in its chat", async () => {
    const { history } = openStage("/team/forge/task/code", codeCore({ jobs: [] }));
    fireEvent.click(await within(await code()).findByRole("button", { name: "Ask Forge to code something" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/forge"); });
    expect(await screen.findByRole("combobox", { name: "Message Forge" })).toHaveValue("Code something on my laptop: ");
  });

  it("\"may not have got that\" offers to send it again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const c = codeCore();
    openStage("/team/forge/task/code", c);
    const s = await code();
    const box = await within(s).findByRole("textbox", { name: "Tell Claude Code something…" });
    fireEvent.change(box, { target: { value: "use pnpm" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => { expect(c.seen("jobs.message")).toHaveLength(1); });
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    fireEvent.click(await within(s).findByRole("button", { name: "Send again" }));
    await waitFor(() => { expect(c.seen("jobs.message")).toHaveLength(2); });
    expect(c.seen("jobs.message")[1]).toMatchObject({ id: "j1", text: "use pnpm" });
  });

  it("Allow answers once and turns into a Sent receipt at once", async () => {
    const c = codeCore({ jobs: [cliJob({ state: "needs_input", permission: { summary: "Run npm install" } })] });
    openStage("/team/forge/task/code", c);
    const s = await code();
    const allow = await within(s).findByRole("button", { name: "Allow" });
    fireEvent.click(allow);
    fireEvent.click(allow);
    expect(await within(s).findByText("Sent · Allow")).toBeInTheDocument();
    expect(within(s).queryByRole("button", { name: "Deny" })).toBeNull();
    expect(c.seen("jobs.respond")).toHaveLength(1);
  });

  it("while a task waits on you, the bot's face says it needs your OK", async () => {
    openStage("/team/forge/task/code", codeCore({ jobs: [cliJob({ state: "needs_input", permission: { summary: "Run npm install" } })] }));
    expect(await screen.findByRole("img", { name: new RegExp(`^Forge, ${stateLabel("approval")}`) })).toBeInTheDocument();
  });

  it("the controls you hold stay in sight on the Code tab, with Hand back", async () => {
    const c = withBrowser(codeCore());
    openStage("/team/forge/task/browser", c);
    const b = await screen.findByRole("region", { name: "Forge's browser" });
    fireEvent.click(await within(b).findByRole("button", { name: "Take the controls" }));
    await within(b).findByRole("button", { name: "Hand back" });
    fireEvent.click(within(await screen.findByRole("tablist", { name: "Forge's stage" })).getByRole("tab", { name: "Code" }));
    await code();
    fireEvent.click(await screen.findByRole("button", { name: "Hand back" }));
    await waitFor(() => { expect(c.seen("desktop.takeover.end").length).toBeGreaterThan(0); });
  });

  it("once 200 steps slide, a new step is appended, never a full redraw", async () => {
    const many = Array.from({ length: 200 }, (_, i) => ({ job_id: "j1", seq: i + 1, call_id: `m${String(i)}`, tool: "message", status: `line ${String(i + 1)}`, args: {}, output: `line ${String(i + 1)}` }));
    const steps = { j1: many };
    const c = codeCore({ jobs: [cliJob({ step_count: 200 })], steps });
    openStage("/team/forge/task/code", c);
    await waitFor(() => { expect(term.written.join("")).toContain("line 200"); });
    const resets = term.resets;
    steps.j1 = [...many, { job_id: "j1", seq: 201, call_id: "m200", tool: "message", status: "line 201", args: {}, output: "line 201" }];
    act(() => { c.emit("job.changed", cliJob({ step_count: 201 })); });
    await waitFor(() => { expect(term.written.join("")).toContain("line 201"); });
    expect(term.resets).toBe(resets);
  });
});

describe("from the chat", () => {
  it("a coding job card opens its session in the Code stage", async () => {
    const c = codeCore();
    const { history } = openStage("/team/forge", c);
    await screen.findByRole("log", { name: /Forge/ });
    act(() => { c.emit("session.event", { session_id: "s_forge", seq: 1, ts: 1, ev: { kind: "turn_started" } }); });
    act(() => { c.emit("session.event", { session_id: "s_forge", seq: 2, ts: 2, ev: { kind: "tool_call", name: "start_job", call_id: "c1", args: { title: "Fix CI", prompt: "go", agent: "claude" } } }); });
    act(() => { c.emit("session.event", { session_id: "s_forge", seq: 3, ts: 3, ev: { kind: "tool_result", call_id: "c1", ok: true, output: { job_id: "j1", state: "running" } } }); });
    act(() => { c.emit("job.changed", cliJob()); });
    const card = await screen.findByRole("article", { name: "Fix CI" });
    fireEvent.click(await within(card).findByRole("button", { name: "Open Fix CI" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/forge/task/code"); });
    expect(history.location.search).toContain("job=j1");
  });
});
