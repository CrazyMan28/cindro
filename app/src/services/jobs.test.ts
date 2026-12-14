/**
 * S07 `bindJobs`: which Core job a `start_job` card is before the call's result names it. Only a
 * job Core made at or after the call can be it (Core's clock on both sides), oldest first, with
 * Core's normalised title; a call's card is keyed by its row, never by a call id alone.
 */
import { describe, expect, it } from "vitest";
import type { JobItem } from "../screens/chat/thread";
import type { Job } from "../store/ingest";
import { bindJobs, normTitle } from "./jobs";

const item = (key: string, at: number, extra: Partial<JobItem> = {}): JobItem => ({
  type: "job", key, seq: Number(key.slice(1)), callId: `call-${key}`, title: "Run tests", jobId: undefined, failed: false, ended: false, reason: undefined, coding: false, at, ...extra,
});
const job = (id: string, extra: Partial<Job> = {}): Job => ({
  id, session_id: "s1", title: "Run tests", state: "running", status: "", active: true, seenAt: 1, since: 1, ...extra,
});
const jobs = (...js: Job[]) => Object.fromEntries(js.map((j) => [j.id, j]));

describe("bindJobs", () => {
  it("a retried call never takes the failed job of the call before it", () => {
    const items = [item("s1", 900, { failed: true }), item("s5", 4_900)];
    const out = bindJobs(items, jobs(job("j1", { created: 1_000, state: "failed", active: false, ended: 1_100 }), job("j2", { created: 5_000 })), "s1");
    expect(out.get("s5")).toBe("j2");
    expect(out.has("s1")).toBe(false);
  });

  it("a new call never takes an older job whose own call is paged out", () => {
    const out = bindJobs([item("s90", 9_000)], jobs(job("jA", { created: 1_000 }), job("jB", { created: 2_000, state: "done", active: false, ended: 3_000 })), "s1");
    expect(out.has("s90")).toBe(false);
    expect([...out.values()]).toEqual([]);
  });

  it("takes the oldest by Core's creation time, not by when this app saw a state change", () => {
    const items = [item("s1", 1_500), item("s2", 2_500)];
    const out = bindJobs(items, jobs(job("late", { created: 3_000, since: 10 }), job("early", { created: 2_000, since: 99 })), "s1");
    expect(out.get("s1")).toBe("early");
    expect(out.get("s2")).toBe("late");
  });

  it("matches Core's normalised title (spaces collapsed, trimmed, 80 characters)", () => {
    const long = `${"word ".repeat(30)}end`;
    expect(normTitle("  Tidy  the   downloads ")).toBe("Tidy the downloads");
    expect(normTitle(long)).toHaveLength(80);
    const out = bindJobs([item("s1", 1_000, { title: "Tidy  the   downloads " })], jobs(job("j1", { title: "Tidy the downloads", created: 1_200 })), "s1");
    expect(out.get("s1")).toBe("j1");
  });

  it("keys each card by its row, so a repeated call id never shares a job", () => {
    const items = [item("s1", 1_000, { callId: "c1", jobId: "j1" }), item("s7", 7_000, { callId: "c1" })];
    const out = bindJobs(items, jobs(job("j1", { created: 1_100 }), job("j2", { created: 7_100 })), "s1");
    expect(out.get("s1")).toBe("j1");
    expect(out.get("s7")).toBe("j2");
  });

  it("a job with no creation time (an older Core) can still be bound", () => {
    expect(bindJobs([item("s1", 1_000)], jobs(job("j1")), "s1").get("s1")).toBe("j1");
  });
});
