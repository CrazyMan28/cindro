/** S11 setup cards: one shell, fields per kind, Use this / Skip, pills, waiting, errors (SETUP-CHAT §3). */
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ConnectorCard } from "../ConnectorCard";
import { SetupCard } from "./SetupCard";
import { CORE_KINDS, setupSpec, setupTitle } from "./kinds";

const base = { id: "c1", revision: 1, status: "pending" as const };

describe("SetupCard", () => {
  it("every Core kind has a plain title and a spec; an unknown kind has neither", () => {
    for (const k of CORE_KINDS) {
      expect(setupTitle({ ...base, kind: k })).not.toBe("");
      expect(setupSpec(k)).toBeDefined();
    }
    expect(CORE_KINDS).toEqual(expect.arrayContaining(["identity", "model", "bot", "bot_update", "bot_permission", "connector_access", "memory", "memory_edit", "memory_remove", "briefing", "objective", "connections", "pair", "device", "voice", "calls", "workspace", "permissions", "automation", "memory_review", "progress"]));
    expect(setupTitle({ ...base, kind: "bot", name: "Forge" })).toBe("Meet Forge");
    expect(setupTitle({ ...base, kind: "connections", service: "gmail" })).toBe("Connect Gmail");
    expect(setupSpec("something_new")).toBeUndefined();
  });

  it("an unknown kind renders the registry's notice, never a working Use this", () => {
    render(<SetupCard card={{ ...base, kind: "something_new" }} botName="Cindro" onApply={vi.fn()} onSkip={vi.fn()} />);
    expect(screen.getByText("Cindro sent something this app can't show yet")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Use this" })).toBeNull();
  });

  it("a memory card edits its text and sends only the change", () => {
    const apply = vi.fn();
    render(<SetupCard card={{ ...base, kind: "memory", text: "Likes tea", reason: "You said so" }} botName="Cindro" onApply={apply} onSkip={vi.fn()} />);
    const card = screen.getByRole("region", { name: "Keep this in mind" });
    expect(card).toHaveTextContent("You said so");
    fireEvent.change(within(card).getByRole("textbox", { name: "What to keep" }), { target: { value: "Likes green tea" } });
    fireEvent.click(within(card).getByRole("button", { name: "Use this" }));
    expect(apply).toHaveBeenCalledWith({ text: "Likes green tea" });
  });

  it("a briefing card picks its time from chips, or Other", () => {
    const apply = vi.fn();
    render(<SetupCard card={{ ...base, kind: "briefing", time: "08:00", days: "weekdays", tz: "Europe/London" }} botName="Cindro" onApply={apply} onSkip={vi.fn()} />);
    const times = screen.getByRole("radiogroup", { name: "Time" });
    expect(within(times).getByRole("radio", { name: "08:00" })).toBeChecked();
    fireEvent.click(within(times).getByRole("radio", { name: "07:30" }));
    fireEvent.click(screen.getByRole("button", { name: "Use this" }));
    expect(apply).toHaveBeenLastCalledWith({ time: "07:30" });
    fireEvent.click(within(times).getByRole("radio", { name: "Other" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Other time" }), { target: { value: "06:45" } });
    fireEvent.click(screen.getByRole("button", { name: "Use this" }));
    expect(apply).toHaveBeenLastCalledWith({ time: "06:45" });
  });

  it("applied is a Done pill that says what changed; dismissed is a quiet Skipped line; neither has buttons", () => {
    const { rerender } = render(<SetupCard card={{ ...base, kind: "memory", text: "Likes tea", status: "applied" }} botName="Cindro" announce onApply={vi.fn()} onSkip={vi.fn()} />);
    expect(screen.getByRole("status", { name: "Done · Keep this in mind · Likes tea" })).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<SetupCard card={{ ...base, kind: "memory", text: "x", status: "dismissed" }} botName="Cindro" announce onApply={vi.fn()} onSkip={vi.fn()} />);
    const line = screen.getByRole("status", { name: "Skipped · Keep this in mind" });
    expect(line).not.toHaveTextContent("■");
    expect(line).toHaveTextContent("–");
  });

  it("a pill seen again (a re-render, scrolling back) is not a live region", () => {
    render(<SetupCard card={{ ...base, kind: "memory", text: "x", status: "applied" }} botName="Cindro" onApply={vi.fn()} onSkip={vi.fn()} />);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText(/Done · Keep this in mind/)).toBeInTheDocument();
  });

  it("waiting for your OK, busy and Core's error", () => {
    const { rerender } = render(<SetupCard card={{ ...base, kind: "bot", name: "Forge", responsibilities: "Code" }} botName="Cindro" waiting onApply={vi.fn()} onSkip={vi.fn()} />);
    expect(screen.getByText("Waiting for your OK")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Use this" })).toBeNull();
    rerender(<SetupCard card={{ ...base, kind: "bot", name: "Forge" }} botName="Cindro" busy onApply={vi.fn()} onSkip={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Use this" })).toBeDisabled();
    rerender(<SetupCard card={{ ...base, kind: "bot", name: "Forge" }} botName="Cindro" error="Check the bot's name." onApply={vi.fn()} onSkip={vi.fn()} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Check the bot's name.");
  });

  it("a kind Core can't apply opens its place, named in plain words", () => {
    const apply = vi.fn();
    const place = vi.fn();
    const { rerender } = render(<SetupCard card={{ ...base, kind: "device" }} botName="Cindro" onApply={apply} onSkip={vi.fn()} onOpenPlace={place} />);
    fireEvent.click(screen.getByRole("button", { name: "Open device setup" }));
    expect(place).toHaveBeenCalledWith("device");
    expect(apply).not.toHaveBeenCalled();
    const labels: [string, string][] = [["workspace", "Open folders"], ["permissions", "Open Safety"], ["automation", "Open routines"], ["memory_review", "Open what I remember"], ["progress", "See what's set up"], ["voice", "Open voice setup"], ["pair", "Open phone setup"]];
    for (const [kind, name] of labels) {
      rerender(<SetupCard card={{ ...base, kind }} botName="Cindro" onApply={apply} onSkip={vi.fn()} onOpenPlace={place} />);
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
  });

  it("model, permission and access cards show what they change", () => {
    const { rerender } = render(<SetupCard card={{ ...base, kind: "model", provider: "api:openai", model: "model-b", effort: "high" }} botName="Cindro" onApply={vi.fn()} onSkip={vi.fn()} />);
    const lines = () => screen.getByRole("list", { name: "What this changes" });
    expect(lines()).toHaveTextContent("Brain: OpenAI API");
    expect(lines()).toHaveTextContent("Model: model-b");
    expect(lines()).toHaveTextContent("Effort: high");
    rerender(<SetupCard card={{ ...base, kind: "bot_permission", bot_id: "forge", tool: "shell", decision: "allow" }} botName="Cindro" onApply={vi.fn()} onSkip={vi.fn()} />);
    expect(lines()).toHaveTextContent("shell → allow");
    rerender(<SetupCard card={{ ...base, kind: "connector_access", bot_id: "forge", scope: "gmail", decision: "deny" }} botName="Cindro" onApply={vi.fn()} onSkip={vi.fn()} />);
    expect(lines()).toHaveTextContent("gmail → deny");
    rerender(<SetupCard card={{ ...base, kind: "memory_remove", text: "Old address" }} botName="Cindro" onApply={vi.fn()} onSkip={vi.fn()} />);
    expect(lines()).toHaveTextContent("Old address");
  });

  it("only a card marked as the one waiting on you glows", () => {
    const { container, rerender } = render(<SetupCard card={{ ...base, kind: "memory", text: "x" }} botName="Cindro" onApply={vi.fn()} onSkip={vi.fn()} />);
    expect(container.querySelector("[data-waiting='true']")).toBeNull();
    rerender(<SetupCard card={{ ...base, kind: "memory", text: "x" }} botName="Cindro" glow onApply={vi.fn()} onSkip={vi.fn()} />);
    expect(container.querySelector("[data-waiting='true']")).not.toBeNull();
  });

  it("Skip calls onSkip only", () => {
    const skip = vi.fn();
    const apply = vi.fn();
    render(<SetupCard card={{ ...base, kind: "memory", text: "x" }} botName="Cindro" onApply={apply} onSkip={skip} />);
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    expect(skip).toHaveBeenCalledTimes(1);
    expect(apply).not.toHaveBeenCalled();
  });
});

describe("ConnectorCard", () => {
  it("Read is fixed on, Write is a toggle that starts off; Connect asks only for what is on", () => {
    const connect = vi.fn();
    render(<ConnectorCard service="gmail" purpose="Read my mail" botName="Nova" onConnect={connect} onSkip={vi.fn()} />);
    const card = screen.getByRole("region", { name: "Connect Gmail" });
    const group = within(card).getByRole("group", { name: "What Nova may do in Gmail" });
    expect(within(group).getByText("Read")).toBeInTheDocument();
    expect(within(group).queryByRole("checkbox")).toBeNull();
    const write = within(group).getByRole("button", { name: "Write" });
    expect(write).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(within(card).getByRole("button", { name: "Connect Gmail" }));
    expect(connect).toHaveBeenLastCalledWith(["gmail"]);
    fireEvent.click(write);
    expect(write).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(card).getByRole("button", { name: "Connect Gmail" }));
    expect(connect).toHaveBeenLastCalledWith(["gmail", "gmail_compose"]);
  });

  it("a service with no write scope, or a connection that can't ask for one yet, shows Read only", () => {
    const { rerender } = render(<ConnectorCard service="calendar" onConnect={vi.fn()} onSkip={vi.fn()} />);
    expect(screen.getByText("Read")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Write" })).toBeNull();
    rerender(<ConnectorCard service="gmail" writable={false} onConnect={vi.fn()} onSkip={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Write" })).toBeNull();
  });

  it("wears the asking bot's face", () => {
    render(<ConnectorCard service="gmail" botName="Nova" botColor="#5b8def" botBody="drop" onConnect={vi.fn()} onSkip={vi.fn()} />);
    expect(screen.getByRole("img", { name: /^Nova/ })).toHaveAttribute("data-body", "drop");
  });
});
