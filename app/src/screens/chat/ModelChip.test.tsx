/** The model chip (S04, DESIGN §6.5): the model that runs; a fallback is marked, and a tap explains it. */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ModelChip } from "./ModelChip";

describe("ModelChip", () => {
  it("shows the running model, quietly, when it is the one asked for", () => {
    render(<ModelChip model="big-model" instead={undefined} />);
    expect(screen.getByLabelText("Model")).toHaveTextContent("big-model");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("marks a fallback, and a tap says what runs instead and that Core gives no reason yet", () => {
    render(<ModelChip model="small-model" instead="big-model" />);
    const chip = screen.getByRole("button", { name: /small-model/ });
    expect(chip).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(chip);
    expect(chip).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Running small-model instead of big-model. Cindro Core doesn't say why yet.")).toBeInTheDocument();
  });
});
