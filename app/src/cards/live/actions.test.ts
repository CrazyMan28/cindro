/** L03: a live card's button actions (PLAN L03 build notes). */
import { describe, expect, it } from "vitest";
import { runAction } from "./actions";

const base = { state: { count: 1, name: "", cpu: null, done: false }, bindings: { cpu: "core.cpu_percent" }, required: [{ bind: "name", label: "Name" }] };

describe("runAction", () => {
  it("set evaluates against the current state", () => {
    const r = runAction({ set: { count: { op: "add", args: [{ get: "count" }, 1] }, done: true } }, base);
    expect(r.state).toEqual({ count: 2, name: "", cpu: null, done: true });
  });

  it("set never touches a live key or one the card didn't declare", () => {
    const r = runAction({ set: { cpu: 99, nope: 1 } }, base);
    expect(r.state).toBe(base.state);
  });

  it("validate names the first empty required control and blocks a set", () => {
    const r = runAction({ validate: true, set: { done: true } }, base);
    expect(r.missing).toBe("Name");
    expect(r.state).toBe(base.state);
    const ok = runAction({ validate: true, set: { done: true } }, { ...base, state: { ...base.state, name: "Ada" } });
    expect(ok.missing).toBeUndefined();
    expect(ok.state.done).toBe(true);
  });

  it("correct, next, prev and goto are passed on", () => {
    expect(runAction({ correct: true, next: true }, base)).toMatchObject({ correct: true, nav: { kind: "next" } });
    expect(runAction({ correct: false }, base)).toMatchObject({ correct: false });
    expect(runAction({ prev: true }, base).nav).toEqual({ kind: "prev" });
    expect(runAction({ goto: 3 }, base).nav).toEqual({ kind: "goto", to: 3 });
    expect(runAction({ goto: 99 }, base).nav).toBeUndefined();
  });

  it("anything else does nothing (no send, no url)", () => {
    const r = runAction({ send: "rm -rf", url: "https://x" }, base);
    expect(r.state).toBe(base.state);
    expect(r.nav).toBeUndefined();
  });
});
