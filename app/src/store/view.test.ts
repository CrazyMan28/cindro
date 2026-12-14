/**
 * F08: Simple/Detailed is a pure filter over the same messages (FEATURES P.simple-detailed):
 * Simple hides `aside` text; approvals, failures, blockers and decisions always show; switching
 * keeps the anchor and loses nothing.
 */
import { describe, expect, it } from "vitest";
import { anchorAfterSwitch, detailLevel, visibleItems, type ThreadItem } from "./view";

const items: ThreadItem[] = [
  { id: "1", kind: "message", aside: false },
  { id: "2", kind: "message", aside: true },
  { id: "3", kind: "approval", aside: true },
  { id: "4", kind: "error", aside: true },
  { id: "5", kind: "question", aside: true },
  { id: "6", kind: "decision", aside: true },
  { id: "7", kind: "tool", aside: false },
  { id: "8", kind: "message", aside: true },
];

describe("Simple and Detailed", () => {
  it("Detailed shows everything, in order", () => {
    expect(visibleItems(items, "detailed").map((i) => i.id)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
  });

  it("Simple hides aside text and tool rows but never approvals, failures, questions or decisions", () => {
    expect(visibleItems(items, "simple").map((i) => i.id)).toEqual(["1", "3", "4", "5", "6"]);
  });

  // DESIGN 6.5: Detailed adds policy decisions; "decision" is the user's own decision card.
  // FEATURES "blockers" are open questions and jobs waiting for input.
  it("policy decisions show only in Detailed; blockers (needs_input) always show", () => {
    const more: ThreadItem[] = [
      { id: "p", kind: "policy", aside: false },
      { id: "n", kind: "needs_input", aside: true },
      { id: "d", kind: "decision", aside: false },
    ];
    expect(visibleItems(more, "simple").map((i) => i.id)).toEqual(["n", "d"]);
    expect(visibleItems(more, "detailed").map((i) => i.id)).toEqual(["p", "n", "d"]);
  });

  // Core's ui.prefs keeps the global level as `detail` and the per-screen ones in `screens`.
  it("the global level applies unless a screen overrides it; Simple is the default", () => {
    expect(detailLevel({}, "chat")).toBe("simple");
    expect(detailLevel({ detail: "detailed" }, "chat")).toBe("detailed");
    expect(detailLevel({ detail: "detailed", screens: { chat: "simple" } }, "chat")).toBe("simple");
    expect(detailLevel({ detail: "simple", screens: { jobs: "detailed" } }, "chat")).toBe("simple");
  });

  it("reads Core's prefs as they come: anything but simple or detailed is no choice", () => {
    expect(detailLevel({ detail: "loud", screens: { chat: 3 } }, "chat")).toBe("simple");
    expect(detailLevel({ detail: "detailed", screens: "chat" }, "chat")).toBe("detailed");
  });

  it("switching keeps the anchor, or the nearest item before it that still shows", () => {
    expect(anchorAfterSwitch(items, "1", "simple")).toBe("1");
    expect(anchorAfterSwitch(items, "2", "simple")).toBe("1");
    expect(anchorAfterSwitch(items, "8", "simple")).toBe("6");
    expect(anchorAfterSwitch(items, "8", "detailed")).toBe("8");
    expect(anchorAfterSwitch(items, "missing", "simple")).toBeUndefined();
  });

  it("is lossless: switching back gives exactly the original list", () => {
    visibleItems(items, "simple");
    expect(visibleItems(items, "detailed")).toEqual(items);
  });
});
