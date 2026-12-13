import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CommitButton } from "./CommitButton";

const EFFECT = "stop 3 tasks, pause 2 routines, deny 1 pending OK";

describe("CommitButton", () => {
  it("always describes its effect to assistive tech", () => {
    render(<CommitButton effect={EFFECT} onClick={() => undefined}>Stop everything</CommitButton>);
    expect(screen.getByRole("button", { name: "Stop everything" })).toHaveAccessibleDescription(
      `This will: ${EFFECT}`,
    );
  });

  it("shows 'This will: …' on focus and hover, and hides it again", () => {
    render(<CommitButton effect={EFFECT} onClick={() => undefined}>Stop everything</CommitButton>);
    const b = screen.getByRole("button", { name: "Stop everything" });
    const line = screen.getByText(`This will: ${EFFECT}`);
    expect(line).not.toBeVisible();
    fireEvent.focus(b);
    expect(line).toBeVisible();
    fireEvent.blur(b);
    expect(line).not.toBeVisible();
    fireEvent.pointerEnter(b);
    expect(line).toBeVisible();
    fireEvent.pointerLeave(b);
    expect(line).not.toBeVisible();
  });

  it("shows the effect inline on compact", () => {
    render(<CommitButton inline effect={EFFECT} onClick={() => undefined}>Stop everything</CommitButton>);
    expect(screen.getByText(`This will: ${EFFECT}`)).toBeVisible();
  });

  it("commits on click", () => {
    const fn = vi.fn();
    render(<CommitButton effect={EFFECT} onClick={fn}>Stop everything</CommitButton>);
    fireEvent.click(screen.getByRole("button", { name: "Stop everything" }));
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
