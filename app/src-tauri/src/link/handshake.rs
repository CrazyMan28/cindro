//! Contract C handshake (ARCHITECTURE §4.3; FEATURES C.qr-pairing, C.reconnect-auth,
//! C.launcher-preview-widget). Same vectors as src/protocol/contractC/handshake.ts.

use base64::Engine;
use ed25519_dalek::{Signature, VerifyingKey};
use serde_json::{json, Value};

use super::control::CloseReason;
use crate::identity::{fingerprint_for, Identity};

const SERVER_AUTH: &[u8] = b"cindro-server-auth-v1";
const LAUNCHER_GRANT: &[u8] = b"cindro-launcher-preview-v1";

/// A decoded `jarvis://pair?host=<host:port>&code=<code>&fp=<fp>` QR (PairingManager).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PairPayload {
    pub host: String,
    pub code: String,
    /// The server fp from the QR: the trust anchor at pairing. `None` when absent.
    pub fp: Option<String>,
}

fn percent_decode(s: &str) -> Option<String> {
    let mut out = Vec::with_capacity(s.len());
    let b = s.as_bytes();
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'%' => {
                let hex = s.get(i + 1..i + 3)?;
                out.push(u8::from_str_radix(hex, 16).ok()?);
                i += 3;
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            c => {
                out.push(c);
                i += 1;
            }
        }
    }
    String::from_utf8(out).ok()
}

/// Parses the QR text `devices.pair_start` returns as `payload` (like Android's PairPayload).
pub fn parse_pair_payload(raw: &str) -> Option<PairPayload> {
    let t = raw.trim();
    const SCHEME: &str = "jarvis://pair";
    if t.len() < SCHEME.len() || !t[..SCHEME.len()].eq_ignore_ascii_case(SCHEME) {
        return None;
    }
    let query = t.split_once('?')?.1;
    let query = query.split('#').next().unwrap_or("");
    let (mut host, mut code, mut fp) = (None, None, None);
    for pair in query.split('&') {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        let v = percent_decode(v)?;
        let slot = match k {
            "host" => &mut host,
            "code" => &mut code,
            "fp" => &mut fp,
            _ => continue,
        };
        if slot.is_none() {
            *slot = Some(v);
        }
    }
    let nonblank = |v: Option<String>| v.filter(|s| !s.trim().is_empty());
    Some(PairPayload {
        host: nonblank(host)?,
        code: nonblank(code)?,
        fp: nonblank(fp),
    })
}

/// What a device says about itself; its role comes from the pair code, never from here.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PairInfo {
    pub name: String,
    pub kind: String,
    pub platform: String,
    pub machine_id: String,
}

/// The server key pinned at pairing.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pin {
    pub fp: String,
    pub server_pk_b64: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Client,
    Phone,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ServerProofError {
    NoServerProof,
    FpMismatch,
    BadServerSig,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FpMismatchAction {
    Blocked,
    Warn,
}

/// A desktop client refuses a server whose key changed; a phone warns.
pub fn fp_mismatch_action(role: Role) -> FpMismatchAction {
    match role {
        Role::Client => FpMismatchAction::Blocked,
        Role::Phone => FpMismatchAction::Warn,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CloseKind {
    /// Do not reconnect: the user must act.
    pub terminal: bool,
    /// Launcher previews lose their grant.
    pub wipe_previews: bool,
}

fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}
fn unb64(s: &str) -> Option<Vec<u8>> {
    base64::engine::general_purpose::STANDARD.decode(s).ok()
}

fn device_fields(id: &Identity, info: &PairInfo) -> Value {
    json!({
        "hello": true,
        "device_pubkey": id.public_b64(),
        "name": info.name,
        "kind": info.kind,
        "platform": info.platform,
        "machine_id": info.machine_id,
    })
}

/// First contact, with the code from the QR.
pub fn pair_hello(id: &Identity, info: &PairInfo, pair_code: &str) -> Value {
    let mut h = device_fields(id, info);
    h["pair_code"] = json!(pair_code);
    h
}

/// Every later connect: a fresh nonce the server must sign.
pub fn reconnect_hello(id: &Identity, info: &PairInfo, client_nonce: &[u8; 32]) -> Value {
    let mut h = device_fields(id, info);
    h["client_nonce"] = json!(b64(client_nonce));
    h
}

pub fn challenge_response(id: &Identity, challenge_b64: &str) -> Result<Value, String> {
    let challenge = unb64(challenge_b64).ok_or("the challenge is not base64")?;
    Ok(json!({ "sig": b64(&id.sign(&challenge)) }))
}

fn verify(pk: &[u8], message: &[u8], sig: &[u8]) -> bool {
    let Ok(pk) = <[u8; 32]>::try_from(pk) else {
        return false;
    };
    let Ok(key) = VerifyingKey::from_bytes(&pk) else {
        return false;
    };
    let Ok(sig) = Signature::from_slice(sig) else {
        return false;
    };
    // Strict: refuses small-order keys and non-canonical signatures.
    key.verify_strict(message, &sig).is_ok()
}

/// The server signs "cindro-server-auth-v1" + nonce + challenge with the pinned key.
pub fn verify_server(
    frame: &Value,
    pin: &Pin,
    client_nonce: &[u8; 32],
) -> Result<(), ServerProofError> {
    let field = |k: &str| frame.get(k).and_then(Value::as_str);
    let (Some(challenge), Some(sig), Some(pk)) =
        (field("challenge"), field("server_sig"), field("server_pk"))
    else {
        return Err(ServerProofError::NoServerProof);
    };
    let pk_bytes = unb64(pk).ok_or(ServerProofError::BadServerSig)?;
    if pk != pin.server_pk_b64 || fingerprint_for(&pk_bytes) != pin.fp {
        return Err(ServerProofError::FpMismatch);
    }
    let challenge = unb64(challenge).ok_or(ServerProofError::BadServerSig)?;
    let sig = unb64(sig).ok_or(ServerProofError::BadServerSig)?;
    let message = [SERVER_AUTH, client_nonce, &challenge].concat();
    if verify(&pk_bytes, &message, &sig) {
        Ok(())
    } else {
        Err(ServerProofError::BadServerSig)
    }
}

/// Whether the challenge frame's `server_sig` is a valid signature by the key it presents
/// (`server_pk`), whatever was pinned. A phone that accepts a changed key with a warning
/// still requires this, so a forged proof never passes.
pub fn verify_presented(frame: &Value, client_nonce: &[u8; 32]) -> bool {
    let field = |k: &str| frame.get(k).and_then(Value::as_str).and_then(unb64);
    let (Some(challenge), Some(sig), Some(pk)) =
        (field("challenge"), field("server_sig"), field("server_pk"))
    else {
        return false;
    };
    let message = [SERVER_AUTH, client_nonce, &challenge].concat();
    verify(&pk, &message, &sig)
}

/// The server signs "cindro-launcher-preview-v1" + nonce + challenge + device_id.
pub fn verify_launcher_grant(
    pin: &Pin,
    client_nonce: &[u8; 32],
    challenge_b64: &str,
    device_id: &str,
    sig_b64: &str,
) -> bool {
    let (Some(pk), Some(challenge), Some(sig)) = (
        unb64(&pin.server_pk_b64),
        unb64(challenge_b64),
        unb64(sig_b64),
    ) else {
        return false;
    };
    if fingerprint_for(&pk) != pin.fp {
        return false;
    }
    let message = [
        LAUNCHER_GRANT,
        client_nonce,
        &challenge,
        device_id.as_bytes(),
    ]
    .concat();
    verify(&pk, &message, &sig)
}

/// Close reasons from DeviceServer that are terminal and wipe launcher previews.
const WIPING_CLOSES: &[&str] = &["device revoked", "not paired", "bad signature"];
/// A kill switch keeps the device paired (E11.02) and Android retries: wipe, but retry.
const WIPING_RETRY_CLOSES: &[&str] = &["device stopped by a kill switch"];
/// Terminal, previews kept. "the same machine came online as another OS" (E04.09): another
/// identity on this machine took over; retrying would kick it back in a loop.
const OTHER_TERMINAL_CLOSES: &[&str] = &[
    "bad pair code",
    "bad pubkey",
    "provider protocol required",
    "the same machine came online as another OS",
];
const WIPING_ERRORS: &[&str] = &["not_paired", "bad_signature"];
const OTHER_TERMINAL_ERRORS: &[&str] = &["bad_pair_code", "bad_pubkey"];

fn classify(s: &str, wiping: &[&str], wiping_retry: &[&str], other_terminal: &[&str]) -> CloseKind {
    let terminal_wipe = wiping.contains(&s);
    CloseKind {
        terminal: terminal_wipe || other_terminal.contains(&s),
        wipe_previews: terminal_wipe || wiping_retry.contains(&s),
    }
}

pub fn classify_close(reason: &str) -> CloseKind {
    classify(
        reason,
        WIPING_CLOSES,
        WIPING_RETRY_CLOSES,
        OTHER_TERMINAL_CLOSES,
    )
}

/// id-0 handshake errors (`{v:1,id:0,ok:false,error:{code}}`).
pub fn classify_handshake_error(code: &str) -> CloseKind {
    classify(code, WIPING_ERRORS, &[], OTHER_TERMINAL_ERRORS)
}

/// How an authed device socket ended. Core closes every device socket with 1008, so only the
/// reason text decides: "missed heartbeats" retries, "device revoked" is terminal.
pub fn classify_close_reason(reason: &CloseReason) -> CloseKind {
    match reason {
        CloseReason::Policy(r) => classify_close(r),
        CloseReason::Open | CloseReason::Unauthorized | CloseReason::Lost => classify_close(""),
    }
}
