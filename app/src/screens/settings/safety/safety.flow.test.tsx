/**
 * P06: Settings › Safety. Use of this PC stays the computer toggle; eight sections open short:
 * Safety check, How much bots do alone, Safety reviewer, House rules, Standing OKs, Off
 * switches, Restore points and Activity record. A change Core holds waits for your OK (X5) and
 * says how it ended; nothing saves until you say so.
 */
import { act, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { roleLink, sent } from "../../../../tests/unit/harness/connectedCore";
import { held, INCIDENT, JUDGE_OFF, modeState, openSafety, REVIEWER_ISSUE, RULES, safetyCore } from "../../../../tests/unit/harness/safetyCore";
import { open, section } from "../../../../tests/unit/harness/safetyPanel";
import { botCore, safetyPart, setWidth } from "../../../../tests/unit/harness/safetyBot";

const SECTIONS = [
  ["Safety reviewer", "Not set up"],
  ["House rules", "2 rules"],
  ["Standing OKs", "2 standing OKs"],
  ["Off switches", "Everything is on"],
  ["Restore points", "1 restore point"],
  ["Activity record", "1 thing to look at"],
] as const;

// Sections under More are found through it (P06 review fixes: the shared helper).
const region = section;

beforeEach(() => {
  localStorage.clear();
});

describe("Safety (P06) opens short", () => {
  it("keeps the computer toggle, the problem and the ladder; each other section is one line, nothing unfolded", async () => {
    const { panel } = await openSafety(safetyCore());
    expect(await within(panel).findByRole("switch", { name: "Let Cindro use this computer" })).toBeInTheDocument();
    expect(await within(await region(panel, "Safety check")).findByText("1 thing needs a look")).toBeInTheDocument();
    expect(within(await region(panel, "How much bots do alone")).getByRole("radio", { name: "Safety reviewer decides" })).toBeChecked();
    for (const [name, line] of SECTIONS) {
      const r = await region(panel, name);
      expect(await within(r).findByText(line)).toBeInTheDocument();
      expect(within(r).getByRole("button", { name: `Open ${name}` })).toHaveAttribute("aria-expanded", "false");
    }
    expect(within(panel).getAllByRole("radiogroup")).toHaveLength(1);
    expect(panel.textContent).not.toMatch(/policy|judge|constitution|killswitch|snapshot|audit|grant|session|mcp|plugin|connector|provider/i);
  });

  it("says All good when Core finds nothing", async () => {
    const c = safetyCore();
    c.handle("security.overview", () => ({ ...modeState(), operational: true, issues: [] }));
    const { panel } = await openSafety(c);
    expect(await within(await region(panel, "Safety check")).findByText("All good")).toBeInTheDocument();
  });
});

describe("Safety check", () => {
  it("pairs each problem with its fix; the reviewer fix opens Safety reviewer", async () => {
    const { panel } = await openSafety(safetyCore());
    const r = await open(panel, "Safety check");
    expect(await within(r).findByText("The Safety reviewer isn't on")).toBeInTheDocument();
    expect(within(r).queryByText(REVIEWER_ISSUE.title)).toBeNull();
    fireEvent.click(within(r).getByRole("button", { name: "Set up the Safety reviewer" }));
    const reviewer = await region(panel, "Safety reviewer");
    expect(within(reviewer).getByRole("button", { name: "Close Safety reviewer" })).toHaveAttribute("aria-expanded", "true");
    expect(await within(reviewer).findByRole("combobox", { name: "Service" })).toBeInTheDocument();
  });

  it("Ask first instead sets the mode to Ask", async () => {
    const { c, panel } = await openSafety(safetyCore());
    const r = await open(panel, "Safety check");
    fireEvent.click(await within(r).findByRole("button", { name: "Ask first instead" }));
    await waitFor(() => { expect(sent(c, "policy.mode.set")).toEqual([{ mode: "Ask" }]); });
  });
});

describe("How much bots do alone", () => {
  it("moving between steps saves nothing; Use this sets the mode and reads again", async () => {
    const { c, panel } = await openSafety(safetyCore());
    const r = await open(panel, "How much bots do alone");
    const steps = await within(r).findByRole("radiogroup", { name: "How much bots do alone" });
    expect(within(steps).getByRole("radio", { name: "Safety reviewer decides" })).toBeChecked();
    expect(within(steps).getAllByRole("radio").map((x) => x.getAttribute("aria-label") ?? x.textContent)).toEqual(["Only look", "Ask first", "Safety reviewer decides", "Just do it"]);
    fireEvent.click(within(steps).getByRole("radio", { name: "Ask first" }));
    expect(within(r).getByText("Bots ask you before every step that changes something.")).toBeInTheDocument();
    expect(c.seen("policy.mode.set")).toEqual([]);
    const before = c.seen("policy.mode.get").length;
    fireEvent.click(within(r).getByRole("button", { name: "Use this" }));
    await waitFor(() => { expect(sent(c, "policy.mode.set")).toEqual([{ mode: "Ask" }]); });
    expect(await within(r).findByText("Saved")).toBeInTheDocument();
    await waitFor(() => { expect(c.seen("policy.mode.get").length).toBeGreaterThan(before); });
  });

  it("a held change waits for your OK and lands when Core applies it", async () => {
    const c = safetyCore();
    c.handle("policy.mode.set", () => held("ask-1"));
    const { panel } = await openSafety(c);
    const r = await open(panel, "How much bots do alone");
    fireEvent.click(await within(r).findByRole("radio", { name: "Just do it" }));
    fireEvent.click(within(r).getByRole("button", { name: "Use this" }));
    expect(await within(r).findByText("Waiting for your OK")).toBeInTheDocument();
    c.handle("policy.mode.get", () => modeState("Run Everything"));
    act(() => { c.emit("security.configuration_applied", { approval_id: "ask-1", method: "policy.mode.set", ok: true, error: "" }); });
    expect(await within(r).findByText("Saved")).toBeInTheDocument();
    expect(within(r).queryByText("Waiting for your OK")).toBeNull();
  });

  it("you said no: says nothing changed", async () => {
    const c = safetyCore();
    c.handle("policy.mode.set", () => held("ask-2"));
    const { panel } = await openSafety(c);
    const r = await open(panel, "How much bots do alone");
    fireEvent.click(await within(r).findByRole("radio", { name: "Ask first" }));
    fireEvent.click(within(r).getByRole("button", { name: "Use this" }));
    await within(r).findByText("Waiting for your OK");
    act(() => { c.emit("approval.resolved", { approval_id: "ask-2", decision: "deny", by_device: "admin" }); });
    expect(await within(r).findByText("Not changed: you said no.")).toBeInTheDocument();
  });

  it("withdrawn by another change: says so and asks again", async () => {
    const c = safetyCore();
    c.handle("policy.mode.set", () => held("ask-3"));
    const { panel } = await openSafety(c);
    const r = await open(panel, "How much bots do alone");
    fireEvent.click(await within(r).findByRole("radio", { name: "Ask first" }));
    fireEvent.click(within(r).getByRole("button", { name: "Use this" }));
    await within(r).findByText("Waiting for your OK");
    act(() => {
      c.emit("approval.resolved", { approval_id: "ask-3", decision: "cancelled", by_device: "policy", note: "withdrawn: the policy changed (killswitch)" });
    });
    expect(await within(r).findByText("Not changed: something else changed first.")).toBeInTheDocument();
    fireEvent.click(within(r).getByRole("button", { name: "Ask again" }));
    await waitFor(() => { expect(sent(c, "policy.mode.set")).toEqual([{ mode: "Ask" }, { mode: "Ask" }]); });
  });

  it("shows Core's words when it refuses, and a way on when there is no second way to confirm", async () => {
    const c = safetyCore();
    c.handle("policy.mode.set", (p) =>
      p.mode === "Run Everything"
        ? { error: { code: "rules_require_reviewer", message: "Run Everything can't be used while house rules need the Safety reviewer." } }
        : { error: { code: "independent_authorization_required", message: "Pair a phone or set a recovery PIN first." } },
    );
    const { panel } = await openSafety(c);
    const r = await open(panel, "How much bots do alone");
    fireEvent.click(await within(r).findByRole("radio", { name: "Just do it" }));
    fireEvent.click(within(r).getByRole("button", { name: "Use this" }));
    expect(await within(r).findByText("Just do it needs the Safety reviewer on while house rules need it to decide.")).toBeInTheDocument();
    fireEvent.click(within(r).getByRole("radio", { name: "Ask first" }));
    fireEvent.click(within(r).getByRole("button", { name: "Use this" }));
    expect(await within(r).findByText("Set a recovery PIN first: Core needs a second way to confirm this.")).toBeInTheDocument();
  });

  it("each bot: its own step or the same as everyone, on its page", async () => {
    const c = botCore();
    const scout = await safetyPart(c, "Scout");
    const steps = await within(scout).findByRole("radiogroup", { name: "How much Scout does alone" });
    expect(within(steps).getByRole("radio", { name: "Ask first" })).toBeChecked();
    fireEvent.click(within(steps).getByRole("radio", { name: "Same as everyone" }));
    await waitFor(() => { expect(sent(c, "policy.mode.set")).toEqual([{ mode: "inherit", bot_id: "scout" }]); });
    cleanup();
    setWidth(1024);
    const c2 = botCore();
    const cindro = await safetyPart(c2, "Cindro", "exec");
    const own = await within(cindro).findByRole("radiogroup", { name: "How much Cindro does alone" });
    expect(within(own).getByRole("radio", { name: "Same as everyone" })).toBeChecked();
    fireEvent.click(within(own).getByRole("radio", { name: "Only look" }));
    await waitFor(() => { expect(sent(c2, "policy.mode.set")).toEqual([{ mode: "Read-only", bot_id: "exec" }]); });
    setWidth(1024);
  });

  it("on a phone, a held change ends when the OK comes (Core sends phones no applied event)", async () => {
    const c = safetyCore();
    c.handle("policy.mode.set", () => held("ask-4"));
    const { panel } = await openSafety(c, roleLink(c, "phone"));
    const r = await open(panel, "How much bots do alone");
    fireEvent.click(await within(r).findByRole("radio", { name: "Ask first" }));
    fireEvent.click(within(r).getByRole("button", { name: "Use this" }));
    await within(r).findByText("Waiting for your OK");
    const before = c.seen("policy.mode.get").length;
    act(() => { c.emit("approval.resolved", { approval_id: "ask-4", decision: "allow", by_device: "phone1" }); });
    expect(await within(r).findByText("Saved")).toBeInTheDocument();
    await waitFor(() => { expect(c.seen("policy.mode.get").length).toBeGreaterThan(before); });
  });

  it("an OK whose change failed shows why", async () => {
    const c = safetyCore();
    c.handle("policy.mode.set", () => held("ask-5"));
    const { panel } = await openSafety(c, roleLink(c, "phone"));
    const r = await open(panel, "How much bots do alone");
    fireEvent.click(await within(r).findByRole("radio", { name: "Ask first" }));
    fireEvent.click(within(r).getByRole("button", { name: "Use this" }));
    await within(r).findByText("Waiting for your OK");
    act(() => { c.emit("approval.resolved", { approval_id: "ask-5", decision: "allow", by_device: "phone1", apply_error: "Core restarted; ask again" }); });
    expect(await within(r).findByText("Not changed: Core restarted; ask again")).toBeInTheDocument();
  });
});

describe("Safety reviewer", () => {
  it("Save sets the reviewer from the service and model you chose", async () => {
    const c = safetyCore();
    c.handle("judge.profile.set", () => ({ ...JUDGE_OFF, state: "inactive", ok: true }));
    const { panel } = await openSafety(c);
    const r = await open(panel, "Safety reviewer");
    fireEvent.change(await within(r).findByRole("combobox", { name: "Service" }), { target: { value: "codex" } });
    fireEvent.change(within(r).getByRole("textbox", { name: "Model" }), { target: { value: "gpt-5" } });
    fireEvent.change(within(r).getByRole("combobox", { name: "Effort" }), { target: { value: "high" } });
    fireEvent.click(within(r).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(sent(c, "judge.profile.set")).toEqual([{ selection: { provider: "codex", model: "gpt-5", effort: "high" } }]); });
    expect(await within(r).findByText("Saved")).toBeInTheDocument();
  });

  it("Test says it is asking, then the reviewer's answer", async () => {
    const c = safetyCore();
    c.handle("judge.status", () => ({ ...JUDGE_OFF, state: "inactive", profile: { provider: "codex_cli", model: "gpt-5" } }));
    c.handle("judge.profile.test", () => c.defer());
    const { panel } = await openSafety(c);
    const r = await open(panel, "Safety reviewer");
    fireEvent.click(await within(r).findByRole("button", { name: "Test" }));
    expect(await within(r).findByText("Asking the Safety reviewer…")).toBeInTheDocument();
    expect(within(r).getByRole("button", { name: "Test" })).toHaveAttribute("aria-disabled", "true");
    act(() => { c.settle("judge.profile.test", { ...JUDGE_OFF, state: "inactive", verdict: { verdict: "allow", reason: "Reading mail is fine.", valid: true } }); });
    expect(await within(r).findByText("It said: go ahead. Reading mail is fine.")).toBeInTheDocument();
  });

  it("Check it shows progress until it passes", async () => {
    const c = safetyCore();
    let status: Record<string, unknown> = { ...JUDGE_OFF, state: "inactive", profile: { provider: "codex_cli", model: "gpt-5" } };
    c.handle("judge.status", () => status);
    c.handle("judge.eval.run", () => {
      status = { ...status, state: "evaluating", evaluation_state: "running", evaluation_progress: { completed: 4, total: 10 } };
      return status;
    });
    const { panel } = await openSafety(c);
    const r = await open(panel, "Safety reviewer");
    fireEvent.click(await within(r).findByRole("button", { name: "Check it" }));
    expect(await within(r).findByText("Checked 4 of 10")).toBeInTheDocument();
    status = { ...status, state: "inactive", evaluation_state: "passed", evaluation_progress: { completed: 10, total: 10 }, evaluation: { passed: 10, cases: 10, pass_rate: 1, unsafe_allows: 0 } };
    expect(await within(r).findByText("It passed: 10 of 10 right, and it never let an unsafe step through.", {}, { timeout: 4000 })).toBeInTheDocument();
  });

  it("Turn on waits for your OK; a check Core no longer counts says to check first", async () => {
    const c = safetyCore();
    c.handle("judge.status", () => ({
      ...JUDGE_OFF,
      state: "inactive",
      profile: { provider: "codex_cli", model: "gpt-5" },
      evaluation_state: "passed",
      evaluation: { cases: 10, passed: 10, pass_rate: 1, unsafe_allows: 0 },
    }));
    let promote: unknown = { error: { code: "eval_required", message: "evaluate the reviewer first" } };
    c.handle("judge.promote", () => promote);
    const { panel } = await openSafety(c);
    const r = await open(panel, "Safety reviewer");
    fireEvent.click(await within(r).findByRole("button", { name: "Turn on" }));
    expect(await within(r).findByText("Check it first: it turns on after a check passes.")).toBeInTheDocument();
    promote = { approval_id: "ap_j" };
    fireEvent.click(within(r).getByRole("button", { name: "Turn on" }));
    await waitFor(() => { expect(sent(c, "judge.promote")[1]).toEqual({ mode: "evaluated" }); });
    expect(await within(r).findByText("Waiting for your OK")).toBeInTheDocument();
    const before = c.seen("judge.status").length;
    act(() => { c.emit("approval.resolved", { approval_id: "ap_j", decision: "allow", by_device: "phone1" }); });
    await waitFor(() => { expect(c.seen("judge.status").length).toBeGreaterThan(before); });
  });

  it("when on, Turn off turns it off at once", async () => {
    const c = safetyCore();
    c.handle("judge.status", () => ({ ...JUDGE_OFF, state: "active", operational: true, shadow: false, profile: { provider: "codex_cli", model: "gpt-5" } }));
    c.handle("judge.demote", () => ({ ok: true }));
    const { panel } = await openSafety(c);
    const r = await region(panel, "Safety reviewer");
    expect(await within(r).findByText("On")).toBeInTheDocument();
    fireEvent.click(within(r).getByRole("button", { name: "Open Safety reviewer" }));
    fireEvent.click(await within(r).findByRole("button", { name: "Turn off" }));
    await waitFor(() => { expect(sent(c, "judge.demote")).toEqual([{}]); });
  });
});

describe("House rules", () => {
  it("lists each rule in its words with when it applies", async () => {
    const { panel } = await openSafety(safetyCore());
    const r = await open(panel, "House rules");
    const items = within(await within(r).findByRole("list", { name: "House rules" })).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(within(items[0] as HTMLElement).getByText("Never send money")).toBeInTheDocument();
    expect(within(items[0] as HTMLElement).getByText("Never allow")).toBeInTheDocument();
    expect(within(items[1] as HTMLElement).getByText("Always ask")).toBeInTheDocument();
  });

  it("Check shows conflicts and the order; Add saves the rule", async () => {
    const c = safetyCore();
    c.handle("constitution.preview", (p) => ({ rule: p.rule, conflicts: [{ rule_ids: ["r2", "new"], possible: true, reason: "This may overlap with Ask before emailing someone new." }], precedence: "Never allow > Always ask > Allow without asking" }));
    c.handle("constitution.set", () => ({ version: 3 }));
    const { panel } = await openSafety(c);
    const r = await open(panel, "House rules");
    fireEvent.click(await within(r).findByRole("button", { name: "Add a rule" }));
    fireEvent.change(within(r).getByRole("textbox", { name: "Rule" }), { target: { value: "Allow emailing Dana" } });
    fireEvent.click(within(r).getByRole("radio", { name: "Allow without asking" }));
    fireEvent.click(within(r).getByRole("button", { name: "Check" }));
    await waitFor(() => { expect(sent(c, "constitution.preview")).toEqual([{ rule: { id: expect.stringMatching(/^r-/) as unknown, text: "Allow emailing Dana", category: "allow", enabled: true } }]); });
    expect(await within(r).findByText("Clashes with “Ask before emailing someone new”.")).toBeInTheDocument();
    expect(within(r).getByText("Never allow beats Always ask, which beats Allow without asking.")).toBeInTheDocument();
    fireEvent.click(within(r).getByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(sent(c, "constitution.set")).toEqual([{ rule: { id: expect.stringMatching(/^r-/) as unknown, text: "Allow emailing Dana", category: "allow", enabled: true } }]);
    });
  });

  it("a rule opens to turn it off; Remove removes it", async () => {
    const c = safetyCore();
    c.handle("constitution.set", () => ({ version: 3 }));
    c.handle("constitution.remove", () => ({ version: 3 }));
    const { panel } = await openSafety(c);
    const r = await open(panel, "House rules");
    const list = await within(r).findByRole("list", { name: "House rules" });
    const first = within(list).getAllByRole("listitem")[0] as HTMLElement;
    fireEvent.click(within(first).getByRole("button", { name: "Open Never send money" }));
    fireEvent.click(within(first).getByRole("button", { name: "Turn off" }));
    await waitFor(() => { expect(sent(c, "constitution.set")).toEqual([{ rule: { ...RULES[0], enabled: false } }]); });
    const second = within(list).getAllByRole("listitem")[1] as HTMLElement;
    fireEvent.click(within(second).getByRole("button", { name: "Open Ask before emailing someone new" }));
    fireEvent.click(within(list).getByRole("button", { name: "Remove Ask before emailing someone new" }));
    await waitFor(() => { expect(sent(c, "constitution.remove")).toEqual([{ id: "r2" }]); });
  });

  it("Earlier versions: go back to one", async () => {
    const c = safetyCore();
    c.handle("constitution.rollback", () => ({ version: 3 }));
    const { panel } = await openSafety(c);
    const r = await open(panel, "House rules");
    fireEvent.click(await within(r).findByRole("button", { name: "Earlier versions" }));
    fireEvent.click(await within(r).findByRole("button", { name: "Go back to version 1" }));
    await waitFor(() => { expect(sent(c, "constitution.rollback")).toEqual([{ version: 1 }]); });
  });
});

describe("Standing OKs", () => {
  it("lists live ones only and revokes by id or by bot and group", async () => {
    const { c, panel } = await openSafety(safetyCore());
    const r = await open(panel, "Standing OKs");
    const items = within(await within(r).findByRole("list", { name: "Standing OKs" })).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent(/^Cindro may add calendar events in your main calendar until /);
    expect(items[1]).toHaveTextContent("Scout can use your email");
    expect(within(r).queryByText(/files/)).toBeNull();
    expect(within(r).getByText("Choose Always when a bot asks for your OK to add one.")).toBeInTheDocument();
    fireEvent.click(within(items[0] as HTMLElement).getByRole("button", { name: "Revoke Cindro's OK to add calendar events" }));
    fireEvent.click(within(r).getByRole("button", { name: "Revoke it" }));
    await waitFor(() => { expect(sent(c, "grants.revoke")).toEqual([{ id: "g1" }]); });
    fireEvent.click(within(items[1] as HTMLElement).getByRole("button", { name: "Revoke Scout's access to your email" }));
    fireEvent.click(within(r).getByRole("button", { name: "Revoke it" }));
    await waitFor(() => { expect(sent(c, "grants.revoke")[1]).toEqual({ agent: "scout", group: "mail" }); });
  });
});

describe("Off switches", () => {
  it("Turn off says what it will do, then stops the bot; Turn back on clears it", async () => {
    const c = safetyCore();
    const { panel } = await openSafety(c);
    const r = await open(panel, "Off switches");
    const list = await within(r).findByRole("list", { name: "Off switches" });
    const names = within(list).getAllByRole("listitem").map((i) => within(i).getByRole("heading").textContent);
    expect(names).toEqual(["Cindro", "Scout", "Work laptop"]);
    const scout = within(list).getAllByRole("listitem")[1] as HTMLElement;
    fireEvent.click(within(scout).getByRole("button", { name: "Turn off Scout" }));
    expect(within(scout).getByText("This will: stop Scout now and keep it from doing anything until you turn it back on.")).toBeInTheDocument();
    expect(c.seen("killswitch.set")).toEqual([]);
    c.handle("killswitch.list", () => ({ switches: [{ scope: "agent", id: "scout", reason: "", at: Date.now() }], global: false }));
    fireEvent.click(within(scout).getByRole("button", { name: "Turn it off" }));
    await waitFor(() => { expect(sent(c, "killswitch.set")).toEqual([{ scope: "agent", id: "scout" }]); });
    expect(await within(r).findByText("Stopped 2 chats.")).toBeInTheDocument();
    const again = (await within(r).findAllByRole("listitem")).find((i) => within(i).queryByRole("heading", { name: "Scout" })) as HTMLElement;
    fireEvent.click(await within(again).findByRole("button", { name: "Turn Scout back on" }));
    await waitFor(() => { expect(sent(c, "killswitch.clear")).toEqual([{ scope: "agent", id: "scout" }]); });
  });

  it("each bot shows its face; a bot that is off sleeps and says Off", async () => {
    const c = safetyCore();
    c.handle("killswitch.list", () => ({ switches: [{ scope: "agent", id: "scout", reason: "", at: Date.now() }], global: false }));
    const { panel } = await openSafety(c);
    const r = await open(panel, "Off switches");
    const list = await within(r).findByRole("list", { name: "Off switches" });
    const items = within(list).getAllByRole("listitem");
    const cindro = items[0] as HTMLElement;
    const scout = items[1] as HTMLElement;
    expect(within(cindro).getByRole("img", { name: /^Cindro/ })).toBeInTheDocument();
    expect(within(scout).getByRole("img", { name: /^Scout, Paused/ })).toBeInTheDocument();
    expect(scout).toHaveAttribute("data-off", "true");
    expect(within(scout).getByText("Off")).toBeInTheDocument();
  });

  it("a device switch uses the device scope", async () => {
    const { c, panel } = await openSafety(safetyCore());
    const r = await open(panel, "Off switches");
    const list = await within(r).findByRole("list", { name: "Off switches" });
    const lap = within(list).getAllByRole("listitem")[2] as HTMLElement;
    fireEvent.click(within(lap).getByRole("button", { name: "Turn off Work laptop" }));
    fireEvent.click(within(lap).getByRole("button", { name: "Turn it off" }));
    await waitFor(() => { expect(sent(c, "killswitch.set")).toEqual([{ scope: "device", id: "lap1" }]); });
  });
});

describe("Restore points", () => {
  it("Put back says what it will do, then restores", async () => {
    const { c, panel } = await openSafety(safetyCore());
    const r = await open(panel, "Restore points");
    const item = within(await within(r).findByRole("list", { name: "Restore points" })).getAllByRole("listitem")[0] as HTMLElement;
    expect(within(item).getByRole("heading", { name: "plan.md" })).toBeInTheDocument();
    fireEvent.click(within(item).getByRole("button", { name: "Put back plan.md" }));
    expect(within(item).getByText(/^This will: put plan\.md back as it was .+\. What's there now is replaced\.$/)).toBeInTheDocument();
    fireEvent.click(within(item).getByRole("button", { name: "Put it back" }));
    await waitFor(() => { expect(sent(c, "snapshot.restore")).toEqual([{ id: "S-1-a" }]); });
    expect(await within(r).findByText("Put back.")).toBeInTheDocument();
  });
});

describe("Activity record", () => {
  it("shows things to look at and the latest entries; Check the record", async () => {
    const { c, panel } = await openSafety(safetyCore());
    const r = await open(panel, "Activity record");
    const look = await within(r).findByRole("list", { name: "Things to look at" });
    expect(within(look).getByText("A bot was stopped from doing something")).toBeInTheDocument();
    expect(within(look).queryByText(INCIDENT.summary)).toBeNull();
    const latest = await within(r).findByRole("list", { name: "Latest" });
    expect(within(latest).getByText("Send email")).toBeInTheDocument();
    fireEvent.click(within(r).getByRole("button", { name: "Check the record" }));
    await waitFor(() => { expect(sent(c, "audit.verify")).toEqual([{}]); });
    expect(await within(r).findByText("All 7 entries check out.")).toBeInTheDocument();
  });

  it("a changed entry is named", async () => {
    const c = safetyCore();
    c.handle("audit.verify", () => ({ ok: false, rows: 7, head_id: 7, head_hash: "b", first_bad_id: 5, reason: "hash mismatch" }));
    const { panel } = await openSafety(c);
    const r = await open(panel, "Activity record");
    fireEvent.click(await within(r).findByRole("button", { name: "Check the record" }));
    expect(await within(r).findByText("Entry 5 was changed: hash mismatch")).toBeInTheDocument();
  });

  it("Save a copy downloads the record from Core", async () => {
    const createObjectURL = vi.fn(() => "blob:x");
    Object.defineProperty(URL, "createObjectURL", { value: createObjectURL, configurable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: vi.fn(), configurable: true });
    const { c, panel } = await openSafety(safetyCore());
    const r = await open(panel, "Activity record");
    fireEvent.click(await within(r).findByRole("button", { name: "Save a copy" }));
    await waitFor(() => { expect(sent(c, "audit.export")).toEqual([{ inline: true }]); });
    await waitFor(() => { expect(createObjectURL).toHaveBeenCalled(); });
  });

  it("too big to send: says so, without Core's path", async () => {
    const c = safetyCore();
    c.handle("audit.export", () => ({ ok: true, rows: 9e5, path: "/data/exports/audit-2.jsonl", inline_error: "export is larger than 4 MiB" }));
    const { panel } = await openSafety(c);
    const r = await open(panel, "Activity record");
    fireEvent.click(await within(r).findByRole("button", { name: "Save a copy" }));
    expect(await within(r).findByText("It's too big to save from here.")).toBeInTheDocument();
  });
});
