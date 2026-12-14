import { afterEach, describe, expect, it } from "vitest";
import { startFakeDaemon, startStuckRefuser, type FakeDaemon, type StuckRefuser } from "../../../tests/contract/fakeDaemon";
import { controlBackoff } from "../backoff";
import { CoreError, OfflineError } from "../contractA/errors";
import type { Diagnostic } from "./CoreLink";
import { WsLink } from "./WsLink";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

describe("WsLink reconnect (ARCHITECTURE 4.2)", () => {
  let d: FakeDaemon | undefined;
  let link: WsLink | undefined;
  afterEach(async () => {
    link?.close();
    await d?.close();
  });

  /** Captures the reconnect delays instead of waiting them out. Cancel really cancels. */
  const timers = () => {
    const delays: number[] = [];
    const fire: (() => void)[] = [];
    return {
      delays,
      /** Timers scheduled and not yet run or cancelled. */
      pending: () => fire.length,
      runNext: () => fire.shift()?.(),
      schedule: (fn: () => void, ms: number) => {
        delays.push(ms);
        fire.push(fn);
        return () => {
          const i = fire.indexOf(fn);
          if (i >= 0) fire.splice(i, 1);
        };
      },
    };
  };

  /** Like timers(), but cancel does nothing: a timer that fires anyway, as a raced one can. */
  const stubbornTimers = () => {
    const fire: (() => void)[] = [];
    return {
      runAll: () => { for (const f of fire.splice(0)) f(); },
      schedule: (fn: () => void) => {
        fire.push(fn);
        return () => undefined;
      },
    };
  };

  async function until(ok: () => boolean, ms = 3000) {
    const end = Date.now() + ms;
    while (!ok()) {
      if (Date.now() > end) throw new Error("condition not met in time");
      await tick(10);
    }
  }

  it("reconnects with 1 s doubling backoff and jitter after a drop", async () => {
    d = await startFakeDaemon({ token: "t" });
    const t = timers();
    link = new WsLink({ url: d.url, token: "t", random: () => 0.5, schedule: t.schedule });
    await link.connect();
    d.core.drop();
    await tick(30);
    expect(link.state).toBe("offline");
    expect(t.delays).toEqual([controlBackoff(0, () => 0.5)]);
    await d.close();
    t.runNext();
    await tick(50);
    expect(t.delays).toEqual([controlBackoff(0, () => 0.5), controlBackoff(1, () => 0.5)]);
  });

  it("reconnects and works again once Core is back", async () => {
    d = await startFakeDaemon({ token: "t" });
    const t = timers();
    link = new WsLink({ url: d.url, token: "t", random: () => 0.5, schedule: t.schedule });
    await link.connect();
    d.core.handle("ping", () => ({ pong: true }));
    d.core.drop();
    await tick(30);
    t.runNext();
    await tick(80);
    expect(link.state).toBe("connected");
    await expect(link.callRaw("ping", {})).resolves.toEqual({ pong: true });
  });

  it("never opens a second socket while one is connecting", async () => {
    d = await startFakeDaemon({ token: "t" });
    link = new WsLink({ url: d.url, token: "t" });
    await Promise.all([link.connect(), link.connect(), link.connect()]);
    expect(d.connections()).toBe(1);
  });

  it("Retry now resets the backoff", async () => {
    d = await startFakeDaemon({ token: "t" });
    const t = timers();
    link = new WsLink({ url: d.url, token: "t", random: () => 0.5, schedule: t.schedule });
    await link.connect();
    d.core.drop();
    await tick(30);
    await link.retryNow();
    expect(link.state).toBe("connected");
    d.core.drop();
    await tick(30);
    expect(t.delays.at(-1)).toBe(controlBackoff(0, () => 0.5));
  });

  it("does not reconnect after close()", async () => {
    d = await startFakeDaemon({ token: "t" });
    const t = timers();
    link = new WsLink({ url: d.url, token: "t", schedule: t.schedule });
    await link.connect();
    link.close();
    await tick(30);
    expect(t.delays).toEqual([]);
    expect(link.state).toBe("idle");
  });

  it("reports malformed frames and id-0 bad_request as diagnostics", async () => {
    d = await startFakeDaemon({ token: "t" });
    link = new WsLink({ url: d.url, token: "t" });
    const diags: Diagnostic[] = [];
    link.onDiagnostic((x) => diags.push(x));
    await link.connect();
    d.sendRaw("{nope");
    d.sendRaw('{"v":1,"id":0,"ok":false,"error":{"code":"bad_request","message":"malformed"}}');
    await tick(30);
    expect(diags).toContainEqual(expect.objectContaining({ kind: "bad_frame" }));
    expect(diags).toContainEqual(expect.objectContaining({ kind: "bad_request", message: "malformed" }));
  });

  it("a wrong token is refused: the link reports no_token and does not loop", async () => {
    d = await startFakeDaemon({ token: "right" });
    const t = timers();
    link = new WsLink({ url: d.url, token: "wrong", schedule: t.schedule });
    await link.connect().catch(() => undefined);
    await tick(30);
    expect(link.state).toBe("no_token");
    expect(t.delays).toEqual([]);
  });

  it("close() while connecting settles connect() and a later connect() opens a fresh socket", async () => {
    d = await startFakeDaemon({ token: "t" });
    link = new WsLink({ url: d.url, token: "t" });
    const release = d.holdOpens();
    const first = link.connect();
    await tick(20);
    expect(link.state).toBe("connecting");
    link.close();
    const err = await Promise.race([first.catch((e: unknown) => e), tick(500).then(() => "hung")]);
    expect(err).toBeInstanceOf(OfflineError);
    expect(link.state).toBe("idle");
    release();
    await Promise.race([link.connect(), tick(1000).then(() => { throw new Error("second connect hung"); })]);
    expect(link.state).toBe("connected");
  });

  it("connect() cancels a scheduled retry, so timers never stack", async () => {
    d = await startFakeDaemon({ token: "t" });
    const t = timers();
    link = new WsLink({ url: d.url, token: "t", random: () => 0.5, schedule: t.schedule });
    await link.connect();
    d.core.drop();
    await until(() => link?.state === "offline");
    expect(t.pending()).toBe(1);
    await link.connect();
    expect(t.pending()).toBe(0);
    d.core.drop();
    await until(() => link?.state === "offline");
    expect(t.pending()).toBe(1);
  });

  it("close() cancels a scheduled retry", async () => {
    d = await startFakeDaemon({ token: "t" });
    const t = timers();
    link = new WsLink({ url: d.url, token: "t", random: () => 0.5, schedule: t.schedule });
    await link.connect();
    d.core.drop();
    await until(() => link?.state === "offline");
    link.close();
    expect(t.pending()).toBe(0);
  });

  it("a retry timer scheduled before close() is a no-op even if it fires", async () => {
    d = await startFakeDaemon({ token: "t" });
    const t = stubbornTimers();
    link = new WsLink({ url: d.url, token: "t", schedule: t.schedule });
    await link.connect();
    d.core.drop();
    await until(() => link?.state === "offline");
    const before = d.connections();
    link.close();
    t.runAll();
    await tick(50);
    expect(link.state).toBe("idle");
    expect(d.connections()).toBe(before);
  });

  it("reports connected only once Core answers the first ping", async () => {
    d = await startFakeDaemon({ token: "t" });
    link = new WsLink({ url: d.url, token: "t" });
    d.core.handle("ping", () => d?.core.defer());
    const p = link.connect();
    await tick(50);
    expect(link.state).toBe("connecting");
    d.core.settle("ping", { pong: true });
    await p;
    expect(link.state).toBe("connected");
  });

  it("a refused key never flashes connected and rejects with CoreError no_token", async () => {
    d = await startFakeDaemon({ token: "right" });
    const t = timers();
    link = new WsLink({ url: d.url, token: "wrong", schedule: t.schedule });
    const seen: string[] = [];
    link.onState((s) => seen.push(s));
    const err = await link.connect().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CoreError);
    expect((err as CoreError).code).toBe("no_token");
    expect(seen).not.toContain("connected");
    expect(link.state).toBe("no_token");
  });

  describe("an older Core that sends close 1008 but keeps the TCP connection", () => {
    let r: StuckRefuser | undefined;
    afterEach(async () => {
      link?.close();
      await r?.close();
      r = undefined;
    });

    it("reaches no_token promptly while connecting", async () => {
      r = await startStuckRefuser();
      const t = timers();
      link = new WsLink({ url: r.url, token: "wrong", schedule: t.schedule });
      const started = Date.now();
      const err = await link.connect().catch((e: unknown) => e);
      expect((err as CoreError).code).toBe("no_token");
      expect(link.state).toBe("no_token");
      expect(Date.now() - started).toBeLessThan(3000);
      expect(t.delays).toEqual([]);
    });
  });

  it("a call that finds the socket CLOSING treats it as a drop", async () => {
    d = await startFakeDaemon({ token: "t" });
    const t = timers();
    link = new WsLink({ url: d.url, token: "t", random: () => 0.5, schedule: t.schedule });
    await link.connect();
    d.stallClose(1001, "going away");
    await tick(50);
    const err = await link.callRaw("ping", {}, { timeoutMs: 2000 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OfflineError);
    expect(link.state).toBe("offline");
    expect(t.pending()).toBe(1);
  });

  it("forgets a timed-out call but still reports its late reply", async () => {
    d = await startFakeDaemon({ token: "t" });
    link = new WsLink({ url: d.url, token: "t" });
    await link.connect();
    const diags: Diagnostic[] = [];
    link.onDiagnostic((x) => diags.push(x));
    d.core.handle("hang", () => d?.core.defer());
    await link.callRaw("hang", {}, { timeoutMs: 20 }).catch(() => undefined);
    expect((link as unknown as { pending: Map<number, unknown> }).pending.size).toBe(0);
    d.core.settle("hang", { late: true });
    await tick(30);
    expect(diags).toContainEqual({ kind: "late", method: "hang" });
  });

  it("bad_frame diagnostics never carry secrets", async () => {
    d = await startFakeDaemon({ token: "t" });
    link = new WsLink({ url: d.url, token: "t" });
    const diags: Diagnostic[] = [];
    link.onDiagnostic((x) => diags.push(x));
    await link.connect();
    d.sendRaw(JSON.stringify({ v: 2, api_key: "sk-live-123", sig: "abc", note: "hi" }));
    d.sendRaw("{not json sk-live-456");
    await tick(30);
    const texts = diags.filter((x) => x.kind === "bad_frame").map((x) => (x as { text: string }).text);
    expect(texts).toHaveLength(2);
    for (const text of texts) expect(text).not.toMatch(/sk-live|abc/);
    expect(texts[0]).toContain("‹redacted›");
    expect(texts[0]).toContain("hi");
    expect(texts[1]).toMatch(/\b21 bytes\b/);
  });
});
