// @vitest-environment happy-dom
/** L03: a card's svg is rebuilt from Core's allow-list, never put in as HTML (PLAN L03 build notes). */
import { describe, expect, it } from "vitest";
import { safeSvg } from "./svg";

describe("safeSvg", () => {
  it("keeps allowed shapes and attributes", () => {
    const t = safeSvg('<svg viewBox="0 0 10 10"><g><circle cx="5" cy="5" r="4" fill="#ff0000"/><path d="M0 0L10 10" stroke="#000" stroke-width="2"/></g></svg>');
    expect(t?.tag).toBe("svg");
    expect(t?.attrs).toEqual({ viewBox: "0 0 10 10" });
    const g = t?.children[0];
    expect(g?.children.map((c) => c.tag)).toEqual(["circle", "path"]);
    expect(g?.children[1]?.attrs).toEqual({ d: "M0 0L10 10", stroke: "#000", "stroke-width": "2" });
  });

  it("drops scripts, foreignObject, images, links and event handlers", () => {
    const t = safeSvg('<svg viewBox="0 0 10 10" onload="alert(1)"><script>alert(1)</script><foreignObject><div/></foreignObject><image href="https://x/y.png"/><a href="javascript:x"><rect x="1" y="1" width="2" height="2"/></a><rect x="0" y="0" width="5" height="5" onclick="x()"/></svg>');
    expect(t?.attrs).toEqual({ viewBox: "0 0 10 10" });
    expect(t?.children.map((c) => c.tag)).toEqual(["rect"]);
    expect(t?.children[0]?.attrs).toEqual({ x: "0", y: "0", width: "5", height: "5" });
  });

  it("drops any attribute with url( or odd characters", () => {
    const t = safeSvg('<svg viewBox="0 0 10 10"><rect width="5" height="5" fill="url(#g)" transform="rotate(5)" stroke="expression(x)"/></svg>');
    expect(t?.children[0]?.attrs).toEqual({ width: "5", height: "5", transform: "rotate(5)" });
  });

  it("not svg at the top, bad XML, or too big is nothing", () => {
    expect(safeSvg('<g><rect width="1" height="1"/></g>')).toBeUndefined();
    expect(safeSvg("<svg><rect")).toBeUndefined();
    expect(safeSvg(`<svg>${"<rect/>".repeat(81)}</svg>`)).toBeUndefined();
    expect(safeSvg("x".repeat(10_001))).toBeUndefined();
  });
});
