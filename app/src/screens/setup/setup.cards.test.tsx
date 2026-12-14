/**
 * S11 review fixes: setup cards and the setup page through the real app and a FakeCore. Places
 * open on /setup, old cards after setup, a refused OK, re-keyed revisions, ghost rows, one glow,
 * the glance, the stage chat, Paused, You're set, Do it now, and Stage mode on a restored cache.
 */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { active, cardRows, CHAT, core, IDENTITY, open, state, type Obj } from "../../../tests/fakes/setupCore";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

/** What the persister saves (persist.ts): one success query under `onboarding`. */
function restore(data: Obj) {
  const at = Date.now() - 60_000;
  const q = {
    queryKey: ["onboarding"],
    queryHash: JSON.stringify(["onboarding"]),
    state: { data, dataUpdateCount: 1, dataUpdatedAt: at, error: null, errorUpdateCount: 0, errorUpdatedAt: 0, fetchFailureCount: 0, fetchFailureReason: null, fetchMeta: null, isInvalidated: false, status: "success", fetchStatus: "idle" },
  };
  localStorage.setItem("cindro.query", JSON.stringify({ v: 1, savedAt: at, state: { mutations: [], queries: [q] } }));
}

describe("places from the setup chat", () => {
  it("a place card on /setup opens the Cindro sheet over the setup chat", async () => {
    const pair: Obj = { id: "c2", kind: "pair", status: "pending", revision: 1 };
    const t = core(active({ cards: { c2: pair }, card_order: ["c2"] }), cardRows(["c2"]));
    const { history } = open("/setup", t.c);
    const card = await screen.findByRole("region", { name: "Pair your phone" });
    fireEvent.click(within(card).getByRole("button", { name: "Open phone setup" }));
    expect(await screen.findByRole("dialog", { name: "Cindro" })).toBeVisible();
    expect(history.location.pathname).toBe("/setup");
  });

  it("a memory review card on /setup opens Cindro's own panel (things live on the bot's page)", async () => {
    const review: Obj = { id: "c3", kind: "memory_review", status: "pending", revision: 1 };
    const t = core(active({ cards: { c3: review }, card_order: ["c3"] }), cardRows(["c3"]));
    t.c.handle("memory.list", () => ({ memories: [] }));
    const { history } = open("/setup", t.c);
    const card = await screen.findByRole("region", { name: "Look over what I remember" });
    fireEvent.click(within(card).getByRole("button", { name: "Open what I remember" }));
    await waitFor(() => { expect(history.location.search).toMatch(/panel=exec/); });
    expect(history.location.pathname).toBe("/setup");
    expect(await screen.findByRole("dialog")).toBeVisible();
  });
});

describe("setup cards outside setup", () => {
  it("after setup a pending card in Cindro's chat is a quiet read-only line", async () => {
    const t = core(state({ phase: "completed", done: true, session_id: "s_setup", cards: { c1: IDENTITY }, card_order: ["c1"] }), CHAT);
    open("/team/exec", t.c);
    const line = await screen.findByText(/Who we are · left from setup/);
    expect(line).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Use this" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
  });

  it("a bot card that has its own review stays live after setup", async () => {
    const bot: Obj = { id: "c1", kind: "bot", name: "Forge", status: "pending", revision: 1, review_session: "s_review" };
    const t = core(state({ phase: "completed", done: true, session_id: "s_setup", cards: { c1: bot }, card_order: ["c1"] }), CHAT);
    open("/team/exec", t.c);
    const card = await screen.findByRole("region", { name: "Meet Forge" });
    expect(within(card).getByRole("button", { name: "Use this" })).toBeEnabled();
  });
});

describe("a card in the setup chat", () => {
  it("a refused OK clears Waiting for your OK and says so", async () => {
    const t = core(active(), CHAT);
    t.c.handle("onboarding.card", () => ({ ...t.get(), approval_id: "ap_7" }));
    open("/setup", t.c);
    const card = await screen.findByRole("region", { name: "Who we are" });
    fireEvent.click(within(card).getByRole("button", { name: "Use this" }));
    await within(card).findByText("Waiting for your OK");
    act(() => { t.c.emit("approval.resolved", { approval_id: "ap_7", decision: "deny", by_device: "phone" }); });
    expect(await within(card).findByRole("alert")).toHaveTextContent("That wasn't allowed.");
    expect(within(card).queryByText("Waiting for your OK")).toBeNull();
    expect(within(card).getByRole("button", { name: "Use this" })).toBeEnabled();
  });

  it("a card Core changes while it is open is shown fresh, and Apply sends the new revision", async () => {
    const t = core(active(), CHAT);
    t.c.handle("onboarding.card", () => t.get());
    open("/setup", t.c);
    const card = await screen.findByRole("region", { name: "Who we are" });
    fireEvent.change(within(card).getByRole("textbox", { name: "Your name" }), { target: { value: "Sammy" } });
    t.set(active({ cards: { c1: { ...IDENTITY, user_name: "Samuel", revision: 2 } } }));
    act(() => { t.c.emit("onboarding.changed", { rev: 2 }); });
    // The old card is replaced, not patched: look the region up again each time.
    const fresh = () => screen.getByRole("region", { name: "Who we are" });
    await waitFor(() => { expect(within(fresh()).getByRole("textbox", { name: "Your name" })).toHaveValue("Samuel"); });
    fireEvent.click(within(fresh()).getByRole("button", { name: "Use this" }));
    await waitFor(() => { expect(t.c.seen("onboarding.card")[0]).toMatchObject({ card_id: "c1", card_revision: 2 }); });
  });

  it("a card row Core hasn't described yet is a card-shaped outline, never its internal type", async () => {
    const t = core(active({ cards: {}, card_order: [] }), CHAT);
    open("/setup", t.c);
    await screen.findByText("Hi! I'm here.");
    expect(document.body.textContent).not.toContain("setup_review");
    expect(screen.getByTestId("setup-card-ghost")).toHaveAttribute("aria-busy", "true");
  });

  it("only the newest pending card glows", async () => {
    const memory: Obj = { id: "c2", kind: "memory", text: "Likes tea", status: "pending", revision: 1 };
    const t = core(active({ cards: { c1: IDENTITY, c2: memory }, card_order: ["c1", "c2"] }), [...CHAT, ...cardRows(["c2"])]);
    open("/setup", t.c);
    const older = await screen.findByRole("region", { name: "Who we are" });
    const newer = await screen.findByRole("region", { name: "Keep this in mind" });
    expect(older.querySelector("[data-waiting='true']")).toBeNull();
    expect(newer.querySelector("[data-waiting='true']")).not.toBeNull();
  });

  it("the first message's Try again asks Core to retry", async () => {
    const t = core(active({ session_state: "error" }), CHAT);
    open("/setup", t.c);
    fireEvent.click(await screen.findByRole("button", { name: "Try the first message again" }));
    await waitFor(() => { expect(t.c.seen("onboarding.retry")).toHaveLength(1); });
  });
});

describe("the setup chat page", () => {
  it("is a stage: setting up Cindro, no Today strip, no model, no Detailed", async () => {
    const t = core(active(), CHAT);
    open("/setup", t.c);
    expect(await screen.findByRole("heading", { name: "Setting up Cindro" })).toBeInTheDocument();
    expect(screen.getByText("Setting things up with you")).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "Detailed" })).toBeNull();
    expect(screen.queryByText("A side chat with this bot.")).toBeNull();
  });

  it("the glance shows what's done and how many to go; an item puts it in the composer", async () => {
    const t = core(active(), CHAT);
    open("/setup", t.c);
    const glance = await screen.findByRole("navigation", { name: "Set up so far" });
    expect(within(glance).getByRole("button", { name: /About you/ })).toBeInTheDocument();
    const more = within(glance).getByRole("button", { name: "8 to go" });
    fireEvent.click(more);
    expect(more).toHaveAttribute("aria-expanded", "true");
    const all = within(glance).getByRole("list", { name: "Everything to set up" });
    expect(within(all).getAllByRole("button")).toHaveLength(9);
    fireEvent.click(within(all).getByRole("button", { name: /Routines/ }));
    await waitFor(() => { expect(screen.getByRole("combobox", { name: /Message/ })).toHaveValue("Let's set up my routines"); });
  });

  it("on a phone the glance is dots and the count", async () => {
    const t = core(active(), CHAT);
    open("/setup", t.c, { width: 412 });
    const glance = await screen.findByRole("navigation", { name: "Set up so far" });
    expect(within(glance).queryByRole("button", { name: /About you/ })).toBeNull();
    expect(within(glance).getByRole("button", { name: "8 to go" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "I'm done" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Finish later" })).toBeInTheDocument();
  });
});

describe("paused and You're set", () => {
  it("Paused shows the face, what's done, and Go Home stays home", async () => {
    const t = core(state({ phase: "suspended", session_id: "s_setup" }), CHAT);
    const { history } = open("/setup", t.c);
    await screen.findByRole("heading", { name: "Setup is paused" });
    expect(screen.getByText("1 of 9 set up")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /^Cindro/ })).toHaveAttribute("data-state", "sleeping");
    fireEvent.click(screen.getByRole("button", { name: "Go Home" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/home"); });
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(history.location.pathname).toBe("/home");
  });

  it("You're set with nothing done says so, and names the bot by its own name otherwise", async () => {
    const none = Object.fromEntries(Object.keys(state().objectives as Obj).map((k) => [k, "open"]));
    const t = core(state({ phase: "completed", done: true, objectives: none }));
    open("/setup", t.c);
    expect(await screen.findByText("Nothing's set up yet. Pick anything to do now, or later.")).toBeInTheDocument();
    document.body.innerHTML = "";
    const named = core(state({ phase: "completed", done: true, executive: { name: "Nova", face: { body: "drop", colour: "#5b8def" }, personality: "" } }));
    open("/setup", named.c);
    expect(await screen.findByText("Here's what Nova knows. Anything else can be done now or later.")).toBeInTheDocument();
  });

  it("You're set: each item left is one button; Start a task is the main action", async () => {
    const t = core(state({ phase: "completed", done: true }));
    open("/setup", t.c);
    await screen.findByRole("heading", { name: "You're set" });
    const list = screen.getByRole("list", { name: "What's set up" });
    expect(within(list).getAllByRole("button")).toHaveLength(8);
    expect(within(list).getByRole("button", { name: "Do it now: Your team" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start a task" }).className).toContain("primary");
  });

  it("Do it now keeps its words when Cindro's chat isn't known yet", async () => {
    const t = core(state({ phase: "completed", done: true }));
    t.c.handle("bots.standing", () => t.c.defer());
    const { history } = open("/setup", t.c);
    await screen.findByRole("heading", { name: "You're set" });
    fireEvent.click(screen.getByRole("button", { name: "Do it now: Your team" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
    act(() => { t.c.settle("bots.standing", { bot_id: "exec", session_id: "s_exec" }); });
    await waitFor(() => { expect(screen.getByRole("combobox", { name: /Message/ })).toHaveValue("Help me set up my team"); });
  });
});

describe("Stage mode on a restored cache", () => {
  it("a saved first run doesn't redirect before Core says so: a deep link survives a finished setup", async () => {
    restore(state());
    const t = core(state({ phase: "completed", done: true }));
    t.c.handle("onboarding.get", () => t.c.defer());
    const { history } = open("/inbox/updates", t.c);
    await screen.findByRole("main");
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(history.location.pathname).toBe("/inbox/updates");
    act(() => { t.c.settle("onboarding.get", state({ phase: "completed", done: true })); });
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(history.location.pathname).toBe("/inbox/updates");
  });

  it("a finished setup is not asked about again at start; onboarding.changed still refetches", async () => {
    restore(state({ phase: "completed", done: true }));
    const t = core(state({ phase: "completed", done: true }));
    open("/home", t.c);
    await screen.findByRole("main");
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(t.c.seen("onboarding.get")).toHaveLength(0);
    act(() => { t.c.emit("onboarding.changed", { rev: 3 }); });
    await waitFor(() => { expect(t.c.seen("onboarding.get").length).toBeGreaterThan(0); });
  });

  it("Stage mode leaves /connect alone", async () => {
    const t = core();
    const { history } = open("/connect", t.c);
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(history.location.pathname).toBe("/connect");
  });

  it("/setup with no Core leads to Connect", async () => {
    const { history } = open("/setup", null);
    fireEvent.click(await screen.findByRole("button", { name: "Connect" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/connect"); });
  });
});
