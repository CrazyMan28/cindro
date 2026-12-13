import { describe, expect, it, vi } from "vitest";
import vectors from "../../tests/vectors/instance-command.json";
import type { TauriIpc } from "../protocol/link/TauriLink";
import { INSTANCE_EVENT, launchFlags, onInstanceCommand, parseInstanceCommand, type InstanceCommand } from "./index";

/** One IPC type for the link and the desktop natives (TauriLink's `TauriIpc`). */
function fakeIpc(answers: Record<string, unknown>) {
  const handlers = new Map<string, (e: { payload: unknown }) => void>();
  const calls: string[] = [];
  const invoke = vi.fn((cmd: string) => {
    calls.push(`invoke ${cmd}`);
    return cmd in answers ? Promise.resolve(answers[cmd]) : Promise.reject(new Error(`no ${cmd}`));
  });
  const ipc: TauriIpc = {
    invoke,
    listen: vi.fn((event: string, fn: (e: { payload: unknown }) => void) => {
      calls.push(`listen ${event}`);
      handlers.set(event, fn);
      return Promise.resolve(() => handlers.delete(event));
    }),
  };
  return { ipc, invoke, calls, emit: (event: string, payload: unknown) => handlers.get(event)?.({ payload }) };
}

const PLAIN = {
  page: null,
  settings: null,
  lens: null,
  voice: false,
  reducedMotion: false,
  logUi: false,
  hotkey: null,
  drivingDemo: false,
};

describe("launch flags from the native side", () => {
  it("reads what the UI needs to open on, the first-launch hotkey included", async () => {
    const flags = { ...PLAIN, page: "bots", lens: "today", voice: true, hotkey: "Ctrl+Alt+Space", drivingDemo: true };
    const { ipc, invoke } = fakeIpc({ launch_flags: flags });
    await expect(launchFlags(ipc)).resolves.toEqual(flags);
    expect(invoke).toHaveBeenCalledWith("launch_flags");
  });

  it("falls back to a plain launch when the native side has no flags (browser dev)", async () => {
    const { ipc } = fakeIpc({});
    await expect(launchFlags(ipc)).resolves.toEqual(PLAIN);
  });

  it("falls back to a plain launch on a malformed answer", async () => {
    for (const bad of [null, "flags", { ...PLAIN, page: 3 }, { ...PLAIN, voice: "yes" }, { page: "bots" }]) {
      const { ipc } = fakeIpc({ launch_flags: bad });
      await expect(launchFlags(ipc)).resolves.toEqual(PLAIN);
    }
  });

  it("drops an empty hotkey (`--hotkey=`)", async () => {
    const { ipc } = fakeIpc({ launch_flags: { ...PLAIN, page: "home", hotkey: "" } });
    await expect(launchFlags(ipc)).resolves.toEqual({ ...PLAIN, page: "home" });
  });
});

describe("instance commands (tests/vectors/instance-command.json, shared with Rust)", () => {
  it("accepts every payload Rust sends", () => {
    for (const c of vectors.valid) expect(parseInstanceCommand(c.payload), c.line).toEqual(c.payload);
  });

  it("drops anything else", () => {
    for (const bad of vectors.invalid) expect(parseInstanceCommand(bad), JSON.stringify(bad)).toBeUndefined();
  });
});

describe("commands from a second launch", () => {
  it("listens first, then asks for what arrived before the UI listened, in order", async () => {
    const pending = [{ command: "voice" }, { command: "launch" }, { command: "toggle", shown: false }];
    const { ipc, calls, emit } = fakeIpc({ instance_ready: pending });
    const got: InstanceCommand[] = [];
    const stop = await onInstanceCommand(ipc, (c) => got.push(c));
    expect(calls).toEqual([`listen ${INSTANCE_EVENT}`, "invoke instance_ready"]);
    emit(INSTANCE_EVENT, { command: "present" });
    emit(INSTANCE_EVENT, { command: "toggle", shown: true });
    emit(INSTANCE_EVENT, { command: "hotkey", combo: "Win+Space" });
    emit(INSTANCE_EVENT, { command: "launch" });
    emit(INSTANCE_EVENT, "toggle");
    expect(got).toEqual([
      { command: "voice" },
      { command: "toggle", shown: false },
      { command: "present" },
      { command: "toggle", shown: true },
      { command: "hotkey", combo: "Win+Space" },
    ]);
    stop();
  });

  it("keeps an event that lands while instance_ready is in flight after the pending ones", async () => {
    let answer: (v: unknown) => void = () => undefined;
    const handlers = new Map<string, (e: { payload: unknown }) => void>();
    const ipc: TauriIpc = {
      invoke: () =>
        new Promise((r) => {
          answer = r;
        }),
      listen: (event, fn) => {
        handlers.set(event, fn);
        return Promise.resolve(() => handlers.delete(event));
      },
    };
    const got: InstanceCommand[] = [];
    const ready = onInstanceCommand(ipc, (c) => got.push(c));
    await vi.waitFor(() => {
      expect(handlers.has(INSTANCE_EVENT)).toBe(true);
    });
    handlers.get(INSTANCE_EVENT)?.({ payload: { command: "present" } });
    expect(got).toEqual([]);
    answer([{ command: "voice" }]);
    await ready;
    expect(got).toEqual([{ command: "voice" }, { command: "present" }]);
  });

  it("still listens when the native side has no instance_ready (browser dev)", async () => {
    const { ipc, emit } = fakeIpc({});
    const got: InstanceCommand[] = [];
    await onInstanceCommand(ipc, (c) => got.push(c));
    emit(INSTANCE_EVENT, { command: "present" });
    expect(got).toEqual([{ command: "present" }]);
  });
});
