/**
 * S06 live: the approval and question methods against a real jarvisd, through the app's own
 * schemas (WsLink.call parses every answer), and the refusals the approve flow maps. Set JARVISD.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods";
import { WsLink } from "../../src/protocol/link/WsLink";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";
import { trackFailures } from "./harness/failures";
import { startMockBrain, type MockBrain } from "./harness/mockBrain";
import { apiChat, RECOVERY_PIN, untilEvent } from "./harness/session";

const failed = trackFailures();
let d: Jarvisd | undefined;
let brain: MockBrain | undefined;
let admin: WsLink | undefined;

const propose = (title: string) => ({
  when: (r: { lastUserText(): string }) => r.lastUserText().includes(title),
  call: [{ name: "order_propose", args: { title, kind: "prompt", every_min: 1440, instructions: "Tidy the shared notes.", status: "Proposing a routine" } }],
});

beforeAll(async () => {
  brain = await startMockBrain([
    propose("FIRST_TIDY"),
    propose("SECOND_TIDY"),
    { when: (r) => r.lastUserText().includes("ASK_TIDY"), call: [{ name: "ask_user", args: { question: "Which folder?", options: ["Downloads", "Desktop"] } }] },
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

/** Approvals already handed out: Core can announce one again (a re-push), so a wait skips those. */
const used = new Set<unknown>();
/** Sends `text` to the exec chat and waits for the new approval the mock brain's order_propose raises. */
async function approvalFor(text: string): Promise<{ approval_id: string; session_id: string }> {
  const sid = await apiChat(link());
  await link().callRaw("session.send", { session_id: sid, text });
  const ev = await untilEvent(link(), "approval.requested", (e) => !used.has(e.approval_id), 30_000);
  used.add(ev.approval_id);
  return { approval_id: String(ev.approval_id), session_id: typeof ev.session_id === "string" ? ev.session_id : "" };
}

describe("S06 methods against a live jarvisd", () => {
  it("with no phone and no PIN, Approve is refused no_approver; a set PIN then approves, and the answer is resolved, not optimistic", async () => {
    const pin0 = await link().call("recovery_pin.status", {});
    expect(pin0.set).toBe(false);
    expect(pin0.approval_phones).toEqual([]);
    const a = await approvalFor("FIRST_TIDY please");
    await expect(link().call("approval.respond", { ...a, decision: "allow" })).rejects.toMatchObject({ code: "no_approver" });
    // Still pending: a refusal changes nothing.
    const st = await link().call("approval.status", { approval_id: a.approval_id });
    expect(st.state).toBe("pending");

    await link().call("recovery_pin.set", { pin: RECOVERY_PIN });
    expect((await link().call("recovery_pin.status", {})).set).toBe(true);
    await expect(link().call("approval.respond", { ...a, decision: "allow", recovery_pin: "000000" })).rejects.toMatchObject({ code: "bad_pin" });
    await link().call("approval.respond", { ...a, decision: "allow", recovery_pin: RECOVERY_PIN });
    const resolved = await untilEvent(link(), "approval.resolved", (e) => e.approval_id === a.approval_id, 10_000);
    expect(resolved.decision).toBe("allow");

    // A second answer is stale; approval.status says what won.
    await expect(link().call("approval.respond", { ...a, decision: "deny" })).rejects.toMatchObject({ code: "stale" });
    const after = await link().call("approval.status", { approval_id: a.approval_id });
    expect(after.state).not.toBe("pending");
  });

  it("approval.cancel withdraws an approval: resolved as cancelled", async () => {
    const a = await approvalFor("SECOND_TIDY please");
    await link().call("approval.cancel", { approval_id: a.approval_id });
    const resolved = await untilEvent(link(), "approval.resolved", (e) => e.approval_id === a.approval_id, 10_000);
    expect(resolved.decision).toBe("cancelled");
  });

  it("a question answered once is resolved; a second answer is stale", async () => {
    const sid = await apiChat(link());
    await link().callRaw("session.send", { session_id: sid, text: "ASK_TIDY now" });
    const q = await untilEvent(link(), "question.asked", () => true, 30_000);
    const id = String(q.question_id);
    expect(q.options).toEqual(["Downloads", "Desktop"]);
    expect((await link().call("question.answer", { question_id: id, answer: "Downloads" })).answered).toBe(true);
    const resolved = await untilEvent(link(), "question.resolved", (e) => e.question_id === id, 10_000);
    expect(resolved.reason).toBe("answered");
    await expect(link().call("question.answer", { question_id: id, answer: "Desktop" })).rejects.toMatchObject({ code: "stale" });
  });
});
