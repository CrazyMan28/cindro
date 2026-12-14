//! F04: the app-wide Link (ARCHITECTURE 9) without a Tauri AppHandle. An `Emitter` records
//! what the webview would hear; a local tokio-tungstenite server plays Core and can refuse the
//! key (close 1008 but keep TCP, as an older jarvisd does), go down, drop right after the first
//! ping, delay the ping or hold the upgrade.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use cindro_sidebar_lib::link::manager::{
    Emitter, Link, LinkErr, LinkOpts, LinkState, StatePayload,
};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio::net::TcpListener;
use tokio::sync::broadcast;
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;
use tokio_tungstenite::tungstenite::protocol::CloseFrame;
use tokio_tungstenite::tungstenite::Message;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Mode {
    /// Answers every request with `{"ok": true}`.
    Normal,
    /// TCP accepted and dropped before the upgrade: Core is down.
    Down,
    /// Close 1008 "unauthorized", then keep the TCP connection (older jarvisd).
    Refuse,
    /// Answers the first request, then drops the connection 10 ms later.
    DropAfterFirst,
    /// Answers after this many ms.
    SlowReplies(u64),
    /// Holds the upgrade this many ms, then behaves normally.
    HoldUpgrade(u64),
}

struct Core {
    url: String,
    mode: Arc<Mutex<Mode>>,
    upgrades: Arc<AtomicUsize>,
    live: Arc<AtomicUsize>,
    kick: broadcast::Sender<()>,
}

impl Core {
    async fn start(mode: Mode) -> Core {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = l.local_addr().unwrap();
        let mode = Arc::new(Mutex::new(mode));
        let upgrades = Arc::new(AtomicUsize::new(0));
        let live = Arc::new(AtomicUsize::new(0));
        let (kick, _) = broadcast::channel::<()>(16);
        let (m, u, lv, k) = (mode.clone(), upgrades.clone(), live.clone(), kick.clone());
        tokio::spawn(async move {
            while let Ok((s, _)) = l.accept().await {
                let mode = *m.lock().unwrap();
                let (u, lv, mut kicked) = (u.clone(), lv.clone(), k.subscribe());
                tokio::spawn(async move {
                    match mode {
                        Mode::Down => return,
                        Mode::HoldUpgrade(ms) => {
                            tokio::time::sleep(Duration::from_millis(ms)).await
                        }
                        _ => {}
                    }
                    let Ok(ws) = tokio_tungstenite::accept_async(s).await else {
                        return;
                    };
                    u.fetch_add(1, Ordering::SeqCst);
                    lv.fetch_add(1, Ordering::SeqCst);
                    let (mut tx, mut rx) = ws.split();
                    if mode == Mode::Refuse {
                        let _ = tx
                            .send(Message::Close(Some(CloseFrame {
                                code: CloseCode::Policy,
                                reason: "unauthorized".into(),
                            })))
                            .await;
                        // Never read the client's close and never end TCP.
                        let _ = kicked.recv().await;
                        lv.fetch_sub(1, Ordering::SeqCst);
                        return;
                    }
                    let mut answered = 0;
                    loop {
                        tokio::select! {
                            _ = kicked.recv() => break,
                            m = rx.next() => {
                                let Some(Ok(m)) = m else { break };
                                let Ok(text) = m.to_text() else { continue };
                                let req: Value = serde_json::from_str(text).unwrap_or(Value::Null);
                                if let Mode::SlowReplies(ms) = mode {
                                    tokio::time::sleep(Duration::from_millis(ms)).await;
                                }
                                let reply = json!({"v":1,"id":req["id"],"ok":true,"result":{"ok":true}});
                                if tx.send(Message::text(reply.to_string())).await.is_err() {
                                    break;
                                }
                                answered += 1;
                                if mode == Mode::DropAfterFirst && answered == 1 {
                                    tokio::time::sleep(Duration::from_millis(10)).await;
                                    break;
                                }
                            }
                        }
                    }
                    lv.fetch_sub(1, Ordering::SeqCst);
                });
            }
        });
        Core {
            url: format!("ws://{addr}/control/ws?token=t"),
            mode,
            upgrades,
            live,
            kick,
        }
    }
    fn set(&self, mode: Mode) {
        *self.mode.lock().unwrap() = mode;
    }
    /// Drops every open connection, as if Core restarted.
    fn drop_all(&self) {
        let _ = self.kick.send(());
    }
    fn upgrades(&self) -> usize {
        self.upgrades.load(Ordering::SeqCst)
    }
    fn live(&self) -> usize {
        self.live.load(Ordering::SeqCst)
    }
}

#[derive(Default)]
struct Rec {
    states: Mutex<Vec<(Option<String>, StatePayload)>>,
    events: Mutex<Vec<Value>>,
}

impl Emitter for Rec {
    fn state(&self, to: Option<&str>, payload: &StatePayload) {
        self.states
            .lock()
            .unwrap()
            .push((to.map(str::to_string), payload.clone()));
    }
    fn event(&self, ev: &Value) {
        self.events.lock().unwrap().push(ev.clone());
    }
}

impl Rec {
    fn global(&self) -> Vec<StatePayload> {
        self.states
            .lock()
            .unwrap()
            .iter()
            .filter(|(to, _)| to.is_none())
            .map(|(_, p)| p.clone())
            .collect()
    }
    fn last(&self) -> Option<LinkState> {
        self.global().last().map(|p| p.state)
    }
}

/// 40 ms, 80 ms, then `slow` for every later attempt.
fn opts(url: &str, slow: Duration) -> LinkOpts {
    let url = url.to_string();
    LinkOpts {
        url: Arc::new(move || Ok(url.clone())),
        delay: Arc::new(move |attempt| match attempt {
            0 => Duration::from_millis(40),
            1 => Duration::from_millis(80),
            _ => slow,
        }),
        handshake: Duration::from_secs(2),
        call_timeout: Duration::from_secs(15),
    }
}

fn link(core: &Core, slow: Duration) -> (Arc<Link>, Arc<Rec>) {
    let rec = Arc::new(Rec::default());
    let link = Link::new(rec.clone(), opts(&core.url, slow));
    (link, rec)
}

async fn until(what: &str, ms: u64, mut ok: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_millis(ms);
    while !ok() {
        assert!(Instant::now() < end, "timed out waiting for {what}");
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
}

const SLOW: Duration = Duration::from_secs(30);

#[test]
fn the_state_payload_is_what_taurilink_reads() {
    let p = StatePayload {
        state: LinkState::Offline,
        retry_in_ms: Some(1000),
        attempt: Some(1),
    };
    assert_eq!(
        serde_json::to_value(&p).unwrap(),
        json!({"state":"offline","retryInMs":1000,"attempt":1})
    );
    assert_eq!(
        serde_json::to_value(StatePayload::of(LinkState::NoToken)).unwrap(),
        json!({"state":"no_token"})
    );
    let err = serde_json::to_value(LinkErr::refused()).unwrap();
    assert_eq!(err["code"], "no_token");
    assert_eq!(err["state"], "no_token");
}

#[tokio::test]
async fn connects_only_after_the_first_ping_reply() {
    let core = Core::start(Mode::SlowReplies(150)).await;
    let (link, rec) = link(&core, SLOW);
    let l2 = link.clone();
    let task = tokio::spawn(async move { l2.connect("main").await });
    tokio::time::sleep(Duration::from_millis(80)).await;
    assert_eq!(rec.last(), Some(LinkState::Connecting));
    let got = task.await.unwrap().unwrap();
    assert_eq!(got.state, LinkState::Connected);
    assert_eq!(rec.last(), Some(LinkState::Connected));
    assert_eq!(
        link.call("anything", json!({})).await.unwrap(),
        json!({"ok":true})
    );
}

#[tokio::test]
async fn a_refused_key_is_no_token_promptly_and_never_connected() {
    let core = Core::start(Mode::Refuse).await;
    let (link, rec) = link(&core, SLOW);
    let started = Instant::now();
    let err = link.connect("main").await.unwrap_err();
    assert!(started.elapsed() < Duration::from_secs(3));
    assert_eq!(err.code, "no_token");
    assert_eq!(err.state, Some(LinkState::NoToken));
    assert_eq!(rec.last(), Some(LinkState::NoToken));
    assert!(!rec.global().iter().any(|p| p.state == LinkState::Connected));
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(core.upgrades(), 1, "a refused key is not retried");
}

#[tokio::test]
async fn a_missing_admin_key_is_no_admin_key() {
    let rec = Arc::new(Rec::default());
    let mut o = opts("ws://127.0.0.1:1/control/ws", SLOW);
    o.url = Arc::new(|| Err(LinkErr::no_key("no control key in /x")));
    let link = Link::new(rec.clone(), o);
    let err = link.connect("main").await.unwrap_err();
    assert_eq!(err.code, "no_admin_key");
    assert_eq!(err.state, Some(LinkState::NoToken));
    assert_eq!(rec.last(), Some(LinkState::NoToken));
}

#[tokio::test]
async fn a_missing_admin_key_keeps_retrying_and_connects_once_jarvisd_writes_it() {
    // First run: the app starts before jarvisd has written admin/admin_token. The loop keeps
    // reading the key on backoff instead of giving up for good.
    let core = Core::start(Mode::Normal).await;
    let rec = Arc::new(Rec::default());
    let key = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let reads = Arc::new(AtomicUsize::new(0));
    let mut o = opts(&core.url, Duration::from_millis(40));
    let (k, n, url) = (key.clone(), reads.clone(), core.url.clone());
    o.url = Arc::new(move || {
        n.fetch_add(1, Ordering::SeqCst);
        if k.load(Ordering::SeqCst) {
            Ok(url.clone())
        } else {
            Err(LinkErr::no_key("no control key in /x"))
        }
    });
    let link = Link::new(rec.clone(), o);
    let err = link.connect("main").await.unwrap_err();
    assert_eq!(err.code, "no_admin_key");
    assert_eq!(rec.last(), Some(LinkState::NoToken));
    until("several key reads", 2000, || {
        reads.load(Ordering::SeqCst) >= 3
    })
    .await;
    assert_eq!(
        rec.last(),
        Some(LinkState::NoToken),
        "still waiting for the key"
    );
    assert!(!rec.global().iter().any(|p| p.state == LinkState::Offline));
    key.store(true, Ordering::SeqCst);
    until("connected", 3000, || {
        rec.last() == Some(LinkState::Connected)
    })
    .await;
    assert_eq!(core.upgrades(), 1);
}

#[tokio::test]
async fn reconnects_with_backoff_after_a_drop() {
    let core = Core::start(Mode::Normal).await;
    let (link, rec) = link(&core, SLOW);
    link.connect("main").await.unwrap();
    core.drop_all();
    until("offline with a retry", 2000, || {
        rec.global().iter().any(|p| {
            p.state == LinkState::Offline && p.attempt == Some(1) && p.retry_in_ms == Some(40)
        })
    })
    .await;
    until("connected again", 2000, || {
        core.upgrades() == 2 && rec.last() == Some(LinkState::Connected)
    })
    .await;
    assert!(link.call("x", json!({})).await.is_ok());
}

#[tokio::test]
async fn concurrent_connects_open_one_socket() {
    let core = Core::start(Mode::HoldUpgrade(50)).await;
    let (link, _rec) = link(&core, SLOW);
    let all = futures_util::future::join_all((0..5).map(|_| {
        let l = link.clone();
        async move { l.connect("main").await }
    }))
    .await;
    assert!(all.iter().all(Result::is_ok));
    assert_eq!(core.upgrades(), 1);
}

#[tokio::test]
async fn retry_racing_the_loop_opens_one_socket() {
    let core = Core::start(Mode::Normal).await;
    let (link, rec) = link(&core, SLOW);
    link.connect("main").await.unwrap();
    core.set(Mode::HoldUpgrade(60));
    core.drop_all();
    until("offline", 2000, || rec.last() == Some(LinkState::Offline)).await;
    // The loop's 40 ms attempt and this Retry overlap during the held upgrade.
    tokio::time::sleep(Duration::from_millis(30)).await;
    link.connect("main").await.unwrap();
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(core.upgrades(), 2, "one socket per reconnect");
    assert_eq!(core.live(), 1);
}

#[tokio::test]
async fn close_during_an_in_flight_connect_leaves_no_socket_and_no_connected() {
    let core = Core::start(Mode::HoldUpgrade(150)).await;
    let (link, rec) = link(&core, SLOW);
    let l2 = link.clone();
    let task = tokio::spawn(async move { l2.connect("main").await });
    tokio::time::sleep(Duration::from_millis(50)).await;
    link.close("main").await;
    let err = task.await.unwrap().unwrap_err();
    assert_eq!(err.state, Some(LinkState::Idle));
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(rec.last(), Some(LinkState::Idle));
    assert!(!rec.global().iter().any(|p| p.state == LinkState::Connected));
    assert_eq!(
        core.live(),
        0,
        "the socket opened after close is closed again"
    );
}

#[tokio::test]
async fn close_then_connect_while_the_loop_sleeps_still_reconnects() {
    let core = Core::start(Mode::Normal).await;
    let (link, rec) = link(&core, Duration::from_millis(400));
    link.connect("main").await.unwrap();
    core.set(Mode::Down);
    core.drop_all();
    // Let the old loop fail twice and sleep on the 400 ms delay.
    until("third attempt scheduled", 3000, || {
        rec.global().iter().any(|p| p.attempt == Some(3))
    })
    .await;
    link.close("main").await;
    assert!(link.connect("main").await.is_err());
    core.set(Mode::Normal);
    until("connected in the new generation", 3000, || {
        rec.last() == Some(LinkState::Connected)
    })
    .await;
    assert!(link.call("x", json!({})).await.is_ok());
}

#[tokio::test]
async fn retry_resets_the_backoff_and_wakes_the_loop() {
    let core = Core::start(Mode::Normal).await;
    let (link, rec) = link(&core, SLOW);
    link.connect("main").await.unwrap();
    core.set(Mode::Down);
    core.drop_all();
    until("the loop is on its 30 s delay", 3000, || {
        rec.global().iter().any(|p| p.attempt == Some(3))
    })
    .await;
    // Retry while Core is still down: fails, but the loop starts over from 40 ms.
    assert!(link.connect("main").await.is_err());
    until("a fresh first retry is announced", 1000, || {
        rec.last() == Some(LinkState::Offline)
            && rec.global().last().and_then(|p| p.attempt) == Some(1)
    })
    .await;
    core.set(Mode::Normal);
    until("connected without waiting 30 s", 1500, || {
        rec.last() == Some(LinkState::Connected)
    })
    .await;
}

#[tokio::test]
async fn a_connection_that_drops_right_after_connecting_is_retried() {
    let core = Core::start(Mode::Normal).await;
    let (link, rec) = link(&core, Duration::from_millis(120));
    link.connect("main").await.unwrap();
    core.set(Mode::DropAfterFirst);
    core.drop_all();
    until("a few short-lived reconnects", 3000, || {
        core.upgrades() >= 4
    })
    .await;
    core.set(Mode::Normal);
    until("a stable connection", 3000, || {
        core.live() == 1 && rec.last() == Some(LinkState::Connected)
    })
    .await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(rec.last(), Some(LinkState::Connected));
}

#[tokio::test]
async fn windows_share_the_link_and_the_last_one_closes_it() {
    let core = Core::start(Mode::Normal).await;
    let (link, rec) = link(&core, SLOW);
    link.connect("main").await.unwrap();
    link.connect("panel").await.unwrap();
    assert_eq!(core.upgrades(), 1);
    link.close("panel").await;
    let to_panel = rec.states.lock().unwrap().last().cloned().unwrap();
    assert_eq!(
        to_panel,
        (Some("panel".into()), StatePayload::of(LinkState::Idle))
    );
    assert!(
        link.call("x", json!({})).await.is_ok(),
        "main still holds it"
    );
    link.close("main").await;
    assert_eq!(rec.last(), Some(LinkState::Idle));
    until("socket closed", 1000, || core.live() == 0).await;
    assert!(link.call("x", json!({})).await.is_err());
}

#[tokio::test]
async fn close_always_reports_idle() {
    let core = Core::start(Mode::Down).await;
    let (link, rec) = link(&core, SLOW);
    link.close("main").await;
    assert_eq!(rec.last(), Some(LinkState::Idle));
}

#[tokio::test]
async fn events_are_forwarded_only_for_the_live_generation() {
    let core = Core::start(Mode::Normal).await;
    let (link, rec) = link(&core, SLOW);
    link.connect("main").await.unwrap();
    link.close("main").await;
    assert!(rec.events.lock().unwrap().is_empty());
}
