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

  it("tells the user to hold", () => {
    const { b } = setup();
    expect(b).toHaveAccessibleDescription("Hold to confirm");
  });
});
