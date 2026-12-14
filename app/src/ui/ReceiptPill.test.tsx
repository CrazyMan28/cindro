import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ReceiptPill } from "./ReceiptPill";

describe("ReceiptPill", () => {
  it("joins the parts with a middle dot and carries its tone", () => {
    render(<ReceiptPill tone="done" parts={["Approved once", "by your phone", "10:42"]} />);
    const pill = screen.getByText("Approved once · by your phone · 10:42");
    expect(pill.closest("[data-tone]")).toHaveAttribute("data-tone", "done");
  });

  it("marks a deny with × and a withdrawal with a dash, not a media stop", () => {
    const { rerender } = render(<ReceiptPill tone="denied" parts={["Denied"]} />);
    expect(screen.getByText("×")).toBeInTheDocument();
    rerender(<ReceiptPill tone="withdrawn" parts={["Cancelled"]} />);
    expect(screen.getByText("–")).toBeInTheDocument();
  });

  it("keeps a long receipt on one line, with the whole text as its title", () => {
    const long = "Approved once · Let Cindro tidy the shared notes every evening · 10:42";
    render(<ReceiptPill tone="done" parts={[long]} />);
    expect(screen.getByTitle(long)).toBeInTheDocument();
  });

  it("pairs the state glyph with the text", () => {
    render(<ReceiptPill tone="stopped" parts={["Stopped"]} />);
    expect(screen.getByText("Stopped").closest("[data-tone]")).toHaveTextContent("Stopped");
  });
});
