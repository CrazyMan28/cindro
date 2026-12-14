/** L03: reading a live card's spec defensively, with Core's own limits (PLAN L03 build notes). */
import { describe, expect, it } from "vitest";
import { isLive, readSpec, requiredControls } from "./spec";

const card = (children: unknown[], extra: Record<string, unknown> = {}) => ({ type: "card", children, ...extra });

describe("readSpec", () => {
  it("reads a tree with its state and bindings", () => {
    const s = readSpec(card([{ type: "text", text: { get: "cpu" } }, { type: "checkbox", label: "Pack charger", bind: "charger" }], { state: { cpu: null, charger: false }, bindings: { cpu: "core.cpu_percent" } }));
    expect(s?.root.type).toBe("card");
    expect(s?.root.children.map((c) => c.type)).toEqual(["text", "checkbox"]);
    expect(s?.state).toEqual({ cpu: null, charger: false });
    expect(s?.bindings).toEqual({ cpu: "core.cpu_percent" });
    expect(s && isLive(s)).toBe(true);
  });

  it("pages are children for pager, tabs, accordion and carousel", () => {
    const s = readSpec({ type: "pager", pages: [{ type: "text", text: "1" }, { type: "text", text: "2" }] });
    expect(s?.root.children).toHaveLength(2);
    expect(s && isLive(s)).toBe(false);
  });

  it("drops props a component doesn't take, keeps common ones", () => {
    const s = readSpec({ type: "text", text: "hi", onclick: "alert(1)", style: "x", gap: 8, anim: { type: "pulse" } });
    expect(s?.root.props).toEqual({ text: "hi", gap: 8, anim: { type: "pulse" } });
  });

  it("an unknown component, no type, or not an object is no card", () => {
    expect(readSpec({ type: "iframe", src: "https://x" })).toBeUndefined();
    expect(readSpec(card([{ type: "script" }]))).toBeUndefined();
    expect(readSpec(card([{ text: "no type" }]))).toBeUndefined();
    expect(readSpec("text")).toBeUndefined();
    expect(readSpec(null)).toBeUndefined();
  });

  it("keeps Core's limits: 96 nodes, depth 10, 24 children, 32 state keys, 8 live sources", () => {
    expect(readSpec(card(Array.from({ length: 25 }, () => ({ type: "spacer" }))))).toBeUndefined();
    const many = card(Array.from({ length: 24 }, () => card(Array.from({ length: 4 }, () => ({ type: "spacer" })))));
    expect(readSpec(many)).toBeUndefined();
    let deep: Record<string, unknown> = { type: "spacer" };
    for (let i = 0; i < 11; i++) deep = card([deep]);
    expect(readSpec(deep)).toBeUndefined();
    const state = Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`k${String(i)}`, 1]));
    expect(readSpec({ type: "spacer", state })).toBeUndefined();
    expect(readSpec({ type: "text", text: "x", state: { a: null }, bindings: { a: "core.secrets" } })).toBeUndefined();
    expect(readSpec({ type: "text", text: "x", state: { a: { nested: 1 } } })).toBeUndefined();
  });

  it("state keys follow Core's pattern and never name the prototype", () => {
    expect(readSpec({ type: "spacer", state: { constructor: 1 } })).toBeUndefined();
    expect(readSpec({ type: "spacer", state: { "1bad": 1 } })).toBeUndefined();
  });
});

describe("requiredControls", () => {
  it("lists required controls with their bind key and label, in order", () => {
    const s = readSpec(card([
      { type: "input", label: "Name", bind: "name", required: true },
      { type: "checkbox", label: "Agree", bind: "ok" },
      { type: "form", children: [{ type: "select", label: "Size", bind: "size", required: true, options: ["S", "M"] }] },
    ], { state: { name: "", ok: false, size: null } }));
    expect(s && requiredControls(s.root)).toEqual([{ bind: "name", label: "Name" }, { bind: "size", label: "Size" }]);
  });
});
