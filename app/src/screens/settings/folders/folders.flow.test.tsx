/**
 * P05: Settings › Connected › Folders. Each folder Core keeps (`workspace.list`) on one short line
 * that says only what needs you (copies to compare, not syncing); a folder opens to who may use it,
 * where it lives, how it syncs, its conflicts (a diff of the two copies, keep both, save a merge
 * that starts from both) and what was removed. Add a folder and Share wait for your OK, end on
 * `workspace.roots.changed`, a no, or the ask running out, and are never offered to a worker bot.
 */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { connectedCore, openConnected, roleLink, sent, type Obj } from "../../../../tests/unit/harness/connectedCore";

const EXEC_ROOT = {
  id: "primary-exec",
  name: "Cindro",
  owner: "exec",
  server_path: "/home/sam/Cindro/exec",
  device_paths: { lap1: "C:/Users/sam/Cindro", "studio:windows": "D:/Cindro" },
  owner_access: "read_write",
  shares: {},
};
const NOTES = {
  id: "r_notes",
  name: "Research notes",
  owner: "scout",
  server_path: "/home/sam/Cindro/notes",
  device_paths: {},
  owner_access: "read_write",
  shares: { exec: "read" },
};
const CONFLICT = { path: "notes/plan.md", copy: "notes/plan (laptop).md", size: 120, modified_ms: 1 };
const INSPECT = {
  path: "notes/plan.md",
  copy_path: "notes/plan (laptop).md",
  original: { present: true, size: 10, modified_ms: Date.now() - 3_600_000, revision: "rev-a", text: "# Plan\nPlan A\nShip it" },
  copy: { present: true, size: 12, modified_ms: Date.now() - 120_000, revision: "rev-b", text: "# Plan\nPlan B\nShip it" },
};
const SLOW = /· \d+:\d\d$/;

interface Opts {
  sync?: (p: Obj) => unknown;
  resolve?: (p: Obj, n: number) => unknown;
  inspect?: (n: number) => unknown;
  conflicts?: (p: Obj) => unknown;
  roots?: Obj[];
}

function core(opts: Opts = {}) {
  const c = connectedCore();
  let roots = opts.roots ?? [EXEC_ROOT, NOTES];
  let open = [CONFLICT];
  let resolves = 0;
  let inspects = 0;
  c.handle("workspace.list", () => ({ roots }));
  c.handle("workspace.sync_status", (p) => (opts.sync ? opts.sync(p) : { transport: "native" }));
  c.handle("workspace.conflicts", (p) =>
    opts.conflicts
      ? opts.conflicts(p)
      : p.root_id === "r_notes"
        ? { conflicts: open, history: [], can_save_merge: true, truncated: false, folders: [] }
        : { conflicts: [], history: [], can_save_merge: true, truncated: false, folders: [] },
  );
  c.handle("workspace.conflict.inspect", () => {
    inspects += 1;
    return opts.inspect ? opts.inspect(inspects) : INSPECT;
  });
  c.handle("workspace.resolve_conflict", (p) => {
    resolves += 1;
    const r = opts.resolve ? opts.resolve(p, resolves) : { resolved: true, saved_path: typeof p.path === "string" ? p.path : "" };
    if ((r as Obj).resolved === true) open = [];
    return r;
  });
  c.handle("workspace.retention.list", (p) =>
    p.root_id === "r_notes"
      ? { entries: [{ path: "old/draft.md", sha256: "aa", object: "o1", size: 5, permissions: 420, modified_ms: 1, retained_ms: Date.now(), batch_id: "b1" }], retention_days: 30 }
      : { entries: [], retention_days: 30 },
  );
  c.handle("workspace.request_root", () => ({ needs_approval: true, approval_id: "ap_root" }));
  c.handle("workspace.grant.request", () => ({ needs_approval: true, approval_id: "ap_grant" }));
  c.handle("approval.status", (p) => ({ approval_id: p.approval_id, state: "pending" }));
  return { c, setRoots: (r: Obj[]) => { roots = r; } };
}

const region = (panel: HTMLElement) => within(panel).findByRole("region", { name: "Folders" });

async function folders(panel: HTMLElement) {
  const r = await region(panel);
  fireEvent.click(await within(r).findByRole("button", { name: "Open Folders" }));
  await within(r).findByRole("list", { name: "Folders" });
  return r;
}

async function open(r: HTMLElement, name: string) {
  fireEvent.click(within(r).getByRole("button", { name: `Open ${name}` }));
  return within(r).findByRole("group", { name });
}

const notes = (r: HTMLElement) => open(r, "Research notes");

async function compare(g: HTMLElement) {
  const needs = await within(g).findByRole("list", { name: "Needs a look" });
  fireEvent.click(within(needs).getByRole("button", { name: "Compare notes/plan.md" }));
  return within(g).findByRole("region", { name: "notes/plan.md: the two copies" });
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  localStorage.clear();
});

describe("Folders (P05)", () => {
  it("opens short: one line that says what needs a look, nothing unfolded", async () => {
    const { panel } = await openConnected(core().c);
    const r = await region(panel);
    expect(await within(r).findByText("2 folders")).toBeInTheDocument();
    expect(await within(r).findByText("1 to compare")).toBeInTheDocument();
    expect(within(r).queryByRole("list", { name: "Folders" })).toBeNull();
  });

  it("a closed folder is its name and one short line; no paths until it's opened", async () => {
    const { panel } = await openConnected(core().c);
    const r = await folders(panel);
    const items = within(within(r).getByRole("list", { name: "Folders" })).getAllByRole("listitem");
    expect(items.map((i) => within(i).getByRole("heading").textContent)).toEqual(["Cindro", "Research notes"]);
    expect(within(items[0] as HTMLElement).getByText("Cindro's own folder")).toBeInTheDocument();
    expect(within(items[1] as HTMLElement).getByText("Scout's folder · shared with 1")).toBeInTheDocument();
    expect(await within(items[1] as HTMLElement).findByText("1 copy to compare")).toBeInTheDocument();
    expect(within(r).queryByText(/\/home\/sam/)).toBeNull();
  });

  it("an open folder says where it lives, a row per place with its path to copy", async () => {
    const { panel } = await openConnected(core().c);
    const r = await folders(panel);
    const g = await open(r, "Cindro");
    const where = within(g).getByRole("list", { name: "Where it lives" });
    const rows = within(where).getAllByRole("listitem");
    expect(rows.map((row) => within(row).getByRole("heading").textContent)).toEqual(["cindro-core", "Work laptop", "Studio"]);
    expect(within(rows[0] as HTMLElement).getByText("/home/sam/Cindro/exec")).toBeInTheDocument();
    // A path may break only after a separator, never mid-word.
    expect((rows[0] as HTMLElement).querySelectorAll("wbr").length).toBeGreaterThanOrEqual(3);
    expect(within(rows[2] as HTMLElement).getByText("D:/Cindro")).toBeInTheDocument();
    expect(within(where).getAllByRole("button", { name: "Copy" })).toHaveLength(3);
  });

  it("who may use it, each share with Stop sharing (asks Cindro: Core has no way to take it back)", async () => {
    const { panel, history } = await openConnected(core().c);
    const r = await folders(panel);
    const g = await notes(r);
    expect(within(g).getByText("Scout's folder")).toBeInTheDocument();
    expect(within(g).getByText("Cindro can read it")).toBeInTheDocument();
    fireEvent.click(within(g).getByRole("button", { name: "Stop sharing Research notes with Cindro" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
    const box = await screen.findByRole("combobox", { name: /Message/ });
    await waitFor(() => { expect(box).toHaveValue("Help me with stopping Cindro using Research notes: "); });
  });

  it("how it syncs: fine says so only when opened; syncing shows on the line", async () => {
    const sync = (p: Obj) =>
      p.root_id === "r_notes" ? { transport: "syncthing", configuration: "enabled", health: "syncing", pending: 3 } : { transport: "native" };
    const { panel } = await openConnected(core({ sync }).c);
    const r = await folders(panel);
    expect(await within(r).findByText("Syncing · 3 files")).toBeInTheDocument();
    expect(within(r).queryByText("Synced by the Cindro app on each computer")).toBeNull();
    const g = await open(r, "Cindro");
    expect(await within(g).findByText("Synced by the Cindro app on each computer")).toBeInTheDocument();
  });

  it("a sync error: Not syncing on the line, Core's words inside with Try again and Ask Cindro", async () => {
    let calls = 0;
    const sync = (p: Obj) => {
      if (p.root_id !== "r_notes") return { transport: "native" };
      calls += 1;
      return { transport: "syncthing", health: "error", error: "peer refused the folder" };
    };
    const { panel, history } = await openConnected(core({ sync }).c);
    const r = await region(panel);
    expect(await within(r).findByText("1 not syncing")).toBeInTheDocument();
    fireEvent.click(within(r).getByRole("button", { name: "Open Folders" }));
    expect(await within(r).findByText("Not syncing")).toBeInTheDocument();
    const g = await notes(r);
    expect(await within(g).findByText("peer refused the folder")).toBeInTheDocument();
    const before = calls;
    fireEvent.click(within(g).getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(calls).toBeGreaterThan(before); });
    fireEvent.click(within(g).getByRole("button", { name: "Fix syncing for Research notes" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
  });

  it("a file write (workspace.changed) reads the list again, never the conflicts", async () => {
    const { c, panel } = await openConnected(core().c);
    const r = await folders(panel);
    await notes(r);
    await waitFor(() => { expect(c.seen("workspace.conflicts").length).toBeGreaterThan(0); });
    const lists = c.seen("workspace.list").length;
    const scans = c.seen("workspace.conflicts").length;
    act(() => { c.emit("workspace.changed", { root_id: "r_notes", path: "a.md" }); });
    await waitFor(() => { expect(c.seen("workspace.list").length).toBeGreaterThan(lists); });
    await pause(30);
    expect(c.seen("workspace.conflicts")).toHaveLength(scans);
    act(() => { c.emit("workspace.conflict.detected", { root_id: "r_notes" }); });
    await waitFor(() => { expect(c.seen("workspace.conflicts").length).toBeGreaterThan(scans); });
  });

  it("where it lives on a computer: in the browser, open Cindro there", async () => {
    const { panel } = await openConnected(core().c);
    const r = await folders(panel);
    const g = await notes(r);
    expect(within(g).getByText("To change where it lives on a computer, open Cindro on that computer.")).toBeInTheDocument();
  });
});

describe("in the desktop app", () => {
  beforeEach(() => {
    Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {}, configurable: true });
  });
  afterEach(() => {
    Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  });

  it("never sends you to the app you're in: it asks Cindro to choose the folder here", async () => {
    const { panel, history } = await openConnected(core().c);
    const r = await folders(panel);
    const g = await notes(r);
    expect(within(g).queryByText(/open Cindro on that computer/)).toBeNull();
    fireEvent.click(within(g).getByRole("button", { name: "Choose where Research notes lives on this computer" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
  });
});

describe("a folder's conflicts", () => {
  it("Compare shows the progress, then one diff of the two copies with where and when", async () => {
    const t = core({ inspect: () => t.c.defer() });
    const { c, panel } = await openConnected(t.c);
    const r = await folders(panel);
    const g = await notes(r);
    const needs = await within(g).findByRole("list", { name: "Needs a look" });
    fireEvent.click(within(needs).getByRole("button", { name: "Compare notes/plan.md" }));
    await waitFor(() => { expect(sent(c, "workspace.conflict.inspect")).toEqual([{ copy: "notes/plan (laptop).md" }]); });
    expect(within(needs).getByRole("button", { name: "Comparing…" })).toHaveAttribute("aria-disabled", "true");
    expect(await within(needs).findByText(SLOW)).toBeInTheDocument();
    act(() => { c.settle("workspace.conflict.inspect", INSPECT); });
    const diff = await within(g).findByRole("region", { name: "notes/plan.md: the two copies" });
    expect(within(diff).getByText("Original · changed 1 h ago · 10 bytes")).toBeInTheDocument();
    expect(within(diff).getByText("Other copy · changed 2 min ago · 12 bytes")).toBeInTheDocument();
    const del = within(diff).getByText("Plan A").closest("[data-kind]");
    const add = within(diff).getByText("Plan B").closest("[data-kind]");
    expect(del).toHaveAttribute("data-kind", "original");
    expect(add).toHaveAttribute("data-kind", "copy");
    expect(within(diff).getByText("Ship it").closest("[data-kind]")).toHaveAttribute("data-kind", "same");
    expect(within(g).getByText("This will: keep both files. The other copy stays as notes/plan (laptop).md.")).toBeInTheDocument();
  });

  it("Keep both sends both revisions, then shows the outcome and moves focus to Needs a look", async () => {
    const { c, panel } = await openConnected(core().c);
    const r = await folders(panel);
    const g = await notes(r);
    await compare(g);
    fireEvent.click(within(g).getByRole("button", { name: "Keep both" }));
    await waitFor(() => {
      expect(sent(c, "workspace.resolve_conflict")).toEqual([{ copy: "notes/plan (laptop).md", original_revision: "rev-a", copy_revision: "rev-b", choice: "keep_both" }]);
    });
    expect(await within(g).findByText("Kept both copies of notes/plan.md.")).toBeInTheDocument();
    expect(await within(g).findByText("No copies to compare.")).toBeInTheDocument();
    expect(within(g).getByText("Kept both copies of notes/plan.md.")).toBeInTheDocument();
    await waitFor(() => { expect(document.activeElement).toBe(within(g).getByRole("heading", { name: "Needs a look" })); });
  });

  it("Save a merge starts from both copies, then saves under a new name", async () => {
    const { c, panel } = await openConnected(core().c);
    const r = await folders(panel);
    const g = await notes(r);
    await compare(g);
    fireEvent.click(within(g).getByRole("button", { name: "Save a merge" }));
    const text = within(g).getByRole("textbox", { name: "Merged text" });
    expect(text).toHaveValue("# Plan\nPlan A\nPlan B\nShip it");
    expect(document.activeElement).toBe(text);
    fireEvent.change(text, { target: { value: "Plan A and B" } });
    expect(within(g).getByRole("textbox", { name: "Save as" })).toHaveValue("notes/plan (merged).md");
    fireEvent.click(within(g).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(sent(c, "workspace.resolve_conflict")).toEqual([
        { copy: "notes/plan (laptop).md", original_revision: "rev-a", copy_revision: "rev-b", choice: "save_merge", path: "notes/plan (merged).md", text: "Plan A and B" },
      ]);
    });
    expect(await within(g).findByText("Saved notes/plan (merged).md")).toBeInTheDocument();
  });

  it("a merge name that's taken says so and offers the next free name (no loop)", async () => {
    const resolve = (p: Obj, n: number) =>
      n === 1 ? { error: { code: "conflict", message: "A file already uses that name." } } : { resolved: true, saved_path: p.path };
    const { c, panel } = await openConnected(core({ resolve }).c);
    const r = await folders(panel);
    const g = await notes(r);
    await compare(g);
    fireEvent.click(within(g).getByRole("button", { name: "Save a merge" }));
    fireEvent.click(within(g).getByRole("button", { name: "Save" }));
    expect(await within(g).findByText("A file already uses that name.")).toBeInTheDocument();
    expect(within(g).queryByText("One of the copies changed. Here they are again.")).toBeNull();
    expect(within(g).getByRole("textbox", { name: "Save as" })).toHaveValue("notes/plan (merged 2).md");
    fireEvent.click(within(g).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(sent(c, "workspace.resolve_conflict")[1]).toMatchObject({ path: "notes/plan (merged 2).md" }); });
    expect(await within(g).findByText("Saved notes/plan (merged 2).md")).toBeInTheDocument();
  });

  it("a copy that changed meanwhile says so and compares again", async () => {
    const resolve = () => ({ error: { code: "conflict", message: "A version changed. Compare the files again before saving." } });
    const inspect = (n: number) => (n === 1 ? INSPECT : { ...INSPECT, copy: { ...INSPECT.copy, revision: "rev-c", text: "# Plan\nPlan C\nShip it" } });
    const { c, panel } = await openConnected(core({ resolve, inspect }).c);
    const r = await folders(panel);
    const g = await notes(r);
    await compare(g);
    fireEvent.click(within(g).getByRole("button", { name: "Keep both" }));
    expect(await within(g).findByText("One of the copies changed. Here they are again.")).toBeInTheDocument();
    await waitFor(() => { expect(c.seen("workspace.conflict.inspect")).toHaveLength(2); });
    expect(await within(g).findByText("Plan C")).toBeInTheDocument();
    expect(within(g).getByRole("button", { name: "Keep both" })).not.toHaveAttribute("aria-disabled", "true");
  });

  it("a merge saved but not marked done says so", async () => {
    const { panel } = await openConnected(core({ resolve: (p) => ({ resolved: false, saved_path: p.path }) }).c);
    const r = await folders(panel);
    const g = await notes(r);
    await compare(g);
    fireEvent.click(within(g).getByRole("button", { name: "Save a merge" }));
    fireEvent.click(within(g).getByRole("button", { name: "Save" }));
    expect(await within(g).findByText("Saved notes/plan (merged).md, but it still needs a look. Try again.")).toBeInTheDocument();
  });

  it("where a merge can't be saved: the hint, and no Save a merge", async () => {
    const conflicts = (p: Obj) => (p.root_id === "r_notes" ? { conflicts: [CONFLICT], can_save_merge: false } : { conflicts: [] });
    const { panel } = await openConnected(core({ conflicts }).c);
    const r = await folders(panel);
    const g = await notes(r);
    await compare(g);
    expect(within(g).getByText("A merge can't be saved in this folder.")).toBeInTheDocument();
    expect(within(g).queryByRole("button", { name: "Save a merge" })).toBeNull();
  });

  it("more than one page: Show more reads the next", async () => {
    const more = { path: "b.md", copy: "b (laptop).md", size: 1, modified_ms: 1 };
    const conflicts = (p: Obj) =>
      p.root_id !== "r_notes"
        ? { conflicts: [] }
        : p.next === "page2"
          ? { conflicts: [more], can_save_merge: true, truncated: false, next: "" }
          : { conflicts: [CONFLICT], can_save_merge: true, truncated: true, next: "page2" };
    const { c, panel } = await openConnected(core({ conflicts }).c);
    const r = await folders(panel);
    const g = await notes(r);
    const needs = await within(g).findByRole("list", { name: "Needs a look" });
    fireEvent.click(within(g).getByRole("button", { name: "Show more" }));
    await waitFor(() => { expect(sent(c, "workspace.conflicts")).toContainEqual({ root_id: "r_notes", next: "page2" }); });
    expect(await within(needs).findByText("b.md")).toBeInTheDocument();
  });

  it("lists what was removed, kept for 30 days, with a way to ask for one back", async () => {
    const { panel, history } = await openConnected(core().c);
    const r = await folders(panel);
    const g = await notes(r);
    const removed = await within(g).findByRole("list", { name: "Removed in the last 30 days" });
    expect(within(removed).getByText("old/draft.md")).toBeInTheDocument();
    fireEvent.click(within(g).getByRole("button", { name: "Ask Cindro to bring one back" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
  });
});

describe("Add a folder and Share", () => {
  it("never offers a worker bot", async () => {
    const { panel } = await openConnected(core().c);
    const r = await folders(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Add a folder" }));
    const form = await within(r).findByRole("group", { name: "Add a folder" });
    expect(within(form).getAllByRole("radio").map((b) => b.textContent)).toEqual(["Cindro", "Scout"]);
    const g = await notes(r);
    fireEvent.click(within(g).getByRole("button", { name: "Share Research notes" }));
    const share = await within(g).findByRole("group", { name: "Share Research notes" });
    expect(within(share).queryByRole("radio", { name: "Runner" })).toBeNull();
  });

  it("Add a folder waits for your OK (focus on it), then lands on the new folder", async () => {
    const t = core();
    const { c, panel } = await openConnected(t.c);
    const r = await folders(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Add a folder" }));
    const form = await within(r).findByRole("group", { name: "Add a folder" });
    fireEvent.click(within(form).getByRole("radio", { name: "Cindro" }));
    fireEvent.change(within(form).getByRole("textbox", { name: "Folder name" }), { target: { value: "Taxes" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    await waitFor(() => { expect(sent(c, "workspace.request_root")).toEqual([{ bot: "exec", name: "Taxes" }]); });
    const waiting = await within(r).findByText("Waiting for your OK");
    await waitFor(() => { expect(document.activeElement).toBe(waiting); });
    expect(within(form).getByRole("button", { name: "Add" })).toHaveAttribute("aria-disabled", "true");
    const before = c.seen("workspace.list").length;
    t.setRoots([EXEC_ROOT, NOTES, { ...NOTES, id: "r_tax", name: "Taxes", owner: "exec", shares: {} }]);
    act(() => { c.emit("workspace.roots.changed", { root_id: "r_tax", approval_id: "ap_root", applied: true }); });
    await waitFor(() => { expect(c.seen("workspace.list").length).toBeGreaterThan(before); });
    expect(await within(r).findByRole("heading", { name: "Taxes" })).toBeInTheDocument();
    expect(within(r).queryByText("Waiting for your OK")).toBeNull();
    const added = within(r).getByText("Taxes added");
    await waitFor(() => { expect(document.activeElement).toBe(added.closest("[tabindex]")); });
  });

  it("a folder you said no to says so, quietly", async () => {
    const { c, panel } = await openConnected(core().c);
    const r = await folders(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Add a folder" }));
    const form = await within(r).findByRole("group", { name: "Add a folder" });
    fireEvent.click(within(form).getByRole("radio", { name: "Scout" }));
    fireEvent.change(within(form).getByRole("textbox", { name: "Folder name" }), { target: { value: "Taxes" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    await within(r).findByText("Waiting for your OK");
    act(() => { c.emit("approval.resolved", { approval_id: "ap_root", decision: "deny" }); });
    const no = await within(r).findByText("Not added: you said no.");
    expect(no).not.toHaveAttribute("role", "alert");
  });

  it.each([
    ["the ask ran out (approval.resolved expired)", (c: ReturnType<typeof core>["c"]) => { c.emit("approval.resolved", { approval_id: "ap_root", decision: "expired" }); }],
    ["Core didn't add it", (c: ReturnType<typeof core>["c"]) => { c.emit("workspace.roots.changed", { approval_id: "ap_root", applied: false, error: "that name is taken" }); }],
  ])("the wait ends when %s", async (what, end) => {
    const { c, panel } = await openConnected(core().c);
    const r = await folders(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Add a folder" }));
    const form = await within(r).findByRole("group", { name: "Add a folder" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Folder name" }), { target: { value: "Taxes" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    await within(r).findByText("Waiting for your OK");
    act(() => { end(c); });
    expect(await within(r).findByText(what.startsWith("the ask") ? "Not added: the request ran out. Ask again." : "Not added: that name is taken")).toBeInTheDocument();
    expect(within(form).getByRole("button", { name: "Add" })).not.toHaveAttribute("aria-disabled", "true");
  });

  it("after a reconnect, the ask is checked again and a lost one ends the wait", async () => {
    const t = core();
    const { c, link, panel } = await openConnected(t.c);
    const r = await folders(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Add a folder" }));
    const form = await within(r).findByRole("group", { name: "Add a folder" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Folder name" }), { target: { value: "Taxes" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    await within(r).findByText("Waiting for your OK");
    c.handle("approval.status", (p) => ({ approval_id: p.approval_id, state: "unknown" }));
    act(() => { c.drop(); });
    await act(async () => { await link.retryNow(); });
    await waitFor(() => { expect(sent(c, "approval.status")).toContainEqual({ approval_id: "ap_root" }); });
    expect(await within(r).findByText("Not added: the request ran out. Ask again.")).toBeInTheDocument();
  });

  it("when the ask's time is up, it's checked and ends the wait", async () => {
    const t = core();
    t.c.handle("workspace.request_root", () => ({ needs_approval: true, approval_id: "ap_root", expires_at: Date.now() + 300 }));
    t.c.handle("approval.status", (p) => ({ approval_id: p.approval_id, state: "unknown" }));
    const { panel } = await openConnected(t.c);
    const r = await folders(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Add a folder" }));
    const form = await within(r).findByRole("group", { name: "Add a folder" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Folder name" }), { target: { value: "Taxes" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    expect(await within(r).findByText("Not added: the request ran out. Ask again.", {}, { timeout: 3000 })).toBeInTheDocument();
  });

  it("Share opens straight to who and what, and asks for your OK", async () => {
    const { c, panel } = await openConnected(core().c);
    const r = await folders(panel);
    const g = await notes(r);
    fireEvent.click(within(g).getByRole("button", { name: "Share Research notes" }));
    const share = await within(g).findByRole("group", { name: "Share Research notes" });
    fireEvent.click(within(share).getByRole("radio", { name: "Cindro" }));
    fireEvent.click(within(share).getByRole("radio", { name: "Read and write" }));
    fireEvent.click(within(share).getByRole("button", { name: "Ask to share" }));
    await waitFor(() => {
      expect(sent(c, "workspace.grant.request")).toEqual([{ bot: "scout", root_id: "r_notes", recipient: "exec", access: "read_write" }]);
    });
    expect(await within(g).findByText("Waiting for your OK")).toBeInTheDocument();
  });
});

describe("on a phone", () => {
  it("says folders are set from a computer and asks Core nothing", async () => {
    const c = core().c;
    const { panel } = await openConnected(c, roleLink(c, "phone"));
    const r = await region(panel);
    expect(await within(r).findByText("Set from a computer.")).toBeInTheDocument();
    expect(c.seen("workspace.list")).toEqual([]);
  });
});
