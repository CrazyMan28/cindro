/**
 * S05: Core pushes no session.event for a user message in a chat that isn't a talker's, so the
 * live seqs skip it (and the sender never sees its echo). A hole is filled from a history page,
 * once per hole.
 */
import { describe, expect, it } from "vitest";
import { createAppStore } from "../store/ingest";
import { fillHoles } from "./holes";

function fakeLink(rows: Record<string, unknown>[]) {
  const calls: Record<string, unknown>[] = [];
  return {
    calls,
    link: {
      call: (method: string, params: Record<string, unknown>) => {
        calls.push({ method, ...params });
        return Promise.resolve({ session: { id: params.session_id, state: "running" }, events: rows, last_seq: 1 });
      },
    },
  };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe("fillHoles", () => {
  it("fetches the latest page of a chat whose live seqs skipped a row, once, and the row lands", async () => {
    const app = createAppStore();
    const { link, calls } = fakeLink([{ seq: 0, ts: 1, ev: { kind: "message", role: "user", text: "go" } }, { seq: 1, ts: 2, ev: { kind: "turn_started" } }]);
    const stop = fillHoles(link, app);
    app.getState().applyResult("session.history", { session_id: "s", limit: 60 }, { session: { id: "s", state: "idle" }, events: [], last_seq: -1 });
    app.getState().ingest({ type: "event", event: { event: "session.event", data: { session_id: "s", seq: 1, ts: 2, ev: { kind: "turn_started" } } }, at: 1 });
    app.getState().ingest({ type: "event", event: { event: "session.event", data: { session_id: "s", seq: 2, ts: 3, ev: { kind: "thread_started" } } }, at: 1 });
    await settle();
    expect(calls.filter((c) => c.method === "session.history")).toHaveLength(1);
    expect(calls[0]?.session_id).toBe("s");
    expect(app.getState().data.sessions.s?.rows.map((r) => r.seq)).toEqual([0, 1, 2]);
    expect(app.getState().data.sessions.s?.hole).toBeUndefined();
    stop();
  });

  it("does nothing while the seqs follow on", async () => {
    const app = createAppStore();
    const { link, calls } = fakeLink([]);
    const stop = fillHoles(link, app);
    app.getState().applyResult("session.history", { session_id: "s", limit: 60 }, { session: { id: "s", state: "idle" }, events: [], last_seq: -1 });
    app.getState().ingest({ type: "event", event: { event: "session.event", data: { session_id: "s", seq: 0, ts: 1, ev: { kind: "message", role: "user", text: "go" } } }, at: 1 });
    await settle();
    expect(calls).toHaveLength(0);
    stop();
  });
});
