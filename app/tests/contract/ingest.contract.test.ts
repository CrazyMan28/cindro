/**
 * F08 live: the store built from a live turn's events equals the store built from Core's own
 * `session.history` afterwards, and the bot's activity goes thinking → done on the way.
 */
import { afterEach, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods/core";
import { WsLink } from "../../src/protocol/link/WsLink";
import { memoryStore } from "../../src/protocol/outbox";
import { createAppStore, emptyState, ingest } from "../../src/store/ingest";
import { selectActivity, type ActivityKind } from "../../src/store/selectors/activity";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";
import { startMockBrain, type MockBrain } from "./harness/mockBrain";
import { apiChat, untilCalled } from "./harness/session";

let d: Jarvisd | undefined;
let brain: MockBrain | undefined;
let link: WsLink | undefined;
afterEach(async () => {
  link?.close();
  await d?.stop();
  await brain?.close();
  link = undefined;
});

const shape = (m: { seq?: number; role: string; text: string }) => ({ seq: m.seq, role: m.role, text: m.text });

describe("stores against live jarvisd", () => {
  it("live events and session.history build the same thread", async () => {
    brain = await startMockBrain([{ when: (r) => r.lastUserText().includes("INGEST_LIVE"), say: "Here is a live answer for the store.", delayMs: 20 }]);
    d = await startJarvisd({ mockBrain: brain });
    link = new WsLink({ url: d.url, token: d.adminToken, outbox: memoryStore() });
    await link.connect();
    const sid = await apiChat(link);

    const store = createAppStore();
    const off = store.getState().attach(link);
    store.getState().applyResult("bots.list", {}, await link.callRaw("bots.list", {}));
    store.getState().applyResult("session.history", { session_id: sid }, await link.callRaw("session.history", { session_id: sid }));
    expect(store.getState().data.sessionBots[sid]).toBe("exec");

    const kinds = new Set<ActivityKind>();
    const unsub = store.subscribe((s) => kinds.add(selectActivity(s.data, "exec", Date.now()).kind));
    link.watchSessions([sid], { [sid]: store.getState().data.sessions[sid]?.lastSeq ?? -1 });
    await link.send({ session_id: sid, text: "INGEST_LIVE please" });

    const live = await untilCalled(
      () => Promise.resolve(store.getState().data.sessions[sid]),
      (s) => s !== undefined && !s.working && s.messages.some((m) => m.role === "assistant" && m.text.includes("live answer")),
      60_000,
    );
    unsub();
    off();

    const fromHistory = ingest(emptyState(), {
      type: "rpc",
      method: "session.history",
      params: { session_id: sid },
      result: await link.callRaw("session.history", { session_id: sid }),
      at: Date.now(),
    }).sessions[sid];
    expect(live?.messages.map(shape)).toEqual(fromHistory?.messages.map(shape));
    expect(live?.lastSeq).toBe(fromHistory?.lastSeq);
    expect(live?.messages.filter((m) => m.role === "user" && m.text === "INGEST_LIVE please")).toHaveLength(1);
    expect(kinds.has("thinking")).toBe(true);
    expect(selectActivity(store.getState().data, "exec", Date.now()).kind).toBe("done");
  }, 120_000);
});
