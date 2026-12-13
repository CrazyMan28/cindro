// Desktop natives the UI reads (F11): the launch flags and commands forwarded by a second
// launch (`src-tauri/src/desktop`). Every native call goes through a `NativeIpc`, so tests and
// the browser dev build need no Tauri.
import { z } from "zod";

export interface NativeIpc {
  invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
  listen: (event: string, fn: (e: { payload: unknown }) => void) => Promise<() => void>;
}

/** The event a second launch arrives on (`desktop::INSTANCE_EVENT`). */
export const INSTANCE_EVENT = "instance://command";

const Flags = z.object({
  page: z.string().nullable(),
  settings: z.string().nullable(),
  lens: z.string().nullable(),
  voice: z.boolean(),
  reducedMotion: z.boolean(),
  logUi: z.boolean(),
});
export type LaunchFlags = z.infer<typeof Flags>;

const PLAIN_LAUNCH: LaunchFlags = { page: null, settings: null, lens: null, voice: false, reducedMotion: false, logUi: false };

/** What the UI opens on. Outside Tauri (browser dev) or on a bad answer: a plain launch. */
export async function launchFlags(ipc: NativeIpc): Promise<LaunchFlags> {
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
  z.object({ command: z.literal("toggle") }).strict(),
  z.object({ command: z.literal("hotkey"), combo: z.string().min(1) }).strict(),
]);
export type InstanceCommand = z.infer<typeof InstanceCommand>;

/** Calls `cb` for each well-formed command from a second launch; returns the unsubscribe. */
export async function onInstanceCommand(ipc: NativeIpc, cb: (c: InstanceCommand) => void): Promise<() => void> {
  return ipc.listen(INSTANCE_EVENT, (e) => {
    const parsed = InstanceCommand.safeParse(e.payload);
    if (parsed.success) cb(parsed.data);
  });
}
