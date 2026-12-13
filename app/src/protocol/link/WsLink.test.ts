import { afterEach, describe, expect, it } from "vitest";
import { startFakeDaemon, type FakeDaemon } from "../../../tests/contract/fakeDaemon";
import { controlBackoff } from "../backoff";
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

  /** Captures the reconnect delays instead of waiting them out. */
  const timers = () => {
    const delays: number[] = [];
    const fire: (() => void)[] = [];
    return {
      delays,
      runNext: () => fire.shift()?.(),
      schedule: (fn: () => void, ms: number) => {
        delays.push(ms);
        fire.push(fn);
        return () => undefined;
      },
    };
  };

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
});
