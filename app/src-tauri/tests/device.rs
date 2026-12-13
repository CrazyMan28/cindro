//! F05 Rust device-link tests: identity, handshake and launcher grant against the shared
//! vectors (tests/vectors/handshake.json), close classification, backoff and heartbeat.

use std::path::Path;

use base64::Engine;
use cindro_sidebar_lib::identity::{self, Identity, MemoryStore, SeedStore};
use cindro_sidebar_lib::link::backoff::device_delay_ms;
use cindro_sidebar_lib::link::handshake::{
    challenge_response, classify_close, classify_handshake_error, fp_mismatch_action, pair_hello,
    reconnect_hello, verify_launcher_grant, verify_server, CloseKind, FpMismatchAction, PairInfo,
    Pin, Role, ServerProofError,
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
    for r in [
        "device revoked",
        "device stopped by a kill switch",
        "not paired",
        "bad signature",
    ] {
        assert_eq!(classify_close(r), wipe, "{r}");
    }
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
    assert_eq!(classify_handshake_error("bad_pubkey").terminal, true);
    assert_eq!(classify_handshake_error("unauthorized").terminal, false);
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
    assert_eq!(
        heartbeat::params(&["camera".to_string()], None),
        json!({"caps": ["camera"]})
    );
}
