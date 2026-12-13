/** F12 (DESIGN shared element #5): one canvas per key moves between slots without a remount. */
import { act, render } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { CanvasPortalProvider, CanvasSlot } from "./CanvasPortal";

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
});
