/**
 * S09 the Inbox through the real app and a FakeCore shaped like a live jarvisd (PLAN S09 build
 * notes): three segments (Needs you, Updates, Messages & calls), each with its filters; rows that
 * act at once and come back with Core's words when Core refuses; a deep link that pulses its row.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../app";
import { FakeCore, FakeLink } from "../../protocol/link/FakeLink";
import { memoryStore } from "../../protocol/outbox";

/** A mutating call carries Core's idempotency key (a fresh request_id). */
const RID: unknown = expect.any(String);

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
  c.handle("inbox.threads", () => ({ threads: [] }));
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

const scrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  if (scrollIntoView) Object.defineProperty(Element.prototype, "scrollIntoView", scrollIntoView);
  else Reflect.deleteProperty(Element.prototype, "scrollIntoView");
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
    await waitFor(() => { expect(within(rows).queryByText("Delete the old build folder?")).toBeNull(); });
    expect(within(rows).getByText("Which repo should I watch?")).toBeInTheDocument();
  });

  it("an approval opens in place as its card, with Approve and Deny there", async () => {
    await open("/inbox/needs-you", core({ approvals: [APPROVAL], questions: [QUESTION] }));
    const rows = await list("Needs you");
    const btn = within(rows).getByRole("button", { name: /Delete the old build folder\?/ });
    expect(btn).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(btn);
    expect(btn).toHaveAttribute("aria-expanded", "true");
    const row = btn.closest("li") as HTMLElement;
    expect(await within(row).findByRole("button", { name: /^Approve/ })).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: /^Deny/ })).toBeInTheDocument();
  });

  it("a question goes to its bot's chat and marks its card there", async () => {
    const { history } = await open("/inbox/needs-you", core({ approvals: [APPROVAL], questions: [QUESTION] }));
    fireEvent.click(within(await list("Needs you")).getByRole("button", { name: /Which repo should I watch\?/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/scout"); });
    expect(history.location.search).toMatch(/row=question(%3A|:)q_1/);
  });

  it("a question from a side chat goes to that chat, not the bot's main one", async () => {
    const c = core({ questions: [{ ...QUESTION, question_id: "q_2", session_id: "s_side", bot_id: "forge" }] });
    const { history } = await open("/inbox/needs-you", c);
    fireEvent.click(within(await list("Needs you")).getByRole("button", { name: /Which repo should I watch\?/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/forge/s/s_side"); });
    expect(history.location.search).toMatch(/row=question(%3A|:)q_2/);
  });

  it("a row says how long it has really waited (Core's created_at)", async () => {
    await open("/inbox/needs-you", core({ approvals: [{ ...APPROVAL, created_at: Date.now() - 9 * 60_000 }] }));
    const row = within(await list("Needs you")).getByText("Delete the old build folder?").closest("li") as HTMLElement;
    expect(row).toHaveTextContent("9 min");
  });

  it("waiting bots wear the glow; only the newest breathes", async () => {
    await open("/inbox/needs-you", core({ approvals: [APPROVAL], questions: [{ ...QUESTION, created_at: Date.now() }] }));
    const rows = within(await list("Needs you")).getAllByRole("listitem");
    expect(rows.map((r) => r.querySelector("[data-glow]")?.getAttribute("data-glow"))).toEqual(["breathe", "still"]);
  });

  it("the count says what it counts", async () => {
    await open("/inbox/needs-you", core({ approvals: [APPROVAL], questions: [QUESTION] }));
    const segs = await within(main()).findByRole("navigation", { name: "Inbox" });
    expect(await within(segs).findByRole("link", { name: "Needs you, 2 waiting" })).toBeInTheDocument();
  });

  it("empty says what was handled today, and Updates lists it under Handled", async () => {
    const c = core({ approvals: [APPROVAL], questions: [QUESTION] });
    const { history } = await open("/inbox/needs-you", c);
    await list("Needs you");
    act(() => {
      c.emit("approval.resolved", { approval_id: "ap_1", session_id: "s_forge", decision: "approved", by_device: "admin" });
      c.emit("question.resolved", { question_id: "q_1", session_id: "s_scout", reason: "answered" });
    });
    expect(await within(main()).findByRole("heading", { name: "Nothing needs you" })).toBeInTheDocument();
    expect(within(main()).getByText("2 handled today")).toBeInTheDocument();
    fireEvent.click(within(main()).getByRole("button", { name: "See what was handled" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/inbox/updates"); });
    const filters = await within(main()).findByRole("group", { name: "Filter" });
    fireEvent.click(within(filters).getByRole("button", { name: "Handled" }));
    const rows = await list("Updates");
    expect(within(rows).getByText("Delete the old build folder?").closest("li")).toHaveTextContent("Forge · Approved");
    expect(within(rows).getByText("Which repo should I watch?").closest("li")).toHaveTextContent("Scout · Answered");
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
const [ALERT, BRIEF] = NOTES as [Obj, Obj, Obj];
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
    await waitFor(() => { expect(within(rows).queryByText("Build broke")).toBeNull(); });
    fireEvent.click(within(filters).getByRole("button", { name: "Reviews" }));
    expect(within(rows).getByText("Likes oat milk")).toBeInTheDocument();
    await waitFor(() => { expect(within(rows).queryByText("Morning brief")).toBeNull(); });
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

  it("an item's chips: Done and Later in view, the rest under More; Not important takes it away after its Undo time", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { c } = await open("/inbox/updates", core({ items: [ITEM] }));
    const rows = await list("Updates");
    const row = within(rows).getByText("Lunch on Friday?").closest("li") as HTMLElement;
    for (const chip of ["Later", "Done"]) expect(within(row).getByRole("button", { name: chip })).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "Not important" })).toBeNull();
    const more = within(row).getByRole("button", { name: "More" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(more);
    for (const chip of ["Not important", "Always tell me", "Mute sender"]) expect(within(row).getByRole("button", { name: chip })).toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: "Not important" }));
    // The last row leaving ends in the empty state, so look in the page, not the old list.
    expect(within(main()).queryByText("Lunch on Friday?")).toBeNull();
    expect(c.seen("proactive.items.act")).toEqual([]);
    await act(async () => { await vi.advanceTimersByTimeAsync(6_100); });
    await waitFor(() => { expect(c.seen("proactive.items.act")).toEqual([{ id: 7, action: "not_important", request_id: RID }]); });
  });

  it("Always tell me keeps the item and says so", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { c } = await open("/inbox/updates", core({ items: [ITEM] }));
    const rows = await list("Updates");
    fireEvent.click(within(rows).getByRole("button", { name: "More" }));
    fireEvent.click(within(rows).getByRole("button", { name: "Always tell me" }));
    expect(await screen.findByText(/always tell you about Dana/i)).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(6_100); });
    await waitFor(() => { expect(c.seen("proactive.items.act")).toEqual([{ id: 7, action: "important_sender", request_id: RID }]); });
    expect(within(rows).getByText("Lunch on Friday?")).toBeInTheDocument();
  });

  it("a chip Core refuses puts the item back with Core's words and Try again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const c = core({ items: [ITEM] });
    c.handle("proactive.items.act", () => ({ error: { code: "bad_request", message: "That item has no sender to make a rule for." } }));
    await open("/inbox/updates", c);
    const rows = await list("Updates");
    fireEvent.click(within(rows).getByRole("button", { name: "More" }));
    fireEvent.click(within(rows).getByRole("button", { name: "Mute sender" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(6_100); });
    const toast = (await screen.findByText("That item has no sender to make a rule for.")).closest("[role=status], li, div") as HTMLElement;
    const back = (await within(main()).findByText("Lunch on Friday?")).closest("li") as HTMLElement;
    expect(back).toHaveAttribute("data-rollback", "true");
    fireEvent.click(within(toast).getByRole("button", { name: "Try again" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(6_100); });
    await waitFor(() => { expect(c.seen("proactive.items.act")).toHaveLength(2); });
  });

  it("a review: Approve and Reject leave at once and are sent after their Undo time", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { c } = await open("/inbox/updates", core({ proposals: [REVIEW, { ...REVIEW, id: 4, payload: { text: "Works at night" } }] }));
    const rows = await list("Updates");
    const first = within(rows).getByText("Likes oat milk").closest("li") as HTMLElement;
    fireEvent.click(within(first).getByRole("button", { name: "Approve" }));
    await waitFor(() => { expect(within(rows).queryByText("Likes oat milk")).toBeNull(); });
    const second = within(rows).getByText("Works at night").closest("li") as HTMLElement;
    fireEvent.click(within(second).getByRole("button", { name: "Reject" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(6_100); });
    await waitFor(() => { expect(c.seen("review.approve")).toEqual([{ id: 3, request_id: RID }]); });
    await waitFor(() => { expect(c.seen("review.reject")).toEqual([{ id: 4, request_id: RID }]); });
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

describe("Updates shows each thing once, and only what Core really told you (S09 fixes)", () => {
  it("a digested notification is not shown on its own, nor one still queued", async () => {
    const digested = { ...BRIEF, id: 20, title: "Folded into the digest", state: "digested" };
    await open("/inbox/updates", core({ notifications: [ALERT, digested, (NOTES[2] as Obj)] }));
    const rows = await list("Updates");
    expect(within(rows).getByText("Build broke")).toBeInTheDocument();
    expect(within(rows).queryByText("Folded into the digest")).toBeNull();
  });

  it("a notification about a review or an item that is listed is not shown twice", async () => {
    const aboutReview = { id: 30, agent: "exec", kind: "review", title: "Review a proposed memory", body: "", state: "sent", created: 9, sent_at: 9, payload: { proposal_id: 3 } };
    const aboutItem = { id: 31, agent: "exec", kind: "alert", title: "Dana wrote", body: "", state: "sent", created: 9, sent_at: 9, payload: { item_ids: [7] } };
    await open("/inbox/updates", core({ notifications: [aboutReview, aboutItem, ALERT], items: [ITEM], proposals: [REVIEW] }));
    const rows = await list("Updates");
    expect(within(rows).getByText("Likes oat milk")).toBeInTheDocument();
    expect(within(rows).getByText("Lunch on Friday?")).toBeInTheDocument();
    expect(within(rows).queryByText("Review a proposed memory")).toBeNull();
    expect(within(rows).queryByText("Dana wrote")).toBeNull();
  });

  it("acting on an item acks the alert that carried it", async () => {
    const aboutItem = { id: 31, agent: "exec", kind: "alert", title: "Dana wrote", body: "", state: "sent", created: 9, sent_at: 9, payload: { item_ids: [7] } };
    const { c } = await open("/inbox/updates", core({ notifications: [aboutItem], items: [ITEM] }));
    const rows = await list("Updates");
    fireEvent.click(within(rows).getByRole("button", { name: /^Done/ }));
    await waitFor(() => { expect(c.seen("notify.ack")).toEqual([{ id: 31 }]); }, { timeout: 8_000 });
  }, 12_000);

  it("a task_done notification titled with the bot's own name shows its body, as Done", async () => {
    const done = { id: 40, agent: "forge", kind: "task_done", title: "Forge", body: "Fixed the flaky test.", state: "sent", created: 9, sent_at: 9, payload: {} };
    await open("/inbox/updates", core({ notifications: [done] }));
    const rows = await list("Updates");
    const row = within(rows).getByText("Fixed the flaky test.").closest("li") as HTMLElement;
    expect(row).toHaveTextContent("Forge · Done");
    expect(within(row).getByRole("button", { name: /Fixed the flaky test/ })).toBeInTheDocument();
  });

  it("an item not yet triaged (state new) is not shown", async () => {
    await open("/inbox/updates", core({ items: [ITEM, { ...ITEM, id: 8, subject: "Maybe spam", state: "new" }] }));
    const rows = await list("Updates");
    expect(within(rows).getByText("Lunch on Friday?")).toBeInTheDocument();
    expect(within(rows).queryByText("Maybe spam")).toBeNull();
  });

  it("a notification opened and closed stays read (the cache says acked)", async () => {
    await open("/inbox/updates", core({ notifications: [ALERT] }));
    const rows = await list("Updates");
    const btn = within(rows).getByRole("button", { name: /Build broke/ });
    const row = btn.closest("li") as HTMLElement;
    expect(within(row).getByRole("img", { name: "New" })).toBeInTheDocument();
    fireEvent.click(btn);
    await waitFor(() => { expect(within(row).queryByRole("img", { name: "New" })).toBeNull(); });
    fireEvent.click(btn);
    await new Promise((r) => setTimeout(r, 50));
    expect(within(row).queryByRole("img", { name: "New" })).toBeNull();
  });

  it("an item that comes back after Later shows again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const c = core({ items: [ITEM] });
    await open("/inbox/updates", c);
    const rows = await list("Updates");
    fireEvent.click(within(rows).getByRole("button", { name: /^Later/ }));
    expect(within(main()).queryByText("Lunch on Friday?")).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(7_000); });
    await waitFor(() => { expect(c.seen("proactive.items.act")).toHaveLength(1); });
    act(() => { c.emit("proactive.changed", { what: "items" }); });
    expect(await within(main()).findByText("Lunch on Friday?")).toBeInTheDocument();
  });

  it("reviews are read again once one is answered", async () => {
    const { c } = await open("/inbox/updates", core({ proposals: [REVIEW] }));
    const rows = await list("Updates");
    const before = c.seen("review.list").length;
    fireEvent.click(within(rows).getByRole("button", { name: /^Reject/ }));
    await waitFor(() => { expect(c.seen("review.list").length).toBeGreaterThan(before); }, { timeout: 8_000 });
  }, 12_000);
});

describe("Undo, honest rollback and plain words in Updates (S09 fixes)", () => {
  it("Done says so with Undo; Undo brings the item back and nothing is sent", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { c } = await open("/inbox/updates", core({ items: [ITEM] }));
    fireEvent.click(within(await list("Updates")).getByRole("button", { name: "Done" }));
    expect(within(main()).queryByText("Lunch on Friday?")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    expect(await within(main()).findByText("Lunch on Friday?")).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(7_000); });
    expect(c.seen("proactive.items.act")).toEqual([]);
  });

  it("a memory review answered says so with Undo; Undo keeps it waiting", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { c } = await open("/inbox/updates", core({ proposals: [REVIEW] }));
    fireEvent.click(within(await list("Updates")).getByRole("button", { name: "Approve" }));
    expect(await screen.findByText("I'll remember that.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await within(main()).findByText("Likes oat milk")).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(7_000); });
    expect(c.seen("review.approve")).toEqual([]);
  });

  it("a calendar review is never optimistic: Approve goes at once, and a write that needs your OK leads to it", async () => {
    const c = core({ proposals: [{ id: 5, kind: "calendar", by: "forge", payload: { title: "Dentist, Friday 3 pm" }, state: "pending", created: 2 }] });
    c.handle("review.approve", () => ({ ok: true, state: "needs_approval", approval_id: "ap_9" }));
    const { history } = await open("/inbox/updates", c);
    const row = within(await list("Updates")).getByText("Dentist, Friday 3 pm").closest("li") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Approve" }));
    expect(within(main()).getByText("Dentist, Friday 3 pm")).toBeInTheDocument();
    await waitFor(() => { expect(c.seen("review.approve")).toEqual([{ id: 5, request_id: RID }]); });
    await waitFor(() => { expect(history.location.pathname).toBe("/inbox/needs-you"); });
    expect(history.location.search).toMatch(/row=approval(%3A|:)ap_9/);
  });

  it("an item's source line says who and what in plain words, never Core's raw kind", async () => {
    const gh = { id: 9, source: "github", kind: "github.check.failed", sender: "", subject: "CI failed on main", summary: "", state: "told", created: 7 };
    const odd = { id: 10, source: "weird", kind: "weird.kind.x", sender: "", subject: "Something odd", summary: "", state: "told", created: 6 };
    await open("/inbox/updates", core({ items: [ITEM, gh, odd] }));
    const rows = await list("Updates");
    expect(within(rows).getByText("Lunch on Friday?").closest("li")).toHaveTextContent("Cindro · Email · Dana");
    expect(within(rows).getByText("CI failed on main").closest("li")).toHaveTextContent("Cindro · GitHub · Build failed");
    const oddRow = within(rows).getByText("Something odd").closest("li") as HTMLElement;
    expect(oddRow).not.toHaveTextContent("weird.kind.x");
    expect(oddRow).toHaveTextContent("Cindro · Update");
  });

  it("a row's buttons say which row they act on", async () => {
    await open("/inbox/updates", core({ items: [ITEM], proposals: [REVIEW] }));
    const rows = await list("Updates");
    expect(within(rows).getByRole("button", { name: "Done" })).toHaveAccessibleDescription("Lunch on Friday?");
    expect(within(rows).getByRole("button", { name: "Approve" })).toHaveAccessibleDescription("Likes oat milk");
  });

  it("a skill review shows its name and what it does; an urgent alert is marked", async () => {
    const skill = { id: 6, kind: "skill", by: "forge", payload: { name: "vendor-compare", description: "Compares vendor quotes" }, state: "pending", created: 1 };
    await open("/inbox/updates", core({ proposals: [skill], notifications: [ALERT] }));
    const rows = await list("Updates");
    expect(within(rows).getByText("vendor-compare: Compares vendor quotes")).toBeInTheDocument();
    expect(within(rows).getByText("Build broke").closest("li")).toHaveAttribute("data-tone", "urgent");
  });
});

describe("errors are said, not shown as empty (S09 fixes)", () => {
  it("Updates: a list Core can't give says Core's words with Try again", async () => {
    const c = core();
    c.handle("notify.list", () => ({ error: { code: "unavailable", message: "The notification store is unavailable." } }));
    await open("/inbox/updates", c);
    const alert = await within(main()).findByRole("alert");
    expect(alert).toHaveTextContent("The notification store is unavailable.");
    expect(within(main()).queryByRole("heading", { name: "Nothing new" })).toBeNull();
    c.handle("notify.list", () => ({ notifications: [ALERT] }));
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await within(main()).findByText("Build broke")).toBeInTheDocument();
  });

  it("Updates: an older Core without notify.list still ends in the empty state", async () => {
    const c = core();
    c.handle("notify.list", () => ({ error: { code: "unknown_method", message: "notify.list" } }));
    await open("/inbox/updates", c);
    expect(await within(main()).findByRole("heading", { name: "Nothing new" })).toBeInTheDocument();
  });

  it("Messages: a mailbox Core can't read says so with Try again", async () => {
    const c = core();
    c.handle("inbox.list", () => ({ error: { code: "unavailable", message: "team store unavailable" } }));
    await open("/inbox/messages", c);
    const alert = await within(main()).findByRole("alert");
    expect(alert).toHaveTextContent("team store unavailable");
    expect(within(alert).getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("Calls: a call list that fails is an error, not 'Set up phone calls'", async () => {
    const c = core();
    c.handle("phone.calls.list", () => ({ error: { code: "unavailable", message: "The phone server didn't answer." } }));
    await open("/inbox/messages", c);
    fireEvent.click(within(await within(main()).findByRole("group", { name: "Filter" })).getByRole("button", { name: "Calls" }));
    expect(await within(main()).findByRole("alert")).toHaveTextContent("The phone server didn't answer.");
    expect(within(main()).queryByRole("button", { name: "Set up phone calls" })).toBeNull();
  });
});

describe("empty and loading states (S09 fixes)", () => {
  it("a filter that matches nothing says so, with Show all", async () => {
    await open("/inbox/updates", core({ notifications: [ALERT] }));
    await list("Updates");
    fireEvent.click(within(main()).getByRole("button", { name: "Reviews" }));
    expect(await within(main()).findByRole("heading", { name: "Nothing here" })).toBeInTheDocument();
    fireEvent.click(within(main()).getByRole("button", { name: "Show all" }));
    expect(await within(main()).findByText("Build broke")).toBeInTheDocument();
  });

  it("acting on the last row ends in Nothing new", async () => {
    await open("/inbox/updates", core({ proposals: [REVIEW] }));
    const rows = await list("Updates");
    fireEvent.click(within(rows).getByRole("button", { name: /^Reject/ }));
    expect(await within(main()).findByRole("heading", { name: "Nothing new" })).toBeInTheDocument();
  });

  it("while Core is still answering, Updates shows outlines, not nothing", async () => {
    const c = core();
    c.handle("notify.list", () => c.defer());
    await open("/inbox/updates", c);
    expect(await within(main()).findByRole("status", { name: "Loading" })).toBeInTheDocument();
  });

  it("Captures with nothing captured says so", async () => {
    await open("/inbox/messages");
    fireEvent.click(within(await within(main()).findByRole("group", { name: "Filter" })).getByRole("button", { name: "Captures" }));
    expect(await within(main()).findByRole("heading", { name: "Nothing captured yet" })).toBeInTheDocument();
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
    expect(await within(t).findByText("Looking at CI.")).toBeInTheDocument();
    await waitFor(() => { expect(c.seen("inbox.thread")).toEqual([{ thread: "t1" }]); });
    await waitFor(() => { expect(c.seen("inbox.ack")).toEqual([{ id: 11 }]); });
    fireEvent.change(within(t).getByRole("textbox", { name: "Reply to Forge" }), { target: { value: "Thanks!" } });
    fireEvent.click(within(t).getByRole("button", { name: "Send" }));
    await waitFor(() => { expect(c.seen("inbox.send")).toEqual([{ to: "forge", body: "Thanks!", thread: "t1", request_id: RID }]); });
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

  it("Calls lists recents as Core sends them, the transcript in place with who said each line", async () => {
    const calls = { bots: [], live: [], reachable: true, recent: [{ call_id: "c1", bot_id: "forge", bot_name: "Forge", peer: "101", peer_label: "Phone line", direction: "outbound", state: "ended", outcome: "completed", reason: "Book the dentist", started_at: 5, answered_at: 6, ended_at: 70, duration_s: 65, transcript: ["Bot: Hi, I'd like to book.", "Caller: Friday at 3?"] }] };
    await open("/inbox/messages", core({ calls }));
    const filters = await within(main()).findByRole("group", { name: "Filter" });
    fireEvent.click(within(filters).getByRole("button", { name: "Calls" }));
    const rows = await list("Messages & calls");
    const row = within(rows).getByText("Book the dentist").closest("li") as HTMLElement;
    expect(row).toHaveTextContent("Forge · Call · 1 min");
    expect(row).not.toHaveTextContent("101");
    fireEvent.click(within(row).getByRole("button", { name: /Book the dentist/ }));
    const said = within(row).getByText("Friday at 3?").closest("li") as HTMLElement;
    expect(said).toHaveAttribute("data-who", "peer");
    expect(said).toHaveTextContent("Phone line");
    const bot = within(row).getByText("Hi, I'd like to book.").closest("li") as HTMLElement;
    expect(bot).toHaveAttribute("data-who", "bot");
    expect(bot).toHaveTextContent("Forge");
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

describe("threads reply to who wrote, show who said what, and the team's own threads (S09 fixes)", () => {
  it("a worker's message is answered to the worker, not its parent, and its bubbles say who wrote", async () => {
    const msg = { id: 21, from: "w1", to_agent: "user", kind: "msg", body: "Found 3 failing tests.", state: "queued", thread: "t3", created: 3, sender_name: "Forge's helper", conversation_bot_id: "forge" };
    const { c } = await open("/inbox/messages", core({ messages: [msg] }));
    fireEvent.click(within(await list("Messages & calls")).getByRole("button", { name: /Found 3 failing tests/ }));
    const t = await within(main()).findByRole("region", { name: "Thread with Forge" });
    const bubble = (await within(t).findByText("Found 3 failing tests.")).closest("li") as HTMLElement;
    expect(bubble).toHaveTextContent("Forge's helper");
    const box = within(t).getByRole("textbox", { name: "Reply to Forge" });
    expect(box).toHaveAttribute("placeholder", "Reply to Forge");
    fireEvent.change(box, { target: { value: "Which ones?" } });
    fireEvent.click(within(t).getByRole("button", { name: "Send" }));
    await waitFor(() => { expect(c.seen("inbox.send")).toEqual([{ to: "w1", body: "Which ones?", thread: "t3", request_id: RID }]); });
  });

  it("a message from the system has no Reply; one you sent yourself is not a thread from a bot", async () => {
    const sys = { id: 22, from: "system", to_agent: "user", kind: "msg", body: "Backups finished.", state: "acked", thread: "t4", created: 3, sender_name: "", conversation_bot_id: "" };
    const self = { id: 23, from: "user", to_agent: "user", kind: "escalation", body: "Note to self", state: "queued", thread: "t5", created: 4, sender_name: "", conversation_bot_id: "" };
    await open("/inbox/messages", core({ messages: [sys, self], thread: [sys] }));
    const rows = await list("Messages & calls");
    expect(within(rows).queryByText("Note to self")).toBeNull();
    fireEvent.click(within(rows).getByRole("button", { name: /Backups finished/ }));
    const t = await within(main()).findByRole("region", { name: /Thread with/ });
    expect(await within(t).findByText("Backups finished.")).toBeInTheDocument();
    expect(within(t).queryByRole("textbox")).toBeNull();
  });

  it("an escalation thread shows what was said to you, not the bots' side talk", async () => {
    const toUser = { id: 31, from: "forge", to_agent: "user", kind: "escalation", body: "Need help with CI.", state: "queued", thread: "t6", created: 2, sender_name: "Forge", conversation_bot_id: "forge" };
    const thread = [{ ...toUser, id: 30, to_agent: "exec" }, toUser, { ...toUser, id: 32, from: "exec", to_agent: "forge", body: "On it." }];
    await open("/inbox/messages", core({ messages: [toUser], thread }));
    fireEvent.click(within(await list("Messages & calls")).getByRole("button", { name: /Need help with CI/ }));
    const t = await within(main()).findByRole("region", { name: "Thread with Forge" });
    expect(await within(t).findAllByText("Need help with CI.")).toHaveLength(1);
    expect(within(t).queryByText("On it.")).toBeNull();
  });

  it("the same reply twice shows twice; Core's copy replaces the one shown at once", async () => {
    const c = core({ messages: MSGS, thread: MSGS.slice(0, 1) });
    let next = 99;
    const sent: Obj[] = [];
    c.handle("inbox.send", (p) => {
      const id = next++;
      sent.push({ id, from: "user", to_agent: "forge", kind: "msg", body: p.body, state: "queued", thread: "t1", created: 10 + id, sender_name: "", conversation_bot_id: "" });
      return { id, thread: "t1", wake: "normal" };
    });
    c.handle("inbox.thread", () => ({ messages: [...MSGS.slice(0, 1), ...sent.slice(0, 1)] }));
    await open("/inbox/messages", c);
    fireEvent.click(within(await list("Messages & calls")).getByRole("button", { name: /CI is green again\./ }));
    const t = await within(main()).findByRole("region", { name: "Thread with Forge" });
    const box = await within(t).findByRole("textbox", { name: "Reply to Forge" });
    fireEvent.change(box, { target: { value: "ok" } });
    fireEvent.click(within(t).getByRole("button", { name: "Send" }));
    await waitFor(() => { expect(c.seen("inbox.thread").length).toBeGreaterThan(1); });
    await waitFor(() => { expect(within(t).getAllByText("ok")).toHaveLength(1); });
    fireEvent.change(box, { target: { value: "ok" } });
    fireEvent.click(within(t).getByRole("button", { name: "Send" }));
    await waitFor(() => { expect(within(t).getAllByText("ok")).toHaveLength(2); });
  });

  it("a thread still loading says so", async () => {
    const c = core({ messages: MSGS });
    c.handle("inbox.thread", () => c.defer());
    await open("/inbox/messages", c);
    const btn = within(await list("Messages & calls")).getByRole("button", { name: /CI is green again\./ });
    fireEvent.click(btn);
    const t = await within(main()).findByRole("region", { name: "Thread with Forge" });
    expect(t).toHaveAttribute("aria-busy", "true");
    expect(btn).toHaveAttribute("aria-controls", t.id);
  });

  it("threads between bots (inbox.threads) show under Messages, read-only", async () => {
    const c = core();
    c.handle("inbox.threads", (p) => ({ threads: p.agent === "exec" || p.agent === "forge" ? [{ thread: "t-x", last_id: 5, messages: 1, queued: 0 }] : [] }));
    c.handle("inbox.thread", (p) => ({ messages: p.thread === "t-x" ? [{ id: 5, from: "forge", to_agent: "exec", kind: "msg", body: "CI is green again.", state: "delivered", thread: "t-x", created: 9 }] : [] }));
    await open("/inbox/messages", c);
    const rows = await list("Messages & calls");
    const row = (await within(rows).findByText("CI is green again.")).closest("li") as HTMLElement;
    expect(row).toHaveTextContent("Forge → Cindro");
    expect(rows.querySelectorAll('[data-row^="thread:"]')).toHaveLength(1);
    fireEvent.click(within(row).getByRole("button", { name: /CI is green again/ }));
    const t = await within(main()).findByRole("region", { name: "Forge → Cindro" });
    expect((await within(t).findByText("CI is green again.")).closest("li")).toHaveTextContent("Forge");
    expect(within(t).queryByRole("textbox")).toBeNull();
  });
});

describe("the team's threads are read again on open (Core sends nothing when a bot messages a bot)", () => {
  it("going back to Messages shows a thread that started meanwhile", async () => {
    const c = core();
    const { history } = await open("/inbox/messages", c);
    // (Captures from other tests may share All, so wait on Core, not on the empty state.)
    await waitFor(() => { expect(c.seen("inbox.threads").length).toBeGreaterThan(0); });
    expect(within(main()).queryByText("Tests are green.")).toBeNull();
    c.handle("inbox.threads", (p) => ({ threads: p.agent === "exec" ? [{ thread: "t-y", last_id: 6, messages: 1, queued: 0 }] : [] }));
    c.handle("inbox.thread", () => ({ messages: [{ id: 6, from: "forge", to_agent: "exec", kind: "msg", body: "Tests are green.", state: "queued", thread: "t-y", created: 9 }] }));
    const nav = within(main()).getByRole("navigation", { name: "Inbox" });
    fireEvent.click(within(nav).getByRole("link", { name: "Updates" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/inbox/updates"); });
    fireEvent.click(within(nav).getByRole("link", { name: "Messages & calls" }));
    expect(await within(main()).findByText("Tests are green.")).toBeInTheDocument();
  });
});

describe("Captures say what happened to each file (S09 fixes)", () => {
  const pickCaptures = async () => {
    fireEvent.click(within(await within(main()).findByRole("group", { name: "Filter" })).getByRole("button", { name: "Captures" }));
    return within(main()).findByRole("region", { name: "Captures" });
  };
  const addFile = (drop: HTMLElement, f: File) => { fireEvent.change(within(drop).getByLabelText("Add a capture"), { target: { files: [f] } }); };

  it("a send Core refuses says so with Core's words, Retry and Discard, never Waiting", async () => {
    const c = core();
    c.handle("session.send", () => ({ error: { code: "bad_request", message: "That message is too large." } }));
    const { link } = await open("/inbox/messages", c);
    const drop = await pickCaptures();
    addFile(drop, new File(["hello"], "refused.txt", { type: "text/plain" }));
    // Captures from earlier tests are still listed (they live in this app): act on this one's row.
    const row = (await within(drop).findByText("refused.txt")).closest("li") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Send to Forge" }));
    expect(await within(row).findByText("Didn't send: That message is too large.")).toBeInTheDocument();
    expect(within(row).queryByText("Waiting")).toBeNull();
    expect(await screen.findByText("That message is too large.")).toBeInTheDocument();
    const retry = vi.spyOn(link, "retrySend");
    fireEvent.click(within(row).getByRole("button", { name: "Retry" }));
    await waitFor(() => { expect(retry).toHaveBeenCalledTimes(1); });
    fireEvent.click(await within(row).findByRole("button", { name: "Discard" }));
    await waitFor(() => { expect(within(row).queryByText(/Didn't send/)).toBeNull(); });
    expect(within(row).getByRole("button", { name: "Send to Forge" })).toBeInTheDocument();
  });

  it("a file of a kind it can't send says so in its own words", async () => {
    await open("/inbox/messages");
    const drop = await pickCaptures();
    addFile(drop, new File(["%PDF"], "report.pdf", { type: "application/pdf" }));
    expect(await screen.findByText("Only pictures and text files can be sent from here for now.")).toBeInTheDocument();
  });

  it("Archive has Undo, which brings the capture back with its bytes", async () => {
    await open("/inbox/messages");
    const drop = await pickCaptures();
    addFile(drop, new File(["hello"], "keep.txt", { type: "text/plain" }));
    const row = (await within(drop).findByText("keep.txt")).closest("li") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Archive" }));
    await waitFor(() => { expect(within(main()).queryByText("keep.txt")).toBeNull(); });
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    const back = (await within(main()).findByText("keep.txt")).closest("li") as HTMLElement;
    expect(within(back).getByRole("button", { name: "Send to Forge" })).toBeInTheDocument();
  });

  it("captures show under All too, with how they came in", async () => {
    await open("/inbox/messages");
    const drop = await pickCaptures();
    addFile(drop, new File(["hello"], "everywhere.txt", { type: "text/plain" }));
    await within(drop).findByText("everywhere.txt");
    fireEvent.click(within(within(main()).getByRole("group", { name: "Filter" })).getByRole("button", { name: "All" }));
    const row = (await within(main()).findByText("everywhere.txt")).closest("li") as HTMLElement;
    expect(row).toHaveTextContent("You · Capture · Added");
  });

  it("a sent capture shows what its chat is doing about it", async () => {
    const c = core();
    c.handle("session.send", () => ({ accepted: true, seq: 1 }));
    await open("/inbox/messages", c);
    const drop = await pickCaptures();
    addFile(drop, new File(["hello"], "receipt2.txt", { type: "text/plain" }));
    // Captures from earlier tests are still listed (they live in this app): act on this one's row.
    const row = (await within(drop).findByText("receipt2.txt")).closest("li") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Send to Forge" }));
    act(() => { c.emit("job.changed", { id: "j1", session_id: "s_forge", state: "running", title: "Filing the receipt" }); });
    expect(await within(row).findByText("Working on it: Filing the receipt")).toBeInTheDocument();
  });

  it("a file dropped anywhere on the Inbox becomes a capture", async () => {
    const { history } = await open("/inbox/updates");
    await within(main()).findByRole("heading", { name: "Nothing new" });
    const page = within(main()).getByRole("navigation", { name: "Inbox" }).parentElement as HTMLElement;
    fireEvent.drop(page, { dataTransfer: { files: [new File(["hello"], "dropped.txt", { type: "text/plain" })] } });
    await waitFor(() => { expect(history.location.pathname).toBe("/inbox/messages"); });
    const row = (await within(main()).findByText("dropped.txt")).closest("li") as HTMLElement;
    expect(row).toHaveTextContent("You · Capture · Dropped");
  });
});

describe("deep link (#10)", () => {
  it("a question's card in its chat is marked when the chat opens with ?row=", async () => {
    await open("/team/scout?row=question:q_1", core({ questions: [QUESTION] }));
    await waitFor(() => { expect(document.querySelector('[data-row="question:q_1"]')).toHaveAttribute("data-pulse", "true"); }, { timeout: 4_000 });
  });

  it("?row= scrolls that very row into view, then rings it; no other row rings", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    await open("/inbox/updates?row=notify:1", core({ notifications: NOTES }));
    const rows = await list("Updates");
    const row = within(rows).getByText("Build broke").closest("li") as HTMLElement;
    await waitFor(() => { expect(row).toHaveAttribute("data-pulse", "true"); });
    expect(scroll.mock.contexts[0]).toBe(row);
    expect(scroll.mock.calls[0]?.[0]).toMatchObject({ behavior: "smooth" });
    expect(within(rows).getByText("Morning brief").closest("li")).toHaveAttribute("data-pulse", "false");
  });

  it.each([
    ["item:7", "/inbox/updates", "Lunch on Friday?"],
    ["review:3", "/inbox/updates", "Likes oat milk"],
    ["approval:ap_1", "/inbox/needs-you", "Delete the old build folder?"],
  ])("?row=%s rings its row", async (key, path, text) => {
    Element.prototype.scrollIntoView = vi.fn();
    await open(`${path}?row=${key}`, core({ items: [ITEM], proposals: [REVIEW], approvals: [APPROVAL] }));
    const row = (await within(main()).findByText(text)).closest("li") as HTMLElement;
    await waitFor(() => { expect(row).toHaveAttribute("data-pulse", "true"); });
  });

  it("rings once: the row leaves the URL after it played, so a filter change doesn't ring it again", async () => {
    Element.prototype.scrollIntoView = vi.fn();
    const { history } = await open("/inbox/updates?row=notify:1", core({ notifications: NOTES }));
    const row = (await within(main()).findByText("Build broke")).closest("li") as HTMLElement;
    await waitFor(() => { expect(row).toHaveAttribute("data-pulse", "true"); });
    await waitFor(() => { expect(history.location.search).not.toMatch(/row=/); }, { timeout: 4_000 });
    expect(history.location.pathname).toBe("/inbox/updates");
  });

  it("under reduced motion it jumps there and holds a still ring", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    document.documentElement.setAttribute("data-motion", "reduced");
    try {
      await open("/inbox/updates?row=notify:1", core({ notifications: NOTES }));
      const row = (await within(main()).findByText("Build broke")).closest("li") as HTMLElement;
      await waitFor(() => { expect(row).toHaveAttribute("data-pulse", "still"); });
      expect(scroll.mock.calls[0]?.[0]).toMatchObject({ behavior: "auto" });
    } finally {
      document.documentElement.removeAttribute("data-motion");
    }
  });

  it("a capture's link opens Captures with its row", async () => {
    Element.prototype.scrollIntoView = vi.fn();
    await open("/inbox/messages");
    fireEvent.click(within(await within(main()).findByRole("group", { name: "Filter" })).getByRole("button", { name: "Captures" }));
    const drop = await within(main()).findByRole("region", { name: "Captures" });
    fireEvent.change(within(drop).getByLabelText("Add a capture"), { target: { files: [new File(["x"], "linked.txt", { type: "text/plain" })] } });
    const id = ((await within(drop).findByText("linked.txt")).closest("li") as HTMLElement).getAttribute("data-row") ?? "";
    cleanup();
    await open(`/inbox/messages?row=${id}`);
    expect(within(await within(main()).findByRole("group", { name: "Filter" })).getByRole("button", { name: "Captures" })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("Inbox lists move, open and leave like the rest of the app (S09 fixes)", () => {
  const ITEM2: Obj = { ...ITEM, id: 8, subject: "Invoice from Acme", created: 1 };
  const ITEM3: Obj = { ...ITEM, id: 9, subject: "Parcel is out", created: 0 };
  const focused = () => document.activeElement as HTMLElement;
  const target = (li: HTMLElement) => li.querySelector("button") as HTMLElement;

  it("arrow keys move between rows, Home and End jump to the ends; only the row in focus is a Tab stop", async () => {
    await open("/inbox/updates", core({ notifications: [ALERT, BRIEF], items: [ITEM] }));
    const rows = await list("Updates");
    const lis = [...rows.querySelectorAll<HTMLElement>(":scope > [data-row]")];
    expect(lis).toHaveLength(3);
    const [first, second, last] = lis as [HTMLElement, HTMLElement, HTMLElement];
    act(() => { target(first).focus(); });
    fireEvent.keyDown(focused(), { key: "ArrowDown" });
    expect(focused()).toBe(target(second));
    fireEvent.keyDown(focused(), { key: "End" });
    expect(focused()).toBe(target(last));
    fireEvent.keyDown(focused(), { key: "Home" });
    expect(focused()).toBe(target(first));
    fireEvent.keyDown(focused(), { key: "ArrowUp" });
    expect(focused()).toBe(target(first));
    for (const b of first.querySelectorAll("button")) expect(b).not.toHaveAttribute("tabindex", "-1");
    for (const b of [...second.querySelectorAll("button"), ...last.querySelectorAll("button")]) expect(b).toHaveAttribute("tabindex", "-1");
  });

  it("a row that opens says so with a chevron", async () => {
    await open("/inbox/updates", core({ notifications: [ALERT] }));
    const btn = within(await list("Updates")).getByRole("button", { name: /Build broke/ });
    expect(btn.querySelector("[data-chevron]")).toHaveAttribute("aria-hidden", "true");
    cleanup();
    await open("/inbox/needs-you", core({ approvals: [APPROVAL], questions: [QUESTION] }));
    const needs = await list("Needs you");
    expect(within(needs).getByRole("button", { name: /Delete the old build folder/ }).querySelector("[data-chevron]")).not.toBeNull();
    // A question goes to its chat; it doesn't open here.
    expect(within(needs).getByRole("button", { name: /Which repo/ }).querySelector("[data-chevron]")).toBeNull();
  });

  it("a row acted on leaves through its exit (out of reach while it fades), not in the same frame", async () => {
    // The fade itself is measured in a real browser (tests/e2e/inbox.live.spec.ts); happy-dom can't
    // finish a motion animation, so here animations are skipped and the exit takes one frame.
    await open("/inbox/updates", core({ items: [ITEM, ITEM2] }));
    const rows = await list("Updates");
    const row = within(rows).getByText("Lunch on Friday?").closest("li") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Done" }));
    expect(row).toBeInTheDocument();
    expect(row).toHaveAttribute("inert");
    await waitFor(() => { expect(row).not.toBeInTheDocument(); });
    expect(within(rows).getByText("Invoice from Acme")).toBeInTheDocument();
  });

  it("the raised segment pill is one shape, under the segment you're on", async () => {
    await open("/inbox/updates");
    const nav = within(main()).getByRole("navigation", { name: "Inbox" });
    const pills = () => nav.querySelectorAll("[data-seg-pill]");
    await waitFor(() => { expect(pills()).toHaveLength(1); });
    expect(within(nav).getByRole("link", { name: "Updates" })).toContainElement(pills()[0] as HTMLElement);
    fireEvent.click(within(nav).getByRole("link", { name: "Messages & calls" }));
    await waitFor(() => { expect(within(nav).getByRole("link", { name: "Messages & calls" })).toContainElement(pills()[0] as HTMLElement); });
    expect(pills()).toHaveLength(1);
  });

  it("no more than two toasts stack over the list", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await open("/inbox/updates", core({ items: [ITEM, ITEM2, ITEM3] }));
    const rows = await list("Updates");
    for (const subject of ["Lunch on Friday?", "Invoice from Acme", "Parcel is out"]) {
      fireEvent.click(within(within(rows).getByText(subject).closest("li") as HTMLElement).getByRole("button", { name: "Done" }));
    }
    await waitFor(() => { expect(screen.getAllByRole("button", { name: "Undo" })).toHaveLength(2); });
  });

  it("row times move on while the list stays open", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await open("/inbox/updates", core({ notifications: [{ ...ALERT, sent_at: Date.now() - 30_000 }] }));
    const row = async () => (await within(main()).findByText("Build broke")).closest("li") as HTMLElement;
    expect(await row()).toHaveTextContent(/now/);
    await act(async () => { await vi.advanceTimersByTimeAsync(3 * 60_000); });
    // The clock ticks on the wall clock's minute, so 3½ minutes reads 2 or 3 min, never "now".
    expect(await row()).toHaveTextContent(/[23] min/);
  });
});

describe("on a touch screen an item swipes (S09 fixes, BRIEF §4)", () => {
  const touch = (coarse: boolean) => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: coarse && q.includes("coarse"), media: q, addEventListener: () => undefined, removeEventListener: () => undefined }));
  };
  afterEach(() => { vi.unstubAllGlobals(); });

  it("an item card drags sideways on touch, and not with a mouse", async () => {
    touch(true);
    await open("/inbox/updates", core({ items: [ITEM], proposals: [REVIEW] }), 390);
    const rows = await list("Updates");
    expect(within(rows).getByText("Lunch on Friday?").closest("li")).toHaveAttribute("data-swipe", "x");
    // A review has two answers that both matter: no gesture picks one for you.
    expect(within(rows).getByText("Likes oat milk").closest("li")).not.toHaveAttribute("data-swipe");
    cleanup();
    touch(false);
    await open("/inbox/updates", core({ items: [ITEM] }));
    expect(within(await list("Updates")).getByText("Lunch on Friday?").closest("li")).not.toHaveAttribute("data-swipe");
  });
});

describe("what the Inbox did without a test (S09 fixes, plan m13 and M11)", () => {
  const capture = async (file: File) => {
    const filters = await within(main()).findByRole("group", { name: "Filter" });
    fireEvent.click(within(filters).getByRole("button", { name: "Captures" }));
    const drop = await within(main()).findByRole("region", { name: "Captures" });
    fireEvent.change(within(drop).getByLabelText("Add a capture"), { target: { files: [file] } });
    return drop;
  };

  it("Send again sends the same file to the same bot's chat once more", async () => {
    const c = core();
    c.handle("session.send", () => ({ accepted: true }));
    const { link } = await open("/inbox/messages", c);
    const drop = await capture(new File(["again"], "again.txt", { type: "text/plain" }));
    const send = vi.spyOn(link, "send");
    const row = (await within(drop).findByText("again.txt")).closest("li") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Send to Forge" }));
    await waitFor(() => { expect(send).toHaveBeenCalledTimes(1); });
    fireEvent.click(await within(row).findByRole("button", { name: "Send again" }));
    await waitFor(() => { expect(send).toHaveBeenCalledTimes(2); });
    expect(send.mock.calls[1]?.[0]).toMatchObject({ session_id: "s_forge" });
  });

  it("a text file over the limit says it's too big and isn't kept", async () => {
    await open("/inbox/messages");
    const drop = await capture(new File(["x".repeat(65 * 1024)], "huge.txt", { type: "text/plain" }));
    expect(await screen.findByText("That file is too big to send from here.")).toBeInTheDocument();
    expect(within(drop).queryByText("huge.txt")).toBeNull();
  });

  it("captures are kept by name and where they went, never their bytes", async () => {
    await open("/inbox/messages");
    const drop = await capture(new File(["SECRET_BYTES"], "kept.txt", { type: "text/plain" }));
    await within(drop).findByText("kept.txt");
    const saved = globalThis.localStorage.getItem("cindro.captures.v1") ?? "";
    expect(saved).toContain("kept.txt");
    expect(saved).not.toContain("SECRET_BYTES");
  });

  it("reviews are read again while Updates is open (Core sends no review event)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { c } = await open("/inbox/updates", core({ proposals: [REVIEW] }));
    await list("Updates");
    const before = c.seen("review.list").length;
    await act(async () => { await vi.advanceTimersByTimeAsync(31_000); });
    await waitFor(() => { expect(c.seen("review.list").length).toBeGreaterThan(before); });
  });

  it("on a phone-sized window the Inbox lists, opens and rings rows the same way", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    await open("/inbox/updates?row=notify:1", core({ notifications: [ALERT, BRIEF] }), 390);
    expect(screen.getByRole("navigation", { name: "Main" })).toHaveAttribute("data-bar", "bottom");
    const rows = await list("Updates");
    const row = within(rows).getByText("Build broke").closest("li") as HTMLElement;
    await waitFor(() => { expect(row).toHaveAttribute("data-pulse", "true"); });
    expect(scroll.mock.contexts[0]).toBe(row);
    fireEvent.click(within(rows).getByRole("button", { name: /Morning brief/ }));
    expect(await within(rows).findByText("3 things today")).toBeInTheDocument();
  });
});
