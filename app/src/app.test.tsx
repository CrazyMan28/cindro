import { render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { describe, expect, it } from "vitest";
import { App } from "./app";

describe("App (root)", () => {
  it("renders the root landmark with the product name", () => {
    render(
      <StrictMode>
        <App />
      </StrictMode>,
    );

    const main = screen.getByRole("main");
    expect(main).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Cindro" })).toBeInTheDocument();
  });
});
