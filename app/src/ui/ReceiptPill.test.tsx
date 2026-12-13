import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ReceiptPill } from "./ReceiptPill";

describe("ReceiptPill", () => {
  it("joins the parts with a middle dot and carries its tone", () => {
    render(<ReceiptPill tone="done" parts={["Approved once", "by your phone", "10:42"]} />);
    const pill = screen.getByText("Approved once · by your phone · 10:42");
    expect(pill.closest("[data-tone]")).toHaveAttribute("data-tone", "done");
  });

  it("pairs the state glyph with the text", () => {
    render(<ReceiptPill tone="stopped" parts={["Stopped"]} />);
    expect(screen.getByText("Stopped").closest("[data-tone]")).toHaveTextContent("Stopped");
  });
});
