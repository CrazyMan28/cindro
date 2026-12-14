/** F09: the services restore the saved Query cache at start and keep saving it. */
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { memoryPersistStore, persistQueryCache } from "../query/persist";
import { createServices } from "./services";

describe("createServices and the Query cache", () => {
  it("restores what the last run saved", () => {
    vi.useFakeTimers();
    try {
      const store = memoryPersistStore();
      const before = new QueryClient();
      const stop = persistQueryCache(before, store, { throttleMs: 10 });
      before.setQueryData(["bots"], [{ id: "exec" }]);
      vi.advanceTimersByTime(10);
      stop();
      const s = createServices(null, { persist: store });
      expect(s.query.getQueryData(["bots"])).toEqual([{ id: "exec" }]);
      s.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("seed (every connect, F08 Outcome)", () => {
  it("re-seeds bots, jobs, approvals, questions and calls, clearing what Core dropped", async () => {
    const { FakeCore, FakeLink } = await import("../protocol/link/FakeLink");
    const { memoryStore } = await import("../protocol/outbox");
    const { seed, SEED_CALLS } = await import("./services");
    expect(SEED_CALLS.map(([m]) => m)).toEqual(["bots.list", "jobs.list", "approval.pending", "question.list", "phone.calls.list"]);
    const c = new FakeCore();
    c.handle("ping", () => ({ pong: true }));
    c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
    c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
    for (const [m, r] of [["bots.list", { bots: [] }], ["jobs.list", { jobs: [] }], ["approval.pending", { approvals: [] }], ["question.list", { questions: [] }], ["phone.calls.list", { live: [] }]] as const) c.handle(m, () => r);
    const link = new FakeLink(c, { outbox: memoryStore() });
    await link.connect();
    const s = createServices(link);
    s.app.getState().ingest({ type: "event", event: { event: "phone.call.changed", data: { call_id: "gone", bot_id: "exec", state: "active" } }, at: Date.now() });
    s.app.getState().ingest({ type: "event", event: { event: "approval.requested", data: { approval_id: "gone_ap", session_id: "", question: "Old?" } }, at: Date.now() });
    expect(Object.keys(s.app.getState().data.calls)).toEqual(["gone"]);
    await seed(link, s.app, s.query);
    expect(Object.keys(s.app.getState().data.calls)).toEqual([]);
    // Team's bots query starts from the seed, so a connect reads bots.list once (S03).
    expect(s.query.getQueryData(["bots"])).toEqual({ bots: [] });
    expect(Object.keys(s.app.getState().data.approvals)).toEqual([]);
    s.dispose();
    link.close();
  });
});

describe("toasts (BRIEF §4: a 6-second Undo)", () => {
  it("an Undo pressed after the toast went is never run, and expiry runs onExpire once", () => {
    vi.useFakeTimers();
    try {
      const s = createServices(null);
      const t = s.toasts.getState();
      const undo = vi.fn();
      const expire = vi.fn();
      t.show("Removed", { label: "Undo", run: undo }, { onExpire: expire });
      const id = s.toasts.getState().toasts[0]?.id ?? 0;
      vi.advanceTimersByTime(6_100);
      expect(s.toasts.getState().toasts).toEqual([]);
      expect(expire).toHaveBeenCalledOnce();
      t.act(id);
      expect(undo).not.toHaveBeenCalled();
      s.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("acting runs the action, dismisses the toast and never runs onExpire", () => {
    vi.useFakeTimers();
    try {
      const s = createServices(null);
      const undo = vi.fn();
      const expire = vi.fn();
      s.toasts.getState().show("Removed", { label: "Undo", run: undo }, { onExpire: expire });
      s.toasts.getState().act(s.toasts.getState().toasts[0]?.id ?? 0);
      expect(undo).toHaveBeenCalledOnce();
      vi.advanceTimersByTime(10_000);
      expect(expire).not.toHaveBeenCalled();
      expect(s.toasts.getState().toasts).toEqual([]);
      s.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a held toast (pointer or focus on it) keeps its time; release runs out what was left", () => {
    vi.useFakeTimers();
    try {
      const s = createServices(null);
      s.toasts.getState().show("Saved");
      const id = s.toasts.getState().toasts[0]?.id ?? 0;
      vi.advanceTimersByTime(4_000);
      s.toasts.getState().hold(id);
      vi.advanceTimersByTime(30_000);
      expect(s.toasts.getState().toasts).toHaveLength(1);
      s.toasts.getState().release(id);
      vi.advanceTimersByTime(1_900);
      expect(s.toasts.getState().toasts).toHaveLength(1);
      vi.advanceTimersByTime(200);
      expect(s.toasts.getState().toasts).toEqual([]);
      s.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
