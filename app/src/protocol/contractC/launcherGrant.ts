/**
 * The launcher preview grant (FEATURES C.launcher-preview-widget): after a signed reconnect the
 * server may sign "cindro-launcher-preview-v1" + nonce + challenge + device_id. Launcher
 * previews show only while a verified grant holds, and are wiped on a terminal close.
 */
import { classifyClose, concat, deviceIdFor, unb64, verifyEd25519 } from "./handshake";

const GRANT = "cindro-launcher-preview-v1";

export interface GrantInput {
  serverPk: string;
  fp: string;
  clientNonce: string;
  challenge: string;
  deviceId: string;
  sig: string;
}

export async function verifyLauncherGrant(g: GrantInput): Promise<boolean> {
  try {
    const pk = unb64(g.serverPk);
    if ((await deviceIdFor(pk)) !== g.fp) return false;
    const enc = new TextEncoder();
    const message = concat(enc.encode(GRANT), unb64(g.clientNonce), unb64(g.challenge), enc.encode(g.deviceId));
    return await verifyEd25519(pk, message, unb64(g.sig));
  } catch {
    return false;
  }
}

/** What the auth ack says; a grant needs it to name this device and the pinned fp. */
export interface GrantAck {
  device_id?: unknown;
  fp?: unknown;
}

/** A grant from an auth ack: `deviceId` is our own id and `fp` the pinned one. */
export type GrantOffer = GrantInput & { ack: GrantAck };

/**
 * Holds whether previews may show. A generation counter guards against a close that lands
 * while `accept` is still verifying: `onClose` and `clear` bump it, and `accept` applies its
 * result only if the generation did not move meanwhile.
 */
export class LauncherGrant {
  private ok = false;
  private generation = 0;

  get valid(): boolean {
    return this.ok;
  }

  /**
   * Takes the grant from an auth ack (`null` when the ack carried none). Anything but a
   * verified grant for this device under the pinned fp clears an old grant (Android
   * applyPreviewGrant).
   */
  async accept(offer: GrantOffer | null): Promise<boolean> {
    const generation = this.generation;
    const ok = offer !== null && offer.ack.device_id === offer.deviceId && offer.ack.fp === offer.fp && (await verifyLauncherGrant(offer));
    if (generation !== this.generation) return false;
    this.ok = ok;
    return ok;
  }

  /** Drops the grant now, and any verification still in flight. */
  clear() {
    this.generation++;
    this.ok = false;
  }

  /** The socket closed: a verification in flight is stale; a wiping close drops the grant. */
  onClose(reason: string) {
    this.generation++;
    if (classifyClose(reason).wipePreviews) this.ok = false;
  }
}
