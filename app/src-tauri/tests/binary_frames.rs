//! F12: binary frames (FEATURES X7) against the shared vectors (tests/vectors/binary-frames.json),
//! and the control connection reading them off a real WebSocket.

use std::path::Path;
use std::time::Duration;

use cindro_sidebar_lib::link::control::ControlConn;
use cindro_sidebar_lib::link::frames::{split_binary, BinaryKind, MAX_HEADER, MAX_IMAGE};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Map, Value};
use tokio::net::TcpListener;
use tokio_tungstenite::tungstenite::Message;

fn vectors() -> Value {
    let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/vectors/binary-frames.json");
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// A JPEG-looking image: ff d8 … ff d9 once it is long enough (the TS twin is testFrames.ts).
pub fn fake_jpeg(n: usize) -> Vec<u8> {
    let mut img = vec![0x11u8; n];
    if n >= 4 {
        img[0] = 0xff;
        img[1] = 0xd8;
        img[n - 2] = 0xff;
        img[n - 1] = 0xd9;
    }
    img
}

fn header_text(c: &Value) -> String {
    if let Some(t) = c["headerText"].as_str() {
        return t.to_string();
    }
    let header = c["header"].as_object().cloned().unwrap_or_default();
    let base = serde_json::to_string(&Value::Object(header.clone())).unwrap();
    let Some(to) = c["padHeaderTo"].as_u64() else {
        return base;
    };
    let fill = to as usize - base.len() - 9;
    let mut padded: Map<String, Value> = header;
    padded.insert("pad".into(), Value::String("x".repeat(fill)));
    serde_json::to_string(&Value::Object(padded)).unwrap()
}

fn case_bytes(c: &Value) -> Vec<u8> {
    if let Some(hex) = c["hex"].as_str() {
        return (0..hex.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap())
            .collect();
    }
    let head = header_text(c).into_bytes();
    let len = c["headerLen"]
        .as_u64()
        .map_or(head.len() as u32, |n| n as u32);
    let mut out = len.to_be_bytes().to_vec();
    out.extend_from_slice(&head);
    out.extend(fake_jpeg(c["imageLen"].as_u64().unwrap_or(0) as usize));
    out
}

#[test]
fn limits_are_4096_and_2_mib() {
    assert_eq!((MAX_HEADER, MAX_IMAGE), (4096, 2 * 1024 * 1024));
}

#[test]
fn binary_frames_match_the_shared_vectors() {
    let v = vectors();
    let mut named = std::collections::BTreeSet::new();
    for c in v["cases"].as_array().unwrap() {
        let name = c["name"].as_str().unwrap();
        if let Some(to) = c["padHeaderTo"].as_u64() {
            assert_eq!(header_text(c).len() as u64, to, "{name}: padding");
        }
        let got = match split_binary(&case_bytes(c)) {
            Ok(f) => {
                let mut o = json!({"ok": true, "image_len": f.image.len()});
                match f.kind {
                    BinaryKind::Desktop { watch_id, desk_id } => {
                        o["t"] = json!("desktop.frame");
                        o["watch_id"] = json!(watch_id);
                        o["desk_id"] = json!(desk_id);
                    }
                    BinaryKind::Mirror { session_id } => {
                        o["t"] = json!("mirror.frame");
                        o["session_id"] = json!(session_id);
                    }
                }
                o
            }
            Err(e) => {
                named.insert(e.as_str().to_string());
                json!({"ok": false, "error": e.as_str()})
            }
        };
        assert_eq!(got, c["want"], "case {name}");
    }
    let all: std::collections::BTreeSet<String> = v["errors"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e.as_str().unwrap().to_string())
        .collect();
    assert_eq!(named, all, "every vector error is one split_binary gives");
}

fn frame(header: Value, image: &[u8]) -> Vec<u8> {
    let mut h = header;
    h["len"] = json!(image.len());
    let head = serde_json::to_vec(&h).unwrap();
    let mut out = (head.len() as u32).to_be_bytes().to_vec();
    out.extend_from_slice(&head);
    out.extend_from_slice(image);
    out
}

/// Sends a good frame, a bad one, then another good one as soon as a client connects.
async fn frame_server() -> String {
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async move {
        while let Ok((s, _)) = l.accept().await {
            tokio::spawn(async move {
                let mut ws = tokio_tungstenite::accept_async(s).await.unwrap();
                let good = frame(
                    json!({"t":"desktop.frame","watch_id":"w1","desk_id":"d1"}),
                    &fake_jpeg(64),
                );
                for m in [good.clone(), vec![0, 0, 0, 0, 1], good] {
                    ws.send(Message::binary(m)).await.ok();
                }
                while let Some(Ok(_)) = ws.next().await {}
            });
        }
    });
    format!("ws://{addr}/control/ws?token=t")
}

#[tokio::test]
async fn the_control_connection_hands_on_good_frames_and_counts_bad_ones() {
    let url = frame_server().await;
    let (conn, _events) = ControlConn::connect(&url).await.unwrap();
    let mut frames = conn.frames().expect("the first caller takes the frames");
    assert!(conn.frames().is_none(), "only one reader");
    let mut got = Vec::new();
    while got.len() < 2 {
        let f = tokio::time::timeout(Duration::from_secs(2), frames.recv())
            .await
            .expect("a frame in time")
            .expect("open");
        got.push(f);
    }
    for f in &got {
        let s = split_binary(f).unwrap();
        assert_eq!(s.image.len(), 64);
    }
    assert_eq!(conn.dropped_frames(), 1);
}

/// Sends `n` good frames (watch_id f0, f1, …) as soon as a client connects.
async fn burst_server(n: usize) -> String {
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async move {
        while let Ok((s, _)) = l.accept().await {
            tokio::spawn(async move {
                let mut ws = tokio_tungstenite::accept_async(s).await.unwrap();
                for i in 0..n {
                    let f = frame(
                        json!({"t":"desktop.frame","watch_id":format!("f{i}"),"desk_id":"d1"}),
                        &fake_jpeg(64),
                    );
                    ws.send(Message::binary(f)).await.ok();
                }
                while let Some(Ok(_)) = ws.next().await {}
            });
        }
    });
    format!("ws://{addr}/control/ws?token=t")
}

/// A newer frame replaces an older one on screen, so a reader that falls behind loses the
/// oldest frames (counted), never the newest.
#[tokio::test]
async fn a_slow_reader_loses_the_oldest_frames_not_the_newest() {
    let url = burst_server(10).await;
    let (conn, _events) = ControlConn::connect(&url).await.unwrap();
    let end = std::time::Instant::now() + Duration::from_secs(3);
    while conn.dropped_frames() < 6 {
        assert!(std::time::Instant::now() < end, "all ten frames arrive");
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    let mut frames = conn.frames().unwrap();
    let mut got = Vec::new();
    while got.len() < 4 {
        let f = tokio::time::timeout(Duration::from_secs(2), frames.recv())
            .await
            .expect("a frame in time")
            .expect("open");
        match split_binary(&f).unwrap().kind {
            BinaryKind::Desktop { watch_id, .. } => got.push(watch_id),
            k => panic!("unexpected {k:?}"),
        }
    }
    assert_eq!(got, vec!["f6", "f7", "f8", "f9"]);
    assert_eq!(conn.dropped_frames(), 6);
    conn.close().await;
    let next = tokio::time::timeout(Duration::from_secs(2), frames.recv())
        .await
        .expect("the reader ends with the connection");
    assert_eq!(next, None);
}
