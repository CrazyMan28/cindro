/** L03: a live card's expressions, the way Core's WidgetSpec validates them (PLAN L03 build notes). */
import { describe, expect, it } from "vitest";
import { display, evaluate, formatDuration, truthy } from "./expr";

const st = { a: 4, b: 2, name: "Ada", on: true, none: null, zero: 0 };

describe("evaluate", () => {
  it("passes primitives through and reads state with {get}", () => {
    expect(evaluate(3, st)).toBe(3);
    expect(evaluate("hi", st)).toBe("hi");
    expect(evaluate(null, st)).toBeNull();
    expect(evaluate({ get: "a" }, st)).toBe(4);
    expect(evaluate({ get: "name" }, st)).toBe("Ada");
    expect(evaluate({ get: "missing" }, st)).toBeNull();
  });

  it("never reads the prototype: {get:'constructor'} is null", () => {
    expect(evaluate({ get: "constructor" }, st)).toBeNull();
    expect(evaluate({ get: "__proto__" }, st)).toBeNull();
  });

  it("does arithmetic, and null for anything not a number or a divide by zero", () => {
    expect(evaluate({ op: "add", args: [1, 2, { get: "a" }] }, st)).toBe(7);
    expect(evaluate({ op: "subtract", args: [{ get: "a" }, 1] }, st)).toBe(3);
    expect(evaluate({ op: "multiply", args: [{ get: "a" }, { get: "b" }] }, st)).toBe(8);
    expect(evaluate({ op: "divide", args: [{ get: "a" }, { get: "b" }] }, st)).toBe(2);
    expect(evaluate({ op: "divide", args: [1, { get: "zero" }] }, st)).toBeNull();
    expect(evaluate({ op: "add", args: [1, { get: "none" }] }, st)).toBeNull();
    expect(evaluate({ op: "add", args: [1, "x"] }, st)).toBeNull();
    expect(evaluate({ op: "min", args: [5, 2, 9] }, st)).toBe(2);
    expect(evaluate({ op: "max", args: [5, 2, 9] }, st)).toBe(9);
    expect(evaluate({ op: "round", args: [2.567] }, st)).toBe(3);
    expect(evaluate({ op: "round", args: [2.567, 1] }, st)).toBe(2.6);
  });

  it("compares and combines", () => {
    expect(evaluate({ op: "eq", args: [{ get: "name" }, "Ada"] }, st)).toBe(true);
    expect(evaluate({ op: "eq", args: [1, "1"] }, st)).toBe(false);
    expect(evaluate({ op: "lt", args: [1, 2] }, st)).toBe(true);
    expect(evaluate({ op: "gt", args: [1, 2] }, st)).toBe(false);
    expect(evaluate({ op: "lt", args: [{ get: "none" }, 2] }, st)).toBe(false);
    expect(evaluate({ op: "and", args: [true, { get: "on" }] }, st)).toBe(true);
    expect(evaluate({ op: "or", args: [false, 0, ""] }, st)).toBe(false);
    expect(evaluate({ op: "not", args: [{ get: "on" }] }, st)).toBe(false);
    expect(evaluate({ op: "if", args: [{ get: "on" }, "yes", "no"] }, st)).toBe("yes");
  });

  it("concat joins as text, null as nothing", () => {
    expect(evaluate({ op: "concat", args: ["Hi ", { get: "name" }, "!", { get: "none" }] }, st)).toBe("Hi Ada!");
    expect(evaluate({ op: "concat", args: ["n=", 2.5] }, st)).toBe("n=2.5");
  });

  it("format_duration reads hours", () => {
    expect(evaluate({ op: "format_duration", args: [3.34] }, st)).toBe("3h 20m");
    expect(evaluate({ op: "format_duration", args: [{ get: "none" }] }, st)).toBeNull();
  });

  it("an unknown op, a wrong shape, too deep or too big is null", () => {
    expect(evaluate({ op: "eval", args: ["1"] }, st)).toBeNull();
    expect(evaluate({ get: "a", op: "add" }, st)).toBeNull();
    expect(evaluate([1, 2], st)).toBeNull();
    let deep: unknown = 1;
    for (let i = 0; i < 8; i++) deep = { op: "add", args: [deep, 1] };
    expect(evaluate(deep, st)).toBeNull();
    const wide = { op: "add", args: Array.from({ length: 8 }, () => ({ op: "add", args: Array.from({ length: 8 }, () => ({ op: "add", args: [1, 1, 1, 1, 1, 1, 1, 1] })) })) };
    expect(evaluate(wide, st)).toBeNull();
  });
});

describe("formatDuration", () => {
  it("says hours and minutes, days past a day, minutes under an hour", () => {
    expect(formatDuration(0.75)).toBe("45m");
    expect(formatDuration(3.5)).toBe("3h 30m");
    expect(formatDuration(52)).toBe("2d 4h");
    expect(formatDuration(-1)).toBe("0m");
  });
});

describe("truthy and display", () => {
  it("truthy follows the usual rules", () => {
    expect(truthy(0)).toBe(false);
    expect(truthy("")).toBe(false);
    expect(truthy(null)).toBe(false);
    expect(truthy("x")).toBe(true);
    expect(truthy(2)).toBe(true);
  });
  it("display shows numbers tidily and null as nothing", () => {
    expect(display(12)).toBe("12");
    expect(display(12.3456)).toBe("12.35");
    expect(display(true)).toBe("Yes");
    expect(display(false)).toBe("No");
    expect(display(null)).toBe("");
    expect(display("hi")).toBe("hi");
  });
});
