/**
 * L03 through the real app and a FakeCore shaped like a live jarvisd (PLAN L03 build notes): a
 * bot's live card in its chat, its readings, the leases, the Canvas and App tabs, the pop-out
 * page, and pinning a card to Home.
 */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FakeCore } from "../../protocol/link/FakeLink";
import { openStage, stageCore, type Obj } from "../../../tests/unit/harness/stageCore";
import { installPopout } from "../../native/popout";

const setDesktop = (open: ((card: { sessionId: string; cardId: string; title: string }) => Promise<boolean>) | undefined) => { installPopout(open ? { open } : undefined); };

const CPU_SPEC = { type: "column", state: { cpu: null }, bindings: { cpu: "core.cpu_percent" }, children: [{ type: "gauge", label: "CPU", value: { get: "cpu" }, min: 0, max: 100, unit: "%" }] };
const TODO_SPEC = { type: "card", state: { charger: false }, children: [{ type: "checkbox", label: "Pack charger", bind: "charger" }] };

function liveCore(over: { pins?: string[]; cards?: Obj[] } = {}): FakeCore {
  const c = stageCore();
  const cards = over.cards ?? [
    { seq: 1, ts: 1, ev: { kind: "message", role: "assistant", text: "Here's your CPU." } },
    { seq: 2, ts: 2, ev: { kind: "chat_card", card_id: "widget_cpu", card_type: "widget", title: "CPU now", spec: CPU_SPEC } },
    { seq: 3, ts: 3, ev: { kind: "chat_card", card_id: "widget_trip", card_type: "widget", title: "Trip", spec: TODO_SPEC } },
  ];
  let pins = over.pins ?? [];
  c.handle("session.history", (p) => ({ events: p.session_id === "s_forge" ? cards : [], session: { id: p.session_id, standing_bot_id: p.session_id === "s_forge" ? "forge" : undefined, state: "idle" }, last_seq: p.session_id === "s_forge" ? 3 : -1 }));
  c.handle("ui.prefs.get", () => ({ boot: true, pins, rev: 1, detail: "simple", motion: "full", theme: "dark", screens: {} }));
  c.handle("ui.prefs.set", (p) => {
    if (Array.isArray(p.pins)) pins = p.pins as string[];
    return { pins, rev: 2 };
  });
  return c;
}

const reading = (c: FakeCore, values: Obj, cardId = "widget_cpu") => {
  act(() => { c.emit("session.event", { session_id: "s_forge", ev: { kind: "widget_state", card_id: cardId, values } }); });
};
const viewing = (c: FakeCore) => c.seen("widget.viewing") as Obj[];
const prefsSets = (c: FakeCore) => c.seen("ui.prefs.set") as Obj[];

afterEach(() => { vi.useRealTimers(); });

describe("a live card in the chat", () => {
  it("draws the bot's card, waits for its reading, then shows it", async () => {
    const { c } = openStage("/team/forge", liveCore());
    const card = await screen.findByRole("article", { name: "CPU now" });
    expect(card).toHaveTextContent("Waiting for a reading…");
    reading(c, { cpu: 42 });
    expect(await within(card).findByRole("meter", { name: "CPU" })).toHaveAttribute("aria-valuenow", "42");
  });

  it("holds a chat lease while a live card is shown, renews it every 15 s, and lets go on leave", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { c, history } = openStage("/team/forge", liveCore());
    await screen.findByRole("article", { name: "CPU now" });
    await waitFor(() => { expect(viewing(c)).toContainEqual({ scope: "s_forge", kind: "chat", active: true }); });
    const before = viewing(c).length;
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(viewing(c).length).toBeGreaterThan(before);
    act(() => { history.push("/home"); });
    // The Stage's own desktop lease is let go too, in either order.
    await waitFor(() => { expect(viewing(c)).toContainEqual({ scope: "s_forge", kind: "chat", active: false }); });
    for (const p of viewing(c)) expect(p).not.toHaveProperty("request_id");
  });

  it("a chat whose cards read nothing live holds no lease", async () => {
    const { c } = openStage("/team/forge", liveCore({ cards: [{ seq: 1, ts: 1, ev: { kind: "chat_card", card_id: "widget_trip", card_type: "widget", title: "Trip", spec: TODO_SPEC } }] }));
    await screen.findByRole("article", { name: "Trip" });
    expect(viewing(c).filter((p) => p.kind === "chat")).toEqual([]);
  });

  it("a card Cindro can't read says so instead of half a card", async () => {
    openStage("/team/forge", liveCore({ cards: [{ seq: 1, ts: 1, ev: { kind: "chat_card", card_id: "widget_x", card_type: "widget", title: "Odd", spec: { type: "hologram" } } }] }));
    expect(await screen.findByRole("article", { name: "Odd" })).toHaveTextContent("This card can't be shown here.");
  });
});

describe("the Canvas tab", () => {
  it("is on the Stage's tab row with App", async () => {
    openStage("/team/forge/task/canvas", liveCore());
    const tabs = await screen.findByRole("tablist", { name: "Forge's stage" });
    expect(within(tabs).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Computer", "Code", "Browser", "Canvas", "App"]);
    expect(within(tabs).getByRole("tab", { name: "Canvas" })).toHaveAttribute("aria-selected", "true");
  });

  it("shows the bot's live cards, newest first, live", async () => {
    const { c } = openStage("/team/forge/task/canvas", liveCore());
    const canvas = await screen.findByRole("region", { name: "Forge's canvas" });
    const cards = await within(canvas).findAllByRole("article");
    expect(cards.map((a) => a.getAttribute("aria-label"))).toEqual(["Trip", "CPU now"]);
    reading(c, { cpu: 7 });
    expect(await within(canvas).findByRole("meter", { name: "CPU" })).toHaveAttribute("aria-valuenow", "7");
    await waitFor(() => { expect(viewing(c)).toContainEqual({ scope: "s_forge", kind: "chat", active: true }); });
  });

  it("with none, says so", async () => {
    openStage("/team/forge/task/canvas", liveCore({ cards: [] }));
    const canvas = await screen.findByRole("region", { name: "Forge's canvas" });
    expect(await within(canvas).findByText("Forge hasn't made any live cards yet")).toBeVisible();
  });

  it("Pin to Home saves a card pin next to the bot pins; Unpin takes it off", async () => {
    const { c } = openStage("/team/forge/task/canvas", liveCore({ pins: ["forge"] }));
    const canvas = await screen.findByRole("region", { name: "Forge's canvas" });
    const trip = await within(canvas).findByRole("article", { name: "Trip" });
    fireEvent.click(within(trip).getByRole("button", { name: "Pin Trip to Home" }));
    await waitFor(() => { expect(prefsSets(c).at(-1)).toEqual({ pins: ["forge", "card:s_forge:widget_trip"] }); });
    fireEvent.click(await within(trip).findByRole("button", { name: "Unpin Trip" }));
    await waitFor(() => { expect(prefsSets(c).at(-1)).toEqual({ pins: ["forge"] }); });
  });

  it("no pop-out outside the desktop app", async () => {
    openStage("/team/forge/task/canvas", liveCore());
    const canvas = await screen.findByRole("region", { name: "Forge's canvas" });
    await within(canvas).findAllByRole("article");
    expect(within(canvas).queryByRole("button", { name: /Pop out/ })).toBeNull();
  });
});

describe("the App tab", () => {
  it("says the bot hasn't built its app yet (Core has no bot apps)", async () => {
    openStage("/team/forge/task/app", liveCore());
    expect(await screen.findByRole("region", { name: "Forge's app" })).toHaveTextContent("Forge hasn't built its app yet");
    expect(document.querySelector("iframe")).toBeNull();
  });
});

describe("the pop-out page", () => {
  it("shows the one card on its own, with no app chrome, and keeps it live", async () => {
    const { c } = openStage("/popout/s_forge/widget_cpu", liveCore());
    const card = await screen.findByRole("article", { name: "CPU now" });
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
    reading(c, { cpu: 88 });
    expect(await within(card).findByRole("meter", { name: "CPU" })).toHaveAttribute("aria-valuenow", "88");
    await waitFor(() => { expect(viewing(c)).toContainEqual({ scope: "widget:widget_cpu", kind: "popout", active: true }); });
    expect(viewing(c).filter((p) => p.kind === "chat")).toEqual([]);
  });

  it("a card that's gone says so", async () => {
    openStage("/popout/s_forge/widget_nope", liveCore());
    expect(await screen.findByText("This card is gone.")).toBeInTheDocument();
  });
});

describe("Home's pinned cards", () => {
  it("shows pinned cards live, and Unpin keeps the bot pins", async () => {
    const { c } = openStage("/home", liveCore({ pins: ["forge", "card:s_forge:widget_cpu"] }));
    const part = await screen.findByRole("region", { name: "Pinned cards" });
    const card = await within(part).findByRole("article", { name: "CPU now" });
    reading(c, { cpu: 3 });
    expect(await within(card).findByRole("meter", { name: "CPU" })).toHaveAttribute("aria-valuenow", "3");
    fireEvent.click(within(card).getByRole("button", { name: "Unpin CPU now" }));
    await waitFor(() => { expect(prefsSets(c).at(-1)).toEqual({ pins: ["forge"] }); });
  });

  it("no pinned cards, no part", async () => {
    openStage("/home", liveCore({ pins: ["forge"] }));
    await screen.findByRole("region", { name: "Needs you" });
    expect(screen.queryByRole("region", { name: "Pinned cards" })).toBeNull();
  });

  it("the Team's pins don't show card pins as bots", async () => {
    openStage("/team", liveCore({ pins: ["forge", "card:s_forge:widget_cpu"] }));
    await screen.findAllByText("Forge");
    expect(screen.queryByText(/card:s_forge/)).toBeNull();
  });
});

describe("Pop out (desktop app)", () => {
  it("each Canvas card has Pop out, which asks the desktop to open its window", async () => {
    const open = vi.fn(() => Promise.resolve(true));
    const c = liveCore();
    setDesktop(open);
    openStage("/team/forge/task/canvas", c);
    const canvas = await screen.findByRole("region", { name: "Forge's canvas" });
    const cpu = await within(canvas).findByRole("article", { name: "CPU now" });
    fireEvent.click(within(cpu).getByRole("button", { name: "Pop out CPU now" }));
    await waitFor(() => { expect(open).toHaveBeenCalledWith({ sessionId: "s_forge", cardId: "widget_cpu", title: "CPU now" }); });
    setDesktop(undefined);
  });
});
