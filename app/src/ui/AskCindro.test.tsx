import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AskCindro } from "./AskCindro";

describe("AskCindro", () => {
  it("pre-fills the executive's composer for this panel", () => {
    const fn = vi.fn();
    render(<AskCindro panel="Permissions" onAsk={fn} />);
    fireEvent.click(screen.getByRole("button", { name: "Ask Cindro instead" }));
    expect(fn).toHaveBeenCalledWith("Help me with Permissions: ");
  });
});
