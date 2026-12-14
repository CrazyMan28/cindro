/**
 * A bot's page for the P06 flow tests: the Safety core with a few bots (one a helper of Scout)
 * and their panels, and a way to its How it works › Safety part.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { createElement } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { App } from "../../../src/app";
import { FakeLink } from "../../../src/protocol/link/FakeLink";
import { memoryStore } from "../../../src/protocol/outbox";
import { safetyCore } from "./safetyCore";

const BOTS = [
  { id: "exec", name: "Cindro", kind: "executive", standing_session_id: "s_exec", stage: "inherit" },
  { id: "scout", name: "Scout", kind: "specialist", standing_session_id: "s_scout", stage: "inherit" },
  { id: "forge", name: "Forge", kind: "specialist", standing_session_id: "s_forge", stage: "inherit" },
  { id: "helper", name: "Helper", kind: "worker", standing_session_id: "s_helper", stage: "inherit", parent_id: "scout" },
];

export function botCore() {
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

export function setWidth(w: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: w });
  window.dispatchEvent(new Event("resize"));
}

export async function safetyPart(c = botCore(), bot = "Scout", id = bot.toLowerCase()) {
  setWidth(1280);
  render(createElement(App, { link: new FakeLink(c, { outbox: memoryStore() }), history: createMemoryHistory({ initialEntries: [`/team/${id}`] }) }));
  const p = await screen.findByRole("region", { name: `${bot}'s panel` });
  fireEvent.click(within(p).getByRole("tab", { name: "How it works" }));
  return within(within(p).getByRole("tabpanel")).findByRole("region", { name: "Safety" });
}

