/**
 * F07: the cassette daemon replays a recorded live session to the app's own WsLink: the same
 * calls get Core's recorded answers, and a call the cassette never saw is refused, not invented.
 */
import { afterEach, describe, expect, it } from "vitest";
import { WsLink } from "../../../src/protocol/link/WsLink";
import { readCassette } from "../../fake-daemon/cassette";
import { startCassetteDaemon, type CassetteDaemon } from "../../fake-daemon/server";

let replay: CassetteDaemon | undefined;
let link: WsLink | undefined;
afterEach(async () => {
  link?.close();
  await replay?.close();
});

describe("WsLink against a cassette", () => {
  it("plays the recorded api chat turn back through WsLink", async () => {
    replay = await startCassetteDaemon(readCassette("api-chat-turn.json"));
    link = new WsLink({ url: replay.url, token: "any" });
    await link.connect();
    const standing = (await link.callRaw("bots.standing", { id: "exec" })) as { session_id: string };
    expect(standing.session_id).toMatch(/^sess_/);
    const sid = standing.session_id;
    // The chat watches its session, as the app does and as the recording did (F06).
    link.watchSessions([sid]);
    await expect(link.callRaw("session.switch_brain", { session_id: sid, brain: "api", model: "mock-model" }))
      .resolves.toMatchObject({ brain: "api" });
    await link.callRaw("session.send", { session_id: sid, text: "CASSETTE_HELLO, say hi" });
    let said = false;
    for (let i = 0; i < 150 && !said; i++) {
      const h = (await link.callRaw("session.history", { session_id: sid })) as { events: { ev: { kind?: string; text?: string } }[] };
      said = h.events.some((e) => e.ev.kind === "message" && String(e.ev.text).includes("recorded turn"));
    }
    expect(said).toBe(true);
    expect(replay.mismatches()).toEqual([]);
  });

  it("plays the cassette again when the same link connects again (its request ids keep counting)", async () => {
    replay = await startCassetteDaemon(readCassette("api-chat-turn.json"));
    link = new WsLink({ url: replay.url, token: "any" });
    for (let round = 0; round < 2; round++) {
      await expect(link.connect(), `connect #${String(round + 1)}`).resolves.toBeUndefined();
      const standing = (await link.callRaw("bots.standing", { id: "exec" }, { timeoutMs: 2_000 })) as { session_id: string };
      expect(standing.session_id).toMatch(/^sess_/);
      link.close();
    }
    expect(replay.mismatches()).toEqual([]);
  });

  it("refuses a call the cassette never saw instead of answering it", async () => {
    replay = await startCassetteDaemon(readCassette("api-chat-turn.json"));
    link = new WsLink({ url: replay.url, token: "any" });
    await link.connect();
    await expect(link.callRaw("jobs.list", {}, { timeoutMs: 2_000 })).rejects.toBeTruthy();
    expect(replay.mismatches().join("\n")).toMatch(/jobs\.list/);
  });
});
