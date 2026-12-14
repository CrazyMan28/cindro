/**
 * L01: a Core with one bot (Forge) whose computer can be watched, driven and limited, shaped
 * like a live jarvisd (PLAN L01 build notes). A test overrides the methods it is about.
 */
import { createMemoryHistory, type RouterHistory } from "@tanstack/react-router";
import { render } from "@testing-library/react";
import { createElement } from "react";
import { vi } from "vitest";
import { App } from "../../../src/app";
import { encodeFrame } from "../../../src/protocol/frames/binaryFrame";
import { fakeJpeg } from "../../../src/protocol/frames/testFrames";
import { TierGate } from "../../../src/protocol/contractC/tierGate";
import type { Capabilities } from "../../../src/protocol/contractC/capabilities";
import type { LinkRole } from "../../../src/protocol/link/CoreLink";
import { FakeCore, FakeLink } from "../../../src/protocol/link/FakeLink";
import { memoryStore } from "../../../src/protocol/outbox";

export type Obj = Record<string, unknown>;

export const STAGE_BOTS: Obj[] = [
  { id: "exec", name: "Cindro", kind: "executive", standing_session_id: "s_exec", face: { body: "blob", colour: "#E8EAED", state: "idle" } },
  { id: "forge", name: "Forge", kind: "specialist", standing_session_id: "s_forge", face: { body: "orb", colour: "#7FB3FF", state: "idle" } },
];

/** What `agent_desktop.info` answers for Forge, with the host internals Core also sends. */
export function deskInfo(over: Obj = {}): Obj {
  return {
    up: true,
    session_id: "s_forge_desk",
    bot_id: "forge",
    desk_id: "forge:default",
    width: 1600,
    height: 900,
    state: "ready",
    isolated: true,
    suspended: false,
    location: "cindro-core",
    diagnostic: "sway: SECRET-STDERR line",
    ...over,
  };
}

export function takeoverStatus(over: Obj = {}): Obj {
  return {
    desk_id: "forge:default",
    user_control: false,
    held_by_you: false,
    controller_connected: false,
    input_ready: false,
    up: true,
    suspended: false,
    state: "ready",
    diagnostic: "",
    location: "cindro-core",
    usage: {},
    network: { blocked_domains: [] },
    bot_id: "forge",
    bot_name: "Forge",
    ...over,
  };
}

export const APPS: Obj[] = [
  { id: "firefox", name: "Firefox", comment: "Browse the web", exec: "/usr/bin/firefox --SECRET-EXEC %u", terminal: false, path: "/usr/share/applications/SECRET-PATH.desktop" },
  { id: "files", name: "Files", comment: "", exec: "nautilus", terminal: false, path: "/usr/share/applications/files.desktop" },
];

export function stageCore(): FakeCore {
  const c = new FakeCore();
  let held = false;
  let watches = 0;
  c.handle("ping", () => ({ pong: true }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => ({ bots: STAGE_BOTS }));
  c.handle("bots.standing", (p) => ({ bot_id: p.id, session_id: `s_${String(p.id)}` }));
  c.handle("bots.panel", (p) => ({
    bot: STAGE_BOTS.find((b) => b.id === p.id) ?? { id: p.id },
    standing_session_id: `s_${String(p.id)}`,
    activity: { label: "Idle" },
    computer: { state: "awake", session_id: "s_forge_desk" },
    tasks: [],
    library: { files: [], root: "", memories: 0, skills: [] },
    voice_brain: { provider: "codex", model: "gpt-5.5", voice: "" },
    suggestions: [],
  }));
  c.handle("jobs.list", () => ({ jobs: [] }));
  c.handle("approval.pending", () => ({ approvals: [] }));
  c.handle("approval.status", () => ({ status: "unknown" }));
  c.handle("question.list", () => ({ questions: [] }));
  c.handle("phone.calls.list", () => ({ live: [] }));
  c.handle("agents.running", () => ({ agents: [] }));
  c.handle("status.get", () => ({ version: "1.4.2" }));
  c.handle("home.summary", () => ({}));
  c.handle("auth.health", () => ({}));
  c.handle("ui.prefs.get", () => ({ boot: true, pins: [], rev: 1, detail: "simple", motion: "full", theme: "dark", screens: {} }));
  c.handle("ui.prefs.set", (p) => ({ ...p, rev: 2 }));
  c.handle("session.history", (p) => ({ events: [], session: { id: p.session_id, model: "big-model", brain: "api", state: "idle" }, last_seq: -1 }));
  c.handle("devices.overview", () => ({ devices: [] }));
  c.handle("mode.get_active", () => ({ mode: "normal" }));
  c.handle("schedule.list", () => ({ schedules: [] }));
  c.handle("checkin.list", () => ({ checkins: [] }));
  c.handle("onboarding.get", () => ({ version: 2, phase: "completed", done: true, objectives: {} }));
  c.handle("settings.get", () => ({ api_keys_set: {}, user_name: "Sam", assistant_name: "Cindro" }));
  c.handle("ui.manifest.get", () => ({ commands: [] }));
  c.handle("command.list", () => ({ commands: [] }));
  c.handle("skills.list", () => ({ skills: [] }));
  c.handle("plan.status", () => ({ active: false }));
  c.handle("recovery_pin.status", () => ({ set: false, locked_until: 0, usable: true, approval_phones: [] }));
  c.handle("action.list", () => ({ actions: [], metrics: {} }));
  c.handle("task.list", () => ({ tasks: [] }));
  c.handle("ledger.list", () => ({ holds: [] }));
  c.handle("memory.list", () => ({ memories: [] }));
  c.handle("notes.list", () => ({ notes: [], size: 0, max: 16000, version: "v" }));
  c.handle("workspace.list", () => ({ roots: [] }));
  // L01
  c.handle("agent_desktop.info", () => deskInfo());
  c.handle("desktop.watch", (p) => {
    watches += 1;
    const live = p.mode === "live";
    return { watch_id: `w${String(watches)}`, desk_id: "forge:default", up: true, mode: p.mode, width: live ? Math.min(Number(p.width), 1920) : 320, fps: live ? 4 : 1, frame_format: "jpeg", transport: "binary" };
  });
  c.handle("desktop.unwatch", () => ({ removed: true }));
  c.handle("widget.viewing", () => ({ ok: true }));
  c.handle("desktop.takeover.status", () => takeoverStatus({ user_control: held, held_by_you: held, controller_connected: held, input_ready: held, state: held ? "user_control" : "ready" }));
  c.handle("desktop.takeover.begin", () => {
    held = true;
    return { ok: true, held: true };
  });
  c.handle("desktop.takeover.end", () => {
    held = false;
    return { ok: true, held: false, continuation_queued: true, continuation_state: "wait" };
  });
  c.handle("desktop.input", () => (held ? { ok: true } : { error: { code: "user_control_required", message: "Take the controls first." } }));
  c.handle("desktop.apps", (p) =>
    p.operation === "launch"
      ? { launched: true, argv: ["/usr/bin/SECRET-ARGV"], unit: "app-SECRET-UNIT.scope", which: "agent", new_windows: [{ title: "SECRET-TITLE" }] }
      : { apps: APPS },
  );
  c.handle("desktop.budget.get", () => ({ cpu_percent: 100, memory_mib: 2048, enforced: true, active_cap: 2 }));
  c.handle("desktop.budget.set", (p) => ({ cpu_percent: p.cpu_percent, memory_mib: p.memory_mib, enforced: true, active_cap: p.active_cap ?? 2 }));
  return c;
}

/** One desktop frame for the n-th watch (`w1`, `w2`…). */
export function deskFrame(c: FakeCore, watchId = "w2") {
  c.pushFrame(encodeFrame({ t: "desktop.frame", watch_id: watchId, desk_id: "forge:default" }, fakeJpeg(8)));
}

/** One mirror frame (the phone's live view). */
export function mirrorFrame(c: FakeCore, sessionId = "s_forge_desk") {
  c.pushFrame(encodeFrame({ t: "mirror.frame", session_id: sessionId, ts: 1 }, fakeJpeg(8)));
}

/**
 * jsdom can't decode a JPEG or size a box: every frame decodes to a 1600×900 picture, a canvas
 * has a 2d context, and the canvas's box is 800×600 at (0,0), so the picture sits in a letterbox
 * 800×450 from y=75 to y=525.
 */
export function fakePixels() {
  vi.stubGlobal("createImageBitmap", () => Promise.resolve({ width: 1600, height: 900, close: vi.fn() }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, toJSON: () => ({}) });
}

/**
 * Core's phone tiers for the Stage's methods (daemon/src/DeviceServer.cpp's capability map):
 * the mirror's start and stop and the limits' set ask for a fingerprint.
 */
export const CORE_TIERS: Record<string, "read" | "action" | "biometric"> = {
  "mirror.start": "biometric",
  "mirror.stop": "biometric",
  "desktop.budget.set": "biometric",
  "desktop.budget.get": "read",
  "agent_desktop.info": "read",
  "widget.viewing": "action",
};

/** A paired device of the given role, with the given tiers and a fingerprint prompt to watch. */
export function deviceLink(c: FakeCore, role: "client" | "phone", tiers: Record<string, "read" | "action" | "biometric"> = {}, confirm = vi.fn<(reason: string) => Promise<boolean>>(() => Promise.resolve(true))) {
  const caps = new Map(Object.entries(tiers)) as unknown as Capabilities;
  class DeviceLink extends FakeLink {
    private readonly tier = new TierGate(caps, { role, confirm });
    override get role(): LinkRole {
      return role;
    }
    protected override get gate(): TierGate {
      return this.tier;
    }
  }
  return { link: new DeviceLink(c, { outbox: memoryStore() }), confirm };
}

function setWidth(w: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: w });
  window.dispatchEvent(new Event("resize"));
}

export function openStage(path = "/team/forge/task/computer", c: FakeCore = stageCore(), link: FakeLink = new FakeLink(c, { outbox: memoryStore() }), width = 1280): { c: FakeCore; link: FakeLink; history: RouterHistory } {
  setWidth(width);
  const history = createMemoryHistory({ initialEntries: [path] });
  render(createElement(App, { link, history }));
  return { c, link, history };
}
