/** Per-method timeouts (FEATURES X2, ARCHITECTURE 4.1). `null` means no timeout. */
export const DEFAULT_TIMEOUT_MS = 15_000;
const DEFERRED_MS = 300_000;
const VOICE_MS = 60_000;
/** Core waits up to 30 s for Codex to hand out a ChatGPT code (CINDRO_CHATGPT_START_TIMEOUT_MS). */
const CHATGPT_MS = 35_000;

const family = (method: string) => method.split(".", 1)[0] ?? "";

export function timeoutFor(method: string): number | null {
  if (method === "desktop.watch") return null;
  if (method.startsWith("auth.chatgpt.")) return CHATGPT_MS;
  const f = family(method);
  if (f === "outpost" || f === "proxmox" || f === "proxmoxop") return DEFERRED_MS;
  if (f === "voice") return VOICE_MS;
  return DEFAULT_TIMEOUT_MS;
}
