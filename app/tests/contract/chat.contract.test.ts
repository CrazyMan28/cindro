/**
 * S04 live: what the chat thread calls, against a real jarvisd, through the app's own schemas
 * (WsLink.call parses an answer only for a registered method, so the first case checks that each
 * one is registered): the paged history, Stop, and the file fetches. Set JARVISD.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods";
import { methodDef } from "../../src/protocol/contractA/registry";
import { WsLink } from "../../src/protocol/link/WsLink";
import { historyParams } from "../../src/screens/chat/threadModel";
import { createAppStore } from "../../src/store/ingest";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";
import { trackFailures } from "./harness/failures";
import { startMockBrain, type MockBrain } from "./harness/mockBrain";
import { apiChat, untilEvents } from "./harness/session";

const failed = trackFailures();
let d: Jarvisd | undefined;
let brain: MockBrain | undefined;
let admin: WsLink | undefined;

beforeAll(async () => {
  brain = await startMockBrain([
    { when: (r) => r.lastUserText().includes("CHAT_ONE"), call: [{ name: "send_message", args: { text: "One.", suggested_replies: ["Yes", "No"] } }] },
  ]);
  d = await startJarvisd({ mockBrain: brain });
  admin = new WsLink({ url: d.url, token: d.adminToken });
  await admin.connect();
}, 90_000);

afterAll(async () => {
  admin?.close();
  await d?.stop({ failed: failed() });
  await brain?.close();
});

const link = () => {
  if (!admin) throw new Error("jarvisd did not start (see beforeAll)");
  return admin;
};

describe("S04 methods against a live jarvisd", () => {
  it("every method the thread calls has a schema, so each answer below is parsed, not passed through", () => {
    for (const m of ["session.history", "session.cancel", "file.get", "attachment.get"]) expect(methodDef(m), m).toBeDefined();
  });

  it("a history page fills the thread's rows, model and paging cursor", async () => {
    const sid = await apiChat(link());
    await link().callRaw("session.send", { session_id: sid, text: "CHAT_ONE go" });
    await untilEvents(link(), sid, (evs) => evs.some((e) => e.kind === "final"), 30_000);
    const params = historyParams(sid);
    const r = await link().call("session.history", params);
    const store = createAppStore();
    store.getState().applyResult("session.history", params, r);
    const s = store.getState().data.sessions[sid];
    expect(s?.rows.length).toBeGreaterThan(0);
    expect(s?.rows.map((x) => x.seq)).toEqual([...(s?.rows.map((x) => x.seq) ?? [])].sort((a, b) => a - b));
    expect(s?.oldestSeq).toBe(s?.rows[0]?.seq);
    expect(s?.hasOlder).toBe(false);
    expect(typeof s?.model).toBe("string");
    const reply = s?.rows.find((x) => x.ev.kind === "message" && x.ev.via === "send_message");
    expect(reply?.ev.text).toBe("One.");
    expect(reply?.ev.suggested_replies).toEqual(["Yes", "No"]);
  }, 60_000);

  it("session.cancel on an idle chat is answered, not refused", async () => {
    const sid = await apiChat(link());
    const r = await link().call("session.cancel", { session_id: sid });
    expect(methodDef("session.cancel")?.result.safeParse(r).success).toBe(true);
  });

  it("file.get and attachment.get refuse an unknown file with a code", async () => {
    const sid = await apiChat(link());
    await expect(link().call("file.get", { file_id: "nope", session_id: sid })).rejects.toMatchObject({ code: "no_file" });
    await expect(link().call("attachment.get", { file_id: "shot_00000000000000000000000000000000", session_id: sid })).rejects.toMatchObject({ code: "no_attachment" });
  });
});
