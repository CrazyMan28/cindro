/**
 * P07: Settings › About. Under Core's version: Usage & limits, How much at once, Updates (not on
 * the phone; Update now only on Core's own computer) and Hooks (Core's own computer only).
 */
import { act, fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { roleLink, sent } from "../../../../tests/unit/harness/connectedCore";
import { held } from "../../../../tests/unit/harness/safetyCore";
import { openTile, vaultCore } from "../../../../tests/unit/harness/vaultCore";

const region = (root: HTMLElement, name: string) => within(root).findByRole("region", { name });

async function open(root: HTMLElement, name: string) {
  const r = await region(root, name);
  fireEvent.click(await within(r).findByRole("button", { name: `Open ${name}` }));
  return r;
}

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("About (P07) opens short", () => {
  it("shows Core's version, then each section as one line", async () => {
    const { panel } = await openTile("about", vaultCore());
    for (const [name, line] of [
      ["Usage & limits", "20,200 tokens today"],
      ["How much at once", "1 kept free for chat"],
      ["Updates", "Version 1.4.2"],
      ["Hooks", "1 hook"],
    ] as const) {
      const r = await region(panel, name);
      expect(await within(r).findByText(line)).toBeInTheDocument();
      expect(within(r).getByRole("button", { name: `Open ${name}` })).toHaveAttribute("aria-expanded", "false");
    }
    expect(panel.textContent).not.toMatch(/provider|agent_budgets|jarvisd|daemon|session/i);
  });

  it("a client has no Hooks; the phone has no Updates or Hooks", async () => {
    const c = vaultCore();
    const { panel } = await openTile("about", c, roleLink(c, "client"));
    expect(await region(panel, "Updates")).toBeInTheDocument();
    expect(within(panel).queryByRole("region", { name: "Hooks" })).toBeNull();
    expect(c.seen("hooks.list")).toEqual([]);
  });

  it("the phone sees usage and how much at once only", async () => {
    const c = vaultCore();
    const { panel } = await openTile("about", c, roleLink(c, "phone"));
    expect(await region(panel, "Usage & limits")).toBeInTheDocument();
    expect(await region(panel, "How much at once")).toBeInTheDocument();
    expect(within(panel).queryByRole("region", { name: "Updates" })).toBeNull();
    expect(within(panel).queryByRole("region", { name: "Hooks" })).toBeNull();
    expect(c.seen("update.check")).toEqual([]);
  });
});

describe("Usage & limits", () => {
  it("per bot: tokens and turns, measured vs estimated when any were estimated, and cost when Core has one", async () => {
    const { panel } = await openTile("about", vaultCore());
    const r = await open(panel, "Usage & limits");
    const list = await within(r).findByRole("list", { name: "By bot" });
    const rows = within(list).getAllByRole("listitem").map((li) => li.textContent ?? "");
    expect(rows[0]).toMatch(/Cindro.*15,400 tokens · 9 turns/);
    expect(rows[0]).not.toMatch(/estimated/);
    expect(rows[1]).toMatch(/Scout.*4,800 tokens · 5 turns.*2 measured · 3 estimated.*\$0\.12/);
  });

  it("This week reads 7 days", async () => {
    const c = vaultCore();
    const { panel } = await openTile("about", c);
    const r = await open(panel, "Usage & limits");
    fireEvent.click(await within(r).findByRole("radio", { name: "This week" }));
    await waitFor(() => { expect(c.seen("usage.summary")).toContainEqual({ by: "agent", hours: 168 }); });
  });

  it("By task opens its own list", async () => {
    const c = vaultCore();
    const { panel } = await openTile("about", c);
    const r = await open(panel, "Usage & limits");
    fireEvent.click(await within(r).findByRole("button", { name: "Open By task" }));
    const list = await within(r).findByRole("list", { name: "By task" });
    expect(within(list).getByText(/3,600 tokens · 3 turns/)).toBeInTheDocument();
    expect(c.seen("usage.summary")).toContainEqual({ by: "task", hours: 24 });
  });

  it("limits: ChatGPT's windows and when a service's limit resets", async () => {
    const { panel } = await openTile("about", vaultCore());
    const r = await open(panel, "Usage & limits");
    const limits = await within(r).findByRole("list", { name: "Limits" });
    expect(await within(limits).findByText(/ChatGPT: 42% of 5 hours used/)).toBeInTheDocument();
    expect(within(limits).getByText(/Claude: resets/)).toBeInTheDocument();
  });

  it("reads again every 30 s while open (Core sends no usage event)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const c = vaultCore();
    const { panel } = await openTile("about", c);
    await open(panel, "Usage & limits");
    await waitFor(() => { expect(c.seen("usage.summary").length).toBeGreaterThan(0); });
    const before = c.seen("usage.summary").length;
    await act(async () => { await vi.advanceTimersByTimeAsync(31_000); });
    await waitFor(() => { expect(c.seen("usage.summary").length).toBeGreaterThan(before); });
  });
});

describe("How much at once", () => {
  it("a service's number and the chat reserve save with merge", async () => {
    const c = vaultCore();
    const { panel } = await openTile("about", c);
    const r = await open(panel, "How much at once");
    const codex = await within(r).findByRole("spinbutton", { name: "Codex at once" });
    expect(codex).toHaveValue(3);
    fireEvent.change(codex, { target: { value: "4" } });
    fireEvent.click(within(r).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(sent(c, "capacity.set")).toEqual([{ provider_caps: { codex: 4 }, merge: true }]); });
    fireEvent.change(within(r).getByRole("spinbutton", { name: "Kept free for chat" }), { target: { value: "2" } });
    fireEvent.click(within(r).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(sent(c, "capacity.set")[1]).toEqual({ reserved_interactive: 2, merge: true }); });
  });

  it("a held change waits for your OK", async () => {
    const c = vaultCore();
    c.handle("capacity.set", () => held("a-cap"));
    const { panel } = await openTile("about", c);
    const r = await open(panel, "How much at once");
    fireEvent.change(await within(r).findByRole("spinbutton", { name: "Codex at once" }), { target: { value: "5" } });
    fireEvent.click(within(r).getByRole("button", { name: "Save" }));
    expect(await within(r).findByRole("status")).toHaveTextContent("Waiting for your OK");
  });
});

describe("Updates", () => {
  it("Check now says a newer version is ready; Update now applies it", async () => {
    const c = vaultCore();
    const { panel } = await openTile("about", c);
    const r = await open(panel, "Updates");
    fireEvent.click(await within(r).findByRole("button", { name: "Check now" }));
    expect(await within(r).findByText("A newer version is ready.")).toBeInTheDocument();
    fireEvent.click(within(r).getByRole("button", { name: "Update now" }));
    await waitFor(() => { expect(c.seen("update.apply")).toHaveLength(1); });
    expect(await within(r).findByText("Updated. Cindro Core restarts to finish.")).toBeInTheDocument();
  });

  it("up to date says so, and Core's failure to check reads in plain words", async () => {
    const c = vaultCore();
    c.handle("update.check", () => ({ current: "1.4.2", latest: "1.4.2", behind: 0, version: "1.4.2", ok: true }));
    const { panel } = await openTile("about", c);
    const r = await open(panel, "Updates");
    fireEvent.click(await within(r).findByRole("button", { name: "Check now" }));
    expect(await within(r).findByText("Up to date.")).toBeInTheDocument();
    c.handle("update.check", () => ({ ok: false, reason: "not a git checkout — update via the installer/bootstrap" }));
    fireEvent.click(within(r).getByRole("button", { name: "Check now" }));
    expect(await within(r).findByText("Cindro Core can't update itself here. Use the installer instead.")).toBeInTheDocument();
  });

  it("a dropped link while updating reads as restarting", async () => {
    const c = vaultCore();
    c.handle("update.apply", () => c.defer());
    const { panel } = await openTile("about", c);
    const r = await open(panel, "Updates");
    fireEvent.click(await within(r).findByRole("button", { name: "Check now" }));
    fireEvent.click(await within(r).findByRole("button", { name: "Update now" }));
    expect(await within(r).findByText("Updating…")).toBeInTheDocument();
    act(() => { c.drop(); });
    expect(await within(r).findByText("Cindro Core is restarting to finish the update.")).toBeInTheDocument();
  });

  it("a client checks but updates from Core's own computer", async () => {
    const c = vaultCore();
    const { panel } = await openTile("about", c, roleLink(c, "client"));
    const r = await open(panel, "Updates");
    fireEvent.click(await within(r).findByRole("button", { name: "Check now" }));
    expect(await within(r).findByText("A newer version is ready.")).toBeInTheDocument();
    expect(within(r).queryByRole("button", { name: "Update now" })).toBeNull();
    expect(within(r).getByText("Update from Cindro Core's own computer.")).toBeInTheDocument();
  });

  it("the switches set checking and installing by itself", async () => {
    const c = vaultCore();
    const { panel } = await openTile("about", c);
    const r = await open(panel, "Updates");
    expect(await within(r).findByRole("switch", { name: "Check for updates by itself" })).toHaveAttribute("aria-checked", "true");
    const install = within(r).getByRole("switch", { name: "Install updates by itself" });
    expect(install).toHaveAttribute("aria-checked", "false");
    fireEvent.click(install);
    await waitFor(() => { expect(sent(c, "settings.set")).toEqual([{ patch: { auto_update_apply: true } }]); });
  });
});

describe("Hooks", () => {
  it("lists each hook in plain words with its command", async () => {
    const { panel } = await openTile("about", vaultCore());
    const r = await open(panel, "Hooks");
    const list = await within(r).findByRole("list", { name: "Hooks" });
    expect(within(list).getByText("Before a tool runs · Bash")).toBeInTheDocument();
    expect(within(list).getByText("/home/sam/bin/check-tool.sh")).toBeInTheDocument();
  });

  it("Test runs it and says what happened; Remove sends its event and place", async () => {
    const c = vaultCore();
    const { panel } = await openTile("about", c);
    const r = await open(panel, "Hooks");
    fireEvent.click(await within(r).findByRole("button", { name: "Test hook 1" }));
    await waitFor(() => { expect(sent(c, "hooks.test")).toEqual([{ event: "PreToolUse", match_key: "Bash", input: {} }]); });
    expect(await within(r).findByText("It ran. Nothing was stopped.")).toBeInTheDocument();
    fireEvent.click(within(r).getByRole("button", { name: "Remove hook 1" }));
    await waitFor(() => { expect(sent(c, "hooks.remove")).toEqual([{ event: "PreToolUse", index: 0 }]); });
  });

  it("Add a hook sends the event, what it matches and the command", async () => {
    const c = vaultCore();
    const { panel } = await openTile("about", c);
    const r = await open(panel, "Hooks");
    fireEvent.click(await within(r).findByRole("button", { name: "Add a hook" }));
    const form = within(r).getByRole("group", { name: "Add a hook" });
    fireEvent.change(within(form).getByRole("combobox", { name: "When" }), { target: { value: "PostToolUse" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "Matches" }), { target: { value: "Edit" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "Command" }), { target: { value: "/home/sam/bin/after.sh" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(sent(c, "hooks.add")).toEqual([{ event: "PostToolUse", matcher: "Edit", command: "/home/sam/bin/after.sh", timeout: 60, network: false, allow_write: [] }]);
    });
  });
});
