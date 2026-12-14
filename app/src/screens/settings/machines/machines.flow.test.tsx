/**
 * P05: Settings › Connected › Remote machines and, inside a Linux machine that runs Proxmox, its
 * Virtual machines. outpost-mcp's answers arrive as results even when they are errors, and are
 * said in plain words (never a raw code); every slow call shows progress with the seconds, and the
 * pressed button keeps focus (aria-disabled, never a frozen disabled button). Core sends no event
 * for any of this: each change reads the list again, and the list is read again while shown.
 */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { clipboard, connectedCore, openConnected, roleLink, sent, type Obj } from "../../../../tests/unit/harness/connectedCore";

const PVE = { id: "m1", name: "pve-1", os: "linux", transport: "ws", status: "online", last_seen: Date.now(), paired_at: 1, caps: ["exec", "screenshot"] };
const OFFICE = { id: "m2", name: "office-pc", os: "windows", transport: "ws", status: "offline", last_seen: Date.now() - 3_600_000, paired_at: 1, caps: [] };
const VMS = [
  { vmid: 101, name: "web", status: "running", cores: 2, memory_mb: 2048, cpu_pct: 12, mem_pct: 40, blocklisted: false, pending_restart: false },
  { vmid: 102, name: "db", status: "running", cores: 4, memory_mb: 8192, cpu_pct: 3, mem_pct: 71, blocklisted: true, pending_restart: false },
];
const RULE = { id: "rule1", name: "Disk alert", vmid: 102, trigger: { type: "condition", condition: "disk over 90%" }, action: "tell me", enabled: true, created_at: 1 };
const PNG = "iVBORw0KGgo=";
const SLOW = /· \d+:\d\d$/;

interface Opts {
  list?: () => unknown;
  exec?: (p: Obj) => unknown;
  status?: () => unknown;
  pairStart?: () => unknown;
  pairStatus?: () => unknown;
  revoke?: (p: Obj) => unknown;
  screenshot?: () => unknown;
  scoutStatus?: (n: number) => unknown;
  setBlocklist?: (p: Obj) => unknown;
  restart?: (p: Obj) => unknown;
  answer?: (p: Obj) => unknown;
  pinged?: () => unknown;
}

function core(opts: Opts = {}) {
  const c = connectedCore();
  let machines: Obj[] = [PVE, OFFICE];
  let blocked = [102];
  let scoutCalls = 0;
  c.handle("outpost.list", () => (opts.list ? opts.list() : { machines }));
  c.handle("outpost.pair_start", () =>
    opts.pairStart
      ? opts.pairStart()
      : {
          pairing_code: "482913",
          bootstrap_id: "boot1",
          expires_at: Date.now() + 600_000,
          install_cmd_linux: "curl -fsSL http://100.64.1.2:8798/install.sh | sh -s 482913",
          install_cmd_windows: "iwr http://100.64.1.2:8798/install.ps1 | iex",
        },
  );
  c.handle("outpost.pair_status", () => {
    if (opts.pairStatus) return opts.pairStatus();
    machines = [...machines, { ...PVE, id: "m3", name: "pve-2" }];
    return { status: "paired", machine_id: "m3" };
  });
  c.handle("outpost.exec", (p) => (opts.exec ? opts.exec(p) : { ok: true, exit_code: 0, output: "up 3 days", error: "" }));
  c.handle("outpost.screenshot", () => (opts.screenshot ? opts.screenshot() : { ok: true, image_base64: PNG, width: 10, height: 10, captured_at: 1, error: "" }));
  c.handle("outpost.revoke", (p) => {
    if (opts.revoke) return opts.revoke(p);
    machines = machines.filter((m) => m.id !== p.machine);
    return { ok: true, revoked: true };
  });
  c.handle("proxmox.status", () => (opts.status ? opts.status() : { vms: VMS.map((v) => ({ ...v, blocklisted: blocked.includes(v.vmid) })) }));
  c.handle("proxmox.restart_vm", (p) => (opts.restart ? opts.restart(p) : { ok: true, vmid: p.vmid }));
  c.handle("proxmox.set_blocklist", (p) => {
    if (opts.setBlocklist) return opts.setBlocklist(p);
    blocked = p.vmids as number[];
    return { ok: true, vmids: p.vmids };
  });
  c.handle("proxmox.questions", () => ({ questions: [{ qid: "q1", vmid: 102, question: "Can I update db?", options: ["Yes", "Later"], at: 1 }] }));
  c.handle("proxmox.answer", (p) => (opts.answer ? opts.answer(p) : { ok: true, qid: p.qid }));
  c.handle("proxmox.scout", () => ({ ok: true, started: true }));
  c.handle("proxmox.scout_status", () => {
    scoutCalls += 1;
    return opts.scoutStatus ? opts.scoutStatus(scoutCalls) : { scout: { state: "running", started_at: 500, total: 2, done: 1, current_vmid: 102, current_name: "db" } };
  });
  c.handle("proxmox.pinged_list", () => (opts.pinged ? opts.pinged() : { rules: [RULE, { ...RULE, id: "rule9", name: "Nightly", enabled: false, trigger: { type: "schedule", time: "02:00" } }], events: [] }));
  c.handle("proxmox.pinged_add", (p) => ({ ok: true, rule: { ...RULE, id: "rule2", name: p.name } }));
  c.handle("proxmox.pinged_remove", (p) => ({ ok: true, removed: p.rule_id }));
  c.handle("proxmox.send_directive", () => ({ ok: true }));
  return c;
}

const region = (panel: HTMLElement) => within(panel).findByRole("region", { name: "Remote machines" });

async function machines(panel: HTMLElement) {
  const r = await region(panel);
  fireEvent.click(await within(r).findByRole("button", { name: "Open Remote machines" }));
  await within(r).findByRole("list", { name: "Remote machines" });
  return r;
}

async function pve(r: HTMLElement) {
  fireEvent.click(within(r).getByRole("button", { name: "Open pve-1" }));
  return within(r).findByRole("group", { name: "pve-1" });
}

async function vms(g: HTMLElement) {
  fireEvent.click(within(g).getByRole("button", { name: "Check pve-1 for virtual machines" }));
  return within(g).findByRole("list", { name: "Virtual machines on pve-1" });
}

async function moreVms(g: HTMLElement) {
  await vms(g);
  fireEvent.click(within(g).getByRole("button", { name: "More for virtual machines on pve-1" }));
}

const run = (g: HTMLElement, cmd: string) => {
  fireEvent.change(within(g).getByRole("textbox", { name: "Command for pve-1" }), { target: { value: cmd } });
  fireEvent.click(within(g).getByRole("button", { name: "Run" }));
};

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  localStorage.clear();
});

describe("Remote machines (P05)", () => {
  it("opens short with how many are online", async () => {
    const { panel } = await openConnected(core());
    const r = await region(panel);
    expect(await within(r).findByText("2 machines · 1 online")).toBeInTheDocument();
    expect(within(r).queryByRole("list", { name: "Remote machines" })).toBeNull();
  });

  it("lists each machine with its system and whether it's online", async () => {
    const { panel } = await openConnected(core());
    const r = await machines(panel);
    const items = within(within(r).getByRole("list", { name: "Remote machines" })).getAllByRole("listitem");
    expect(items.map((i) => within(i).getByRole("heading").textContent)).toEqual(["pve-1", "office-pc"]);
    expect(within(items[0] as HTMLElement).getByText("Linux · Online")).toBeInTheDocument();
    expect(within(items[1] as HTMLElement).getByText("Windows · Offline · seen 1 h ago")).toBeInTheDocument();
  });

  it("whether a machine is online is read again: on reopening, and while shown", async () => {
    const c = core();
    const { panel, history } = await openConnected(c);
    await region(panel);
    await waitFor(() => { expect(c.seen("outpost.list").length).toBeGreaterThan(0); });
    const before = c.seen("outpost.list").length;
    act(() => { history.push("/home"); });
    await waitFor(() => { expect(screen.queryByRole("region", { name: "Remote machines" })).toBeNull(); });
    act(() => { history.push("/home?sheet=connected"); });
    await waitFor(() => { expect(c.seen("outpost.list").length).toBeGreaterThan(before); });
  });

  it("not set up: says so plainly with a way on (Set it up asks Cindro), and Try again", async () => {
    const list = () => ({ error: { code: "outpost_unreachable", message: "outpost-mcp (:8798) unreachable" } });
    const { panel, history } = await openConnected(core({ list }));
    const r = await region(panel);
    expect(await within(r).findByText("Remote machines aren't set up on cindro-core yet.")).toBeInTheDocument();
    expect(within(r).queryByText(/outpost/i)).toBeNull();
    expect(within(r).getByRole("button", { name: "Try again" })).toBeInTheDocument();
    fireEvent.click(within(r).getByRole("button", { name: "Set it up" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
    const box = await screen.findByRole("combobox", { name: /Message/ });
    await waitFor(() => { expect(box).toHaveValue("Help me with setting up remote machines on cindro-core: "); });
  });

  it("no key: an error inside Core's answer is still an error, with Add the key", async () => {
    const list = () => ({ error: "Unauthorized", message: "Invalid or missing bearer token" });
    const { panel, history } = await openConnected(core({ list }));
    const r = await region(panel);
    expect(await within(r).findByText("Remote machines need their key on cindro-core.")).toBeInTheDocument();
    fireEvent.click(within(r).getByRole("button", { name: "Add the key" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
  });

  it("none yet: Add a machine is right on the line", async () => {
    const { panel } = await openConnected(core({ list: () => ({ machines: [] }) }));
    const r = await region(panel);
    expect(await within(r).findByText("No remote machines yet")).toBeInTheDocument();
    fireEvent.click(within(r).getByRole("button", { name: "Add a machine" }));
    expect(await within(r).findByRole("group", { name: "Add a machine" })).toBeInTheDocument();
  });
});

describe("Add a machine", () => {
  it("leads with the command to copy, says it's waiting, and lands on the new machine", async () => {
    const writeText = clipboard();
    const t = core({ pairStatus: () => t.defer() });
    const { c, panel } = await openConnected(t);
    const r = await machines(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Add a machine" }));
    const add = await within(r).findByRole("group", { name: "Add a machine" });
    await waitFor(() => { expect(sent(c, "outpost.pair_start")).toEqual([{}]); });
    expect(await within(add).findByText("On the machine you're adding, paste this:")).toBeInTheDocument();
    expect(within(add).getByTestId("install-cmd")).toHaveTextContent("install.sh");
    expect(within(add).getByText("Code 482 913")).toBeInTheDocument();
    expect(within(add).getByRole("timer")).toHaveTextContent(/^(10:00|9:5\d)$/);
    expect(within(add).getByText("Waiting for the machine to pair…")).toBeInTheDocument();
    fireEvent.click(within(add).getByRole("radio", { name: "Windows" }));
    expect(within(add).getByTestId("install-cmd")).toHaveTextContent("install.ps1");
    fireEvent.click(within(add).getByRole("button", { name: "Copy the command" }));
    await waitFor(() => { expect(writeText).toHaveBeenCalledWith("iwr http://100.64.1.2:8798/install.ps1 | iex"); });
    await waitFor(() => { expect(sent(c, "outpost.pair_status")[0]).toEqual({ bootstrap_id: "boot1" }); });
    t.handle("outpost.list", () => ({ machines: [PVE, OFFICE, { ...PVE, id: "m3", name: "pve-2" }] }));
    act(() => { c.settle("outpost.pair_status", { status: "paired", machine_id: "m3" }); });
    expect(await within(r).findByText("pve-2 paired")).toBeInTheDocument();
    expect(within(r).queryByRole("group", { name: "Add a machine" })).toBeNull();
    await waitFor(() => { expect(document.activeElement).toBe(within(r).getByRole("button", { name: "Open pve-2" })); });
  });

  it("an unknown pairing (outpost-mcp restarted) ends the wait: no more polling", async () => {
    const t = core({ pairStatus: () => ({ status: "unknown" }) });
    const { c, panel } = await openConnected(t);
    const r = await machines(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Add a machine" }));
    const add = await within(r).findByRole("group", { name: "Add a machine" });
    expect(await within(add).findByText("This code ran out.")).toBeInTheDocument();
    expect(within(add).getByRole("button", { name: "New code" })).toBeInTheDocument();
    const calls = c.seen("outpost.pair_status").length;
    await pause(3500);
    expect(c.seen("outpost.pair_status")).toHaveLength(calls);
  }, 10_000);

  it("an expired code, or a refusal inside the answer, also ends the wait", async () => {
    const t = core({ pairStatus: () => ({ error: "Unauthorized", message: "Invalid or missing bearer token" }) });
    const { c, panel } = await openConnected(t);
    const r = await machines(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Add a machine" }));
    const add = await within(r).findByRole("group", { name: "Add a machine" });
    expect(await within(add).findByText("Remote machines need their key on cindro-core.")).toBeInTheDocument();
    const calls = c.seen("outpost.pair_status").length;
    t.handle("outpost.pair_status", () => ({ status: "expired" }));
    fireEvent.click(within(add).getByRole("button", { name: "New code" }));
    expect(await within(add).findByText("This code ran out.")).toBeInTheDocument();
    expect(c.seen("outpost.pair_status")).toHaveLength(calls + 1);
  });

  it("no Tailscale on Core's computer: the fix asks Cindro, not New code", async () => {
    const pairStart = () => ({ error: "pairing_needs_tailnet", message: "pair over the tailnet or https" });
    const { panel, history } = await openConnected(core({ pairStart }));
    const r = await machines(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Add a machine" }));
    const add = await within(r).findByRole("group", { name: "Add a machine" });
    expect(await within(add).findByText("Pairing a machine needs Tailscale on cindro-core.")).toBeInTheDocument();
    expect(within(add).queryByRole("button", { name: "New code" })).toBeNull();
    fireEvent.click(within(add).getByRole("button", { name: "Ask Cindro to set up Tailscale" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
  });

  it("a copy that fails says how to copy by hand", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("no")) }, configurable: true });
    const { panel } = await openConnected(core({ pairStatus: () => ({ status: "pending" }) }));
    const r = await machines(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Add a machine" }));
    const add = await within(r).findByRole("group", { name: "Add a machine" });
    fireEvent.click(await within(add).findByRole("button", { name: "Copy the command" }));
    expect(await within(add).findByText("Couldn't copy. Select the command and copy it.")).toBeInTheDocument();
  });
});

describe("one machine", () => {
  it("Run sends a long timeout, shows the seconds with focus kept, then the output to copy", async () => {
    const t = core({ exec: () => t.defer() });
    const { c, panel } = await openConnected(t);
    const r = await machines(panel);
    const g = await pve(r);
    expect(within(g).getByText("Command")).toBeInTheDocument();
    expect(within(g).getByRole("textbox", { name: "Command for pve-1" })).toHaveAttribute("placeholder", "A command to run on pve-1");
    run(g, "uptime");
    await waitFor(() => { expect(sent(c, "outpost.exec")).toEqual([{ machine: "m1", cmd: "uptime", timeout: 590 }]); });
    const busy = within(g).getByRole("button", { name: "Running…" });
    expect(busy).toHaveAttribute("aria-disabled", "true");
    expect(busy).not.toBeDisabled();
    const line = await within(g).findByText(/^Running on pve-1 · \d+:\d\d$/);
    expect(line.closest("[role=status]")).not.toBeNull();
    expect(within(g).getByRole("button", { name: "Stop waiting" })).toBeInTheDocument();
    act(() => { c.settle("outpost.exec", { ok: true, exit_code: 0, output: "up 3 days", error: "" }); });
    const out = await within(g).findByRole("region", { name: "Output from pve-1" });
    expect(within(out).getByText("up 3 days")).toBeInTheDocument();
    expect(within(out).getByRole("button", { name: "Copy" })).toBeInTheDocument();
    expect(within(g).getByText("Done")).toBeInTheDocument();
    expect(within(g).queryByText(/exit/)).toBeNull();
  });

  it("an error exit says so without jargon", async () => {
    const { panel } = await openConnected(core({ exec: () => ({ ok: true, exit_code: 2, output: "no such file", error: "" }) }));
    const r = await machines(panel);
    const g = await pve(r);
    run(g, "ls /nope");
    expect(await within(g).findByText("Stopped with an error (2)")).toBeInTheDocument();
  });

  it("a command that ran out of time still shows what it printed", async () => {
    const { panel } = await openConnected(core({ exec: () => ({ ok: false, exit_code: -1, output: "Get:1 partial", error: "timeout" }) }));
    const r = await machines(panel);
    const g = await pve(r);
    run(g, "apt-get update");
    expect(await within(g).findByText("Get:1 partial")).toBeInTheDocument();
    expect(within(g).getByText("It ran out of time. This is what it printed first.")).toBeInTheDocument();
    expect(within(g).queryByText("timeout")).toBeNull();
  });

  it.each([
    [{ ok: false, exit_code: -1, output: "", error: "exec_not_lent: shell exec is not lent on this machine" }, "Running commands is turned off on pve-1."],
    [{ ok: false, exit_code: -1, output: "", error: "machine_offline" }, "pve-1 is offline."],
    [{ ok: false, exit_code: -1, output: "", error: "agent_timeout" }, "pve-1 didn't answer in time."],
    [{ error: { code: "outpost_unreachable", message: "outpost-mcp (:8798) unreachable" } }, "Remote machines aren't set up on cindro-core yet."],
  ])("a refusal is said in plain words, with Ask Cindro: %j", async (answer, words) => {
    const { panel } = await openConnected(core({ exec: () => answer }));
    const r = await machines(panel);
    const g = await pve(r);
    run(g, "ls");
    expect(await within(g).findByText(words)).toBeInTheDocument();
    expect(within(g).queryByText(/outpost|_/)).toBeNull();
    expect(within(g).getByRole("button", { name: "Ask Cindro" })).toBeInTheDocument();
  });

  it("Stop waiting drops the result and frees Run", async () => {
    const t = core({ exec: () => t.defer() });
    const { c, panel } = await openConnected(t);
    const r = await machines(panel);
    const g = await pve(r);
    run(g, "sleep 900");
    fireEvent.click(await within(g).findByRole("button", { name: "Stop waiting" }));
    expect(await within(g).findByText("Stopped waiting. It may still finish on pve-1.")).toBeInTheDocument();
    expect(within(g).getByRole("button", { name: "Run" })).not.toHaveAttribute("aria-disabled", "true");
    act(() => { c.settle("outpost.exec", { ok: true, exit_code: 0, output: "late", error: "" }); });
    await pause(20);
    expect(within(g).queryByText("late")).toBeNull();
  });

  it("See the screen shows the seconds, then the screenshot with when, and Take another", async () => {
    const t = core({ screenshot: () => t.defer() });
    const { c, panel } = await openConnected(t);
    const r = await machines(panel);
    const g = await pve(r);
    fireEvent.click(within(g).getByRole("button", { name: "See the screen of pve-1" }));
    await waitFor(() => { expect(sent(c, "outpost.screenshot")).toEqual([{ machine: "m1" }]); });
    expect(await within(g).findByText(/^Getting pve-1's screen · \d+:\d\d$/)).toBeInTheDocument();
    act(() => { c.settle("outpost.screenshot", { ok: true, image_base64: PNG, width: 10, height: 10, captured_at: 1, error: "" }); });
    expect(await within(g).findByRole("img", { name: "pve-1's screen" })).toHaveAttribute("src", `data:image/png;base64,${PNG}`);
    expect(within(g).getByText("pve-1's screen · just now")).toBeInTheDocument();
    expect(within(g).getByRole("button", { name: "Take another" })).toBeInTheDocument();
  });

  it("a screenshot that comes back empty says so", async () => {
    const { panel } = await openConnected(core({ screenshot: () => ({ ok: false, image_base64: "", error: "" }) }));
    const r = await machines(panel);
    const g = await pve(r);
    fireEvent.click(within(g).getByRole("button", { name: "See the screen of pve-1" }));
    expect(await within(g).findByText("Couldn't get the screen of pve-1.")).toBeInTheDocument();
  });

  it("an offline machine offers nothing that can only fail", async () => {
    const { panel } = await openConnected(core());
    const r = await machines(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Open office-pc" }));
    const g = await within(r).findByRole("group", { name: "office-pc" });
    expect(within(g).getByText("office-pc is offline. It can't run anything until it's back.")).toBeInTheDocument();
    expect(within(g).queryByRole("textbox")).toBeNull();
    expect(within(g).queryByRole("button", { name: /screen|virtual machines/ })).toBeNull();
  });

  it("Forget: More opens what it will do, shows progress, then says so and keeps focus in the list", async () => {
    const t = core();
    const { c, panel } = await openConnected(t);
    const r = await machines(panel);
    fireEvent.click(within(r).getByRole("button", { name: "More for office-pc" }));
    expect(within(r).getByText("This will: remove office-pc. It has to pair again to come back.")).toBeInTheDocument();
    expect(document.activeElement).toBe(within(r).getByRole("button", { name: "Cancel" }));
    const revoke = t.defer();
    t.handle("outpost.revoke", () => revoke);
    fireEvent.click(within(r).getByRole("button", { name: "Forget" }));
    await waitFor(() => { expect(sent(c, "outpost.revoke")).toEqual([{ machine: "m2" }]); });
    expect(within(r).getByRole("button", { name: "Forgetting…" })).toHaveAttribute("aria-disabled", "true");
    expect(await within(r).findByText(/^Forgetting office-pc · \d+:\d\d$/)).toBeInTheDocument();
    expect(c.seen("outpost.revoke")[0]).toHaveProperty("request_id");
    t.handle("outpost.list", () => ({ machines: [PVE] }));
    act(() => { c.settle("outpost.revoke", { ok: true, revoked: true }); });
    expect(await within(r).findByText("office-pc forgotten.")).toBeInTheDocument();
    await waitFor(() => { expect(within(r).queryByRole("heading", { name: "office-pc" })).toBeNull(); });
    expect(document.activeElement).toBe(within(r).getByRole("button", { name: "Add a machine" }));
  });

  it("Cancel closes More and gives focus back", async () => {
    const { panel } = await openConnected(core());
    const r = await machines(panel);
    const more = within(r).getByRole("button", { name: "More for office-pc" });
    fireEvent.click(more);
    fireEvent.click(within(r).getByRole("button", { name: "Cancel" }));
    expect(within(r).queryByText(/^This will: remove office-pc/)).toBeNull();
    expect(document.activeElement).toBe(more);
  });

  it("a Forget that isn't done says so", async () => {
    const { panel } = await openConnected(core({ revoke: () => ({ ok: false, revoked: false }) }));
    const r = await machines(panel);
    fireEvent.click(within(r).getByRole("button", { name: "More for office-pc" }));
    fireEvent.click(within(r).getByRole("button", { name: "Forget" }));
    expect(await within(r).findByText("Couldn't forget office-pc. Try again.")).toBeInTheDocument();
  });
});

describe("Virtual machines (Proxmox)", () => {
  it("Check asks the machine with the seconds, lists its VMs and moves focus to them", async () => {
    const t = core({ status: () => t.defer() });
    const { c, panel } = await openConnected(t);
    const r = await machines(panel);
    const g = await pve(r);
    expect(within(g).getByRole("button", { name: "Check pve-1 for virtual machines" })).toHaveTextContent("Check virtual machines");
    fireEvent.click(within(g).getByRole("button", { name: "Check pve-1 for virtual machines" }));
    expect(await within(g).findByText(/^Asking pve-1 · \d+:\d\d$/)).toBeInTheDocument();
    act(() => { c.settle("proxmox.status", { vms: VMS }); });
    const list = await within(g).findByRole("list", { name: "Virtual machines on pve-1" });
    expect(within(list).getAllByRole("heading").map((h) => h.textContent)).toEqual(["web", "db"]);
    expect(within(list).getByText("12% CPU · 40% memory")).toBeInTheDocument();
    expect(within(list).getAllByText("Running")).toHaveLength(2);
    expect(within(list).getByText("Left alone")).toBeInTheDocument();
    await waitFor(() => { expect(document.activeElement).toBe(within(g).getByRole("heading", { name: "Virtual machines on pve-1" })); });
  });

  it("is short: about ten things to touch, the rest behind More", async () => {
    const { panel } = await openConnected(core());
    const r = await machines(panel);
    const g = await pve(r);
    await vms(g);
    await within(g).findByRole("group", { name: "Can I update db?" });
    expect(within(g).getAllByRole("button").length).toBeLessThanOrEqual(12);
    expect(within(g).queryByRole("button", { name: /Look over/ })).toBeNull();
    expect(within(g).queryByRole("list", { name: "Alerts" })).toBeNull();
  });

  it("a machine with no VMs (not Proxmox) offers nothing more and asks nothing more", async () => {
    const { c, panel } = await openConnected(core({ status: () => ({ vms: [] }) }));
    const r = await machines(panel);
    const g = await pve(r);
    fireEvent.click(within(g).getByRole("button", { name: "Check pve-1 for virtual machines" }));
    expect(await within(g).findByText("No virtual machines here.")).toBeInTheDocument();
    await pause(30);
    expect(c.seen("proxmox.questions")).toEqual([]);
    expect(c.seen("proxmox.pinged_list")).toEqual([]);
    expect(within(g).queryByRole("button", { name: /More for virtual machines/ })).toBeNull();
  });

  it("only a Linux machine is offered a check", async () => {
    const win = { ...OFFICE, status: "online" };
    const { panel } = await openConnected(core({ list: () => ({ machines: [PVE, win] }) }));
    const r = await machines(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Open office-pc" }));
    const g = await within(r).findByRole("group", { name: "office-pc" });
    expect(within(g).queryByRole("button", { name: /virtual machines/ })).toBeNull();
  });

  it("a failed check says why and offers Check again", async () => {
    let calls = 0;
    const status = () => {
      calls += 1;
      return calls === 1 ? { error: { code: "exec_failed", message: "qm: command not found" } } : { vms: VMS };
    };
    const { c, panel } = await openConnected(core({ status }));
    const r = await machines(panel);
    const g = await pve(r);
    fireEvent.click(within(g).getByRole("button", { name: "Check pve-1 for virtual machines" }));
    expect(await within(g).findByText("qm: command not found")).toBeInTheDocument();
    fireEvent.click(within(g).getByRole("button", { name: "Check again" }));
    await within(g).findByRole("list", { name: "Virtual machines on pve-1" });
    expect(c.seen("proxmox.status")).toHaveLength(2);
  });

  it("Restart: under the VM's More, says what it will do, shows progress, then that it was sent", async () => {
    const t = core({ restart: () => t.defer() });
    const { c, panel } = await openConnected(t);
    const r = await machines(panel);
    const g = await pve(r);
    const list = await vms(g);
    fireEvent.click(within(list).getByRole("button", { name: "More for web" }));
    fireEvent.click(within(list).getByRole("button", { name: "Restart web" }));
    expect(within(list).getByText("This will: restart web on pve-1.")).toBeInTheDocument();
    fireEvent.click(within(list).getByRole("button", { name: "Restart" }));
    await waitFor(() => { expect(sent(c, "proxmox.restart_vm")).toEqual([{ machine: "m1", vmid: 101 }]); });
    expect(c.seen("proxmox.restart_vm")[0]).toHaveProperty("request_id");
    expect(within(list).getByRole("button", { name: "Restarting…" })).toHaveAttribute("aria-disabled", "true");
    expect(await within(list).findByText(/^Restarting web on pve-1 · \d+:\d\d$/)).toBeInTheDocument();
    act(() => { c.settle("proxmox.restart_vm", { ok: true, vmid: 101 }); });
    expect(await within(list).findByText("Restart sent to web.")).toBeInTheDocument();
  });

  it("Leave alone is a switch that turns at once and sends the whole list", async () => {
    const t = core({ setBlocklist: () => t.defer() });
    const { c, panel } = await openConnected(t);
    const r = await machines(panel);
    const g = await pve(r);
    const list = await vms(g);
    fireEvent.click(within(list).getByRole("button", { name: "More for db" }));
    expect(within(list).getByRole("switch", { name: "Leave db alone" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(within(list).getByRole("button", { name: "More for web" }));
    const web = within(list).getByRole("switch", { name: "Leave web alone" });
    fireEvent.click(web);
    expect(web).toHaveAttribute("aria-checked", "true");
    expect(web).toHaveAttribute("aria-disabled", "true");
    expect(await within(list).findByText(SLOW)).toBeInTheDocument();
    await waitFor(() => { expect(sent(c, "proxmox.set_blocklist")).toEqual([{ machine: "m1", vmids: [102, 101] }]); });
    expect(c.seen("proxmox.set_blocklist")[0]).toHaveProperty("request_id");
  });

  it("two quick Leave alone changes never undo each other (the second starts from the first)", async () => {
    const t = core();
    const { c, panel } = await openConnected(t);
    const r = await machines(panel);
    const g = await pve(r);
    const list = await vms(g);
    t.handle("proxmox.status", () => t.defer());
    fireEvent.click(within(list).getByRole("button", { name: "More for web" }));
    fireEvent.click(within(list).getByRole("switch", { name: "Leave web alone" }));
    await waitFor(() => { expect(sent(c, "proxmox.set_blocklist")).toHaveLength(1); });
    await waitFor(() => { expect(c.seen("proxmox.status").length).toBeGreaterThan(1); });
    fireEvent.click(within(list).getByRole("button", { name: "More for db" }));
    const db = within(list).getByRole("switch", { name: "Leave db alone" });
    await waitFor(() => { expect(db).not.toHaveAttribute("aria-disabled", "true"); });
    fireEvent.click(db);
    await waitFor(() => { expect(sent(c, "proxmox.set_blocklist")).toHaveLength(2); });
    expect(sent(c, "proxmox.set_blocklist")[1]).toEqual({ machine: "m1", vmids: [101] });
  });

  it("the helper's question comes first; an option answers it, then it's gone and says Sent", async () => {
    const t = core({ answer: () => t.defer() });
    const { c, panel } = await openConnected(t);
    const r = await machines(panel);
    const g = await pve(r);
    const list = await vms(g);
    const q = await within(g).findByRole("group", { name: "Can I update db?" });
    expect(q.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(within(q).getByRole("button", { name: "Yes" }));
    await waitFor(() => { expect(sent(c, "proxmox.answer")).toEqual([{ machine: "m1", qid: "q1", answer: "Yes" }]); });
    expect(c.seen("proxmox.answer")[0]).toHaveProperty("request_id");
    expect(await within(g).findByText(/^You said: Yes · sending · \d+:\d\d$/)).toBeInTheDocument();
    act(() => { c.settle("proxmox.answer", { ok: true, qid: "q1" }); });
    expect(await within(g).findByText("Sent.")).toBeInTheDocument();
    expect(within(g).queryByRole("group", { name: "Can I update db?" })).toBeNull();
  });

  it("answers in your own words too", async () => {
    const { c, panel } = await openConnected(core());
    const r = await machines(panel);
    const g = await pve(r);
    await vms(g);
    const q = await within(g).findByRole("group", { name: "Can I update db?" });
    fireEvent.change(within(q).getByRole("textbox", { name: "Your answer" }), { target: { value: "after 10pm" } });
    fireEvent.click(within(q).getByRole("button", { name: "Answer" }));
    await waitFor(() => { expect(sent(c, "proxmox.answer")).toEqual([{ machine: "m1", qid: "q1", answer: "after 10pm" }]); });
  });

  it("Look over every virtual machine ignores the last run, shows how far it got, then each result", async () => {
    const scoutStatus = (n: number) =>
      n === 1
        ? { scout: { state: "done", started_at: 100, total: 1, done: 1, results: [{ vmid: 9, name: "old", ok: true, summary: "from before" }] } }
        : n === 2
          ? { scout: { state: "done", started_at: 100, total: 1, done: 1, results: [{ vmid: 9, name: "old", ok: true, summary: "from before" }] } }
          : n === 3
            ? { scout: { state: "running", started_at: 200, total: 2, done: 1, current_name: "db" } }
            : {
                scout: {
                  state: "done",
                  started_at: 200,
                  total: 2,
                  done: 2,
                  results: [
                    { vmid: 101, name: "web", ok: true, summary: "Ubuntu 22.04 · nginx" },
                    { vmid: 102, name: "db", ok: false, summary: "", error: "no guest agent" },
                  ],
                },
              };
    const { c, panel } = await openConnected(core({ scoutStatus }));
    const r = await machines(panel);
    const g = await pve(r);
    await moreVms(g);
    fireEvent.click(within(g).getByRole("button", { name: "Look over every virtual machine" }));
    await waitFor(() => { expect(sent(c, "proxmox.scout")).toEqual([{ machine: "m1" }]); });
    expect(c.seen("proxmox.scout")[0]).toHaveProperty("request_id");
    expect(await within(g).findByText("Looked at 1 of 2 · now db", {}, { timeout: 8000 })).toBeInTheDocument();
    expect(within(g).queryByText(/from before/)).toBeNull();
    const results = await within(g).findByRole("list", { name: "What it found" }, { timeout: 8000 });
    expect(within(results).getByText("Ubuntu 22.04 · nginx")).toBeInTheDocument();
    expect(within(results).getByText("no guest agent")).toBeInTheDocument();
    expect(within(g).getByText("Looked over 2 virtual machines.")).toBeInTheDocument();
    const calls = c.seen("proxmox.scout_status").length;
    await pause(2300);
    expect(c.seen("proxmox.scout_status")).toHaveLength(calls);
  }, 20_000);

  it("a look-over stuck on an old run gives up and frees the button", async () => {
    const stuck = { scout: { state: "running", started_at: 100, total: 4, done: 1, current_name: "db" } };
    const { panel } = await openConnected(core({ scoutStatus: () => stuck }));
    const r = await machines(panel);
    const g = await pve(r);
    await moreVms(g);
    fireEvent.click(within(g).getByRole("button", { name: "Look over every virtual machine" }));
    expect(await within(g).findByText(/^Starting · \d+:\d\d$/)).toBeInTheDocument();
    // The runner's own status never changes from the run before: after the start-up window, it gave up.
    expect(await within(g).findByText("It didn't start. Try again.", {}, { timeout: 8000 })).toBeInTheDocument();
    expect(within(g).getByRole("button", { name: "Look over every virtual machine" })).not.toHaveAttribute("aria-disabled", "true");
  }, 20_000);

  it("Alerts: listed with Off, add one for a time or a condition, remove one", async () => {
    const { c, panel } = await openConnected(core());
    const r = await machines(panel);
    const g = await pve(r);
    await moreVms(g);
    const rules = await within(g).findByRole("list", { name: "Alerts" });
    expect(within(rules).getByText("Disk alert")).toBeInTheDocument();
    expect(within(rules).getByText("Off · 02:00 → tell me")).toBeInTheDocument();
    fireEvent.click(within(rules).getByRole("button", { name: "Remove Disk alert" }));
    await waitFor(() => { expect(sent(c, "proxmox.pinged_remove")).toEqual([{ machine: "m1", rule_id: "rule1" }]); });
    expect(c.seen("proxmox.pinged_remove")[0]).toHaveProperty("request_id");
    fireEvent.click(within(g).getByRole("button", { name: "Add an alert" }));
    const form = await within(g).findByRole("group", { name: "Add an alert" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Name" }), { target: { value: "Morning check" } });
    fireEvent.click(within(form).getByRole("radio", { name: "At a time" }));
    fireEvent.change(within(form).getByLabelText("Time"), { target: { value: "07:30" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "Then" }), { target: { value: "report disk use" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(sent(c, "proxmox.pinged_add")).toEqual([{ machine: "m1", name: "Morning check", action: "report disk use", time: "07:30" }]);
    });
    fireEvent.click(within(g).getByRole("button", { name: "Add an alert" }));
    const again = await within(g).findByRole("group", { name: "Add an alert" });
    fireEvent.change(within(again).getByRole("textbox", { name: "Name" }), { target: { value: "Hot CPU" } });
    fireEvent.change(within(again).getByRole("textbox", { name: "What happens" }), { target: { value: "cpu over 95%" } });
    fireEvent.change(within(again).getByRole("textbox", { name: "Then" }), { target: { value: "tell me" } });
    fireEvent.click(within(again).getByRole("button", { name: "Add" }));
    await waitFor(() => { expect(sent(c, "proxmox.pinged_add")[1]).toEqual({ machine: "m1", name: "Hot CPU", action: "tell me", condition: "cpu over 95%" }); });
  });

  it("a failed Alerts read says so with Try again", async () => {
    const { panel } = await openConnected(core({ pinged: () => ({ error: { code: "exec_failed", message: "state file unreadable" } }) }));
    const r = await machines(panel);
    const g = await pve(r);
    await moreVms(g);
    expect(await within(g).findByText("state file unreadable")).toBeInTheDocument();
    expect(within(g).getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("Tell the helper sends your words", async () => {
    const { c, panel } = await openConnected(core());
    const r = await machines(panel);
    const g = await pve(r);
    await moreVms(g);
    fireEvent.change(within(g).getByRole("textbox", { name: "Tell pve-1's helper" }), { target: { value: "Keep db up tonight" } });
    fireEvent.click(within(g).getByRole("button", { name: "Send" }));
    await waitFor(() => { expect(sent(c, "proxmox.send_directive")).toEqual([{ machine: "m1", text: "Keep db up tonight" }]); });
    expect(c.seen("proxmox.send_directive")[0]).toHaveProperty("request_id");
    expect(await within(g).findByText("Sent.")).toBeInTheDocument();
  });
});

describe("on a phone", () => {
  it("says remote machines are set from a computer and asks Core nothing", async () => {
    const c = core();
    const { panel } = await openConnected(c, roleLink(c, "phone"));
    const r = await region(panel);
    expect(await within(r).findByText("Set from a computer.")).toBeInTheDocument();
    expect(c.seen("outpost.list")).toEqual([]);
  });
});
