// Desktop natives the UI reads (F11): the launch flags and the launches a second start forwards
// (`src-tauri/src/desktop`). Every native call goes through a `TauriIpc`, so tests and the
// browser dev build need no Tauri.
import { z } from "zod";
import type { TauriIpc } from "./ipc";

export type { TauriIpc };

/** The event a launch arrives on once the UI listens (`desktop::INSTANCE_EVENT`). */
export const INSTANCE_EVENT = "instance://command";

const Flags = z.object({
  page: z.string().nullable(),
  settings: z.string().nullable(),
  lens: z.string().nullable(),
  voice: z.boolean(),
  reducedMotion: z.boolean(),
  logUi: z.boolean(),
  /** A first launch's `--hotkey` (Rust saved it to hotkey.json if valid); `--hotkey=` is dropped. */
  hotkey: z
    .string()
    .nullable()
    .transform((h) => (h ? h : null)),
  drivingDemo: z.boolean(),
});
export type LaunchFlags = z.infer<typeof Flags>;

const PLAIN_LAUNCH: LaunchFlags = {
  page: null,
  settings: null,
  lens: null,
  voice: false,
  reducedMotion: false,
  logUi: false,
  hotkey: null,
  drivingDemo: false,
};

/** What the UI opens on. Outside Tauri (browser dev) or on a malformed answer: a plain launch. */
export async function launchFlags(ipc: TauriIpc): Promise<LaunchFlags> {
  try {
    const parsed = Flags.safeParse(await ipc.invoke("launch_flags"));
    return parsed.success ? parsed.data : { ...PLAIN_LAUNCH };
  } catch {
    return { ...PLAIN_LAUNCH };
  }
}

const InstanceCommand = z.discriminatedUnion("command", [
  z.object({ command: z.literal("present") }).strict(),
  z.object({ command: z.literal("voice") }).strict(),
  /** `shown`: how the window ended (a forwarded toggle hides a shown window). */
  z.object({ command: z.literal("toggle"), shown: z.boolean() }).strict(),
  z.object({ command: z.literal("hotkey"), combo: z.string().min(1) }).strict(),
]);
export type InstanceCommand = z.infer<typeof InstanceCommand>;

/** One payload from Rust (tests/vectors/instance-command.json), or undefined if malformed. */
export function parseInstanceCommand(payload: unknown): InstanceCommand | undefined {
  const parsed = InstanceCommand.safeParse(payload);
  return parsed.success ? parsed.data : undefined;
}

/**
 * Calls `cb` for each well-formed launch, oldest first. It listens, then calls `instance_ready`,
 * which returns what arrived before the UI listened (a first launch's `--voice`, say) and makes
 * Rust emit from then on. Events that land while that call is in flight wait for its answer.
 * Returns the unsubscribe.
 */
export async function onInstanceCommand(ipc: TauriIpc, cb: (c: InstanceCommand) => void): Promise<() => void> {
  let held: unknown[] | undefined = [];
  const deliver = (payload: unknown) => {
    const c = parseInstanceCommand(payload);
    if (c) cb(c);
  };
  const stop = await ipc.listen(INSTANCE_EVENT, (e) => {
    if (held) held.push(e.payload);
    else deliver(e.payload);
  });
  let pending: unknown = [];
  try {
    pending = await ipc.invoke("instance_ready");
  } catch {
    // Browser dev: no native side, nothing pending.
  }
  const live = held;
  held = undefined;
  const missed: unknown[] = Array.isArray(pending) ? (pending as unknown[]) : [];
  for (const p of [...missed, ...live]) deliver(p);
  return stop;
}
