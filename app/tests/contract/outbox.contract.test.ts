/**
 * F06 live: the outbox and resume against a real jarvisd (PLAN F06). Messages sent while Core is
 * down arrive exactly once after it restarts; a socket cut mid-turn and kept down until the turn
 * is stored is healed by the replay (session.replayed counts what it brought back) with no gap
 * and no repeat.
 */
import { afterEach, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods/core";
import type { CoreEvent } from "../../src/protocol/link/CoreLink";
import { WsLink } from "../../src/protocol/link/WsLink";
import { memoryStore } from "../../src/protocol/outbox";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";
import { startMockBrain, type MockBrain } from "./harness/mockBrain";
import { startProxy, type Proxy } from "./harness/proxy";
import { apiChat, history, untilCalled } from "./harness/session";

let d: Jarvisd | undefined;
let brain: MockBrain | undefined;
let link: WsLink | undefined;
let proxy: Proxy | undefined;
afterEach(async (ctx) => {
  link?.close();
  await proxy?.close();
  // A failed test keeps the daemon's log (both runs, across restart()) in test-results.
  await d?.stop({ failed: ctx.task.result?.state === "fail" });
  await brain?.close();
  link = undefined;
  proxy = undefined;
});

/** Reconnects through the backoff faster than waiting it out. */
async function reconnect(l: WsLink, ms: number) {
  await untilCalled(async () => { await l.retryNow().catch(() => undefined); return l.state; }, (s) => s === "connected", ms);
}

describe("outbox and resume against live jarvisd", () => {
  it("three messages sent while jarvisd is down appear exactly once each after it restarts", async () => {
    brain = await startMockBrain([]);
    d = await startJarvisd({ mockBrain: brain });
    link = new WsLink({ url: d.url, token: d.adminToken, outbox: memoryStore() });
    await link.connect();
    const sid = await apiChat(link);
    link.watchSessions([sid]);
    await d.kill();
    await untilCalled(() => Promise.resolve(link?.state), (s) => s === "offline", 10_000);
    const texts = ["OUTBOX_1 first", "OUTBOX_2 second", "OUTBOX_3 third"];
    for (const text of texts) await expect(link.send({ session_id: sid, text })).resolves.toMatchObject({ status: "queued" });
    expect(link.outbox().map((i) => i.text)).toEqual(texts);
    await d.restart();
    await reconnect(link, 30_000);
    await untilCalled(() => Promise.resolve(link?.outbox().length), (n) => n === 0, 30_000);
    const evs = await untilCalled(() => history(link as WsLink, sid), (h) =>
      texts.every((t) => h.some((e) => e.kind === "message" && e.role === "user" && e.text === t)), 30_000);
    for (const t of texts) {
      expect(evs.filter((e) => e.kind === "message" && e.role === "user" && e.text === t)).toHaveLength(1);
    }
  }, 180_000);

  it("a socket cut mid-turn stays down until the turn is stored; the replay fills the whole gap, once each", async () => {
    brain = await startMockBrain([{ when: (r) => r.lastUserText().includes("SLOW_TURN"), say: "A slow answer that streams for a while so the socket can be cut in the middle of it.", delayMs: 60 }]);
    d = await startJarvisd({ mockBrain: brain });
    proxy = await startProxy(d.controlPort);
    link = new WsLink({ url: proxy.url("/control/ws"), token: d.adminToken, outbox: memoryStore() });
    await link.connect();
    const sid = await apiChat(link);
    const before = (await history(link, sid)).reduce((m, e) => Math.max(m, Number(e.seq ?? -1)), -1);
    link.watchSessions([sid], { [sid]: before });
    const seqs: number[] = [];
    const replayed: { count?: number }[] = [];
    link.onEvent((e: CoreEvent) => {
      const data = e.data as { session_id?: string; seq?: number; count?: number };
      if (data.session_id !== sid) return;
      if (e.event === "session.event" && typeof data.seq === "number") seqs.push(data.seq);
      // Only a connect's resume carries a count; the watch's own resubscribe does not.
      if (e.event === "session.replayed" && typeof data.count === "number") replayed.push(data);
    });
    await link.send({ session_id: sid, text: "SLOW_TURN please" });
    await untilCalled(() => Promise.resolve(seqs.length), (n) => n >= 1, 30_000);
    proxy.down();
    await untilCalled(() => Promise.resolve(link?.state), (s) => s !== "connected", 10_000);
    const liveBeforeCut = seqs.length;
    // Read the stored turn over a second link while the first one is still cut off.
    const side = new WsLink({ url: d.url, token: d.adminToken });
    await side.connect();
    const stored = await untilCalled(() => history(side, sid), (h) => h.some((e) => e.kind === "final" && Number(e.seq) > before), 60_000);
    side.close();
    const want = stored.map((e) => Number(e.seq)).filter((s) => s > before);
    expect(link.state).not.toBe("connected");
    expect(seqs.length).toBeLessThan(want.length);
    proxy.up();
    await reconnect(link, 30_000);
    await untilCalled(() => Promise.resolve(replayed.length), (n) => n >= 1, 15_000);
    await untilCalled(() => Promise.resolve(seqs.length), (n) => n >= want.length, 15_000);
    expect(replayed[0]?.count).toBe(want.length - liveBeforeCut);
    expect(replayed[0]?.count).toBeGreaterThan(0);
    expect(seqs).toEqual(want);
    expect(new Set(seqs).size).toBe(seqs.length);
  }, 180_000);
});
