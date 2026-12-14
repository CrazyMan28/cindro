/**
 * P05: Settings › Connected › Folders. Each folder Core keeps (`workspace.list`) with its owner,
 * where it lives, how it syncs; a folder opens to its conflicts (compare, keep both, save a
 * merge), what was removed in the last 30 days, and Share. Add a folder and Share wait for your OK
 * and land on `workspace.roots.changed`.
 */
import { act, fireEvent, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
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
  original: { present: true, size: 10, modified_ms: 1, revision: "rev-a", text: "Plan A" },
  copy: { present: true, size: 10, modified_ms: 2, revision: "rev-b", text: "Plan B" },
};

interface Opts {
  sync?: (p: Obj) => unknown;
  resolve?: (p: Obj) => unknown;
  roots?: Obj[];
}

function core(opts: Opts = {}) {
  const c = connectedCore();
  let roots = opts.roots ?? [EXEC_ROOT, NOTES];
  c.handle("workspace.list", () => ({ roots }));
  c.handle("workspace.sync_status", (p) => (opts.sync ? opts.sync(p) : { transport: "native" }));
  c.handle("workspace.conflicts", (p) =>
    p.root_id === "r_notes"
      ? { conflicts: [CONFLICT], history: [], can_save_merge: true, truncated: false, folders: [] }
      : { conflicts: [], history: [], can_save_merge: true, truncated: false, folders: [] },
  );
  c.handle("workspace.conflict.inspect", () => INSPECT);
  c.handle("workspace.resolve_conflict", (p) => (opts.resolve ? opts.resolve(p) : { resolved: true, saved_path: typeof p.path === "string" ? p.path : "" }));
  c.handle("workspace.retention.list", (p) =>
    p.root_id === "r_notes"
      ? { entries: [{ path: "old/draft.md", sha256: "aa", object: "o1", size: 5, permissions: 420, modified_ms: 1, retained_ms: Date.now(), batch_id: "b1" }], retention_days: 30 }
      : { entries: [], retention_days: 30 },
  );
  c.handle("workspace.request_root", () => ({ needs_approval: true, approval_id: "ap_root" }));
  c.handle("workspace.grant.request", () => ({ needs_approval: true, approval_id: "ap_grant" }));
  return { c, setRoots: (r: Obj[]) => { roots = r; } };
}

const region = (panel: HTMLElement) => within(panel).findByRole("region", { name: "Folders" });

async function folders(panel: HTMLElement) {
  const r = await region(panel);
  fireEvent.click(await within(r).findByRole("button", { name: "Open Folders" }));
  await within(r).findByRole("list", { name: "Folders" });
  return r;
}

async function notes(r: HTMLElement) {
  fireEvent.click(within(r).getByRole("button", { name: "Open Research notes" }));
  return within(r).findByRole("group", { name: "Research notes" });
}

beforeEach(() => {
  localStorage.clear();
});

describe("Folders (P05)", () => {
  it("opens short: one line, nothing unfolded", async () => {
    const { panel } = await openConnected(core().c);
    const r = await region(panel);
    expect(await within(r).findByText("2 folders")).toBeInTheDocument();
    expect(within(r).queryByRole("list", { name: "Folders" })).toBeNull();
  });

  it("lists each folder with its owner and where it lives", async () => {
    const { panel } = await openConnected(core().c);
    const r = await folders(panel);
    const items = within(within(r).getByRole("list", { name: "Folders" })).getAllByRole("listitem");
    expect(items.map((i) => within(i).getByRole("heading").textContent)).toEqual(["Cindro", "Research notes"]);
    const first = items[0] as HTMLElement;
    expect(within(first).getByText("Cindro's own folder")).toBeInTheDocument();
    expect(within(first).getByText("On cindro-core: /home/sam/Cindro/exec")).toBeInTheDocument();
    expect(within(first).getByText("On Work laptop: C:/Users/sam/Cindro")).toBeInTheDocument();
    expect(within(first).getByText("On studio: D:/Cindro")).toBeInTheDocument();
    expect(within(items[1] as HTMLElement).getByText("Scout's folder · Cindro can read it")).toBeInTheDocument();
  });

  it("says how each folder syncs, in Core's words", async () => {
    const sync = (p: Obj) =>
      p.root_id === "r_notes" ? { transport: "syncthing", configuration: "enabled", health: "syncing", pending: 3 } : { transport: "native" };
    const { panel } = await openConnected(core({ sync }).c);
    const r = await folders(panel);
    expect(await within(r).findByText("Synced by the Cindro app on each computer")).toBeInTheDocument();
    expect(await within(r).findByText("Syncing · 3 files")).toBeInTheDocument();
  });

  it("a sync error shows Core's error", async () => {
    const sync = (p: Obj) => (p.root_id === "r_notes" ? { transport: "syncthing", health: "error", error: "peer refused the folder" } : { transport: "native" });
    const { panel } = await openConnected(core({ sync }).c);
    const r = await folders(panel);
    expect(await within(r).findByText("peer refused the folder")).toBeInTheDocument();
  });
});

describe("a folder's conflicts", () => {
  it("Compare shows both copies; Keep both sends both revisions and reads again", async () => {
    const { c, panel } = await openConnected(core().c);
    const r = await folders(panel);
    const g = await notes(r);
    const needs = await within(g).findByRole("list", { name: "Needs a look" });
    fireEvent.click(within(needs).getByRole("button", { name: "Compare notes/plan.md" }));
    await waitFor(() => { expect(sent(c, "workspace.conflict.inspect")).toEqual([{ copy: "notes/plan (laptop).md" }]); });
    expect(await within(g).findByText("Plan A")).toBeInTheDocument();
    expect(within(g).getByText("Plan B")).toBeInTheDocument();
    const before = c.seen("workspace.conflicts").length;
    fireEvent.click(within(g).getByRole("button", { name: "Keep both" }));
    await waitFor(() => {
      expect(sent(c, "workspace.resolve_conflict")).toEqual([{ copy: "notes/plan (laptop).md", original_revision: "rev-a", copy_revision: "rev-b", choice: "keep_both" }]);
    });
    await waitFor(() => { expect(c.seen("workspace.conflicts").length).toBeGreaterThan(before); });
  });

  it("Save a merge sends the text you wrote and a new name", async () => {
    const { c, panel } = await openConnected(core().c);
    const r = await folders(panel);
    const g = await notes(r);
    fireEvent.click(await within(g).findByRole("button", { name: "Compare notes/plan.md" }));
    await within(g).findByText("Plan B");
    fireEvent.click(within(g).getByRole("button", { name: "Save a merge" }));
    const text = within(g).getByRole("textbox", { name: "Merged text" });
    expect(text).toHaveValue("Plan A");
    fireEvent.change(text, { target: { value: "Plan A and B" } });
    expect(within(g).getByRole("textbox", { name: "Save as" })).toHaveValue("notes/plan (merged).md");
    fireEvent.click(within(g).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(sent(c, "workspace.resolve_conflict")).toEqual([
        { copy: "notes/plan (laptop).md", original_revision: "rev-a", copy_revision: "rev-b", choice: "save_merge", path: "notes/plan (merged).md", text: "Plan A and B" },
      ]);
    });
  });

  it("a copy that changed meanwhile says so and compares again", async () => {
    const resolve = () => ({ error: { code: "conflict", message: "A version changed. Compare the files again before saving." } });
    const { c, panel } = await openConnected(core({ resolve }).c);
    const r = await folders(panel);
    const g = await notes(r);
    fireEvent.click(await within(g).findByRole("button", { name: "Compare notes/plan.md" }));
    await within(g).findByText("Plan B");
    fireEvent.click(within(g).getByRole("button", { name: "Keep both" }));
    expect(await within(g).findByText("One of the copies changed. Here they are again.")).toBeInTheDocument();
    await waitFor(() => { expect(c.seen("workspace.conflict.inspect")).toHaveLength(2); });
  });

  it("lists what was removed in the last 30 days", async () => {
    const { panel } = await openConnected(core().c);
    const r = await folders(panel);
    const g = await notes(r);
    const removed = await within(g).findByRole("list", { name: "Removed in the last 30 days" });
    expect(within(removed).getByText("old/draft.md")).toBeInTheDocument();
  });

  it("where a folder lives on a computer is set from the app there", async () => {
    const { panel } = await openConnected(core().c);
    const r = await folders(panel);
    const g = await notes(r);
    expect(within(g).getByText("Choose where it lives on a computer from the Cindro app there.")).toBeInTheDocument();
  });
});

describe("Add a folder and Share", () => {
  it("Add a folder waits for your OK, then reads the list again", async () => {
    const t = core();
    const { c, panel } = await openConnected(t.c);
    const r = await folders(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Add a folder" }));
    const form = await within(r).findByRole("group", { name: "Add a folder" });
    fireEvent.click(within(form).getByRole("radio", { name: "Cindro" }));
    fireEvent.change(within(form).getByRole("textbox", { name: "Folder name" }), { target: { value: "Taxes" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    await waitFor(() => { expect(sent(c, "workspace.request_root")).toEqual([{ bot: "exec", name: "Taxes" }]); });
    expect(await within(r).findByText("Waiting for your OK")).toBeInTheDocument();
    const before = c.seen("workspace.list").length;
    t.setRoots([EXEC_ROOT, NOTES, { ...NOTES, id: "r_tax", name: "Taxes", owner: "exec", shares: {} }]);
    act(() => { c.emit("workspace.roots.changed", { root_id: "r_tax", approval_id: "ap_root", applied: true }); });
    await waitFor(() => { expect(c.seen("workspace.list").length).toBeGreaterThan(before); });
    expect(await within(r).findByRole("heading", { name: "Taxes" })).toBeInTheDocument();
    expect(within(r).queryByText("Waiting for your OK")).toBeNull();
  });

  it("a folder you said no to says so", async () => {
    const { c, panel } = await openConnected(core().c);
    const r = await folders(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Add a folder" }));
    const form = await within(r).findByRole("group", { name: "Add a folder" });
    fireEvent.click(within(form).getByRole("radio", { name: "Scout" }));
    fireEvent.change(within(form).getByRole("textbox", { name: "Folder name" }), { target: { value: "Taxes" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    await within(r).findByText("Waiting for your OK");
    act(() => { c.emit("approval.resolved", { approval_id: "ap_root", decision: "deny" }); });
    expect(await within(r).findByText("Not added: you said no.")).toBeInTheDocument();
  });

  it("Share asks for your OK to let another bot read or write", async () => {
    const { c, panel } = await openConnected(core().c);
    const r = await folders(panel);
    const g = await notes(r);
    fireEvent.click(within(g).getByRole("button", { name: "More for Research notes" }));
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
