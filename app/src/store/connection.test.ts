/**
 * F06: the connection slice: link state, retry countdown, the outbox ("Waiting to send"), and
 * replayedCount for "Caught up · N new" (ARCHITECTURE 4.4, FEATURES C.offline-outbox).
 */
import { describe, expect, it } from "vitest";
import { FakeCore, FakeLink } from "../protocol/link/FakeLink";
import { memoryStore } from "../protocol/outbox";
import { createConnectionStore } from "./connection";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("condition not met in time");
    await tick(5);
  }
}

function setup() {
  const core = new FakeCore();
  core.handle("ping", () => ({ pong: true }));
  core.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  core.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  core.handle("session.send", () => ({ accepted: true }));
  const link = new FakeLink(core, { outbox: memoryStore() });
  const store = createConnectionStore(link);
  return { core, link, store };
}

describe("connection store", () => {
  it("mirrors the link's state, attempt and next retry", async () => {
    const { core, link, store } = setup();
    expect(store.getState().state).toBe("idle");
    await link.connect();
    expect(store.getState()).toMatchObject({ state: "connected", attempt: 0, nextRetryAt: undefined });
    core.drop();
    await until(() => store.getState().state === "offline");
    expect(store.getState().attempt).toBe(1);
    expect(store.getState().nextRetryAt).toBeGreaterThan(Date.now());
    link.close();
  });

  it("counts what is waiting to send and what failed", async () => {
    const { core, link, store } = setup();
    await link.send({ session_id: "s", text: "one" });
    await link.send({ session_id: "s", text: "two" });
    expect(store.getState()).toMatchObject({ waiting: 2, failed: 0 });
    expect(store.getState().outbox.map((i) => i.text)).toEqual(["one", "two"]);
    core.handle("session.send", (p) => (p.text === "one" ? { error: { code: "forbidden", message: "no" } } : { accepted: true }));
    await link.connect();
    await until(() => store.getState().waiting === 0);
    expect(store.getState()).toMatchObject({ waiting: 0, failed: 1 });
    link.close();
  });

  it("sums session.replayed counts since the last connect into replayedCount", async () => {
    const { core, link, store } = setup();
    link.watchSessions(["a", "b"], { a: 1, b: 1 });
    core.handle("session.subscribe", (p) => {
      core.emit("session.event", { session_id: "a", seq: 2, ev: { kind: "message" } });
      core.emit("session.event", { session_id: "a", seq: 3, ev: { kind: "message" } });
      core.emit("session.replayed", { session_id: "a", last_seq: 3 });
      core.emit("session.event", { session_id: "b", seq: 2, ev: { kind: "tool_call" } });
      core.emit("session.replayed", { session_id: "b", last_seq: 2 });
      return { subscribed: p.session_ids, replaying: { a: 1, b: 1 } };
    });
    await link.connect();
    await until(() => store.getState().replayedCount === 3);
    expect(store.getState().caughtUp?.count).toBe(3);
    core.drop();
    await until(() => store.getState().state === "offline");
    core.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
    await link.retryNow();
    await until(() => store.getState().state === "connected");
    expect(store.getState().replayedCount).toBe(0);
    link.close();
  });

  it("caughtUp is only for the resume right after a connect, and never for 0 new", async () => {
    const { core, link, store } = setup();
    link.watchSessions(["a"], { a: 3 });
    const replays: Record<string, { seq: number; last: number }> = {};
    core.handle("session.subscribe", (p) => {
      const since = (p.since_seq ?? {}) as Record<string, number>;
      for (const sid of Object.keys(since)) {
        const r = replays[sid];
        if (r) core.emit("session.event", { session_id: sid, seq: r.seq, ev: { kind: "message" } });
        core.emit("session.replayed", { session_id: sid, last_seq: r?.last ?? since[sid] });
      }
      return { subscribed: p.session_ids };
    });
    // Nothing new on connect: no toast.
    await link.connect();
    await until(() => store.getState().state === "connected");
    await tick(30);
    expect(store.getState().caughtUp).toBeUndefined();
    expect(store.getState().replayedCount).toBe(0);
    // A chat switch while connected resubscribes and replays, but that is not "caught up".
    replays.b = { seq: 6, last: 6 };
    link.watchSessions(["b"], { b: 5 });
    await until(() => store.getState().caughtUp !== undefined, 200).catch(() => undefined);
    expect(store.getState().caughtUp).toBeUndefined();
    expect(store.getState().replayedCount).toBe(0);
    // A reconnect that brings back new events is.
    replays.a = { seq: 4, last: 4 };
    core.drop();
    await until(() => store.getState().state === "offline");
    await link.retryNow();
    await until(() => store.getState().caughtUp !== undefined);
    expect(store.getState().caughtUp?.count).toBe(1);
    expect(store.getState().replayedCount).toBe(1);
    link.close();
  });

  it("stops listening once disposed", async () => {
    const { link, store } = setup();
    store.getState().dispose();
    await link.connect();
    expect(store.getState().state).toBe("idle");
    link.close();
  });
});
