/** S11 setup cards: one shell, fields per kind, Use this / Later, pills, waiting, errors (SETUP-CHAT §3). */
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ConnectorCard } from "../ConnectorCard";
import { SetupCard } from "./SetupCard";
import { setupTitle } from "./kinds";

const base = { id: "c1", revision: 1, status: "pending" as const };

describe("SetupCard", () => {
  it("every Core kind has a plain title", () => {
    const kinds = ["identity", "model", "bot", "bot_update", "bot_permission", "connector_access", "memory", "memory_edit", "memory_remove", "briefing", "objective", "connections", "pair", "device", "voice", "calls", "workspace", "permissions", "automation", "memory_review", "progress"];
    for (const k of kinds) expect(setupTitle({ ...base, kind: k })).not.toBe("");
    expect(setupTitle({ ...base, kind: "bot", name: "Forge" })).toBe("Meet Forge");
    expect(setupTitle({ ...base, kind: "connections", service: "gmail" })).toBe("Connect Gmail");
    expect(setupTitle({ ...base, kind: "something_new" })).toBe("A setup step");
  });

  it("a memory card edits its text and sends only the change", () => {
    const apply = vi.fn();
    render(<SetupCard card={{ ...base, kind: "memory", text: "Likes tea", reason: "You said so" }} botName="Cindro" onApply={apply} onLater={vi.fn()} />);
    const card = screen.getByRole("region", { name: "Keep this in mind" });
    expect(card).toHaveTextContent("You said so");
    fireEvent.change(within(card).getByRole("textbox", { name: "What to keep" }), { target: { value: "Likes green tea" } });
    fireEvent.click(within(card).getByRole("button", { name: "Use this" }));
    expect(apply).toHaveBeenCalledWith({ text: "Likes green tea" });
  });

  it("a briefing card edits the time", () => {
    const apply = vi.fn();
    render(<SetupCard card={{ ...base, kind: "briefing", time: "08:00", days: "weekdays", tz: "Europe/London" }} botName="Cindro" onApply={apply} onLater={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Time"), { target: { value: "07:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Use this" }));
    expect(apply).toHaveBeenCalledWith({ time: "07:30" });
  });

  it("applied is a Done pill, dismissed is a Skipped line, and neither has buttons", () => {
    const { rerender } = render(<SetupCard card={{ ...base, kind: "memory", text: "x", status: "applied" }} botName="Cindro" onApply={vi.fn()} onLater={vi.fn()} />);
    expect(screen.getByRole("status", { name: "Done · Keep this in mind" })).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<SetupCard card={{ ...base, kind: "memory", text: "x", status: "dismissed" }} botName="Cindro" onApply={vi.fn()} onLater={vi.fn()} />);
    expect(screen.getByRole("status", { name: "Skipped · Keep this in mind" })).toBeInTheDocument();
  });

  it("waiting for your OK, busy and Core's error", () => {
    const { rerender } = render(<SetupCard card={{ ...base, kind: "bot", name: "Forge", responsibilities: "Code" }} botName="Cindro" waiting onApply={vi.fn()} onLater={vi.fn()} />);
    expect(screen.getByText("Waiting for your OK")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Use this" })).toBeNull();
    rerender(<SetupCard card={{ ...base, kind: "bot", name: "Forge" }} botName="Cindro" busy onApply={vi.fn()} onLater={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Use this" })).toBeDisabled();
    rerender(<SetupCard card={{ ...base, kind: "bot", name: "Forge" }} botName="Cindro" error="Check the bot's name." onApply={vi.fn()} onLater={vi.fn()} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Check the bot's name.");
  });

  it("a kind Core can't apply opens its place instead of calling Apply", () => {
    const apply = vi.fn();
    const place = vi.fn();
    render(<SetupCard card={{ ...base, kind: "device" }} botName="Cindro" onApply={apply} onLater={vi.fn()} onOpenPlace={place} />);
    fireEvent.click(screen.getByRole("button", { name: "Open device setup" }));
    expect(place).toHaveBeenCalledWith("device");
    expect(apply).not.toHaveBeenCalled();
  });

  it("Later calls onLater only", () => {
    const later = vi.fn();
    const apply = vi.fn();
    render(<SetupCard card={{ ...base, kind: "memory", text: "x" }} botName="Cindro" onApply={apply} onLater={later} />);
    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    expect(later).toHaveBeenCalledTimes(1);
    expect(apply).not.toHaveBeenCalled();
  });
});

describe("ConnectorCard", () => {
  it("scope ticks start Read on and Write off; Connect asks only for what is ticked", () => {
    const connect = vi.fn();
    render(<ConnectorCard service="gmail" purpose="Read my mail" onConnect={connect} onLater={vi.fn()} />);
    const card = screen.getByRole("region", { name: "Connect Gmail" });
    expect(within(card).getByRole("checkbox", { name: "Read" })).toBeChecked();
    expect(within(card).getByRole("checkbox", { name: "Write" })).not.toBeChecked();
    fireEvent.click(within(card).getByRole("button", { name: "Connect Gmail" }));
    expect(connect).toHaveBeenLastCalledWith(["gmail"]);
    fireEvent.click(within(card).getByRole("checkbox", { name: "Write" }));
    fireEvent.click(within(card).getByRole("button", { name: "Connect Gmail" }));
    expect(connect).toHaveBeenLastCalledWith(["gmail", "gmail_compose"]);
  });

  it("a service with no write scope shows Read only", () => {
    render(<ConnectorCard service="calendar" onConnect={vi.fn()} onLater={vi.fn()} />);
    expect(screen.getByRole("checkbox", { name: "Read" })).toBeChecked();
    expect(screen.queryByRole("checkbox", { name: "Write" })).toBeNull();
  });
});
