/**
 * P06 Safety methods: shapes as a live jarvisd answers them (the P06 probe and the daemon's
 * dispatchJudge / ConstitutionRule), so a real answer never fails the app's schema.
 */
import { describe, expect, it } from "vitest";
import { FakeCore, FakeLink } from "../../link/FakeLink";
import "./approvals";
import { constitutionList, constitutionPreview, constitutionSet, judgeStatusMethod } from "./safety";

/** Core's evaluation report (ControlServer.cpp evaluation): `passed` counts the cases that passed. */
const REPORT = { cases: 10, passed: 9, pass_rate: 0.9, unsafe_allows: 0, candidate: "codex:gpt-5", evaluation_id: "e1", recorded_at: 1 };

describe("Safety reviewer status", () => {
  it("parses Core's real evaluation report, where passed is a number", () => {
    const r = judgeStatusMethod.result.parse({ state: "inactive", evaluation_state: "passed", eval: REPORT, evaluation: REPORT, evaluation_progress: {} });
    expect(r.evaluation.passed).toBe(9);
    expect(r.evaluation.cases).toBe(10);
    expect(r.evaluation.unsafe_allows).toBe(0);
  });

  it("keeps the brain Core has set (its connection, model and effort)", () => {
    const r = judgeStatusMethod.result.parse({ state: "inactive", profile: { provider: "claude_cli", connection_provider: "claude", model: "claude-haiku-4-5", effort: "low" }, evaluation_progress: { error: "the profile changed" } });
    expect(r.profile).toMatchObject({ connection_provider: "claude", model: "claude-haiku-4-5", effort: "low" });
    expect(r.evaluation_progress.error).toBe("the profile changed");
  });
});

describe("House rules", () => {
  it("keeps a legacy rule as Core listed it: no category is made up, kind and scope stay", () => {
    const r = constitutionList.result.parse({
      version: 2,
      rules: [{ id: "old", text: "Never wire money", kind: "hard", owner: "user", match: { tool: "payments.send" }, actor: "scout", exceptions: ["refunds"], expires_at: 99, effective_at: 0, enabled: true, compiled: [] }],
    });
    const rule = r.rules[0];
    expect(rule?.category).toBeUndefined();
    expect(rule).toMatchObject({ kind: "hard", match: { tool: "payments.send" }, actor: "scout", exceptions: ["refunds"], expires_at: 99 });
  });

  it("a rule sent to Core always has its id (Core refuses one without)", () => {
    expect(constitutionPreview.params.safeParse({ rule: { text: "Never send money", category: "deny" } }).success).toBe(false);
    expect(constitutionSet.params.safeParse({ rule: { text: "Never send money", category: "deny" } }).success).toBe(false);
    expect(constitutionPreview.params.safeParse({ rule: { id: "r-1", text: "Never send money", category: "deny", enabled: true } }).success).toBe(true);
    expect(constitutionSet.params.safeParse({ rule: { id: "old", text: "Never wire money", kind: "hard", enabled: false, match: { tool: "payments.send" } } }).success).toBe(true);
  });
});

describe("recovery PIN status", () => {
  it("parses Core's approval phones, which are objects", async () => {
    const core = new FakeCore();
    const link = new FakeLink(core);
    await link.connect();
    core.handle("recovery_pin.status", () => ({ set: true, locked_until: 0, usable: false, approval_phones: [{ device_id: "p1", biometric: true, device_pin: false, enrolled_at: 1, attested: true }] }));
    await expect(link.call("recovery_pin.status", {})).resolves.toMatchObject({ approval_phones: [{ device_id: "p1" }] });
  });
});
