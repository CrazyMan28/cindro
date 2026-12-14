/** F12 (DESIGN shared element #5): one canvas per key moves between slots without a remount. */
import { act, render } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CanvasPortalProvider, CanvasSlot } from "./CanvasPortal";
import { createCanvasPortals, FREE_AFTER_MS } from "./canvasPortalStore";

function Mover({ where }: { where: "a" | "b" }) {
  return (
    <div>
      <div data-testid="a">{where === "a" && <CanvasSlot portalKey="desk" label="Cindro's screen" />}</div>
      <div data-testid="b">{where === "b" && <CanvasSlot portalKey="desk" label="Cindro's screen" />}</div>
    </div>
  );
}

describe("CanvasPortal", () => {
  it("moves the same canvas node from slot to slot, pixels and all", () => {
    const made = vi.spyOn(document, "createElement");
    const { getByTestId, rerender } = render(<CanvasPortalProvider><Mover where="a" /></CanvasPortalProvider>);
    const first = getByTestId("a").querySelector("canvas");
    expect(first).not.toBeNull();
    if (!first) throw new Error("no canvas");
    first.dataset.painted = "yes";
    rerender(<CanvasPortalProvider><Mover where="b" /></CanvasPortalProvider>);
    const moved = getByTestId("b").querySelector("canvas");
    expect(moved).toBe(first);
    expect(moved?.dataset.painted).toBe("yes");
    expect(getByTestId("a").querySelector("canvas")).toBeNull();
    expect(made.mock.calls.filter(([tag]) => tag === "canvas")).toHaveLength(1);
    made.mockRestore();
  });

  it("names the canvas for screen readers", () => {
    const { getByRole } = render(<CanvasPortalProvider><Mover where="a" /></CanvasPortalProvider>);
    expect(getByRole("img", { name: "Cindro's screen" }).tagName).toBe("CANVAS");
  });

  it("claims stack: the newest slot shows it, and the one before gets it back", () => {
    function Two() {
      const [both, setBoth] = useState(true);
      return (
        <>
          <div data-testid="old"><CanvasSlot portalKey="k" label="x" /></div>
          <div data-testid="new">{both && <CanvasSlot portalKey="k" label="x" />}</div>
          <button onClick={() => { setBoth(false); }}>drop</button>
        </>
      );
    }
    const { getByTestId, getByText } = render(<CanvasPortalProvider><Two /></CanvasPortalProvider>);
    const c = getByTestId("new").querySelector("canvas");
    expect(c).not.toBeNull();
    expect(getByTestId("old").querySelector("canvas")).toBeNull();
    act(() => { getByText("drop").click(); });
    expect(getByTestId("old").querySelector("canvas")).toBe(c);
  });

  it("with no slot the canvas is parked, not destroyed, and comes back the same", () => {
    function Toggle() {
      const [on, setOn] = useState(true);
      return (
        <>
          <div data-testid="slot">{on && <CanvasSlot portalKey="k" label="x" />}</div>
          <button onClick={() => { setOn((v) => !v); }}>toggle</button>
        </>
      );
    }
    const { getByTestId, getByText } = render(<CanvasPortalProvider><Toggle /></CanvasPortalProvider>);
    const c = getByTestId("slot").querySelector("canvas");
    act(() => { getByText("toggle").click(); });
    expect(getByTestId("slot").querySelector("canvas")).toBeNull();
    expect(c?.isConnected).toBe(true);
    expect(c?.closest("[data-canvas-park]")).not.toBeNull();
    act(() => { getByText("toggle").click(); });
    expect(getByTestId("slot").querySelector("canvas")).toBe(c);
  });

  it("different keys get different canvases", () => {
    const { container } = render(
      <CanvasPortalProvider>
        <CanvasSlot portalKey="a" label="a" />
        <CanvasSlot portalKey="b" label="b" />
      </CanvasPortalProvider>,
    );
    const all = container.querySelectorAll("canvas");
    expect(all).toHaveLength(2);
    expect(all[0]).not.toBe(all[1]);
  });

  it("a label change renames the canvas in place: the slot keeps its place in the stack", () => {
    function Two({ label, top }: { label: string; top: string }) {
      return (
        <>
          <div data-testid="old"><CanvasSlot portalKey="k" label={label} /></div>
          <div data-testid="new"><CanvasSlot portalKey="k" label={top} /></div>
        </>
      );
    }
    const { getByTestId, rerender } = render(<CanvasPortalProvider><Two label="a" top="top" /></CanvasPortalProvider>);
    const c = getByTestId("new").querySelector("canvas");
    rerender(<CanvasPortalProvider><Two label="b" top="top" /></CanvasPortalProvider>);
    expect(getByTestId("new").querySelector("canvas")).toBe(c);
    expect(c?.getAttribute("aria-label")).toBe("top");
    rerender(<CanvasPortalProvider><Two label="b" top="renamed" /></CanvasPortalProvider>);
    expect(getByTestId("new").querySelector("canvas")).toBe(c);
    expect(c?.getAttribute("aria-label")).toBe("renamed");
  });
});

describe("canvas portal lifetimes", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("a canvas no slot claims and no source holds is freed after a grace; a claim in time keeps it", () => {
    vi.useFakeTimers();
    const p = createCanvasPortals();
    const host = document.createElement("div");
    document.body.append(host);
    const release = p.claim("k", host, "x");
    const c = p.canvas("k");
    c.width = 640;
    c.height = 360;
    release();
    vi.advanceTimersByTime(FREE_AFTER_MS - 1);
    const again = p.claim("k", host, "x");
    expect(host.querySelector("canvas")).toBe(c);
    vi.advanceTimersByTime(FREE_AFTER_MS * 3);
    expect(p.canvas("k")).toBe(c);
    again();
    vi.advanceTimersByTime(FREE_AFTER_MS);
    expect([c.width, c.height]).toEqual([0, 0]);
    expect(c.isConnected).toBe(false);
    expect(p.canvas("k")).not.toBe(c);
    p.dispose();
  });

  it("a frame source's hold keeps the canvas with no slot; dispose frees everything", () => {
    vi.useFakeTimers();
    const p = createCanvasPortals();
    const hold = p.hold("k", 320);
    const c = p.canvas("k");
    c.width = 320;
    vi.advanceTimersByTime(FREE_AFTER_MS * 3);
    expect(p.canvas("k")).toBe(c);
    expect(c.isConnected).toBe(true);
    hold();
    hold();
    vi.advanceTimersByTime(FREE_AFTER_MS);
    expect(c.width).toBe(0);
    const kept = p.canvas("other");
    const h2 = p.hold("other");
    kept.width = 10;
    p.dispose();
    expect(kept.width).toBe(0);
    expect(kept.isConnected).toBe(false);
    h2();
  });

  it("one source draws a key's canvas: the highest rank, the first on a tie; the next takes over", () => {
    const p = createCanvasPortals();
    const thumb = p.hold("k", 320);
    expect(thumb.drawing()).toBe(true);
    const live = p.hold("k", 1920);
    const live2 = p.hold("k", 1920);
    expect([thumb.drawing(), live.drawing(), live2.drawing()]).toEqual([false, true, false]);
    live();
    expect([thumb.drawing(), live2.drawing()]).toEqual([false, true]);
    live2.setRank(100);
    expect([thumb.drawing(), live2.drawing()]).toEqual([true, false]);
    expect(live.drawing()).toBe(false);
    p.dispose();
  });
});
