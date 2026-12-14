/**
 * One behaviour suite for every CoreLink (ARCHITECTURE 3): FakeLink, WsLink and TauriLink must
 * all pass it. A factory gives a fresh link wired to a scriptable FakeCore.
 */
import { afterEach, describe, expect, it } from "vitest";
import { CoreError, OfflineError, TimeoutError } from "../../src/protocol/contractA/errors";
import type { CoreEvent, CoreLink, Diagnostic } from "../../src/protocol/link/CoreLink";
import type { FakeCore } from "../../src/protocol/link/FakeLink";

export interface Harness {
  link: CoreLink;
  core: FakeCore;
  dispose(): Promise<void> | void;
}

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("condition not met in time");
    await tick(10);
  }
}
const QUICK = [5, 10, 20, 40];

export function linkConformance(name: string, make: () => Promise<Harness>) {
  describe(`CoreLink conformance: ${name}`, () => {
    let h: Harness | undefined;
    const open = async () => {
      h = await make();
      await h.link.connect();
      return h;
    };
    afterEach(async () => {
      h?.link.close();
      await h?.dispose();
      h = undefined;
    });

    it("connects and answers ping", async () => {
      const { link, core } = await open();
      core.handle("ping", () => ({ pong: true }));
      expect(link.state).toBe("connected");
      await expect(link.call("ping", {})).resolves.toEqual({ pong: true });
    });

    it("reports state changes", async () => {
      h = await make();
      const seen: string[] = [];
      h.link.onState((s) => seen.push(s));
      await h.link.connect();
      expect(seen).toContain("connected");
      h.link.close();
      expect(h.link.state).toBe("idle");
    });

    it("correlates by id, never by order", async () => {
      const { link, core } = await open();
      core.handle("slow", () => core.defer());
      core.handle("fast", () => ({ who: "fast" }));
      const a = link.callRaw("slow", { n: 1 });
      const b = link.callRaw("fast", { n: 2 });
      await expect(b).resolves.toEqual({ who: "fast" });
      core.settle("slow", { who: "slow" });
      await expect(a).resolves.toEqual({ who: "slow" });
    });

    it("maps an error reply to a CoreError with its code", async () => {
      const { link, core } = await open();
      core.handle("nope", () => ({ error: { code: "forbidden", message: "admin only" } }));
      const err = await link.callRaw("nope", {}).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(CoreError);
      expect((err as CoreError).code).toBe("forbidden");
      expect((err as CoreError).message).toBe("admin only");
    });

    it("times out per call, and a late reply goes to diagnostics", async () => {
      const { link, core } = await open();
      const diags: Diagnostic[] = [];
      link.onDiagnostic((d) => diags.push(d));
      core.handle("hang", () => core.defer());
      const err = await link.callRaw("hang", {}, { timeoutMs: 30 }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(TimeoutError);
      core.settle("hang", { late: true });
      await tick(30);
      expect(diags).toContainEqual(expect.objectContaining({ kind: "late", method: "hang" }));
    });

    it("sends params.request_id and treats idempotent_replay as success", async () => {
      const { link, core } = await open();
      core.handle("make", () => ({ id: "x", idempotent_replay: true }));
      await expect(link.callRaw("make", { a: 1 }, { requestId: "rid-1" })).resolves.toEqual({ id: "x", idempotent_replay: true });
      expect(core.seen("make")[0]).toEqual({ a: 1, request_id: "rid-1" });
    });

    it("retries in_progress with the same request_id, then succeeds", async () => {
      const { link, core } = await open();
      let n = 0;
      core.handle("busy", () => (++n < 3 ? { error: { code: "in_progress", message: "" } } : { done: true }));
      link.setRetryDelays(QUICK);
      await expect(link.callRaw("busy", {}, { requestId: "rid-2" })).resolves.toEqual({ done: true });
      expect(core.seen("busy").map((p) => p.request_id)).toEqual(["rid-2", "rid-2", "rid-2"]);
    });

    it("gives up after five in_progress attempts", async () => {
      const { link, core } = await open();
      core.handle("stuck", () => ({ error: { code: "in_progress", message: "" } }));
      link.setRetryDelays(QUICK);
      const err = await link.callRaw("stuck", {}, { requestId: "rid-3" }).catch((e: unknown) => e);
      expect((err as CoreError).code).toBe("in_progress");
      expect(core.seen("stuck")).toHaveLength(5);
    });

    it("delivers events", async () => {
      const { link, core } = await open();
      const got: CoreEvent[] = [];
      link.onEvent((e) => got.push(e));
      core.emit("approval.requested", { approval_id: "a1" });
      await tick(20);
      expect(got).toContainEqual({ event: "approval.requested", data: { approval_id: "a1" } });
    });

    it("events() is an async iterable of the same events", async () => {
      const { link, core } = await open();
      const it = link.events()[Symbol.asyncIterator]();
      const next = it.next();
      core.emit("widget.updated", { id: "w" });
      await expect(next).resolves.toEqual({ done: false, value: { event: "widget.updated", data: { id: "w" } } });
      await it.return?.();
    });

    it("refuses calls while offline, without sending them", async () => {
      h = await make();
      const err = await h.link.callRaw("ping", {}).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(OfflineError);
      expect(h.core.seen("ping")).toHaveLength(0);
    });

    it("a refused key rejects connect with a CoreError and leaves the link in no_token", async () => {
      h = await make();
      const seen: string[] = [];
      h.link.onState((s) => seen.push(s));
      h.core.refuseKeys();
      const err = await h.link.connect().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(CoreError);
      expect((err as CoreError).code).toBe("no_token");
      expect(h.link.state).toBe("no_token");
      expect(seen).not.toContain("connected");
    });

    it("after a drop it says when it retries; retryNow reconnects at once and resets the count", async () => {
      const { link, core } = await open();
      expect(link.attempt).toBe(0);
      expect(link.nextRetryAt).toBeUndefined();
      core.drop();
      await until(() => link.state === "offline");
      expect(link.attempt).toBe(1);
      expect(link.nextRetryAt).toBeGreaterThan(Date.now());
      await link.retryNow();
      expect(link.state).toBe("connected");
      expect(link.attempt).toBe(0);
      expect(link.nextRetryAt).toBeUndefined();
    });

    it("events() is done once returned, even for a later next()", async () => {
      const { link } = await open();
      const it = link.events()[Symbol.asyncIterator]();
      await it.return?.();
      await expect(it.next()).resolves.toEqual({ done: true, value: undefined });
    });

    it("refuses a request_id longer than Core accepts (128), without sending it", async () => {
      const { link, core } = await open();
      core.handle("make", () => ({ ok: true }));
      const err = await link.callRaw("make", {}, { requestId: "x".repeat(129) }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(CoreError);
      expect((err as CoreError).code).toBe("bad_request");
      expect(core.seen("make")).toHaveLength(0);
      await expect(link.callRaw("make", {}, { requestId: "y".repeat(128) })).resolves.toEqual({ ok: true });
    });

    it("rejects pending calls when the connection drops", async () => {
      const { link, core } = await open();
      core.handle("hang", () => core.defer());
      const p = link.callRaw("hang", {}, { timeoutMs: 5_000 });
      await tick(10);
      core.drop();
      await expect(p).rejects.toBeInstanceOf(OfflineError);
    });
  });
}
