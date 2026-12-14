/**
 * The Tauri shell, played from the test (S01). The page gets a `__TAURI_INTERNALS__` whose
 * `invoke` goes to a Node-side handler (`page.exposeBinding`), so the built app runs its real
 * Tauri paths (TauriLink, tauriConnect, TauriDeviceLink) with Rust's part played here: by a
 * scripted fake for the e2e and visual specs, or by a real device socket to jarvisd for @live.
 * `emit` delivers Rust's events (`device://state`, `link://state`, …) to the app's listeners.
 */
import type { Page } from "@playwright/test";

export type ShimHandler = (cmd: string, args: Record<string, unknown>) => unknown;

/** What Rust rejects a command with: the serialized `{code, message, state?}`. */
export class ShimError extends Error {
  constructor(
    readonly code: string,
    readonly state?: string,
  ) {
    super(code);
  }
}

export interface Shim {
  emit(event: string, payload: unknown): Promise<void>;
  /** Commands invoked so far, in order (`plugin:*` left out). */
  invoked(): string[];
}

export async function installTauriShim(page: Page, handler: ShimHandler): Promise<Shim> {
  const seen: string[] = [];
  await page.exposeBinding("__shimInvoke", async (_src, cmd: string, args: Record<string, unknown> | undefined) => {
    seen.push(cmd);
    try {
      return { ok: true, value: (await handler(cmd, args ?? {})) ?? null };
    } catch (e) {
      const err = e instanceof ShimError ? { code: e.code, message: e.message, ...(e.state ? { state: e.state } : {}) } : { code: "error", message: String(e) };
      return { ok: false, error: err };
    }
  });
  await page.addInitScript(() => {
    type Cb = (v: unknown) => void;
    const w = window as unknown as Record<string, unknown> & {
      __shimInvoke: (cmd: string, args: unknown) => Promise<{ ok: boolean; value?: unknown; error?: unknown }>;
    };
    const callbacks = new Map<number, Cb>();
    const listeners = new Map<string, Map<number, number>>();
    let next = 1;
    const transformCallback = (cb: Cb, once = false) => {
      const id = next++;
      callbacks.set(id, (v) => {
        if (once) callbacks.delete(id);
        cb(v);
      });
      return id;
    };
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
      transformCallback,
      unregisterCallback: (id: number) => callbacks.delete(id),
      convertFileSrc: (p: string) => p,
      invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
        if (cmd === "plugin:event|listen") {
          const event = String(args.event);
          const eventId = next++;
          const map = listeners.get(event) ?? new Map<number, number>();
          map.set(eventId, Number(args.handler));
          listeners.set(event, map);
          return eventId;
        }
        if (cmd === "plugin:event|unlisten") {
          listeners.get(String(args.event))?.delete(Number(args.eventId));
          return null;
        }
        if (cmd.startsWith("plugin:")) return null;
        const r = await w.__shimInvoke(cmd, args);
        if (r.ok) return r.value;
        throw r.error;
      },
    };
    w.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
      unregisterListener: (event: string, eventId: number) => listeners.get(event)?.delete(eventId),
    };
    w.__shimEmit = (event: string, payload: unknown) => {
      for (const [eventId, handler] of listeners.get(event) ?? []) callbacks.get(handler)?.({ event, id: eventId, payload });
    };
  });
  return {
    emit: async (event, payload) => {
      await page.evaluate(([e, p]) => { (window as unknown as { __shimEmit: (e: string, p: unknown) => void }).__shimEmit(e, p); }, [event, payload] as const);
    },
    invoked: () => [...seen],
  };
}

/** What a desktop with no Core of its own answers: the admin link never connects. */
export function noLocalCore(cmd: string): unknown {
  switch (cmd) {
    case "link_connect":
      throw new ShimError("offline", "offline");
    case "link_outbox":
      return [];
    case "link_close":
    case "link_watch":
    case "device_close":
    case "device_forget":
      return null;
    case "device_saved":
      return null;
    case "launch_flags":
      return {};
    case "instance_ready":
      return [];
    default:
      throw new ShimError("unsupported");
  }
}
