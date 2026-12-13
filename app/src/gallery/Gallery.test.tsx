import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Gallery } from "./Gallery";

describe("Gallery (visual stories)", () => {
  it("shows one story per primitive", () => {
    render(<Gallery />);
    for (const name of [
      "Button", "CommitButton", "HoldButton", "Toggle3", "EmptyState", "ErrorState", "Skeleton",
      "NextLane", "CopyButton", "ReceiptPill", "HostOnlyNote", "IntentChip", "AskCindro",
    ]) {
      expect(screen.getByRole("region", { name })).toBeInTheDocument();
    }
  });
});
