//! DeviceConn (ARCHITECTURE §4.3): pair with a code, then reconnect with mutual auth.
//! After auth the socket carries Contract A frames, so it is handed to `ControlConn`.

use std::time::Duration;

use tokio::time::Instant;

use futures_util::{SinkExt, StreamExt};
use serde_json::Value;
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::Message;

use super::control::{ControlConn, Stream};
use super::handshake::{
    challenge_response, classify_close, classify_handshake_error, fp_mismatch_action, pair_hello,
    reconnect_hello, verify_launcher_grant, verify_presented, verify_server, CloseKind,
    FpMismatchAction, PairInfo, Pin, Role, ServerProofError,
};
use super::heartbeat::Heartbeat;
use crate::identity::{fingerprint_for, Identity};

/// How long a whole handshake (open, hello, challenge, ack) may take. It is one deadline:
/// pings and pushed events do not extend it.
pub const HANDSHAKE: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DeviceError {
    /// The device port did not answer.
    Unreachable(String),
    /// Core refused the handshake with an id-0 error (e.g. `not_paired`).
    Refused { code: String, kind: CloseKind },
    /// Core closed the socket during the handshake.
    Closed { reason: String, kind: CloseKind },
    /// The server did not prove it holds the pinned key.
    ServerProof(ServerProofError),
    /// Anything else unexpected (a malformed frame, a timeout).
    Protocol(String),
}

/// What pairing gives back: the key to pin and the server's capability map.
#[derive(Debug, Clone)]
pub struct Paired {
    pub pin: Pin,
    pub device_id: String,
    pub capabilities: Value,
    /// Set when a phone paired although the ack disagreed with the QR fp: the QR pin is
    /// kept, so the reconnect check still catches an impostor (Android PairingViewModel).
    pub fp_warning: Option<ServerProofError>,
}

/// An authenticated device link.
pub struct Authed {
    pub conn: ControlConn,
    pub events: mpsc::UnboundedReceiver<Value>,
    pub device_id: String,
    pub capabilities: Value,
    pub heartbeat: Heartbeat,
    /// The launcher preview grant, only when its signature verified.
    pub launcher_preview_sig: Option<String>,
    /// Set when a phone accepted a server whose key changed (a client refuses instead).
    pub fp_warning: Option<ServerProofError>,
}

async fn open(url: &str, deadline: Instant) -> Result<Stream, DeviceError> {
    tokio::time::timeout_at(deadline, tokio_tungstenite::connect_async(url))
        .await
        .map_err(|_| DeviceError::Unreachable("timed out".into()))?
        .map(|(ws, _)| ws)
        .map_err(|e| DeviceError::Unreachable(e.to_string()))
}

async fn send(ws: &mut Stream, frame: &Value) -> Result<(), DeviceError> {
    ws.send(Message::text(frame.to_string()))
        .await
        .map_err(|e| DeviceError::Protocol(e.to_string()))
}

/// The next handshake frame before `deadline`. Pings and pushed events (`{event:…}`) are
/// skipped; an id-0 error or a close becomes the matching DeviceError.
async fn next(ws: &mut Stream, deadline: Instant) -> Result<Value, DeviceError> {
    loop {
        let msg = tokio::time::timeout_at(deadline, ws.next())
            .await
            .map_err(|_| DeviceError::Protocol("Core did not answer in time".into()))?;
        match msg {
            Some(Ok(Message::Text(t))) => {
                let v: Value = serde_json::from_str(t.as_str())
                    .map_err(|_| DeviceError::Protocol("a frame that is not JSON".into()))?;
                if v.get("event").is_some() {
                    continue;
                }
                if v["ok"] == Value::Bool(false) {
                    let code = v["error"]["code"].as_str().unwrap_or("unknown").to_string();
                    return Err(DeviceError::Refused {
                        kind: classify_handshake_error(&code),
                        code,
                    });
                }
                return Ok(v);
            }
            Some(Ok(Message::Close(frame))) => {
                let reason = frame.map(|f| f.reason.to_string()).unwrap_or_default();
                return Err(DeviceError::Closed {
                    kind: classify_close(&reason),
                    reason,
                });
            }
            Some(Ok(_)) => {}
            Some(Err(e)) => return Err(DeviceError::Protocol(e.to_string())),
            None => {
                return Err(DeviceError::Closed {
                    reason: String::new(),
                    kind: classify_close(""),
                })
            }
        }
    }
}

fn text(v: &Value, key: &str) -> Result<String, DeviceError> {
    v[key]
        .as_str()
        .map(str::to_string)
        .ok_or_else(|| DeviceError::Protocol(format!("the reply has no {key}")))
}

/// Pairs with a code from `devices.pair_start`.
///
/// `expected_fp` is the fp from the QR (`parse_pair_payload`): the trust anchor. The ack is
/// plaintext, so its own `fp` is never trusted over the QR. A client refuses an ack whose
/// fp (or whose `server_pk`'s fp) differs from the anchor; a phone keeps the QR pin and is
/// warned, like Android. With no QR fp (a code typed by hand) the ack is trusted on first use,
/// but its fp must still be its key's.
pub async fn pair(
    url: &str,
    id: &Identity,
    info: &PairInfo,
    pair_code: &str,
    expected_fp: Option<&str>,
    role: Role,
) -> Result<Paired, DeviceError> {
    let deadline = Instant::now() + HANDSHAKE;
    let mut ws = open(url, deadline).await?;
    send(&mut ws, &pair_hello(id, info, pair_code)).await?;
    let ack = next(&mut ws, deadline).await;
    let _ = ws.close(None).await;
    let ack = ack?;
    if ack["paired"] != Value::Bool(true) {
        return Err(DeviceError::Protocol(
            "Core did not confirm the pairing".into(),
        ));
    }
    let ack_fp = text(&ack, "fp")?;
    let server_pk_b64 = text(&ack, "server_pk")?;
    let pk = base64::Engine::decode(&base64::engine::general_purpose::STANDARD, &server_pk_b64)
        .map_err(|_| DeviceError::Protocol("the pairing ack's server_pk is not base64".into()))?;
    let device_id = text(&ack, "device_id")?;
    let anchor = expected_fp.map_or_else(|| ack_fp.clone(), str::to_string);
    let agrees = ack_fp == anchor && fingerprint_for(&pk) == anchor;
    let fp_warning = match (agrees, fp_mismatch_action(role)) {
        (true, _) => None,
        (false, FpMismatchAction::Blocked) => {
            return Err(DeviceError::ServerProof(ServerProofError::FpMismatch))
        }
        (false, FpMismatchAction::Warn) => Some(ServerProofError::FpMismatch),
    };
    Ok(Paired {
        pin: Pin {
            fp: anchor,
            server_pk_b64,
        },
        device_id,
        capabilities: ack["capabilities"].clone(),
        fp_warning,
    })
}

/// Reconnects with mutual auth: Core signs our nonce with the pinned key, we sign its
/// challenge. A client refuses a changed server key; a phone continues with a warning, but
/// only if the proof is a valid signature by the key Core presents.
pub async fn connect(
    url: &str,
    id: &Identity,
    info: &PairInfo,
    pin: &Pin,
    role: Role,
) -> Result<Authed, DeviceError> {
    connect_within(url, id, info, pin, role, HANDSHAKE).await
}

/// `connect` with an overall handshake deadline.
pub async fn connect_within(
    url: &str,
    id: &Identity,
    info: &PairInfo,
    pin: &Pin,
    role: Role,
    within: Duration,
) -> Result<Authed, DeviceError> {
    let deadline = Instant::now() + within;
    let mut nonce = [0u8; 32];
    getrandom::fill(&mut nonce).map_err(|e| DeviceError::Protocol(e.to_string()))?;
    let mut ws = open(url, deadline).await?;
    send(&mut ws, &reconnect_hello(id, info, &nonce)).await?;
    let challenge_frame = next(&mut ws, deadline).await?;
    let refuse = |e| DeviceError::ServerProof(e);
    let fp_warning = match verify_server(&challenge_frame, pin, &nonce) {
        Ok(()) => None,
        Err(ServerProofError::FpMismatch) if fp_mismatch_action(role) == FpMismatchAction::Warn => {
            if !verify_presented(&challenge_frame, &nonce) {
                let _ = ws.close(None).await;
                return Err(refuse(ServerProofError::BadServerSig));
            }
            Some(ServerProofError::FpMismatch)
        }
        Err(e) => {
            let _ = ws.close(None).await;
            return Err(refuse(e));
        }
    };
    let challenge = text(&challenge_frame, "challenge")?;
    let response = challenge_response(id, &challenge).map_err(DeviceError::Protocol)?;
    send(&mut ws, &response).await?;
    let ack = next(&mut ws, deadline).await?;
    if ack["authed"] != Value::Bool(true) {
        return Err(DeviceError::Protocol(
            "Core did not confirm the sign-in".into(),
        ));
    }
    let device_id = text(&ack, "device_id")?;
    // Like Android applyPreviewGrant: the ack must name this device and the pinned fp, and
    // the grant must verify over our own device id against the pinned key.
    let own_id = id.device_id();
    let ack_matches = device_id == own_id && ack["fp"].as_str() == Some(pin.fp.as_str());
    let launcher_preview_sig = ack["launcher_preview_sig"]
        .as_str()
        .filter(|sig| {
            fp_warning.is_none()
                && ack_matches
                && verify_launcher_grant(pin, &nonce, &challenge, &own_id, sig)
        })
        .map(str::to_string);
    let heartbeat = Heartbeat::from_ack(&ack);
    let capabilities = ack["capabilities"].clone();
    let (conn, events) = ControlConn::from_stream(ws);
    Ok(Authed {
        conn,
        events,
        device_id,
        capabilities,
        heartbeat,
        launcher_preview_sig,
        fp_warning,
    })
}
