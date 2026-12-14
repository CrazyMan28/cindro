import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { describe, expect, it } from "vitest";
import { App } from "./app";

// F09 replaces F01's stub root with the frame; the details are in shell/Shell.test.tsx.
describe("App (root)", () => {
  it("renders the frame and the main landmark under StrictMode, with no link", async () => {
    render(
      <StrictMode>
        <App link={null} history={createMemoryHistory({ initialEntries: ["/home"] })} />
      </StrictMode>,
    );
    expect(await screen.findByRole("main")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Main" })).toBeInTheDocument();
  });
});
