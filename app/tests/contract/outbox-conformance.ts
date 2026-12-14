/**
 * F06: one outbox-and-resume suite for every CoreLink (ARCHITECTURE 4.4). FakeLink and WsLink run
 * it in TS; TauriLink runs it against fakeTauri, which mirrors the Rust link. A factory gives a
 * fresh link over a scriptable FakeCore and the outbox store it should keep its file in.
 */
import { afterEach, describe, expect, it } from "vitest";
import { CoreError } from "../../src/protocol/contractA/errors";
import type { CoreEvent, CoreLink, Params } from "../../src/protocol/link/CoreLink";
import type { FakeCore } from "../../src/protocol/link/FakeLink";
import { memoryStore, type OutboxStore } from "../../src/protocol/outbox";

export interface OutboxHarness {
  link: CoreLink;
  core: FakeCore;
  dispose(): Promise<void> | void;
}

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("condition not met in time");
    await tick(5);
  }
}
const RESUME = ["session.subscribe", "events.since", "session.send"];

/** Scripts Core for a resume and logs those calls in order. */
function script(core: FakeCore) {
  const log: { method: string; params: Params }[] = [];
  core.handle("ping", () => ({ pong: true }));
  const on = (method: string, fn: (p: Params) => unknown) => {
    core.handle(method, (p) => {
      log.push({ method, params: p });
      return fn(p);
    });
  };
  on("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  on("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  on("session.send", () => ({ accepted: true }));
  return { log, on, methods: () => log.map((l) => l.method).filter((m) => RESUME.includes(m)), of: (m: string) => log.filter((l) => l.method === m).map((l) => l.params) };
}

export function outboxConformance(name: string, make: (opts: { store: OutboxStore }) => Promise<OutboxHarness>) {
  describe(`CoreLink outbox and resume: ${name}`, () => {
    const live: OutboxHarness[] = [];
    const start = async (store: OutboxStore = memoryStore()) => {
      const h = await make({ store });
      live.push(h);
      return { ...h, s: script(h.core) };
    };
    afterEach(async () => {
      for (const h of live.splice(0)) {
        h.link.close();
        await h.dispose();
      }
    });

    it("on connect it subscribes, catches up, then flushes the outbox, in that order", async () => {
      const { link, s } = await start();
      await expect(link.send({ session_id: "s1", text: "one" })).resolves.toMatchObject({ status: "queued" });
      await link.send({ session_id: "s1", text: "two" });
      expect(s.methods()).toEqual([]);
      await link.connect();
      await until(() => link.outbox().length === 0);
      expect(s.methods()).toEqual(["session.subscribe", "events.since", "session.send", "session.send"]);
      expect(s.of("session.subscribe")[0]).toEqual({ session_ids: [], mode: "replace", since_seq: {} });
      const sent = s.of("session.send");
      expect(sent.map((p) => p.text)).toEqual(["one", "two"]);
      for (const p of sent) {
        expect(p).toMatchObject({ session_id: "s1" });
        expect(typeof p.request_id).toBe("string");
        expect(typeof p.client_message_id).toBe("string");
        expect(typeof p.time_zone).toBe("string");
      }
    });

    it("coalesces watchers in one tick into one session.subscribe of the union, and letting go resubscribes", async () => {
      const { link, s } = await start();
      await link.connect();
      await until(() => s.of("session.subscribe").length === 1);
      const offMain = link.watchSessions(["b", "a"]);
      link.watchSessions(["a", "c"]);
      await until(() => s.of("session.subscribe").length === 2);
      await tick(30);
      expect(s.of("session.subscribe")).toHaveLength(2);
      expect(s.of("session.subscribe")[1]).toMatchObject({ session_ids: ["a", "b", "c"], mode: "replace" });
      offMain();
      await until(() => s.of("session.subscribe").length === 3);
      expect(s.of("session.subscribe")[2]).toMatchObject({ session_ids: ["a", "c"], mode: "replace" });
    });

    it("drops a session.event it has already seen, and resumes from its cursor after a drop", async () => {
      const { link, core, s } = await start();
      link.watchSessions(["s"]);
      const seqs: unknown[] = [];
      link.onEvent((e) => { if (e.event === "session.event") seqs.push((e.data as { seq?: number }).seq); });
      await link.connect();
      await until(() => s.of("session.subscribe").length === 1);
      for (const seq of [1, 2, 2, 1, 3]) core.emit("session.event", { session_id: "s", seq, ev: { kind: "message" } });
      core.emit("session.event", { session_id: "s", ev: { kind: "message_delta" } });
      await until(() => seqs.length === 4);
      expect(seqs).toEqual([1, 2, 3, undefined]);
      core.drop();
      await until(() => link.state === "offline");
      await link.retryNow();
      await until(() => s.of("session.subscribe").length === 2);
      expect(s.of("session.subscribe")[1]).toEqual({ session_ids: ["s"], mode: "replace", since_seq: { s: 3 } });
    });

    it("watchSessions seeds the cursor from history it already loaded", async () => {
      const { link, s } = await start();
      link.watchSessions(["s"], { s: 41 });
      await link.connect();
      await until(() => s.of("session.subscribe").length === 1);
      expect(s.of("session.subscribe")[0]).toEqual({ session_ids: ["s"], mode: "replace", since_seq: { s: 41 } });
    });

    it("a watch that says what it holds is replayed from there, even when the union is unchanged and the cursor moved past it", async () => {
      const { link, core, s } = await start();
      const offFirst = link.watchSessions(["s"]);
      const seqs: unknown[] = [];
      link.onEvent((e) => { if (e.event === "session.event") seqs.push((e.data as { seq?: number }).seq); });
      await link.connect();
      await until(() => s.of("session.subscribe").length === 1);
      // Event 4 landed before this link subscribed (lost); 5 arrived live.
      core.emit("session.event", { session_id: "s", seq: 5, ev: { kind: "message" } });
      await until(() => seqs.length === 1);
      s.on("session.subscribe", (p) => {
        const since = (p.since_seq as Record<string, number> | undefined)?.s;
        if (since === 3) {
          core.emit("session.event", { session_id: "s", seq: 4, ev: { kind: "message" } });
          core.emit("session.event", { session_id: "s", seq: 5, ev: { kind: "message" } });
          core.emit("session.replayed", { session_id: "s", last_seq: 5 });
        }
        return { subscribed: p.session_ids };
      });
      // The page this caller loaded reached seq 3: the same session, watched again from there.
      offFirst();
      link.watchSessions(["s"], { s: 3 });
      await until(() => s.of("session.subscribe").length === 2);
      expect(s.of("session.subscribe")[1]).toEqual({ session_ids: ["s"], mode: "replace", since_seq: { s: 3 } });
      await until(() => seqs.length === 3);
      expect(seqs).toEqual([5, 4, 5]);
    });

    it("re-emits session.replayed with how many new events came back", async () => {
      const { link, core, s } = await start();
      link.watchSessions(["s"], { s: 1 });
      const replayed: unknown[] = [];
      link.onEvent((e) => { if (e.event === "session.replayed") replayed.push(e.data); });
      s.on("session.subscribe", (p) => {
        core.emit("session.event", { session_id: "s", seq: 2, ev: { kind: "message" } });
        core.emit("session.event", { session_id: "s", seq: 3, ev: { kind: "final" } });
        core.emit("session.replayed", { session_id: "s", last_seq: 3 });
        return { subscribed: p.session_ids, replaying: { s: 1 } };
      });
      await link.connect();
      await until(() => replayed.length === 1);
      expect(replayed[0]).toEqual({ session_id: "s", last_seq: 3, count: 2 });
    });

    it("a resubscribe while connected passes session.replayed on without a count (only a connect's resume is counted)", async () => {
      const { link, core, s } = await start();
      const replayed: unknown[] = [];
      link.onEvent((e) => { if (e.event === "session.replayed") replayed.push(e.data); });
      await link.connect();
      await until(() => s.of("session.subscribe").length === 1);
      s.on("session.subscribe", (p) => {
        core.emit("session.event", { session_id: "b", seq: 6, ev: { kind: "message" } });
        core.emit("session.replayed", { session_id: "b", last_seq: 6 });
        return { subscribed: p.session_ids };
      });
      link.watchSessions(["b"], { b: 5 });
      await until(() => replayed.length === 1);
      expect(replayed[0]).toEqual({ session_id: "b", last_seq: 6 });
    });

    it("flushes the outbox only after the subscribe's replay was delivered", async () => {
      const { link, core, s } = await start();
      link.watchSessions(["s"], { s: 1 });
      const order: string[] = [];
      link.onEvent((e) => { if (e.event === "session.replayed") order.push("replayed"); });
      s.on("session.subscribe", (p) => {
        core.emit("session.event", { session_id: "s", seq: 2, ev: { kind: "message" } });
        core.emit("session.replayed", { session_id: "s", last_seq: 2 });
        return { subscribed: p.session_ids };
      });
      s.on("session.send", () => { order.push("send"); return { accepted: true }; });
      await link.send({ session_id: "s", text: "queued" });
      await link.connect();
      await until(() => link.outbox().length === 0);
      expect(order).toEqual(["replayed", "send"]);
    });

    it("after close, connecting again still subscribes to what is watched", async () => {
      const { link, s } = await start();
      link.watchSessions(["s1"]);
      await link.connect();
      await until(() => s.of("session.subscribe").length === 1);
      link.close();
      await link.connect();
      await until(() => s.of("session.subscribe").length === 2);
      expect(s.of("session.subscribe")[1]).toMatchObject({ session_ids: ["s1"], mode: "replace" });
    });

    it("send while connected goes at once and resolves sent with its request_id", async () => {
      const { link, s } = await start();
      await link.connect();
      const out = await link.send({ session_id: "s1", text: "now" });
      expect(out.status).toBe("sent");
      const p = s.of("session.send")[0];
      // Core's device channel honours client_message_id only when it equals request_id.
      expect(p).toMatchObject({ session_id: "s1", text: "now", client_message_id: out.request_id, request_id: out.request_id });
      expect(link.outbox()).toEqual([]);
    });

    it("a caller's UUID client_message_id is sent as the request_id too", async () => {
      const { link, s } = await start();
      await link.connect();
      const bubble = "0190a5b2-7c3d-7e4f-8a1b-2c3d4e5f6a7b";
      const out = await link.send({ session_id: "s1", text: "mine", client_message_id: bubble });
      expect(out).toEqual({ status: "sent", request_id: bubble });
      expect(s.of("session.send")[0]).toMatchObject({ client_message_id: bubble, request_id: bubble });
    });

    it("tells onOutbox listeners what is waiting", async () => {
      const { link } = await start();
      const sizes: number[] = [];
      link.onOutbox((items) => sizes.push(items.length));
      await link.send({ session_id: "s1", text: "wait" });
      await until(() => sizes.includes(1));
      expect(link.outbox().map((i) => i.text)).toEqual(["wait"]);
      await link.connect();
      await until(() => sizes.at(-1) === 0);
    });

    it("exactly once: a drop mid-send retries with the same request_id, and idempotent_replay clears it", async () => {
      const { link, core, s } = await start();
      let first = true;
      s.on("session.send", () => {
        if (first) { first = false; return core.defer(); }
        return { idempotent_replay: true };
      });
      await link.connect();
      const out = link.send({ session_id: "s1", text: "flaky" });
      await until(() => s.of("session.send").length === 1);
      core.drop();
      await expect(out).resolves.toMatchObject({ status: "queued" });
      expect(link.outbox()).toHaveLength(1);
      await link.retryNow();
      await until(() => link.outbox().length === 0);
      const ids = s.of("session.send").map((p) => p.request_id);
      expect(ids).toHaveLength(2);
      expect(ids[0]).toBe(ids[1]);
    });

    it("a refused send rejects with Core's error and waits as failed; retrySend resends it, discardSend drops it", async () => {
      const { link, s } = await start();
      let refuse = true;
      s.on("session.send", () => (refuse ? { error: { code: "no_session", message: "gone" } } : { accepted: true }));
      await link.connect();
      const err = await link.send({ session_id: "s1", text: "lost" }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(CoreError);
      expect((err as CoreError).code).toBe("no_session");
      await until(() => link.outbox()[0]?.failed?.code === "no_session");
      const rid = link.outbox()[0]?.request_id ?? "";
      refuse = false;
      await link.retrySend(rid);
      await until(() => link.outbox().length === 0);
      expect(s.of("session.send").map((p) => p.request_id)).toEqual([rid, rid]);
      refuse = true;
      await link.send({ session_id: "s1", text: "drop me" }).catch(() => undefined);
      await until(() => link.outbox().length === 1);
      link.discardSend(link.outbox()[0]?.request_id ?? "");
      await until(() => link.outbox().length === 0);
    });

    it("never queues a secure call: offline it is refused with offline_secure", async () => {
      const { link, s } = await start();
      const err = await link.send({ session_id: "s1", text: "secret" }, { secure: true }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(CoreError);
      expect((err as CoreError).code).toBe("offline_secure");
      expect((err as CoreError).copy.what).toBe("Connect to Cindro Core first");
      const raw = await link.callRaw("vault.put", { name: "x" }, { secure: true }).catch((e: unknown) => e);
      expect((raw as CoreError).code).toBe("offline_secure");
      expect(link.outbox()).toEqual([]);
      await link.connect();
      await tick(30);
      expect(s.of("session.send")).toEqual([]);
    });

    it("a secure send while connected goes straight to Core and is never kept", async () => {
      const { link, s } = await start();
      s.on("session.send", () => ({ error: { code: "unavailable", message: "restarting" } }));
      await link.connect();
      await expect(link.send({ session_id: "s1", text: "secret" }, { secure: true })).rejects.toMatchObject({ code: "unavailable" });
      expect(link.outbox()).toEqual([]);
      expect(s.of("session.send")).toHaveLength(1);
    });

    it("a secure send carries the time zone, and its client_message_id is its request_id", async () => {
      const { link, s } = await start();
      await link.connect();
      const out = await link.send({ session_id: "s1", text: "secret" }, { secure: true });
      const p = s.of("session.send")[0];
      expect(typeof p?.time_zone).toBe("string");
      expect((p?.time_zone as string).length).toBeGreaterThan(0);
      expect(p).toMatchObject({ request_id: out.request_id, client_message_id: out.request_id });
    });

    it("the outbox outlives the link: a new link on the same store sends what the old one held", async () => {
      const store = memoryStore();
      const a = await start(store);
      const queued = await a.link.send({ session_id: "s1", text: "kept" });
      a.link.close();
      const b = await start(store);
      expect(b.link.outbox().map((i) => i.text)).toEqual(["kept"]);
      await b.link.connect();
      await until(() => b.link.outbox().length === 0);
      expect(b.s.of("session.send")).toMatchObject([{ text: "kept", request_id: queued.request_id }]);
    });

    it("saves cursor moves after a wait, and close writes the pending one", async () => {
      const saves: { last_seq?: Record<string, number> }[] = [];
      const store: OutboxStore = { load: () => undefined, save: (f) => { saves.push(structuredClone(f) as { last_seq?: Record<string, number> }); } };
      const { link, core, s } = await start(store);
      link.watchSessions(["s"]);
      const seqs: unknown[] = [];
      link.onEvent((e) => { if (e.event === "session.event") seqs.push((e.data as { seq?: number }).seq); });
      await link.connect();
      await until(() => s.of("events.since").length === 1);
      await tick(5);
      const before = saves.length;
      for (let seq = 1; seq <= 20; seq++) core.emit("session.event", { session_id: "s", seq, ev: { kind: "message" } });
      await until(() => seqs.length === 20);
      expect(saves.length).toBeLessThanOrEqual(before + 1);
      expect(saves.filter((f) => f.last_seq?.s !== undefined).length).toBe(0);
      link.close();
      await until(() => saves.at(-1)?.last_seq?.s === 20);
    });

    it("a retryable refusal while connected is sent again later, with no reconnect", async () => {
      const { link, s } = await start();
      let n = 0;
      s.on("session.send", () => (n++ === 0 ? { error: { code: "unavailable", message: "restarting" } } : { accepted: true }));
      await link.connect();
      await until(() => s.of("events.since").length === 1);
      await tick(10);
      await expect(link.send({ session_id: "s1", text: "later" })).resolves.toMatchObject({ status: "queued" });
      await until(() => link.outbox().length === 0, 3000);
      const ids = s.of("session.send").map((p) => p.request_id);
      expect(ids).toHaveLength(2);
      expect(ids[0]).toBe(ids[1]);
      expect(link.state).toBe("connected");
    });

    it("catches up on global events by gseq after a reconnect, and re-emits them with their gseq", async () => {
      const { link, core, s } = await start();
      s.on("events.since", (p) => (p.limit === 1
        ? { events: [{ gseq: 5, ts: 1, topic: "approval.resolved", data: { approval_id: "old" } }], has_more: true, last_gseq: 5 }
        : { events: [{ gseq: 6, ts: 2, topic: "approval.resolved", data: { approval_id: "a1" } }], has_more: false, last_gseq: 6 }));
      const got: CoreEvent[] = [];
      link.onEvent((e) => { if (e.event === "approval.resolved") got.push(e); });
      await link.connect();
      await until(() => s.of("events.since").length === 1);
      expect(s.of("events.since")[0]).toEqual({ gseq: 0, limit: 1 });
      core.drop();
      await until(() => link.state === "offline");
      await link.retryNow();
      await until(() => got.length === 1);
      expect(s.of("events.since")[1]).toEqual({ gseq: 5, limit: 500 });
      expect(got[0]).toEqual({ event: "approval.resolved", data: { approval_id: "a1" }, gseq: 6 });
    });

    it("an older Core without session.subscribe or events.since still gets the outbox", async () => {
      const { link, core } = await start();
      const sent: Params[] = [];
      for (const m of ["session.subscribe", "events.since"]) core.handle(m, () => ({ error: { code: "unknown_method", message: m } }));
      core.handle("session.send", (p) => { sent.push(p); return { accepted: true }; });
      await link.send({ session_id: "s1", text: "still" });
      await link.connect();
      await until(() => link.outbox().length === 0);
      expect(sent.map((p) => p.text)).toEqual(["still"]);
    });
  });
}
