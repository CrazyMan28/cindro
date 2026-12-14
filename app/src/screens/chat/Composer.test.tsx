/**
 * S05 Composer (DESIGN §6.5 "Status line + composer"): Send and Stop side by side, Queue while
 * a turn runs, outbox bubbles, images with the "can't see images" hint, the `/` menu, the
 * Chat · Plan · Co-worker pill, intent ghost chips, Ctrl+. and a safe IME Enter.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../app";
import { FakeCore, FakeLink } from "../../protocol/link/FakeLink";
import { memoryStore } from "../../protocol/outbox";
import * as haptics from "../../services/haptics";
import * as images from "../../services/images";

type Obj = Record<string, unknown>;
interface HistRow { seq: number; ts: number; ev: Obj }

const BOTS: Obj[] = [
  { id: "exec", name: "Cindro", kind: "executive", standing_session_id: "s_exec", face: { body: "blob", colour: "#E8EAED", state: "idle" } },
  { id: "forge", name: "Forge", kind: "specialist", standing_session_id: "s_forge", face: { body: "orb", colour: "#7FB3FF", state: "idle" } },
];

interface CoreOpts {
  events?: HistRow[];
  /** Core's session row state for s_forge (running keeps the turn going). */
  state?: string;
  model?: string;
  vision?: boolean;
  plan?: Obj;
  send?: (p: Obj) => unknown;
}

const running: HistRow[] = [
  { seq: 0, ts: 1_000, ev: { kind: "message", role: "user", text: "do the thing" } },
  { seq: 1, ts: 1_100, ev: { kind: "turn_started" } },
];

function core(opts: CoreOpts = {}) {
  const c = new FakeCore();
  let plan: Obj = opts.plan ?? { restricted: false, source: "" };
  c.handle("ping", () => ({ pong: true }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => ({ bots: BOTS }));
  c.handle("bots.standing", (p) => ({ bot_id: p.id, session_id: `s_${String(p.id)}` }));
  c.handle("jobs.list", () => ({ jobs: [] }));
  c.handle("approval.pending", () => ({ approvals: [] }));
  c.handle("question.list", () => ({ questions: [] }));
  c.handle("phone.calls.list", () => ({ live: [] }));
  c.handle("agents.running", () => ({ agents: [] }));
  c.handle("ui.prefs.get", () => ({ boot: true, pins: [], rev: 1, detail: "simple" }));
  c.handle("devices.overview", () => ({ devices: [] }));
  c.handle("mode.get_active", () => ({ mode: "normal" }));
  c.handle("schedule.list", () => ({ schedules: [] }));
  c.handle("checkin.list", () => ({ checkins: [] }));
  c.handle("session.history", (p) => {
    const sid = String(p.session_id);
    const events = sid === "s_forge" ? (opts.events ?? []) : [];
    return { events, session: { id: sid, model: opts.model ?? "big-model", brain: "api", state: opts.state ?? "idle" }, last_seq: events.at(-1)?.seq ?? -1 };
  });
  c.handle("session.cancel", () => ({}));
  c.handle("session.send", (p) => (opts.send ? opts.send(p) : { accepted: true }));
  c.handle("session.set_goals", () => ({ ok: true }));
  c.handle("session.switch_brain", () => ({ ok: true }));
  c.handle("session.create", () => ({ session_id: "s_cw1" }));
  c.handle("models.capabilities", () => ({
    models: [{ id: "big-model", provider: "api:x", vision: opts.vision ?? true, tools: true, efforts: [] }],
  }));
  c.handle("model.list", () => ({ brain: "codex", models: ["fast-model", "deep-model"] }));
  c.handle("ui.manifest.get", () => ({
    commands: [
      { name: "new", kind: "session", description: "start a fresh chat session" },
      { name: "stop", kind: "session", description: "cancel the in-flight turn" },
      { name: "goal", kind: "session", description: "set a persistent session goal" },
      { name: "y", kind: "session", description: "approve the pending action" },
      { name: "home", kind: "navigate", target: "home", description: "jump to Home" },
      { name: "canvas", kind: "navigate", target: "canvas", description: "jump to Canvas" },
      { name: "openpr", kind: "verb", verb: "diff.open_pr", description: "push + open a pull request" },
    ],
  }));
  c.handle("command.list", () => ({ commands: [{ name: "watch-video", description: "Watch a video and answer", action_kind: "prompt" }] }));
  c.handle("command.invoke", (p) => ({ prompt: `Watch this: ${String(p.args)}`, executed: false }));
  c.handle("skills.list", () => ({ skills: [{ name: "internal_docs", description: "What Cindro can do" }] }));
  c.handle("skills.invoke", (p) => ({ message: `[skill ${String(p.name)}] ${String(p.args)}` }));
  c.handle("agents.list", () => ({ agents: [{ name: "researcher", description: "Digs into a topic" }] }));
  c.handle("agents.dispatch", () => ({ session_id: "s_ag1" }));
  c.handle("plan.status", () => plan);
  c.handle("plan.enter", () => { plan = { restricted: true, source: "self" }; return {}; });
  c.handle("plan.exit", () => { plan = { restricted: false, source: "" }; return {}; });
  return c;
}

function open(path: string, c = core()) {
  const link = new FakeLink(c, { outbox: memoryStore() });
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App link={link} history={history} />);
  return { c, link, history };
}

const field = (name = "Forge") => screen.findByRole("combobox", { name: `Message ${name}` });
const sendBtn = () => screen.getByRole("button", { name: /^(Send|Queue)$/ });
const log = () => screen.findByRole("log", { name: "Chat with Forge" });
const type = (el: HTMLElement, text: string) => { fireEvent.change(el, { target: { value: text } }); };
const enter = (el: HTMLElement, extra: Obj = {}) => { fireEvent.keyDown(el, { key: "Enter", ...extra }); };

beforeEach(() => {
  vi.spyOn(images, "prepareImage").mockImplementation((file: File) =>
    Promise.resolve({ name: file.name, mime: "image/jpeg", b64: "SU1BR0U=" }));
});
afterEach(() => { vi.restoreAllMocks(); });

describe("Composer (S05)", () => {
  it("sends with Enter through the outbox, with time_zone and a request_id, and clears the field", async () => {
    const { c } = open("/team/forge");
    const f = await field();
    type(f, "hello there");
    enter(f);
    await waitFor(() => { expect(c.seen("session.send")).toHaveLength(1); });
    const sent = c.seen("session.send")[0];
    expect(sent).toMatchObject({ session_id: "s_forge", text: "hello there" });
    expect(typeof sent?.time_zone).toBe("string");
    expect(typeof sent?.request_id).toBe("string");
    expect(f).toHaveValue("");
  });

  it("Shift+Enter makes a new line instead of sending", async () => {
    const { c } = open("/team/forge");
    const f = await field();
    type(f, "line one");
    enter(f, { shiftKey: true });
    await act(async () => { await Promise.resolve(); });
    expect(c.seen("session.send")).toHaveLength(0);
  });

  it("never sends on Enter while an IME is composing", async () => {
    const { c } = open("/team/forge");
    const f = await field();
    type(f, "にほんご");
    enter(f, { isComposing: true });
    enter(f, { keyCode: 229 });
    await act(async () => { await Promise.resolve(); });
    expect(c.seen("session.send")).toHaveLength(0);
  });

  it("does nothing on Enter with an empty field", async () => {
    const { c } = open("/team/forge");
    const f = await field();
    type(f, "   ");
    enter(f);
    await act(async () => { await Promise.resolve(); });
    expect(c.seen("session.send")).toHaveLength(0);
  });

  it("keeps Send and adds Stop beside it while a turn runs; Send reads Queue in the same colour", async () => {
    const { c } = open("/team/forge", core({ events: running, state: "running" }));
    await field();
    const queue = await screen.findByRole("button", { name: "Queue" });
    expect(sendBtn()).toBe(queue);
    const stop = screen.getByRole("button", { name: "Stop", exact: true } as never);
    expect(queue.parentElement).toBe(stop.parentElement);
    const busyClass = queue.className;
    act(() => { c.emit("session.event", { session_id: "s_forge", seq: 2, ts: 2_000, ev: { kind: "final" } }); });
    await waitFor(() => { expect(screen.getByRole("button", { name: "Send" })).toBeInTheDocument(); });
    expect(screen.queryByRole("button", { name: "Stop", exact: true } as never)).toBeNull();
    expect(screen.getByRole("button", { name: "Send" }).className).toBe(busyClass);
  });

  it("Stop and Ctrl+. both stop the turn", async () => {
    const { c } = open("/team/forge", core({ events: running, state: "running" }));
    await field();
    fireEvent.click(await screen.findByRole("button", { name: "Stop", exact: true } as never));
    await waitFor(() => { expect(c.seen("session.cancel")).toHaveLength(1); });
    fireEvent.keyDown(document.body, { key: ".", ctrlKey: true });
    await waitFor(() => { expect(c.seen("session.cancel")).toHaveLength(2); });
  });

  it("says Will send after this step for a message sent mid-turn, until Core echoes it", async () => {
    const { c } = open("/team/forge", core({ events: running, state: "running" }));
    const f = await field();
    type(f, "and also this");
    enter(f);
    const thread = await log();
    await waitFor(() => { expect(thread).toHaveTextContent("Will send after this step"); });
    act(() => { c.emit("session.event", { session_id: "s_forge", seq: 2, ts: 2_000, ev: { kind: "message", role: "user", text: "and also this" } }); });
    await waitFor(() => { expect(thread).not.toHaveTextContent("Will send after this step"); });
    expect(within(thread).getAllByText("and also this")).toHaveLength(1);
  });

  it("shows Waiting to send while offline", async () => {
    const { c } = open("/team/forge");
    const f = await field();
    act(() => { c.refuseKeys(); c.drop(); });
    type(f, "later please");
    enter(f);
    const thread = await log();
    await waitFor(() => { expect(thread).toHaveTextContent("Waiting to send · will send when cindro-core is back"); });
  });

  it("shows Didn't send with Retry and Delete when Core refuses a message", async () => {
    const { c } = open("/team/forge", core({ send: () => ({ error: { code: "bad_request", message: "too long" } }) }));
    const f = await field();
    type(f, "x");
    enter(f);
    const thread = await log();
    await waitFor(() => { expect(thread).toHaveTextContent("Didn't send · too long"); });
    fireEvent.click(within(thread).getByRole("button", { name: "Delete" }));
    await waitFor(() => { expect(thread).not.toHaveTextContent("Didn't send"); });
    expect(c.seen("session.send")).toHaveLength(1);
  });

  it("keeps each chat's draft when you leave and come back", async () => {
    const { history } = open("/team/forge");
    type(await field(), "half a thought");
    act(() => { history.push("/team/exec"); });
    await field("Cindro");
    act(() => { history.push("/team/forge"); });
    expect(await field()).toHaveValue("half a thought");
  });

  it("buzzes on send (the haptics hook)", async () => {
    const buzz = vi.spyOn(haptics, "haptic");
    open("/team/forge");
    const f = await field();
    type(f, "hi");
    enter(f);
    await waitFor(() => { expect(buzz).toHaveBeenCalledWith("send"); });
  });
});

describe("Images (S05)", () => {
  const png = () => new File([new Uint8Array([1, 2, 3])], "shot.png", { type: "image/png" });
  const paste = (el: HTMLElement, file: File) => {
    fireEvent.paste(el, { clipboardData: { items: [{ kind: "file", type: file.type, getAsFile: () => file }], files: [file], types: ["Files"] } });
  };

  it("a pasted image becomes a chip and goes out as images[{mime,b64}]", async () => {
    const { c } = open("/team/forge");
    const f = await field();
    paste(f, png());
    expect(await screen.findByText("shot.png")).toBeInTheDocument();
    type(f, "look");
    enter(f);
    await waitFor(() => { expect(c.seen("session.send")).toHaveLength(1); });
    expect(c.seen("session.send")[0]?.images).toEqual([{ mime: "image/jpeg", b64: "SU1BR0U=" }]);
    expect(screen.queryByText("shot.png")).toBeNull();
  });

  it("a picked image becomes a chip, and Remove takes it off", async () => {
    open("/team/forge");
    await field();
    const input = screen.getByLabelText("Attach images");
    fireEvent.change(input, { target: { files: [png()] } });
    expect(await screen.findByText("shot.png")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove shot.png" }));
    await waitFor(() => { expect(screen.queryByText("shot.png")).toBeNull(); });
  });

  it("warns when the running brain can't see images, and Switch opens the Brains list", async () => {
    open("/team/forge", core({ vision: false }));
    const f = await field();
    paste(f, png());
    expect(await screen.findByText("Forge's brain can't see images")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Switch" }));
    const menu = await screen.findByRole("listbox", { name: "Commands" });
    expect(within(menu).getByRole("option", { name: /deep-model/ })).toBeInTheDocument();
  });

  it("doesn't warn when the brain sees images or isn't listed", async () => {
    open("/team/forge", core({ model: "unlisted-model", vision: false }));
    const f = await field();
    paste(f, png());
    await screen.findByText("shot.png");
    expect(screen.queryByText(/can't see images/)).toBeNull();
  });
});

describe("The / menu (S05)", () => {
  it("lists commands, skills, agents, bots and brains, without new, y or verbs", async () => {
    open("/team/forge");
    const f = await field();
    type(f, "/");
    const menu = await screen.findByRole("listbox", { name: "Commands" });
    for (const name of ["/stop", "/goal", "/home", "/watch-video", "/internal_docs", "/researcher", "@Cindro", "deep-model"]) {
      await waitFor(() => { expect(within(menu).getByRole("option", { name: new RegExp(name.replace("/", "\\/")) })).toBeInTheDocument(); });
    }
    for (const gone of ["/new", "/y", "/openpr", "/canvas"]) {
      expect(within(menu).queryByRole("option", { name: new RegExp(`^${gone.replace("/", "\\/")}\\b`) })).toBeNull();
    }
    expect(f).toHaveAttribute("aria-expanded", "true");
  });

  it("filters by what follows the /, and arrows plus Enter put the pick in the field", async () => {
    open("/team/forge");
    const f = await field();
    type(f, "/wat");
    const menu = await screen.findByRole("listbox", { name: "Commands" });
    await waitFor(() => { expect(within(menu).getAllByRole("option")).toHaveLength(1); });
    fireEvent.keyDown(f, { key: "ArrowDown" });
    enter(f);
    await waitFor(() => { expect(f).toHaveValue("/watch-video "); });
    expect(screen.queryByRole("listbox", { name: "Commands" })).toBeNull();
  });

  it("Esc closes the menu and keeps the text", async () => {
    open("/team/forge");
    const f = await field();
    type(f, "/go");
    await screen.findByRole("listbox", { name: "Commands" });
    fireEvent.keyDown(f, { key: "Escape" });
    await waitFor(() => { expect(screen.queryByRole("listbox", { name: "Commands" })).toBeNull(); });
    expect(f).toHaveValue("/go");
  });

  it("a custom command sends the prompt command.invoke returns", async () => {
    const { c } = open("/team/forge");
    const f = await field();
    type(f, "/watch-video https://example.invalid/v");
    fireEvent.keyDown(f, { key: "Escape" });
    enter(f);
    await waitFor(() => { expect(c.seen("session.send")).toHaveLength(1); });
    expect(c.seen("command.invoke")[0]).toMatchObject({ name: "watch-video", args: "https://example.invalid/v" });
    expect(c.seen("session.send")[0]).toMatchObject({ text: "Watch this: https://example.invalid/v" });
  });

  it("a skill sends the message skills.invoke returns", async () => {
    const { c } = open("/team/forge");
    const f = await field();
    type(f, "/internal_docs what can you do");
    fireEvent.keyDown(f, { key: "Escape" });
    enter(f);
    await waitFor(() => { expect(c.seen("session.send")).toHaveLength(1); });
    expect(c.seen("skills.invoke")[0]).toMatchObject({ name: "internal_docs", args: "what can you do" });
    expect(c.seen("session.send")[0]).toMatchObject({ text: "[skill internal_docs] what can you do" });
  });

  it("an agent is dispatched with the task", async () => {
    const { c } = open("/team/forge");
    const f = await field();
    type(f, "/researcher find prices");
    fireEvent.keyDown(f, { key: "Escape" });
    enter(f);
    await waitFor(() => { expect(c.seen("agents.dispatch")).toHaveLength(1); });
    expect(c.seen("agents.dispatch")[0]).toMatchObject({ agent: "researcher", task: "find prices", parent_session_id: "s_forge" });
    expect(c.seen("session.send")).toHaveLength(0);
  });

  it("/goal sets the chat's goals and /stop stops the turn", async () => {
    const { c } = open("/team/forge");
    const f = await field();
    type(f, "/goal ship the release");
    fireEvent.keyDown(f, { key: "Escape" });
    enter(f);
    await waitFor(() => { expect(c.seen("session.set_goals")[0]).toMatchObject({ session_id: "s_forge", goals: "ship the release" }); });
    type(f, "/stop");
    fireEvent.keyDown(f, { key: "Escape" });
    enter(f);
    await waitFor(() => { expect(c.seen("session.cancel")).toHaveLength(1); });
    expect(c.seen("session.send")).toHaveLength(0);
  });

  it("a brain pick switches this chat's brain at once", async () => {
    const { c } = open("/team/forge");
    const f = await field();
    type(f, "/deep");
    const menu = await screen.findByRole("listbox", { name: "Commands" });
    fireEvent.click(await within(menu).findByRole("option", { name: /deep-model/ }));
    await waitFor(() => { expect(c.seen("session.switch_brain")[0]).toMatchObject({ session_id: "s_forge", brain: "codex", model: "deep-model" }); });
    expect(f).toHaveValue("");
  });

  it("a bot pick opens that bot's chat", async () => {
    const { history } = open("/team/forge");
    const f = await field();
    type(f, "/Cin");
    const menu = await screen.findByRole("listbox", { name: "Commands" });
    fireEvent.click(await within(menu).findByRole("option", { name: /@Cindro/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
  });

  it("a /word that matches nothing is sent as plain text", async () => {
    const { c } = open("/team/forge");
    const f = await field();
    type(f, "/shrug ok");
    fireEvent.keyDown(f, { key: "Escape" });
    enter(f);
    await waitFor(() => { expect(c.seen("session.send")[0]).toMatchObject({ text: "/shrug ok" }); });
  });

  it("the Commands button opens the menu too", async () => {
    open("/team/forge");
    await field();
    fireEvent.click(screen.getByRole("button", { name: "Commands" }));
    expect(await screen.findByRole("listbox", { name: "Commands" })).toBeInTheDocument();
  });
});

describe("Mode pill (S05)", () => {
  it("Plan puts this chat in plan mode and shows it; Chat takes it out", async () => {
    const { c } = open("/team/forge");
    await field();
    const pill = await screen.findByRole("group", { name: "Chat mode" });
    expect(within(pill).getByRole("button", { name: "Chat" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(pill).getByRole("button", { name: "Plan" }));
    await waitFor(() => { expect(c.seen("plan.enter")[0]).toMatchObject({ session_id: "s_forge" }); });
    await waitFor(() => { expect(within(pill).getByRole("button", { name: "Plan" })).toHaveAttribute("aria-pressed", "true"); });
    fireEvent.click(within(pill).getByRole("button", { name: "Chat" }));
    await waitFor(() => { expect(c.seen("plan.exit")[0]).toMatchObject({ session_id: "s_forge" }); });
    await waitFor(() => { expect(within(pill).getByRole("button", { name: "Chat" })).toHaveAttribute("aria-pressed", "true"); });
  });

  it("when Settings put every chat in plan mode, Chat is off and the pill says why", async () => {
    open("/team/forge", core({ plan: { restricted: true, source: "settings" } }));
    await field();
    const pill = await screen.findByRole("group", { name: "Chat mode" });
    await waitFor(() => { expect(within(pill).getByRole("button", { name: "Plan" })).toHaveAttribute("aria-pressed", "true"); });
    expect(within(pill).getByRole("button", { name: "Chat" })).toBeDisabled();
    expect(screen.getByText("Plan mode is on for every chat in Settings")).toBeInTheDocument();
  });

  it("Co-worker starts a co-worker on its own desktop and opens it", async () => {
    const { c, history } = open("/team/forge");
    await field();
    const pill = await screen.findByRole("group", { name: "Chat mode" });
    fireEvent.click(within(pill).getByRole("button", { name: "Co-worker" }));
    await waitFor(() => { expect(c.seen("session.create")[0]).toMatchObject({ profile: "coworker", target: "agent" }); });
    await waitFor(() => { expect(history.location.pathname).toBe("/team/forge/s/s_cw1"); });
  });
});

describe("Intent ghost chips (S05)", () => {
  it("matches the draft to a place in the app, and Tab opens it", async () => {
    const { history } = open("/team/forge");
    const f = await field();
    type(f, "can you open my inbox");
    const chip = await screen.findByRole("button", { name: "↵ Open Inbox" });
    expect(chip).toBeInTheDocument();
    fireEvent.keyDown(f, { key: "Tab" });
    await waitFor(() => { expect(history.location.pathname).toBe("/inbox"); });
  });

  it("keeps the draft after opening the place, and Tab mid-edit just leaves the field", async () => {
    const { history } = open("/team/forge");
    const f = await field();
    type(f, "open my inbox please");
    await screen.findByRole("button", { name: "↵ Open Inbox" });
    (f as HTMLTextAreaElement).setSelectionRange(3, 3);
    fireEvent.keyDown(f, { key: "Tab" });
    await act(async () => { await Promise.resolve(); });
    expect(history.location.pathname).toBe("/team/forge");
    fireEvent.click(screen.getByRole("button", { name: "↵ Open Inbox" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/inbox"); });
    act(() => { history.push("/team/forge"); });
    expect(await field()).toHaveValue("open my inbox please");
  });

  it("shows no chip for ordinary text", async () => {
    open("/team/forge");
    const f = await field();
    type(f, "write me a haiku");
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole("button", { name: /^↵/ })).toBeNull();
  });
});
