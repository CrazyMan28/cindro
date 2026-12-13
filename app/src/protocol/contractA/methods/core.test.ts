import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { FakeCore, FakeLink } from "../../link/FakeLink";
import { CoreError } from "../errors";
import { defineMethod, methodMeta, methodNames } from "../registry";
import "./core";

describe("method registry", () => {
  it("declares ping and status.get with their timeouts", () => {
    expect(methodNames()).toEqual(expect.arrayContaining(["ping", "status.get"]));
    expect(methodMeta("ping")?.timeoutMs).toBe(15_000);
  });

  it("refuses to declare a method twice", () => {
    expect(() => defineMethod("ping", z.object({}), z.object({}), {})).toThrow(/already/);
  });
});

describe("typed calls", () => {
  let core: FakeCore;
  let link: FakeLink;
  beforeEach(async () => {
    core = new FakeCore();
    link = new FakeLink(core);
    await link.connect();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("validates results loudly in dev and test builds", async () => {
    core.handle("status.get", () => ({ version: 7 }));
    const err = await link.call("status.get", {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(String(err)).toMatch(/status\.get/);
  });

  it("returns the parsed result", async () => {
    core.handle("status.get", () => ({ version: "1.2.3", uptime_s: 5 }));
    await expect(link.call("status.get", {})).resolves.toMatchObject({ version: "1.2.3" });
  });

  it("gives a mutating method a fresh request_id and reuses it on in_progress retries", async () => {
    defineMethod("test.mutate", z.object({ x: z.number() }), z.object({ ok: z.boolean() }), { mutating: true });
    let n = 0;
    core.handle("test.mutate", () => (++n < 2 ? { error: { code: "in_progress", message: "" } } : { ok: true }));
    link.setRetryDelays([1, 1, 1, 1]);
    await expect(link.callRaw("test.mutate", { x: 1 })).resolves.toEqual({ ok: true });
    const ids = core.seen("test.mutate").map((p) => p.request_id);
    expect(ids).toHaveLength(2);
    expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(ids[1]).toBe(ids[0]);
  });

  it("default in_progress backoff is 250 ms → 2 s, at most 5 attempts", async () => {
    vi.useFakeTimers();
    core.handle("busy", () => ({ error: { code: "in_progress", message: "" } }));
    const p = link.callRaw("busy", {}, { requestId: "r" }).catch((e: unknown) => e);
    for (const ms of [250, 500, 1000, 2000]) {
      await vi.advanceTimersByTimeAsync(ms - 1);
      const before = core.seen("busy").length;
      await vi.advanceTimersByTimeAsync(1);
      expect(core.seen("busy").length).toBe(before + 1);
    }
    expect(((await p) as CoreError).code).toBe("in_progress");
    expect(core.seen("busy")).toHaveLength(5);
  });

  it("uses the method's family timeout when the caller sets none", async () => {
    vi.useFakeTimers();
    core.handle("outpost.run", () => core.defer());
    const p = link.callRaw("outpost.run", {}).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(299_999);
    let settled = false;
    void p.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(((await p) as Error).name).toBe("TimeoutError");
  });
});
