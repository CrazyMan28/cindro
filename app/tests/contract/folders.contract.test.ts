/**
 * P05 live: Folders and Remote machines against a real jarvisd through the app's own schemas
 * (WsLink.call parses every answer). A fresh Core has the executive's own folder, syncs it natively,
 * and has no outpost-mcp running. Set JARVISD.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods";
import { CoreError } from "../../src/protocol/contractA/errors";
import { syncStatus } from "../../src/protocol/contractA/methods/folders";
import { WsLink } from "../../src/protocol/link/WsLink";
import { machineWords } from "../../src/services/machineWords";
import { trackFailures } from "./harness/failures";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";
import { untilEvent } from "./harness/session";

const failed = trackFailures();
let d: Jarvisd | undefined;
let admin: WsLink | undefined;

beforeAll(async () => {
  d = await startJarvisd({});
  admin = new WsLink({ url: d.url, token: d.adminToken });
  await admin.connect();
}, 90_000);

afterAll(async () => {
  admin?.close();
  await d?.stop({ failed: failed() });
});

const link = () => {
  if (!admin) throw new Error("jarvisd did not start (see beforeAll)");
  return admin;
};

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
  }
};

describe("P05 methods against a live jarvisd", () => {
  it("the executive's own folder, synced by the app on each computer", async () => {
    const { roots } = await link().call("workspace.list", {});
    expect(roots.find((r) => r.id === "primary-exec")).toMatchObject({ name: "Cindro", owner: "exec", owner_access: "read_write" });
    await expect(link().call("workspace.sync_status", { root_id: "primary-exec" })).resolves.toMatchObject({ transport: "native" });
  });

  it("folder.set maps the folder on one computer and says so", async () => {
    const changed = untilEvent(link(), "workspace.folders.changed", () => true, 10_000);
    const r = await link().call("workspace.folder.set", { bot: "exec", host: "contract-host", os: "linux", path: "/tmp/contract-folder" });
    expect(r.needs_approval).not.toBe(true);
    expect(r.folders?.["contract-host:linux"]).toBe("/tmp/contract-folder");
    await changed;
    const { roots } = await link().call("workspace.list", {});
    expect(roots.find((x) => x.id === "primary-exec")?.device_paths).toMatchObject({ "contract-host:linux": "/tmp/contract-folder" });
  });

  it("conflicts and removed files parse; nothing yet on a fresh Core", async () => {
    await expect(link().call("workspace.conflicts", { root_id: "primary-exec" })).resolves.toMatchObject({ conflicts: [] });
    await expect(link().call("workspace.retention.list", { root_id: "primary-exec" })).resolves.toMatchObject({ entries: [], retention_days: 30 });
  });

  it("a new folder waits for your OK, and approval.status reads it as pending (the app checks it after a reconnect)", async () => {
    const r = await link().call("workspace.request_root", { bot: "exec", name: "Contract taxes" });
    expect(r.needs_approval).toBe(true);
    expect(r.approval_id).toMatch(/\S/);
    const id = r.approval_id ?? "";
    await expect(link().call("approval.status", { approval_id: id })).resolves.toMatchObject({ approval_id: id, state: "pending" });
    await expect(link().call("approval.status", { approval_id: "ap_nothing" })).resolves.toMatchObject({ state: "unknown" });
  });

  it("a folder's sync and conflicts parse through the app's own schemas (runtime, not only types)", async () => {
    const sync = syncStatus.parse(await link().call("workspace.sync_status", { root_id: "primary-exec" }));
    expect(sync.transport).toBe("native");
    expect(machineWords(new CoreError("outpost_unreachable", "outpost-mcp (:8798) unreachable"), { host: "vm", name: "pve" })).not.toMatch(/outpost/i);
  });

  it("remote machines: without outpost-mcp Core says it's unreachable", async () => {
    expect(await codeOf(link().call("outpost.list", {}))).toBe("outpost_unreachable");
  });
});
