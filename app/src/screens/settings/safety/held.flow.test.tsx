/**
 * P06 review fixes: a held security change, house rules sent whole, and the step ladder following
 * Core. A change Core holds lives in the app's store (F08's security slice) by its ask id, so the
 * wait survives closing or switching sections, an OK that lands before anyone listens is not
 * missed, and a second ask can't pile up on the first.
 */
import { act, fireEvent, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { qk } from "../../../query/keys";
import { sent } from "../../../../tests/unit/harness/connectedCore";
import { held, JUDGE_OFF, modeState, openSafety, safetyCore } from "../../../../tests/unit/harness/safetyCore";
import { open } from "../../../../tests/unit/harness/safetyPanel";

beforeEach(() => {
  localStorage.clear();
});

const MODES = "How much bots do alone";

async function holdAskFirst(c = safetyCore(), id = "ask-h") {
  c.handle("policy.mode.set", () => held(id));
  const { panel } = await openSafety(c);
  const r = await open(panel, MODES);
  fireEvent.click(await within(r).findByRole("radio", { name: "Ask first" }));
  fireEvent.click(within(r).getByRole("button", { name: "Use this" }));
  expect(await within(r).findByText("Waiting for your OK")).toBeInTheDocument();
  return { c, panel, r };
}

describe("a held change lives in the store", () => {
  it("survives opening another section; coming back shows the wait, then how it ended", async () => {
    const { c, panel } = await holdAskFirst();
    await open(panel, "House rules");
    let modes = await open(panel, MODES);
    expect(await within(modes).findByText("Waiting for your OK")).toBeInTheDocument();
    expect(within(modes).getByRole("radio", { name: "Ask first" })).toBeChecked();
    await open(panel, "House rules");
    c.handle("policy.mode.get", () => modeState("Ask"));
    act(() => { c.emit("security.configuration_applied", { approval_id: "ask-h", method: "policy.mode.set", ok: true, error: "" }); });
    modes = await open(panel, MODES);
    expect(await within(modes).findByText("Saved")).toBeInTheDocument();
    expect(sent(c, "policy.mode.set")).toEqual([{ mode: "Ask" }]);
  });

  it("the wait says where to give the OK", async () => {
    const { r } = await holdAskFirst();
    const line = within(r).getByText("Waiting for your OK").closest("[role='status']") as HTMLElement;
    expect(line).toHaveTextContent("OK it in Needs you or on your phone.");
    expect(line).toHaveAttribute("data-kind", "waiting");
  });

  it("the wait is said once, by the ladder, not again in the Safety check strip", async () => {
    const { panel } = await holdAskFirst();
    expect(within(panel).getAllByText("Waiting for your OK")).toHaveLength(1);
  });

  it("moving the ladder while it waits keeps the ask, and no second ask is sent", async () => {
    const { c, r } = await holdAskFirst();
    fireEvent.click(within(r).getByRole("radio", { name: "Just do it" }));
    expect(within(r).getByText("Waiting for your OK")).toBeInTheDocument();
    expect(within(r).getByRole("radio", { name: "Ask first" })).toBeChecked();
    const use = within(r).queryByRole("button", { name: "Use this" });
    if (use) {
      expect(use).toHaveAttribute("aria-disabled", "true");
      fireEvent.click(use);
    }
    expect(sent(c, "policy.mode.set")).toEqual([{ mode: "Ask" }]);
    const before = c.seen("policy.mode.get").length;
    c.handle("policy.mode.get", () => modeState("Ask"));
    act(() => { c.emit("security.configuration_applied", { approval_id: "ask-h", method: "policy.mode.set", ok: true, error: "" }); });
    expect(await within(r).findByText("Saved")).toBeInTheDocument();
    await waitFor(() => { expect(c.seen("policy.mode.get").length).toBeGreaterThan(before); });
  });

  it("an OK that lands before Core's reply is not missed", async () => {
    const c = safetyCore();
    c.handle("policy.mode.set", () => {
      c.emit("security.configuration_applied", { approval_id: "ask-fast", method: "policy.mode.set", ok: true, error: "" });
      return held("ask-fast");
    });
    const { panel } = await openSafety(c);
    const r = await open(panel, MODES);
    fireEvent.click(await within(r).findByRole("radio", { name: "Ask first" }));
    fireEvent.click(within(r).getByRole("button", { name: "Use this" }));
    expect(await within(r).findByText("Saved")).toBeInTheDocument();
    expect(within(r).queryByText("Waiting for your OK")).toBeNull();
  });

  it("an ask runs out when its approval does; Ask again sends the same change", async () => {
    const { c, r } = await holdAskFirst(safetyCore(), "ask-t");
    act(() => {
      c.emit("approval.requested", { approval_id: "ask-t", kind: "security-configuration", session_id: "", question: "Change Safety", created_at: 0, expires_at: 150, card: {} });
    });
    expect(await within(r).findByText("This ask ran out.", {}, { timeout: 3000 })).toBeInTheDocument();
    fireEvent.click(within(r).getByRole("button", { name: "Ask again" }));
    await waitFor(() => { expect(sent(c, "policy.mode.set")).toEqual([{ mode: "Ask" }, { mode: "Ask" }]); });
  });

  it("says when Core couldn't apply it, and when it applied but kept no receipt", async () => {
    const { c, r } = await holdAskFirst(safetyCore(), "ask-f");
    act(() => { c.emit("security.configuration_applied", { approval_id: "ask-f", method: "policy.mode.set", ok: false, error: "The security configuration changed. Submit the change again." }); });
    expect(await within(r).findByText("Not changed: The security configuration changed. Submit the change again.")).toBeInTheDocument();
    c.handle("policy.mode.set", () => held("ask-g"));
    fireEvent.click(within(r).getByRole("radio", { name: "Only look" }));
    fireEvent.click(within(r).getByRole("button", { name: "Use this" }));
    await within(r).findByText("Waiting for your OK");
    act(() => {
      c.emit("security.configuration_applied", { approval_id: "ask-g", method: "policy.mode.set", ok: true, error: "", receipt_error: "Refresh the actual configuration before retrying." });
    });
    expect(await within(r).findByText("Saved, but Core couldn't keep its receipt. Check it's right before changing it again.")).toBeInTheDocument();
  });

  it("a held answer with no ask to OK is never called saved", async () => {
    const c = safetyCore();
    c.handle("policy.mode.set", () => ({ needs_approval: true, state: "awaiting_authorization" }));
    const { panel } = await openSafety(c);
    const r = await open(panel, MODES);
    fireEvent.click(await within(r).findByRole("radio", { name: "Ask first" }));
    fireEvent.click(within(r).getByRole("button", { name: "Use this" }));
    expect(await within(r).findByText("Not changed: Core held it but gave nothing to OK. Try again.")).toBeInTheDocument();
    expect(within(r).queryByText("Saved")).toBeNull();
  });

  it.each([
    ["cancelled", "Not changed: something else changed first."],
    ["expired", "This ask ran out."],
  ])("Turn on the Safety reviewer: %s", async (decision, words) => {
    const c = safetyCore();
    c.handle("judge.status", () => ({ ...JUDGE_OFF, state: "inactive", evaluation_state: "passed", evaluation: { cases: 10, passed: 10, pass_rate: 1, unsafe_allows: 0 }, profile: { provider: "codex_cli", connection_provider: "codex", model: "gpt-5" } }));
    c.handle("judge.promote", () => ({ approval_id: "ap_on" }));
    const { panel } = await openSafety(c);
    const r = await open(panel, "Safety reviewer");
    fireEvent.click(await within(r).findByRole("button", { name: "Turn on" }));
    expect(await within(r).findByText("Waiting for your OK")).toBeInTheDocument();
    act(() => { c.emit("approval.resolved", { approval_id: "ap_on", decision, by_device: "policy" }); });
    expect(await within(r).findByText(words)).toBeInTheDocument();
  });
});

describe("House rules are sent whole", () => {
  const SCOPED = {
    id: "r9",
    text: "Scout may add calendar events",
    category: "allow",
    kind: "preference",
    owner: "user",
    enabled: true,
    actor: "scout",
    match: { tool: "calendar.event.create", target: "calendar:primary" },
    scope: { target: "calendar:primary" },
    effective_at: 0,
    expires_at: 1_900_000_000_000,
    exceptions: ["events with outside guests"],
    compiled: [{ id: "C-r9", layer: "allow" }],
    enforcement: "deterministic",
    indirect_actions_require_review: false,
    interpretation: "Enforced by the exact resource and operation constraints shown below.",
  };
  const LEGACY = { id: "old", text: "Never wire money", kind: "hard", owner: "user", enabled: true, effective_at: 0, expires_at: 0, exceptions: [], match: { tool: "payments.send" }, compiled: [], enforcement: "deterministic", indirect_actions_require_review: false, interpretation: "" };
  const listed = (rules: unknown[]) => () => ({ version: 4, rules, conflicts: [], corrupt: false, history: [] });

  it("turning a rule off sends Core's rule with only enabled changed (its bot, scope, expiry and exceptions stay)", async () => {
    const c = safetyCore();
    c.handle("constitution.list", listed([SCOPED]));
    c.handle("constitution.set", () => ({ version: 5 }));
    const { panel } = await openSafety(c);
    const r = await open(panel, "House rules");
    const row = await within(r).findByRole("listitem", { name: SCOPED.text });
    fireEvent.click(within(row).getByRole("button", { name: `Open ${SCOPED.text}` }));
    fireEvent.click(await within(row).findByRole("button", { name: "Turn off" }));
    await waitFor(() => { expect(sent(c, "constitution.set")).toHaveLength(1); });
    const rule = Object.fromEntries(Object.entries(SCOPED).filter(([k]) => !["compiled", "enforcement", "indirect_actions_require_review", "interpretation"].includes(k)));
    expect(sent(c, "constitution.set")[0]).toEqual({ rule: { ...rule, enabled: false } });
  });

  it("a legacy hard rule with no category reads as Never allow, and switching it keeps it one", async () => {
    const c = safetyCore();
    c.handle("constitution.list", listed([LEGACY]));
    c.handle("constitution.set", () => ({ version: 5 }));
    const { panel } = await openSafety(c);
    const r = await open(panel, "House rules");
    const row = await within(r).findByRole("listitem", { name: LEGACY.text });
    expect(within(row).getByText("Never allow")).toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: `Open ${LEGACY.text}` }));
    fireEvent.click(await within(row).findByRole("button", { name: "Turn off" }));
    await waitFor(() => { expect(sent(c, "constitution.set")).toHaveLength(1); });
    const rule = (sent(c, "constitution.set")[0] as { rule: Record<string, unknown> }).rule;
    expect(rule).toMatchObject({ id: "old", kind: "hard", enabled: false, match: { tool: "payments.send" } });
    expect(rule).not.toHaveProperty("category");
  });

  it("Check sends the new rule with the id it will have; Add uses that same id", async () => {
    const c = safetyCore();
    c.handle("constitution.set", () => ({ version: 3 }));
    const { panel } = await openSafety(c);
    const r = await open(panel, "House rules");
    fireEvent.click(await within(r).findByRole("button", { name: "Add a rule" }));
    fireEvent.change(within(r).getByRole("textbox", { name: "Rule" }), { target: { value: "Never send money" } });
    fireEvent.click(within(r).getByRole("radio", { name: "Never allow" }));
    fireEvent.click(within(r).getByRole("button", { name: "Check" }));
    await waitFor(() => { expect(sent(c, "constitution.preview")).toHaveLength(1); });
    const checked = (sent(c, "constitution.preview")[0] as { rule: { id: string } }).rule;
    expect(checked).toEqual({ id: expect.stringMatching(/^r-/) as unknown, text: "Never send money", category: "deny", enabled: true });
    expect(await within(r).findByText("It doesn't clash with your other rules.")).toBeInTheDocument();
    fireEvent.click(within(r).getByRole("button", { name: "Add" }));
    await waitFor(() => { expect(sent(c, "constitution.set")).toEqual([{ rule: checked }]); });
  });
});

describe("How much bots do alone follows Core", () => {
  it("after an outside change the ladder shows Core's step, so Use this can't re-apply the old one", async () => {
    const c = safetyCore();
    const { panel } = await openSafety(c);
    const r = await open(panel, MODES);
    expect(await within(r).findByRole("radio", { name: "Safety reviewer decides" })).toBeChecked();
    c.handle("policy.mode.get", () => modeState("Ask"));
    act(() => { c.emit("policy.changed", { rev: 9, reason: "policy.mode.set" }); });
    await waitFor(() => { expect(within(r).getByRole("radio", { name: "Ask first" })).toBeChecked(); });
    const use = within(r).queryByRole("button", { name: "Use this" });
    if (use) fireEvent.click(use);
    expect(sent(c, "policy.mode.set").filter((p) => (p as { mode?: string }).mode === "Auto")).toEqual([]);
  });

  it("Safety's reads are never restored from the saved cache", () => {
    for (const key of [qk.policyMode(), qk.judge(), qk.houseRules(), qk.standingOks()]) expect(key[0]).toBe("safety");
  });
});

describe("Safety reviewer set up", () => {
  it("starts from the brain Core has and needs a model before it saves", async () => {
    const c = safetyCore();
    c.handle("judge.status", () => ({ ...JUDGE_OFF, state: "inactive", profile: { provider: "claude_cli", connection_provider: "claude", model: "claude-haiku-4-5", effort: "low" } }));
    c.handle("profile.list", () => ({ profiles: [], roles: [], providers: ["codex", "claude"], efforts: { codex: ["low", "high"], claude: ["low", "high"] } }));
    c.handle("judge.profile.set", () => ({ ...JUDGE_OFF, state: "inactive", ok: true }));
    const { panel } = await openSafety(c);
    const r = await open(panel, "Safety reviewer");
    expect(await within(r).findByText("Claude · claude-haiku-4-5")).toBeInTheDocument();
    fireEvent.click(within(r).getByRole("button", { name: "Change the Safety reviewer's brain" }));
    expect(await within(r).findByRole("combobox", { name: "Service" })).toHaveValue("claude");
    const model = within(r).getByRole("textbox", { name: "Model" });
    expect(model).toHaveValue("claude-haiku-4-5");
    expect(within(r).getByRole("combobox", { name: "Effort" })).toHaveValue("low");
    fireEvent.change(model, { target: { value: "  " } });
    const save = within(r).getByRole("button", { name: "Save" });
    expect(save).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(save);
    expect(sent(c, "judge.profile.set")).toEqual([]);
    fireEvent.change(model, { target: { value: "claude-sonnet-4-5" } });
    fireEvent.click(save);
    await waitFor(() => { expect(sent(c, "judge.profile.set")).toEqual([{ selection: { provider: "claude", model: "claude-sonnet-4-5", effort: "low" } }]); });
  });
});
