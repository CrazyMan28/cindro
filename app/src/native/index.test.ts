import { describe, expect, it, vi } from "vitest";
import { INSTANCE_EVENT, launchFlags, onInstanceCommand, type NativeIpc } from "./index";

function fakeIpc(flags: unknown) {
  const handlers = new Map<string, (e: { payload: unknown }) => void>();
  const ipc: NativeIpc = {
    invoke: vi.fn(() => Promise.resolve(flags)),
    listen: vi.fn((event: string, fn: (e: { payload: unknown }) => void) => {
      handlers.set(event, fn);
      return Promise.resolve(() => handlers.delete(event));
    }),
  };
  return { ipc, emit: (event: string, payload: unknown) => handlers.get(event)?.({ payload }) };
}

describe("launch flags from the native side", () => {
  it("reads what the UI needs to open on", async () => {
    const { ipc } = fakeIpc({ page: "bots", settings: null, lens: "today", voice: true, reducedMotion: false, logUi: false });
    await expect(launchFlags(ipc)).resolves.toEqual({ page: "bots", settings: null, lens: "today", voice: true, reducedMotion: false, logUi: false });
    expect(ipc.invoke).toHaveBeenCalledWith("launch_flags");
  });

  it("falls back to a plain launch when the native side has no flags (browser dev)", async () => {
    const ipc: NativeIpc = { invoke: () => Promise.reject(new Error("no tauri")), listen: () => Promise.resolve(() => undefined) };
    await expect(launchFlags(ipc)).resolves.toEqual({ page: null, settings: null, lens: null, voice: false, reducedMotion: false, logUi: false });
  });
});

describe("commands from a second launch", () => {
  it("delivers present, voice, toggle and hotkey", async () => {
    const { ipc, emit } = fakeIpc(null);
    const got: unknown[] = [];
    const stop = await onInstanceCommand(ipc, (c) => got.push(c));
    emit(INSTANCE_EVENT, { command: "present" });
    emit(INSTANCE_EVENT, { command: "voice" });
    emit(INSTANCE_EVENT, { command: "toggle" });
    emit(INSTANCE_EVENT, { command: "hotkey", combo: "Win+Space" });
    emit(INSTANCE_EVENT, { command: "launch" });
    emit(INSTANCE_EVENT, "toggle");
    expect(got).toEqual([{ command: "present" }, { command: "voice" }, { command: "toggle" }, { command: "hotkey", combo: "Win+Space" }]);
    stop();
  });
});
