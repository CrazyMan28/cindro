/**
 * S02 Home's pure model (FEATURES P.home-dashboard, BRIEF §3): the three parts in order with the
 * stagger token; Needs you from the approvals and questions slices; Happening now from the jobs
 * slice; Coming up countdowns from schedule.list (which holds the briefings too); the setup tray.
 */
import { describe, expect, it } from "vitest";
import { stagger } from "../../design/motion";
import { tokens } from "../../design/tokens";
import type { Approval, Job, Question } from "../../store/ingest";
import {
  comingUp,
  countdown,
  enterFrom,
  greeting,
  HOME_SECTIONS,
  happeningItems,
  homeOrder,
  kindLabel,
  type NeedsItem,
  needsYouItems,
  problemItems,
  rowDelay,
  withHandled,
  reviewItems,
  sectionDelay,
  setupLeft,
  setupProgress,
  summaryLine,
} from "./model";

const NOW = Date.UTC(2026, 11, 14, 8, 0, 0); // Mon 14 Dec 2026, 08:00 UTC
const fmt = {
  week: new Intl.DateTimeFormat("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: "UTC" }),
  far: new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC" }),
};

describe("the sections", () => {
  it("are Needs you, Happening now, Coming up, in that order", () => {
    expect(HOME_SECTIONS).toEqual(["needs-you", "happening", "coming-up"]);
  });
  it("enter one stagger step apart", () => {
    expect(HOME_SECTIONS.map((_, i) => sectionDelay(i))).toEqual([stagger(0), stagger(1), stagger(2)]);
  });
});

const approval = (id: string, seenAt: number, extra: Partial<Approval> = {}): Approval => ({
  approval_id: id,
  session_id: "s_exec",
  question: `Approve ${id}?`,
  seenAt,
  ...extra,
});
const question = (id: string, seenAt: number): Question => ({
  question_id: id,
  session_id: "s_forge",
  question: `Answer ${id}?`,
  options: [],
  seenAt,
});

describe("needsYouItems", () => {
  it("lists live approvals and open questions, oldest first", () => {
    const items = needsYouItems(
      { a1: approval("a1", 30), a2: approval("a2", 10) },
      { q1: question("q1", 20) },
      NOW,
    );
    expect(items.map((i) => [i.kind, i.id, i.text, i.sessionId])).toEqual([
      ["approval", "a2", "Approve a2?", "s_exec"],
      ["question", "q1", "Answer q1?", "s_forge"],
      ["approval", "a1", "Approve a1?", "s_exec"],
    ]);
  });
  it("puts a worker's ask in its bot's chat (chat_session_id), not the worker's own session", () => {
    const items = needsYouItems({ a1: approval("a1", 1, { session_id: "s_worker", chat_session_id: "s_forge" }) }, {}, NOW);
    expect(items[0]?.sessionId).toBe("s_forge");
  });
  // S02 review (code 4): every item seeded on connect has the same receipt time, so the order
  // comes from Core's own created_at; receipt time only breaks ties Core can't.
  it("orders by Core's created_at, not by when this app heard of them", () => {
    const items = needsYouItems(
      { a1: approval("a1", 5, { created_at: NOW - 60_000 }), a2: approval("a2", 5, { created_at: NOW - 3_600_000 }) },
      { q1: { ...question("q1", 5), created_at: NOW - 600_000 } },
      NOW,
    );
    expect(items.map((i) => i.id)).toEqual(["a2", "q1", "a1"]);
  });
  it("names the bot that asks: the session's bot, or the executive for an ask with no chat", () => {
    const items = needsYouItems({ a1: approval("a1", 1, { session_id: "" }) }, { q1: question("q1", 2) }, NOW, { s_forge: "forge" });
    expect(items.map((i) => i.botId)).toEqual(["exec", "forge"]);
  });
  it("carries an approval's expiry", () => {
    expect(needsYouItems({ a1: approval("a1", 1, { expiresAt: NOW + 5 }) }, {}, NOW)[0]?.expiresAt).toBe(NOW + 5);
  });
  it("drops an approval past its expiry", () => {
    expect(needsYouItems({ a1: approval("a1", 1, { expiresAt: NOW - 1 }) }, {}, NOW)).toEqual([]);
  });
});

const job = (id: string, state: Job["state"], since: number): Job => ({
  id,
  session_id: "s_forge",
  title: `Job ${id}`,
  state,
  status: `doing ${id}`,
  active: state === "running" || state === "queued" || state === "needs_input",
  seenAt: since,
  since,
});

describe("happeningItems", () => {
  it("lists queued, running and waiting work, newest first; never finished work", () => {
    const items = happeningItems({
      j1: job("j1", "running", 10),
      j2: job("j2", "done", 50),
      j3: job("j3", "queued", 30),
      j4: job("j4", "needs_input", 20),
      j5: job("j5", "failed", 60),
    });
    expect(items.map((i) => i.id)).toEqual(["j3", "j4", "j1"]);
    expect(items[0]).toMatchObject({ title: "Job j3", status: "doing j3", state: "queued", sessionId: "s_forge" });
  });
  // S02 review (code 4, plan 8): after a seed every job has the same receipt time; Core's
  // `started` orders them and says how long each has run.
  it("orders by Core's start time and keeps it as the work's start", () => {
    const items = happeningItems({
      j1: { ...job("j1", "running", 5), started: NOW - 6 * 60_000 },
      j2: { ...job("j2", "running", 5), started: NOW - 60_000 },
      j3: job("j3", "running", NOW - 10_000),
    });
    expect(items.map((i) => [i.id, i.startedAt])).toEqual([["j3", NOW - 10_000], ["j2", NOW - 60_000], ["j1", NOW - 6 * 60_000]]);
  });
});

describe("comingUp", () => {
  const row = (id: string, next_run: number, extra: object = {}) => ({ id, name: `Run ${id}`, kind: "job", bot_id: "exec", enabled: true, next_run, ...extra });
  it("merges the lists by id, keeps enabled future runs, soonest first", () => {
    const items = comingUp(
      [
        row("s1", NOW + 3_600_000),
        row("brief", NOW + 600_000, { kind: "briefing" }),
        row("off", NOW + 60_000, { enabled: false }),
        row("brief", NOW + 600_000, { kind: "briefing" }),
        row("past", NOW - 1),
        row("never", 0),
      ],
      NOW,
    );
    expect(items.map((i) => i.id)).toEqual(["brief", "s1"]);
    expect(items[0]).toMatchObject({ name: "Run brief", kind: "briefing", botId: "exec", at: NOW + 600_000 });
  });
  it("shows at most five", () => {
    const rows = Array.from({ length: 8 }, (_, i) => row(`r${String(i)}`, NOW + (i + 1) * 60_000));
    expect(comingUp(rows, NOW)).toHaveLength(5);
  });
});

describe("countdown", () => {
  it.each([
    [30_000, "in under a minute"],
    [12 * 60_000, "in 12 min"],
    [12 * 60_000 + 1, "in 13 min"],
    [3 * 3_600_000, "in 3 h"],
    [3 * 3_600_000 + 20 * 60_000, "in 3 h 20 min"],
    [30 * 3_600_000, "Tue 2:00 PM"],
    [5 * 24 * 3_600_000, "Sat 8:00 AM"],
    // S02 review (code 5): a week or more out, the date says which week.
    [10 * 24 * 3_600_000, "Thu, Dec 24, 8:00 AM"],
  ])("%d ms ahead reads %s", (ahead, text) => {
    expect(countdown(NOW + ahead, NOW, fmt)).toBe(text);
  });
});

describe("setupLeft", () => {
  it("counts the objectives still open", () => {
    expect(setupLeft({ done: false, objectives: { identity: "addressed", devices: "open", goals: "open", memory: "skipped" } })).toBe(2);
  });
  it("is null once setup is done or nothing is open", () => {
    expect(setupLeft({ done: true, objectives: { devices: "open" } })).toBeNull();
    expect(setupLeft({ done: false, objectives: { identity: "addressed" } })).toBeNull();
    expect(setupLeft(undefined)).toBeNull();
  });
});

// ── S02 review: the parts Home was missing ───────────────────────────────────

describe("homeOrder (UI 8)", () => {
  it("leads with Needs you while something waits", () => {
    expect(homeOrder(2)).toEqual(["needs-you", "happening", "coming-up"]);
  });
  it("moves a calm Needs you below Happening now when nothing waits", () => {
    expect(homeOrder(0)).toEqual(["happening", "needs-you", "coming-up"]);
  });
});

describe("enterFrom (plan 14, MOTION 2)", () => {
  it("rises a little into place, and only fades under reduced motion", () => {
    expect(enterFrom(false)).toEqual({ opacity: 0, y: tokens.motion.rise });
    expect(enterFrom(true)).toEqual({ opacity: 0 });
  });
});

describe("greeting (plan 4)", () => {
  it.each([
    [5, "Good morning"],
    [11, "Good morning"],
    [12, "Good afternoon"],
    [17, "Good afternoon"],
    [18, "Good evening"],
    [2, "Good evening"],
  ])("at %d h says %s", (hour, text) => {
    expect(greeting(hour)).toBe(text);
  });
});

describe("summaryLine (UI 21)", () => {
  it("says what needs you, what runs and what's next, skipping what's zero", () => {
    expect(summaryLine(2, 1, { name: "Morning brief", at: NOW + 20 * 60_000 }, NOW, fmt)).toBe(
      "2 things need you · 1 task running · Next: Morning brief in 20 min",
    );
    expect(summaryLine(0, 3, undefined, NOW, fmt)).toBe("3 tasks running");
    expect(summaryLine(0, 0, undefined, NOW, fmt)).toBe("All quiet. Nothing needs you.");
  });
});

describe("problemItems (plan 6, BRIEF 2.3)", () => {
  it("lists each broken sign-in Core knows of, in plain words, never an unknown one", () => {
    const items = problemItems({
      codex: { ok: false, detail: "Signed out of ChatGPT" },
      claude: { ok: true },
      gemini: { ok: false, unknown: true },
    });
    expect(items).toEqual([
      { kind: "problem", id: "auth:codex", text: "Your ChatGPT sign-in needs fixing", detail: "Signed out of ChatGPT", sessionId: "", botId: undefined, at: 0 },
    ]);
  });
  it("is empty before Core has said anything", () => {
    expect(problemItems(undefined)).toEqual([]);
  });
});

describe("reviewItems (plan 6)", () => {
  it("lists what a bot suggested for your review, with who suggested it", () => {
    const items = reviewItems([
      { id: 3, kind: "memory", by: "forge", session_id: "s_forge", payload: { text: "Dana prefers mornings" }, state: "pending", created: NOW - 5 },
      { id: 4, kind: "skill", by: "exec", session_id: "", payload: { name: "Weekly report" }, state: "approved", created: NOW },
    ]);
    expect(items).toEqual([
      { kind: "review", id: "review:3", text: "Remember \u201cDana prefers mornings\u201d?", sessionId: "s_forge", botId: "forge", at: NOW - 5 },
    ]);
  });
});

describe("kindLabel (plan 16)", () => {
  it.each([
    ["briefing", "Briefing"],
    ["recap", "Recap"],
    ["prep", "Prep"],
    ["job", "Routine"],
    ["checkin", "Routine"],
    ["", "Routine"],
  ])("%s reads %s", (kind, text) => {
    expect(kindLabel(kind)).toBe(text);
  });
});

describe("setupProgress (UI 9)", () => {
  it("counts what's done out of all the objectives", () => {
    expect(setupProgress({ done: false, objectives: { a: "addressed", b: "open", c: "skipped", d: "open" } })).toEqual({ done: 2, total: 4 });
    expect(setupProgress(undefined)).toBeNull();
  });
});

describe("rows on first appearance (S02 review: UI 10)", () => {
  it("each row follows its card by one stagger step, at most eight steps", () => {
    expect(rowDelay(1, 0)).toBeCloseTo(stagger(1) + stagger(0));
    expect(rowDelay(1, 2)).toBeCloseTo(stagger(1) + stagger(2));
    expect(rowDelay(0, 20)).toBeCloseTo(stagger(tokens.motion.staggerMax - 1));
  });
});

describe("a handled ask settles out (S02 review: UI 1, MOTION §3.8)", () => {
  const ask = (id: string, extra: Partial<NeedsItem> = {}): NeedsItem => ({ kind: "approval", id, text: id, sessionId: "s", botId: "exec", at: 1, ...extra });
  const hold = 1200;

  it("keeps a resolved approval or question in its place as handled for the hold, then drops it", () => {
    const a = ask("a");
    const b = ask("b", { kind: "question" });
    const c = ask("c");
    const first = withHandled([], [a, b, c], 1000, hold);
    expect(first.map((x) => x.handledUntil)).toEqual([undefined, undefined, undefined]);
    const after = withHandled(first, [a, c], 2000, hold);
    expect(after.map((x) => x.item.id)).toEqual(["a", "b", "c"]);
    expect(after[1]?.handledUntil).toBe(2000 + hold);
    // Still held a moment later, with its first deadline.
    expect(withHandled(after, [a, c], 2500, hold)[1]?.handledUntil).toBe(2000 + hold);
    expect(withHandled(after, [a, c], 2000 + hold, hold).map((x) => x.item.id)).toEqual(["a", "c"]);
  });

  it("lets an ask that ran out, a fixed problem or a reviewed suggestion simply go", () => {
    const expired = ask("x", { expiresAt: 1500 });
    const problem = ask("p", { kind: "problem" });
    const review = ask("r", { kind: "review" });
    const shown = withHandled([], [expired, problem, review], 1000, hold);
    expect(withHandled(shown, [], 2000, hold)).toEqual([]);
  });

  it("shows an ask that comes back as live again", () => {
    const a = ask("a");
    const held = withHandled(withHandled([], [a], 1000, hold), [], 1100, hold);
    expect(withHandled(held, [a], 1200, hold)).toEqual([{ item: a }]);
  });
});
