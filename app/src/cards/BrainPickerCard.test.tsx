/** S11 the brain picker: ready first, one API key tile with vendor chips, keys, and an empty state with a way on. */
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Provider } from "../protocol/contractA/methods/onboarding";
import { BrainPickerCard } from "./BrainPickerCard";

const P: Provider[] = [
  { id: "chatgpt", label: "Codex", status: "Sign in to Codex on cindro-core.", available: false, models: [] },
  { id: "claude", label: "Claude Code", status: "Claude Code sign-in has not been verified.", available: false, models: [] },
  { id: "api:openai", label: "openai", status: "Configure the API key in provider settings.", available: false, models: [] },
  { id: "api:anthropic", label: "anthropic", status: "", available: true, models: [{ id: "m", label: "m", efforts: [] }] },
];

const group = () => screen.getByRole("radiogroup", { name: "Brain" });
const names = () => within(group()).getAllByRole("radio").map((r) => r.textContent);

describe("BrainPickerCard", () => {
  it("puts ready brains first, folds every API brain into one tile, and never shows Core's words", () => {
    render(<BrainPickerCard providers={P} picked={undefined} onPick={vi.fn()} onRecheck={vi.fn()} />);
    expect(names()).toEqual(["API keyReady", "ChatGPTNot signed in", "Claude CodeNot signed in"]);
    expect(document.body.textContent).not.toMatch(/provider|cindro-core|Configure/);
  });

  it("arrows, Home and End move the choice and the focus together", () => {
    const pick = vi.fn();
    const { rerender } = render(<BrainPickerCard providers={P} picked="chatgpt" onPick={pick} onRecheck={vi.fn()} />);
    const chatgpt = within(group()).getByRole("radio", { name: /^ChatGPT/ });
    expect(chatgpt).toHaveAttribute("tabindex", "0");
    fireEvent.keyDown(chatgpt, { key: "ArrowRight" });
    expect(pick).toHaveBeenLastCalledWith("claude");
    expect(within(group()).getByRole("radio", { name: /^Claude Code/ })).toHaveFocus();
    fireEvent.keyDown(chatgpt, { key: "Home" });
    expect(pick).toHaveBeenLastCalledWith("api:anthropic");
    fireEvent.keyDown(chatgpt, { key: "End" });
    expect(pick).toHaveBeenLastCalledWith("claude");
    rerender(<BrainPickerCard providers={P} picked="claude" onPick={pick} onRecheck={vi.fn()} />);
    fireEvent.keyDown(within(group()).getByRole("radio", { name: /^Claude Code/ }), { key: "ArrowRight" });
    expect(pick).toHaveBeenLastCalledWith("api:anthropic");
  });

  it("the API key tile picks a ready vendor, then shows the vendors as chips", () => {
    const pick = vi.fn();
    const { rerender } = render(<BrainPickerCard providers={P} picked={undefined} onPick={pick} onRecheck={vi.fn()} />);
    expect(screen.queryByRole("radiogroup", { name: "Which one" })).toBeNull();
    fireEvent.click(within(group()).getByRole("radio", { name: /^API key/ }));
    expect(pick).toHaveBeenLastCalledWith("api:anthropic");
    rerender(<BrainPickerCard providers={P} picked="api:anthropic" onPick={pick} onRecheck={vi.fn()} />);
    const vendors = screen.getByRole("radiogroup", { name: "Which one" });
    const openai = within(vendors).getByRole("radio", { name: "OpenAI" });
    expect(openai).toHaveAccessibleDescription("Needs a key");
    expect(within(vendors).getByRole("radio", { name: "Anthropic" })).toHaveAttribute("aria-checked", "true");
    fireEvent.keyDown(within(vendors).getByRole("radio", { name: "Anthropic" }), { key: "ArrowLeft" });
    expect(pick).toHaveBeenLastCalledWith("api:openai");
    expect(openai).toHaveFocus();
  });

  it("no brains yet: says so, with Check again", () => {
    const recheck = vi.fn();
    render(<BrainPickerCard providers={[]} picked={undefined} onPick={vi.fn()} onRecheck={recheck} />);
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    expect(recheck).toHaveBeenCalledOnce();
  });
});
