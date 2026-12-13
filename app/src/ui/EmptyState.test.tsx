import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { type Action, EmptyState, type EmptyStateProps } from "./EmptyState";
import { ErrorState, type ErrorStateProps } from "./ErrorState";

describe("EmptyState", () => {
  it("names what is empty and offers the action in place", () => {
    const fn = vi.fn();
    render(<EmptyState title="Only your executive so far" action={{ label: "Hire a bot", onClick: fn }} />);
    expect(screen.getByText("Only your executive so far")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Hire a bot" }));
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("requires an action (type)", () => {
    expectTypeOf<Pick<EmptyStateProps, "action">>().toEqualTypeOf<{ action: Action }>();
    // Type-checked only (never rendered): an empty state without an action is a dead end.
    // @ts-expect-error action is required
    const deadEnd = () => <EmptyState title="Nothing here" />;
    expect(typeof deadEnd).toBe("function");
  });
});

describe("ErrorState", () => {
  it("says what happened, why, and one fix", () => {
    const fn = vi.fn();
    render(
      <ErrorState
        what="Couldn't load your bots"
        why="cindro-core isn't reachable"
        action={{ label: "Retry", onClick: fn }}
      />,
    );
    const region = screen.getByRole("alert");
    expect(region).toHaveTextContent("Couldn't load your bots");
    expect(region).toHaveTextContent("cindro-core isn't reachable");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("requires what, why and an action (type)", () => {
    expectTypeOf<Pick<ErrorStateProps, "action" | "what" | "why">>().toEqualTypeOf<{
      action: Action;
      what: string;
      why: string;
    }>();
  });
});
