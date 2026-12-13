/**
 * F09: the ConnectionPill states (PLAN F09, P.offline-state, MOTION §5 "a quiet Reconnecting… in
 * the status pill, never a modal"). Every state that isn't connected has one action.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ConnectionPill, type PillProps } from "./ConnectionPill";

const base: PillProps = { state: "connected", nextRetryAt: undefined, waiting: 0, now: 10_000, onRetry: vi.fn(), onConnect: vi.fn() };
const pill = (p: Partial<PillProps>) => render(<ConnectionPill {...base} {...p} />);

describe("ConnectionPill", () => {
  it("connected is quiet: a word and no button", () => {
    pill({ state: "connected" });
    expect(screen.getByRole("status")).toHaveTextContent("Connected");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("connecting", () => {
    pill({ state: "connecting" });
    expect(screen.getByRole("status")).toHaveTextContent("Connecting…");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("offline counts down to the next try and offers Retry now", () => {
    const onRetry = vi.fn();
    pill({ state: "offline", nextRetryAt: 13_200, onRetry });
    expect(screen.getByRole("status")).toHaveTextContent("Reconnecting in 4 s");
    fireEvent.click(screen.getByRole("button", { name: "Retry now" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("offline with messages waiting says how many", () => {
    pill({ state: "offline", nextRetryAt: 11_000, waiting: 3 });
    expect(screen.getByRole("status")).toHaveTextContent("Reconnecting in 1 s · 3 waiting");
  });

  it("offline with no retry scheduled says Reconnecting…", () => {
    pill({ state: "offline", nextRetryAt: undefined });
    expect(screen.getByRole("status")).toHaveTextContent("Reconnecting…");
    expect(screen.getByRole("button", { name: "Retry now" })).toBeInTheDocument();
  });

  it("a refused key offers Repair", () => {
    const onConnect = vi.fn();
    pill({ state: "no_token", onConnect });
    expect(screen.getByRole("status")).toHaveTextContent("Key not accepted");
    fireEvent.click(screen.getByRole("button", { name: "Repair" }));
    expect(onConnect).toHaveBeenCalledOnce();
  });

  it("a blocked device offers Pair again", () => {
    pill({ state: "blocked" });
    expect(screen.getByRole("status")).toHaveTextContent("Blocked by Cindro Core");
    expect(screen.getByRole("button", { name: "Pair again" })).toBeInTheDocument();
  });

  it("no link at all offers Connect", () => {
    const onConnect = vi.fn();
    pill({ state: "none", onConnect });
    expect(screen.getByRole("status")).toHaveTextContent("Not connected");
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(onConnect).toHaveBeenCalledOnce();
  });

  it("idle reads the same as no link", () => {
    pill({ state: "idle" });
    expect(screen.getByRole("status")).toHaveTextContent("Not connected");
  });

  it("announces state changes only, never each second of the countdown", () => {
    const spoken = () => {
      const region = screen.getByRole("status");
      const parts: string[] = [];
      const walk = (n: Node) => {
        if (n instanceof HTMLElement && n.getAttribute("aria-hidden") === "true") return;
        if (n.nodeType === Node.TEXT_NODE) parts.push(n.textContent ?? "");
        n.childNodes.forEach(walk);
      };
      walk(region);
      return parts.join("").trim();
    };
    const view = pill({ state: "offline", nextRetryAt: 14_000, now: 10_000 });
    const first = spoken();
    expect(first).not.toMatch(/\d+ s/);
    view.rerender(<ConnectionPill {...base} state="offline" nextRetryAt={14_000} now={11_000} />);
    expect(spoken()).toBe(first);
    expect(screen.getByRole("status")).toHaveTextContent("Reconnecting in 3 s");
  });

  it("is a polite live region, never an alert", () => {
    pill({ state: "offline" });
    expect(screen.getByRole("status")).toHaveAttribute("aria-live", "polite");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
