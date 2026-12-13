import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Button } from "./Button";

describe("Button", () => {
  it("is a button with its label and a variant (secondary by default)", () => {
    render(<Button onClick={() => undefined}>Save</Button>);
    const b = screen.getByRole("button", { name: "Save" });
    expect(b).toHaveAttribute("data-variant", "secondary");
    expect(b).toHaveAttribute("type", "button");
  });

  it("supports every variant", () => {
    for (const v of ["primary", "secondary", "quiet", "danger"] as const) {
      const { unmount } = render(<Button variant={v} onClick={() => undefined}>{v}</Button>);
      expect(screen.getByRole("button", { name: v })).toHaveAttribute("data-variant", v);
      unmount();
    }
  });

  it("renders a static footnote and links it as the description", () => {
    render(
      <Button variant="primary" footnote="Opens your browser to sign in" onClick={() => undefined}>
        Sign in
      </Button>,
    );
    const b = screen.getByRole("button", { name: "Sign in" });
    expect(screen.getByText("Opens your browser to sign in")).toBeVisible();
    expect(b).toHaveAccessibleDescription("Opens your browser to sign in");
  });

  it("calls onClick, and not while disabled", () => {
    const fn = vi.fn();
    const { rerender } = render(<Button onClick={fn}>Go</Button>);
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    expect(fn).toHaveBeenCalledTimes(1);
    rerender(<Button onClick={fn} disabled>Go</Button>);
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
