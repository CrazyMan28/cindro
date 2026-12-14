import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Toggle3 } from "./Toggle3";

describe("Toggle3", () => {
  it("off → asks to turn on", () => {
    const fn = vi.fn();
    render(<Toggle3 label="Use my real screen" value="off" onChange={fn} />);
    const s = screen.getByRole("switch", { name: "Use my real screen" });
    expect(s).toHaveAttribute("aria-checked", "false");
    fireEvent.click(s);
    expect(fn).toHaveBeenCalledWith(true);
  });

  it("on → asks to turn off", () => {
    const fn = vi.fn();
    render(<Toggle3 label="Use my real screen" value="on" onChange={fn} />);
    const s = screen.getByRole("switch", { name: "Use my real screen" });
    expect(s).toHaveAttribute("aria-checked", "true");
    fireEvent.click(s);
    expect(fn).toHaveBeenCalledWith(false);
  });

  it("third state: waiting for your fingerprint (busy, not clickable)", () => {
    const fn = vi.fn();
    render(<Toggle3 label="Use my real screen" value="pending" onChange={fn} />);
    const s = screen.getByRole("switch", { name: "Use my real screen" });
    expect(s).toHaveAttribute("aria-busy", "true");
    expect(s).toHaveAttribute("data-state", "pending");
    expect(s).toHaveAccessibleDescription("Waiting for your fingerprint");
    expect(screen.getByText("Waiting for your fingerprint")).toBeVisible();
    fireEvent.click(s);
    expect(fn).not.toHaveBeenCalled();
  });

  it("its words are part of the target: clicking them flips it (P01 review)", () => {
    const fn = vi.fn();
    render(<Toggle3 label="Show notifications on this device" value="off" onChange={fn} />);
    fireEvent.click(screen.getByText("Show notifications on this device"));
    expect(fn).toHaveBeenCalledWith(true);
  });

  // S12 review: BRIEF §4 says a computer waits for "your phone"; the caller names who it waits for.
  it("names who it waits for", () => {
    render(<Toggle3 label="Use my real screen" value="pending" waiting="Waiting for your phone" onChange={vi.fn()} />);
    expect(screen.getByRole("switch", { name: "Use my real screen" })).toHaveAccessibleDescription("Waiting for your phone");
  });

  it("busy: a change is on its way, so presses wait for it, with no waiting words", () => {
    const fn = vi.fn();
    render(<Toggle3 label="Use my real screen" value="off" busy onChange={fn} />);
    const s = screen.getByRole("switch", { name: "Use my real screen" });
    expect(s).toHaveAttribute("aria-busy", "true");
    expect(s).toHaveAttribute("aria-checked", "false");
    fireEvent.click(s);
    expect(fn).not.toHaveBeenCalled();
    expect(screen.queryByText("Waiting for your fingerprint")).toBeNull();
  });

  it("its label is part of the hit area", () => {
    const fn = vi.fn();
    render(<Toggle3 label="Use my real screen" value="off" onChange={fn} />);
    fireEvent.click(screen.getByText("Use my real screen"));
    expect(fn).toHaveBeenCalledWith(true);
  });
});
