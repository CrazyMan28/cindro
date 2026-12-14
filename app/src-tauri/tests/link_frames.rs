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

/// `desktop.watch` answers w1, w2, … per connection (after 300 ms when `slow`);
/// `desktop.unwatch` answers removed; `test.push {watch_id?, session_id?}` sends that frame back
/// on the same socket; `test.drop` cuts the connection.
async fn core() -> String {
    core_with_log().await.0
}

/// Every request Core got, as `method watch_id?` lines.
type Log = Arc<Mutex<Vec<String>>>;

async fn core_with_log() -> (String, Log) {
    let log: Log = Arc::default();
    let seen = log.clone();
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async move {
        while let Ok((s, _)) = l.accept().await {
            let seen = seen.clone();
            tokio::spawn(async move {
                let ws = tokio_tungstenite::accept_async(s).await.unwrap();
                let (mut tx, mut rx) = ws.split();
                let mut n = 0;
                while let Some(Ok(m)) = rx.next().await {
                    let Ok(text) = m.to_text() else { continue };
                    let req: Value = serde_json::from_str(text).unwrap_or(Value::Null);
                    let p = &req["params"];
                    let method = req["method"].as_str().unwrap_or("");
                    seen.lock().unwrap().push(
                        format!("{method} {}", p["watch_id"].as_str().unwrap_or(""))
                            .trim_end()
                            .to_string(),
                    );
                    let result = match method {
                        "desktop.watch" => {
                            n += 1;
                            if p["slow"] == json!(true) {
                                tokio::time::sleep(Duration::from_millis(300)).await;
                            }
                            json!({"watch_id": format!("w{n}"), "desk_id": "d", "up": true})
                        }
                        "desktop.unwatch" => json!({"removed": true}),
                        // Cuts this connection, as a Core restart would.
                        "test.drop" => break,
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
    (format!("ws://{addr}/control/ws?token=t"), log)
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

fn unwatched(log: &Log) -> Vec<String> {
    log.lock()
        .unwrap()
        .iter()
        .filter(|l| l.starts_with("desktop.unwatch"))
        .cloned()
        .collect()
}

/// A window that closes while others keep the socket has its watches let go at Core: the socket
/// stays open, so Core would keep capturing for them.
#[tokio::test]
async fn a_closing_window_unwatches_its_watches_while_others_keep_the_socket() {
    let (url, log) = core_with_log().await;
    let rec = Arc::new(Rec::default());
    let link = Link::new(rec.clone(), opts(&url));
    link.connect("main").await.unwrap();
    link.connect("popout").await.unwrap();
    link.call_from("main", "desktop.watch", json!({"session_id":"s1"}))
        .await
        .unwrap();
    link.call_from("popout", "desktop.watch", json!({"session_id":"s1"}))
        .await
        .unwrap();
    link.call_from("popout", "desktop.watch", json!({"bot_id":"b"}))
        .await
        .unwrap();
    link.close("popout").await;
    until("popout's two watches unwatched", || {
        unwatched(&log).len() == 2
    })
    .await;
    let mut got = unwatched(&log);
    got.sort();
    assert_eq!(got, vec!["desktop.unwatch w2", "desktop.unwatch w3"]);
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(unwatched(&log).len(), 2, "main's watch is kept");
    // The last window's close closes the socket; Core forgets its watches with it.
    link.close("main").await;
}

/// A watch Core answers after its window closed is let go, not handed to nobody.
#[tokio::test]
async fn a_watch_answered_after_its_window_closed_is_unwatched() {
    let (url, log) = core_with_log().await;
    let rec = Arc::new(Rec::default());
    let link = Link::new(rec.clone(), opts(&url));
    link.connect("main").await.unwrap();
    link.connect("popout").await.unwrap();
    let l2 = link.clone();
    let late = tokio::spawn(async move {
        l2.call_from(
            "popout",
            "desktop.watch",
            json!({"session_id":"s1","slow":true}),
        )
        .await
    });
    tokio::time::sleep(Duration::from_millis(100)).await;
    link.close("popout").await;
    let w = late.await.unwrap().unwrap();
    assert_eq!(w["watch_id"], "w1");
    until("the late watch unwatched", || {
        unwatched(&log) == vec!["desktop.unwatch w1".to_string()]
    })
    .await;
    link.call("test.push", json!({"watch_id":"w1"}))
        .await
        .unwrap();
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert!(rec.targets().is_empty(), "nobody owns w1");
    link.close("main").await;
}

/// A window can only unwatch its own watches; the owner is forgotten even when the unwatch fails.
#[tokio::test]
async fn a_window_cannot_unwatch_another_windows_watch() {
    let (url, log) = core_with_log().await;
    let rec = Arc::new(Rec::default());
    let link = Link::new(rec.clone(), opts(&url));
    link.connect("main").await.unwrap();
    link.connect("popout").await.unwrap();
    link.call_from("main", "desktop.watch", json!({"session_id":"s1"}))
        .await
        .unwrap();
    let r = link
        .call_from("popout", "desktop.unwatch", json!({"watch_id":"w1"}))
        .await
        .unwrap();
    assert_eq!(r, json!({"removed": false}));
    assert!(unwatched(&log).is_empty(), "Core never heard it");
    link.call("test.push", json!({"watch_id":"w1"}))
        .await
        .unwrap();
    until("main still gets w1", || {
        rec.targets() == vec![Some("main".into())]
    })
    .await;
    link.close("main").await;
    link.close("popout").await;
}

/// Whether a window still holds the link (the app closes a destroyed window's share with it).
#[tokio::test]
async fn holds_says_which_windows_hold_the_link() {
    let url = core().await;
    let link = Link::new(Arc::new(Rec::default()), opts(&url));
    link.connect("main").await.unwrap();
    assert!(link.holds("main"));
    assert!(!link.holds("popout"));
    link.close("main").await;
    assert!(!link.holds("main"));
}

/// Core's watches belong to the socket: after a reconnect the old owners are forgotten, so a
/// new socket's w1 is not sent to the window that owned the old w1.
#[tokio::test]
async fn owners_are_forgotten_on_a_new_connection() {
    let url = core().await;
    let rec = Arc::new(Rec::default());
    let link = Link::new(rec.clone(), opts(&url));
    link.connect("main").await.unwrap();
    link.call_from("main", "desktop.watch", json!({"session_id":"s1"}))
        .await
        .unwrap();
    let _ = link.call("test.drop", json!({})).await;
    let end = Instant::now() + Duration::from_secs(3);
    while link.call("ping", json!({})).await.is_err() {
        assert!(Instant::now() < end, "the link reconnects");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    link.call("test.push", json!({"watch_id":"w1"}))
        .await
        .unwrap();
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert!(rec.targets().is_empty(), "the old owner is gone");
    link.close("main").await;
}
