/**
 * S06 approvals and questions through the real app and a FakeCore scripted like a live jarvisd
 * (PLAN S06 build notes, ControlServer.cpp): an allow without a PIN is refused (`no_approver`,
 * `forwarded_to_phone`), and a winning answer's `approval.resolved` comes *before* the reply.
 * Cards sit in the bot's chat, nothing is optimistic (the card changes only on Core's word),
 * every refusal has its one fix in place, and the first answer wins.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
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
const PIN = "123456";
const PHONE = { device_id: "dev_pixel", biometric: true, enrolled_at: 1 };

interface Opts {
  approvals?: Obj[];
  questions?: Obj[];
  pin?: Obj;
  history?: Record<string, Obj[]>;
  /** Replaces Core's approval.respond. */
  respond?: (p: Obj, c: FakeCore) => unknown;
}

const err = (code: string, message = code) => ({ error: { code, message } });

function core(opts: Opts = {}) {
  const c = new FakeCore();
  let pin: Obj = { set: false, locked_until: 0, usable: true, approval_phones: [], ...opts.pin };
  let pending = opts.approvals ?? [APPROVAL];
  c.handle("ping", () => ({ pong: true }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => ({ bots: BOTS }));
  c.handle("bots.standing", (p) => ({ bot_id: p.id, session_id: p.id === "exec" ? "s_exec" : `s_${String(p.id)}` }));
  c.handle("bots.panel", (p) => ({ bot: { id: p.id }, tasks: [] }));
  c.handle("jobs.list", () => ({ jobs: [] }));
  c.handle("approval.pending", () => ({ approvals: pending }));
  c.handle("question.list", () => ({ questions: opts.questions ?? [] }));
  c.handle("phone.calls.list", () => ({ live: [] }));
  c.handle("agents.running", () => ({ agents: [] }));
  c.handle("ui.prefs.get", () => ({ boot: true, pins: [], rev: 1, detail: "simple" }));
  c.handle("ui.prefs.set", (p) => ({ ...p, rev: 2 }));
  c.handle("session.history", (p) => {
    const events = opts.history?.[String(p.session_id)] ?? [];
    return { events, session: { id: p.session_id, model: "big-model", brain: "api", state: "idle" }, last_seq: (events.at(-1)?.seq as number | undefined) ?? -1 };
  });
  c.handle("session.send", (p) => ({ ok: true, request_id: p.request_id }));
  c.handle("devices.overview", () => ({ devices: [] }));
  c.handle("mode.get_active", () => ({ mode: "normal" }));
  c.handle("schedule.list", () => ({ schedules: [] }));
  c.handle("checkin.list", () => ({ checkins: [] }));
  c.handle("onboarding.get", () => ({ done: true, objectives: {} }));
  c.handle("ui.manifest.get", () => ({ commands: [] }));
  c.handle("command.list", () => ({ commands: [] }));
  c.handle("skills.list", () => ({ skills: [] }));
  c.handle("plan.status", () => ({ active: false }));
  // Core: an allow needs the phone's signature or (with no phone) the recovery PIN; a winning
  // answer is announced before the reply (announceApprovalResolved, then success).
  c.handle("approval.respond", (p) => {
    if (opts.respond) return opts.respond(p, c);
    if (p.decision === "allow" && p.recovery_pin === undefined) {
      if ((pin.approval_phones as unknown[]).length > 0) return err("forwarded_to_phone", "sent to your phone");
      return err("no_approver", pin.set ? "no phone has approval keys: approve with the recovery PIN, or enrol your phone" : "no phone has approval keys and no recovery PIN is set: set a recovery PIN in Settings or enrol your phone");
    }
    if (p.recovery_pin !== undefined && p.recovery_pin !== PIN) return err("bad_pin", "wrong recovery PIN");
    pending = pending.filter((a) => a.approval_id !== p.approval_id);
    c.emit("approval.resolved", { approval_id: p.approval_id, session_id: p.session_id, decision: p.decision, by_device: "admin" });
    return {};
  });
  c.handle("approval.status", (p) => ({ approval_id: p.approval_id, state: "allow" }));
  c.handle("recovery_pin.status", () => pin);
  c.handle("recovery_pin.set", () => {
    pin = { ...pin, set: true };
    return {};
  });
  c.handle("question.answer", (p) => {
    c.emit("question.resolved", { question_id: p.question_id, session_id: "s_forge", reason: "answered" });
    return { answered: true, question_id: p.question_id };
  });
  return c;
}

function open(path: string, c = core()) {
  const link = new FakeLink(c, { outbox: memoryStore() });
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App link={link} history={history} />);
  return { c, link, history };
}

const card = (name = "Forge needs your OK") => screen.findByRole("article", { name });
const resolved = (c: FakeCore, extra: Obj = {}) => {
  act(() => { c.emit("approval.resolved", { approval_id: "ap_1", session_id: "s_forge", decision: "allow", by_device: "admin", ...extra }); });
};
/** Hold-to-approve (BRIEF §4): press for the full 600 ms. */
async function hold(button: HTMLElement) {
  fireEvent.pointerDown(button);
  await act(async () => { await new Promise((r) => setTimeout(r, 650)); });
  fireEvent.pointerUp(button);
}
const approveIn = async (el: HTMLElement) => { await hold(within(el).getByRole("button", { name: "Approve" })); };
const pinSheet = async () => {
  const sheet = await screen.findByRole("dialog", { name: "Use recovery PIN" });
  return sheet;
};
const sendPin = (sheet: HTMLElement, pin: string) => {
  fireEvent.change(within(sheet).getByLabelText("Recovery PIN"), { target: { value: pin } });
  fireEvent.click(within(sheet).getByRole("button", { name: "Approve" }));
};
/** Every text the log ever showed, to catch a receipt that flickers. */
function watchTexts() {
  const seen = new Set<string>();
  const obs = new MutationObserver(() => { seen.add(document.body.textContent); });
  obs.observe(document.body, { subtree: true, childList: true, characterData: true });
  return { seen, stop: () => { obs.disconnect(); } };
}

describe("approval cards in the chat (S06)", () => {
  it("shows a chat's live approval after its rows, in plain words, with the bot's face", async () => {
    open("/team/forge");
    const log = await screen.findByRole("log", { name: "Chat with Forge" });
    const a = await card();
    expect(log.contains(a)).toBe(true);
    expect(a).toHaveTextContent("Delete the old build folder?");
    expect(a).toHaveTextContent("It frees 2 GB before the new build.");
    expect(a.textContent).not.toMatch(/ap_1|shell\.rm|R-12/);
    expect(a.querySelector('svg[data-bot-id="forge"]')).not.toBeNull();
  });

  it("the chat header says Waiting for your OK instead of repeating the card's question", async () => {
    open("/team/forge");
    await card();
    const head = screen.getByRole("heading", { name: "Forge", level: 1 }).parentElement;
    await waitFor(() => { expect(head).toHaveTextContent("Waiting for your OK"); });
    expect(head).not.toHaveTextContent("Delete the old build folder?");
  });

  it("shows an ask with no chat (session_id \"\") in the executive's chat", async () => {
    open("/team/exec", core({ approvals: [{ ...APPROVAL, approval_id: "ap_2", session_id: "", question: "Let Cindro work on its own?" }] }));
    const a = await card("Cindro needs your OK");
    expect(a).toHaveTextContent("Let Cindro work on its own?");
  });

  it("shows a worker's ask in its bot's chat with the task it comes from, and its receipt after (chat_session_id)", async () => {
    const worker = { ...APPROVAL, session_id: "s_worker", chat_session_id: "s_forge", job_id: "job_4", job_title: "Clean the build" };
    const { c } = open("/team/forge", core({ approvals: [worker] }));
    const a = await card();
    expect(a).toHaveTextContent("From Forge's task: Clean the build");
    fireEvent.click(within(a).getByRole("button", { name: "Deny…" }));
    fireEvent.click(within(a).getByRole("button", { name: "Deny" }));
    await waitFor(() => { expect(c.seen("approval.respond")[0]).toMatchObject({ session_id: "s_worker", decision: "deny" }); });
    expect(await screen.findByText(/^Denied · Delete the old build folder · \d/)).toBeInTheDocument();
  });

  it("is never optimistic: Core taking the answer shows Sent, and only approval.resolved makes the receipt", async () => {
    const c = core({
      pin: { set: true },
      // A PIN approve Core takes without announcing yet: the card must not claim the result.
      respond: (p) => (p.recovery_pin === undefined ? err("no_approver", "no phone has approval keys: approve with the recovery PIN, or enrol your phone") : {}),
    });
    open("/team/forge", c);
    const a = await card();
    fireEvent.click(within(a).getByRole("radio", { name: "For this task" }));
    await approveIn(a);
    sendPin(await pinSheet(), PIN);
    await waitFor(() => { expect(c.seen("approval.respond")).toHaveLength(2); });
    expect(c.seen("approval.respond")[1]).toEqual({ session_id: "s_forge", approval_id: "ap_1", decision: "allow", scope: "task", recovery_pin: PIN });
    // Answered {} and Core still lists it: the same live card, now saying Sent, no receipt yet.
    await waitFor(() => { expect(within(screen.getByRole("article", { name: "Forge needs your OK" })).getByText("Sent")).toBeInTheDocument(); });
    expect(screen.queryByText(/^Approved/)).toBeNull();
    resolved(c);
    await waitFor(() => { expect(screen.queryByRole("article", { name: "Forge needs your OK" })).toBeNull(); });
    expect(await screen.findByText(/^Approved for this task · Delete the old build folder · \d/)).toBeInTheDocument();
  });

  it("Approve needs the full hold: a short press sends nothing", async () => {
    const { c } = open("/team/forge");
    const button = within(await card()).getByRole("button", { name: "Approve" });
    fireEvent.pointerDown(button);
    await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
    fireEvent.pointerUp(button);
    await act(async () => { await new Promise((r) => setTimeout(r, 600)); });
    expect(c.seen("approval.respond")).toHaveLength(0);
  });

  it("Deny… with a note sends it; the receipt says Denied and never another device, though Core resolves before it replies", async () => {
    const { c } = open("/team/forge");
    const a = await card();
    const texts = watchTexts();
    fireEvent.click(within(a).getByRole("button", { name: "Deny…" }));
    const note = within(a).getByRole("textbox", { name: "Tell Forge what to change" });
    expect(document.activeElement).toBe(note);
    fireEvent.change(note, { target: { value: "Keep the logs" } });
    fireEvent.click(within(a).getByRole("button", { name: "Deny" }));
    await waitFor(() => { expect(c.seen("approval.respond")[0]).toEqual({ session_id: "s_forge", approval_id: "ap_1", decision: "deny", note: "Keep the logs" }); });
    expect(await screen.findByText(/^Denied · Delete the old build folder · \d/)).toBeInTheDocument();
    texts.stop();
    expect([...texts.seen].some((t) => t.includes("Answered on another device"))).toBe(false);
  });

  it("Keep it closes the note and gives focus back to Deny…; over the limit says by how much", async () => {
    open("/team/forge");
    const a = await card();
    fireEvent.click(within(a).getByRole("button", { name: "Deny…" }));
    fireEvent.change(within(a).getByRole("textbox", { name: "Tell Forge what to change" }), { target: { value: "x".repeat(8040) } });
    expect(within(a).getByText("40 over the limit")).toBeInTheDocument();
    fireEvent.click(within(a).getByRole("button", { name: "Keep it" }));
    expect(document.activeElement).toBe(within(a).getByRole("button", { name: "Deny…" }));
  });

  it("forwarded_to_phone turns Approve into the Waiting for your phone pill, opens the sheet, and the phone's yes reads on your phone", async () => {
    const { c, history } = open("/team/forge", core({ pin: { usable: false, approval_phones: [PHONE] } }));
    const a = await card();
    expect(await within(a).findByText("Your phone will ask for your fingerprint")).toBeInTheDocument();
    await approveIn(a);
    expect(await within(a).findByRole("status")).toHaveTextContent("Waiting for your phone");
    const sheet = await screen.findByRole("dialog", { name: "Confirm on your phone" });
    expect(sheet).toHaveTextContent("fingerprint");
    expect(within(sheet).queryByLabelText("Recovery PIN")).toBeNull();
    expect(history.location.search).toContain("approval=ap_1");
    // Nothing to type: focus goes to Close.
    await waitFor(() => { expect(document.activeElement).toBe(within(sheet).getByRole("button", { name: "Close" })); });
    resolved(c, { by_device: "device:dev_pixel" });
    expect(await screen.findByText(/^Approved once · on your phone · Delete the old build folder · \d/)).toBeInTheDocument();
  });

  it("no_approver with a PIN set opens the sheet on the recovery PIN, sends it once as a secure call and clears the field", async () => {
    const { c, link } = open("/team/forge", core({ pin: { set: true } }));
    const calls = vi.spyOn(link, "callRaw");
    await approveIn(await card());
    const sheet = await pinSheet();
    const field = within(sheet).getByLabelText("Recovery PIN");
    await waitFor(() => { expect(document.activeElement).toBe(field); });
    sendPin(sheet, PIN);
    await waitFor(() => { expect(c.seen("approval.respond")).toHaveLength(2); });
    expect(c.seen("approval.respond").at(-1)).toEqual({ session_id: "s_forge", approval_id: "ap_1", decision: "allow", scope: "once", recovery_pin: PIN });
    expect((field as HTMLInputElement).value).toBe("");
    const withPin = calls.mock.calls.find(([m, p]) => m === "approval.respond" && (p as Obj).recovery_pin !== undefined);
    expect(withPin?.[2]).toMatchObject({ secure: true });
    expect(await screen.findByText(/^Approved once · Delete the old build folder · \d/)).toBeInTheDocument();
  });

  it("a wrong PIN says Wrong PIN and puts focus back in the field; the third locks it, offering Deny instead of a dead end", async () => {
    let n = 0;
    // Always in the future: a fixed clock time goes stale once the day passes it.
    const until = Date.now() + 30 * 60_000;
    const c = core({
      pin: { set: true },
      respond: (p) => {
        if (p.recovery_pin === undefined) return err("no_approver", "no phone has approval keys: approve with the recovery PIN, or enrol your phone");
        n += 1;
        return n < 3 ? err("bad_pin", "wrong recovery PIN") : err("locked_out", "too many tries");
      },
    });
    open("/team/forge", c);
    await approveIn(await card());
    const sheet = await pinSheet();
    sendPin(sheet, "111111");
    expect(await within(sheet).findByText("Wrong PIN")).toBeInTheDocument();
    const field = within(sheet).getByLabelText("Recovery PIN");
    await waitFor(() => { expect(document.activeElement).toBe(field); });
    expect(field).toHaveAttribute("aria-invalid", "true");
    sendPin(sheet, "222222");
    await waitFor(() => { expect(n).toBe(2); });
    await waitFor(() => { expect(within(sheet).getByRole("button", { name: "Approve" })).toBeEnabled(); });
    c.handle("recovery_pin.status", () => ({ set: true, locked_until: until, usable: true, approval_phones: [] }));
    sendPin(sheet, "333333");
    expect(await within(sheet).findByText(`Locked until ${new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(until)}`)).toBeInTheDocument();
    expect(within(sheet).queryByLabelText("Recovery PIN")).toBeNull();
    expect(within(sheet).queryByRole("button", { name: "Approve" })).toBeNull();
    fireEvent.click(within(sheet).getByRole("button", { name: "Deny" }));
    await waitFor(() => { expect(c.seen("approval.respond").at(-1)).toMatchObject({ decision: "deny" }); });
  });

  it("no_approver with no PIN offers Set a recovery PIN in place (labelled fields), saves it securely, then approves with it", async () => {
    const { c, link } = open("/team/forge");
    const calls = vi.spyOn(link, "callRaw");
    await approveIn(await card());
    const sheet = await screen.findByRole("dialog", { name: "Set a recovery PIN" });
    expect(within(sheet).getByText("New recovery PIN")).toBeVisible();
    fireEvent.change(within(sheet).getByLabelText("New recovery PIN"), { target: { value: "24680" } });
    fireEvent.change(within(sheet).getByLabelText("The same PIN again"), { target: { value: "24680" } });
    expect(within(sheet).getByRole("button", { name: "Save and approve" })).toBeDisabled();
    fireEvent.change(within(sheet).getByLabelText("New recovery PIN"), { target: { value: "123456" } });
    fireEvent.change(within(sheet).getByLabelText("The same PIN again"), { target: { value: "123450" } });
    expect(within(sheet).getByText("The PINs don't match")).toBeInTheDocument();
    fireEvent.change(within(sheet).getByLabelText("The same PIN again"), { target: { value: PIN } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Save and approve" }));
    await waitFor(() => { expect(c.seen("recovery_pin.set")[0]).toEqual({ pin: PIN }); });
    await waitFor(() => { expect(c.seen("approval.respond").at(-1)).toMatchObject({ decision: "allow", recovery_pin: PIN }); });
    expect(calls.mock.calls.find(([m]) => m === "recovery_pin.set")?.[2]).toMatchObject({ secure: true });
  });

  it("Set a recovery PIN that Core holds for its own approval (X5) says so and doesn't approve with it", async () => {
    const c = core();
    c.handle("recovery_pin.set", () => ({ needs_approval: true, pending_approval: true, applied: false, state: "awaiting_authorization", approval_id: "ask-sec" }));
    open("/team/forge", c);
    await approveIn(await card());
    const sheet = await screen.findByRole("dialog", { name: "Set a recovery PIN" });
    fireEvent.change(within(sheet).getByLabelText("New recovery PIN"), { target: { value: PIN } });
    fireEvent.change(within(sheet).getByLabelText("The same PIN again"), { target: { value: PIN } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Save and approve" }));
    expect(await within(sheet).findByText(/Saving a new PIN needs your OK first/)).toBeInTheDocument();
    expect(c.seen("approval.respond").filter((p) => p.recovery_pin !== undefined)).toHaveLength(0);
  });

  it("independent_authorization_required from Set a recovery PIN says why and offers Pair a phone, never a silent stop", async () => {
    const c = core();
    c.handle("recovery_pin.set", () => err("independent_authorization_required", "This installation previously exposed host control and has no independent approver."));
    const { history } = open("/team/forge", c);
    await approveIn(await card());
    const sheet = await screen.findByRole("dialog", { name: "Set a recovery PIN" });
    fireEvent.change(within(sheet).getByLabelText("New recovery PIN"), { target: { value: PIN } });
    fireEvent.change(within(sheet).getByLabelText("The same PIN again"), { target: { value: PIN } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Save and approve" }));
    expect(await within(sheet).findByRole("alert")).toHaveTextContent("Pair your phone");
    await waitFor(() => { expect(document.activeElement).toBe(within(sheet).getByLabelText("New recovery PIN")); });
    fireEvent.click(within(sheet).getByRole("button", { name: "Pair a phone" }));
    await waitFor(() => { expect(history.location.search).toContain("sheet=connected"); });
  });

  it("a PIN Core already has (bad_request on set) moves to Use recovery PIN", async () => {
    const c = core({ respond: (p) => (p.recovery_pin === undefined ? err("no_approver", "no phone has approval keys and no recovery PIN is set") : {}) });
    let set = false;
    c.handle("recovery_pin.status", () => ({ set, locked_until: 0, usable: true, approval_phones: [] }));
    c.handle("recovery_pin.set", () => { set = true; return err("bad_request", "the current recovery PIN is required to change it"); });
    open("/team/forge", c);
    await approveIn(await card());
    const sheet = await screen.findByRole("dialog", { name: "Set a recovery PIN" });
    fireEvent.change(within(sheet).getByLabelText("New recovery PIN"), { target: { value: PIN } });
    fireEvent.change(within(sheet).getByLabelText("The same PIN again"), { target: { value: PIN } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Save and approve" }));
    const again = await screen.findByRole("dialog", { name: "Use recovery PIN" });
    expect(again).toHaveTextContent("You already have a recovery PIN");
  });

  it("stale on a deny reads approval.status and collapses into Answered on another device", async () => {
    const c = core({ respond: () => err("stale", "approval already resolved: allow by admin") });
    open("/team/forge", c);
    const a = await card();
    fireEvent.click(within(a).getByRole("button", { name: "Deny…" }));
    fireEvent.click(within(a).getByRole("button", { name: "Deny" }));
    await waitFor(() => { expect(c.seen("approval.status")[0]).toEqual({ approval_id: "ap_1" }); });
    expect(await screen.findByText(/^Answered on another device/)).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Forge needs your OK" })).toBeNull();
  });

  it("stale while Core still holds it pending says the request changed, with Check again", async () => {
    const c = core({ respond: () => err("stale", "The task or Proxmox policy changed") });
    c.handle("approval.status", (p) => ({ approval_id: p.approval_id, state: "pending" }));
    open("/team/forge", c);
    const a = await card();
    fireEvent.click(within(a).getByRole("button", { name: "Deny…" }));
    fireEvent.click(within(a).getByRole("button", { name: "Deny" }));
    expect(await within(a).findByRole("alert")).toHaveTextContent("The request changed since it was asked.");
    expect(within(a).getByRole("button", { name: "Check again" })).toBeInTheDocument();
  });

  it("no_session: Core no longer lists it, so the card leaves and says so (approval.status unknown is not an answer)", async () => {
    const c = core({ respond: () => err("no_session", "no pending approval matches this id/session") });
    c.handle("approval.status", (p) => ({ approval_id: p.approval_id, state: "unknown" }));
    open("/team/forge", c);
    const a = await card();
    c.handle("approval.pending", () => ({ approvals: [] }));
    fireEvent.click(within(a).getByRole("button", { name: "Deny…" }));
    fireEvent.click(within(a).getByRole("button", { name: "Deny" }));
    expect(await screen.findByText("That request is no longer waiting")).toBeInTheDocument();
    await waitFor(() => { expect(screen.queryByRole("article", { name: "Forge needs your OK" })).toBeNull(); });
  });

  it("grant_unavailable says it can only be approved once and offers Approve once", async () => {
    const c = core({ respond: (p) => (p.scope === "task" ? err("grant_unavailable", "This approval has no exact bot, target or task scope. Choose Allow once.") : err("no_approver", "no phone has approval keys and no recovery PIN is set")) });
    open("/team/forge", c);
    const a = await card();
    fireEvent.click(within(a).getByRole("radio", { name: "For this task" }));
    await approveIn(a);
    expect(await within(a).findByRole("alert")).toHaveTextContent("This one can only be approved once.");
    fireEvent.click(within(a).getByRole("button", { name: "Approve once" }));
    await waitFor(() => { expect(c.seen("approval.respond").at(-1)).toMatchObject({ decision: "allow", scope: "once" }); });
  });

  it("emergency_stopped says Cindro is stopped, with Try again", async () => {
    const c = core({ respond: () => err("emergency_stopped", "Resume Cindro before approving an action.") });
    open("/team/forge", c);
    const a = await card();
    await approveIn(a);
    expect(await within(a).findByRole("alert")).toHaveTextContent("Cindro is stopped");
    fireEvent.click(within(a).getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(c.seen("approval.respond")).toHaveLength(2); });
  });

  it("a kind Core settles without approval.resolved (takeover, inject, brain) leaves once Core stops listing it", async () => {
    const c = core({ respond: (_p, core) => { core.handle("approval.pending", () => ({ approvals: [] })); return {}; } });
    open("/team/forge", c);
    const a = await card();
    fireEvent.click(within(a).getByRole("button", { name: "Deny…" }));
    fireEvent.click(within(a).getByRole("button", { name: "Deny" }));
    expect(await screen.findByText(/^Denied · Delete the old build folder · \d/)).toBeInTheDocument();
  });

  it("an approval that didn't apply says so, with Core's error and a fix", async () => {
    const { c } = open("/team/forge");
    await card();
    resolved(c, { apply_error: "the workspace is gone", by_device: "device:dev_pixel" });
    expect(await screen.findByText(/^Approved, but it didn't apply · Delete the old build folder/)).toBeInTheDocument();
    expect(screen.getByText(/the workspace is gone/)).toBeInTheDocument();
    expect(screen.getByText("Ask Forge to try it again.")).toBeInTheDocument();
  });

  it("answered elsewhere, withdrawn by policy and cancelled each get their own receipt", async () => {
    const { c } = open("/team/forge");
    await card();
    resolved(c, { by_device: "device:phone-1" });
    expect(await screen.findByText(/^Answered on another device · Delete the old build folder/)).toBeInTheDocument();
    act(() => { c.emit("approval.requested", { ...APPROVAL, approval_id: "ap_3", question: "Install the tool?" }); });
    // The header's activity line says it too: look in the card.
    await screen.findByText("Install the tool?", { selector: "p" });
    act(() => { c.emit("approval.resolved", { approval_id: "ap_3", session_id: "s_forge", decision: "cancelled", by_device: "policy" }); });
    expect(await screen.findByText("Withdrawn · your rules changed · Install the tool")).toBeInTheDocument();
    act(() => { c.emit("approval.requested", { ...APPROVAL, approval_id: "ap_4", question: "Open the browser?" }); });
    await screen.findByText("Open the browser?", { selector: "p" });
    act(() => { c.emit("approval.resolved", { approval_id: "ap_4", session_id: "s_forge", decision: "cancelled", by_device: "admin" }); });
    expect(await screen.findByText("Cancelled · Open the browser")).toBeInTheDocument();
  });

  it("the sheet shows how long the ask still waits: a ring that empties, and the minutes in words", async () => {
    open("/team/forge", core({ pin: { set: true } }));
    await approveIn(await card());
    const sheet = await pinSheet();
    const timer = within(sheet).getByRole("timer");
    expect(timer).toHaveTextContent(/^Runs out in (59|60) min$/);
    const ring = timer.querySelector("svg circle[data-left]");
    expect(Number(ring?.getAttribute("data-left"))).toBeGreaterThan(0.95);
  });

  it("a card and its receipt are separate motion stages in one slot: the card folds, the receipt lands", async () => {
    const { c } = open("/team/forge");
    const a = await card();
    expect(a.closest("[data-stage]")).toHaveAttribute("data-stage", "live");
    resolved(c, { by_device: "device:phone-1" });
    const receipt = await screen.findByText(/^Answered on another device/);
    expect(receipt.closest("[data-stage]")).toHaveAttribute("data-stage", "receipt");
  });

  it("Back closes the sheet", async () => {
    const { history } = open("/team/forge", core({ pin: { set: true } }));
    await approveIn(await card());
    await pinSheet();
    act(() => { history.back(); });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Use recovery PIN" })).toBeNull(); });
  });
});

describe("/y and /n (S06)", () => {
  const box = () => screen.findByRole("combobox", { name: "Message Forge" });
  const type = (el: HTMLElement, text: string) => {
    fireEvent.change(el, { target: { value: text } });
    fireEvent.keyDown(el, { key: "Enter" });
  };

  it("are in the / menu's Commands while the chat has a live approval", async () => {
    open("/team/forge");
    await card();
    fireEvent.change(await box(), { target: { value: "/" } });
    const menu = await screen.findByRole("listbox", { name: "Commands" });
    expect(within(menu).getByRole("option", { name: /\/y/ })).toBeInTheDocument();
    expect(within(menu).getByRole("option", { name: /\/n/ })).toBeInTheDocument();
  });

  it("/y approves the newest live approval with the first scope Core offers, once, however often it is sent", async () => {
    const { c } = open("/team/forge", core({ approvals: [{ ...APPROVAL, challenge: { scopes: ["task", "standing"] } }], respond: () => ({ error: { code: "no_approver", message: "no phone has approval keys and no recovery PIN is set" } }) }));
    c.handle("approval.respond", () => c.defer());
    await card();
    const el = await box();
    type(el, "/y");
    type(el, "/y");
    await waitFor(() => { expect(c.seen("approval.respond")).toHaveLength(1); });
    expect(c.seen("approval.respond")[0]).toEqual({ session_id: "s_forge", approval_id: "ap_1", decision: "allow", scope: "task" });
    expect(c.seen("session.send")).toHaveLength(0);
  });

  it("/n denies the newest live approval", async () => {
    const { c } = open("/team/forge");
    await card();
    type(await box(), "/n");
    await waitFor(() => { expect(c.seen("approval.respond")[0]).toEqual({ session_id: "s_forge", approval_id: "ap_1", decision: "deny" }); });
    expect(await screen.findByText(/^Denied · /)).toBeInTheDocument();
  });

  it("/y with nothing waiting says so and never goes to the bot as a message", async () => {
    const { c } = open("/team/forge", core({ approvals: [] }));
    type(await box(), "/y");
    expect(await screen.findByText("Nothing is waiting for your OK here")).toBeInTheDocument();
    expect(c.seen("session.send")).toHaveLength(0);
  });
});

describe("transcript cards go through the registry (S06)", () => {
  const row = (seq: number, ev: Obj) => ({ seq, ts: 1_000 + seq, ev });

  it("a card kind this app doesn't know says so in plain words", async () => {
    open("/team/forge", core({ approvals: [], history: { s_forge: [row(0, { kind: "chat_card", card_id: "k1", card_type: "hologram", title: "Weather" })] } }));
    expect(await screen.findByText("Forge sent something this app can't show yet")).toBeInTheDocument();
  });

  it("an approval's transcript card and its live approval make one card, in the row's place", async () => {
    const history = { s_forge: [
      row(0, { kind: "message", role: "user", text: "clean up" }),
      row(1, { kind: "chat_card", card_id: "ap_1", card_type: "approval", card: { title: "you wants to shell rm", why: "It frees 2 GB before the new build.", risk: "medium" } }),
      row(2, { kind: "message", role: "assistant", text: "Waiting for your OK." }),
    ] };
    open("/team/forge", core({ history }));
    const a = await card();
    expect(screen.getAllByRole("article", { name: "Forge needs your OK" })).toHaveLength(1);
    expect(screen.queryByText(/approval/)).toBeNull();
    // It sits where Core wrote it: before the later message.
    const later = await screen.findByText("Waiting for your OK.");
    expect(a.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("an old approval's transcript card with nothing live says the bot asked, in plain words", async () => {
    const history = { s_forge: [row(0, { kind: "chat_card", card_id: "ask-old", card_type: "approval", card: { title: "you wants to x", why: "It frees 2 GB." } })] };
    open("/team/forge", core({ approvals: [], history }));
    expect(await screen.findByText("Forge asked for your OK")).toBeInTheDocument();
    expect(screen.queryByText(/you wants to/)).toBeNull();
  });
});

describe("where cards sit in the thread (S06)", () => {
  const row = (seq: number, ev: Obj) => ({ seq, ts: 1_000 + seq, ev });

  it("a card stays where it came, in time order: later messages go after it, not before", async () => {
    const history = { s_forge: [row(0, { kind: "message", role: "user", text: "clean up" })] };
    const { c } = open("/team/forge", core({ approvals: [], history }));
    await screen.findByText("clean up");
    act(() => { c.emit("approval.requested", APPROVAL); });
    const a = await card();
    act(() => { c.emit("session.event", { session_id: "s_forge", seq: 1, ts: 2_000, ev: { kind: "message", role: "assistant", text: "Still tidying meanwhile." } }); });
    const later = await screen.findByText("Still tidying meanwhile.");
    expect(a.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("clean up").compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("a new card arriving while you read further up says so with Needs your OK ↓, which brings it into view", async () => {
    const { c } = open("/team/forge", core({ approvals: [] }));
    const log = await screen.findByRole("log", { name: "Chat with Forge" });
    Object.defineProperty(log, "scrollHeight", { configurable: true, value: 5_000 });
    Object.defineProperty(log, "clientHeight", { configurable: true, value: 500 });
    log.scrollTop = 0;
    fireEvent.scroll(log);
    act(() => { c.emit("approval.requested", APPROVAL); });
    const pointer = await screen.findByRole("button", { name: "Needs your OK ↓" });
    fireEvent.click(pointer);
    await waitFor(() => { expect(screen.queryByRole("button", { name: "Needs your OK ↓" })).toBeNull(); });
    expect(await card()).toBeInTheDocument();
  });

  it("no pointer while you are at the end: the thread follows the new card itself", async () => {
    const { c } = open("/team/forge", core({ approvals: [] }));
    await screen.findByRole("log", { name: "Chat with Forge" });
    act(() => { c.emit("approval.requested", APPROVAL); });
    await card();
    expect(screen.queryByRole("button", { name: "Needs your OK ↓" })).toBeNull();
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
    expect(ghost).toHaveTextContent("Checking if this needs your OK…");
    act(() => { c.emit("approval.requested", { ...APPROVAL, approval_id: "ap_9" }); });
    await waitFor(() => { expect(screen.getByRole("article", { name: "Forge needs your OK" })).not.toHaveAttribute("aria-busy", "true"); });
    expect(screen.getAllByRole("article", { name: "Forge needs your OK" })).toHaveLength(1);
    expect(within(screen.getByRole("article", { name: "Forge needs your OK" })).getByRole("button", { name: "Approve" })).toBeInTheDocument();
  });

  it("an action your rules allowed collapses into Allowed by your rules", async () => {
    const { c } = open("/team/forge", core({ approvals: [] }));
    await screen.findByRole("log", { name: "Chat with Forge" });
    act(() => { c.emit("action.updated", { action_id: "act_2", approval_id: "ap_8", session_id: "s_forge", status: "awaiting_approval", label: "Open the browser" }); });
    await card();
    act(() => { c.emit("action.updated", { action_id: "act_2", approval_id: "ap_8", session_id: "s_forge", status: "executing", label: "Open the browser", decision_source: "standing_grant" }); });
    expect(await screen.findByText("Allowed by your rules")).toBeInTheDocument();
  });

  it("a job needing input shows a ghost question that fills on question.asked", async () => {
    const { c } = open("/team/forge", core({ approvals: [] }));
    await screen.findByRole("log", { name: "Chat with Forge" });
    act(() => { c.emit("job.changed", { id: "job_7", session_id: "s_forge", state: "needs_input", title: "Tidy the downloads folder" }); });
    const ghost = await card("Forge asks");
    expect(ghost).toHaveAttribute("aria-busy", "true");
    expect(ghost).toHaveTextContent("From Forge's task: Tidy the downloads folder");
    expect(ghost).toHaveTextContent("Getting the question ready…");
    act(() => { c.emit("question.asked", { question_id: "q-7", session_id: "s_forge", job_id: "job_7", question: "Which folder?", options: ["Downloads", "Desktop"], title: "Tidy the downloads folder" }); });
    await waitFor(() => { expect(screen.getByRole("article", { name: "Forge asks" })).not.toHaveAttribute("aria-busy", "true"); });
    expect(screen.getByRole("button", { name: "Desktop" })).toBeInTheDocument();
  });

  it("a job waiting on its worker's approval shows the approval and no ghost question", async () => {
    const { c } = open("/team/forge", core({ approvals: [] }));
    await screen.findByRole("log", { name: "Chat with Forge" });
    act(() => {
      c.emit("approval.requested", { ...APPROVAL, approval_id: "ap_w", session_id: "s_worker", chat_session_id: "s_forge", job_id: "job_8", job_title: "Clean" });
      c.emit("job.changed", { id: "job_8", session_id: "s_forge", state: "needs_input", title: "Clean", waiting_for_approval: { approval_id: "ap_w" } });
    });
    await card();
    expect(screen.queryByRole("article", { name: "Forge asks" })).toBeNull();
  });
});

describe("question cards (S06)", () => {
  const Q: Obj = { question_id: "q-1", session_id: "s_forge", job_id: "job_1", question: "Which folder?", options: ["Downloads", "Desktop"], title: "Tidy", created_at: 1 };

  it("replays on connect, answers once and waits for question.resolved", async () => {
    const c = core({ approvals: [], questions: [Q] });
    c.handle("question.answer", (p) => ({ answered: true, question_id: p.question_id }));
    open("/team/forge", c);
    const q = await card("Forge asks");
    fireEvent.click(within(q).getByRole("button", { name: "Desktop" }));
    await waitFor(() => { expect(c.seen("question.answer")[0]).toEqual({ question_id: "q-1", answer: "Desktop" }); });
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole("article", { name: "Forge asks" })).toBeInTheDocument();
    act(() => { c.emit("question.resolved", { question_id: "q-1", session_id: "s_forge", job_id: "job_1", reason: "answered" }); });
    expect(await screen.findByText("Answered · Desktop")).toBeInTheDocument();
  });

  it("reads Answered · <answer> straight away when Core closes it before it replies", async () => {
    const { c } = open("/team/forge", core({ approvals: [], questions: [Q] }));
    const texts = watchTexts();
    fireEvent.click(within(await card("Forge asks")).getByRole("button", { name: "Downloads" }));
    expect(await screen.findByText("Answered · Downloads")).toBeInTheDocument();
    texts.stop();
    expect(c.seen("question.answer")).toHaveLength(1);
    expect([...texts.seen].some((t) => t.includes("Answered elsewhere"))).toBe(false);
  });

  it("the first answer wins: stale says Answered elsewhere once Core says it was answered", async () => {
    const c = core({ approvals: [], questions: [Q] });
    c.handle("question.answer", () => {
      // Another client's answer got there first: Core closed it and no longer lists it.
      c.handle("question.list", () => ({ questions: [] }));
      c.emit("question.resolved", { question_id: "q-1", session_id: "s_forge", job_id: "job_1", reason: "answered" });
      return err("stale", "question already answered");
    });
    open("/team/forge", c);
    fireEvent.click(within(await card("Forge asks")).getByRole("button", { name: "Downloads" }));
    expect(await screen.findByText("Answered elsewhere")).toBeInTheDocument();
  });

  it("closes on question.resolved from another client without an answer here", async () => {
    const { c } = open("/team/forge", core({ approvals: [], questions: [Q] }));
    await card("Forge asks");
    act(() => { c.emit("question.resolved", { question_id: "q-1", session_id: "s_forge", job_id: "job_1", reason: "answered" }); });
    expect(await screen.findByText("Answered elsewhere")).toBeInTheDocument();
  });

  it("a talker's question answered by typing in the chat reads Answered with your words, not elsewhere", async () => {
    const talker = { question_id: "q-t", session_id: "s_forge", question: "Which folder?", options: [], created_at: 1 };
    const c = core({ approvals: [], questions: [talker] });
    // Core: typing in the chat closes the talker's open question (queueTalkerUserMessage).
    c.handle("session.send", (p) => {
      c.emit("question.resolved", { question_id: "q-t", session_id: "s_forge", reason: "answered" });
      return { ok: true, request_id: p.request_id };
    });
    open("/team/forge", c);
    await card("Forge asks");
    const el = await screen.findByRole("combobox", { name: "Message Forge" });
    fireEvent.change(el, { target: { value: "the Music folder" } });
    fireEvent.keyDown(el, { key: "Enter" });
    expect(await screen.findByText("Answered · the Music folder")).toBeInTheDocument();
    expect(screen.queryByText("Answered elsewhere")).toBeNull();
  });
});
