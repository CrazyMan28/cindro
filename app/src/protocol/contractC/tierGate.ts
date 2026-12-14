/**
 * TierGate (ARCHITECTURE 4.3): Core sends the capability map but does not enforce the
 * fingerprint, so the client does. The server's map is the truth and the client never lowers
 * a tier.
 *
 * - The role is explicit. A phone must bring its fingerprint prompt (`confirm`): building a
 *   phone gate without one throws, because it would let biometric calls through. A desktop
 *   client is never asked: Core does not ask clients for a fingerprint (host-only methods are
 *   refused by Core with `forbidden`).
 * - A method missing from the map is treated as `action` (like Android): it is sent, and Core's
 *   `forbidden` decides. Core serves ping, status.get, ui.prefs.get and more that are not listed.
 *   The exception is `BIOMETRIC_FLOOR` (capabilities.ts): methods Core calls biometric but leaves
 *   out of the map still ask a phone.
 * - Stop-class methods are never gated.
 * - A prompt that fails (rejects) fails closed with `not_confirmed`.
 */
import { CoreError } from "../contractA/errors";
import { STOP_METHODS, tierOf, type Capabilities } from "./capabilities";

export type TierGateOpts =
  | { role: "client" }
  | {
      role: "phone";
      /** The phone's fingerprint prompt (Android BiometricPrompt). Resolves true when confirmed. */
      confirm: (reason: string) => Promise<boolean>;
    };

const STOP: ReadonlySet<string> = new Set(STOP_METHODS);

export class TierGate {
  private readonly confirm: ((reason: string) => Promise<boolean>) | null;

  constructor(
    private caps: Capabilities,
    opts: TierGateOpts,
  ) {
    const o = opts as { role?: unknown; confirm?: unknown };
    if (o.role === "phone") {
      if (typeof o.confirm !== "function") throw new TypeError("TierGate: a phone needs a confirm (fingerprint) prompt");
      this.confirm = o.confirm as (reason: string) => Promise<boolean>;
    } else if (o.role === "client") {
      this.confirm = null;
    } else {
      throw new TypeError(`TierGate: unknown role ${String(o.role)}`);
    }
  }

  /** A fresh map from the server (every auth ack carries one). */
  update(caps: Capabilities) {
    this.caps = caps;
  }

  /** Resolves when `method` may be sent; rejects without sending otherwise. */
  async check(method: string, reason: string): Promise<void> {
    if (STOP.has(method)) return;
    const tier = tierOf(this.caps, method) ?? "action";
    if (tier !== "biometric" || !this.confirm) return;
    const ok = await this.confirm(reason).catch(() => false);
    if (!ok) throw new CoreError("not_confirmed", `${method} was not confirmed`);
  }
}
