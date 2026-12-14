/**
 * L02 the Code stage when xterm can't load (a stale chunk, a packaging slip): the Stage stays,
 * and the terminal's lines show in a plain, visible list (PLAN L02 build notes).
 */
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { codeCore } from "../../../tests/unit/harness/codeCore";
import { openStage } from "../../../tests/unit/harness/stageCore";

vi.mock("@xterm/xterm", () => {
  throw new Error("Failed to fetch dynamically imported module");
});
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class {} }));
vi.mock("@xterm/xterm/css/xterm.css", () => ({}));

describe("the Code stage without xterm", () => {
  it("keeps the Stage and shows the lines in a visible list", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    openStage("/team/forge/task/code", codeCore());
    const code = await screen.findByRole("region", { name: "Forge's code" });
    const log = await within(code).findByRole("log", { name: "Claude Code's terminal" });
    await waitFor(() => { expect(log).toHaveTextContent("▸ Running tests"); });
    await waitFor(() => { expect(log).toHaveAttribute("data-shown", "true"); });
    expect(within(code).getByRole("textbox", { name: "Tell Claude Code something…" })).toBeInTheDocument();
  });
});
