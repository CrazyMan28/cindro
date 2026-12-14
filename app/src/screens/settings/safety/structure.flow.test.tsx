/**
 * P06 review fixes: Safety's shape. Problems lead (a needs-you strip, only when there are any),
 * then the step ladder, always open, then Standing OKs and Restore points; the rarer sections
 * and Account access wait under More (P07's Vault goes between). About ten things to touch with
 * nothing open; Esc closes a section; the Safety tile says what needs a look; a bot's own step
 * and its problems live on its page.
 */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { roleLink, sent } from "../../../../tests/unit/harness/connectedCore";
import { modeState, openSafety, safetyCore } from "../../../../tests/unit/harness/safetyCore";

beforeEach(() => {
  localStorage.clear();
});

const ISSUES = [
  { code: "reviewer_inactive", severity: "error", title: "Auto-review needs attention", detail: "The reviewer is inactive.", recovery: "reviewer" },
  { code: "emergency_stop", severity: "error", title: "Emergency stop is active", detail: "Execution remains stopped.", recovery: "advanced" },
  { bot_id: "scout", code: "bot_stage", severity: "warning", title: "A bot has an explicit restriction", detail: "Scout uses the observe stage.", recovery: "access" },
];

const regionNames = (panel: HTMLElement) =>
  within(panel)
    .queryAllByRole("region")
    .map((r) => r.getAttribute("aria-label") ?? document.getElementById(r.getAttribute("aria-labelledby") ?? "")?.textContent ?? "");

/** What Tab stops on: each control once, a radio group once. */
function tabStops(root: HTMLElement): HTMLElement[] {
  const all = [...root.querySelectorAll<HTMLElement>("button, input, select, textarea, a[href], [role='switch']")];
  return all.filter((el) => !(el.getAttribute("role") === "radio" && el.tabIndex < 0) && !el.closest("[hidden]"));
}

describe("Safety's shape", () => {
  it("problems, the ladder, Standing OKs, Restore points and P07's Vault; the rest under More", async () => {
    const { panel } = await openSafety(safetyCore());
    await within(panel).findByRole("radiogroup", { name: "How much bots do alone" });
    await waitFor(() => {
      expect(regionNames(panel)).toEqual(["Safety check", "How much bots do alone", "Standing OKs", "Restore points", "Vault"]);
    });
    const more = within(panel).getByRole("button", { name: "More" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    expect(within(panel).queryByRole("button", { name: /^Account access/ })).toBeNull();
    fireEvent.click(more);
    await waitFor(() => {
      expect(regionNames(panel)).toEqual([
        "Safety check",
        "How much bots do alone",
        "Standing OKs",
        "Restore points",
        "Vault",
        "Safety reviewer",
        "House rules",
        "Off switches",
        "Activity record",
      ]);
    });
    expect(within(panel).getByRole("button", { name: /^Account access/ })).toBeInTheDocument();
  });

  it("about ten things to touch with nothing open, the problem first", async () => {
    const { panel } = await openSafety(safetyCore());
    await within(panel).findByRole("radiogroup", { name: "How much bots do alone" });
    await within(panel).findByText(/standing OK/);
    const stops = tabStops(panel);
    expect(stops.length).toBeLessThanOrEqual(10);
    const check = within(panel).getByRole("region", { name: "Safety check" });
    const afterComputer = stops.find((el) => el.getAttribute("role") !== "switch");
    expect(afterComputer && check.contains(afterComputer)).toBe(true);
  });

  it("the needs-you strip: the first problem's fix leads; See all shows the rest", async () => {
    const c = safetyCore();
    c.handle("security.overview", () => ({ ...modeState(), operational: false, issues: ISSUES }));
    const { panel } = await openSafety(c);
    const strip = await within(panel).findByRole("region", { name: "Safety check" });
    expect(await within(strip).findByText("The Safety reviewer isn't on")).toBeInTheDocument();
    expect(within(strip).getByRole("button", { name: "Set up the Safety reviewer" })).toBeInTheDocument();
    expect(within(strip).queryByText("STOP is on")).toBeNull();
    fireEvent.click(within(strip).getByRole("button", { name: "See all 3" }));
    expect(within(strip).getByText("STOP is on")).toBeInTheDocument();
    expect(within(strip).getByText("Scout is held back while it's new")).toBeInTheDocument();
  });

  it("no problems: All good, and nothing to press there", async () => {
    const c = safetyCore();
    c.handle("security.overview", () => ({ ...modeState(), operational: true, issues: [] }));
    const { panel } = await openSafety(c);
    const strip = await within(panel).findByRole("region", { name: "Safety check" });
    expect(await within(strip).findByText("All good")).toBeInTheDocument();
    expect(within(strip).queryAllByRole("button")).toEqual([]);
  });

  it("the ladder is always open; Use this shows once the choice differs", async () => {
    const { c, panel } = await openSafety(safetyCore());
    const r = await within(panel).findByRole("region", { name: "How much bots do alone" });
    const steps = await within(r).findByRole("radiogroup", { name: "How much bots do alone" });
    expect(within(r).queryByRole("button", { name: "Use this" })).toBeNull();
    fireEvent.click(within(steps).getByRole("radio", { name: "Ask first" }));
    fireEvent.click(within(r).getByRole("button", { name: "Use this" }));
    await waitFor(() => { expect(sent(c, "policy.mode.set")).toEqual([{ mode: "Ask" }]); });
  });

  it("a fix under More opens More and its section", async () => {
    const { panel } = await openSafety(safetyCore());
    const strip = await within(panel).findByRole("region", { name: "Safety check" });
    fireEvent.click(await within(strip).findByRole("button", { name: "Set up the Safety reviewer" }));
    expect(within(panel).getByRole("button", { name: "More" })).toHaveAttribute("aria-expanded", "true");
    const reviewer = await within(panel).findByRole("region", { name: "Safety reviewer" });
    expect(within(reviewer).getByRole("button", { name: "Close Safety reviewer" })).toBeInTheDocument();
  });

  it("Esc closes an open section and puts focus back on its Open", async () => {
    const { panel } = await openSafety(safetyCore());
    const r = await within(panel).findByRole("region", { name: "Standing OKs" });
    fireEvent.click(await within(r).findByRole("button", { name: "Open Standing OKs" }));
    const inside = await within(r).findByRole("button", { name: "Revoke Cindro's OK to add calendar events" });
    fireEvent.keyDown(inside, { key: "Escape" });
    const toggle = within(r).getByRole("button", { name: "Open Standing OKs" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveFocus();
    expect(screen.getByRole("dialog", { name: "Cindro" })).toBeInTheDocument();
  });

  it("a bot with its own step: one line here; the choice is on its page", async () => {
    const { panel } = await openSafety(safetyCore());
    const r = await within(panel).findByRole("region", { name: "How much bots do alone" });
    expect(await within(r).findByText("Scout has its own step.")).toBeInTheDocument();
    expect(within(panel).queryByRole("combobox")).toBeNull();
    expect(within(r).getByRole("button", { name: "Open Scout's page" })).toBeInTheDocument();
  });

  it("a bot's problem opens its page", async () => {
    const c = safetyCore();
    c.handle("security.overview", () => ({ ...modeState(), operational: false, issues: [ISSUES[2]] }));
    c.handle("bots.list", () => ({
      bots: [
        { id: "exec", name: "Cindro", kind: "executive", standing_session_id: "s_exec" },
        { id: "scout", name: "Scout", kind: "specialist", standing_session_id: "s_scout" },
      ],
    }));
    c.handle("bots.panel", (p) => ({ bot: { id: p.id, name: "Scout" }, standing_session_id: "s_scout", activity: { label: "Idle" }, computer: { state: "none" }, tasks: [], library: { files: [], root: "", memories: 0, skills: [] }, suggestions: [] }));
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1280 });
    window.dispatchEvent(new Event("resize"));
    const { panel } = await openSafety(c);
    const strip = await within(panel).findByRole("region", { name: "Safety check" });
    fireEvent.click(await within(strip).findByRole("button", { name: "Open Scout's page" }));
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Cindro" })).toBeNull(); });
    expect(await screen.findByRole("region", { name: "Scout's panel" })).toBeInTheDocument();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1024 });
    window.dispatchEvent(new Event("resize"));
  });
});

describe("Safety outside its panel", () => {
  it("the Safety tile says how many things need a look", async () => {
    const { panel } = await openSafety(safetyCore());
    await within(panel).findByRole("region", { name: "Safety check" });
    const tile = await screen.findByRole("button", { name: /^Safety/ });
    await waitFor(() => { expect(tile).toHaveTextContent("1 thing needs a look"); });
    expect(tile).toHaveAttribute("data-alert", "true");
  });

  it("on a phone, the toggle names Core's computer", async () => {
    const c = safetyCore();
    const { panel } = await openSafety(c, roleLink(c, "phone"));
    expect(await within(panel).findByRole("switch", { name: "Let Cindro use cindro-core" })).toBeInTheDocument();
  });
});
