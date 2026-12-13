/**
 * TierGate (ARCHITECTURE 4.3): Core sends the capability map but does not enforce it, so the
 * client does. The server's map is the truth and the client never lowers a tier.
 */
import { CoreError } from "../contractA/errors";
import { STOP_METHODS, tierOf, type Capabilities } from "./capabilities";

export interface TierGateOpts {
  /** The phone's fingerprint prompt. Desktop clients have none: the server never asks them. */
  confirm?: (reason: string) => Promise<boolean>;
}

const STOP: ReadonlySet<string> = new Set(STOP_METHODS);

export class TierGate {
  constructor(
    private caps: Capabilities,
    private readonly opts: TierGateOpts,
  ) {}

  /** A fresh map from the server (every auth ack carries one). */
  update(caps: Capabilities) {
    this.caps = caps;
  }

  /** Resolves when `method` may be sent; rejects without sending otherwise. */
  async check(method: string, reason: string): Promise<void> {
    if (STOP.has(method)) return;
    const tier = tierOf(this.caps, method);
    if (!tier) throw new CoreError("channel_not_allowed", `${method} is not available on this device`);
    if (tier !== "biometric" || !this.opts.confirm) return;
    if (!(await this.opts.confirm(reason))) throw new CoreError("not_confirmed", `${method} was not confirmed`);
  }
}
