/**
 * L01 live: the Stage's methods against a real jarvisd through the app's own schemas (WsLink.call
 * parses every answer). A fresh Core in CI has no agent desktop (no sway), so the computer is
 * asleep and Core refuses the screen with no_agent_desktop; with CINDRO_AGENT_DESKTOP=1 (a runner
 * with sway) the same cases assert the controls check instead. The budget, the lease and the
 * takeover status answer either way. The phone cases pair a device and go over the device port.
 * Set JARVISD.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods";
import { CoreError } from "../../src/protocol/contractA/errors";
import { WsLink } from "../../src/protocol/link/WsLink";
import { pairForLink } from "./harness/devicePair";
import { trackFailures } from "./harness/failures";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";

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

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof CoreError ? e.code : String(e);
  }
}

const desktop = process.env.CINDRO_AGENT_DESKTOP === "1";

async function standingSession(): Promise<string> {
  const standing = (await link().callRaw("bots.standing", { id: "exec" })) as { session_id?: string };
  if (!standing.session_id) throw new Error("bots.standing gave no session_id");
  return standing.session_id;
}

describe("the Stage against live jarvisd", () => {
  it("agent_desktop.info by bot says where it runs; the schema keeps no diagnostic", async () => {
    const info = await link().call("agent_desktop.info", { bot_id: "exec" });
    expect(["cindro-core", "local"]).toContain(info.location);
    expect(typeof info.up).toBe("boolean");
    expect(typeof info.isolated).toBe("boolean");
    expect(info).not.toHaveProperty("diagnostic");
    expect(info).not.toHaveProperty("desk_id");
  });

  it("desktop.takeover.status: a bot with no computer session is no_agent_desktop; by session it answers", async () => {
    // A bot target resolves the bot's viewing session; a fresh bot has none yet.
    expect(["ok", "no_agent_desktop"]).toContain(await code(link().call("desktop.takeover.status", { bot_id: "exec" })));
    const s = await link().call("desktop.takeover.status", { session_id: await standingSession() });
    expect(s.held_by_you).toBe(false);
    expect(typeof s.user_control).toBe("boolean");
    expect(s).not.toHaveProperty("diagnostic");
  });

  it("desktop.budget.get answers the limits and whether they are enforced", async () => {
    const b = await link().call("desktop.budget.get", {});
    expect(b.cpu_percent).toBeGreaterThanOrEqual(25);
    expect(b.memory_mib).toBeGreaterThanOrEqual(512);
    expect(typeof b.enforced).toBe("boolean");
  });

  it("the viewing lease is taken and let go", async () => {
    await expect(link().call("widget.viewing", { scope: "desktop-bot:exec", kind: "desktop", active: true })).resolves.toEqual({ ok: true });
    await expect(link().call("widget.viewing", { scope: "desktop-bot:exec", kind: "desktop", active: false })).resolves.toEqual({ ok: true });
  });

  it("without the controls: on a computer, listing apps works but input and launch are refused; with none up, Core says it is waking first", async () => {
    // By session (the bot's standing chat), so the answer is about that session's computer.
    const target = { session_id: await standingSession() };
    const click = { kind: "click" as const, nx: 0.5, ny: 0.5, button: "left" as const };
    const list = await code(link().call("desktop.apps", { ...target, operation: "list" }));
    const launch = await code(link().call("desktop.apps", { ...target, operation: "launch", app: "none.desktop" }));
    const input = await code(link().call("desktop.input", { ...target, event: click }, { secure: true }));
    if (desktop) {
      // Listing needs no controls; acting on the screen does.
      expect(list).toBe("ok");
      expect(launch).toBe("user_control_required");
      expect(input).toBe("user_control_required");
    } else {
      // No agent desktop can come up (CI, no sway): Core tries to wake the session's computer and
      // says it is waking, before it looks at the controls (ControlServerDesktop: !desktop.up).
      expect([list, launch, input]).toEqual(["desktop_starting", "desktop_starting", "desktop_starting"]);
    }
  });

  it("the mirror is the phone's: the admin link has no mirror.start", async () => {
    expect(await code(link().callRaw("mirror.start", { session_id: "s_none" }))).toBe("unknown_method");
  });
});

describe("the Stage on a phone, over Core's device socket", () => {
  /** A freshly paired phone whose fingerprint prompt always passes, and the reasons it was asked with. */
  async function phone() {
    if (!d) throw new Error("jarvisd did not start (see beforeAll)");
    const { signer, pin, info } = await pairForLink(link(), d.devicePort, "phone");
    const asked: string[] = [];
    const p = new WsLink({ url: `ws://127.0.0.1:${String(d.devicePort)}/device/ws`, device: { signer, pin, info, role: "phone", confirm: (r) => { asked.push(r); return Promise.resolve(true); } } });
    await p.connect();
    return { p, asked };
  }

  it("the capability map puts the mirror and the limits behind the fingerprint; info and status are reads", async () => {
    const { p } = await phone();
    try {
      expect(p.role).toBe("phone");
      expect(p.capabilities?.get("mirror.start")).toBe("biometric");
      expect(p.capabilities?.get("mirror.stop")).toBe("biometric");
      expect(p.capabilities?.get("desktop.budget.set")).toBe("biometric");
      expect(p.capabilities?.get("agent_desktop.info")).toBe("read");
      expect(p.capabilities?.get("desktop.budget.get")).toBe("read");
    } finally {
      p.close();
    }
  }, 30_000);

  it("a live desktop.watch is forbidden on a phone (it watches through mirror.start)", async () => {
    const { p } = await phone();
    try {
      expect(await code(p.call("desktop.watch", { bot_id: "exec", mode: "live", width: 1280 }))).toBe("forbidden");
    } finally {
      p.close();
    }
  }, 30_000);

  it("desktop.takeover.status and widget.viewing answer over the device socket", async () => {
    const { p } = await phone();
    try {
      const s = await p.call("desktop.takeover.status", { session_id: await standingSession() });
      expect(s.held_by_you).toBe(false);
      await expect(p.call("widget.viewing", { scope: "desktop-bot:exec", kind: "desktop", active: true })).resolves.toEqual({ ok: true });
      await expect(p.call("widget.viewing", { scope: "desktop-bot:exec", kind: "desktop", active: false })).resolves.toEqual({ ok: true });
    } finally {
      p.close();
    }
  }, 30_000);

  it("mirror.start asks for the fingerprint, answers without a watch id and repeats its answer; mirror.stop asks too", async () => {
    const { p, asked } = await phone();
    const session_id = await standingSession();
    try {
      const first = await code(p.call("mirror.start", { session_id, width: 720 }, { reason: "Watch" }));
      if (desktop) {
        const a = await p.call("mirror.start", { session_id, width: 720 }, { reason: "Watch" });
        expect(a).not.toHaveProperty("watch_id");
        // A second start on the same socket gets the cached answer (no second watch).
        await expect(p.call("mirror.start", { session_id, width: 720 }, { reason: "Watch" })).resolves.toEqual(a);
      } else {
        // No agent desktop: Core says so, and nothing is cached (a later start asks Core again).
        expect(first).toBe("no_agent_desktop");
        expect(await code(p.call("mirror.start", { session_id, width: 720 }, { reason: "Watch" }))).toBe("no_agent_desktop");
      }
      await expect(p.call("mirror.stop", { session_id }, { reason: "Stop" })).resolves.toEqual({ ok: true });
      expect(asked.filter((r) => r === "Watch").length).toBeGreaterThanOrEqual(2);
      expect(asked).toContain("Stop");
    } finally {
      p.close();
    }
  }, 30_000);
});
