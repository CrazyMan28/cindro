/**
 * S09 the Inbox through the real app and a FakeCore shaped like a live jarvisd (PLAN S09 build
 * notes): three segments (Needs you, Updates, Messages & calls), each with its filters; rows that
 * act at once and come back with Core's words when Core refuses; a deep link that pulses its row.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../app";
import { FakeCore, FakeLink } from "../../protocol/link/FakeLink";
import { memoryStore } from "../../protocol/outbox";

type Obj = Record<string, unknown>;

const BOTS: Obj[] = [
  { id: "exec", name: "Cindro", kind: "executive", standing_session_id: "s_exec", face: { body: "blob", colour: "#E8EAED", state: "idle" } },
  { id: "forge", name: "Forge", kind: "specialist", standing_session_id: "s_forge", face: { body: "orb", colour: "#7FB3FF", state: "idle" } },
  { id: "scout", name: "Scout", kind: "specialist", standing_session_id: "s_scout", face: { body: "blob", colour: "#F28B82", state: "idle" } },
];

const APPROVAL: Obj = { approval_id: "ap_1", session_id: "s_forge", kind: "tool", question: "Delete the old build folder?", risk: "medium", created_at: 1, expires_at: Date.now() + 3_600_000 };
const QUESTION: Obj = { question_id: "q_1", session_id: "s_scout", question: "Which repo should I watch?", options: ["cindro", "web"] };

interface Opts {
  approvals?: Obj[];
  questions?: Obj[];
  notifications?: Obj[];
  items?: Obj[];
  proposals?: Obj[];
  messages?: Obj[];
  thread?: Obj[];
  calls?: Obj;
}

function core(opts: Opts = {}) {
  const c = new FakeCore();
  c.handle("ping", () => ({ pong: true }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => ({ bots: BOTS }));
  c.handle("bots.standing", (p) => ({ bot_id: p.id, session_id: `s_${String(p.id)}` }));
  c.handle("jobs.list", () => ({ jobs: [] }));
  c.handle("approval.pending", () => ({ approvals: opts.approvals ?? [] }));
  c.handle("question.list", () => ({ questions: opts.questions ?? [] }));
  c.handle("agents.running", () => ({ agents: [] }));
  c.handle("ui.prefs.get", () => ({ boot: true, pins: [], rev: 1, detail: "simple" }));
  c.handle("devices.overview", () => ({ devices: [] }));
  c.handle("mode.get_active", () => ({ mode: "normal" }));
  c.handle("schedule.list", () => ({ schedules: [] }));
  c.handle("checkin.list", () => ({ checkins: [] }));
  c.handle("onboarding.get", () => ({ done: true, objectives: {} }));
  c.handle("ui.manifest.get", () => ({ commands: [] }));
  c.handle("command.list", () => ({ commands: [] }));
  c.handle("plan.status", () => ({ active: false }));
  c.handle("recovery_pin.status", () => ({ set: false, locked_until: 0, usable: true, approval_phones: [] }));
  c.handle("session.history", (p) => ({ events: [], session: { id: p.session_id, model: "m", brain: "api", state: "idle" }, last_seq: -1 }));
  c.handle("notify.list", () => ({ notifications: opts.notifications ?? [] }));
  c.handle("notify.ack", () => ({ ok: true }));
  c.handle("proactive.items.list", () => ({ items: opts.items ?? [] }));
  c.handle("proactive.items.act", () => ({ ok: true }));
  c.handle("review.list", () => ({ proposals: opts.proposals ?? [] }));
  c.handle("review.approve", () => ({ ok: true }));
  c.handle("review.reject", () => ({ ok: true }));
  c.handle("inbox.list", () => ({ messages: opts.messages ?? [] }));
  c.handle("inbox.thread", () => ({ messages: opts.thread ?? opts.messages ?? [] }));
  c.handle("inbox.send", () => ({ id: 99, thread: "t1", wake: "normal" }));
  c.handle("inbox.ack", () => ({ ok: true }));
  c.handle("phone.calls.list", () => opts.calls ?? { bots: [], live: [], reachable: false, recent: [] });
  return c;
}

async function open(path: string, c = core(), width = 1280) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  window.dispatchEvent(new Event("resize"));
  const link = new FakeLink(c, { outbox: memoryStore() });
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App link={link} history={history} />);
  await screen.findByRole("main");
  return { c, link, history };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const main = () => screen.getByRole("main");
const list = (name: string) => within(main()).findByRole("list", { name });

describe("segments (S09)", () => {
  it("has three segments as links, the current one marked; switching changes the URL", async () => {
    const { history } = await open("/inbox/needs-you");
    const segs = await within(main()).findByRole("navigation", { name: "Inbox" });
    const links = within(segs).getAllByRole("link");
    expect(links.map((l) => l.textContent)).toEqual([expect.stringMatching(/^Needs you/), "Updates", "Messages & calls"]);
    expect(within(segs).getByRole("link", { name: /Needs you/ })).toHaveAttribute("aria-current", "page");
    fireEvent.click(within(segs).getByRole("link", { name: "Updates" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/inbox/updates"); });
  });

  it("Needs you counts what waits on the segment", async () => {
    await open("/inbox/updates", core({ approvals: [APPROVAL], questions: [QUESTION] }));
    const segs = await within(main()).findByRole("navigation", { name: "Inbox" });
    await waitFor(() => { expect(within(segs).getByRole("link", { name: /Needs you/ })).toHaveTextContent("2"); });
  });
});

describe("Needs you", () => {
  it("lists approvals and questions with the bot's face and a source line", async () => {
    await open("/inbox/needs-you", core({ approvals: [APPROVAL], questions: [QUESTION] }));
    const rows = await list("Needs you");
    const ap = within(rows).getByText("Delete the old build folder?").closest("li") as HTMLElement;
    expect(ap).toHaveTextContent("Forge · Needs your OK");
    expect(within(ap).getByRole("img", { name: /Forge/ })).toBeInTheDocument();
    const q = within(rows).getByText("Which repo should I watch?").closest("li") as HTMLElement;
    expect(q).toHaveTextContent("Scout · Question");
  });

  it("filters by bot", async () => {
    await open("/inbox/needs-you", core({ approvals: [APPROVAL], questions: [QUESTION] }));
    const rows = await list("Needs you");
    const filters = within(main()).getByRole("group", { name: "Filter" });
    fireEvent.click(within(filters).getByRole("button", { name: "Scout" }));
    expect(within(filters).getByRole("button", { name: "Scout" })).toHaveAttribute("aria-pressed", "true");
    expect(within(rows).queryByText("Delete the old build folder?")).toBeNull();
    expect(within(rows).getByText("Which repo should I watch?")).toBeInTheDocument();
  });

  it("an approval opens its sheet; a question goes to its bot's chat", async () => {
    const { history } = await open("/inbox/needs-you", core({ approvals: [APPROVAL], questions: [QUESTION] }));
    const rows = await list("Needs you");
    fireEvent.click(within(rows).getByRole("button", { name: /Delete the old build folder\?/ }));
    await waitFor(() => { expect(history.location.search).toMatch(/approval=ap_1/); });
    act(() => { history.back(); });
    fireEvent.click(within(await list("Needs you")).getByRole("button", { name: /Which repo should I watch\?/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/scout"); });
  });

  it("empty: Nothing needs you, with See what was handled", async () => {
    const { history } = await open("/inbox/needs-you");
    expect(await within(main()).findByRole("heading", { name: "Nothing needs you" })).toBeInTheDocument();
    fireEvent.click(within(main()).getByRole("button", { name: "See what was handled" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/inbox/updates"); });
  });
});

const NOTES: Obj[] = [
  { id: 1, agent: "exec", kind: "alert", urgency: "high", title: "Build broke", body: "CI is red on main", state: "sent", created: 5, deliver_after: 5, sent_at: 5, payload: {} },
  { id: 2, agent: "exec", kind: "brief", urgency: "normal", title: "Morning brief", body: "3 things today", state: "sent", created: 4, deliver_after: 4, sent_at: 4, payload: {} },
  { id: 3, agent: "exec", kind: "brief", urgency: "normal", title: "Tomorrow's brief", body: "later", state: "queued", created: 3, deliver_after: 9_999_999_999_999, sent_at: 0, payload: {} },
];
const ITEM: Obj = { id: 7, source: "email", kind: "message", sender: "Dana <dana@x.com>", subject: "Lunch on Friday?", summary: "Dana asks about lunch.", urgency: "normal", state: "told", created: 6 };
const REVIEW: Obj = { id: 3, kind: "memory", by: "forge", session_id: "s_forge", payload: { text: "Likes oat milk" }, state: "pending", created: 2 };

describe("Updates", () => {
  it("lists notifications that were sent (not ones still waiting), items and reviews", async () => {
    await open("/inbox/updates", core({ notifications: NOTES, items: [ITEM], proposals: [REVIEW] }));
    const rows = await list("Updates");
    expect(within(rows).getByText("Build broke").closest("li")).toHaveTextContent("Cindro · Alert");
    expect(within(rows).getByText("Morning brief").closest("li")).toHaveTextContent("Cindro · Brief");
    expect(within(rows).queryByText("Tomorrow's brief")).toBeNull();
    expect(within(rows).getByText("Lunch on Friday?").closest("li")).toHaveTextContent("Email · Dana");
    expect(within(rows).getByText("Likes oat milk").closest("li")).toHaveTextContent("Forge · Wants to remember");
  });

  it("filters: Briefs, Alerts, Reviews", async () => {
    await open("/inbox/updates", core({ notifications: NOTES, items: [ITEM], proposals: [REVIEW] }));
    const rows = await list("Updates");
    const filters = within(main()).getByRole("group", { name: "Filter" });
    fireEvent.click(within(filters).getByRole("button", { name: "Briefs" }));
    expect(within(rows).getByText("Morning brief")).toBeInTheDocument();
    expect(within(rows).queryByText("Build broke")).toBeNull();
    fireEvent.click(within(filters).getByRole("button", { name: "Reviews" }));
    expect(within(rows).getByText("Likes oat milk")).toBeInTheDocument();
    expect(within(rows).queryByText("Morning brief")).toBeNull();
    fireEvent.click(within(filters).getByRole("button", { name: "Alerts" }));
    expect(within(rows).getByText("Build broke")).toBeInTheDocument();
  });

  it("opening a notification shows its body and acks it once", async () => {
    const { c } = await open("/inbox/updates", core({ notifications: NOTES }));
    const rows = await list("Updates");
    const btn = within(rows).getByRole("button", { name: /Build broke/ });
    expect(btn).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(btn);
    expect(btn).toHaveAttribute("aria-expanded", "true");
    expect(within(rows).getByText("CI is red on main")).toBeInTheDocument();
    await waitFor(() => { expect(c.seen("notify.ack")).toEqual([{ id: 1 }]); });
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(c.seen("notify.ack")).toHaveLength(1);
  });

  it("an item's chips act at once: Not important takes it away (proactive.items.act)", async () => {
    const { c } = await open("/inbox/updates", core({ items: [ITEM] }));
    const rows = await list("Updates");
    const row = within(rows).getByText("Lunch on Friday?").closest("li") as HTMLElement;
    for (const chip of ["Later", "Done", "Not important", "Always tell me", "Mute sender"]) {
      expect(within(row).getByRole("button", { name: chip })).toBeInTheDocument();
    }
    fireEvent.click(within(row).getByRole("button", { name: "Not important" }));
    expect(within(rows).queryByText("Lunch on Friday?")).toBeNull();
    await waitFor(() => { expect(c.seen("proactive.items.act")).toEqual([{ id: 7, action: "not_important" }]); });
  });

  it("Always tell me keeps the item and says so", async () => {
    const { c } = await open("/inbox/updates", core({ items: [ITEM] }));
    const rows = await list("Updates");
    fireEvent.click(within(rows).getByRole("button", { name: "Always tell me" }));
    await waitFor(() => { expect(c.seen("proactive.items.act")).toEqual([{ id: 7, action: "important_sender" }]); });
    expect(within(rows).getByText("Lunch on Friday?")).toBeInTheDocument();
    expect(await screen.findByText(/always tell you about Dana/i)).toBeInTheDocument();
  });

  it("a chip Core refuses puts the item back with Core's words", async () => {
    const c = core({ items: [ITEM] });
    c.handle("proactive.items.act", () => ({ error: { code: "bad_request", message: "That item has no sender to make a rule for." } }));
    await open("/inbox/updates", c);
    const rows = await list("Updates");
    fireEvent.click(within(rows).getByRole("button", { name: "Mute sender" }));
    expect(await screen.findByText("That item has no sender to make a rule for.")).toBeInTheDocument();
    expect(await within(rows).findByText("Lunch on Friday?")).toBeInTheDocument();
  });

  it("a review: Approve applies it, Reject drops it", async () => {
    const { c } = await open("/inbox/updates", core({ proposals: [REVIEW, { ...REVIEW, id: 4, payload: { text: "Works at night" } }] }));
    const rows = await list("Updates");
    const first = within(rows).getByText("Likes oat milk").closest("li") as HTMLElement;
    fireEvent.click(within(first).getByRole("button", { name: "Approve" }));
    expect(within(rows).queryByText("Likes oat milk")).toBeNull();
    await waitFor(() => { expect(c.seen("review.approve")).toEqual([{ id: 3 }]); });
    const second = within(rows).getByText("Works at night").closest("li") as HTMLElement;
    fireEvent.click(within(second).getByRole("button", { name: "Reject" }));
    await waitFor(() => { expect(c.seen("review.reject")).toEqual([{ id: 4 }]); });
  });

  it("notify.event and proactive.changed read the lists again", async () => {
    const c = core();
    await open("/inbox/updates", c);
    await within(main()).findByRole("heading", { name: "Nothing new" });
    c.handle("notify.list", () => ({ notifications: [NOTES[0]] }));
    act(() => { c.emit("notify.event", { ...NOTES[0], bot_id: "exec" }); });
    expect(await within(main()).findByText("Build broke")).toBeInTheDocument();
    c.handle("proactive.items.list", () => ({ items: [ITEM] }));
    act(() => { c.emit("proactive.changed", { what: "items" }); });
    expect(await within(main()).findByText("Lunch on Friday?")).toBeInTheDocument();
  });
});

const MSGS: Obj[] = [
  { id: 11, from: "forge", to_agent: "user", kind: "msg", body: "CI is green again.", state: "queued", thread: "t1", created: 3, sender_name: "Forge", conversation_bot_id: "forge" },
  { id: 12, from: "scout", to_agent: "user", kind: "result", body: "Found 3 new issues.", state: "acked", thread: "t2", created: 2, sender_name: "Scout", conversation_bot_id: "scout" },
];

describe("Messages & calls", () => {
  it("lists one row per thread, newest message, unread marked", async () => {
    await open("/inbox/messages", core({ messages: [...MSGS, { ...MSGS[0], id: 10, body: "Looking at CI.", created: 1 }] }));
    const rows = await list("Messages & calls");
    expect(within(rows).getAllByRole("listitem")).toHaveLength(2);
    const forge = within(rows).getByText("CI is green again.").closest("li") as HTMLElement;
    expect(forge).toHaveTextContent("Forge");
    expect(forge).toHaveAttribute("data-new", "true");
    expect(within(rows).getByText("Found 3 new issues.").closest("li")).toHaveAttribute("data-new", "false");
  });

  it("opening a thread reads it in place, acks what was new, and Reply sends to the bot", async () => {
    const thread = [{ ...MSGS[0], id: 10, body: "Looking at CI.", created: 1 }, ...MSGS.slice(0, 1)];
    const { c } = await open("/inbox/messages", core({ messages: MSGS, thread }));
    const rows = await list("Messages & calls");
    fireEvent.click(within(rows).getByRole("button", { name: /CI is green again\./ }));
    const t = await within(main()).findByRole("region", { name: "Thread with Forge" });
    expect(within(t).getByText("Looking at CI.")).toBeInTheDocument();
    await waitFor(() => { expect(c.seen("inbox.thread")).toEqual([{ thread: "t1" }]); });
    await waitFor(() => { expect(c.seen("inbox.ack")).toEqual([{ id: 11 }]); });
    fireEvent.change(within(t).getByRole("textbox", { name: "Reply to Forge" }), { target: { value: "Thanks!" } });
    fireEvent.click(within(t).getByRole("button", { name: "Send" }));
    await waitFor(() => { expect(c.seen("inbox.send")).toEqual([{ to: "forge", body: "Thanks!", thread: "t1" }]); });
    expect(await within(t).findByText("Thanks!")).toBeInTheDocument();
  });

  it("inbox.message reads the list again", async () => {
    const c = core();
    await open("/inbox/messages", c);
    await within(main()).findByRole("heading", { name: "No messages yet" });
    c.handle("inbox.list", () => ({ messages: [MSGS[0]] }));
    act(() => { c.emit("inbox.message", MSGS[0]); });
    expect(await within(main()).findByText("CI is green again.")).toBeInTheDocument();
  });

  it("Calls lists recents with the transcript in place", async () => {
    const calls = { bots: [], live: [], reachable: true, recent: [{ id: "c1", bot_id: "forge", direction: "outbound", peer: "+15550100", started_at: 5, duration_s: 65, status: "completed", summary: "Booked the dentist.", transcript: [{ who: "bot", text: "Hi, I'd like to book." }, { who: "peer", text: "Friday at 3?" }] }] };
    await open("/inbox/messages", core({ calls }));
    const filters = await within(main()).findByRole("group", { name: "Filter" });
    fireEvent.click(within(filters).getByRole("button", { name: "Calls" }));
    const rows = await list("Messages & calls");
    const row = within(rows).getByText("Booked the dentist.").closest("li") as HTMLElement;
    expect(row).toHaveTextContent("Forge · Call");
    fireEvent.click(within(row).getByRole("button", { name: /Booked the dentist\./ }));
    expect(within(row).getByText("Friday at 3?")).toBeInTheDocument();
  });

  it("Calls with no phone server leads to setting one up", async () => {
    const { history } = await open("/inbox/messages");
    const filters = await within(main()).findByRole("group", { name: "Filter" });
    fireEvent.click(within(filters).getByRole("button", { name: "Calls" }));
    fireEvent.click(await within(main()).findByRole("button", { name: "Set up phone calls" }));
    await waitFor(() => { expect(history.location.search).toMatch(/sheet=connected/); });
  });

  it("Captures: a dropped file goes to the chosen bot's chat and is listed with where it went", async () => {
    const { link } = await open("/inbox/messages");
    const filters = await within(main()).findByRole("group", { name: "Filter" });
    fireEvent.click(within(filters).getByRole("button", { name: "Captures" }));
    const send = vi.spyOn(link, "send");
    const drop = await within(main()).findByRole("region", { name: "Captures" });
    fireEvent.change(within(drop).getByLabelText("Add a capture"), { target: { files: [new File(["hello"], "receipt.txt", { type: "text/plain" })] } });
    fireEvent.click(await within(drop).findByRole("button", { name: "Send to Forge" }));
    await waitFor(() => { expect(send).toHaveBeenCalledTimes(1); });
    expect(send.mock.calls[0]?.[0]).toMatchObject({ session_id: "s_forge" });
    const rows = await list("Captures");
    expect(within(rows).getByText("receipt.txt").closest("li")).toHaveTextContent(/Forge/);
  });
});

describe("deep link (#10)", () => {
  it("?row= scrolls to that row and pulses it", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    await open("/inbox/updates?row=notify:1", core({ notifications: NOTES }));
    const rows = await list("Updates");
    const row = within(rows).getByText("Build broke").closest("li") as HTMLElement;
    await waitFor(() => { expect(row).toHaveAttribute("data-pulse", "true"); });
    expect(scroll).toHaveBeenCalled();
  });
});

describe("Reviews in words (P08)", () => {
  const P = (id: number, kind: string, payload: Obj): Obj => ({ id, kind, by: "forge", session_id: "s_forge", payload, state: "pending", created: 2 });

  it("a memory change shows was and now, read from Core; never the method or the session", async () => {
    const c = core({ proposals: [P(5, "memory", { _method: "memory.edit", id: "m1", text: "Likes soy milk" })] });
    c.handle("memory.get", () => ({ id: "m1", text: "Likes oat milk", kind: "fact", tags: [], owner: "forge", state: "active" }));
    await open("/inbox/updates", c);
    const rows = await list("Updates");
    const row = (await within(rows).findByText("Likes soy milk")).closest("li") as HTMLElement;
    expect(await within(row).findByText("Likes oat milk")).toBeInTheDocument();
    expect(row).toHaveTextContent(/Was.*Now/);
    expect(row.textContent).not.toMatch(/memory\.edit|_method|s_forge/);
    expect(c.seen("memory.get")).toEqual([{ id: "m1" }]);
  });

  it("forgetting says what would be forgotten", async () => {
    const c = core({ proposals: [P(6, "memory", { _method: "memory.remove", id: "m1" })] });
    c.handle("memory.get", () => ({ id: "m1", text: "Works at night", kind: "fact", tags: [], owner: "forge", state: "active" }));
    await open("/inbox/updates", c);
    const rows = await list("Updates");
    expect(await within(rows).findByText("Forget: Works at night")).toBeInTheDocument();
  });

  it("a new skill shows its name and words", async () => {
    await open("/inbox/updates", core({ proposals: [P(7, "skill", { _method: "skills.create", name: "standup", description: "Writes my standup", body: "…" })] }));
    const rows = await list("Updates");
    expect(await within(rows).findByText("New skill: standup — Writes my standup")).toBeInTheDocument();
  });

  it("a skill change Core can't apply offers only Not now, and says why", async () => {
    const { c } = await open("/inbox/updates", core({ proposals: [P(8, "skill", { _method: "skills.edit", name: "standup", body: "…" })] }));
    const rows = await list("Updates");
    const row = (await within(rows).findByText(/standup/)).closest("li") as HTMLElement;
    expect(within(row).getByText("Cindro Core can't apply changes to a skill yet.")).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "Approve" })).toBeNull();
    fireEvent.click(within(row).getByRole("button", { name: "Not now" }));
    await waitFor(() => { expect(c.seen("review.reject")).toEqual([{ id: 8 }]); });
  });

  it("a new skill whose name is taken (as Core names folders) reads as a replacement, with what it was", async () => {
    const c = core({ proposals: [P(7, "skill", { _method: "skills.create", name: "standup", description: "Writes it from my commits", body: "…" })] });
    c.handle("skills.list", () => ({ skills: [{ name: "Standup", group: "self", description: "Writes my standup", tags: [], self_authored: true, use_count: 2, last_used_at: 0, pinned: false }] }));
    c.handle("skills.list_archived", () => ({ skills: [] }));
    await open("/inbox/updates", c);
    const rows = await list("Updates");
    const row = (await within(rows).findByText("Replace the skill standup")).closest("li") as HTMLElement;
    expect(row).toHaveTextContent(/Was.*Writes my standup.*Now.*Writes it from my commits/);
    expect(row).not.toHaveTextContent("New skill");
    expect(within(row).getByText(/Wants to change a skill/)).toBeInTheDocument();
  });

  it("a forget review is headed as forgetting; while the memory is read it says so; one already gone offers only Not now", async () => {
    const c = core({ proposals: [P(6, "memory", { _method: "memory.remove", id: "m1" })] });
    c.handle("memory.get", () => c.defer());
    await open("/inbox/updates", c);
    const rows = await list("Updates");
    const row = (await within(rows).findByText("Checking what it would forget…")).closest("li") as HTMLElement;
    expect(within(row).getByText(/Wants to forget/)).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "Approve" })).toBeNull();
    c.handle("memory.get", () => ({ error: { code: "not_found", message: "memory not found: m1" } }));
    act(() => { c.settle("memory.get", { error: { code: "not_found", message: "memory not found: m1" } }); });
    expect(await within(row).findByText("That memory is already gone.")).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "Approve" })).toBeNull();
    expect(within(row).getByRole("button", { name: "Not now" })).toBeInTheDocument();
    expect(row.textContent).not.toContain("memory not found");
  });

  it("Core tells every device about a new review (notify.event): the list is read again", async () => {
    const c = core();
    await open("/inbox/updates", c);
    await within(main()).findByRole("heading", { name: "Nothing new" });
    const before = c.seen("review.list").length;
    act(() => { c.emit("notify.event", { kind: "review", proposal_id: 9, title: "Forge wants to remember something" }); });
    await waitFor(() => { expect(c.seen("review.list").length).toBeGreaterThan(before); });
  });
});
