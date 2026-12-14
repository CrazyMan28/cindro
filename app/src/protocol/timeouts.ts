/** Per-method timeouts (FEATURES X2, ARCHITECTURE 4.1). `null` means no timeout. */
export const DEFAULT_TIMEOUT_MS = 15_000;
const DEFERRED_MS = 300_000;
const VOICE_MS = 60_000;
/** F12: Core answers a watch at once; waking a live desktop first can take a while. */
const DESKTOP_WATCH_MS = 60_000;

const family = (method: string) => method.split(".", 1)[0] ?? "";

export function timeoutFor(method: string): number | null {
  if (method === "desktop.watch") return DESKTOP_WATCH_MS;
  const f = family(method);
  if (f === "outpost" || f === "proxmox" || f === "proxmoxop") return DEFERRED_MS;
  if (f === "voice") return VOICE_MS;
  return DEFAULT_TIMEOUT_MS;
}
