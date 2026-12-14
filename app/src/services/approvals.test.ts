/**
 * S06 review fixes: which cards a chat shows (pure `chatCards`) and the receipt words, from
 * Core's real shapes (approvalChatLink, announceJob's waiting_for_approval, closeQuestions).
 */
import { describe, expect, it } from "vitest";
import { approvalReceipt } from "../cards/approvalWords";
import type { Action, Answered, Approval, Job, Question, Resolved } from "../store/ingest";
import { chatCards, type ChatCard } from "./approvals";

const NOW = 1_000_000;
const forge = { sid: "s_forge", botId: "forge", isExec: false };
const none = { approvals: {}, resolved: {}, questions: {}, answered: {}, actions: {}, jobs: {}, mine: {}, answers: {}, typed: {}, lost: {}, now: NOW };
type Inputs = Parameters<typeof chatCards>[1];
const cards = (over: Partial<Inputs>, scope = forge): ChatCard[] => chatCards(scope, { ...none, ...over });
const kinds = (cs: ChatCard[]) => cs.map((c) => c.kind);

const approval = (over: Partial<Approval> = {}): Approval => ({ approval_id: "ap_1", session_id: "s_forge", question: "Delete the old build folder?", seenAt: NOW - 10, ...over });
const resolved = (over: Partial<Resolved> = {}): Resolved => ({ approval_id: "ap_1", session_id: "s_forge", question: "Delete the old build folder?", decision: "allow", by: "admin", at: NOW, seenAt: NOW - 10, ...over });
const job = (over: Partial<Job> = {}): Job => ({ id: "job_7", session_id: "s_forge", title: "Tidy", state: "needs_input", status: "", active: true, seenAt: NOW, since: NOW - 5, ...over });
const question = (over: Partial<Question> = {}): Question => ({ question_id: "q-1", session_id: "s_forge", question: "Which folder?", options: [], seenAt: NOW - 5, ...over });
const answered = (over: Partial<Answered> = {}): Answered => ({ question_id: "q-1", session_id: "s_forge", question: "Which folder?", reason: "answered", at: NOW, seenAt: NOW - 5, ...over });
const action = (over: Partial<Action> = {}): Action => ({ action_id: "act_1", approval_id: "ap_9", session_id: "s_forge", status: "awaiting_approval", seenAt: NOW - 10, firstSeen: NOW - 10, wasAwaiting: true, ...over });

describe("chatCards: a worker's or subagent's ask (Core's chat_session_id)", () => {
  it("shows in the bot's chat, and so does its receipt, with no card.bot_id", () => {
    const worker = approval({ session_id: "s_worker", chat_session_id: "s_forge", job_id: "job_4", job_title: "Clean the build" });
    expect(kinds(cards({ approvals: { ap_1: worker } }))).toEqual(["approval"]);
    const done = resolved({ session_id: "s_worker", chat_session_id: "s_forge" });
    expect(kinds(cards({ resolved: { ap_1: done }, mine: { ap_1: { decision: "allow", scope: "once" } } }))).toEqual(["approval-receipt"]);
    // A receipt keeps the PolicyEngine bot too.
    expect(kinds(cards({ resolved: { ap_1: resolved({ session_id: "s_worker", bot_id: "forge" }) } }))).toEqual(["approval-receipt"]);
  });
});

describe("chatCards: ghost questions", () => {
  it("a job waiting on its worker's approval shows no ghost question (announceJob's waiting_for_approval)", () => {
    expect(kinds(cards({ jobs: { job_7: job({ waiting_for_approval: { approval_id: "ap_2" } }) } }))).toEqual([]);
    const live = approval({ approval_id: "ap_2", session_id: "s_worker", chat_session_id: "s_forge", job_id: "job_7" });
    expect(kinds(cards({ jobs: { job_7: job() }, approvals: { ap_2: live } }))).toEqual(["approval"]);
  });

  it("a job asked and answered before still gets a ghost when it needs input again", () => {
    const old = answered({ question_id: "q-0", job_id: "job_7", question: "" });
    expect(kinds(cards({ jobs: { job_7: job() }, answered: { "q-0": old } }))).toEqual(["ghost-question"]);
  });
});

describe("chatCards: keys", () => {
  it("are unique when a job asks again after an answer here, and a job's card fills in place from ghost to question to receipt", () => {
    const ghost = cards({ jobs: { job_7: job() } });
    const live = cards({ jobs: { job_7: job() }, questions: { "q-1": question({ job_id: "job_7" }) } });
    expect(live.map((c) => c.key)).toEqual(ghost.map((c) => c.key));
    const after = cards({ answered: { "q-1": answered({ job_id: "job_7" }) }, answers: { "q-1": "Desktop" } });
    expect(after.map((c) => c.key)).toEqual(live.map((c) => c.key));
    const again = cards({
      answered: { "q-1": answered({ job_id: "job_7" }) },
      answers: { "q-1": "Desktop" },
      questions: { "q-2": question({ question_id: "q-2", job_id: "job_7", seenAt: NOW + 5 }) },
    });
    const keys = again.map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(kinds(again)).toEqual(["question-receipt", "question"]);
  });
});

describe("chatCards: rules receipts and ghosts", () => {
  it("says Allowed by your rules only when Core's decision says so, never from a missing record", () => {
    const moved = action({ status: "executing" });
    expect(kinds(cards({ actions: { act_1: moved } }))).toEqual([]);
    expect(kinds(cards({ actions: { act_1: { ...moved, decision_source: "standing_grant" } } }))).toEqual(["rules-receipt"]);
  });

  it("drops a ghost whose approval never came (an action missed while offline)", () => {
    expect(kinds(cards({ actions: { act_1: action() } }))).toEqual(["ghost-approval"]);
    expect(kinds(cards({ actions: { act_1: action({ seenAt: NOW - 10 * 60_000 }) } }))).toEqual([]);
  });
});

describe("chatCards: question receipts", () => {
  const talker = answered();
  it("a talker's question closed because you typed in this chat reads Answered with your words", () => {
    const [r] = cards({ answered: { "q-1": talker }, typed: { "q-1": "the Music folder" } });
    expect(r).toMatchObject({ kind: "question-receipt", how: "here", answer: "the Music folder" });
  });

  it("a talker's question closed with no answer from here says Answered, never elsewhere", () => {
    expect(cards({ answered: { "q-1": talker } })[0]).toMatchObject({ kind: "question-receipt", how: "done" });
  });

  it("a job's question answered with no answer from here was answered elsewhere", () => {
    expect(cards({ answered: { "q-1": answered({ job_id: "job_1" }) } })[0]).toMatchObject({ how: "elsewhere" });
  });

  it("a question this app lost (stale) says Answered elsewhere only when Core says it was answered", () => {
    expect(cards({ answered: { "q-1": answered({ reason: "answered" }) }, lost: { "q-1": true } })[0]).toMatchObject({ how: "elsewhere" });
    expect(cards({ answered: { "q-1": answered({ reason: "replaced" }) }, lost: { "q-1": true } })).toEqual([]);
  });
});

describe("chatCards: order", () => {
  it("carries each card's place in the chat (afterSeq) for the thread", () => {
    const [c] = cards({ approvals: { ap_1: approval({ afterSeq: 3 }) } });
    expect(c).toMatchObject({ afterSeq: 3 });
  });
});

describe("approvalReceipt", () => {
  const words = (r: Resolved, mine?: Parameters<typeof approvalReceipt>[1]) => approvalReceipt(r, mine).parts;

  it("names what was approved or denied", () => {
    expect(words(resolved(), { decision: "allow", scope: "once" })).toEqual(["Approved once", "Delete the old build folder", expect.stringMatching(/\d/)]);
    const order = resolved({ decision: "deny", question: "Let Cindro work on its own: \"Evening tidy\" (every 1440 min: Tidy notes.)?" });
    expect(words(order, { decision: "deny" })).toEqual(["Denied", "Evening tidy", expect.stringMatching(/\d/)]);
  });

  it("this app's own answer is never 'another device', even when Core's resolve comes before its reply", () => {
    expect(words(resolved({ by: "admin" }), { decision: "allow", scope: "task" })[0]).toBe("Approved for this task");
    expect(words(resolved({ by: "device:dev_pixel" }), { decision: "allow", scope: "task" })[0]).toBe("Answered on another device");
  });

  it("an approve this app sent to the phone reads on your phone", () => {
    expect(words(resolved({ by: "device:dev_pixel" }), { decision: "allow", scope: "once", phone: true }).slice(0, 2)).toEqual(["Approved once", "on your phone"]);
  });

  it("the scope Core gave wins (a grant it couldn't save is approved once)", () => {
    expect(words(resolved({ scope: "once", warning: "The action was approved once. disk full" }), { decision: "allow", scope: "standing" })[0]).toBe("Approved once");
  });

  it("says Core's warning when it couldn't keep the grant", () => {
    expect(approvalReceipt(resolved({ scope: "once", warning: "The action was approved once. disk full" }), { decision: "allow", scope: "standing" }).note).toBe("The action was approved once. disk full");
  });

  it("an emergency stop's deny says STOP denied it", () => {
    expect(approvalReceipt(resolved({ decision: "deny", by: "", note: "emergency stop" }), undefined)).toMatchObject({ tone: "denied", parts: ["Denied by STOP", "Delete the old build folder"] });
  });

  it("an approval that didn't apply says so, with the error", () => {
    const r = approvalReceipt(resolved({ apply_error: "the workspace is gone" }), { decision: "allow", scope: "once" });
    expect(r.tone).toBe("failed");
    expect(r.parts[0]).toBe("Approved, but it didn't apply");
    expect(r.error).toBe("the workspace is gone");
  });

  it("denied, withdrawn and cancelled have their own marks", () => {
    expect(approvalReceipt(resolved({ decision: "deny" }), { decision: "deny" }).tone).toBe("denied");
    expect(approvalReceipt(resolved({ decision: "cancelled", by: "policy" }), undefined).tone).toBe("withdrawn");
  });
});
