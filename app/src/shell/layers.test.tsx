/** F09: Esc closes the top layer only and never stops work (DESIGN §3.5, BRIEF §4). */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { useLayer } from "./layerStack";
import { LayerProvider } from "./layers";

function Layer({ name, onClose }: { name: string; onClose: () => void }) {
  useLayer(onClose);
  return <div>{name}</div>;
}

function Both({ a, b }: { a: () => void; b: () => void }) {
  const [showB, setShowB] = useState(true);
  return (
    <LayerProvider>
      <Layer name="A" onClose={a} />
      {showB && <Layer name="B" onClose={() => { b(); setShowB(false); }} />}
    </LayerProvider>
  );
}

describe("layers and Esc", () => {
  it("Esc closes only the top layer, then the next", () => {
    const a = vi.fn();
    const b = vi.fn();
    render(<Both a={a} b={b} />);
    act(() => { fireEvent.keyDown(window, { key: "Escape" }); });
    expect(b).toHaveBeenCalledOnce();
    expect(a).not.toHaveBeenCalled();
    expect(screen.queryByText("B")).toBeNull();
    act(() => { fireEvent.keyDown(window, { key: "Escape" }); });
    expect(a).toHaveBeenCalledOnce();
  });

  it("Esc with no layer open does nothing", () => {
    render(<LayerProvider><span>x</span></LayerProvider>);
    expect(() => { fireEvent.keyDown(window, { key: "Escape" }); }).not.toThrow();
  });

  it("other keys don't close layers; a handled Esc is not seen twice", () => {
    const a = vi.fn();
    render(<LayerProvider><Layer name="A" onClose={a} /></LayerProvider>);
    fireEvent.keyDown(window, { key: "Enter" });
    expect(a).not.toHaveBeenCalled();
    const ev = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    act(() => { window.dispatchEvent(ev); });
    expect(a).toHaveBeenCalledOnce();
    expect(ev.defaultPrevented).toBe(true);
  });
});
