import { expect, test, type Locator, type Page } from "@playwright/test";

// P05 review fixes: the new states of Folders, Remote machines and Virtual machines, dark and
// light, at the phone and the desktop size. Core is played by `page.routeWebSocket` (an admin
// link needs only a reply to its first ping), so no jarvisd runs. The live lines' seconds and the
// pairing code's countdown are masked; reduced motion so nothing is mid-animation.

type Obj = Record<string, unknown>;
type Answer = { result: unknown } | { error: { code: string; message: string } } | "never";

const MIN = 60_000;
const ROOTS = [
  {
    id: "primary-exec",
    name: "Cindro",
    owner: "exec",
    server_path: "/home/sam/.local/share/cindro/bots/exec/workspace",
    device_paths: { lap1: "C:\\Users\\Sam\\Documents\\Cindro\\workspace" },
    shares: {},
  },
  { id: "r_notes", name: "Research notes", owner: "scout", server_path: "/home/sam/Cindro/notes", device_paths: { "studio:windows": "D:\\Notes" }, shares: { exec: "read" } },
];
const CONFLICT = { path: "notes/plan.md", copy: "notes/plan (laptop).md", size: 120, modified_ms: 1 };
const ORIGINAL = "# Plan\n\n- Ship Folders by Friday\n- Alex owns the sync work\n- Next review: Tuesday 10:00";
const OTHER = "# Plan\n\n- Ship Folders by Friday\n- Sam owns the sync work\n- Next review: Wednesday 14:00\n- Add a removed-files view";
const MACHINES = [
  { id: "m1", name: "pve-1", os: "linux", status: "online", caps: ["exec", "screenshot"] },
  { id: "m2", name: "office-pc", os: "windows", status: "offline" },
];
const VMS = [
  { vmid: 101, name: "web", status: "running", cpu_pct: 12, mem_pct: 40 },
  { vmid: 102, name: "db", status: "running", cpu_pct: 63, mem_pct: 81, pending_restart: true },
  { vmid: 103, name: "ci-runner", status: "stopped", blocklisted: true },
];
const LINUX = "curl -fsSL https://core.example.ts.net/machines/install.sh | sudo bash -s -- --code 482913";

function answers(scene: string, now: number): Record<string, (p: Obj) => Answer> {
  return {
    ping: () => ({ result: {} }),
    "bots.list": () => ({
      result: {
        bots: [
          { id: "exec", name: "Cindro", kind: "executive" },
          { id: "scout", name: "Scout", kind: "specialist" },
        ],
      },
    }),
    "devices.overview": () => ({
      result: {
        server: { id: "server", name: "cindro-core", kind: "server", online: true },
        devices: [{ id: "lap1", name: "Work laptop", kind: "laptop", role: "client", online: true }],
        machines: [],
        work_waiting: 0,
      },
    }),
    "workspace.list": () => ({ result: { roots: ROOTS } }),
    "workspace.sync_status": (p) => ({ result: p.root_id === "r_notes" ? { transport: "syncthing", health: "syncing", pending: 3 } : { transport: "native" } }),
    "workspace.conflicts": (p) => ({ result: { conflicts: p.root_id === "r_notes" ? [CONFLICT] : [], can_save_merge: true, truncated: false, next: "" } }),
    "workspace.conflict.inspect": () => ({
      result: {
        path: CONFLICT.path,
        copy_path: CONFLICT.copy,
        original: { present: true, size: 84, modified_ms: now - 60 * MIN, revision: "a", text: ORIGINAL },
        copy: { present: true, size: 112, modified_ms: now - 2 * MIN, revision: "b", text: OTHER },
      },
    }),
    "workspace.retention.list": () => ({ result: { entries: [], retention_days: 30 } }),
    "outpost.list": () =>
      scene === "not-running" ? { error: { code: "outpost_unreachable", message: "unreachable" } } : { result: { machines: MACHINES } },
    "outpost.pair_start": () => ({ result: { pairing_code: "482913", bootstrap_id: "b1", expires_at: now + 10 * MIN, install_cmd_linux: LINUX, install_cmd_windows: LINUX } }),
    "outpost.pair_status": () => ({ result: { status: "pending" } }),
    "outpost.exec": () => "never",
    "proxmox.status": () => ({ result: { vms: VMS } }),
    "proxmox.questions": () => ({ result: { questions: [{ qid: "q1", vmid: 102, question: "db has used over 80% memory for 3 hours. Restart it tonight?", options: ["Yes, tonight", "Not now"] }] } }),
    "proxmox.pinged_list": () => ({ result: { rules: [] } }),
  };
}

async function openConnected(page: Page, theme: string, scene: string) {
  const table = answers(scene, Date.now());
  await page.routeWebSocket(/\/control\/ws/, (ws) => {
    ws.onMessage((m) => {
      const f = JSON.parse(String(m)) as { id?: number; method?: string; params?: Obj };
      if (f.id === undefined || !f.method) return;
      const fn = table[f.method];
      const a: Answer = fn ? fn(f.params ?? {}) : { error: { code: "unsupported", message: "Not here." } };
      if (a === "never") return;
      ws.send(JSON.stringify({ v: 1, id: f.id, ...("result" in a ? { ok: true, result: a.result } : { ok: false, error: a.error }) }));
    });
  });
  const frag = new URLSearchParams({ core: "ws://127.0.0.1:9/control/ws", key: "k" }).toString();
  await page.goto(`/home?sheet=connected&theme=${theme}#${frag}`);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  return page.getByRole("dialog", { name: "Cindro" }).getByRole("region", { name: "Connected" });
}

const live = (page: Page) => [page.getByRole("status").filter({ hasText: /· \d+:\d\d$/ }), page.getByRole("timer")];

/** The state at the top of the sheet's scroll, then the whole window (the sheet scrolls inside it). */
async function shoot(page: Page, top: Locator, name: string) {
  await top.evaluate((el) => { el.scrollIntoView({ block: "start" }); });
  await page.evaluate(() => document.fonts.ready);
  await expect(page).toHaveScreenshot(name, { mask: live(page) });
}

for (const theme of ["dark", "light"] as const) {
  for (const [size, width, height] of [["compact", 412, 915], ["expanded", 1280, 800]] as const) {
    test.describe(`P05 ${theme} ${size}`, () => {
      test.beforeEach(async ({ page }) => {
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ reducedMotion: "reduce" });
      });

      test("Folders: a folder open with its conflict compared", async ({ page }) => {
        const panel = await openConnected(page, theme, "folders");
        const r = panel.getByRole("region", { name: "Folders" });
        await expect(r.getByText("1 to compare")).toBeVisible();
        await r.getByRole("button", { name: "Open Folders" }).click();
        await r.getByRole("button", { name: "Open Research notes" }).click();
        const g = r.getByRole("group", { name: "Research notes" });
        await g.getByRole("button", { name: "Compare notes/plan.md" }).click();
        await expect(g.getByRole("region", { name: "notes/plan.md: the two copies" })).toBeVisible();
        await shoot(page, g, `p05-folders-compare-${theme}-${size}.png`);
      });

      test("Remote machines: not set up on Core", async ({ page }) => {
        const panel = await openConnected(page, theme, "not-running");
        const r = panel.getByRole("region", { name: "Remote machines" });
        await expect(r.getByText("Remote machines aren't set up on cindro-core yet.")).toBeVisible();
        await shoot(page, r, `p05-machines-not-running-${theme}-${size}.png`);
      });

      test("Remote machines: a machine open with its virtual machines", async ({ page }) => {
        const panel = await openConnected(page, theme, "vms");
        const r = panel.getByRole("region", { name: "Remote machines" });
        await r.getByRole("button", { name: "Open Remote machines" }).click();
        await r.getByRole("button", { name: "Open pve-1" }).click();
        const g = r.getByRole("group", { name: "pve-1" });
        await g.getByRole("button", { name: "Check pve-1 for virtual machines" }).click();
        await expect(g.getByRole("list", { name: "Virtual machines on pve-1" })).toBeVisible();
        await shoot(page, g.getByText("Virtual machines on pve-1", { exact: true }).first(), `p05-machine-vms-${theme}-${size}.png`);
      });

      test("Remote machines: Add a machine", async ({ page }) => {
        const panel = await openConnected(page, theme, "add");
        const r = panel.getByRole("region", { name: "Remote machines" });
        await r.getByRole("button", { name: "Open Remote machines" }).click();
        await r.getByRole("button", { name: "Add a machine" }).click();
        await expect(r.getByText("Code 482 913")).toBeVisible();
        await shoot(page, r, `p05-add-machine-${theme}-${size}.png`);
      });

      test("Remote machines: a command running", async ({ page }) => {
        const panel = await openConnected(page, theme, "run");
        const r = panel.getByRole("region", { name: "Remote machines" });
        await r.getByRole("button", { name: "Open Remote machines" }).click();
        await r.getByRole("button", { name: "Open pve-1" }).click();
        const g = r.getByRole("group", { name: "pve-1" });
        await g.getByRole("textbox", { name: "Command for pve-1" }).fill("uptime");
        await g.getByRole("button", { name: "Run" }).click();
        await expect(g.getByRole("button", { name: "Running…" })).toBeVisible();
        await shoot(page, r, `p05-run-running-${theme}-${size}.png`);
      });
    });
  }
}
