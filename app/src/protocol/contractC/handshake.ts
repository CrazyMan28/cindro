/**
 * Contract C handshake (ARCHITECTURE 4.3, FEATURES C.qr-pairing and C.reconnect-auth), as pure
 * functions over an injected Ed25519 signer. Desktop and Android sign in Rust with the seed
 * in the OS keychain; this TS side serves tests and the browser-hosted dev link.
 */
export interface Signer {
  /** The raw 32-byte Ed25519 public key. */
  publicKey: Uint8Array;
  sign(message: Uint8Array): Promise<Uint8Array>;
}

export interface DeviceInfo {
  name: string;
  kind: string;
  platform: string;
  machineId: string;
}

export interface Pin {
  /** sha256(server_pk)[0:16] in hex, pinned at pairing. */
  fp: string;
  /** The server's Ed25519 public key, base64, pinned at pairing. */
  serverPk: string;
}

export type Role = "client" | "phone";

const SERVER_AUTH = "cindro-server-auth-v1";
const PKCS8_ED25519 = Uint8Array.from([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20]);
const ED25519 = { name: "Ed25519" } as const;

export const b64 = (bytes: Uint8Array): string => btoa(Array.from(bytes, (c) => String.fromCharCode(c)).join(""));
export const unb64 = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const unb64url = (s: string) => unb64(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
const utf8 = (s: string) => new TextEncoder().encode(s);
const own = (b: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(b);

export function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** sha256(pubkey)[0:16] in hex: a device's id, and the server's fp. */
export async function deviceIdFor(publicKey: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", own(publicKey)));
  return Array.from(digest, (x) => x.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 16);
}

/**
 * A signer for a raw 32-byte seed (tests and the dev link; the apps sign in Rust). The key is
 * imported once as extractable only to read its public half, then again as non-extractable
 * for signing, so the signer holds nothing the seed can be exported back from.
 */
export async function signerFromSeed(seed: Uint8Array): Promise<Signer> {
  const pkcs8 = concat(PKCS8_ED25519, seed);
  const { x } = await crypto.subtle.exportKey("jwk", await crypto.subtle.importKey("pkcs8", pkcs8, ED25519, true, ["sign"]));
  if (!x) throw new Error("Ed25519 key without a public part");
  const key = await crypto.subtle.importKey("pkcs8", pkcs8, ED25519, false, ["sign"]);
  pkcs8.fill(0);
  return {
    publicKey: unb64url(x),
    sign: async (m) => new Uint8Array(await crypto.subtle.sign(ED25519, key, own(m))),
  };
}

/** Checks an Ed25519 signature; any malformed input is simply false. */
export async function verifyEd25519(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey("raw", own(publicKey), ED25519, false, ["verify"]);
    return await crypto.subtle.verify(ED25519, key, own(signature), own(message));
  } catch {
    return false;
  }
}

const deviceFields = (s: Signer, i: DeviceInfo) => ({
  hello: true,
  device_pubkey: b64(s.publicKey),
  name: i.name,
  kind: i.kind,
  platform: i.platform,
  machine_id: i.machineId,
});

/** First contact: the code from the QR. The role comes from the code, never from hello. */
export function pairHello(s: Signer, i: DeviceInfo & { pairCode: string }) {
  return { ...deviceFields(s, i), pair_code: i.pairCode };
}

/** Every later connect: a fresh 32-byte nonce the server must sign. */
export function reconnectHello(s: Signer, i: DeviceInfo & { clientNonce: Uint8Array }) {
  return { ...deviceFields(s, i), client_nonce: b64(i.clientNonce) };
}

export async function challengeResponse(s: Signer, challengeB64: string): Promise<{ sig: string }> {
  return { sig: b64(await s.sign(unb64(challengeB64))) };
}

export type ServerProof = { ok: true } | { ok: false; reason: "no_server_proof" | "fp_mismatch" | "bad_server_sig" };

/** The server signs "cindro-server-auth-v1" + nonce + challenge with the key pinned at pairing. */
export async function verifyServer(frame: Readonly<Record<string, unknown>>, pin: Pin, clientNonce: Uint8Array): Promise<ServerProof> {
  const { challenge, server_sig: sig, server_pk: pk } = frame;
  if (typeof challenge !== "string" || typeof sig !== "string" || typeof pk !== "string") return { ok: false, reason: "no_server_proof" };
  try {
    if (pk !== pin.serverPk || (await deviceIdFor(unb64(pk))) !== pin.fp) return { ok: false, reason: "fp_mismatch" };
    const message = concat(utf8(SERVER_AUTH), clientNonce, unb64(challenge));
    return (await verifyEd25519(unb64(pk), message, unb64(sig))) ? { ok: true } : { ok: false, reason: "bad_server_sig" };
  } catch {
    return { ok: false, reason: "bad_server_sig" };
  }
}

/**
 * Checks the server proof against the key the server presents, whatever was pinned. A phone
 * that accepts a changed key with a warning still needs this: the server must hold the key it
 * shows, or the connection is refused (`bad_server_sig`).
 */
export async function verifyPresented(frame: Readonly<Record<string, unknown>>, clientNonce: Uint8Array): Promise<boolean> {
  const { challenge, server_sig: sig, server_pk: pk } = frame;
  if (typeof challenge !== "string" || typeof sig !== "string" || typeof pk !== "string") return false;
  try {
    return await verifyEd25519(unb64(pk), concat(utf8(SERVER_AUTH), clientNonce, unb64(challenge)), unb64(sig));
  } catch {
    return false;
  }
}

/** A desktop client refuses a server that changed key; a phone warns (FEATURES C.reconnect-auth). */
export const fpMismatchAction = (role: Role): "blocked" | "warn" => (role === "client" ? "blocked" : "warn");

/** A decoded `jarvis://pair?host=<host:port>&code=<code>&fp=<fp>` QR (core PairingManager). */
export interface PairPayload {
  host: string;
  code: string;
  /** The server fp: the trust anchor at pairing. `null` when the QR has none. */
  fp: string | null;
}

/** Parses the QR text `devices.pair_start` returns as `payload` (like Android's PairPayload). */
export function parsePairPayload(raw: string): PairPayload | null {
  const t = raw.trim();
  if (!t.toLowerCase().startsWith("jarvis://pair")) return null;
  const q = t.indexOf("?");
  if (q < 0) return null;
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(t.slice(q + 1).split("#")[0]);
  } catch {
    return null;
  }
  const field = (k: string) => {
    const value = params.get(k)?.trim();
    return value ? value : null;
  };
  const [host, code] = [field("host"), field("code")];
  return host && code ? { host, code, fp: field("fp") } : null;
}

export type PairResult =
  | { ok: true; pin: Pin; deviceId: string; fpWarning: boolean }
  | { ok: false; reason: "fp_mismatch" | "protocol" };

/**
 * Checks a pairing ack against the QR fp (`expectedFp`), the trust anchor: the ack is
 * plaintext, so its own fp is never trusted over the QR. A client refuses a mismatch; a phone
 * keeps the QR pin and is warned (Android PairingViewModel). No QR fp (a code typed by hand)
 * means trust on first use, but the ack's fp must still be its key's.
 */
export async function acceptPairAck(ack: Readonly<Record<string, unknown>>, opts: { expectedFp: string | null; role: Role }): Promise<PairResult> {
  const { paired, fp, server_pk: serverPk, device_id: deviceId } = ack;
  if (paired !== true || typeof fp !== "string" || typeof serverPk !== "string" || typeof deviceId !== "string") return { ok: false, reason: "protocol" };
  let keyFp: string;
  try {
    keyFp = await deviceIdFor(unb64(serverPk));
  } catch {
    return { ok: false, reason: "protocol" };
  }
  const anchor = opts.expectedFp ?? fp;
  const agrees = fp === anchor && keyFp === anchor;
  if (!agrees && fpMismatchAction(opts.role) === "blocked") return { ok: false, reason: "fp_mismatch" };
  return { ok: true, pin: { fp: anchor, serverPk }, deviceId, fpWarning: !agrees };
}

export interface CloseKind {
  /** Do not reconnect: the user must act (re-pair, turn the device back on). */
  terminal: boolean;
  /** Launcher previews lose their grant (FEATURES C.launcher-preview-widget). */
  wipePreviews: boolean;
}

/**
 * Close reasons from DeviceServer (closeDeviceSockets and the handshake). Core closes every
 * device socket with 1008, missed heartbeats too, so only the reason decides.
 * - Revoked, not paired, bad signature: terminal, and launcher previews are wiped.
 * - Kill switch: previews are wiped, but the device stays paired (E11.02) and retries, like Android.
 * - "the same machine came online as another OS" (E04.09): terminal, so two apps on one machine
 *   with different identities never kick each other in a loop.
 */
const TERMINAL_WIPING_CLOSES = ["device revoked", "not paired", "bad signature"];
const WIPING_CLOSES = new Set([...TERMINAL_WIPING_CLOSES, "device stopped by a kill switch"]);
const TERMINAL_CLOSES = new Set([...TERMINAL_WIPING_CLOSES, "bad pair code", "bad pubkey", "provider protocol required", "the same machine came online as another OS"]);
const WIPING_ERRORS = new Set(["not_paired", "bad_signature"]);
const TERMINAL_ERRORS = new Set([...WIPING_ERRORS, "bad_pair_code", "bad_pubkey"]);

export const classifyClose = (reason: string): CloseKind => ({
  terminal: TERMINAL_CLOSES.has(reason),
  wipePreviews: WIPING_CLOSES.has(reason),
});

/** id-0 handshake errors (`{v:1,id:0,ok:false,error:{code}}`). */
export const classifyHandshakeError = (code: string): CloseKind => ({
  terminal: TERMINAL_ERRORS.has(code),
  wipePreviews: WIPING_ERRORS.has(code),
});

export const DEVICE_BACKOFF = { baseMs: 500, capMs: 15_000, jitter: 0.2 } as const;

/** Delay before device reconnect `attempt` (0-based): 500 ms doubling to 15 s, ±20% jitter. */
export function deviceBackoff(attempt: number, random: () => number): number {
  const { baseMs, capMs, jitter } = DEVICE_BACKOFF;
  const base = Math.min(capMs, baseMs * 2 ** Math.min(Math.max(attempt, 0), 30));
  return base * (1 + (2 * random() - 1) * jitter);
}
