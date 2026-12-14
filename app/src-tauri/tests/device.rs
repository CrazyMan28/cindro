//! F05 Rust device-link tests: identity, handshake and launcher grant against the shared
//! vectors (tests/vectors/handshake.json), close classification, backoff and heartbeat.

use std::path::Path;

use base64::Engine;
use cindro_sidebar_lib::identity::{self, Identity, MemoryStore, SeedStore};
use cindro_sidebar_lib::link::backoff::device_delay_ms;
use cindro_sidebar_lib::link::device;
use cindro_sidebar_lib::link::handshake::{
    challenge_response, classify_close, classify_handshake_error, fp_mismatch_action, pair_hello,
    parse_pair_payload, reconnect_hello, verify_launcher_grant, verify_server, CloseKind,
    FpMismatchAction, PairInfo, Pin, Role, ServerProofError,
};
use cindro_sidebar_lib::link::heartbeat::{self, Heartbeat};
use serde_json::{json, Value};

fn v() -> Value {
    let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/vectors/handshake.json");
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}
fn unb64(s: &str) -> Vec<u8> {
    base64::engine::general_purpose::STANDARD.decode(s).unwrap()
}
fn seed(v: &Value) -> [u8; 32] {
    let s = v["device"]["seed_hex"].as_str().unwrap();
    let bytes: Vec<u8> = (0..32)
        .map(|i| u8::from_str_radix(&s[i * 2..i * 2 + 2], 16).unwrap())
        .collect();
    bytes.try_into().unwrap()
}
fn pin(v: &Value) -> Pin {
    Pin {
        fp: v["server"]["fp"].as_str().unwrap().into(),
        server_pk_b64: v["server"]["server_pk_b64"].as_str().unwrap().into(),
    }
}
fn info() -> PairInfo {
    PairInfo {
        name: "Laptop".into(),
        kind: "laptop".into(),
        platform: "linux".into(),
        machine_id: "m1".into(),
    }
}
fn nonce(v: &Value) -> [u8; 32] {
    unb64(v["client_nonce_b64"].as_str().unwrap())
        .try_into()
        .unwrap()
}

#[test]
fn identity_matches_the_vectors_and_never_prints_its_seed() {
    let v = v();
    let id = Identity::from_seed(seed(&v));
    assert_eq!(id.public_b64(), v["device"]["pubkey_b64"].as_str().unwrap());
    assert_eq!(id.device_id(), v["device"]["device_id"].as_str().unwrap());
    assert_eq!(
        identity::fingerprint_for(&unb64(v["server"]["server_pk_b64"].as_str().unwrap())),
        v["server"]["fp"].as_str().unwrap()
    );
    let challenge = unb64(v["challenge_b64"].as_str().unwrap());
    let sig = base64::engine::general_purpose::STANDARD.encode(id.sign(&challenge));
    assert_eq!(sig, v["challenge_sig_b64"].as_str().unwrap());
    assert!(!format!("{id:?}").contains(v["device"]["seed_hex"].as_str().unwrap()));
}

#[test]
fn the_seed_is_created_once_and_then_reused() {
    let store = MemoryStore::default();
    assert!(store.load().unwrap().is_none());
    let a = identity::load_or_create(&store).unwrap();
    let b = identity::load_or_create(&store).unwrap();
    assert_eq!(a.public_b64(), b.public_b64());
    assert_ne!(Identity::generate().public_b64(), a.public_b64());
}

#[test]
fn hello_frames() {
    let v = v();
    let id = Identity::from_seed(seed(&v));
    assert_eq!(
        pair_hello(&id, &info(), "123456"),
        json!({"hello":true,"device_pubkey":v["device"]["pubkey_b64"],"name":"Laptop","pair_code":"123456","kind":"laptop","platform":"linux","machine_id":"m1"})
    );
    let h = reconnect_hello(&id, &info(), &nonce(&v));
    assert_eq!(h["client_nonce"], v["client_nonce_b64"]);
    assert_eq!(h["device_pubkey"], v["device"]["pubkey_b64"]);
    assert!(h.get("pair_code").is_none());
    assert_eq!(
        challenge_response(&id, v["challenge_b64"].as_str().unwrap()).unwrap(),
        json!({"sig": v["challenge_sig_b64"]})
    );
}

#[test]
fn server_proof() {
    let v = v();
    let frame = json!({"challenge": v["challenge_b64"], "server_sig": v["server_sig_b64"], "server_pk": v["server"]["server_pk_b64"]});
    assert_eq!(verify_server(&frame, &pin(&v), &nonce(&v)), Ok(()));
    let mut forged = frame.clone();
    forged["server_sig"] = v["challenge_sig_b64"].clone();
    assert_eq!(
        verify_server(&forged, &pin(&v), &nonce(&v)),
        Err(ServerProofError::BadServerSig)
    );
    let mut other = frame.clone();
    other["server_pk"] = v["device"]["pubkey_b64"].clone();
    assert_eq!(
        verify_server(&other, &pin(&v), &nonce(&v)),
        Err(ServerProofError::FpMismatch)
    );
    assert_eq!(
        verify_server(
            &json!({"challenge": v["challenge_b64"]}),
            &pin(&v),
            &nonce(&v)
        ),
        Err(ServerProofError::NoServerProof)
    );
    assert_eq!(fp_mismatch_action(Role::Client), FpMismatchAction::Blocked);
    assert_eq!(fp_mismatch_action(Role::Phone), FpMismatchAction::Warn);
}

#[test]
fn launcher_grant() {
    let v = v();
    let (c, d, s) = (
        v["challenge_b64"].as_str().unwrap(),
        v["device"]["device_id"].as_str().unwrap(),
        v["launcher_preview_sig_b64"].as_str().unwrap(),
    );
    assert!(verify_launcher_grant(&pin(&v), &nonce(&v), c, d, s));
    assert!(!verify_launcher_grant(
        &pin(&v),
        &nonce(&v),
        c,
        "0000000000000000",
        s
    ));
    let bad_pin = Pin {
        fp: "ffffffffffffffff".into(),
        ..pin(&v)
    };
    assert!(!verify_launcher_grant(&bad_pin, &nonce(&v), c, d, s));
}

#[test]
fn terminal_closes() {
    let wipe = CloseKind {
        terminal: true,
        wipe_previews: true,
    };
    for r in ["device revoked", "not paired", "bad signature"] {
        assert_eq!(classify_close(r), wipe, "{r}");
    }
    // Corrected: a kill switch keeps the device paired (DeviceServer, E11.02) and Android
    // retries, so it wipes previews but is not terminal.
    assert_eq!(
        classify_close("device stopped by a kill switch"),
        CloseKind {
            terminal: false,
            wipe_previews: true
        }
    );
    assert_eq!(
        classify_close("bad pair code"),
        CloseKind {
            terminal: true,
            wipe_previews: false
        }
    );
    assert_eq!(
        classify_close("missed heartbeats"),
        CloseKind {
            terminal: false,
            wipe_previews: false
        }
    );
    assert_eq!(classify_handshake_error("not_paired"), wipe);
    assert!(classify_handshake_error("bad_pubkey").terminal);
    assert!(!classify_handshake_error("unauthorized").terminal);
}

#[test]
fn device_backoff_matches_the_vectors() {
    for c in v()["device_backoff"].as_array().unwrap() {
        let got = device_delay_ms(
            c["attempt"].as_u64().unwrap() as u32,
            c["r"].as_f64().unwrap(),
        );
        assert!((got - c["ms"].as_f64().unwrap()).abs() < 1e-3, "{c}");
    }
}

#[test]
fn heartbeat_follows_the_server() {
    let mut hb = Heartbeat::from_ack(&json!({"heartbeat_ms": 1000}));
    assert_eq!(hb.interval_ms(), 1000);
    hb.after_reply(&json!({"next_heartbeat_ms": 2500}));
    assert_eq!(hb.interval_ms(), 2500);
    hb.after_reply(&json!({}));
    assert_eq!(hb.interval_ms(), 2500);
    assert_eq!(
        Heartbeat::from_ack(&json!({})).interval_ms(),
        heartbeat::DEFAULT_MS
    );
    assert_eq!(
        Heartbeat::from_ack(&json!({"heartbeat_ms": 0})).interval_ms(),
        heartbeat::DEFAULT_MS
    );
}

/// Core reads `caps` as an object (DeviceServer::devHeartbeat; FEATURES
/// N.remote-presence-heartbeat): an array would wipe the stored caps. The F05 green commit
/// sent an array and its test asserted that shape; this corrects the test.
#[test]
fn heartbeat_params_send_caps_as_an_object_and_omit_them_when_absent() {
    let caps = json!({"claude_version": "2.1.0", "claude_models": ["sonnet"],
                      "claude_auth": {"ok": true, "account_fingerprint": "ab12", "detail": ""}});
    let map = caps.as_object().unwrap().clone();
    assert_eq!(heartbeat::params(Some(map), None), json!({ "caps": caps }));
    assert_eq!(heartbeat::params(None, None), json!({}));
    assert_eq!(
        heartbeat::params(None, Some(json!({"battery": 0.5}))),
        json!({"resources": {"battery": 0.5}})
    );
}

#[test]
fn heartbeat_interval_is_clamped_to_one_second_to_five_minutes() {
    assert_eq!(heartbeat::MIN_MS, 1_000);
    assert_eq!(heartbeat::MAX_MS, 300_000);
    assert_eq!(
        Heartbeat::from_ack(&json!({"heartbeat_ms": 5})).interval_ms(),
        heartbeat::MIN_MS
    );
    assert_eq!(
        Heartbeat::from_ack(&json!({"heartbeat_ms": 86_400_000u64})).interval_ms(),
        heartbeat::MAX_MS
    );
    let mut hb = Heartbeat::from_ack(&json!({"heartbeat_ms": 1000}));
    hb.after_reply(&json!({"next_heartbeat_ms": 1}));
    assert_eq!(hb.interval_ms(), heartbeat::MIN_MS);
    hb.after_reply(&json!({"next_heartbeat_ms": 10_000_000u64}));
    assert_eq!(hb.interval_ms(), heartbeat::MAX_MS);
}

// ---- DeviceConn against an in-process device server ----

mod fake {
    use std::future::Future;

    use futures_util::{SinkExt, StreamExt};
    use serde_json::Value;
    use tokio::net::{TcpListener, TcpStream};
    use tokio_tungstenite::tungstenite::Message;
    use tokio_tungstenite::WebSocketStream;

    pub type Ws = WebSocketStream<TcpStream>;

    /// Serves one device socket with `script`; returns the `ws://…/device/ws` URL.
    pub async fn serve<F, Fut>(script: F) -> String
    where
        F: FnOnce(Ws) -> Fut + Send + 'static,
        Fut: Future<Output = ()> + Send + 'static,
    {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = l.local_addr().unwrap();
        tokio::spawn(async move {
            if let Ok((s, _)) = l.accept().await {
                if let Ok(ws) = tokio_tungstenite::accept_async(s).await {
                    script(ws).await;
                }
            }
        });
        format!("ws://{addr}/device/ws")
    }

    pub async fn recv(ws: &mut Ws) -> Value {
        loop {
            match ws.next().await {
                Some(Ok(Message::Text(t))) => return serde_json::from_str(t.as_str()).unwrap(),
                Some(Ok(_)) => continue,
                _ => return Value::Null,
            }
        }
    }

    pub async fn send(ws: &mut Ws, v: Value) {
        ws.send(Message::text(v.to_string())).await.ok();
    }

    pub async fn send_text(ws: &mut Ws, t: &str) {
        ws.send(Message::text(t.to_string())).await.ok();
    }
}

fn pair_ack(v: &Value) -> Value {
    json!({"ok": true, "paired": true, "device_id": v["device"]["device_id"],
           "fp": v["server"]["fp"], "server_pk": v["server"]["server_pk_b64"],
           "capabilities": {"session.list": "read"}})
}

async fn pair_against(
    ack: Value,
    expected_fp: Option<&str>,
    role: Role,
) -> Result<device::Paired, device::DeviceError> {
    let url = fake::serve(move |mut ws| async move {
        let hello = fake::recv(&mut ws).await;
        assert_eq!(hello["pair_code"], "123456");
        fake::send(&mut ws, ack).await;
        let _ = fake::recv(&mut ws).await;
    })
    .await;
    let id = Identity::from_seed(seed(&v()));
    device::pair(&url, &id, &info(), "123456", expected_fp, role).await
}

#[tokio::test]
async fn pairing_pins_the_qr_fp_when_the_ack_agrees() {
    let v = v();
    let fp = v["server"]["fp"].as_str().unwrap();
    let paired = pair_against(pair_ack(&v), Some(fp), Role::Client)
        .await
        .unwrap();
    assert_eq!(paired.pin, pin(&v));
    assert!(paired.fp_warning.is_none());
    // A code typed by hand has no QR fp: trust on first use.
    let tofu = pair_against(pair_ack(&v), None, Role::Client)
        .await
        .unwrap();
    assert_eq!(tofu.pin, pin(&v));
    assert!(tofu.fp_warning.is_none());
}

#[tokio::test]
async fn a_client_refuses_an_ack_that_disagrees_with_the_qr_fp() {
    let v = v();
    match pair_against(pair_ack(&v), Some("ffffffffffffffff"), Role::Client).await {
        Err(device::DeviceError::ServerProof(ServerProofError::FpMismatch)) => {}
        x => panic!("expected FpMismatch, got {x:?}"),
    }
    // The ack's fp alone is not trusted: it must match the key it sends.
    let mut lying = pair_ack(&v);
    lying["fp"] = json!("ffffffffffffffff");
    match pair_against(lying.clone(), Some("ffffffffffffffff"), Role::Client).await {
        Err(device::DeviceError::ServerProof(ServerProofError::FpMismatch)) => {}
        x => panic!("expected FpMismatch, got {x:?}"),
    }
    match pair_against(lying, None, Role::Client).await {
        Err(device::DeviceError::ServerProof(ServerProofError::FpMismatch)) => {}
        x => panic!("expected FpMismatch, got {x:?}"),
    }
}

#[tokio::test]
async fn a_phone_keeps_the_qr_pin_and_is_warned() {
    let v = v();
    let paired = pair_against(pair_ack(&v), Some("ffffffffffffffff"), Role::Phone)
        .await
        .unwrap();
    assert_eq!(paired.pin.fp, "ffffffffffffffff");
    assert_eq!(paired.fp_warning, Some(ServerProofError::FpMismatch));
}

#[tokio::test]
async fn an_undecodable_server_pk_is_a_protocol_error() {
    let v = v();
    let mut ack = pair_ack(&v);
    ack["server_pk"] = json!("not base64 !!");
    match pair_against(ack, None, Role::Client).await {
        Err(device::DeviceError::Protocol(_)) => {}
        x => panic!("expected Protocol, got {x:?}"),
    }
}

#[test]
fn pair_payloads_match_the_vectors() {
    for c in v()["pair_payloads"].as_array().unwrap() {
        let got = parse_pair_payload(c["raw"].as_str().unwrap())
            .map(|p| json!({"host": p.host, "code": p.code, "fp": p.fp}));
        assert_eq!(got.unwrap_or(Value::Null), c["want"], "{}", c["raw"]);
    }
}

/// The server half of a reconnect, signing with the vectors' server seed.
mod core_side {
    use base64::Engine;
    use ed25519_dalek::{Signer, SigningKey};
    use serde_json::{json, Value};

    use super::fake;

    pub fn key(v: &Value) -> SigningKey {
        let s = v["server"]["seed_hex"].as_str().unwrap();
        let bytes: Vec<u8> = (0..32)
            .map(|i| u8::from_str_radix(&s[i * 2..i * 2 + 2], 16).unwrap())
            .collect();
        SigningKey::from_bytes(&bytes.try_into().unwrap())
    }
    pub fn b64(b: &[u8]) -> String {
        base64::engine::general_purpose::STANDARD.encode(b)
    }
    pub fn unb64(s: &str) -> Vec<u8> {
        base64::engine::general_purpose::STANDARD.decode(s).unwrap()
    }

    /// Hello → challenge with server proof → sig → `ack` (after `edit`), then idles.
    pub async fn reconnect(ws: fake::Ws, v: Value, edit: impl FnOnce(&mut Value)) {
        reconnect_inner(ws, v, edit, false).await;
    }

    /// Like `reconnect`, with an event frame before the challenge and before the ack.
    pub async fn reconnect_with_events(ws: fake::Ws, v: Value) {
        reconnect_inner(ws, v, |_| {}, true).await;
    }

    /// The server proof is not a signature by the presented key.
    pub async fn reconnect_forged(mut ws: fake::Ws, v: Value) {
        let _hello = fake::recv(&mut ws).await;
        fake::send(
            &mut ws,
            json!({"challenge": v["challenge_b64"], "server_sig": v["challenge_sig_b64"],
                   "server_pk": v["server"]["server_pk_b64"]}),
        )
        .await;
        while fake::recv(&mut ws).await != Value::Null {}
    }

    async fn reconnect_inner(
        mut ws: fake::Ws,
        v: Value,
        edit: impl FnOnce(&mut Value),
        events: bool,
    ) {
        let event = json!({"v": 1, "event": "devices.changed", "data": {}});
        let k = key(&v);
        let hello = fake::recv(&mut ws).await;
        let nonce = unb64(hello["client_nonce"].as_str().unwrap());
        let challenge = unb64(v["challenge_b64"].as_str().unwrap());
        let proof = k.sign(&[b"cindro-server-auth-v1".as_slice(), &nonce, &challenge].concat());
        if events {
            fake::send(&mut ws, event.clone()).await;
        }
        fake::send(
            &mut ws,
            json!({"challenge": b64(&challenge), "server_sig": b64(&proof.to_bytes()),
                   "server_pk": v["server"]["server_pk_b64"]}),
        )
        .await;
        let _sig = fake::recv(&mut ws).await;
        let device_id = v["device"]["device_id"].as_str().unwrap();
        let grant = k.sign(
            &[
                b"cindro-launcher-preview-v1".as_slice(),
                &nonce,
                &challenge,
                device_id.as_bytes(),
            ]
            .concat(),
        );
        let mut ack = json!({"ok": true, "authed": true, "device_id": device_id,
            "fp": v["server"]["fp"], "capabilities": {"session.list": "read"},
            "heartbeat_ms": 1000, "launcher_preview_sig": b64(&grant.to_bytes())});
        edit(&mut ack);
        if events {
            fake::send(&mut ws, event).await;
        }
        fake::send(&mut ws, ack).await;
        while fake::recv(&mut ws).await != Value::Null {}
    }
}

async fn connect_against(edit: fn(&mut Value)) -> device::Authed {
    let v = v();
    let url = fake::serve(move |ws| core_side::reconnect(ws, v, edit)).await;
    let id = Identity::from_seed(seed(&self::v()));
    device::connect(&url, &id, &info(), &pin(&self::v()), Role::Client)
        .await
        .expect("authenticates")
}

#[tokio::test]
async fn a_launcher_grant_needs_our_device_id_and_the_pinned_fp_in_the_ack() {
    let ok = connect_against(|_| {}).await;
    assert!(ok.launcher_preview_sig.is_some());
    // Android applyPreviewGrant: the ack must name this device and the pinned fp.
    let other_fp = connect_against(|a| a["fp"] = json!("ffffffffffffffff")).await;
    assert!(other_fp.launcher_preview_sig.is_none());
    let other_device = connect_against(|a| a["device_id"] = json!("0000000000000000")).await;
    assert!(other_device.launcher_preview_sig.is_none());
}

#[test]
fn close_reasons_and_handshake_errors_match_the_vectors() {
    let v = v();
    for c in v["closes"].as_array().unwrap() {
        let want = CloseKind {
            terminal: c["terminal"].as_bool().unwrap(),
            wipe_previews: c["wipe_previews"].as_bool().unwrap(),
        };
        assert_eq!(classify_close(c["reason"].as_str().unwrap()), want, "{c}");
    }
    for c in v["handshake_errors"].as_array().unwrap() {
        let want = CloseKind {
            terminal: c["terminal"].as_bool().unwrap(),
            wipe_previews: c["wipe_previews"].as_bool().unwrap(),
        };
        assert_eq!(
            classify_handshake_error(c["code"].as_str().unwrap()),
            want,
            "{c}"
        );
    }
}

/// Core closes every device socket with 1008 (missed heartbeats too), so the device layer
/// classifies the close reason text; only revoked, not-paired and the like are terminal.
#[test]
fn a_device_close_is_classified_by_its_reason_not_its_code() {
    use cindro_sidebar_lib::link::control::CloseReason;
    use cindro_sidebar_lib::link::handshake::classify_close_reason;
    let retry = CloseKind {
        terminal: false,
        wipe_previews: false,
    };
    assert_eq!(
        classify_close_reason(&CloseReason::Policy("missed heartbeats".into())),
        retry
    );
    assert_eq!(classify_close_reason(&CloseReason::Lost), retry);
    assert_eq!(classify_close_reason(&CloseReason::Unauthorized), retry);
    assert_eq!(
        classify_close_reason(&CloseReason::Policy("device revoked".into())),
        CloseKind {
            terminal: true,
            wipe_previews: true
        }
    );
}

// ---- handshake error paths ----

fn hello_then(
    reply: Option<&'static str>,
    close: Option<&'static str>,
) -> impl FnOnce(fake::Ws) -> futures_util::future::BoxFuture<'static, ()> {
    move |mut ws| {
        Box::pin(async move {
            use futures_util::SinkExt;
            use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;
            use tokio_tungstenite::tungstenite::protocol::CloseFrame;
            use tokio_tungstenite::tungstenite::Message;
            let _hello = fake::recv(&mut ws).await;
            if let Some(r) = reply {
                fake::send_text(&mut ws, r).await;
            }
            if let Some(reason) = close {
                ws.send(Message::Close(Some(CloseFrame {
                    code: CloseCode::Policy,
                    reason: reason.into(),
                })))
                .await
                .ok();
            }
            while fake::recv(&mut ws).await != Value::Null {}
        })
    }
}

async fn connect_to(url: &str, role: Role) -> Result<device::Authed, device::DeviceError> {
    let id = Identity::from_seed(seed(&v()));
    device::connect(url, &id, &info(), &pin(&v()), role).await
}

#[tokio::test]
async fn an_id0_error_then_a_close_is_refused_with_its_code() {
    let url = fake::serve(hello_then(
        Some(r#"{"v":1,"id":0,"ok":false,"error":{"code":"not_paired","message":"device not paired"}}"#),
        Some("not paired"),
    ))
    .await;
    match connect_to(&url, Role::Client).await {
        Err(device::DeviceError::Refused { code, kind }) => {
            assert_eq!(code, "not_paired");
            assert!(kind.terminal && kind.wipe_previews);
        }
        Err(e) => panic!("expected Refused, got {e:?}"),
        Ok(_) => panic!("expected Refused"),
    }
}

#[tokio::test]
async fn a_close_without_an_error_is_closed_with_its_reason() {
    let url = fake::serve(hello_then(None, Some("provider protocol required"))).await;
    match connect_to(&url, Role::Client).await {
        Err(device::DeviceError::Closed { reason, kind }) => {
            assert_eq!(reason, "provider protocol required");
            assert!(kind.terminal);
        }
        Err(e) => panic!("expected Closed, got {e:?}"),
        Ok(_) => panic!("expected Closed"),
    }
}

#[tokio::test]
async fn a_frame_that_is_not_json_is_a_protocol_error() {
    let url = fake::serve(hello_then(Some("this is not json"), None)).await;
    match connect_to(&url, Role::Client).await {
        Err(device::DeviceError::Protocol(_)) => {}
        Err(e) => panic!("expected Protocol, got {e:?}"),
        Ok(_) => panic!("expected Protocol"),
    }
}

#[tokio::test]
async fn the_handshake_deadline_is_overall_and_pings_do_not_reset_it() {
    use futures_util::SinkExt;
    use tokio_tungstenite::tungstenite::Message;
    let url = fake::serve(|mut ws| async move {
        let _hello = fake::recv(&mut ws).await;
        // Keep the socket busy with pings, never answer.
        for _ in 0..100 {
            if ws.send(Message::Ping(vec![1].into())).await.is_err() {
                return;
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
    })
    .await;
    let id = Identity::from_seed(seed(&v()));
    let started = std::time::Instant::now();
    let got = device::connect_within(
        &url,
        &id,
        &info(),
        &pin(&v()),
        Role::Client,
        std::time::Duration::from_millis(400),
    )
    .await;
    assert!(matches!(got, Err(device::DeviceError::Protocol(_))));
    assert!(
        started.elapsed() < std::time::Duration::from_secs(2),
        "{:?}",
        started.elapsed()
    );
}

#[tokio::test]
async fn event_frames_before_the_challenge_and_the_ack_are_skipped() {
    let v0 = v();
    // Core pushes events (e.g. devices.changed) on the socket: the handshake skips them.
    let url = fake::serve(move |ws| core_side::reconnect_with_events(ws, v0)).await;
    let authed = connect_to(&url, Role::Client).await.expect("authenticates");
    assert_eq!(
        authed.device_id,
        v()["device"]["device_id"].as_str().unwrap()
    );
}

#[tokio::test]
async fn a_phone_still_checks_the_signature_of_a_changed_server_key() {
    // The pinned key is another one, so this server's key is an fp mismatch for the phone.
    let other = Identity::generate();
    let pin_other = Pin {
        fp: identity::fingerprint_for(&other.public_key()),
        server_pk_b64: other.public_b64(),
    };
    let id = Identity::from_seed(seed(&v()));

    let url = fake::serve(|ws| core_side::reconnect(ws, v(), |_| {})).await;
    let warned = device::connect(&url, &id, &info(), &pin_other, Role::Phone)
        .await
        .expect("a phone continues with a warning");
    assert_eq!(warned.fp_warning, Some(ServerProofError::FpMismatch));
    assert!(warned.launcher_preview_sig.is_none());

    let url = fake::serve(|ws| core_side::reconnect_forged(ws, v())).await;
    match device::connect(&url, &id, &info(), &pin_other, Role::Phone).await {
        Err(device::DeviceError::ServerProof(ServerProofError::BadServerSig)) => {}
        Err(e) => panic!("expected BadServerSig, got {e:?}"),
        Ok(_) => panic!("a forged proof must not pass, even with a warning"),
    }

    let url = fake::serve(|ws| core_side::reconnect(ws, v(), |_| {})).await;
    match device::connect(&url, &id, &info(), &pin_other, Role::Client).await {
        Err(device::DeviceError::ServerProof(ServerProofError::FpMismatch)) => {}
        Err(e) => panic!("expected FpMismatch, got {e:?}"),
        Ok(_) => panic!("a client must refuse a changed key"),
    }
}

/// A small-order public key with R = identity and s = 0 "verifies" any message under the
/// lax check; verify_strict refuses it.
#[test]
fn server_proof_and_grants_use_strict_verification() {
    let mut weak = [0u8; 32];
    weak[0] = 1; // the identity point
    let weak_b64 = base64::engine::general_purpose::STANDARD.encode(weak);
    let mut sig = [0u8; 64];
    sig[0] = 1; // R = identity, s = 0
    let sig_b64 = base64::engine::general_purpose::STANDARD.encode(sig);
    let weak_pin = Pin {
        fp: identity::fingerprint_for(&weak),
        server_pk_b64: weak_b64.clone(),
    };
    let v = v();
    let frame =
        json!({"challenge": v["challenge_b64"], "server_sig": sig_b64, "server_pk": weak_b64});
    assert_eq!(
        verify_server(&frame, &weak_pin, &nonce(&v)),
        Err(ServerProofError::BadServerSig)
    );
    assert!(!verify_launcher_grant(
        &weak_pin,
        &nonce(&v),
        v["challenge_b64"].as_str().unwrap(),
        "65b60673d6ed884b",
        &sig_b64
    ));
}

// ---- identity: keychain, migration from the Qt app's key, machine id, kind ----

fn temp_dir(tag: &str) -> std::path::PathBuf {
    static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let d = std::env::temp_dir().join(format!(
        "cindro-id-{tag}-{}-{}",
        std::process::id(),
        N.fetch_add(1, std::sync::atomic::Ordering::SeqCst)
    ));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

#[test]
fn the_keychain_wins_over_the_qt_key_file() {
    let dir = temp_dir("wins");
    std::fs::write(
        dir.join("client_identity.key"),
        "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=\n",
    )
    .unwrap();
    let store = MemoryStore::default();
    store.save(&[9u8; 32]).unwrap();
    let id = identity::load_or_migrate(&store, Some(&dir)).unwrap();
    assert_eq!(id.public_b64(), Identity::from_seed([9u8; 32]).public_b64());
    assert!(dir.join("client_identity.key").exists());
}

#[test]
fn the_qt_key_file_is_copied_into_the_keychain_and_left_in_place() {
    let dir = temp_dir("migrate");
    let file = dir.join("client_identity.key");
    let b64 = base64::engine::general_purpose::STANDARD.encode([1u8; 32]);
    std::fs::write(&file, format!("{b64}\n")).unwrap();
    let store = MemoryStore::default();
    let id = identity::load_or_migrate(&store, Some(&dir)).unwrap();
    assert_eq!(id.public_b64(), Identity::from_seed([1u8; 32]).public_b64());
    let kept: zeroize::Zeroizing<[u8; 32]> = store.load().unwrap().expect("saved");
    assert_eq!(*kept, [1u8; 32]);
    // Copied, never moved: the Qt app keeps working alongside.
    assert_eq!(std::fs::read_to_string(&file).unwrap(), format!("{b64}\n"));
}

#[test]
fn a_damaged_qt_key_file_is_an_error_never_a_reason_to_re_key() {
    for bad in ["not base64 at all!", "AQEBAQ==", ""] {
        let dir = temp_dir("damaged");
        std::fs::write(dir.join("client_identity.key"), bad).unwrap();
        let store = MemoryStore::default();
        let err = identity::load_or_migrate(&store, Some(&dir)).unwrap_err();
        assert!(err.contains("damaged"), "{bad}: {err}");
        assert!(store.load().unwrap().is_none(), "{bad}: no new key");
    }
}

#[test]
fn a_new_key_is_made_only_when_neither_the_keychain_nor_the_file_has_one() {
    let dir = temp_dir("fresh");
    let store = MemoryStore::default();
    let a = identity::load_or_migrate(&store, Some(&dir)).unwrap();
    let b = identity::load_or_migrate(&store, Some(&dir)).unwrap();
    assert_eq!(a.public_b64(), b.public_b64());
    assert!(
        !dir.join("client_identity.key").exists(),
        "the seed is never written to a file"
    );
    let none = MemoryStore::default();
    assert!(identity::load_or_migrate(&none, None).is_ok());
}

/// A keychain that accepts a write but does not keep it.
struct Forgetful;
impl SeedStore for Forgetful {
    fn load(&self) -> Result<Option<identity::Seed>, String> {
        Ok(None)
    }
    fn save(&self, _seed: &[u8; 32]) -> Result<(), String> {
        Ok(())
    }
}

#[test]
fn a_keychain_that_does_not_keep_the_seed_is_an_error() {
    let dir = temp_dir("forgetful");
    let b64 = base64::engine::general_purpose::STANDARD.encode([2u8; 32]);
    std::fs::write(dir.join("client_identity.key"), b64).unwrap();
    assert!(identity::load_or_migrate(&Forgetful, Some(&dir)).is_err());
    assert!(identity::load_or_migrate(&Forgetful, None).is_err());
}

#[test]
fn machine_id_reads_like_qt() {
    let dir = temp_dir("mid");
    let (missing, empty, id) = (dir.join("missing"), dir.join("empty"), dir.join("id"));
    std::fs::write(&empty, "").unwrap();
    std::fs::write(&id, "0123456789abcdef0123456789abcdef\n").unwrap();
    assert_eq!(
        identity::machine_id_from(&[missing.as_path(), empty.as_path(), id.as_path()]),
        Some("0123456789abcdef0123456789abcdef".to_string())
    );
    assert_eq!(identity::machine_id_from(&[missing.as_path()]), None);
    let reg = "\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Cryptography\r\n    MachineGuid    REG_SZ    1e0f3a2b-4c5d-6e7f-8091-a2b3c4d5e6f7\r\n\r\n";
    assert_eq!(
        identity::parse_machine_guid(reg),
        Some("1e0f3a2b-4c5d-6e7f-8091-a2b3c4d5e6f7".to_string())
    );
    assert_eq!(identity::parse_machine_guid("ERROR: not found"), None);
}

#[cfg(target_os = "linux")]
#[test]
fn machine_id_on_linux_is_the_dbus_machine_id_like_qsysinfo() {
    let qt = [
        "/var/lib/dbus/machine-id",
        "/usr/local/var/lib/dbus/machine-id",
        "/etc/machine-id",
    ]
    .iter()
    .find_map(|p| std::fs::read(p).ok().filter(|b| !b.is_empty()))
    .map(|b| {
        String::from_utf8_lossy(&b[..b.len().min(32)])
            .trim()
            .to_string()
    });
    assert_eq!(identity::machine_id(), qt);
}

#[test]
fn hello_kind_is_laptop_or_pc() {
    // A system battery means a laptop; none means a pc. Unknown: what the Qt app said.
    assert_eq!(identity::kind_for(Some(true), false), "laptop");
    assert_eq!(identity::kind_for(Some(false), false), "pc");
    assert_eq!(identity::kind_for(Some(true), true), "laptop");
    assert_eq!(identity::kind_for(None, true), "pc");
    assert_eq!(identity::kind_for(None, false), "laptop");
    assert!(["laptop", "pc"].contains(&identity::desktop_kind()));

    let dir = temp_dir("power");
    assert_eq!(identity::has_battery_in(&dir.join("nope")), None);
    for (name, kind, scope) in [
        ("AC", "Mains", None),
        ("hidpp_battery_0", "Battery", Some("Device")),
    ] {
        std::fs::create_dir_all(dir.join(name)).unwrap();
        std::fs::write(dir.join(name).join("type"), format!("{kind}\n")).unwrap();
        if let Some(s) = scope {
            std::fs::write(dir.join(name).join("scope"), format!("{s}\n")).unwrap();
        }
    }
    // A mouse's battery is not a laptop's.
    assert_eq!(identity::has_battery_in(&dir), Some(false));
    std::fs::create_dir_all(dir.join("BAT0")).unwrap();
    std::fs::write(dir.join("BAT0").join("type"), "Battery\n").unwrap();
    assert_eq!(identity::has_battery_in(&dir), Some(true));
}

#[cfg(any(target_os = "linux", target_os = "windows"))]
mod keychain {
    use cindro_sidebar_lib::identity::{KeychainStore, SeedStore};

    fn mock_entry() -> keyring::Entry {
        keyring::Entry::new_with_credential(
            keyring::mock::default_credential_builder()
                .build(None, KeychainStore::SERVICE, KeychainStore::ACCOUNT)
                .unwrap(),
        )
    }

    #[test]
    fn no_entry_is_none() {
        let store = KeychainStore::from_entry(mock_entry());
        assert!(store.load().unwrap().is_none());
    }

    #[test]
    fn a_seed_round_trips() {
        let store = KeychainStore::from_entry(mock_entry());
        store.save(&[5u8; 32]).unwrap();
        let back: zeroize::Zeroizing<[u8; 32]> = store.load().unwrap().unwrap();
        assert_eq!(*back, [5u8; 32]);
    }

    #[test]
    fn a_secret_of_the_wrong_length_is_damaged() {
        let entry = mock_entry();
        entry.set_secret(&[1, 2, 3]).unwrap();
        let err = KeychainStore::from_entry(entry).load().unwrap_err();
        assert!(err.contains("damaged"), "{err}");
    }

    #[test]
    fn no_secret_service_gets_words_a_person_can_act_on() {
        let entry = mock_entry();
        let mock: &keyring::mock::MockCredential = entry.get_credential().downcast_ref().unwrap();
        mock.set_error(keyring::Error::PlatformFailure(
            "org.freedesktop.DBus.Error.ServiceUnknown".into(),
        ));
        let err = KeychainStore::from_entry(entry).load().unwrap_err();
        // Each platform names its own keychain.
        let words = if cfg!(windows) {
            "Windows Credential Manager"
        } else {
            "GNOME Keyring or KWallet"
        };
        assert!(err.contains(words), "{err}");
    }

    /// keyring silently falls back to its mock store when a platform feature is missing.
    #[test]
    fn the_default_keychain_is_the_platform_store_not_the_mock() {
        use keyring::credential::CredentialPersistence;
        let builder = keyring::default::default_credential_builder();
        assert!(
            matches!(builder.persistence(), CredentialPersistence::UntilDelete),
            "the default keychain must persist until deleted (the mock only keeps an entry)"
        );
    }
}

// ---- DeviceConn: the supervised device connection ----

mod supervised {
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    use cindro_sidebar_lib::identity::Identity;
    use cindro_sidebar_lib::link::device_conn::{
        DeviceConn, DeviceConnOpts, DeviceEmitter, DeviceState,
    };
    use cindro_sidebar_lib::link::handshake::Role;
    use ed25519_dalek::Signer;
    use futures_util::SinkExt;
    use serde_json::{json, Value};
    use tokio::net::TcpListener;
    use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;
    use tokio_tungstenite::tungstenite::protocol::CloseFrame;
    use tokio_tungstenite::tungstenite::Message;

    use super::{core_side, fake, info, pin, seed, v};

    /// What a fake Core does with one connection.
    #[derive(Clone)]
    pub enum Plan {
        /// Handshake, then serve heartbeats and pings until the client goes.
        Serve,
        /// Handshake, then close with 1008 and this reason after a while.
        CloseAfter(u64, &'static str),
        /// Refuse the hello with an id-0 error and a close.
        Refuse(&'static str, &'static str),
    }

    #[derive(Default)]
    pub struct Seen {
        pub connections: usize,
        pub nonces: Vec<String>,
        pub heartbeats: Vec<Value>,
        pub pings: usize,
    }

    /// A Core that follows `plans` per connection (the last one repeats).
    pub async fn core(plans: Vec<Plan>) -> (String, Arc<Mutex<Seen>>) {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = l.local_addr().unwrap();
        let seen = Arc::new(Mutex::new(Seen::default()));
        let log = Arc::clone(&seen);
        tokio::spawn(async move {
            while let Ok((s, _)) = l.accept().await {
                let n = {
                    let mut g = log.lock().unwrap();
                    g.connections += 1;
                    g.connections - 1
                };
                let plan = plans.get(n).or(plans.last()).cloned().unwrap();
                let log = Arc::clone(&log);
                tokio::spawn(async move {
                    let Ok(ws) = tokio_tungstenite::accept_async(s).await else {
                        return;
                    };
                    serve_one(ws, plan, log).await;
                });
            }
        });
        (format!("ws://{addr}/device/ws"), seen)
    }

    async fn serve_one(mut ws: fake::Ws, plan: Plan, log: Arc<Mutex<Seen>>) {
        let v = v();
        let k = core_side::key(&v);
        let hello = fake::recv(&mut ws).await;
        let nonce_b64 = hello["client_nonce"]
            .as_str()
            .unwrap_or_default()
            .to_string();
        log.lock().unwrap().nonces.push(nonce_b64.clone());
        if let Plan::Refuse(code, reason) = plan {
            fake::send(
                &mut ws,
                json!({"v":1,"id":0,"ok":false,"error":{"code":code,"message":code}}),
            )
            .await;
            close(&mut ws, reason).await;
            return;
        }
        let nonce = core_side::unb64(&nonce_b64);
        let challenge = core_side::unb64(v["challenge_b64"].as_str().unwrap());
        let proof = k.sign(&[b"cindro-server-auth-v1".as_slice(), &nonce, &challenge].concat());
        fake::send(&mut ws, json!({"challenge": v["challenge_b64"],
            "server_sig": core_side::b64(&proof.to_bytes()), "server_pk": v["server"]["server_pk_b64"]})).await;
        let _sig = fake::recv(&mut ws).await;
        let device_id = v["device"]["device_id"].as_str().unwrap();
        let grant = k.sign(
            &[
                b"cindro-launcher-preview-v1".as_slice(),
                &nonce,
                &challenge,
                device_id.as_bytes(),
            ]
            .concat(),
        );
        fake::send(
            &mut ws,
            json!({"ok": true, "authed": true, "device_id": device_id,
            "fp": v["server"]["fp"], "capabilities": {"session.list": "read"},
            "heartbeat_ms": 1000, "launcher_preview_sig": core_side::b64(&grant.to_bytes())}),
        )
        .await;
        fake::send(
            &mut ws,
            json!({"v": 1, "event": "devices.changed", "data": {"n": 1}}),
        )
        .await;
        let deadline = match plan {
            Plan::CloseAfter(ms, _) => {
                Some(tokio::time::Instant::now() + Duration::from_millis(ms))
            }
            _ => None,
        };
        loop {
            let next = async {
                match deadline {
                    Some(d) => tokio::time::timeout_at(d, fake::recv(&mut ws)).await.ok(),
                    None => Some(fake::recv(&mut ws).await),
                }
            };
            let Some(req) = next.await else {
                if let Plan::CloseAfter(_, reason) = plan {
                    close(&mut ws, reason).await;
                }
                return;
            };
            if req == Value::Null {
                return;
            }
            let id = req["id"].clone();
            let result = match req["method"].as_str() {
                Some("device.heartbeat") => {
                    log.lock().unwrap().heartbeats.push(req["params"].clone());
                    json!({"ok": true, "next_heartbeat_ms": 1000})
                }
                Some("ping") => {
                    log.lock().unwrap().pings += 1;
                    json!({"pong": true})
                }
                _ => json!({"echo": req["params"]}),
            };
            fake::send(
                &mut ws,
                json!({"v": 1, "id": id, "ok": true, "result": result}),
            )
            .await;
        }
    }

    async fn close(ws: &mut fake::Ws, reason: &'static str) {
        ws.send(Message::Close(Some(CloseFrame {
            code: CloseCode::Policy,
            reason: reason.into(),
        })))
        .await
        .ok();
        let _ = fake::recv(ws).await;
    }

    #[derive(Default)]
    pub struct Heard {
        pub states: Mutex<Vec<DeviceState>>,
        pub events: Mutex<Vec<Value>>,
    }
    impl DeviceEmitter for Heard {
        fn state(&self, s: &DeviceState) {
            self.states.lock().unwrap().push(s.clone());
        }
        fn event(&self, ev: &Value) {
            self.events.lock().unwrap().push(ev.clone());
        }
    }
    impl Heard {
        pub async fn until(&self, what: &str, f: impl Fn(&[DeviceState]) -> bool) {
            for _ in 0..800 {
                if f(&self.states.lock().unwrap()) {
                    return;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            panic!("never {what}: {:?}", self.states.lock().unwrap());
        }
    }

    fn opts(url: &str, role: Role) -> DeviceConnOpts {
        let mut o = DeviceConnOpts::new(url.to_string(), info(), pin(&v()), role);
        o.ping_every = Duration::from_millis(150);
        o.handshake = Duration::from_secs(2);
        o.random = Arc::new(|| 0.5);
        o
    }

    fn start(o: DeviceConnOpts) -> (DeviceConn, Arc<Heard>) {
        let heard = Arc::new(Heard::default());
        let conn = DeviceConn::start(Arc::new(Identity::from_seed(seed(&v()))), o, heard.clone());
        (conn, heard)
    }

    fn connected(s: &[DeviceState]) -> usize {
        s.iter()
            .filter(|s| matches!(s, DeviceState::Connected { .. }))
            .count()
    }

    #[test]
    fn states_serialise_as_the_webview_reads_them() {
        assert_eq!(
            serde_json::to_value(DeviceState::Connecting).unwrap(),
            json!({"state": "connecting"})
        );
        assert_eq!(
            serde_json::to_value(DeviceState::Connected {
                latency_ms: Some(23)
            })
            .unwrap(),
            json!({"state": "connected", "latencyMs": 23})
        );
        assert_eq!(
            serde_json::to_value(DeviceState::Offline {
                retry_in_ms: 500,
                attempt: 1
            })
            .unwrap(),
            json!({"state": "offline", "retryInMs": 500, "attempt": 1})
        );
        assert_eq!(
            serde_json::to_value(DeviceState::Blocked {
                reason: "revoked".into()
            })
            .unwrap(),
            json!({"state": "blocked", "reason": "revoked"})
        );
        assert_eq!(
            serde_json::to_value(DeviceState::FpWarning { latency_ms: None }).unwrap(),
            json!({"state": "fp_warning"})
        );
    }

    #[test]
    fn blocked_reasons_name_what_happened() {
        use cindro_sidebar_lib::link::device_conn::blocked_reason;
        assert_eq!(blocked_reason("device revoked"), "revoked");
        assert_eq!(blocked_reason("not paired"), "not_paired");
        assert_eq!(blocked_reason("not_paired"), "not_paired");
        assert_eq!(blocked_reason("bad signature"), "bad_signature");
        assert_eq!(blocked_reason("bad_signature"), "bad_signature");
        assert_eq!(
            blocked_reason("the same machine came online as another OS"),
            "same_machine"
        );
        assert_eq!(blocked_reason("bad pubkey"), "bad_pubkey");
        assert_eq!(blocked_reason("something new"), "other");
    }

    #[tokio::test]
    async fn heartbeats_with_object_caps_pings_for_latency_and_forwards_events() {
        let (url, seen) = core(vec![Plan::Serve]).await;
        let mut o = opts(&url, Role::Client);
        let caps = json!({"claude_version": "2.1.0"});
        o.caps = caps.as_object().cloned();
        let (conn, heard) = start(o);
        heard
            .until("a latency", |s| {
                s.iter().any(|s| {
                    matches!(
                        s,
                        DeviceState::Connected {
                            latency_ms: Some(_)
                        }
                    )
                })
            })
            .await;
        assert_eq!(heard.states.lock().unwrap()[0], DeviceState::Connecting);
        assert!(conn.launcher_grant().is_some());
        // The first heartbeat goes at once, with the caps as an object.
        for _ in 0..200 {
            if !seen.lock().unwrap().heartbeats.is_empty() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert_eq!(seen.lock().unwrap().heartbeats[0], json!({"caps": caps}));
        assert!(seen.lock().unwrap().pings >= 1);
        assert_eq!(heard.events.lock().unwrap()[0]["event"], "devices.changed");
        // After auth the link speaks Contract A.
        let r = conn
            .call("x.echo", json!({"a": 1}), Some(Duration::from_secs(2)))
            .await
            .unwrap();
        assert_eq!(r, json!({"echo": {"a": 1}}));
        conn.close().await;
        assert_eq!(
            heard.states.lock().unwrap().last(),
            Some(&DeviceState::Idle)
        );
    }

    #[tokio::test]
    async fn missed_heartbeats_reconnects_with_backoff_and_a_fresh_nonce() {
        let (url, seen) = core(vec![
            Plan::CloseAfter(150, "missed heartbeats"),
            Plan::Serve,
        ])
        .await;
        let (conn, heard) = start(opts(&url, Role::Client));
        heard.until("connected twice", |s| connected(s) >= 2).await;
        assert!(heard
            .states
            .lock()
            .unwrap()
            .contains(&DeviceState::Offline {
                retry_in_ms: 500,
                attempt: 1
            }));
        let nonces = seen.lock().unwrap().nonces.clone();
        assert_eq!(nonces.len(), 2);
        assert_ne!(nonces[0], nonces[1]);
        assert!(conn.launcher_grant().is_some());
        conn.close().await;
    }

    #[tokio::test]
    async fn a_revoke_blocks_wipes_the_grant_and_never_retries() {
        let (url, seen) = core(vec![Plan::CloseAfter(150, "device revoked"), Plan::Serve]).await;
        let (conn, heard) = start(opts(&url, Role::Client));
        heard
            .until("blocked", |s| {
                s.contains(&DeviceState::Blocked {
                    reason: "revoked".into(),
                })
            })
            .await;
        assert!(conn.launcher_grant().is_none());
        tokio::time::sleep(Duration::from_millis(900)).await;
        assert_eq!(seen.lock().unwrap().connections, 1);
        conn.close().await;
    }

    #[tokio::test]
    async fn a_kill_switch_wipes_the_grant_but_retries() {
        let (url, seen) = core(vec![
            Plan::CloseAfter(150, "device stopped by a kill switch"),
            Plan::Serve,
        ])
        .await;
        let (conn, heard) = start(opts(&url, Role::Client));
        heard
            .until("offline", |s| {
                s.iter().any(|s| matches!(s, DeviceState::Offline { .. }))
            })
            .await;
        assert!(conn.launcher_grant().is_none());
        heard.until("connected again", |s| connected(s) >= 2).await;
        assert_eq!(seen.lock().unwrap().connections, 2);
        conn.close().await;
    }

    #[tokio::test]
    async fn not_paired_at_the_handshake_blocks() {
        let (url, _seen) = core(vec![Plan::Refuse("not_paired", "not paired")]).await;
        let (conn, heard) = start(opts(&url, Role::Client));
        heard
            .until("blocked", |s| {
                s.contains(&DeviceState::Blocked {
                    reason: "not_paired".into(),
                })
            })
            .await;
        conn.close().await;
    }

    #[tokio::test]
    async fn the_other_os_taking_over_blocks_instead_of_kicking_back() {
        let (url, seen) = core(vec![
            Plan::CloseAfter(150, "the same machine came online as another OS"),
            Plan::Serve,
        ])
        .await;
        let (conn, heard) = start(opts(&url, Role::Client));
        heard
            .until("blocked", |s| {
                s.contains(&DeviceState::Blocked {
                    reason: "same_machine".into(),
                })
            })
            .await;
        tokio::time::sleep(Duration::from_millis(900)).await;
        assert_eq!(seen.lock().unwrap().connections, 1);
        conn.close().await;
    }

    #[tokio::test]
    async fn an_unreachable_core_backs_off_500_ms_doubling() {
        let port = std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let (conn, heard) = start(opts(
            &format!("ws://127.0.0.1:{port}/device/ws"),
            Role::Client,
        ));
        heard
            .until("two retries", |s| {
                s.contains(&DeviceState::Offline {
                    retry_in_ms: 1000,
                    attempt: 2,
                })
            })
            .await;
        assert!(heard
            .states
            .lock()
            .unwrap()
            .contains(&DeviceState::Offline {
                retry_in_ms: 500,
                attempt: 1
            }));
        conn.close().await;
    }

    #[tokio::test]
    async fn a_client_is_blocked_by_a_changed_server_key_and_a_phone_is_warned() {
        let other = Identity::generate();
        let pin_other = cindro_sidebar_lib::link::handshake::Pin {
            fp: cindro_sidebar_lib::identity::fingerprint_for(&other.public_key()),
            server_pk_b64: other.public_b64(),
        };
        let (url, _seen) = core(vec![Plan::Serve]).await;
        let mut o = opts(&url, Role::Client);
        o.pin = pin_other.clone();
        let (conn, heard) = start(o);
        heard
            .until("blocked", |s| {
                s.contains(&DeviceState::Blocked {
                    reason: "fp_mismatch".into(),
                })
            })
            .await;
        conn.close().await;

        let mut o = opts(&url, Role::Phone);
        o.pin = pin_other;
        let (conn, heard) = start(o);
        heard
            .until("warned", |s| {
                s.iter().any(|s| matches!(s, DeviceState::FpWarning { .. }))
            })
            .await;
        assert!(conn.launcher_grant().is_none());
        conn.close().await;
    }
}
