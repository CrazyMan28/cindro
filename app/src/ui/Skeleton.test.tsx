import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Skeleton } from "./Skeleton";

const content = <p>Real content</p>;

describe("Skeleton", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("shows nothing (and no sample data) for the first 150 ms", () => {
    render(<Skeleton loading onRetry={() => undefined}>{content}</Skeleton>);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByText("Real content")).toBeNull();
    act(() => { vi.advanceTimersByTime(149); });
    expect(screen.queryByRole("status")).toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(screen.getByRole("status", { name: "Loading" })).toBeInTheDocument();
  });

  it("never flashes when the data is quick", () => {
    const { rerender } = render(<Skeleton loading onRetry={() => undefined}>{content}</Skeleton>);
    act(() => { vi.advanceTimersByTime(100); });
    rerender(<Skeleton loading={false} onRetry={() => undefined}>{content}</Skeleton>);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText("Real content")).toBeVisible();
  });

  it("stays at least 300 ms once shown", () => {
    const { rerender } = render(<Skeleton loading onRetry={() => undefined}>{content}</Skeleton>);
    act(() => { vi.advanceTimersByTime(200); }); // shown at 150
    rerender(<Skeleton loading={false} onRetry={() => undefined}>{content}</Skeleton>);
    expect(screen.getByRole("status", { name: "Loading" })).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(249); }); // 449
    expect(screen.queryByText("Real content")).toBeNull();
    act(() => { vi.advanceTimersByTime(1); }); // 450 = 150 + 300
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText("Real content")).toBeVisible();
  });

  it("after 8 s says Core is slow and offers Retry", () => {
    const retry = vi.fn();
    render(<Skeleton loading onRetry={retry}>{content}</Skeleton>);
    act(() => { vi.advanceTimersByTime(7999); });
    expect(screen.queryByText("Still loading · cindro-core is slow")).toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(screen.getByText("Still loading · cindro-core is slow")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
