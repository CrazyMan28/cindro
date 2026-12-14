/**
 * S01 live: the methods the wake and the top bar read, against a real jarvisd, through the app's
 * own schemas (WsLink.call parses every answer). Set JARVISD to a built daemon.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods";
import { WsLink } from "../../src/protocol/link/WsLink";
import { bootLines, wakeFace } from "../../src/screens/wake/timeline";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";
import { trackFailures } from "./harness/failures";

const failed = trackFailures();
let d: Jarvisd | undefined;
let admin: WsLink | undefined;

beforeAll(async () => {
  d = await startJarvisd();
  admin = new WsLink({ url: d.url, token: d.adminToken });
  for (let i = 0; i < 100; i++) {
    try {
      await admin.connect();
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}, 90_000);

afterAll(async () => {
  admin?.close();
  await d?.stop({ failed: failed() });
});

const link = () => {
  if (!admin) throw new Error("jarvisd did not start (see beforeAll)");
  return admin;
};

describe("S01 methods against a live jarvisd", () => {
  it("status.get{boot:true} gives the wake its face and lines", async () => {
    const r = await link().call("status.get", { boot: true });
    expect(r.boot).toBeDefined();
    expect(wakeFace(r.boot).name.length).toBeGreaterThan(0);
    expect(bootLines(r.boot).some((l) => /awake/.test(l))).toBe(true);
  });

  it("ui.prefs.get says whether the wake plays", async () => {
    const r = await link().call("ui.prefs.get", {});
    expect(r.boot === undefined || typeof r.boot === "boolean").toBe(true);
  });

  it("devices.overview lists the devices for the dots", async () => {
    const r = await link().call("devices.overview", {});
    expect(Array.isArray(r.devices)).toBe(true);
  });

  it("mode.get_active and mode.clear_override round-trip", async () => {
    const m = await link().call("mode.get_active", {});
    expect(typeof m.mode).toBe("string");
    await link().call("mode.clear_override", {});
    expect((await link().call("mode.get_active", {})).mode).toBeTypeOf("string");
  });
});
