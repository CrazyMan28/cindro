/**
 * P06 review fixes: a bot's own Safety lives on its page (BRIEF §2 rule 2), in How it works:
 * how much it does alone (Same as everyone or its own step, held like any security change), its
 * Off switch, and which teammates it may hand work to (`team.links.*`; Cindro and a bot's own
 * parent or helpers always can).
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../../app";
import { FakeLink } from "../../protocol/link/FakeLink";
import { memoryStore } from "../../protocol/outbox";
import { sent } from "../../../tests/unit/harness/connectedCore";
import { held, modeState, safetyCore } from "../../../tests/unit/harness/safetyCore";

const BOTS = [
  { id: "exec", name: "Cindro", kind: "executive", standing_session_id: "s_exec", stage: "inherit" },
  { id: "scout", name: "Scout", kind: "specialist", standing_session_id: "s_scout", stage: "inherit" },
  { id: "forge", name: "Forge", kind: "specialist", standing_session_id: "s_forge", stage: "inherit" },
  { id: "helper", name: "Helper", kind: "worker", standing_session_id: "s_helper", stage: "inherit", parent_id: "scout" },
];

function botCore() {
  const c = safetyCore();
  c.handle("bots.list", () => ({ bots: BOTS }));
  c.handle("bots.panel", (p) => ({
    bot: BOTS.find((b) => b.id === p.id) ?? { id: p.id },
    standing_session_id: `s_${String(p.id)}`,
    activity: { label: "Idle" },
    computer: { state: "none" },
    tasks: [],
    library: { files: [], root: "", memories: 0, skills: [] },
    suggestions: [],
  }));
  c.handle("team.links.list", () => ({ links: [{ a: "scout", b: "forge", created: 1 }] }));
  c.handle("team.links.set", () => ({ ok: true }));
  return c;
}

function setWidth(w: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: w });
  window.dispatchEvent(new Event("resize"));
}

afterEach(() => {
  setWidth(1024);
});

async function safetyPart(c = botCore(), bot = "Scout") {
  setWidth(1280);
  render(<App link={new FakeLink(c, { outbox: memoryStore() })} history={createMemoryHistory({ initialEntries: [`/team/${bot.toLowerCase()}`] })} />);
  const p = await screen.findByRole("region", { name: `${bot}'s panel` });
  fireEvent.click(within(p).getByRole("tab", { name: "How it works" }));
  return within(within(p).getByRole("tabpanel")).findByRole("region", { name: "Safety" });
}

describe("a bot's Safety, on its page", () => {
  it("Same as everyone or its own step; a change is sent for this bot only", async () => {
    const c = botCore();
    const part = await safetyPart(c);
    const steps = await within(part).findByRole("radiogroup", { name: "How much Scout does alone" });
    expect(within(steps).getAllByRole("radio").map((r) => r.textContent)).toEqual(["Same as everyone", "Only look", "Ask first", "Safety reviewer decides", "Just do it"]);
    expect(within(steps).getByRole("radio", { name: "Ask first" })).toBeChecked();
    fireEvent.click(within(steps).getByRole("radio", { name: "Same as everyone" }));
    await waitFor(() => { expect(sent(c, "policy.mode.set")).toEqual([{ mode: "inherit", bot_id: "scout" }]); });
    expect(await within(part).findByText("Saved")).toBeInTheDocument();
  });

  it("a held change waits for your OK and the choice can't move meanwhile", async () => {
    const c = botCore();
    c.handle("policy.mode.set", () => held("ask-bot"));
    const part = await safetyPart(c);
    const steps = await within(part).findByRole("radiogroup", { name: "How much Scout does alone" });
    fireEvent.click(within(steps).getByRole("radio", { name: "Just do it" }));
    expect(await within(part).findByText("Waiting for your OK")).toBeInTheDocument();
    expect(within(steps).getByRole("radio", { name: "Just do it" })).toBeChecked();
    fireEvent.click(within(steps).getByRole("radio", { name: "Only look" }));
    expect(sent(c, "policy.mode.set")).toEqual([{ mode: "Run Everything", bot_id: "scout" }]);
    c.handle("policy.mode.get", () => modeState("Auto", "Run Everything"));
    act(() => { c.emit("security.configuration_applied", { approval_id: "ask-bot", method: "policy.mode.set", ok: true, error: "" }); });
    expect(await within(part).findByText("Saved")).toBeInTheDocument();
  });

  it("says when its stage holds it to less than its step", async () => {
    const c = botCore();
    c.handle("policy.mode.get", () => {
      const m = modeState("Auto", "");
      (m.bots as Record<string, unknown>[])[1] = { ...(m.bots as Record<string, unknown>[])[1], effective_mode: "Read-only", stage: "observe" };
      return m;
    });
    const part = await safetyPart(c);
    expect(await within(part).findByText("Held to Only look while it's new.")).toBeInTheDocument();
  });

  it("its Off switch says what it will do, then stops it", async () => {
    const c = botCore();
    const part = await safetyPart(c);
    fireEvent.click(await within(part).findByRole("button", { name: "Turn off Scout" }));
    expect(within(part).getByText("This will: stop Scout now and keep it from doing anything until you turn it back on.")).toBeInTheDocument();
    fireEvent.click(within(part).getByRole("button", { name: "Turn it off" }));
    await waitFor(() => { expect(sent(c, "killswitch.set")).toEqual([{ scope: "agent", id: "scout" }]); });
  });

  it("teammates it may hand work to: Cindro and its helper always; others by your choice", async () => {
    const c = botCore();
    const part = await safetyPart(c);
    const team = await within(part).findByRole("group", { name: "Who Scout can hand work to" });
    const cindro = within(team).getByRole("switch", { name: "Cindro" });
    expect(cindro).toBeChecked();
    expect(cindro).toHaveAttribute("aria-disabled", "true");
    expect(within(team).getByRole("switch", { name: "Helper" })).toHaveAttribute("aria-disabled", "true");
    const forge = within(team).getByRole("switch", { name: "Forge" });
    expect(forge).toBeChecked();
    fireEvent.click(forge);
    await waitFor(() => { expect(sent(c, "team.links.set")).toEqual([{ a: "scout", b: "forge", linked: false }]); });
  });
});
