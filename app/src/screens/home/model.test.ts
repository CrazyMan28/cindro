/**
 * S02 Home's pure model (FEATURES P.home-dashboard, BRIEF §3): the three parts in order with the
 * stagger token; Needs you from the approvals and questions slices; Happening now from the jobs
 * slice; Coming up countdowns from schedule.list, checkin.list and the briefings; the setup tray.
 */
import { describe, expect, it } from "vitest";
import { stagger } from "../../design/motion";
import type { Approval, Job, Question } from "../../store/ingest";
import { comingUp, countdown, HOME_SECTIONS, happeningItems, needsYouItems, sectionDelay, setupLeft } from "./model";

const NOW = Date.UTC(2026, 11, 14, 8, 0, 0); // Mon 14 Dec 2026, 08:00 UTC
const fmt = new Intl.DateTimeFormat("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: "UTC" });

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
});

describe("comingUp", () => {
  const row = (id: string, next_run: number, extra: object = {}) => ({ id, name: `Run ${id}`, kind: "job", bot_id: "exec", enabled: true, next_run, ...extra });
  it("merges the lists by id, keeps enabled future runs, soonest first", () => {
    const items = comingUp(
      [row("s1", NOW + 3_600_000), row("brief", NOW + 600_000, { kind: "briefing" }), row("off", NOW + 60_000, { enabled: false })],
      [row("brief", NOW + 600_000, { kind: "briefing" }), row("past", NOW - 1), row("never", 0)],
      NOW,
    );
    expect(items.map((i) => i.id)).toEqual(["brief", "s1"]);
    expect(items[0]).toMatchObject({ name: "Run brief", kind: "briefing", botId: "exec", at: NOW + 600_000 });
  });
  it("shows at most five", () => {
    const rows = Array.from({ length: 8 }, (_, i) => row(`r${String(i)}`, NOW + (i + 1) * 60_000));
    expect(comingUp(rows, [], NOW)).toHaveLength(5);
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
  ])("%d ms ahead reads %s", (ahead, text) => {
    expect(countdown(NOW + ahead, NOW, fmt)).toBe(text);
  });
});

describe("setupLeft", () => {
  it("counts the objectives still open", () => {
    expect(setupLeft({ done: false, objectives: { identity: "done", devices: "open", goals: "open", memory: "skipped" } })).toBe(2);
  });
  it("is null once setup is done or nothing is open", () => {
    expect(setupLeft({ done: true, objectives: { devices: "open" } })).toBeNull();
    expect(setupLeft({ done: false, objectives: { identity: "done" } })).toBeNull();
    expect(setupLeft(undefined)).toBeNull();
  });
});
