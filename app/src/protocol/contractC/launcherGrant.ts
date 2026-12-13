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

/** Holds whether previews may show. */
export class LauncherGrant {
  private ok = false;

  get valid(): boolean {
    return this.ok;
  }

  /** Takes a grant from an auth ack; an invalid one clears any old grant. */
  async accept(g: GrantInput): Promise<boolean> {
    this.ok = await verifyLauncherGrant(g);
    return this.ok;
  }

  onClose(reason: string) {
    if (classifyClose(reason).wipePreviews) this.ok = false;
  }
}
