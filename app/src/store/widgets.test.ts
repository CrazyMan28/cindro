/** L03: a live card's readings (`widget_state`) land in the store, newest only (PLAN L03 build notes). */
import { describe, expect, it } from "vitest";
import { emptyState, ingest, type AppState, type Input } from "./ingest";

const state = (sid: string, cardId: string, values: Record<string, unknown>, at = 1_000): Input => ({
  type: "event",
  event: { event: "session.event", data: { session_id: sid, ev: { kind: "widget_state", card_id: cardId, values } } },
  at,
});
const run = (inputs: Input[], s: AppState = emptyState()) => inputs.reduce(ingest, s);

describe("widget_state", () => {
  it("keeps the newest values by card id", () => {
    const s = run([state("s1", "widget_a", { cpu: 10 }), state("s1", "widget_a", { cpu: 12 }), state("s1", "widget_b", { mem: 40 })]);
    expect(s.widgets).toEqual({ widget_a: { cpu: 12 }, widget_b: { mem: 40 } });
  });

  it("adds no row and doesn't touch the chat (it has no seq)", () => {
    const s = run([state("s1", "widget_a", { cpu: 10 })]);
    expect(s.sessions.s1?.rows ?? []).toEqual([]);
  });

  it("values that aren't an object, or no card id, are ignored", () => {
    const s0 = emptyState();
    expect(ingest(s0, { type: "event", event: { event: "session.event", data: { session_id: "s1", ev: { kind: "widget_state", card_id: "widget_a", values: [1] } } }, at: 1 })).toBe(s0);
    expect(ingest(s0, { type: "event", event: { event: "session.event", data: { session_id: "s1", ev: { kind: "widget_state", values: { a: 1 } } } }, at: 1 })).toBe(s0);
  });

  it("only primitive and number-array values are kept", () => {
    const s = run([state("s1", "widget_a", { cpu: 10, status: "Idle", hist: [1, 2, 3], bad: { x: 1 }, mixed: [1, "a"] })]);
    expect(s.widgets.widget_a).toEqual({ cpu: 10, status: "Idle", hist: [1, 2, 3] });
  });

  it("holds at most 64 cards, dropping the oldest", () => {
    const inputs = Array.from({ length: 70 }, (_, i) => state("s1", `widget_${String(i)}`, { n: i }));
    const s = run(inputs);
    expect(Object.keys(s.widgets)).toHaveLength(64);
    expect(s.widgets.widget_0).toBeUndefined();
    expect(s.widgets.widget_69).toEqual({ n: 69 });
  });

  it("the same values again change nothing", () => {
    const s = run([state("s1", "widget_a", { cpu: 10 })]);
    expect(ingest(s, state("s1", "widget_a", { cpu: 10 }))).toBe(s);
  });
});
