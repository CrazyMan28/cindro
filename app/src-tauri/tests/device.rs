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
        kind: "desktop".into(),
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
        json!({"hello":true,"device_pubkey":v["device"]["pubkey_b64"],"name":"Laptop","pair_code":"123456","kind":"desktop","platform":"linux","machine_id":"m1"})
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
    pub async fn reconnect(mut ws: fake::Ws, v: Value, edit: impl FnOnce(&mut Value)) {
        let k = key(&v);
        let hello = fake::recv(&mut ws).await;
        let nonce = unb64(hello["client_nonce"].as_str().unwrap());
        let challenge = unb64(v["challenge_b64"].as_str().unwrap());
        let proof = k.sign(&[b"cindro-server-auth-v1".as_slice(), &nonce, &challenge].concat());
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
