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

    const histResult = (await link.callRaw("session.history", { session_id: sid })) as { session?: { state?: unknown } };
    // Core's session row says the turn is over (SessionStore state; the ingest uses it to end a
    // turn whose final never arrived).
    expect(histResult.session?.state).toBe("idle");
    const fromHistory = ingest(emptyState(), {
      type: "rpc",
      method: "session.history",
      params: { session_id: sid },
      result: histResult,
      at: Date.now(),
    }).sessions[sid];
    expect(live?.messages.map(shape)).toEqual(fromHistory?.messages.map(shape));
    expect(live?.lastSeq).toBe(fromHistory?.lastSeq);
    expect(live?.messages.filter((m) => m.role === "user" && m.text === "INGEST_LIVE please")).toHaveLength(1);
    expect(kinds.has("thinking")).toBe(true);
    // Done only for a turn that finished well: an errored or stopped turn never reads Done.
    expect(live?.error).toBeUndefined();
    expect(live?.stoppedAt).toBeUndefined();
    expect(live?.finishedAt).toBeTypeOf("number");
    expect(selectActivity(store.getState().data, "exec", Date.now()).kind).toBe("done");
    expect(fromHistory?.working).toBe(false);
  }, 120_000);

  // The list results are the only repair for records Core drops without an event, so their
  // shapes must be what ingest reads: approval.pending {approvals}, question.list {questions},
  // jobs.list {jobs}, phone.calls.list {live}.
  it("the list results replace stale approvals, questions, jobs and calls", async () => {
    d = await startJarvisd();
    link = new WsLink({ url: d.url, token: d.adminToken, outbox: memoryStore() });
    await link.connect();
    const store = createAppStore();
    const stale = [
      { event: "approval.requested", data: { approval_id: "gone_ap", session_id: "", question: "Old?" } },
      { event: "question.asked", data: { question_id: "gone_q", session_id: "s", question: "Old?", options: [] } },
      { event: "job.changed", data: { id: "gone_job", session_id: "s", state: "running", active: true } },
      { event: "phone.call.changed", data: { call_id: "gone_call", bot_id: "exec", state: "active" } },
    ];
    for (const event of stale) store.getState().ingest({ type: "event", event, at: Date.now() });
    expect(selectActivity(store.getState().data, "exec", Date.now()).kind).toBe("needs_ok");
    for (const [method, key] of [["approval.pending", "approvals"], ["question.list", "questions"], ["jobs.list", "jobs"], ["phone.calls.list", "live"]] as const) {
      const result = await link.callRaw(method, {});
      expect(Array.isArray((result as Record<string, unknown>)[key]), `${method}.${key}`).toBe(true);
      store.getState().applyResult(method, {}, result);
    }
    const data = store.getState().data;
    expect([Object.keys(data.approvals), Object.keys(data.questions), Object.keys(data.jobs), Object.keys(data.calls)]).toEqual([[], [], [], []]);
    expect(selectActivity(data, "exec", Date.now()).kind).toBe("idle");
  }, 60_000);
});
