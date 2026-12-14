/**
 * S06 approvals and questions through the real app and a FakeCore that answers the way a live
 * jarvisd did (PLAN S06 build notes): cards sit in the bot's chat, nothing is optimistic (the
 * card changes only on `approval.resolved` / `question.resolved`), every refusal of
 * `approval.respond` has its one fix in place, and the first answer wins.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { App } from "../app";
import { FakeCore, FakeLink } from "../protocol/link/FakeLink";
import { memoryStore } from "../protocol/outbox";

type Obj = Record<string, unknown>;

const BOTS: Obj[] = [
  { id: "exec", name: "Cindro", kind: "executive", standing_session_id: "s_exec", face: { body: "blob", colour: "#E8EAED", state: "idle" } },
  { id: "forge", name: "Forge", kind: "specialist", standing_session_id: "s_forge", face: { body: "orb", colour: "#7FB3FF", state: "idle" } },
];

const APPROVAL: Obj = {
  approval_id: "ap_1",
  session_id: "s_forge",
  kind: "tool",
  question: "Delete the old build folder?",
  risk: "medium",
  created_at: 1,
  expires_at: 3_600_001,
  card: { why: "It frees 2 GB before the new build.", what: "shell.rm", target: "~/build", rule_ids: ["R-12"], safer: ["Move it to the bin instead"], detail: { kind: "command", text: "rm -rf ~/build" } },
  challenge: { scopes: ["once", "task"] },
};

interface Opts {
  approvals?: Obj[];
  questions?: Obj[];
  pin?: Obj;
  respond?: (p: Obj) => unknown;
}

function core(opts: Opts = {}) {
  const c = new FakeCore();
  let pin: Obj = { set: false, locked_until: 0, usable: true, approval_phones: [], ...opts.pin };
  c.handle("ping", () => ({ pong: true }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => ({ bots: BOTS }));
  c.handle("bots.standing", (p) => ({ bot_id: p.id, session_id: p.id === "exec" ? "s_exec" : `s_${String(p.id)}` }));
  c.handle("bots.panel", (p) => ({ bot: { id: p.id }, tasks: [] }));
  c.handle("jobs.list", () => ({ jobs: [] }));
  c.handle("approval.pending", () => ({ approvals: opts.approvals ?? [APPROVAL] }));
  c.handle("question.list", () => ({ questions: opts.questions ?? [] }));
  c.handle("phone.calls.list", () => ({ live: [] }));
  c.handle("agents.running", () => ({ agents: [] }));
  c.handle("ui.prefs.get", () => ({ boot: true, pins: [], rev: 1, detail: "simple" }));
  c.handle("ui.prefs.set", (p) => ({ ...p, rev: 2 }));
  c.handle("session.history", (p) => ({ events: [], session: { id: p.session_id, model: "big-model", brain: "api", state: "idle" }, last_seq: -1 }));
  c.handle("devices.overview", () => ({ devices: [] }));
  c.handle("mode.get_active", () => ({ mode: "normal" }));
  c.handle("schedule.list", () => ({ schedules: [] }));
  c.handle("checkin.list", () => ({ checkins: [] }));
  c.handle("onboarding.get", () => ({ done: true, objectives: {} }));
  c.handle("ui.manifest.get", () => ({ commands: [] }));
  c.handle("command.list", () => ({ commands: [] }));
  c.handle("skills.list", () => ({ skills: [] }));
  c.handle("plan.status", () => ({ active: false }));
  c.handle("approval.respond", (p) => (opts.respond ? opts.respond(p) : {}));
  c.handle("approval.status", (p) => ({ approval_id: p.approval_id, state: "allow" }));
  c.handle("recovery_pin.status", () => pin);
  c.handle("recovery_pin.set", () => {
    pin = { ...pin, set: true };
    return { set: true };
  });
  c.handle("question.answer", (p) => ({ answered: true, question_id: p.question_id }));
  return c;
}

function open(path: string, c = core()) {
  const link = new FakeLink(c, { outbox: memoryStore() });
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App link={link} history={history} />);
  return { c, link, history };
}

const card = (name = "Forge wants to") => screen.findByRole("article", { name });
const resolved = (c: FakeCore, extra: Obj = {}) => {
  act(() => { c.emit("approval.resolved", { approval_id: "ap_1", session_id: "s_forge", decision: "allow", by_device: "admin", ...extra }); });
};
const err = (code: string, message = code) => ({ error: { code, message } });

describe("approval cards in the chat (S06)", () => {
  it("shows a chat's live approval after its rows, in plain words", async () => {
    open("/team/forge");
    const log = await screen.findByRole("log", { name: "Chat with Forge" });
    const a = await card();
    expect(log.contains(a)).toBe(true);
    expect(a).toHaveTextContent("Delete the old build folder?");
    expect(a).toHaveTextContent("It frees 2 GB before the new build.");
    expect(a.textContent).not.toMatch(/ap_1|shell\.rm|R-12/);
  });

  it("shows an ask with no chat (session_id \"\") in the executive's chat", async () => {
    open("/team/exec", core({ approvals: [{ ...APPROVAL, approval_id: "ap_2", session_id: "", question: "Let Cindro work on its own?" }] }));
    const a = await card("Cindro wants to");
    expect(a).toHaveTextContent("Let Cindro work on its own?");
  });

  it("is never optimistic: Approve sends once and nothing changes until approval.resolved", async () => {
    const { c } = open("/team/forge");
    const a = await card();
    fireEvent.click(within(a).getByRole("radio", { name: "For this task" }));
    fireEvent.click(within(a).getByRole("button", { name: "Approve" }));
    await waitFor(() => { expect(c.seen("approval.respond")).toHaveLength(1); });
    expect(c.seen("approval.respond")[0]).toEqual({ session_id: "s_forge", approval_id: "ap_1", decision: "allow", scope: "task" });
    // Answered {} — still the same live card, no receipt yet.
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole("article", { name: "Forge wants to" })).toBeInTheDocument();
    expect(screen.queryByText(/Approved/)).toBeNull();
    resolved(c);
    await waitFor(() => { expect(screen.queryByRole("article", { name: "Forge wants to" })).toBeNull(); });
    expect(await screen.findByText(/^Approved for this task · \d/)).toBeInTheDocument();
  });

  it("Deny… with a note sends it, and the receipt says Denied", async () => {
    const { c } = open("/team/forge");
    const a = await card();
    fireEvent.click(within(a).getByRole("button", { name: "Deny…" }));
    fireEvent.change(within(a).getByRole("textbox", { name: "Tell Forge what to change" }), { target: { value: "Keep the logs" } });
    fireEvent.click(within(a).getByRole("button", { name: "Deny" }));
    await waitFor(() => { expect(c.seen("approval.respond")[0]).toEqual({ session_id: "s_forge", approval_id: "ap_1", decision: "deny", note: "Keep the logs" }); });
    resolved(c, { decision: "deny" });
    expect(await screen.findByText(/^Denied · \d/)).toBeInTheDocument();
  });

  it("forwarded_to_phone turns Approve into the Waiting for your phone pill and opens the sheet", async () => {
    const { history } = open("/team/forge", core({ respond: () => err("forwarded_to_phone"), pin: { usable: false, approval_phones: ["Pixel"] } }));
    const a = await card();
    fireEvent.click(within(a).getByRole("button", { name: "Approve" }));
    expect(await within(a).findByRole("status")).toHaveTextContent("Waiting for your phone");
    const sheet = await screen.findByRole("dialog", { name: "Confirm on your phone" });
    expect(sheet).toHaveTextContent("fingerprint");
    expect(within(sheet).queryByLabelText("Recovery PIN")).toBeNull();
    expect(history.location.search).toContain("approval=ap_1");
  });

  it("no_approver with a PIN set opens the sheet on the recovery PIN, sends it once and clears the field", async () => {
    let tries = 0;
    const { c } = open("/team/forge", core({ pin: { set: true }, respond: (p) => (p.recovery_pin === undefined ? err("no_approver", "no phone; a recovery PIN is set") : (tries++, {})) }));
    const a = await card();
    fireEvent.click(within(a).getByRole("button", { name: "Approve" }));
    const sheet = await screen.findByRole("dialog", { name: "Use recovery PIN" });
    const field = within(sheet).getByLabelText("Recovery PIN");
    await waitFor(() => { expect(document.activeElement).toBe(field); });
    fireEvent.change(field, { target: { value: "123456" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Approve" }));
    await waitFor(() => { expect(tries).toBe(1); });
    expect(c.seen("approval.respond").at(-1)).toEqual({ session_id: "s_forge", approval_id: "ap_1", decision: "allow", scope: "once", recovery_pin: "123456" });
    expect((field as HTMLInputElement).value).toBe("");
  });

  it("a wrong PIN says Wrong PIN; the third locks with the time from recovery_pin.status", async () => {
    let n = 0;
    // Always ahead of the clock: a fixed time today stops being a lock once the day passes it.
    const until = new Date(new Date().getFullYear() + 1, 11, 14, 11, 12).getTime();
    const c = core({
      pin: { set: true },
      respond: (p) => {
        if (p.recovery_pin === undefined) return err("no_approver");
        n += 1;
        return n < 3 ? err("bad_pin", "wrong recovery PIN") : err("locked_out", "too many tries");
      },
    });
    open("/team/forge", c);
    fireEvent.click(within(await card()).getByRole("button", { name: "Approve" }));
    const sheet = await screen.findByRole("dialog", { name: "Use recovery PIN" });
    const send = (pin: string) => {
      fireEvent.change(within(sheet).getByLabelText("Recovery PIN"), { target: { value: pin } });
      fireEvent.click(within(sheet).getByRole("button", { name: "Approve" }));
    };
    send("111111");
    expect(await within(sheet).findByText("Wrong PIN")).toBeInTheDocument();
    send("222222");
    await waitFor(() => { expect(n).toBe(2); });
    await waitFor(() => { expect(within(sheet).getByRole("button", { name: "Approve" })).toBeEnabled(); });
    c.handle("recovery_pin.status", () => ({ set: true, locked_until: until, usable: true, approval_phones: [] }));
    send("333333");
    expect(await within(sheet).findByText(/^Locked until 11:12/)).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "Approve" })).toBeDisabled();
  });

  it("no_approver with no PIN offers Set a recovery PIN in place, then approves with it", async () => {
    const c = core({ respond: (p) => (p.recovery_pin === undefined ? err("no_approver", "no phone and no recovery PIN") : {}) });
    open("/team/forge", c);
    fireEvent.click(within(await card()).getByRole("button", { name: "Approve" }));
    const sheet = await screen.findByRole("dialog", { name: "Set a recovery PIN" });
    fireEvent.change(within(sheet).getByLabelText("New recovery PIN"), { target: { value: "24680" } });
    fireEvent.change(within(sheet).getByLabelText("The same PIN again"), { target: { value: "24680" } });
    expect(within(sheet).getByRole("button", { name: "Save and approve" })).toBeDisabled();
    fireEvent.change(within(sheet).getByLabelText("New recovery PIN"), { target: { value: "246801" } });
    fireEvent.change(within(sheet).getByLabelText("The same PIN again"), { target: { value: "246800" } });
    expect(within(sheet).getByText("The PINs don't match")).toBeInTheDocument();
    fireEvent.change(within(sheet).getByLabelText("The same PIN again"), { target: { value: "246801" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Save and approve" }));
    await waitFor(() => { expect(c.seen("recovery_pin.set")[0]).toEqual({ pin: "246801" }); });
    await waitFor(() => { expect(c.seen("approval.respond").at(-1)).toMatchObject({ decision: "allow", recovery_pin: "246801" }); });
  });

  it("stale reads approval.status and collapses into Answered on another device", async () => {
    const { c } = open("/team/forge", core({ respond: () => err("stale", "approval already resolved: allow by admin") }));
    fireEvent.click(within(await card()).getByRole("button", { name: "Approve" }));
    await waitFor(() => { expect(c.seen("approval.status")[0]).toEqual({ approval_id: "ap_1" }); });
    expect(await screen.findByText("Answered on another device")).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Forge wants to" })).toBeNull();
  });

  it("answered elsewhere, withdrawn by policy and cancelled each get their own receipt", async () => {
    const { c } = open("/team/forge");
    await card();
    resolved(c, { by_device: "device:phone-1" });
    expect(await screen.findByText("Answered on another device")).toBeInTheDocument();
    act(() => {
      c.emit("approval.requested", { ...APPROVAL, approval_id: "ap_3", question: "Install the tool?" });
    });
    // The header's activity line says it too: look in the card.
    await screen.findByText("Install the tool?", { selector: "p" });
    act(() => { c.emit("approval.resolved", { approval_id: "ap_3", session_id: "s_forge", decision: "cancelled", by_device: "policy" }); });
    expect(await screen.findByText("Withdrawn · your rules changed")).toBeInTheDocument();
  });

  it("/y approves once and /n denies the newest live approval in this chat", async () => {
    const { c } = open("/team/forge");
    await card();
    const box = await screen.findByRole("combobox", { name: "Message Forge" });
    fireEvent.change(box, { target: { value: "/y" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => { expect(c.seen("approval.respond")[0]).toEqual({ session_id: "s_forge", approval_id: "ap_1", decision: "allow", scope: "once" }); });
    expect(c.seen("session.send")).toHaveLength(0);
  });
});

describe("ghost cards (S06)", () => {
  it("an action awaiting approval shows a ghost that fills in place when the approval arrives", async () => {
    const { c } = open("/team/forge", core({ approvals: [] }));
    await screen.findByRole("log", { name: "Chat with Forge" });
    act(() => {
      c.emit("action.updated", { action_id: "act_1", approval_id: "ap_9", session_id: "s_forge", bot_id: "forge", status: "awaiting_approval", label: "Delete the build folder", approval_required: true });
    });
    const ghost = await card();
    expect(ghost).toHaveAttribute("aria-busy", "true");
    expect(ghost).toHaveTextContent("Delete the build folder");
    act(() => { c.emit("approval.requested", { ...APPROVAL, approval_id: "ap_9" }); });
    await waitFor(() => { expect(screen.getByRole("article", { name: "Forge wants to" })).not.toHaveAttribute("aria-busy", "true"); });
    expect(screen.getAllByRole("article", { name: "Forge wants to" })).toHaveLength(1);
    expect(within(screen.getByRole("article", { name: "Forge wants to" })).getByRole("button", { name: "Approve" })).toBeInTheDocument();
  });

  it("an action that moves on with no approval collapses into Allowed by your rules", async () => {
    const { c } = open("/team/forge", core({ approvals: [] }));
    await screen.findByRole("log", { name: "Chat with Forge" });
    act(() => { c.emit("action.updated", { action_id: "act_2", approval_id: "ap_8", session_id: "s_forge", status: "awaiting_approval", label: "Open the browser" }); });
    await card();
    act(() => { c.emit("action.updated", { action_id: "act_2", approval_id: "ap_8", session_id: "s_forge", status: "executing", label: "Open the browser", decision_source: "policy" }); });
    expect(await screen.findByText("Allowed by your rules")).toBeInTheDocument();
  });

  it("a job needing input shows a ghost question that fills on question.asked", async () => {
    const { c } = open("/team/forge", core({ approvals: [] }));
    await screen.findByRole("log", { name: "Chat with Forge" });
    act(() => { c.emit("job.changed", { id: "job_7", session_id: "s_forge", state: "needs_input", title: "Tidy the downloads folder" }); });
    const ghost = await card("Forge asks");
    expect(ghost).toHaveAttribute("aria-busy", "true");
    expect(ghost).toHaveTextContent("From Forge's task: Tidy the downloads folder");
    act(() => { c.emit("question.asked", { question_id: "q-7", session_id: "s_forge", job_id: "job_7", question: "Which folder?", options: ["Downloads", "Desktop"], title: "Tidy the downloads folder" }); });
    await waitFor(() => { expect(screen.getByRole("article", { name: "Forge asks" })).not.toHaveAttribute("aria-busy", "true"); });
    expect(screen.getByRole("button", { name: "Desktop" })).toBeInTheDocument();
  });
});

describe("question cards (S06)", () => {
  const Q: Obj = { question_id: "q-1", session_id: "s_forge", job_id: "job_1", question: "Which folder?", options: ["Downloads", "Desktop"], title: "Tidy", created_at: 1 };

  it("replays on connect, answers once and waits for question.resolved", async () => {
    const { c } = open("/team/forge", core({ approvals: [], questions: [Q] }));
    const q = await card("Forge asks");
    fireEvent.click(within(q).getByRole("button", { name: "Desktop" }));
    await waitFor(() => { expect(c.seen("question.answer")[0]).toEqual({ question_id: "q-1", answer: "Desktop" }); });
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole("article", { name: "Forge asks" })).toBeInTheDocument();
    act(() => { c.emit("question.resolved", { question_id: "q-1", session_id: "s_forge", job_id: "job_1", reason: "answered" }); });
    expect(await screen.findByText("Answered · Desktop")).toBeInTheDocument();
  });

  it("the first answer wins: stale says Answered elsewhere", async () => {
    const c = core({ approvals: [], questions: [Q] });
    c.handle("question.answer", () => err("stale", "question already answered"));
    open("/team/forge", c);
    fireEvent.click(within(await card("Forge asks")).getByRole("button", { name: "Downloads" }));
    expect(await screen.findByText("Answered elsewhere")).toBeInTheDocument();
  });

  it("closes on question.resolved from another client without an answer here", async () => {
    const { c } = open("/team/forge", core({ approvals: [], questions: [Q] }));
    await card("Forge asks");
    act(() => { c.emit("question.resolved", { question_id: "q-1", session_id: "s_forge", reason: "answered" }); });
    expect(await screen.findByText("Answered elsewhere")).toBeInTheDocument();
  });
});
