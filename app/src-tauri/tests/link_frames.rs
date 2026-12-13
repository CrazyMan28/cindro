//! F12: the link routes each desktop.frame to the window whose desktop.watch got its watch_id;
//! mirror.frame goes to every window. Watches end with unwatch, the window's close, or the socket.

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use cindro_sidebar_lib::link::manager::{Emitter, Link, LinkOpts, StatePayload};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio::net::TcpListener;
use tokio_tungstenite::tungstenite::Message;

fn frame(header: Value, n: usize) -> Vec<u8> {
    let mut h = header;
    h["len"] = json!(n);
    let head = serde_json::to_vec(&h).unwrap();
    let mut out = (head.len() as u32).to_be_bytes().to_vec();
    out.extend_from_slice(&head);
    let mut img = vec![0x22u8; n];
    img[0] = 0xff;
    img[1] = 0xd8;
    out.extend(img);
    out
}

/// `desktop.watch` answers w1, w2, …; `desktop.unwatch` answers removed; `test.push {watch_id?,
/// session_id?}` sends that frame back on the same socket.
async fn core() -> String {
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async move {
        while let Ok((s, _)) = l.accept().await {
            tokio::spawn(async move {
                let ws = tokio_tungstenite::accept_async(s).await.unwrap();
                let (mut tx, mut rx) = ws.split();
                let mut n = 0;
                while let Some(Ok(m)) = rx.next().await {
                    let Ok(text) = m.to_text() else { continue };
                    let req: Value = serde_json::from_str(text).unwrap_or(Value::Null);
                    let p = &req["params"];
                    let result = match req["method"].as_str().unwrap_or("") {
                        "desktop.watch" => {
                            n += 1;
                            json!({"watch_id": format!("w{n}"), "desk_id": "d", "up": true})
                        }
                        "desktop.unwatch" => json!({"removed": true}),
                        "test.push" => {
                            let bytes = match p["session_id"].as_str() {
                                Some(sid) => {
                                    frame(json!({"t":"mirror.frame","session_id":sid,"ts":1}), 8)
                                }
                                None => frame(
                                    json!({"t":"desktop.frame","watch_id":p["watch_id"],"desk_id":"d"}),
                                    8,
                                ),
                            };
                            tx.send(Message::binary(bytes)).await.ok();
                            json!({"ok": true})
                        }
                        _ => json!({}),
                    };
                    let reply = json!({"v":1,"id":req["id"],"ok":true,"result":result});
                    if tx.send(Message::text(reply.to_string())).await.is_err() {
                        break;
                    }
                }
            });
        }
    });
    format!("ws://{addr}/control/ws?token=t")
}

#[derive(Default)]
struct Rec {
    frames: Mutex<Vec<(Option<String>, Vec<u8>)>>,
}

impl Emitter for Rec {
    fn state(&self, _to: Option<&str>, _payload: &StatePayload) {}
    fn event(&self, _ev: &Value) {}
    fn frame(&self, to: Option<&str>, bytes: &[u8]) {
        self.frames
            .lock()
            .unwrap()
            .push((to.map(str::to_string), bytes.to_vec()));
    }
}

impl Rec {
    fn targets(&self) -> Vec<Option<String>> {
        self.frames
            .lock()
            .unwrap()
            .iter()
            .map(|(t, _)| t.clone())
            .collect()
    }
}

fn opts(url: &str) -> LinkOpts {
    let url = url.to_string();
    LinkOpts {
        url: Arc::new(move || Ok(url.clone())),
        delay: Arc::new(|_| Duration::from_millis(40)),
        handshake: Duration::from_secs(2),
        call_timeout: Duration::from_secs(5),
    }
}

async fn until(what: &str, mut ok: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(3);
    while !ok() {
        assert!(Instant::now() < end, "timed out waiting for {what}");
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
}

#[tokio::test]
async fn desktop_frames_go_to_the_window_that_watched_and_mirror_frames_to_all() {
    let url = core().await;
    let rec = Arc::new(Rec::default());
    let link = Link::new(rec.clone(), opts(&url));
    link.connect("main").await.unwrap();
    link.connect("popout").await.unwrap();

    let w1 = link
        .call_from("main", "desktop.watch", json!({"session_id":"s1"}))
        .await
        .unwrap();
    let w2 = link
        .call_from("popout", "desktop.watch", json!({"session_id":"s1"}))
        .await
        .unwrap();
    assert_eq!(
        (w1["watch_id"].as_str(), w2["watch_id"].as_str()),
        (Some("w1"), Some("w2"))
    );

    link.call("test.push", json!({"watch_id":"w1"}))
        .await
        .unwrap();
    link.call("test.push", json!({"watch_id":"w2"}))
        .await
        .unwrap();
    link.call("test.push", json!({"watch_id":"nobody"}))
        .await
        .unwrap();
    link.call("test.push", json!({"session_id":"s1"}))
        .await
        .unwrap();
    until("three frames", || rec.targets().len() == 3).await;
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(
        rec.targets(),
        vec![Some("main".into()), Some("popout".into()), None],
        "an unknown watch_id goes nowhere"
    );

    // Unwatch forgets the owner; so does the window's close.
    link.call_from("main", "desktop.unwatch", json!({"watch_id":"w1"}))
        .await
        .unwrap();
    link.close("popout").await;
    link.call("test.push", json!({"watch_id":"w1"}))
        .await
        .unwrap();
    link.call("test.push", json!({"watch_id":"w2"}))
        .await
        .unwrap();
    link.call("test.push", json!({"session_id":"s1"}))
        .await
        .unwrap();
    until("the mirror frame", || rec.targets().len() == 4).await;
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(rec.targets().len(), 4);
    assert_eq!(rec.targets()[3], None);
    // The bytes are passed on unchanged.
    let (_, bytes) = rec.frames.lock().unwrap()[0].clone();
    assert_eq!(
        bytes,
        frame(
            json!({"t":"desktop.frame","watch_id":"w1","desk_id":"d"}),
            8
        )
    );
    link.close("main").await;
}
