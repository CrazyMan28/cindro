import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HostOnlyNote } from "./HostOnlyNote";

describe("HostOnlyNote", () => {
  it("says some options live on cindro-core, and explains on request", () => {
    render(<HostOnlyNote />);
    expect(screen.getByText("Some options are only on cindro-core itself")).toBeVisible();
    const more = screen.getByRole("button", { name: "About this device" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(more);
    expect(more).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/connects to cindro-core/)).toBeVisible();
  });
});
