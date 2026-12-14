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

  it("third state: waiting for your OK (busy, not clickable)", () => {
    const fn = vi.fn();
    render(<Toggle3 label="Use my real screen" value="pending" onChange={fn} />);
    const s = screen.getByRole("switch", { name: "Use my real screen" });
    expect(s).toHaveAttribute("aria-busy", "true");
    expect(s).toHaveAttribute("data-state", "pending");
    expect(s).toHaveAccessibleDescription("Waiting for your OK");
    expect(screen.getByText("Waiting for your OK")).toBeVisible();
    fireEvent.click(s);
    expect(fn).not.toHaveBeenCalled();
  });

  it("the whole row is the target: clicking the label flips it", () => {
    const fn = vi.fn();
    render(<Toggle3 label="Files" value="off" onChange={fn} />);
    fireEvent.click(screen.getByText("Files"));
    expect(fn).toHaveBeenCalledWith(true);
    expect(fn).toHaveBeenCalledOnce();
  });

  it("a click on the switch itself flips it once", () => {
    const fn = vi.fn();
    render(<Toggle3 label="Files" value="on" onChange={fn} />);
    fireEvent.click(screen.getByRole("switch", { name: "Files" }));
    expect(fn).toHaveBeenCalledOnce();
    expect(fn).toHaveBeenCalledWith(false);
  });

  it("a hint says what it does, under the label, and describes the switch", () => {
    render(<Toggle3 label="Files" hint="Read and change the files you share" value="off" onChange={vi.fn()} />);
    const s = screen.getByRole("switch", { name: "Files" });
    expect(s).toHaveAccessibleDescription("Read and change the files you share");
  });

  it("while waiting, the hint and the waiting words both describe it, and the label stays clickable but inert", () => {
    const fn = vi.fn();
    render(<Toggle3 label="Files" hint="Read and change the files you share" value="pending" onChange={fn} />);
    const s = screen.getByRole("switch", { name: "Files" });
    expect(s).toHaveAccessibleDescription("Read and change the files you share Waiting for your OK");
    fireEvent.click(screen.getByText("Files"));
    expect(fn).not.toHaveBeenCalled();
  });
});
