import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokens } from "../design/tokens";
import { HoldButton } from "./HoldButton";

describe("HoldButton", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const setup = () => {
    const onHold = vi.fn();
    render(<HoldButton onHold={onHold}>STOP</HoldButton>);
    return { onHold, b: screen.getByRole("button", { name: /STOP/ }) };
  };

  it("fires only after the full hold (600 ms from tokens)", () => {
    expect(tokens.motion.hold).toBe(600);
    const { onHold, b } = setup();
    fireEvent.pointerDown(b);
    expect(b).toHaveAttribute("data-holding", "true");
    act(() => { vi.advanceTimersByTime(599); });
    expect(onHold).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(onHold).toHaveBeenCalledTimes(1);
  });

  it("does nothing while disabled", () => {
    const onHold = vi.fn();
    render(<HoldButton onHold={onHold} disabled>Approve</HoldButton>);
    const b = screen.getByRole("button", { name: /Approve/ });
    expect(b).toBeDisabled();
    fireEvent.pointerDown(b);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(onHold).not.toHaveBeenCalled();
  });

  it("cancels when released early", () => {
    const { onHold, b } = setup();
    fireEvent.pointerDown(b);
    act(() => { vi.advanceTimersByTime(300); });
    fireEvent.pointerUp(b);
    expect(b).toHaveAttribute("data-holding", "false");
    act(() => { vi.advanceTimersByTime(1000); });
    expect(onHold).not.toHaveBeenCalled();
  });

  it("cancels when the pointer leaves", () => {
    const { onHold, b } = setup();
    fireEvent.pointerDown(b);
    fireEvent.pointerLeave(b);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(onHold).not.toHaveBeenCalled();
  });

  it("holds from the keyboard too (Space or Enter held)", () => {
    const { onHold, b } = setup();
    fireEvent.keyDown(b, { key: " " });
    act(() => { vi.advanceTimersByTime(600); });
    expect(onHold).toHaveBeenCalledTimes(1);
    fireEvent.keyUp(b, { key: " " });
    fireEvent.keyDown(b, { key: "Enter" });
    act(() => { vi.advanceTimersByTime(200); });
    fireEvent.keyUp(b, { key: "Enter" });
    act(() => { vi.advanceTimersByTime(1000); });
    expect(onHold).toHaveBeenCalledTimes(1);
  });

  it("ignores key repeat and a plain click", () => {
    const { onHold, b } = setup();
    fireEvent.click(b);
    fireEvent.keyDown(b, { key: "Enter" });
    act(() => { vi.advanceTimersByTime(300); });
    fireEvent.keyDown(b, { key: "Enter", repeat: true });
    act(() => { vi.advanceTimersByTime(300); });
    expect(onHold).toHaveBeenCalledTimes(1);
  });

  it("has a compact stop tone for the frame's STOP (F09), and the default tone otherwise", () => {
    const { b } = setup();
    expect(b).toHaveAttribute("data-tone", "default");
    render(<HoldButton onHold={vi.fn()} tone="stop">Halt</HoldButton>);
    expect(screen.getByRole("button", { name: /Halt/ })).toHaveAttribute("data-tone", "stop");
  });

  it("tells the user to hold", () => {
    const { b } = setup();
    expect(b).toHaveAccessibleDescription("Hold to confirm");
  });

  it("is named by its label alone; the hint is only its description", () => {
    const { b } = setup();
    expect(b).toHaveAccessibleName("STOP");
  });

  it("draws an empty track under the ring that fills", () => {
    const { b } = setup();
    const svg = b.querySelector("svg");
    expect(svg).toHaveAttribute("aria-hidden", "true");
    const [track, fill] = Array.from(svg?.querySelectorAll("circle") ?? []);
    expect(track).toBeDefined();
    expect(fill).toBeDefined();
    // Both circles share one geometry, normalised so the fill's dash runs 0..100.
    for (const c of [track, fill]) {
      expect(c).toHaveAttribute("pathLength", "100");
      expect(c).toHaveAttribute("r", "15.9");
    }
    expect(track?.getAttribute("class")).toBeTruthy();
    expect(track?.getAttribute("class")).not.toBe(fill?.getAttribute("class"));
  });

  it("shows no countdown when motion is full", () => {
    const { b } = setup();
    fireEvent.pointerDown(b);
    expect(b).not.toHaveTextContent(/Hold · /);
  });

  describe("under reduced motion (DESIGN §7.5: a numeric countdown)", () => {
    afterEach(() => {
      delete document.documentElement.dataset.motion;
      vi.unstubAllGlobals();
    });

    it("counts the hold down in text while held (Cindro sheet setting)", () => {
      document.documentElement.dataset.motion = "reduced";
      const { onHold, b } = setup();
      expect(b).not.toHaveTextContent(/Hold · /);
      fireEvent.pointerDown(b);
      expect(b).toHaveTextContent("Hold · 0.6 s");
      act(() => { vi.advanceTimersByTime(200); });
      expect(b).toHaveTextContent("Hold · 0.4 s");
      fireEvent.pointerUp(b);
      expect(b).not.toHaveTextContent(/Hold · /);
      expect(onHold).not.toHaveBeenCalled();
    });

    it("follows the OS setting too (prefers-reduced-motion)", () => {
      vi.stubGlobal("matchMedia", (q: string) => ({
        matches: q.includes("prefers-reduced-motion: reduce"),
        media: q,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }));
      const { b } = setup();
      fireEvent.pointerDown(b);
      expect(b).toHaveTextContent("Hold · 0.6 s");
    });
  });
});
