/**
 * P05: Settings › Connected › Remote machines and, inside a machine that runs Proxmox, its
 * Virtual machines. outpost-mcp's answers arrive as results even when they are errors; the slow
 * calls show progress, never a frozen button. Core sends no event for any of this: each change
 * reads the list again.
 */
import { act, fireEvent, waitFor, within } from "@testing-library/react";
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

interface Opts {
  list?: () => unknown;
  exec?: (p: Obj) => unknown;
  status?: () => unknown;
}

function core(opts: Opts = {}) {
  const c = connectedCore();
  let machines: Obj[] = [PVE, OFFICE];
  let scoutCalls = 0;
  c.handle("outpost.list", () => (opts.list ? opts.list() : { machines }));
  c.handle("outpost.pair_start", () => ({
    pairing_code: "482913",
    bootstrap_id: "boot1",
    expires_at: Date.now() + 600_000,
    install_cmd_linux: "curl -fsSL http://100.64.1.2:8798/install.sh | sh -s 482913",
    install_cmd_windows: "iwr http://100.64.1.2:8798/install.ps1 | iex",
  }));
  c.handle("outpost.pair_status", () => {
    machines = [...machines, { ...PVE, id: "m3", name: "pve-2" }];
    return { status: "paired", machine_id: "m3" };
  });
  c.handle("outpost.exec", (p) => (opts.exec ? opts.exec(p) : { ok: true, exit_code: 0, output: "up 3 days", error: "" }));
  c.handle("outpost.screenshot", () => ({ ok: true, image_base64: PNG, width: 10, height: 10, captured_at: 1, error: "" }));
  c.handle("outpost.revoke", (p) => {
    machines = machines.filter((m) => m.id !== p.machine);
    return { ok: true, revoked: true };
  });
  c.handle("proxmox.status", () => (opts.status ? opts.status() : { vms: VMS }));
  c.handle("proxmox.restart_vm", (p) => ({ ok: true, vmid: p.vmid }));
  c.handle("proxmox.set_blocklist", (p) => ({ ok: true, vmids: p.vmids }));
  c.handle("proxmox.questions", () => ({ questions: [{ qid: "q1", vmid: 102, question: "Can I update db?", options: ["Yes", "Later"], at: 1 }] }));
  c.handle("proxmox.answer", (p) => ({ ok: true, qid: p.qid }));
  c.handle("proxmox.scout", () => ({ ok: true, started: true }));
  c.handle("proxmox.scout_status", () => {
    scoutCalls += 1;
    return scoutCalls === 0
      ? { scout: { state: "idle" } }
      : { scout: { state: "running", total: 2, done: 1, current_vmid: 102, current_name: "db" } };
  });
  c.handle("proxmox.pinged_list", () => ({ rules: [RULE], events: [] }));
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
    expect(within(items[1] as HTMLElement).getByText(/^Windows · Offline/)).toBeInTheDocument();
  });

  it("says so when remote machines aren't running on cindro-core", async () => {
    const list = () => ({ error: { code: "outpost_unreachable", message: "outpost-mcp (:8798) unreachable" } });
    const { panel } = await openConnected(core({ list }));
    const r = await region(panel);
    expect(await within(r).findByText("Remote machines aren't running on cindro-core.")).toBeInTheDocument();
  });

  it("an error inside Core's answer is still an error", async () => {
    const list = () => ({ error: "Unauthorized", message: "Invalid or missing bearer token" });
    const { panel } = await openConnected(core({ list }));
    const r = await region(panel);
    expect(await within(r).findByText("Remote machines need their key on cindro-core.")).toBeInTheDocument();
  });

  it("Add a machine shows the code, the install command to copy, and says when it paired", async () => {
    const writeText = clipboard();
    const { c, panel } = await openConnected(core());
    const r = await machines(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Add a machine" }));
    const add = await within(r).findByRole("group", { name: "Add a machine" });
    await waitFor(() => { expect(sent(c, "outpost.pair_start")).toEqual([{}]); });
    expect(await within(add).findByText("482 913")).toBeInTheDocument();
    expect(within(add).getByRole("timer")).toHaveTextContent(/^(10:00|9:5\d)$/);
    expect(within(add).getByTestId("install-cmd")).toHaveTextContent("install.sh");
    fireEvent.click(within(add).getByRole("radio", { name: "Windows" }));
    expect(within(add).getByTestId("install-cmd")).toHaveTextContent("install.ps1");
    fireEvent.click(within(add).getByRole("button", { name: "Copy the command" }));
    await waitFor(() => { expect(writeText).toHaveBeenCalledWith("iwr http://100.64.1.2:8798/install.ps1 | iex"); });
    await waitFor(() => { expect(sent(c, "outpost.pair_status")[0]).toEqual({ bootstrap_id: "boot1" }); });
    expect(await within(r).findByText("pve-2 paired")).toBeInTheDocument();
    expect(within(r).queryByRole("group", { name: "Add a machine" })).toBeNull();
  });

  it("Run shows that it's running, then the output and exit code", async () => {
    const t = core({ exec: () => t.defer() });
    const { c, panel } = await openConnected(t);
    const r = await machines(panel);
    const g = await pve(r);
    fireEvent.change(within(g).getByRole("textbox", { name: "Command for pve-1" }), { target: { value: "uptime" } });
    fireEvent.click(within(g).getByRole("button", { name: "Run" }));
    await waitFor(() => { expect(sent(c, "outpost.exec")).toEqual([{ machine: "m1", cmd: "uptime" }]); });
    expect(await within(g).findByText(/^Running on pve-1…/)).toBeInTheDocument();
    act(() => { c.settle("outpost.exec", { ok: true, exit_code: 0, output: "up 3 days", error: "" }); });
    expect(await within(g).findByText("up 3 days")).toBeInTheDocument();
    expect(within(g).getByText("Finished · exit 0")).toBeInTheDocument();
  });

  it("a refusal inside the answer shows Core's words", async () => {
    const { panel } = await openConnected(core({ exec: () => ({ ok: false, exit_code: -1, output: "", error: "exec_not_lent: commands are off on this machine" }) }));
    const r = await machines(panel);
    const g = await pve(r);
    fireEvent.change(within(g).getByRole("textbox", { name: "Command for pve-1" }), { target: { value: "ls" } });
    fireEvent.click(within(g).getByRole("button", { name: "Run" }));
    expect(await within(g).findByText("exec_not_lent: commands are off on this machine")).toBeInTheDocument();
  });

  it("See the screen shows the machine's screenshot", async () => {
    const { c, panel } = await openConnected(core());
    const r = await machines(panel);
    const g = await pve(r);
    fireEvent.click(within(g).getByRole("button", { name: "See the screen of pve-1" }));
    await waitFor(() => { expect(sent(c, "outpost.screenshot")).toEqual([{ machine: "m1" }]); });
    expect(await within(g).findByRole("img", { name: "pve-1's screen" })).toHaveAttribute("src", `data:image/png;base64,${PNG}`);
  });

  it("Forget says what it will do, then forgets and reads the list again", async () => {
    const { c, panel } = await openConnected(core());
    const r = await machines(panel);
    fireEvent.click(within(r).getByRole("button", { name: "More for office-pc" }));
    fireEvent.click(within(r).getByRole("button", { name: "Forget office-pc" }));
    expect(within(r).getByText("This will: remove office-pc. It has to pair again to come back.")).toBeInTheDocument();
    const before = c.seen("outpost.list").length;
    fireEvent.click(within(r).getByRole("button", { name: "Forget" }));
    await waitFor(() => { expect(sent(c, "outpost.revoke")).toEqual([{ machine: "m2" }]); });
    await waitFor(() => { expect(c.seen("outpost.list").length).toBeGreaterThan(before); });
    await waitFor(() => { expect(within(r).queryByRole("heading", { name: "office-pc" })).toBeNull(); });
  });
});

describe("Virtual machines (Proxmox)", () => {
  it("Check asks the machine and lists its VMs", async () => {
    const t = core({ status: () => t.defer() });
    const { c, panel } = await openConnected(t);
    const r = await machines(panel);
    const g = await pve(r);
    fireEvent.click(within(g).getByRole("button", { name: "Check pve-1 for virtual machines" }));
    expect(await within(g).findByText("Asking pve-1…")).toBeInTheDocument();
    act(() => { c.settle("proxmox.status", { vms: VMS }); });
    const list = await within(g).findByRole("list", { name: "Virtual machines on pve-1" });
    expect(within(list).getAllByRole("heading").map((h) => h.textContent)).toEqual(["web", "db"]);
    expect(within(list).getByText("Running · 12% CPU · 40% memory")).toBeInTheDocument();
  });

  it("no Proxmox there shows Core's words", async () => {
    const status = () => ({ error: { code: "exec_failed", message: "qm: command not found" } });
    const { panel } = await openConnected(core({ status }));
    const r = await machines(panel);
    const g = await pve(r);
    fireEvent.click(within(g).getByRole("button", { name: "Check pve-1 for virtual machines" }));
    expect(await within(g).findByText("qm: command not found")).toBeInTheDocument();
  });

  it("Restart says what it will do, then restarts that VM", async () => {
    const { c, panel } = await openConnected(core());
    const r = await machines(panel);
    const g = await pve(r);
    const list = await vms(g);
    fireEvent.click(within(list).getByRole("button", { name: "Restart web" }));
    expect(within(list).getByText("This will: restart web on pve-1.")).toBeInTheDocument();
    fireEvent.click(within(list).getByRole("button", { name: "Restart" }));
    await waitFor(() => { expect(sent(c, "proxmox.restart_vm")).toEqual([{ machine: "m1", vmid: 101 }]); });
  });

  it("Leave alone sends the whole list of VMs to leave alone", async () => {
    const { c, panel } = await openConnected(core());
    const r = await machines(panel);
    const g = await pve(r);
    const list = await vms(g);
    expect(within(list).getByRole("checkbox", { name: "Leave db alone" })).toBeChecked();
    fireEvent.click(within(list).getByRole("checkbox", { name: "Leave web alone" }));
    await waitFor(() => { expect(sent(c, "proxmox.set_blocklist")).toEqual([{ machine: "m1", vmids: [102, 101] }]); });
  });

  it("answers the agent's question with an option or your own words", async () => {
    const { c, panel } = await openConnected(core());
    const r = await machines(panel);
    const g = await pve(r);
    await vms(g);
    const q = await within(g).findByRole("group", { name: "Can I update db?" });
    fireEvent.click(within(q).getByRole("button", { name: "Yes" }));
    await waitFor(() => { expect(sent(c, "proxmox.answer")).toEqual([{ machine: "m1", qid: "q1", answer: "Yes" }]); });
  });

  it("Look over every VM shows how far it got", async () => {
    const { c, panel } = await openConnected(core());
    const r = await machines(panel);
    const g = await pve(r);
    await vms(g);
    fireEvent.click(within(g).getByRole("button", { name: "Look over every VM" }));
    await waitFor(() => { expect(sent(c, "proxmox.scout")).toEqual([{ machine: "m1" }]); });
    expect(await within(g).findByText("Looked at 1 of 2 · now db")).toBeInTheDocument();
  });

  it("Pinged rules: add one for a time, remove one", async () => {
    const { c, panel } = await openConnected(core());
    const r = await machines(panel);
    const g = await pve(r);
    await vms(g);
    const rules = await within(g).findByRole("list", { name: "Pinged rules" });
    expect(within(rules).getByText("Disk alert")).toBeInTheDocument();
    fireEvent.click(within(rules).getByRole("button", { name: "Remove Disk alert" }));
    await waitFor(() => { expect(sent(c, "proxmox.pinged_remove")).toEqual([{ machine: "m1", rule_id: "rule1" }]); });
    fireEvent.click(within(g).getByRole("button", { name: "Add a rule" }));
    const form = await within(g).findByRole("group", { name: "Add a rule" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Name" }), { target: { value: "Morning check" } });
    fireEvent.click(within(form).getByRole("radio", { name: "At a time" }));
    fireEvent.change(within(form).getByLabelText("Time"), { target: { value: "07:30" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "Then" }), { target: { value: "report disk use" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(sent(c, "proxmox.pinged_add")).toEqual([{ machine: "m1", name: "Morning check", action: "report disk use", time: "07:30" }]);
    });
  });

  it("Tell the agent sends your words", async () => {
    const { c, panel } = await openConnected(core());
    const r = await machines(panel);
    const g = await pve(r);
    await vms(g);
    fireEvent.change(within(g).getByRole("textbox", { name: "Tell the agent on pve-1" }), { target: { value: "Keep db up tonight" } });
    fireEvent.click(within(g).getByRole("button", { name: "Send" }));
    await waitFor(() => { expect(sent(c, "proxmox.send_directive")).toEqual([{ machine: "m1", text: "Keep db up tonight" }]); });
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
