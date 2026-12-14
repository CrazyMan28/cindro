/**
 * F08: events win over polling (ARCHITECTURE 5.2): each Core event invalidates the queries it
 * changes; a reconnect refetches what is on screen; nothing polls while connected.
 */
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { CoreEvent, LinkState } from "../protocol/link/CoreLink";
import { createQueryClient } from "./client";
import { attachInvalidation, INVALIDATION, invalidationFor } from "./invalidation";
import { qk } from "./keys";

describe("event → query keys", () => {
  it.each([
    ["devices.changed", [qk.devices()]],
    ["policy.changed", [qk.policy(), qk.safety()]],
    ["models.changed", [qk.models()]],
    // S10: Ask's search answers are read again when memories change.
    ["memory.changed", [qk.memory(), qk.search()]],
    // S10: a new bot or chat is in Ask's chat list (and routes under its bot) at once; S08: the panels.
    ["bots.changed", [qk.bots(), qk.panels(), qk.sessions()]],
    ["session.opened", [qk.sessions()]],
    ["ui.prefs.changed", [qk.prefs()]],
    // The bot panel's Files read under their own root, so a changed tree refetches them too (S08).
    ["workspace.roots.changed", [qk.workspace(), qk.folders(), qk.conflicts(), qk.files()]],
    // P05: a file write reads Settings › Folders' list again, never every folder's conflicts (a
    // walk of up to 20,000 files in Core); a conflict Core found reads only the conflicts.
    ["workspace.changed", [qk.workspace(), qk.folders(), qk.files()]],
    ["workspace.conflict.detected", [qk.conflicts()]],
    ["workspace.folders.changed", [qk.workspace(), qk.folders(), qk.folderSyncAll(), qk.files()]],
    ["ui.manifest.changed", [qk.manifest(), qk.commands()]],
    ["tui.layout.changed", [qk.tuiLayout()]],
    // S09: items and reviews have their own roots (never saved), and Core's proactive.changed covers both.
    ["proactive.changed", [qk.proactive(), qk.items(), qk.reviews()]],
    ["phone.call.changed", [qk.calls()]],
    ["notify.event", [qk.notify()]],
    ["inbox.message", [qk.inbox()]],
    ["inbox.delivered", [qk.inbox()]],
    // A teammate message whose delivery Core gave up retrying: it still sits in that bot's inbox.
    ["inbox.delivery.held", [qk.inbox()]],
    // A phone gets no security.configuration_applied; an allowed change lands with approval.resolved
    // (Core's settings for S12's held switches, Connected for P03's).
    ["approval.resolved", [qk.coreSettings(), qk.connected()]],
    // P06: an applied security change reads Safety's mode and overview again too.
    ["security.configuration_applied", [qk.coreSettings(), qk.connected(), qk.policy(), qk.safety(), qk.vault(), qk.models(), qk.hooks()]],
  ] as const)("%s", (event, keys) => {
    expect(invalidationFor(event)).toEqual(keys);
  });

  it("an event with no queries invalidates nothing", () => {
    expect(invalidationFor("session.event")).toEqual([]);
    // job.changed fires on every status line; the store's jobs slice carries the row itself.
    expect(invalidationFor("job.changed")).toEqual([]);
    expect(invalidationFor("space.weather")).toEqual([]);
  });

  it("only names events Core sends (daemon/src broadcastAdminEvent and direct frames)", () => {
    const core = new Set(["action.updated", "approval.requested", "approval.resolved", "auth.chatgpt.login", "auth.claude.login", "auth.health", "bots.changed", "coding.changed", "coding.install", "context.compacted", "context.meter", "desktop.changed", "devices.changed", "inbox.delivered", "inbox.delivery.held", "inbox.message", "job.changed", "memory.changed", "mode.changed", "models.changed", "notes.changed", "notify.event", "onboarding.changed", "phone.call.changed", "phone.calls.settings.changed", "policy.changed", "proactive.changed", "profile.changed", "profile.test.result", "question.asked", "question.resolved", "security.configuration_applied", "session.opened", "ui.prefs.changed", "usage.chatgpt.limits", "workspace.changed", "workspace.conflict.detected", "workspace.folders.changed", "workspace.roots.changed", "ui.manifest.changed", "tui.layout.changed"]);
    for (const name of Object.keys(INVALIDATION)) expect(core.has(name), name).toBe(true);
  });
});

describe("attachInvalidation", () => {
  function fakeLink(initial: LinkState = "idle") {
    const ev = new Set<(e: CoreEvent) => void>();
    const st = new Set<(s: LinkState) => void>();
    let current = initial;
    return {
      link: {
        get state() { return current; },
        onEvent: (fn: (e: CoreEvent) => void) => { ev.add(fn); return () => { ev.delete(fn); }; },
        onState: (fn: (s: LinkState) => void) => { st.add(fn); return () => { st.delete(fn); }; },
      },
      emit: (e: CoreEvent) => { for (const f of ev) f(e); },
      state: (s: LinkState) => { current = s; for (const f of st) f(s); },
      listeners: () => ev.size + st.size,
    };
  }

  function spyClient() {
    const client = new QueryClient();
    const calls: unknown[] = [];
    client.invalidateQueries = ((filters?: { queryKey?: unknown }) => { calls.push(filters?.queryKey ?? "all"); return Promise.resolve(); });
    return { client, calls };
  }

  // onState does not replay the current state, so a link already connected at attach time
  // must count as the first connect, or the first real reconnect is missed.
  it("a link already connected when attached: its first reconnect refetches everything", () => {
    const { client, calls } = spyClient();
    const f = fakeLink("connected");
    attachInvalidation(f.link, client);
    f.state("offline");
    f.state("connecting");
    f.state("connected");
    expect(calls).toEqual(["all"]);
  });

  it("invalidates on events and refetches everything after a reconnect, not on the first connect", async () => {
    const client = new QueryClient();
    const calls: unknown[] = [];
    client.invalidateQueries = ((filters?: { queryKey?: unknown }) => { calls.push(filters?.queryKey ?? "all"); return Promise.resolve(); });
    const f = fakeLink();
    const off = attachInvalidation(f.link, client);
    f.emit({ event: "devices.changed", data: {} });
    f.emit({ event: "session.event", data: {} });
    f.state("connected");
    f.state("offline");
    f.state("connected");
    await Promise.resolve();
    expect(calls).toEqual([qk.devices(), "all"]);
    off();
    expect(f.listeners()).toBe(0);
  });
});

describe("a settled query after a reconnect (S11 with S02)", () => {
  it("sits out the refetch-everything, but its own event still refetches it", async () => {
    const client = new QueryClient();
    let reads = 0;
    const off = new QueryObserver(client, { queryKey: qk.onboarding(), queryFn: () => { reads += 1; return { done: true }; }, staleTime: Infinity }).subscribe(() => undefined);
    await vi.waitFor(() => { expect(client.getQueryData(qk.onboarding())).toEqual({ done: true }); });
    expect(reads).toBe(1);
    let current: LinkState = "connected";
    const st = new Set<(s: LinkState) => void>();
    const ev = new Set<(e: CoreEvent) => void>();
    const link = {
      get state() { return current; },
      onEvent: (fn: (e: CoreEvent) => void) => { ev.add(fn); return () => { ev.delete(fn); }; },
      onState: (fn: (s: LinkState) => void) => { st.add(fn); return () => { st.delete(fn); }; },
    };
    const set = (s: LinkState) => { current = s; for (const f of st) f(s); };
    const stop = attachInvalidation(link, client, { settled: (key, data) => key[0] === "onboarding" && (data as { done?: boolean } | undefined)?.done === true });
    set("offline");
    set("connected");
    await new Promise((r) => setTimeout(r, 10));
    expect(reads).toBe(1);
    for (const f of ev) f({ event: "onboarding.changed", data: {} });
    await vi.waitFor(() => { expect(reads).toBe(2); });
    stop();
    off();
  });
});

describe("query client defaults", () => {
  it("never polls and never refetches on focus: events drive it", () => {
    const q = createQueryClient().getDefaultOptions().queries;
    expect(q?.refetchInterval).toBe(false);
    expect(q?.refetchOnWindowFocus).toBe(false);
    expect(q?.staleTime).toBe(Infinity);
  });
});
