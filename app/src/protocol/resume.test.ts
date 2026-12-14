/** F06: resume pieces (ARCHITECTURE 4.4), against the vectors Rust shares (tests/vectors/resume.json). */
import { describe, expect, it } from "vitest";
import vectors from "../../tests/vectors/resume.json";
import type { CoreEvent } from "./link/CoreLink";
import { Cursor, eventsSince, ReplayCounter, subscribeParams, SubscriptionUnion } from "./resume";

describe("cursor (shared vectors)", () => {
  it.each(vectors.cursor)("$name", (v) => {
    const c = new Cursor();
    c.seed(v.seed);
    const verdicts = v.events.map((e) => c.note(e.session_id, "seq" in e ? e.seq : undefined));
    expect(verdicts).toEqual(v.verdicts);
    expect(c.lastSeq()).toEqual(v.last_seq);
  });

  it("seed never moves a cursor back", () => {
    const c = new Cursor({ s: 9 });
    c.seed({ s: 3, t: 1 });
    expect(c.lastSeq()).toEqual({ s: 9, t: 1 });
  });

  it("replayFrom sets a cursor to what a caller holds, back or forward, so Core replays after it", () => {
    const c = new Cursor({ s: 9, t: 2 });
    let n = 0;
    c.onChange(() => n++);
    c.replayFrom({ s: 3, t: 5, u: -1 });
    expect(c.lastSeq()).toEqual({ s: 3, t: 5, u: -1 });
    expect(n).toBe(1);
    expect(c.note("s", 4)).toBe("new");
    c.replayFrom({ s: 4 });
    expect(n).toBe(2);
  });

  it("says when it changed, and only then", () => {
    const c = new Cursor();
    let n = 0;
    c.onChange(() => n++);
    c.note("s", 1);
    c.note("s", 1);
    c.note("s");
    c.setGseq(5);
    c.setGseq(5);
    expect(n).toBe(2);
  });
});

describe("subscription union (shared vectors)", () => {
  it.each(vectors.subscribe)("$name", (v) => {
    const u = new SubscriptionUnion();
    for (const [holder, ids] of Object.entries(v.holders)) u.set(holder, ids);
    expect(subscribeParams(u.union(), new Cursor(v.last_seq))).toEqual(v.params);
  });

  it("drop removes a holder's share; set reports whether the union changed", () => {
    const u = new SubscriptionUnion();
    expect(u.set("main", ["a"])).toBe(true);
    expect(u.set("popout", ["a"])).toBe(false);
    expect(u.drop("main")).toBe(false);
    expect(u.drop("popout")).toBe(true);
    expect(u.union()).toEqual([]);
  });
});

describe("events.since paging (shared vectors)", () => {
  for (const v of vectors.events_since) {
    it(v.name, async () => {
      const calls: unknown[] = [];
      const pages = "pages" in v ? [...v.pages] : [];
      const call = (params: Record<string, unknown>) => {
        calls.push(params);
        const page = "repeat_page" in v ? v.repeat_page : pages.shift();
        return Promise.resolve(page);
      };
      const r = await eventsSince(call, v.start_gseq ?? undefined);
      if ("max_pages" in v) {
        expect(calls).toHaveLength(v.max_pages);
        expect(r.gseq).toBe(v.gseq_after_pages);
        return;
      }
      expect(calls).toEqual(v.calls);
      expect(r.emitted).toEqual(v.emitted);
      expect(r.gseq).toBe(v.gseq);
    });
  }

  it("a malformed page ends paging without throwing", async () => {
    const r = await eventsSince(() => Promise.resolve({ nope: true }), 7);
    expect(r).toEqual({ emitted: [], gseq: 7 });
  });
});

describe("replay count (shared vectors)", () => {
  it.each(vectors.replay_count)("$name", (v) => {
    const cursor = new Cursor(v.since_seq);
    const counter = new ReplayCounter();
    counter.begin(v.since_seq);
    const out: unknown[] = [];
    for (const f of v.frames as CoreEvent[]) {
      const d = f.data as { session_id: string; seq?: number };
      const verdict = f.event === "session.event" ? cursor.note(d.session_id, d.seq) : undefined;
      const e = counter.note(f, verdict);
      if (e.event === "session.replayed") out.push(e.data);
    }
    expect(out).toEqual(v.replayed);
  });

  it("a session.replayed with no begin passes on without a count", () => {
    const e = new ReplayCounter().note({ event: "session.replayed", data: { session_id: "x", last_seq: 3 } });
    expect(e.data).toEqual({ session_id: "x", last_seq: 3 });
  });
});
