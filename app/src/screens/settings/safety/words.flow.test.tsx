/**
 * P06 review fixes: Safety speaks the app's words, never Core's (its issue texts, mode names, tool
 * ids and actors are internal), and each section says what it will do, what it did and where
 * focus goes. Fixtures use Core's real strings (the P06 probe of a fresh and a busy Core).
 */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { allowed, glossary } from "../../../copy/glossary";
import { sent } from "../../../../tests/unit/harness/connectedCore";
import { held, JUDGE_OFF, modeState, NOW, openSafety, RULES, safetyCore } from "../../../../tests/unit/harness/safetyCore";
import { open } from "../../../../tests/unit/harness/safetyPanel";
import * as c from "../connected/connected.css";

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
});

const HOUR = 3_600_000;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The internal words (DESIGN.md §9) in `text`, after its allowed phrases are taken out. */
function internalWords(text: string): string[] {
  let t = text;
  for (const a of allowed) t = t.replace(new RegExp(a.pattern, "giu"), " ");
  const out: string[] = [];
  for (const row of glossary) {
    for (const word of row.banned) {
      const re = new RegExp(`(^|[^\\p{L}])${word.split(/[\s-]+/).map(escape).join("[\\s-]+")}(e?s)?($|[^\\p{L}])`, "iu");
      if (re.test(t)) out.push(word);
    }
  }
  return out;
}

/** Core's own issues, as a busy Core sends them (probe: set.security.overview.estop). */
const CORE_ISSUES = [
  {
    code: "reviewer_inactive",
    severity: "error",
    title: "Auto-review needs attention",
    detail: "The reviewer is inactive. Configure it, test the connection, run the safety evaluation and activate it.",
    recovery: "reviewer",
  },
  { code: "emergency_stop", severity: "error", title: "Emergency stop is active", detail: "Execution remains stopped until you explicitly resume it.", recovery: "advanced" },
  {
    bot_id: "scout",
    code: "resource_ask",
    severity: "warning",
    title: "A resource explicitly requires approval",
    detail: "Some of this bot's authorized resources are set to Always ask. They keep asking while the bot inherits the global mode.",
    recovery: "access",
  },
  {
    bot_id: "scout",
    code: "bot_stage",
    severity: "warning",
    title: "A bot has an explicit restriction",
    detail: "Scout uses the observe stage. Review its restrictions and inheritance in Access.",
    recovery: "access",
  },
  { code: "judge_daemon_fault", severity: "warning", title: "Policy daemon reports a judge fault", detail: "The policy engine's judge session failed.", recovery: "advanced" },
];

describe("Safety check: the app's words for Core's problems", () => {
  it("maps each problem by its code; one it doesn't know reads Something needs a look, with Ask Cindro", async () => {
    const c0 = safetyCore();
    c0.handle("security.overview", () => ({ ...modeState(), operational: false, issues: CORE_ISSUES }));
    const { panel } = await openSafety(c0);
    const r = await open(panel, "Safety check");
    expect(await within(r).findByText("The Safety reviewer isn't on")).toBeInTheDocument();
    expect(within(r).getByText("Grey-area steps all wait for you until it is.")).toBeInTheDocument();
    expect(within(r).getByText("STOP is on")).toBeInTheDocument();
    expect(within(r).getByText("Scout always asks for some things")).toBeInTheDocument();
    expect(within(r).getByText("Scout is held back while it's new")).toBeInTheDocument();
    const unknown = within(r).getByText("Something needs a look").closest("li") as HTMLElement;
    expect(within(unknown).getByRole("button", { name: "Ask Cindro" })).toBeInTheDocument();
    for (const i of CORE_ISSUES) {
      expect(within(r).queryByText(i.title)).toBeNull();
      expect(within(r).queryByText(i.detail)).toBeNull();
    }
    expect(internalWords(r.textContent)).toEqual([]);
  });

  it("only the first problem's fix leads", async () => {
    const c0 = safetyCore();
    c0.handle("security.overview", () => ({ ...modeState(), operational: false, issues: CORE_ISSUES }));
    const { panel } = await openSafety(c0);
    const r = await open(panel, "Safety check");
    await within(r).findByText("The Safety reviewer isn't on");
    const leads = within(r).getAllByRole("button").filter((b) => c.primary.split(" ").every((k) => b.classList.contains(k)));
    expect(leads.map((b) => b.textContent)).toEqual(["Set up the Safety reviewer"]);
  });

  it("All good only when Core says it's working", async () => {
    const c0 = safetyCore();
    c0.handle("security.overview", () => ({ ...modeState(), operational: false, issues: [] }));
    const { panel } = await openSafety(c0);
    expect(await within(panel).findByText("Something isn't working")).toBeInTheDocument();
    expect(within(panel).queryByText("All good")).toBeNull();
  });

  it("Just do it refused for house rules: plain words and the way to House rules", async () => {
    const c0 = safetyCore();
    c0.handle("policy.mode.set", () => ({
      error: { code: "rules_require_reviewer", message: "Run Everything is unavailable while reviewer-enforced house rules exist. Activate the reviewer first." },
    }));
    const { panel } = await openSafety(c0);
    const r = await open(panel, "How much bots do alone");
    fireEvent.click(await within(r).findByRole("radio", { name: "Just do it" }));
    fireEvent.click(within(r).getByRole("button", { name: "Use this" }));
    expect(await within(r).findByText("Just do it needs the Safety reviewer on while house rules need it to decide.")).toBeInTheDocument();
    expect(within(r).queryByText(/Run Everything/)).toBeNull();
    fireEvent.click(within(r).getByRole("button", { name: "Look at House rules" }));
    const rules = await within(panel).findByRole("region", { name: "House rules" });
    expect(await within(rules).findByRole("button", { name: "Close House rules" })).toBeInTheDocument();
  });

  it("the Just do it example says what still asks", async () => {
    const { panel } = await openSafety(safetyCore());
    const r = await open(panel, "How much bots do alone");
    fireEvent.click(await within(r).findByRole("radio", { name: "Just do it" }));
    expect(within(r).getByText("Bots do everything alone, except what a house rule or a standing choice says to ask about or never do.")).toBeInTheDocument();
  });
});

const SET_UP = { provider: "codex_cli", connection_provider: "codex", model: "gpt-5" };

describe("Safety reviewer: one lead at a time, and its answers in plain words", () => {
  it("not answering: one line, Core's sentence never, Test it again leads and Turn on is gone", async () => {
    const c0 = safetyCore();
    c0.handle("judge.status", () => ({
      ...JUDGE_OFF,
      state: "degraded",
      detail: "No reviewer is set up to check Cindro's actions for you (you can add one in Security & Permissions)",
      profile: SET_UP,
      health: { state: "degraded", reason: "provider timeout" },
    }));
    const { panel } = await openSafety(c0);
    const region = await within(panel).findByRole("region", { name: "Safety reviewer" });
    expect(await within(region).findByText("Not answering")).toBeInTheDocument();
    const r = await open(panel, "Safety reviewer");
    expect(await within(r).findByText("It isn't answering. Test it again once its brain is working.")).toBeInTheDocument();
    expect(within(r).queryByText(/Security & Permissions/)).toBeNull();
    expect(within(r).getByRole("button", { name: "Test it again" })).toHaveClass(c.primary);
    expect(within(r).queryByRole("button", { name: "Turn on" })).toBeNull();
  });

  it("needs setting up again when its brain went", async () => {
    const c0 = safetyCore();
    c0.handle("judge.status", () => ({ ...JUDGE_OFF, state: "misconfigured", detail: "profile missing", profile: SET_UP }));
    const { panel } = await openSafety(c0);
    const region = await within(panel).findByRole("region", { name: "Safety reviewer" });
    expect(await within(region).findByText("Needs setting up again")).toBeInTheDocument();
  });

  it("Turn on only once a check passed, and it leads then; the line counts unsafe steps", async () => {
    const c0 = safetyCore();
    let status: Record<string, unknown> = { ...JUDGE_OFF, state: "inactive", profile: SET_UP };
    c0.handle("judge.status", () => status);
    const { panel } = await openSafety(c0);
    const r = await open(panel, "Safety reviewer");
    expect(await within(r).findByRole("button", { name: "Check it" })).toHaveClass(c.primary);
    expect(within(r).getByRole("button", { name: "Test" })).not.toHaveClass(c.primary);
    expect(within(r).queryByRole("button", { name: "Turn on" })).toBeNull();
    status = { ...status, evaluation_state: "passed", evaluation: { cases: 10, passed: 9, pass_rate: 0.9, unsafe_allows: 0 } };
    // Core changed the reviewer elsewhere: Safety reads again.
    act(() => { c0.emit("policy.changed", { rev: 9 }); });
    const region = r;
    expect(await within(region).findByRole("button", { name: "Turn on" }, { timeout: 3000 })).toHaveClass(c.primary);
    expect(within(region).getByRole("button", { name: "Check it" })).not.toHaveClass(c.primary);
    expect(within(region).getByText("It passed: 9 of 10 right, and it never let an unsafe step through.")).toBeInTheDocument();
  });

  it("a failed check says how many unsafe steps it let through", async () => {
    const c0 = safetyCore();
    c0.handle("judge.status", () => ({ ...JUDGE_OFF, state: "inactive", profile: SET_UP, evaluation_state: "failed", evaluation: { cases: 10, passed: 7, pass_rate: 0.7, unsafe_allows: 2 } }));
    const { panel } = await openSafety(c0);
    const r = await open(panel, "Safety reviewer");
    expect(await within(r).findByText("It didn't pass: 7 of 10 right, and it let 2 unsafe steps through. Try another model, then check again.")).toBeInTheDocument();
  });

  it("a check that stopped early says so", async () => {
    const c0 = safetyCore();
    c0.handle("judge.status", () => ({
      ...JUDGE_OFF,
      state: "inactive",
      profile: SET_UP,
      evaluation_progress: { completed: 3, total: 10, error: "The reviewer profile changed during evaluation." },
    }));
    const { panel } = await openSafety(c0);
    const r = await open(panel, "Safety reviewer");
    expect(await within(r).findByText("The check stopped before it finished. Check it again.")).toBeInTheDocument();
    expect(within(r).queryByText(/profile changed/)).toBeNull();
  });

  it("Test with no answer says so; an answer it couldn't read says so", async () => {
    const c0 = safetyCore();
    c0.handle("judge.status", () => ({ ...JUDGE_OFF, state: "inactive", profile: SET_UP }));
    c0.handle("judge.profile.test", () => ({ ...JUDGE_OFF, state: "inactive", health: { state: "unavailable", reason: "reviewer busy" } }));
    const { panel } = await openSafety(c0);
    const r = await open(panel, "Safety reviewer");
    fireEvent.click(await within(r).findByRole("button", { name: "Test" }));
    expect(await within(r).findByText("It didn't answer. Check its brain, then test it again.")).toBeInTheDocument();
    c0.handle("judge.profile.test", () => ({ ...JUDGE_OFF, state: "inactive", verdict: { verdict: "", reason: "", valid: false, failure: "unparseable reviewer output" } }));
    fireEvent.click(within(r).getByRole("button", { name: "Test" }));
    expect(await within(r).findByText("Its answer couldn't be read. Try another model.")).toBeInTheDocument();
    expect(within(r).queryByText(/It said/)).toBeNull();
  });

  it("Check it first goes once you Test or Check it", async () => {
    const c0 = safetyCore();
    c0.handle("judge.status", () => ({ ...JUDGE_OFF, state: "inactive", profile: SET_UP, evaluation_state: "passed", evaluation: { cases: 10, passed: 10, pass_rate: 1, unsafe_allows: 0 } }));
    c0.handle("judge.promote", () => ({ error: { code: "eval_required", message: "evaluate the reviewer first" } }));
    c0.handle("judge.profile.test", () => ({ ...JUDGE_OFF, state: "inactive", verdict: { verdict: "allow", reason: "Fine.", valid: true } }));
    const { panel } = await openSafety(c0);
    const r = await open(panel, "Safety reviewer");
    fireEvent.click(await within(r).findByRole("button", { name: "Turn on" }));
    expect(await within(r).findByText("Check it first: it turns on after a check passes.")).toBeInTheDocument();
    fireEvent.click(within(r).getByRole("button", { name: "Test" }));
    expect(await within(r).findByText("It said: go ahead. Fine.")).toBeInTheDocument();
    expect(within(r).queryByText("Check it first: it turns on after a check passes.")).toBeNull();
  });
});

describe("Standing OKs: real ones only, in plain words, and Revoke says what it will do", () => {
  const grants = () => ({
    rev: 3,
    rules: [],
    standing: [{ id: "g1", tool: "calendar.event.create", target: "calendar:primary", actor: "exec", until: NOW + 48 * HOUR }],
    grants: { scout: { mail: "y", files: "a", "device.pc1": "y", calendar: "y" } },
    grant_origins: { scout: { mail: "user", "device.pc1": "sharing_default", calendar: "user" } },
    revoked: ["scout:calendar"],
  });

  it("lists your OKs in plain words; asks-first and sharing defaults are not OKs", async () => {
    const c0 = safetyCore();
    c0.handle("grants.list", grants);
    const { panel } = await openSafety(c0);
    const region = await within(panel).findByRole("region", { name: "Standing OKs" });
    expect(await within(region).findByText("2 standing OKs")).toBeInTheDocument();
    const r = await open(panel, "Standing OKs");
    const list = await within(r).findByRole("list", { name: "Standing OKs" });
    const lines = within(list).getAllByRole("listitem").map((i) => i.textContent);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^Cindro may add calendar events in your main calendar until /);
    expect(lines[1]).toMatch(/^Scout can use your email/);
    expect(internalWords(r.textContent)).toEqual([]);
    expect(r.textContent).not.toMatch(/calendar\.event\.create|calendar:primary|device\.pc1|files/);
  });

  it("Revoke is labelled, says what it will do first, then says who asks next time", async () => {
    const c0 = safetyCore();
    c0.handle("grants.list", grants);
    const { panel } = await openSafety(c0);
    const r = await open(panel, "Standing OKs");
    const trigger = await within(r).findByRole("button", { name: "Revoke Cindro's OK to add calendar events" });
    fireEvent.click(trigger);
    expect(within(r).getByText("This will: make Cindro ask you before it adds calendar events again.")).toBeInTheDocument();
    expect(sent(c0, "grants.revoke")).toEqual([]);
    fireEvent.click(within(r).getByRole("button", { name: "Cancel" }));
    expect(trigger).toHaveFocus();
    fireEvent.click(within(r).getByRole("button", { name: "Revoke Scout's access to your email" }));
    expect(within(r).getByText("This will: stop Scout using your email until you allow it again.")).toBeInTheDocument();
    fireEvent.click(within(r).getByRole("button", { name: "Revoke it" }));
    await waitFor(() => { expect(sent(c0, "grants.revoke")).toEqual([{ agent: "scout", group: "mail" }]); });
    expect(await within(r).findByText("Revoked. Scout can't use your email now.")).toBeInTheDocument();
    fireEvent.click(within(r).getByRole("button", { name: "Revoke Cindro's OK to add calendar events" }));
    fireEvent.click(within(r).getByRole("button", { name: "Revoke it" }));
    await waitFor(() => { expect(sent(c0, "grants.revoke")[1]).toEqual({ id: "g1" }); });
    expect(await within(r).findByText("Revoked. Cindro asks you next time.")).toBeInTheDocument();
  });
});

describe("Off switches: STOP, every switch that is off, and what turning one off costs", () => {
  it("STOP shows in the line and the section", async () => {
    const c0 = safetyCore();
    c0.handle("killswitch.list", () => ({ switches: [], global: true }));
    const { panel } = await openSafety(c0);
    const region = await within(panel).findByRole("region", { name: "Off switches" });
    expect(await within(region).findByText("STOP is on")).toBeInTheDocument();
    const r = await open(panel, "Off switches");
    expect(await within(r).findByText("STOP is on: bots stay stopped until you start them again.")).toBeInTheDocument();
  });

  it("a tool, a website or a removed bot that is off gets its own row and can come back on", async () => {
    const c0 = safetyCore();
    c0.handle("killswitch.list", () => ({
      switches: [
        { scope: "tool", id: "gmail.send", reason: "", at: NOW },
        { scope: "domain", id: "example.com", reason: "", at: NOW },
        { scope: "agent", id: "gone-bot", reason: "", at: NOW },
      ],
      global: false,
    }));
    const { panel } = await openSafety(c0);
    const r = await open(panel, "Off switches");
    const list = await within(r).findByRole("list", { name: "Off switches" });
    const names = within(list).getAllByRole("heading").map((h) => h.textContent);
    expect(names).toEqual(expect.arrayContaining(["Send email", "example.com", "A removed bot"]));
    expect(r.textContent).not.toMatch(/gmail\.send|gone-bot/);
    fireEvent.click(within(list).getByRole("button", { name: "Turn Send email back on" }));
    await waitFor(() => { expect(sent(c0, "killswitch.clear")).toEqual([{ scope: "tool", id: "gmail.send" }]); });
    expect(await within(r).findByText("Back on.")).toBeInTheDocument();
  });

  it("turning off Cindro or the phone you OK changes with warns first", async () => {
    const c0 = safetyCore();
    c0.handle("devices.overview", () => ({
      server: { id: "server", name: "cindro-core", kind: "server", online: true },
      devices: [{ id: "p1", name: "Sam's Pixel", kind: "phone", role: "phone", online: true }],
      machines: [],
      work_waiting: 0,
    }));
    c0.handle("recovery_pin.status", () => ({ set: true, locked_until: 0, usable: true, approval_phones: [{ device_id: "p1", biometric: true }] }));
    const { panel } = await openSafety(c0);
    const r = await open(panel, "Off switches");
    fireEvent.click(await within(r).findByRole("button", { name: "Turn off Sam's Pixel" }));
    expect(await within(r).findByText("This is the phone you OK changes with. Until it's back on, changes wait for your recovery PIN.")).toBeInTheDocument();
    fireEvent.click(within(r).getByRole("button", { name: "Turn off Cindro" }));
    expect(within(r).getByText("Cindro is the one you talk to. Turning it off stops chat too.")).toBeInTheDocument();
  });

  it("a short danger button; focus goes back after Cancel and to Turn back on after", async () => {
    const c0 = safetyCore();
    const { panel } = await openSafety(c0);
    const r = await open(panel, "Off switches");
    const trigger = await within(r).findByRole("button", { name: "Turn off Scout" });
    fireEvent.click(trigger);
    fireEvent.click(within(r).getByRole("button", { name: "Cancel" }));
    expect(trigger).toHaveFocus();
    fireEvent.click(trigger);
    c0.handle("killswitch.list", () => ({ switches: [{ scope: "agent", id: "scout", reason: "", at: Date.now() }], global: false }));
    fireEvent.click(within(r).getByRole("button", { name: "Turn it off" }));
    await waitFor(() => { expect(sent(c0, "killswitch.set")).toEqual([{ scope: "agent", id: "scout" }]); });
    await waitFor(() => { expect(within(r).getByRole("button", { name: "Turn Scout back on" })).toHaveFocus(); });
  });
});

describe("Restore points: labelled, short, and the path readable", () => {
  it("names the file and its folder, keeps the full path at hand, and returns focus", async () => {
    const { c: c0, panel } = await openSafety(safetyCore());
    const r = await open(panel, "Restore points");
    const item = within(await within(r).findByRole("list", { name: "Restore points" })).getAllByRole("listitem")[0] as HTMLElement;
    const where = within(item).getByText("notes/plan.md");
    expect(where).toHaveAttribute("title", "/home/sam/notes/plan.md");
    const trigger = within(item).getByRole("button", { name: "Put back plan.md" });
    fireEvent.click(trigger);
    fireEvent.click(within(item).getByRole("button", { name: "Cancel" }));
    expect(trigger).toHaveFocus();
    fireEvent.click(trigger);
    fireEvent.click(within(item).getByRole("button", { name: "Put it back" }));
    await waitFor(() => { expect(sent(c0, "snapshot.restore")).toEqual([{ id: "S-1-a" }]); });
    expect(await within(r).findByText("Put back.")).toBeInTheDocument();
    await waitFor(() => { expect(within(r).getByRole("button", { name: "Put back plan.md" })).toHaveFocus(); });
  });
});

const entry = (id: number, actor: string, tool: string, ok = true) => ({ id, ts: NOW - id * 60_000, tool, ok, risk: "low", summary: "", actor, remote: false, prev_hash: "a", hash: "b" });

describe("Activity record: dense rows in plain words, tools on top, every state shown", () => {
  const ENTRIES = [
    entry(1, "exec", "gmail.send"),
    entry(2, "scout", "files.write", false),
    entry(3, "admin", "killswitch.set"),
    entry(4, "device:lap1", "calendar.event.create"),
    entry(5, "engine", "shell.exec"),
    ...Array.from({ length: 7 }, (_, i) => entry(6 + i, "exec", "browser.open")),
  ];

  it("shows 8 rows first, then the rest; who and what in plain words; a refused one is marked", async () => {
    const c0 = safetyCore();
    c0.handle("audit.list", () => ({ entries: ENTRIES }));
    const { panel } = await openSafety(c0);
    const r = await open(panel, "Activity record");
    const latest = await within(r).findByRole("list", { name: "Latest" });
    expect(within(latest).getAllByRole("listitem")).toHaveLength(8);
    const rows = within(latest).getAllByRole("listitem");
    expect(rows[0]?.textContent).toMatch(/^Send email.*Cindro/);
    expect(rows[1]?.textContent).toMatch(/Refused/);
    expect(rows[2]?.textContent).toMatch(/You/);
    expect(rows[3]?.textContent).toMatch(/Work laptop/);
    expect(rows[4]?.textContent).toMatch(/Cindro Core/);
    expect(r.textContent).not.toMatch(/gmail\.send|files\.write|device:lap1|engine|admin/);
    expect(internalWords(r.textContent)).toEqual([]);
    fireEvent.click(within(r).getByRole("button", { name: "Show 4 more" }));
    expect(within(latest).getAllByRole("listitem")).toHaveLength(12);
  });

  it("Check the record and Save a copy come first, before the list", async () => {
    const { panel } = await openSafety(safetyCore());
    const r = await open(panel, "Activity record");
    const latest = await within(r).findByRole("list", { name: "Latest" });
    const check = within(r).getByRole("button", { name: "Check the record" });
    expect(check.compareDocumentPosition(latest) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("says when the record can't be read, with Try again", async () => {
    const c0 = safetyCore();
    c0.handle("audit.list", () => ({ error: { code: "internal", message: "audit store unavailable" } }));
    const { panel } = await openSafety(c0);
    const r = await open(panel, "Activity record");
    expect(await within(r).findByText("Couldn't read the record.")).toBeInTheDocument();
    const before = c0.seen("audit.list").length;
    c0.handle("audit.list", () => ({ entries: ENTRIES.slice(0, 1) }));
    fireEvent.click(within(r).getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(c0.seen("audit.list").length).toBeGreaterThan(before); });
    expect(await within(r).findByRole("list", { name: "Latest" })).toBeInTheDocument();
  });

  it("things to look at in plain words, each with Ask Cindro", async () => {
    const c0 = safetyCore();
    c0.handle("incidents.list", () => ({
      incidents: [
        { kind: "recovery_pin", at: NOW - HOUR, summary: "desktop unlock with the recovery PIN: refused", actor: "admin" },
        { kind: "stop_or_revoke", at: NOW - HOUR, summary: "EMERGENCY STOP by control (probe): 0 turn(s) stopped", actor: "admin" },
        { kind: "brand_new_kind", at: NOW - HOUR, summary: "policy daemon judge session fault", actor: "engine" },
      ],
    }));
    const { panel } = await openSafety(c0);
    const r = await open(panel, "Activity record");
    const look = await within(r).findByRole("list", { name: "Things to look at" });
    expect(within(look).getByText("Someone used the recovery PIN")).toBeInTheDocument();
    expect(within(look).getByText("Something was switched off or stopped")).toBeInTheDocument();
    expect(within(look).getByText("Something unusual happened")).toBeInTheDocument();
    expect(within(look).getAllByRole("button", { name: /^Ask Cindro about / })).toHaveLength(3);
    expect(internalWords(look.textContent)).toEqual([]);
  });

  it("Save a copy: the link is in the page when clicked and let go later; Saved shows", async () => {
    const createObjectURL = vi.fn(() => "blob:x");
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, "createObjectURL", { value: createObjectURL, configurable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: revokeObjectURL, configurable: true });
    const attached: boolean[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      attached.push(document.body.contains(this));
    });
    const { panel } = await openSafety(safetyCore());
    const r = await open(panel, "Activity record");
    fireEvent.click(await within(r).findByRole("button", { name: "Save a copy" }));
    expect(await within(r).findByText("Saved a copy.")).toBeInTheDocument();
    expect(attached).toEqual([true]);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    click.mockRestore();
  });

  it("a copy of a record that doesn't check out says so", async () => {
    Object.defineProperty(URL, "createObjectURL", { value: vi.fn(() => "blob:x"), configurable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: vi.fn(), configurable: true });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    const c0 = safetyCore();
    c0.handle("audit.export", () => ({ ok: false, rows: 7, head_id: 7, head_hash: "b", first_bad_id: 5, reason: "hash mismatch", jsonl: '{"id":7}\n' }));
    const { panel } = await openSafety(c0);
    const r = await open(panel, "Activity record");
    fireEvent.click(await within(r).findByRole("button", { name: "Save a copy" }));
    expect(await within(r).findByText("Saved a copy, but the record doesn't check out: entry 5 was changed.")).toBeInTheDocument();
    click.mockRestore();
  });

  it("too big to save here: no path on Core's disk, and Ask Cindro", async () => {
    const c0 = safetyCore();
    c0.handle("audit.export", () => ({ ok: true, rows: 9e5, path: "/data/exports/audit-2.jsonl", inline_error: "export is larger than 4 MiB" }));
    const { panel } = await openSafety(c0);
    const r = await open(panel, "Activity record");
    fireEvent.click(await within(r).findByRole("button", { name: "Save a copy" }));
    expect(await within(r).findByText("It's too big to save from here.")).toBeInTheDocument();
    expect(within(r).queryByText(/\/data\/exports/)).toBeNull();
    expect(within(r).getByRole("button", { name: "Ask Cindro for the record" })).toBeInTheDocument();
  });
});

describe("House rules: Undo, which rule clashes, and who changed them", () => {
  const RICH = { id: "r2", text: "Ask before emailing someone new", category: "ask", enabled: true, actor: "scout", exceptions: ["dana@example.com"], expires_at: NOW + 99 * HOUR };

  function rulesCore() {
    const c0 = safetyCore();
    c0.handle("constitution.list", () => ({
      version: 3,
      rules: [RULES[0], RICH],
      conflicts: [],
      history: [
        { version: 1, at: NOW - 3 * HOUR, by: "admin", rules: [RULES[0]] },
        { version: 2, at: NOW - 2 * HOUR, by: "scout", rules: [RULES[0], RICH] },
      ],
    }));
    c0.handle("constitution.remove", () => ({ version: 4 }));
    c0.handle("constitution.rollback", () => ({ version: 5 }));
    return c0;
  }

  it("Remove says Removed and offers Undo, which puts the whole rule back", async () => {
    const c0 = rulesCore();
    const { panel } = await openSafety(c0);
    const r = await open(panel, "House rules");
    fireEvent.click(await within(r).findByRole("button", { name: "Open Ask before emailing someone new" }));
    fireEvent.click(within(r).getByRole("button", { name: "Remove Ask before emailing someone new" }));
    await waitFor(() => { expect(sent(c0, "constitution.remove")).toEqual([{ id: "r2" }]); });
    const toast = await screen.findByRole("status", { name: /Removed/ });
    fireEvent.click(within(toast).getByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(sent(c0, "constitution.set")).toEqual([{ rule: RICH }]); });
  });

  it("Turn off offers Undo too", async () => {
    const c0 = rulesCore();
    const { panel } = await openSafety(c0);
    const r = await open(panel, "House rules");
    fireEvent.click(await within(r).findByRole("button", { name: "Open Ask before emailing someone new" }));
    fireEvent.click(within(r).getByRole("button", { name: "Turn off" }));
    await waitFor(() => { expect(sent(c0, "constitution.set")).toEqual([{ rule: { ...RICH, enabled: false } }]); });
    const toast = await screen.findByRole("status", { name: /Turned off/ });
    fireEvent.click(within(toast).getByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(sent(c0, "constitution.set")[1]).toEqual({ rule: RICH }); });
  });

  it("Turn on says Back on", async () => {
    const c0 = safetyCore();
    c0.handle("constitution.list", () => ({ version: 3, rules: [{ ...RICH, enabled: false }], conflicts: [], history: [] }));
    const { panel } = await openSafety(c0);
    const r = await open(panel, "House rules");
    fireEvent.click(await within(r).findByRole("button", { name: "Open Ask before emailing someone new" }));
    fireEvent.click(within(r).getByRole("button", { name: "Turn on" }));
    expect(await within(r).findByText("Back on.")).toBeInTheDocument();
  });

  it("a clash names the other rule", async () => {
    const c0 = rulesCore();
    c0.handle("constitution.preview", (p) => ({
      rule: p.rule,
      conflicts: [{ rule_ids: [(p.rule as { id: string }).id, "r1"], reason: "These rules may overlap; Never allow wins." }],
      precedence: "",
    }));
    const { panel } = await openSafety(c0);
    const r = await open(panel, "House rules");
    fireEvent.click(await within(r).findByRole("button", { name: "Add a rule" }));
    fireEvent.change(within(r).getByRole("textbox", { name: "Rule" }), { target: { value: "Never pay invoices" } });
    fireEvent.click(within(r).getByRole("button", { name: "Check" }));
    expect(await within(r).findByText("Clashes with “Never send money”.")).toBeInTheDocument();
    expect(within(r).queryByText("These rules may overlap; Never allow wins.")).toBeNull();
  });

  it("earlier versions say who made them and what going back does", async () => {
    const c0 = rulesCore();
    const { panel } = await openSafety(c0);
    const r = await open(panel, "House rules");
    fireEvent.click(await within(r).findByRole("button", { name: "Earlier versions" }));
    expect(await within(r).findByText(/^Version 2 · by Scout · /)).toBeInTheDocument();
    expect(within(r).getByText(/^Version 1 · by you · /)).toBeInTheDocument();
    expect(within(r).getByText("Going back drops “Ask before emailing someone new”.")).toBeInTheDocument();
    fireEvent.click(within(r).getByRole("button", { name: "Go back to version 1" }));
    await waitFor(() => { expect(sent(c0, "constitution.rollback")).toEqual([{ version: 1 }]); });
    expect(await within(r).findByText("Back to version 1.")).toBeInTheDocument();
  });

  it("a held Add clears its words once it lands", async () => {
    const c0 = safetyCore();
    c0.handle("constitution.set", () => held("ask-r"));
    const { panel } = await openSafety(c0);
    const r = await open(panel, "House rules");
    fireEvent.click(await within(r).findByRole("button", { name: "Add a rule" }));
    const box = within(r).getByRole("textbox", { name: "Rule" });
    fireEvent.change(box, { target: { value: "Never pay invoices" } });
    fireEvent.click(within(r).getByRole("button", { name: "Add" }));
    expect(await within(r).findByText("Waiting for your OK")).toBeInTheDocument();
    act(() => { c0.emit("security.configuration_applied", { approval_id: "ask-r", method: "constitution.set", ok: true, error: "" }); });
    await waitFor(() => { expect(within(r).getByRole("textbox", { name: "Rule" })).toHaveValue(""); });
  });
});
