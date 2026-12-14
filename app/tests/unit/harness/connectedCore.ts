/**
 * A fresh Core for the Connected tile's flow tests (P03–P05): every section on the tile answers
 * as a just-installed Core would, and a test overrides the methods it is about.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { createElement } from "react";
import { render, screen, within } from "@testing-library/react";
import { vi } from "vitest";
import { App } from "../../../src/app";
import { TierGate } from "../../../src/protocol/contractC/tierGate";
import type { LinkRole } from "../../../src/protocol/link/CoreLink";
import { FakeCore, FakeLink } from "../../../src/protocol/link/FakeLink";
import { memoryStore } from "../../../src/protocol/outbox";

export type Obj = Record<string, unknown>;

export const BOTS = [
  { id: "exec", name: "Cindro", kind: "executive", standing_session_id: "s_exec" },
  { id: "scout", name: "Scout", kind: "specialist", standing_session_id: "s_scout" },
  // Core refuses a worker as a folder's owner or recipient (no_bot / bad_request): never offered.
  { id: "runner", name: "Runner", kind: "worker", standing_session_id: "s_runner" },
];

export function connectedCore(): FakeCore {
  const c = new FakeCore();
  c.handle("ping", () => ({ pong: true }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => ({ bots: BOTS }));
  c.handle("bots.standing", (p) => ({ bot_id: p.id, session_id: `s_${String(p.id)}` }));
  c.handle("jobs.list", () => ({ jobs: [] }));
  c.handle("approval.pending", () => ({ approvals: [] }));
  c.handle("approval.status", () => ({ status: "unknown" }));
  c.handle("question.list", () => ({ questions: [] }));
  c.handle("phone.calls.list", () => ({ live: [] }));
  c.handle("status.get", () => ({ version: "1.4.2" }));
  c.handle("home.summary", () => ({}));
  c.handle("auth.health", () => ({}));
  c.handle("onboarding.get", () => ({ version: 2, phase: "completed", done: true, objectives: {} }));
  c.handle("settings.get", () => ({ api_keys_set: {}, user_name: "Sam", assistant_name: "Cindro" }));
  c.handle("ui.prefs.get", () => ({ detail: "simple", motion: "full", theme: "dark", screens: {}, pins: [], rev: 1 }));
  c.handle("session.history", (p) => ({ events: [], session: { id: p.session_id, model: "m", brain: "api", state: "idle" }, last_seq: -1 }));
  c.handle("connector.list", () => ({ connections: [], grants: {}, scopes: [], google_oauth_configured: false }));
  c.handle("mcp.list", () => ({ servers: [] }));
  c.handle("plugins.catalog", () => ({ plugins: [] }));
  c.handle("mcp.pins.list", () => ({ pins: {} }));
  c.handle("devices.overview", () => ({
    server: { id: "server", name: "cindro-core", kind: "server", online: true },
    devices: [{ id: "lap1", name: "Work laptop", kind: "laptop", role: "client", online: true }],
    machines: [],
    work_waiting: 0,
  }));
  c.handle("mcp.provider.self.status", () => ({ error: { code: "forbidden", message: "Configure this computer from its paired Windows app." } }));
  c.handle("coding.agents", () => ({ devices: [], bots: [] }));
  c.handle("workspace.list", () => ({ roots: [] }));
  c.handle("workspace.sync_status", () => ({ transport: "native" }));
  c.handle("workspace.conflicts", () => ({ conflicts: [], history: [], can_save_merge: true, truncated: false, folders: [] }));
  c.handle("workspace.retention.list", () => ({ entries: [], retention_days: 30 }));
  c.handle("outpost.list", () => ({ machines: [] }));
  return c;
}

/** A paired device of the given role, with Core's tier map for the phone. */
export function roleLink(c: FakeCore, role: "client" | "phone") {
  class RoleLink extends FakeLink {
    private readonly tier = new TierGate(new Map(), { role, confirm: () => Promise.resolve(true) });
    override get role(): LinkRole {
      return role;
    }
    protected override get gate(): TierGate {
      return this.tier;
    }
  }
  return new RoleLink(c, { outbox: memoryStore() });
}

/** Opens the Cindro sheet on Connected. */
export async function openConnected(c: FakeCore, link: FakeLink = new FakeLink(c, { outbox: memoryStore() })) {
  const history = createMemoryHistory({ initialEntries: ["/home?sheet=connected"] });
  render(createElement(App, { link, history }));
  const d = await screen.findByRole("dialog", { name: "Cindro" });
  const panel = await within(d).findByRole("region", { name: "Connected" });
  return { c, link, panel, history };
}

/** A method's params without the request_id a mutating call carries. */
export const sent = (c: FakeCore, method: string): Obj[] =>
  c.seen(method).map((p) => {
    const rest: Obj = { ...p };
    delete rest.request_id;
    return rest;
  });

export const clipboard = () => {
  const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  return writeText;
};
