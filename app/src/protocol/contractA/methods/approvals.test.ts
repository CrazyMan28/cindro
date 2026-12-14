/** S06 approval and question methods: shapes as a live jarvisd answers, and the app's own limits. */
import { beforeEach, describe, expect, it } from "vitest";
import { FakeCore, FakeLink } from "../../link/FakeLink";
import { methodNames } from "../registry";
import { NOTE_MAX, PIN_PATTERN, ANSWER_MAX } from "./approvals";
import "./approvals";

describe("approval methods", () => {
  let core: FakeCore;
  let link: FakeLink;
  beforeEach(async () => {
    core = new FakeCore();
    link = new FakeLink(core);
    await link.connect();
  });

  it("declares every approval, recovery PIN and question method S06 calls", () => {
    expect(methodNames()).toEqual(
      expect.arrayContaining(["approval.respond", "approval.status", "approval.cancel", "recovery_pin.status", "recovery_pin.set", "question.answer"]),
    );
  });

  it("approval.respond answers {} and sends no request_id (a repeat is answered stale by Core)", async () => {
    core.handle("approval.respond", () => ({}));
    await expect(link.call("approval.respond", { session_id: "s", approval_id: "ap_1", decision: "allow", scope: "once" })).resolves.toEqual({});
    expect(core.seen("approval.respond")[0]).toEqual({ session_id: "s", approval_id: "ap_1", decision: "allow", scope: "once" });
  });

  it("keeps the app's limits: a 6 to 12 digit PIN, a note of 8000 characters, an answer of 2000", () => {
    expect(PIN_PATTERN.test("123456")).toBe(true);
    expect(PIN_PATTERN.test("123456789012")).toBe(true);
    expect(PIN_PATTERN.test("12345")).toBe(false);
    expect(PIN_PATTERN.test("1234567890123")).toBe(false);
    expect(PIN_PATTERN.test("12345a")).toBe(false);
    expect(NOTE_MAX).toBe(8000);
    expect(ANSWER_MAX).toBe(2000);
  });

  it("parses recovery_pin.status and approval.status as Core sends them", async () => {
    // handleRecoveryPin: each phone is ApprovalKeyStore::info() plus its device_id (ControlServer.cpp).
    const phone = { biometric: true, device_pin: false, enrolled_at: 1765700000000, attested: true, device_id: "dev_pixel" };
    core.handle("recovery_pin.status", () => ({ set: true, locked_until: 0, usable: false, approval_phones: [phone] }));
    await expect(link.call("recovery_pin.status", {})).resolves.toMatchObject({ set: true, usable: false, approval_phones: [phone] });
    core.handle("approval.status", (p) => ({ approval_id: p.approval_id, state: "deny" }));
    await expect(link.call("approval.status", { approval_id: "ap_1" })).resolves.toEqual({ approval_id: "ap_1", state: "deny" });
  });

  it("question.answer answers {answered, question_id}", async () => {
    core.handle("question.answer", (p) => ({ answered: true, question_id: p.question_id }));
    await expect(link.call("question.answer", { question_id: "q-1", answer: "Desktop" })).resolves.toEqual({ answered: true, question_id: "q-1" });
  });
});
