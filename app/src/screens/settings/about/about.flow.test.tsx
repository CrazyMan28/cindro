/**
 * P07: Settings › About. Under Core's version: Usage & limits, Updates (not on the phone; Update
 * now only on Core's own computer) and Advanced, which holds How much at once and Hooks (Core's
 * own computer only).
 */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { roleLink, sent } from "../../../../tests/unit/harness/connectedCore";
import { held } from "../../../../tests/unit/harness/safetyCore";
import { CAPACITY, HOOK, HOOKS, openTile, vaultCore } from "../../../../tests/unit/harness/vaultCore";

const region = (root: HTMLElement, name: string) => within(root).findByRole("region", { name });

async function open(root: HTMLElement, name: string) {
  const r = await region(root, name);
  fireEvent.click(await within(r).findByRole("button", { name: `Open ${name}` }));
  return r;
}

/** Opens About › Advanced, then one of its folds. */
async function advanced(name: string, c = vaultCore()) {
  const { panel } = await openTile("about", c);
  const adv = await open(panel, "Advanced");
  return { c, panel, adv, r: await open(adv, name) };
}

const spin = (r: HTMLElement, name: string) => within(r).getByRole("spinbutton", { name });

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("About (P07) opens short", () => {
  it("shows Core's version, then each section as one line; the expert ones wait under Advanced", async () => {
    const { panel } = await openTile("about", vaultCore());
    for (const [name, line] of [
      ["Usage & limits", "20,200 tokens in the last 24 hours"],
      ["Updates", "Version 1.4.2"],
      ["Advanced", "How much at once · Hooks"],
    ] as const) {
      const r = await region(panel, name);
      expect(await within(r).findByText(line)).toBeInTheDocument();
      expect(within(r).getByRole("button", { name: `Open ${name}` })).toHaveAttribute("aria-expanded", "false");
    }
    expect(within(panel).queryByRole("region", { name: "Hooks" })).toBeNull();
    expect(within(panel).queryByRole("region", { name: "How much at once" })).toBeNull();
    const adv = await open(panel, "Advanced");
    for (const [name, line] of [
      ["How much at once", "1 kept free for chat"],
      ["Hooks", "1 hook"],
    ] as const) {
      const r = await region(adv, name);
      expect(await within(r).findByText(line)).toBeInTheDocument();
      expect(within(r).getByRole("button", { name: `Open ${name}` })).toHaveAttribute("aria-expanded", "false");
    }
    expect(panel.textContent).not.toMatch(/provider|agent_budgets|jarvisd|daemon|session/i);
  });

  it("a client has no Hooks; the phone has no Updates or Hooks", async () => {
    const c = vaultCore();
    const { panel } = await openTile("about", c, roleLink(c, "client"));
    expect(await region(panel, "Updates")).toBeInTheDocument();
    const adv = await open(panel, "Advanced");
    expect(await within(adv).findByText("How much at once")).toBeInTheDocument();
    expect(within(panel).queryByRole("region", { name: "Hooks" })).toBeNull();
    expect(c.seen("hooks.list")).toEqual([]);
  });

  it("the phone sees usage and how much at once only", async () => {
    const c = vaultCore();
    const { panel } = await openTile("about", c, roleLink(c, "phone"));
    expect(await region(panel, "Usage & limits")).toBeInTheDocument();
    const adv = await open(panel, "Advanced");
    expect(await region(adv, "How much at once")).toBeInTheDocument();
    expect(within(panel).queryByRole("region", { name: "Updates" })).toBeNull();
    expect(within(panel).queryByRole("region", { name: "Hooks" })).toBeNull();
    expect(within(panel).queryByRole("button", { name: "Check now" })).toBeNull();
    expect(within(panel).queryByRole("button", { name: "Update now" })).toBeNull();
  });

  it("a Core that can't say its usage says so, with Try again", async () => {
    const c = vaultCore();
    c.handle("usage.summary", () => ({ error: { code: "unavailable", message: "ledger closed" } }));
    const { panel } = await openTile("about", c);
    const r = await region(panel, "Usage & limits");
    expect(await within(r).findByText("Couldn't read usage from Cindro Core.")).toBeInTheDocument();
  });
});

describe("Usage & limits", () => {
  it("per bot: tokens and turns, measured vs estimated when any were estimated, and cost when Core has one", async () => {
    const { panel } = await openTile("about", vaultCore());
    const r = await open(panel, "Usage & limits");
    const list = await within(r).findByRole("list", { name: "By bot" });
    const rows = within(list).getAllByRole("listitem").map((li) => li.textContent);
    expect(rows[0]).toMatch(/Cindro.*15,400 tokens · 9 turns/);
    expect(rows[0]).not.toMatch(/estimated/);
    expect(rows[1]).toMatch(/Scout.*4,800 tokens · 5 turns.*2 measured · 3 estimated.*\$0\.12/);
  });

  it("a row for a bot Core no longer has, or for no bot, never shows an id or nothing", async () => {
    const c = vaultCore();
    c.handle("usage.summary", () => ({
      by: "agent",
      rows: [
        { agent: "gone-7f3a", in_tokens: 10, out_tokens: 0, turns: 1 },
        { agent: "", in_tokens: 5, out_tokens: 0, turns: 1 },
      ],
      rate_limits: { "api:openai": { resets_at: Date.now() + 60_000, type: "x" }, "weird-svc": { resets_at: Date.now() + 60_000, type: "x" } },
    }));
    const { panel } = await openTile("about", c);
    const r = await open(panel, "Usage & limits");
    const list = await within(r).findByRole("list", { name: "By bot" });
    const names = within(list).getAllByRole("heading").map((h) => h.textContent);
    expect(names).toEqual(["A removed bot", "Other"]);
    const limits = await within(r).findByRole("list", { name: "Limits" });
    expect(limits.textContent).toMatch(/OpenAI API: resets/);
    expect(limits.textContent).toMatch(/Another service: resets/);
    expect(r.textContent).not.toMatch(/gone-7f3a|api:openai|weird-svc/);
  });

  it("7 days reads 168 hours", async () => {
    const c = vaultCore();
    const { panel } = await openTile("about", c);
    const r = await open(panel, "Usage & limits");
    fireEvent.click(await within(r).findByRole("radio", { name: "7 days" }));
    await waitFor(() => { expect(c.seen("usage.summary")).toContainEqual({ by: "agent", hours: 168 }); });
  });

  it("By task opens its own list, each task by its title and chats as Chats", async () => {
    const c = vaultCore();
    c.handle("usage.summary", (p) =>
      p.by === "task"
        ? {
            by: "task",
            rows: [
              { task: "T-42", in_tokens: 3_000, out_tokens: 600, turns: 3, reported: 3 },
              { task: "", in_tokens: 1_000, out_tokens: 200, turns: 2, reported: 2 },
              { task: "T-9", in_tokens: 10, out_tokens: 0, turns: 1, reported: 1 },
            ],
            rate_limits: {},
          }
        : { by: "agent", rows: [], rate_limits: {} },
    );
    const { panel } = await openTile("about", c);
    const r = await open(panel, "Usage & limits");
    const byTask = await within(r).findByRole("button", { name: "Open By task" });
    expect(byTask).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(byTask);
    expect(within(r).getByRole("button", { name: "Close By task" })).toHaveAttribute("aria-expanded", "true");
    const list = await within(r).findByRole("list", { name: "By task" });
    await waitFor(() => { expect(within(list).getAllByRole("heading").map((h) => h.textContent)).toEqual(["Tidy the shared notes", "Chats", "A finished task"]); });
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

  it("reads again every 30 s while open, and not while closed (Core sends no usage event)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const c = vaultCore();
    const { panel } = await openTile("about", c);
    await waitFor(() => { expect(c.seen("usage.summary").length).toBeGreaterThan(0); });
    const closed = c.seen("usage.summary").length;
    await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
    expect(c.seen("usage.summary").length).toBe(closed);
    await open(panel, "Usage & limits");
    await waitFor(() => { expect(c.seen("usage.summary").length).toBeGreaterThan(closed); });
    const before = c.seen("usage.summary").length;
    await act(async () => { await vi.advanceTimersByTimeAsync(31_000); });
    await waitFor(() => { expect(c.seen("usage.summary").length).toBeGreaterThan(before); });
  });
});

describe("How much at once", () => {
  it("steppers 1–8 per service and 0–4 kept for chat save only what changed, with merge", async () => {
    const { c, r } = await advanced("How much at once");
    const codex = await within(r).findByRole("spinbutton", { name: "Codex at once" });
    expect(codex).toHaveAttribute("aria-valuenow", "3");
    expect(codex).toHaveAttribute("aria-valuemin", "1");
    expect(codex).toHaveAttribute("aria-valuemax", "8");
    expect(within(r).queryByRole("button", { name: "Save" })).toBeNull();
    fireEvent.click(within(r).getByRole("button", { name: "More Codex at once" }));
    expect(codex).toHaveAttribute("aria-valuenow", "4");
    fireEvent.click(within(r).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(sent(c, "capacity.set")).toEqual([{ provider_caps: { codex: 4 }, merge: true }]); });
    const reserve = spin(r, "Kept free for chat");
    expect(reserve).toHaveAttribute("aria-valuemin", "0");
    expect(reserve).toHaveAttribute("aria-valuemax", "4");
    fireEvent.keyDown(reserve, { key: "ArrowUp" });
    expect(reserve).toHaveAttribute("aria-valuenow", "2");
    fireEvent.click(within(r).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(sent(c, "capacity.set")[1]).toEqual({ reserved_interactive: 2, merge: true }); });
  });

  it("never goes below 1 (a 0 would remove the limit) or above 8, nor the reserve outside 0–4; 0 is never sent", async () => {
    const { c, r } = await advanced("How much at once");
    const claude = await within(r).findByRole("spinbutton", { name: "Claude at once" });
    const fewer = within(r).getByRole("button", { name: "Fewer Claude at once" });
    for (let i = 0; i < 5; i++) fireEvent.click(fewer);
    expect(claude).toHaveAttribute("aria-valuenow", "1");
    expect(fewer).toHaveAttribute("aria-disabled", "true");
    fireEvent.keyDown(claude, { key: "End" });
    expect(claude).toHaveAttribute("aria-valuenow", "8");
    fireEvent.click(within(r).getByRole("button", { name: "More Claude at once" }));
    expect(claude).toHaveAttribute("aria-valuenow", "8");
    const reserve = spin(r, "Kept free for chat");
    fireEvent.keyDown(reserve, { key: "Home" });
    expect(reserve).toHaveAttribute("aria-valuenow", "0");
    fireEvent.keyDown(reserve, { key: "ArrowDown" });
    expect(reserve).toHaveAttribute("aria-valuenow", "0");
    fireEvent.click(within(r).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(sent(c, "capacity.set")).toEqual([{ provider_caps: { claude: 8 }, reserved_interactive: 0, merge: true }]); });
    expect(JSON.stringify(sent(c, "capacity.set"))).not.toMatch(/"(codex|chatgpt|claude|server_claude)":0/);
  });

  it("a service Core has no number for still shows, as No limit, and can be given one", async () => {
    const c = vaultCore();
    c.handle("capacity.get", () => ({ ...CAPACITY, provider_caps: { codex: 3, claude: 2, server_claude: 2 } }));
    const { r } = await advanced("How much at once", c);
    const chatgpt = await within(r).findByRole("spinbutton", { name: "ChatGPT at once" });
    expect(chatgpt).toHaveAttribute("aria-valuetext", "No limit");
    expect(within(r).getByRole("button", { name: "More ChatGPT at once" })).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(within(r).getByRole("button", { name: "Fewer ChatGPT at once" }));
    expect(chatgpt).toHaveAttribute("aria-valuenow", "8");
    fireEvent.click(within(r).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(sent(c, "capacity.set")).toEqual([{ provider_caps: { chatgpt: 8 }, merge: true }]); });
  });

  it("a held change waits for your OK and keeps the numbers you chose", async () => {
    const c = vaultCore();
    c.handle("capacity.set", () => held("a-cap"));
    const { r } = await advanced("How much at once", c);
    const more = await within(r).findByRole("button", { name: "More Codex at once" });
    fireEvent.click(more);
    fireEvent.click(more);
    fireEvent.click(within(r).getByRole("button", { name: "Save" }));
    // P06's line says Saving… first, then the wait.
    await waitFor(() => { expect(within(r).getByRole("status")).toHaveTextContent("Waiting for your OK"); });
    expect(spin(r, "Codex at once")).toHaveAttribute("aria-valuenow", "5");
  });

  // The wait lives in the app's store (P06), so a fold that closes and opens again picks it up.
  it("a held change still waits, with the numbers you chose, after Hooks opens and it opens again", async () => {
    const c = vaultCore();
    c.handle("capacity.set", () => held("a-cap"));
    const { adv, r } = await advanced("How much at once", c);
    const more = await within(r).findByRole("button", { name: "More Codex at once" });
    fireEvent.click(more);
    fireEvent.click(more);
    fireEvent.click(within(r).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(within(r).getByRole("status")).toHaveTextContent("Waiting for your OK"); });
    await open(adv, "Hooks");
    await waitFor(() => { expect(within(r).queryByRole("spinbutton", { name: "Codex at once" })).toBeNull(); });
    fireEvent.click(within(r).getByRole("button", { name: "Open How much at once" }));
    await waitFor(() => { expect(within(r).getByRole("status")).toHaveTextContent("Waiting for your OK"); });
    expect(spin(r, "Codex at once")).toHaveAttribute("aria-valuenow", "5");
    expect(c.seen("capacity.set")).toHaveLength(1);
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

  it("a release install trusts Core's 'behind', and names the version that's ready", async () => {
    const c = vaultCore();
    c.handle("update.check", () => ({ current: "0.12.0", latest: "v0.12.0", behind: false, version: "0.12.0", ok: true, reason: "up to date with the latest release" }));
    const { panel } = await openTile("about", c);
    const r = await open(panel, "Updates");
    fireEvent.click(await within(r).findByRole("button", { name: "Check now" }));
    expect(await within(r).findByText("Up to date.")).toBeInTheDocument();
    expect(within(r).queryByRole("button", { name: "Update now" })).toBeNull();
    c.handle("update.check", () => ({ current: "0.12.0", latest: "v0.12.99", behind: true, version: "0.12.0", ok: true }));
    fireEvent.click(within(r).getByRole("button", { name: "Check now" }));
    expect(await within(r).findByText("Version 0.12.99 is ready.")).toBeInTheDocument();
  });

  it("up to date says so; Core's failure to check reads in plain words, with a way forward", async () => {
    const c = vaultCore();
    c.handle("update.check", () => ({ current: "1.4.2", latest: "1.4.2", behind: false, version: "1.4.2", ok: true }));
    const { panel } = await openTile("about", c);
    const r = await open(panel, "Updates");
    fireEvent.click(await within(r).findByRole("button", { name: "Check now" }));
    expect(await within(r).findByText("Up to date.")).toBeInTheDocument();
    c.handle("update.check", () => ({ ok: false, reason: "not a git checkout — update via the installer/bootstrap" }));
    fireEvent.click(within(r).getByRole("button", { name: "Check now" }));
    expect(await within(r).findByText("Cindro Core can't update itself here. Use the installer instead.")).toBeInTheDocument();
    expect(within(r).getByRole("button", { name: "Ask Cindro to help" })).toBeInTheDocument();
    c.handle("update.check", () => ({ error: { code: "unavailable", message: "network down" } }));
    fireEvent.click(within(r).getByRole("button", { name: "Check now" }));
    expect(await within(r).findByText("Cindro Core couldn't check for updates just now.")).toBeInTheDocument();
    expect(r.textContent).not.toMatch(/network down/);
  });

  it("updating says Core restarts when it's done; a dropped link reads as restarting, and Core is checked again once back", async () => {
    const c = vaultCore();
    c.handle("update.apply", () => c.defer());
    const { panel } = await openTile("about", c);
    const r = await open(panel, "Updates");
    fireEvent.click(await within(r).findByRole("button", { name: "Check now" }));
    fireEvent.click(await within(r).findByRole("button", { name: "Update now" }));
    expect(await within(r).findByText("Updating… Cindro Core restarts when it's done.")).toBeInTheDocument();
    const checks = c.seen("update.check").length;
    c.handle("update.check", () => ({ current: "e4f5a6b", latest: "e4f5a6b", behind: false, version: "1.4.3", ok: true }));
    act(() => { c.drop(); });
    expect(await within(r).findByText("Cindro Core is restarting to finish the update.")).toBeInTheDocument();
    await waitFor(() => { expect(c.seen("update.check").length).toBeGreaterThan(checks); }, { timeout: 5000 });
    expect(await within(r).findByText("Updated to version 1.4.3.")).toBeInTheDocument();
  });

  it("a held update waits for your OK; a No puts Update now back and Check now works throughout", async () => {
    const c = vaultCore();
    c.handle("update.apply", () => held("a-upd"));
    const { panel } = await openTile("about", c);
    const r = await open(panel, "Updates");
    fireEvent.click(await within(r).findByRole("button", { name: "Check now" }));
    fireEvent.click(await within(r).findByRole("button", { name: "Update now" }));
    expect(await within(r).findByText("Waiting for your OK")).toBeInTheDocument();
    expect(within(r).queryByText(/^Updating…/)).toBeNull();
    expect(within(r).getByRole("button", { name: "Check now" })).not.toHaveAttribute("aria-disabled", "true");
    act(() => { c.emit("approval.resolved", { approval_id: "a-upd", decision: "deny" }); });
    expect(await within(r).findByRole("button", { name: "Update now" })).toBeInTheDocument();
    expect(within(r).getByRole("button", { name: "Check now" })).not.toHaveAttribute("aria-disabled", "true");
    expect(within(r).queryByText("Waiting for your OK")).toBeNull();
  });

  it("a held update you OK goes on to Updating…, and Core restarting after it reads as restarting", async () => {
    const c = vaultCore();
    c.handle("update.apply", () => held("a-upd2"));
    const { panel } = await openTile("about", c);
    const r = await open(panel, "Updates");
    fireEvent.click(await within(r).findByRole("button", { name: "Check now" }));
    fireEvent.click(await within(r).findByRole("button", { name: "Update now" }));
    expect(await within(r).findByText("Waiting for your OK")).toBeInTheDocument();
    act(() => { c.emit("security.configuration_applied", { approval_id: "a-upd2", method: "update.apply", ok: true, error: "" }); });
    expect(await within(r).findByText("Updating… Cindro Core restarts when it's done.")).toBeInTheDocument();
    act(() => { c.drop(); });
    expect(await within(r).findByText("Cindro Core is restarting to finish the update.")).toBeInTheDocument();
  });

  it("an update Core refuses says why and lets you try again (never stuck on Updating…)", async () => {
    const c = vaultCore();
    c.handle("update.apply", () => ({ error: { code: "too_many_pending", message: "Resolve the pending security changes first." } }));
    const { panel } = await openTile("about", c);
    const r = await open(panel, "Updates");
    fireEvent.click(await within(r).findByRole("button", { name: "Check now" }));
    fireEvent.click(await within(r).findByRole("button", { name: "Update now" }));
    await waitFor(() => { expect(c.seen("update.apply")).toHaveLength(1); });
    expect(await within(r).findByRole("button", { name: "Update now" })).toBeInTheDocument();
    expect(within(r).queryByText(/^Updating…/)).toBeNull();
    expect(within(r).getByRole("button", { name: "Check now" })).not.toHaveAttribute("aria-disabled", "true");
    expect(within(r).getAllByRole("status").some((s) => s.textContent !== "")).toBe(true);
  });

  it("the open fold keeps its update going when another section opens", async () => {
    const c = vaultCore();
    c.handle("update.apply", () => c.defer());
    const { panel } = await openTile("about", c);
    const r = await open(panel, "Updates");
    fireEvent.click(await within(r).findByRole("button", { name: "Check now" }));
    fireEvent.click(await within(r).findByRole("button", { name: "Update now" }));
    expect(await within(r).findByText(/^Updating…/)).toBeInTheDocument();
    await open(panel, "Usage & limits");
    await open(panel, "Updates");
    expect(await within(r).findByText(/^Updating…/)).toBeInTheDocument();
  });

  it("a client checks but updates from Core's own computer, and can ask for help", async () => {
    const c = vaultCore();
    const { panel } = await openTile("about", c, roleLink(c, "client"));
    const r = await open(panel, "Updates");
    fireEvent.click(await within(r).findByRole("button", { name: "Check now" }));
    expect(await within(r).findByText("A newer version is ready.")).toBeInTheDocument();
    expect(within(r).queryByRole("button", { name: "Update now" })).toBeNull();
    expect(within(r).getByText("Update from Cindro Core's own computer.")).toBeInTheDocument();
    expect(within(r).getByRole("button", { name: "Ask Cindro to help" })).toBeInTheDocument();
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

  // settings.set also changes the Vault's keys and the Safety switches: each waits where it was asked.
  it("a held switch waits in Updates only, not in the Vault's keys or the Safety switches", async () => {
    const c = vaultCore();
    c.handle("settings.set", () => held("a-upd"));
    const { panel } = await openTile("about", c);
    const r = await open(panel, "Updates");
    fireEvent.click(await within(r).findByRole("switch", { name: "Install updates by itself" }));
    await waitFor(() => { expect(within(r).getByRole("status")).toHaveTextContent("Waiting for your OK"); });
    const d = screen.getByRole("dialog", { name: "Cindro" });
    fireEvent.click(within(d).getByRole("button", { name: /^Safety/ }));
    const safety = await within(d).findByRole("region", { name: "Safety" });
    const vault = await open(safety, "Vault");
    const keys = await open(vault, "Keys");
    await within(keys).findByRole("list", { name: "Keys" });
    expect(within(keys).queryByText("Waiting for your OK")).toBeNull();
    expect(within(safety).queryByText("Waiting for your OK")).toBeNull();
    // Nor are the keys busy with it: removing one still goes to Core.
    fireEvent.click(within(keys).getByRole("button", { name: "Remove OpenAI key" }));
    fireEvent.click(within(keys).getByRole("button", { name: "Remove" }));
    await waitFor(() => { expect(sent(c, "settings.set")).toEqual([{ patch: { auto_update_apply: true } }, { patch: { api_keys: { openai: "" } } }]); });
  });
});

describe("Hooks", () => {
  it("lists each hook in plain words with its command", async () => {
    const { r } = await advanced("Hooks");
    const list = await within(r).findByRole("list", { name: "Hooks" });
    expect(within(list).getByText("Before a tool runs · Bash")).toBeInTheDocument();
    expect(within(list).getByText("/home/sam/bin/check-tool.sh")).toBeInTheDocument();
  });

  it("Test runs every hook matching a sample tool name and says what happened in that hook's row", async () => {
    const c = vaultCore();
    c.handle("hooks.list", () => ({ ...HOOKS, hooks: { PreToolUse: [{ matcher: "^(Bash|Edit)$", hooks: [HOOK] }] } }));
    const { r } = await advanced("Hooks", c);
    const list = await within(r).findByRole("list", { name: "Hooks" });
    fireEvent.click(within(list).getByRole("button", { name: "Test hook 1" }));
    await waitFor(() => { expect(sent(c, "hooks.test")).toEqual([{ event: "PreToolUse", match_key: "Bash", input: {} }]); });
    const row = within(list).getAllByRole("listitem")[0] as HTMLElement;
    expect(await within(row).findByText("It ran. Nothing was stopped.")).toBeInTheDocument();
    expect(within(row).getByText("Tested with Bash: every hook that matches it ran.")).toBeInTheDocument();
  });

  it("Remove says what it will do, then sends its event and place", async () => {
    const { c, r } = await advanced("Hooks");
    fireEvent.click(await within(r).findByRole("button", { name: "Remove hook 1" }));
    expect(c.seen("hooks.remove")).toEqual([]);
    expect(within(r).getByText("This will: stop this hook. Cindro Core no longer runs it before a tool runs.")).toBeInTheDocument();
    fireEvent.click(within(r).getByRole("button", { name: "Remove" }));
    await waitFor(() => { expect(sent(c, "hooks.remove")).toEqual([{ event: "PreToolUse", index: 0 }]); });
  });

  it("Add a hook sends the event, what it matches, the command, how long it may run and whether it may use the internet", async () => {
    const { c, r } = await advanced("Hooks");
    fireEvent.click(await within(r).findByRole("button", { name: "Add a hook" }));
    const form = within(r).getByRole("group", { name: "Add a hook" });
    fireEvent.change(within(form).getByRole("combobox", { name: "When" }), { target: { value: "PostToolUse" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "Matches" }), { target: { value: "Edit" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "Command" }), { target: { value: "/home/sam/bin/after.sh" } });
    fireEvent.change(within(form).getByRole("combobox", { name: "Stops after" }), { target: { value: "120" } });
    fireEvent.click(within(form).getByRole("switch", { name: "Can use the internet" }));
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(sent(c, "hooks.add")).toEqual([{ event: "PostToolUse", matcher: "Edit", command: "/home/sam/bin/after.sh", timeout: 120, network: true, allow_write: [] }]);
    });
  });
});
