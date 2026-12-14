/** The server's capability map (FEATURES C.capability-tiers): method → read | action | biometric. */
export type Tier = "read" | "action" | "biometric";
export type Capabilities = ReadonlyMap<string, Tier>;

/** Stop actions: never gated, whatever the map says (FEATURES C.capability-tiers). */
export const STOP_METHODS = ["emergency.stop", "estop.trigger", "killswitch.set"] as const;

const TIERS: readonly string[] = ["read", "action", "biometric"];
const isTier = (t: unknown): t is Tier => typeof t === "string" && TIERS.includes(t);

/** The map from an auth ack. A tier the app does not know is treated as the strictest. */
export function parseCapabilities(raw: unknown): Capabilities {
  const out = new Map<string, Tier>();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [method, tier] of Object.entries(raw)) out.set(method, isTier(tier) ? tier : "biometric");
  return out;
}

export const tierOf = (caps: Capabilities, method: string): Tier | undefined => caps.get(method);
