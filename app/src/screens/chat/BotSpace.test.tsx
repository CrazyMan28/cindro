/**
 * S04 Chat thread (DESIGN §6.5): a bot's one chat, opened from Team. History pages in 60 at a
 * time, the thread is virtualized, Stop shows on reopen while a turn still runs, Copy copies
 * the full text, thinking is timed, Simple/Detailed switches without losing your place, reply
 * chips send through the outbox, the model chip shows what really runs, the executive's chat
 * has the Today strip, and a resume says "Caught up · N new".
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import { App } from "../../app";
import { FakeCore, FakeLink } from "../../protocol/link/FakeLink";
import { memoryStore } from "../../protocol/outbox";

type Obj = Record<string, unknown>;
interface HistRow { seq: number; ts: number; ev: Obj }

const BOTS: Obj[] = [
  { id: "exec", name: "Cindro", kind: "executive", standing_session_id: "s_exec", face: { body: "blob", colour: "#E8EAED", state: "idle" } },
  { id: "forge", name: "Forge", kind: "specialist", standing_session_id: "s_forge", face: { body: "orb", colour: "#7FB3FF", state: "idle" } },
];

const msg = (seq: number, role: string, text: string, extra: Obj = {}): HistRow => ({ seq, ts: 1_000 + seq * 1_000, ev: { kind: "message", role, text, ...extra } });

interface CoreOpts {
  events?: Record<string, HistRow[]>;
  session?: Obj;
  prefs?: Obj;
  /** Return every row whatever the limit (for the 2,000-message thread). */
  unpaged?: boolean;
}

function core(opts: CoreOpts = {}) {
  const c = new FakeCore();
  let prefs: Obj = { boot: true, pins: [], rev: 1, detail: "simple", ...opts.prefs };
  c.handle("ping", () => ({ pong: true }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => ({ bots: BOTS }));
  c.handle("bots.standing", (p) => ({ bot_id: p.id, session_id: p.id === "exec" ? "s_exec" : `s_${String(p.id)}` }));
  c.handle("bots.panel", (p) => ({ bot: { id: p.id }, tasks: [] }));
  // The bot panel beside the chat (S08) reads its action history.
  c.handle("action.list", () => ({ actions: [], metrics: {} }));
  c.handle("jobs.list", () => ({ jobs: [{ id: "j1", title: "Build", state: "running", session_id: "s_forge" }] }));
  c.handle("approval.pending", () => ({
    approvals: [{ approval_id: "ap_1", session_id: "s_forge", question: "Delete the old build?", created_at: 1, expires_at: Date.now() + 3_600_000 }],
  }));
  c.handle("question.list", () => ({ questions: [] }));
  c.handle("phone.calls.list", () => ({ live: [] }));
  c.handle("agents.running", () => ({ agents: [] }));
  c.handle("ui.prefs.get", () => prefs);
  c.handle("ui.prefs.set", (p) => {
    prefs = { ...prefs, ...p, rev: Number(prefs.rev) + 1 };
    return prefs;
  });
  c.handle("session.history", (p) => {
    const sid = String(p.session_id);
    const all = opts.events?.[sid] ?? [];
    const before = typeof p.before_seq === "number" ? p.before_seq : Infinity;
    const older = all.filter((r) => r.seq < before);
    // Like jarvisd: a read with no compact and no before_seq is the whole raw log.
    const windowed = p.compact === true || p.before_seq !== undefined;
    const page = opts.unpaged || !windowed ? older : older.slice(-Number(p.limit ?? 60));
    return { events: page, session: { id: sid, model: "big-model", brain: "api", state: "idle", ...opts.session }, last_seq: all.at(-1)?.seq ?? -1 };
  });
  c.handle("session.cancel", () => ({ ok: true }));
  c.handle("session.send", (p) => {
    // Core echoes the user's message into the session.
    queueMicrotask(() => { c.emit("session.event", { session_id: p.session_id, seq: 900, ts: 900_000, ev: { kind: "message", role: "user", text: p.text } }); });
    return { ok: true, request_id: p.request_id };
  });
  c.handle("devices.overview", () => ({ devices: [] }));
  c.handle("mode.get_active", () => ({ mode: "normal" }));
  c.handle("schedule.list", () => ({ schedules: [{ id: "r1", name: "Morning brief", next_run: Date.now() + 3_600_000 }] }));
  c.handle("checkin.list", () => ({ checkins: [] }));
  c.handle("onboarding.get", () => ({ done: true, objectives: {} }));
  return c;
}

function open(path: string, c = core()) {
  const link = new FakeLink(c, { outbox: memoryStore() });
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App link={link} history={history} />);
  return { c, link, history };
}

const thread = (name: string) => screen.findByRole("log", { name: `Chat with ${name}` });

let writeText: Mock<(text: string) => Promise<void>>;
beforeEach(() => {
  writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});
afterEach(() => { vi.useRealTimers(); });

describe("Chat thread (S04)", () => {
  it("opens the bot's one chat and loads its latest 60 events, capped fields", async () => {
    const { c } = open("/team/forge", core({ events: { s_forge: [msg(0, "user", "hi"), msg(1, "assistant", "Hello, I'm Forge")] } }));
    const log = await thread("Forge");
    await waitFor(() => { expect(log).toHaveTextContent("Hello, I'm Forge"); });
    expect(c.seen("session.history")[0]).toMatchObject({ session_id: "s_forge", compact: true, limit: 60, max_field_chars: 16_000 });
  });

  it("opened from a pressed Team row, every history read is the windowed page (the prefetch shares it)", async () => {
    const rows = Array.from({ length: 70 }, (_, i) => msg(i, i % 2 ? "assistant" : "user", `m${String(i)}`));
    const { c } = open("/team", core({ events: { s_forge: rows } }));
    // The Team row (the side column's Now links to Forge too, S07).
    const link = await within(await screen.findByRole("main")).findByRole("link", { name: /Forge/ });
    fireEvent.pointerDown(link);
    await waitFor(() => { expect(c.seen("session.history").length).toBeGreaterThan(0); });
    fireEvent.click(link);
    const log = await thread("Forge");
    await waitFor(() => { expect(within(log).getByText("m10")).toBeInTheDocument(); });
    for (const p of c.seen("session.history")) expect(p).toMatchObject({ compact: true, limit: 60, max_field_chars: 16_000 });
    // The store holds the windowed page only (60 of 70 rows), and there is more to load.
    expect(within(log).queryByText("m0")).not.toBeInTheDocument();
    expect(within(log).getByRole("button", { name: "Load earlier" })).toBeInTheDocument();
  });

  it("watches an empty chat from before its first event once the page is in, so nothing sent meanwhile is lost", async () => {
    const { c } = open("/team/forge");
    await thread("Forge");
    await waitFor(() => {
      expect(c.seen("session.subscribe").some((p) => (p.since_seq as Obj | undefined)?.s_forge === -1)).toBe(true);
    });
  });

  it("watches again from the page's last seq, so a row that landed after the page is replayed even when a later one came live", async () => {
    const c = core();
    // Core holds 0..2; the page was read when only 0 existed. 1 landed before the watch (lost),
    // 2 arrived live before the page was in.
    const held = [msg(0, "user", "hi"), msg(1, "assistant", "the reply that fell between"), msg(2, "assistant", "and the live one")];
    c.handle("session.history", (p) => {
      queueMicrotask(() => { c.emit("session.event", { session_id: "s_forge", ...held[2] }); });
      return { events: [held[0]], session: { id: p.session_id, model: "big-model", state: "idle" }, last_seq: 0 };
    });
    c.handle("session.subscribe", (p) => {
      const since = (p.since_seq as Obj | undefined)?.s_forge;
      if (typeof since === "number") {
        queueMicrotask(() => {
          for (const r of held) if (r.seq > since) c.emit("session.event", { session_id: "s_forge", ...r });
          c.emit("session.replayed", { session_id: "s_forge", last_seq: 2 });
        });
      }
      return { subscribed: p.session_ids };
    });
    open("/team/forge", c);
    const log = await thread("Forge");
    await waitFor(() => { expect(log).toHaveTextContent("and the live one"); });
    await waitFor(() => { expect(log).toHaveTextContent("the reply that fell between"); });
    expect(c.seen("session.subscribe").some((p) => (p.since_seq as Obj | undefined)?.s_forge === 0)).toBe(true);
  });

  it("opens a given session at /team/$botId/s/$sessionId", async () => {
    const { c } = open("/team/forge/s/s_other", core({ events: { s_other: [msg(0, "assistant", "An older chat")] } }));
    const log = await thread("Forge");
    await waitFor(() => { expect(log).toHaveTextContent("An older chat"); });
    expect(c.seen("session.history")[0]).toMatchObject({ session_id: "s_other" });
  });

  it("loads earlier messages with before_seq when the page came back full", async () => {
    const rows = Array.from({ length: 70 }, (_, i) => msg(i, i % 2 ? "assistant" : "user", `m${String(i)}`));
    const { c } = open("/team/forge", core({ events: { s_forge: rows } }));
    const log = await thread("Forge");
    const more = await within(log).findByRole("button", { name: "Load earlier" });
    fireEvent.click(more);
    await waitFor(() => { expect(c.seen("session.history").some((p) => p.before_seq === 10)).toBe(true); });
    await waitFor(() => { expect(within(log).queryByRole("button", { name: "Load earlier" })).not.toBeInTheDocument(); });
  });

  it("shows Stop on reopen while Core says the turn still runs, and Stopped once it ends", async () => {
    const { c } = open("/team/forge", core({ session: { state: "running" }, events: { s_forge: [msg(0, "user", "build it"), { seq: 1, ts: 2_000, ev: { kind: "turn_started" } }] } }));
    const stop = await screen.findByRole("button", { name: "Stop this reply" });
    fireEvent.click(stop);
    await waitFor(() => { expect(c.seen("session.cancel")[0]).toMatchObject({ session_id: "s_forge" }); });
    act(() => { c.emit("session.event", { session_id: "s_forge", seq: 2, ts: 3_000, ev: { kind: "final", cancelled: true } }); });
    const log = await thread("Forge");
    await waitFor(() => { expect(log).toHaveTextContent("Stopped"); });
    expect(screen.queryByRole("button", { name: "Stop this reply" })).not.toBeInTheDocument();
  });

  it("copies a whole message, even past the 12k on-screen cap, and says it was cut", async () => {
    const long = "y".repeat(12_500);
    open("/team/forge", core({ events: { s_forge: [msg(0, "assistant", long)] } }));
    const log = await thread("Forge");
    await waitFor(() => { expect(log).toHaveTextContent("Showing the first 12,000 characters"); });
    await act(async () => {
      fireEvent.click(within(log).getByRole("button", { name: "Copy" }));
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith(long);
  });

  it("times thinking from Core's timestamps: Thought for 7s", async () => {
    open("/team/forge", core({
      events: {
        s_forge: [
          { seq: 0, ts: 1_000, ev: { kind: "turn_started" } },
          { seq: 1, ts: 2_000, ev: { kind: "thinking", text: "Reading the logs" } },
          { seq: 2, ts: 9_000, ev: { kind: "message", role: "assistant", text: "Found it" } },
        ],
      },
    }));
    const log = await thread("Forge");
    const block = await within(log).findByRole("button", { name: /Thought for 7s/ });
    expect(log).not.toHaveTextContent("Reading the logs");
    fireEvent.click(block);
    await waitFor(() => { expect(log).toHaveTextContent("Reading the logs"); });
  });

  it("counts live thinking up: Thinking… Ns", async () => {
    const { c } = open("/team/forge");
    const log = await thread("Forge");
    const now = Date.now();
    act(() => {
      c.emit("session.event", { session_id: "s_forge", seq: 0, ts: now - 3_000, ev: { kind: "turn_started" } });
      c.emit("session.event", { session_id: "s_forge", seq: 1, ts: now - 3_000, ev: { kind: "thinking", text: "hm" } });
    });
    await waitFor(() => { expect(within(log).getByRole("button", { name: /Thinking… \d+s/ })).toBeInTheDocument(); });
  });

  it("shows tool calls only in Detailed, and saves the choice for this screen", async () => {
    const { c } = open("/team/forge", core({
      events: {
        s_forge: [
          msg(0, "user", "read a.txt"),
          { seq: 1, ts: 2_000, ev: { kind: "tool_call", call_id: "c1", name: "read_file", args: { path: "a.txt" } } },
          { seq: 2, ts: 3_000, ev: { kind: "tool_result", call_id: "c1", ok: true, output: "hello" } },
          msg(3, "assistant", "It says hello"),
        ],
      },
    }));
    const log = await thread("Forge");
    await waitFor(() => { expect(log).toHaveTextContent("It says hello"); });
    expect(log).not.toHaveTextContent("read_file");
    const toggle = screen.getByRole("switch", { name: "Detailed" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    fireEvent.click(toggle);
    await waitFor(() => { expect(log).toHaveTextContent("read_file"); });
    expect(log).toHaveTextContent("It says hello");
    await waitFor(() => { expect(c.seen("ui.prefs.set").at(-1)).toMatchObject({ screens: { chat: "detailed" } }); });
  });

  it("starts in Detailed when this screen was saved that way", async () => {
    open("/team/forge", core({
      prefs: { detail: "simple", screens: { chat: "detailed" } },
      events: { s_forge: [{ seq: 0, ts: 1_000, ev: { kind: "tool_call", call_id: "c1", name: "read_file", args: {} } }] },
    }));
    const log = await thread("Forge");
    await waitFor(() => { expect(log).toHaveTextContent("read_file"); });
    expect(screen.getByRole("switch", { name: "Detailed" })).toHaveAttribute("aria-checked", "true");
  });

  it("sends a reply chip through the outbox and shows it as your message", async () => {
    const { c } = open("/team/forge", core({
      events: { s_forge: [msg(0, "assistant", "Ship it now?", { via: "send_message", suggested_replies: ["Yes", "Not yet"] })] },
    }));
    const chips = await screen.findByRole("group", { name: "Suggested replies" });
    fireEvent.click(within(chips).getByRole("button", { name: "Yes" }));
    await waitFor(() => { expect(c.seen("session.send")[0]).toMatchObject({ session_id: "s_forge", text: "Yes" }); });
    const log = await thread("Forge");
    await waitFor(() => { expect(within(log).getAllByText("Yes").length).toBeGreaterThan(0); });
    await waitFor(() => { expect(screen.queryByRole("group", { name: "Suggested replies" })).not.toBeInTheDocument(); });
  });

  // Core's usage carries token counts only (ApiBrain, the Claude and Codex parsers): the chip shows
  // the session's model. "Running X instead of Y" waits on Core stamping the served model
  // (thread.test.ts "the model chip"; a Core gap in PLAN S04).
  it("shows the model the session runs, and a Core-shaped usage event leaves it there", async () => {
    const { c } = open("/team/forge");
    await waitFor(() => { expect(screen.getByLabelText("Model")).toHaveTextContent("big-model"); });
    act(() => { c.emit("session.event", { session_id: "s_forge", seq: 0, ts: 1_000, ev: { kind: "usage", input_tokens: 1_200, output_tokens: 40 } }); });
    await waitFor(() => { expect(screen.getByLabelText("Model")).toHaveTextContent("big-model"); });
    expect(screen.getByLabelText("Model")).not.toHaveTextContent("instead");
  });

  it("counts live thinking on this app's clock, even when Core's clock is an hour ahead", async () => {
    let t = 50_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => t);
    try {
      const { c } = open("/team/forge");
      const log = await thread("Forge");
      act(() => {
        c.emit("session.event", { session_id: "s_forge", seq: 0, ts: t + 3_600_000, ev: { kind: "turn_started" } });
        c.emit("session.event", { session_id: "s_forge", seq: 1, ts: t + 3_600_000, ev: { kind: "thinking", text: "hm" } });
      });
      await within(log).findByRole("button", { name: /Thinking… 1s/ });
      t += 3_000;
      await within(log).findByRole("button", { name: /Thinking… 3s/ });
    } finally {
      vi.mocked(Date.now).mockRestore();
    }
  });

  it("stops counting thinking once the reply streams", async () => {
    const { c } = open("/team/forge");
    const log = await thread("Forge");
    act(() => {
      c.emit("session.event", { session_id: "s_forge", seq: 0, ts: 1_000, ev: { kind: "turn_started" } });
      c.emit("session.event", { session_id: "s_forge", seq: 1, ts: 2_000, ev: { kind: "thinking", text: "a" } });
      c.emit("session.event", { session_id: "s_forge", seq: 2, ts: 6_000, ev: { kind: "thinking", text: "b" } });
      c.emit("session.event", { session_id: "s_forge", ev: { kind: "message_delta", text: "Here" } });
    });
    await within(log).findByRole("button", { name: /Thought for 4s/ });
  });

  it("in Detailed, a tool row opens to its args and output, and Copy copies the whole output", async () => {
    const out = "line\n".repeat(3_000);
    open("/team/forge", core({
      prefs: { screens: { chat: "detailed" } },
      events: {
        s_forge: [
          { seq: 0, ts: 1_000, ev: { kind: "tool_call", call_id: "c1", name: "read_file", args: { path: "a.txt" } } },
          { seq: 1, ts: 2_000, ev: { kind: "tool_result", call_id: "c1", ok: true, output: out } },
        ],
      },
    }));
    const log = await thread("Forge");
    const row = await within(log).findByRole("button", { name: /read_file/ });
    expect(row).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(row);
    await waitFor(() => { expect(log).toHaveTextContent('{"path":"a.txt"}'); });
    expect(log).toHaveTextContent("Showing the first 12,000 characters");
    await act(async () => {
      fireEvent.click(within(log).getByRole("button", { name: "Copy" }));
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith(out);
  });

  it("keeps the reply you were reading when you stop it, marked Stopped here", async () => {
    const { c } = open("/team/forge");
    const log = await thread("Forge");
    act(() => {
      c.emit("session.event", { session_id: "s_forge", seq: 0, ts: 1_000, ev: { kind: "turn_started" } });
      c.emit("session.event", { session_id: "s_forge", ev: { kind: "message_delta", text: "Here are the release notes" } });
    });
    await waitFor(() => { expect(log).toHaveTextContent("Here are the release notes"); });
    act(() => { c.emit("session.event", { session_id: "s_forge", seq: 1, ts: 2_000, ev: { kind: "final", cancelled: true } }); });
    await waitFor(() => { expect(log).toHaveTextContent("Stopped here"); });
    expect(log).toHaveTextContent("Here are the release notes");
  });

  it("names its Stop for this reply (not the top bar's STOP), with a stop glyph, and Ctrl+. stops the turn", async () => {
    const { c } = open("/team/forge", core({ session: { state: "running" }, events: { s_forge: [{ seq: 0, ts: 1_000, ev: { kind: "turn_started" } }] } }));
    const stop = await screen.findByRole("button", { name: "Stop this reply" });
    expect(stop).toHaveAttribute("aria-keyshortcuts", "Control+.");
    expect(stop.querySelector("svg")).not.toBeNull();
    fireEvent.keyDown(window, { key: ".", ctrlKey: true });
    await waitFor(() => { expect(c.seen("session.cancel")[0]).toMatchObject({ session_id: "s_forge" }); });
  });

  it("Ctrl+. does nothing while no turn runs", async () => {
    const { c } = open("/team/forge", core({ events: { s_forge: [msg(0, "user", "hi")] } }));
    await thread("Forge");
    fireEvent.keyDown(window, { key: ".", ctrlKey: true });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(c.seen("session.cancel")).toHaveLength(0);
  });

  it("carries the bot's face as the shared element the Team face grows from (face:<botId>)", async () => {
    open("/team/forge");
    await thread("Forge");
    const shared = document.querySelectorAll('[data-shared="face:forge"]');
    expect(shared).toHaveLength(1);
    expect(shared[0]?.closest("header")).toContainElement(screen.getByRole("heading", { name: "Forge", level: 1 }));
  });

  it("on Team each bot's face is the shared element once: its pinned face when pinned, else its row's", async () => {
    open("/team", core({ prefs: { pins: ["forge"] } }));
    await screen.findByRole("link", { name: /Cindro/ });
    await waitFor(() => { expect(document.querySelectorAll('[data-shared="face:forge"]')).toHaveLength(1); });
    expect(document.querySelector('[data-shared="face:forge"]')?.closest('[role="toolbar"]')).not.toBeNull();
    expect(document.querySelectorAll('[data-shared="face:exec"]')).toHaveLength(1);
    expect(document.querySelector('[data-shared="face:exec"]')?.closest("a")).not.toBeNull();
  });

  it("says Stopping… once Core takes the stop, until the turn ends", async () => {
    const { c } = open("/team/forge", core({ session: { state: "running" }, events: { s_forge: [{ seq: 0, ts: 1_000, ev: { kind: "turn_started" } }] } }));
    fireEvent.click(await screen.findByRole("button", { name: "Stop this reply" }));
    const log = await thread("Forge");
    await waitFor(() => { expect(log).toHaveTextContent("Stopping…"); });
    act(() => { c.emit("session.event", { session_id: "s_forge", seq: 1, ts: 2_000, ev: { kind: "final", cancelled: true } }); });
    await waitFor(() => { expect(log).not.toHaveTextContent("Stopping…"); });
  });

  it("shows the Today strip only in the executive's chat", async () => {
    open("/team/exec");
    await thread("Cindro");
    const today = await screen.findByRole("region", { name: "Today" });
    await waitFor(() => { expect(today).toHaveTextContent("1 needs you"); });
    expect(today).toHaveTextContent("1 task running");
  });

  it("the Today strip never says 0 tasks running: with nothing running it leaves the count out (S07)", async () => {
    const { c } = open("/team/exec");
    await thread("Cindro");
    const today = await screen.findByRole("region", { name: "Today" });
    await waitFor(() => { expect(today).toHaveTextContent("1 task running"); });
    act(() => { c.emit("job.changed", { id: "j1", title: "Build", state: "done", session_id: "s_forge", active: false }); });
    await waitFor(() => { expect(today).not.toHaveTextContent("running"); });
    expect(today).toHaveTextContent("1 needs you");
  });

  it("remembers a folded Today strip on this device, and its needs-you count leads Home", async () => {
    try {
      open("/team/exec");
      await thread("Cindro");
      const today = await screen.findByRole("region", { name: "Today" });
      await waitFor(() => { expect(within(today).getByRole("link", { name: "1 needs you" })).toHaveAttribute("href", "/home"); });
      fireEvent.click(within(today).getByRole("button", { name: "Hide today" }));
      cleanup();
      open("/team/exec");
      await thread("Cindro");
      expect(await screen.findByRole("button", { name: "Show today" })).toHaveAttribute("aria-expanded", "false");
    } finally {
      localStorage.removeItem("cindro.chat.todayCollapsed");
    }
  });

  it("has no Today strip in a specialist's chat", async () => {
    open("/team/forge");
    await thread("Forge");
    expect(screen.queryByRole("region", { name: "Today" })).not.toBeInTheDocument();
  });

  it("says Caught up · N new when the replay after a reconnect ends", async () => {
    const { c, link } = open("/team/forge", core({ events: { s_forge: [msg(0, "user", "hi"), msg(1, "assistant", "hey")] } }));
    const log = await thread("Forge");
    await waitFor(() => { expect(log).toHaveTextContent("hey"); });
    act(() => { c.emit("session.replayed", { session_id: "s_forge", last_seq: 1 }); });
    expect(screen.queryByRole("button", { name: /Caught up/ })).not.toBeInTheDocument();
    c.drop();
    await waitFor(() => { expect(link.state).toBe("offline"); });
    await act(async () => { await link.retryNow(); });
    act(() => {
      c.emit("session.event", { session_id: "s_forge", seq: 2, ts: 3_000, ev: { kind: "message", role: "assistant", text: "while you were away" } });
      c.emit("session.event", { session_id: "s_forge", seq: 3, ts: 4_000, ev: { kind: "message", role: "assistant", text: "and this" } });
      c.emit("session.replayed", { session_id: "s_forge", last_seq: 3 });
    });
    expect(await screen.findByRole("button", { name: "Caught up · 2 new" })).toBeInTheDocument();
  });

  it("counts only what Simple shows in Caught up (the executive's asides are Detailed only)", async () => {
    const { c, link } = open("/team/forge", core({ events: { s_forge: [msg(0, "user", "hi")] } }));
    const log = await thread("Forge");
    await waitFor(() => { expect(log).toHaveTextContent("hi"); });
    c.drop();
    await waitFor(() => { expect(link.state).toBe("offline"); });
    await act(async () => { await link.retryNow(); });
    act(() => {
      c.emit("session.event", { session_id: "s_forge", seq: 1, ts: 3_000, ev: { kind: "message", role: "assistant", text: "thinking aloud", aside: true } });
      c.emit("session.event", { session_id: "s_forge", seq: 2, ts: 4_000, ev: { kind: "message", role: "assistant", text: "the answer", via: "send_message" } });
      c.emit("session.replayed", { session_id: "s_forge", last_seq: 2 });
    });
    expect(await screen.findByRole("button", { name: "Caught up · 1 new" })).toBeInTheDocument();
  });

  it("shows the reply as it streams", async () => {
    const { c } = open("/team/forge");
    const log = await thread("Forge");
    act(() => {
      c.emit("session.event", { session_id: "s_forge", seq: 0, ts: 1_000, ev: { kind: "turn_started" } });
      c.emit("session.event", { session_id: "s_forge", ev: { kind: "message_delta", text: "Work" } });
      c.emit("session.event", { session_id: "s_forge", ev: { kind: "message_delta", text: "ing on it" } });
    });
    await waitFor(() => { expect(log).toHaveTextContent("Working on it"); });
  });

  // happy-dom has no layout (nothing scrolls), so opening at the newest row is checked in a real
  // browser: tests/e2e/chat.live.spec.ts "a long chat reopens from cache".
  it("draws only a screenful of a 2,000-message chat", async () => {
    const rows = Array.from({ length: 2_000 }, (_, i) => msg(i, i % 2 ? "assistant" : "user", `line ${String(i)}`));
    open("/team/forge", core({ unpaged: true, events: { s_forge: rows } }));
    const log = await thread("Forge");
    await waitFor(() => { expect(within(log).getAllByRole("article").length).toBeGreaterThan(0); });
    expect(within(log).getAllByRole("article").length).toBeLessThan(100);
  });

  it("shows a diff card with its path and line counts", async () => {
    open("/team/forge", core({
      events: { s_forge: [{ seq: 0, ts: 1_000, ev: { kind: "diff", path: "src/a.ts", diff: "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1,2 @@\n-old\n+new\n+more\n" } }] },
    }));
    const log = await thread("Forge");
    const card = await within(log).findByRole("figure", { name: "src/a.ts" });
    expect(card).toHaveTextContent("+2");
    expect(card).toHaveTextContent("−1");
  });

  it("shows an attachment card with its name and size", async () => {
    open("/team/forge", core({
      events: { s_forge: [{ seq: 0, ts: 1_000, ev: { kind: "attachment", file_id: "f1", name: "report.pdf", mime: "application/pdf", size: 2_048 } }] },
    }));
    const log = await thread("Forge");
    const card = await within(log).findByRole("figure", { name: "report.pdf" });
    expect(card).toHaveTextContent("2 KB");
  });

  it("offers a file Core pushed to this chat and fetches it with file.get on Save", async () => {
    const c = core();
    c.handle("file.get", (p) => ({ file_id: p.file_id, name: "build.zip", mime: "application/zip", b64: "UEsDBA==" }));
    const createObjectURL = vi.fn(() => "blob:x");
    Object.defineProperty(URL, "createObjectURL", { value: createObjectURL, configurable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: vi.fn(), configurable: true });
    open("/team/forge", c);
    const log = await thread("Forge");
    act(() => { c.emit("file.offer", { file_id: "fl_1", name: "build.zip", size: 3_145_728, mime: "application/zip", session_id: "s_forge" }); });
    const card = await within(log).findByRole("figure", { name: "build.zip" });
    expect(card).toHaveTextContent("3 MB");
    fireEvent.click(within(card).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(c.seen("file.get")[0]).toEqual({ file_id: "fl_1", session_id: "s_forge" }); });
    await waitFor(() => { expect(createObjectURL).toHaveBeenCalled(); });
  });

  it("shows outlines while the first page loads, never 'Nothing here yet', then the empty state with an action", async () => {
    const c = core();
    c.handle("session.history", () => c.defer());
    // S06: a waiting ask is a card in the chat, so a chat with one isn't empty. None here.
    c.handle("approval.pending", () => ({ approvals: [] }));
    const { history } = open("/team/forge", c);
    const log = await thread("Forge");
    expect(await within(log).findByRole("status", { name: "Loading" })).toBeInTheDocument();
    expect(log).not.toHaveTextContent("Nothing here yet");
    act(() => { c.settle("session.history", { events: [], session: { id: "s_forge", model: "big-model", state: "idle" }, last_seq: -1 }); });
    await waitFor(() => { expect(log).toHaveTextContent("Nothing here yet"); });
    fireEvent.click(within(log).getByRole("button", { name: "Ask Cindro" }));
    await waitFor(() => { expect(history.location.search).toContain("ask"); });
  });

  it("offline with no page on hand, says it can't load the chat (with Retry), not that it's empty", async () => {
    const c = core();
    c.handle("session.history", () => c.defer());
    const { link } = open("/team/forge", c);
    const log = await thread("Forge");
    c.drop();
    await waitFor(() => { expect(link.state).toBe("offline"); });
    await waitFor(() => { expect(log).toHaveTextContent("Can't load this chat"); });
    expect(log).not.toHaveTextContent("Nothing here yet");
    expect(within(log).getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("says so when Core won't give the bot's chat, and Retry asks again", async () => {
    const c = core();
    c.handle("bots.standing", () => ({ error: { code: "not_found", message: "no such bot" } }));
    open("/team/forge", c);
    expect(await screen.findByText("Couldn't open this chat")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => { expect(c.seen("bots.standing").length).toBe(2); });
  });

  it("a failed turn offers Try again, which sends your last message again", async () => {
    const { c } = open("/team/forge", core({
      events: { s_forge: [msg(0, "user", "deploy it"), { seq: 1, ts: 2_000, ev: { kind: "error", message: "The brain didn't answer within 60 s." } }] },
    }));
    const log = await thread("Forge");
    const alert = await within(log).findByRole("alert");
    expect(alert).toHaveTextContent("The brain didn't answer within 60 s.");
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(c.seen("session.send")[0]).toMatchObject({ session_id: "s_forge", text: "deploy it" }); });
  });

  it("a refused Stop says so, and Try again stops again", async () => {
    const c = core({ session: { state: "running" }, events: { s_forge: [{ seq: 0, ts: 1_000, ev: { kind: "turn_started" } }] } });
    c.handle("session.cancel", () => ({ error: { code: "internal", message: "busy" } }));
    open("/team/forge", c);
    fireEvent.click(await screen.findByRole("button", { name: "Stop this reply" }));
    expect(await screen.findByText("Couldn't stop it.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(c.seen("session.cancel").length).toBe(2); });
  });

  it("a refused Save says so, and Try again fetches the file again", async () => {
    const c = core();
    c.handle("file.get", () => ({ error: { code: "not_found", message: "gone" } }));
    open("/team/forge", c);
    const log = await thread("Forge");
    act(() => { c.emit("file.offer", { file_id: "fl_1", name: "build.zip", size: 10, mime: "application/zip", session_id: "s_forge" }); });
    const card = await within(log).findByRole("figure", { name: "build.zip" });
    fireEvent.click(within(card).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Couldn't get that file.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(c.seen("file.get").length).toBe(2); });
  });

  it("a reply chip Core refuses doesn't stay as your message; the chips come back and Try again sends it", async () => {
    const c = core({ events: { s_forge: [msg(0, "assistant", "Ship it now?", { via: "send_message", suggested_replies: ["Yes", "Not yet"] })] } });
    c.handle("session.send", () => ({ error: { code: "bad_request", message: "no" } }));
    open("/team/forge", c);
    const chips = await screen.findByRole("group", { name: "Suggested replies" });
    fireEvent.click(within(chips).getByRole("button", { name: "Yes" }));
    expect(await screen.findByText("Couldn't send that.")).toBeInTheDocument();
    const log = await thread("Forge");
    await waitFor(() => { expect(within(log).queryByText("Sending…")).not.toBeInTheDocument(); });
    expect(within(await screen.findByRole("group", { name: "Suggested replies" })).getByRole("button", { name: "Yes" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(c.seen("session.send").length).toBe(2); });
  });

  it("holds the Detailed switch until Core's prefs are in (a save before would send a partial prefs)", async () => {
    const c = core();
    c.handle("ui.prefs.get", () => c.defer());
    open("/team/forge", c);
    await thread("Forge");
    const toggle = screen.getByRole("switch", { name: "Detailed" });
    expect(toggle).toBeDisabled();
    act(() => { c.settle("ui.prefs.get", { boot: true, pins: [], rev: 1, detail: "simple" }); });
    await waitFor(() => { expect(toggle).toBeEnabled(); });
  });

  it("says 'A side chat with this bot.' only on a side chat, not on the bot's one chat", async () => {
    // Cindro is quiet here (Forge has an approval waiting, which its live line shows).
    open("/team/exec");
    await thread("Cindro");
    expect(screen.queryByText("A side chat with this bot.")).not.toBeInTheDocument();
    cleanup();
    open("/team/exec/s/s_side");
    await thread("Cindro");
    expect(await screen.findByText("A side chat with this bot.")).toBeInTheDocument();
  });

  it("lets the keyboard reach the thread to scroll it", async () => {
    open("/team/forge");
    expect(await thread("Forge")).toHaveAttribute("tabindex", "0");
  });
});
