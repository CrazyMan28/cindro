//! F06: the app-wide Link's outbox and resume (ARCHITECTURE 4.4) against a local server that
//! plays Core and records every request: on connect it subscribes, catches up, then flushes;
//! windows share one subscription union; seen events are dropped; secure sends never queue.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use cindro_sidebar_lib::link::manager::{
    Emitter, Link, LinkOpts, LinkState, SendStatus, StatePayload,
};
use cindro_sidebar_lib::link::outbox::{Outbox, OutboxItem, OutboxMessage};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio::net::TcpListener;
use tokio::sync::{broadcast, mpsc};
use tokio_tungstenite::tungstenite::Message;

type Answer = Arc<dyn Fn(&str, &Value) -> Value + Send + Sync>;

/// Plays Core: answers by method (overridable), records requests, can push frames and drop.
struct Core {
    url: String,
    seen: Arc<Mutex<Vec<(String, Value)>>>,
    answer: Arc<Mutex<Answer>>,
    push: broadcast::Sender<Value>,
    kick: broadcast::Sender<()>,
}

fn default_answer() -> Answer {
    Arc::new(|method, params| match method {
        "ping" => json!({"pong": true}),
        "session.subscribe" => json!({"subscribed": params["session_ids"]}),
        "events.since" => json!({"events": [], "has_more": false, "last_gseq": 0}),
        "session.send" => json!({"accepted": true}),
        _ => json!({"ok": true}),
    })
}

impl Core {
    async fn start() -> Core {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = l.local_addr().unwrap();
        let seen = Arc::new(Mutex::new(vec![]));
        let answer = Arc::new(Mutex::new(default_answer()));
        let (push, _) = broadcast::channel::<Value>(64);
        let (kick, _) = broadcast::channel::<()>(8);
        let (s2, a2, p2, k2) = (seen.clone(), answer.clone(), push.clone(), kick.clone());
        tokio::spawn(async move {
            while let Ok((sock, _)) = l.accept().await {
                let (seen, answer) = (s2.clone(), a2.clone());
                let (mut pushed, mut kicked) = (p2.subscribe(), k2.subscribe());
                tokio::spawn(async move {
                    let Ok(ws) = tokio_tungstenite::accept_async(sock).await else {
                        return;
                    };
                    let (mut tx, mut rx) = ws.split();
                    loop {
                        tokio::select! {
                            _ = kicked.recv() => break,
                            Ok(frame) = pushed.recv() => {
                                if tx.send(Message::text(frame.to_string())).await.is_err() { break; }
                            }
                            m = rx.next() => {
                                let Some(Ok(m)) = m else { break };
                                let Ok(text) = m.to_text() else { continue };
                                let req: Value = serde_json::from_str(text).unwrap_or(Value::Null);
                                let method = req["method"].as_str().unwrap_or("").to_string();
                                seen.lock().unwrap().push((method.clone(), req["params"].clone()));
                                let f = answer.lock().unwrap().clone();
                                let a = f(&method, &req["params"]);
                                // `{"__drop": true}`: the socket dies before Core answers.
                                if a.get("__drop").is_some() { break; }
                                // `{"__silent": true}`: Core never answers this request.
                                if a.get("__silent").is_some() { continue; }
                                // `{"__before": [frames], "result": r}`: frames Core sends before
                                // its reply (a subscribe's replay).
                                let a = match a.get("__before").and_then(Value::as_array) {
                                    Some(before) => {
                                        let mut gone = false;
                                        for f in before {
                                            if tx.send(Message::text(f.to_string())).await.is_err() { gone = true; break; }
                                        }
                                        if gone { break; }
                                        a["result"].clone()
                                    }
                                    None => a,
                                };
                                let reply = match a.get("error") {
                                    Some(e) => json!({"v":1,"id":req["id"],"ok":false,"error":e}),
                                    None => json!({"v":1,"id":req["id"],"ok":true,"result":a}),
                                };
                                if tx.send(Message::text(reply.to_string())).await.is_err() { break; }
                            }
                        }
                    }
                });
            }
        });
        Core {
            url: format!("ws://{addr}/control/ws?token=t"),
            seen,
            answer,
            push,
            kick,
        }
    }
    fn methods(&self) -> Vec<String> {
        self.seen
            .lock()
            .unwrap()
            .iter()
            .map(|(m, _)| m.clone())
            .collect()
    }
    fn params(&self, method: &str) -> Vec<Value> {
        self.seen
            .lock()
            .unwrap()
            .iter()
            .filter(|(m, _)| m == method)
            .map(|(_, p)| p.clone())
            .collect()
    }
    fn answer(&self, f: impl Fn(&str, &Value) -> Value + Send + Sync + 'static) {
        *self.answer.lock().unwrap() = Arc::new(f);
    }
    fn push(&self, frame: Value) {
        let _ = self.push.send(frame);
    }
    fn drop_all(&self) {
        let _ = self.kick.send(());
    }
}

#[derive(Default)]
struct Rec {
    events: Mutex<Vec<Value>>,
    outbox: Mutex<Vec<usize>>,
    states: Mutex<Vec<(Option<String>, LinkState)>>,
    /// What happened, in order, across the emitter and the test's Core.
    order: Arc<Mutex<Vec<String>>>,
}

impl Emitter for Rec {
    fn state(&self, to: Option<&str>, p: &StatePayload) {
        self.states
            .lock()
            .unwrap()
            .push((to.map(str::to_string), p.state));
    }
    fn event(&self, ev: &Value) {
        // A slow window: the pump is still busy with this connection's events.
        if ev["data"]["slow"] == true {
            std::thread::sleep(Duration::from_millis(150));
        }
        if ev["event"] == "session.replayed" {
            self.order.lock().unwrap().push("replayed".into());
        }
        self.events.lock().unwrap().push(ev.clone());
    }
    fn outbox(&self, items: &[OutboxItem]) {
        self.outbox.lock().unwrap().push(items.len());
    }
}

fn opts(url: &str) -> LinkOpts {
    let url = url.to_string();
    LinkOpts {
        url: Arc::new(move || Ok(url.clone())),
        delay: Arc::new(|_| Duration::from_millis(30)),
        handshake: Duration::from_secs(2),
        call_timeout: Duration::from_secs(15),
    }
}

fn msg(text: &str) -> OutboxMessage {
    OutboxMessage {
        session_id: "s1".into(),
        text: text.into(),
        images: None,
        client_message_id: None,
    }
}

async fn until(what: &str, ms: u64, mut ok: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_millis(ms);
    while !ok() {
        assert!(Instant::now() < end, "timed out waiting for {what}");
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
}

fn resume_methods(core: &Core) -> Vec<String> {
    core.methods()
        .into_iter()
        .filter(|m| ["session.subscribe", "events.since", "session.send"].contains(&m.as_str()))
        .collect()
}

#[tokio::test]
async fn on_connect_it_subscribes_catches_up_then_flushes_in_order() {
    let core = Core::start().await;
    let rec = Arc::new(Rec::default());
    let link = Link::with_outbox(rec.clone(), opts(&core.url), Outbox::in_memory());
    for t in ["one", "two"] {
        assert_eq!(
            link.send(msg(t), false).await.unwrap().status,
            SendStatus::Queued
        );
    }
    assert_eq!(link.outbox_items().len(), 2);
    link.connect("main").await.unwrap();
    until("the flush", 3000, || link.outbox_items().is_empty()).await;
    assert_eq!(core.methods()[0], "ping");
    assert_eq!(
        resume_methods(&core),
        [
            "session.subscribe",
            "events.since",
            "session.send",
            "session.send"
        ]
    );
    assert_eq!(
        core.params("session.subscribe")[0],
        json!({"session_ids": [], "mode": "replace", "since_seq": {}})
    );
    assert_eq!(
        core.params("events.since")[0],
        json!({"gseq": 0, "limit": 1})
    );
    let sent = core.params("session.send");
    assert_eq!(
        sent.iter().map(|p| p["text"].clone()).collect::<Vec<_>>(),
        [json!("one"), json!("two")]
    );
    for p in &sent {
        assert!(
            p["request_id"].is_string()
                && p["client_message_id"].is_string()
                && p["time_zone"].is_string()
        );
    }
    assert_eq!(rec.outbox.lock().unwrap().last(), Some(&0));
}

#[tokio::test]
async fn windows_share_one_subscription_union() {
    let core = Core::start().await;
    let link = Link::with_outbox(
        Arc::new(Rec::default()),
        opts(&core.url),
        Outbox::in_memory(),
    );
    link.connect("main").await.unwrap();
    until("the first subscribe", 3000, || {
        core.params("session.subscribe").len() == 1
    })
    .await;
    link.watch("main", vec!["b".into(), "a".into()], BTreeMap::new())
        .await;
    link.watch("popout", vec!["a".into(), "c".into()], BTreeMap::new())
        .await;
    until("the union", 3000, || {
        core.params("session.subscribe")
            .last()
            .map(|p| p["session_ids"].clone())
            == Some(json!(["a", "b", "c"]))
    })
    .await;
    link.close("main").await;
    until("main's share dropped", 3000, || {
        core.params("session.subscribe")
            .last()
            .map(|p| p["session_ids"].clone())
            == Some(json!(["a", "c"]))
    })
    .await;
}

#[tokio::test]
async fn seen_events_are_dropped_and_the_cursor_resumes_after_a_drop() {
    let core = Core::start().await;
    let rec = Arc::new(Rec::default());
    let link = Link::with_outbox(rec.clone(), opts(&core.url), Outbox::in_memory());
    link.watch("main", vec!["s".into()], BTreeMap::new()).await;
    link.connect("main").await.unwrap();
    until("the first subscribe", 3000, || {
        core.params("session.subscribe").len() == 1
    })
    .await;
    for seq in [1, 2, 2, 1, 3] {
        core.push(json!({"v":1,"event":"session.event","data":{"session_id":"s","seq":seq,"ev":{"kind":"message"}}}));
    }
    let seqs = || -> Vec<Value> {
        rec.events
            .lock()
            .unwrap()
            .iter()
            .filter(|e| e["event"] == "session.event")
            .map(|e| e["data"]["seq"].clone())
            .collect()
    };
    until("three new events", 3000, || seqs().len() >= 3).await;
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(seqs(), [json!(1), json!(2), json!(3)]);
    core.drop_all();
    until("the resubscribe", 5000, || {
        core.params("session.subscribe").len() == 2
    })
    .await;
    assert_eq!(
        core.params("session.subscribe")[1],
        json!({"session_ids": ["s"], "mode": "replace", "since_seq": {"s": 3}})
    );
}

#[tokio::test]
async fn send_while_connected_goes_at_once() {
    let core = Core::start().await;
    let link = Link::with_outbox(
        Arc::new(Rec::default()),
        opts(&core.url),
        Outbox::in_memory(),
    );
    link.connect("main").await.unwrap();
    let out = link.send(msg("now"), false).await.unwrap();
    assert_eq!(out.status, SendStatus::Sent);
    let p = &core.params("session.send")[0];
    assert_eq!(p["request_id"], json!(out.request_id));
    // Core's device channel honours client_message_id only when it equals request_id.
    assert_eq!(p["client_message_id"], json!(out.request_id));
    assert!(link.outbox_items().is_empty());
    let bubble = "0190a5b2-7c3d-7e4f-8a1b-2c3d4e5f6a7b";
    let mine = link
        .send(
            OutboxMessage {
                client_message_id: Some(bubble.into()),
                ..msg("mine")
            },
            false,
        )
        .await
        .unwrap();
    assert_eq!(mine.request_id, bubble);
    let p = &core.params("session.send")[1];
    assert_eq!(
        (&p["request_id"], &p["client_message_id"]),
        (&json!(bubble), &json!(bubble))
    );
}

#[tokio::test]
async fn a_secure_send_carries_the_time_zone_and_its_request_id_as_client_message_id() {
    let core = Core::start().await;
    let link = Link::with_outbox(
        Arc::new(Rec::default()),
        opts(&core.url),
        Outbox::in_memory(),
    );
    link.set_time_zone("Europe/Berlin");
    link.connect("main").await.unwrap();
    let out = link.send(msg("secret"), true).await.unwrap();
    let p = &core.params("session.send")[0];
    assert_eq!(p["time_zone"], "Europe/Berlin");
    assert_eq!(p["request_id"], json!(out.request_id));
    assert_eq!(p["client_message_id"], json!(out.request_id));
    assert!(link.outbox_items().is_empty());
}

#[tokio::test]
async fn a_secure_send_is_never_queued() {
    let core = Core::start().await;
    let link = Link::with_outbox(
        Arc::new(Rec::default()),
        opts(&core.url),
        Outbox::in_memory(),
    );
    let err = link.send(msg("secret"), true).await.unwrap_err();
    assert_eq!(err.code, "offline_secure");
    assert!(link.outbox_items().is_empty());
    link.connect("main").await.unwrap();
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert!(core.params("session.send").is_empty());
}

#[tokio::test]
async fn a_refused_send_waits_as_failed_and_retry_resends_the_same_request_id() {
    let core = Core::start().await;
    let link = Link::with_outbox(
        Arc::new(Rec::default()),
        opts(&core.url),
        Outbox::in_memory(),
    );
    link.connect("main").await.unwrap();
    core.answer(|m, p| match m {
        "session.send" => json!({"error": {"code": "no_session", "message": "gone"}}),
        _ => default_answer()(m, p),
    });
    let err = link.send(msg("lost"), false).await.unwrap_err();
    assert_eq!(err.code, "no_session");
    let items = link.outbox_items();
    assert_eq!(items[0].failed.as_ref().unwrap().code, "no_session");
    core.answer(|m, p| default_answer()(m, p));
    link.outbox_retry(&items[0].request_id).await.unwrap();
    until("the resend", 3000, || link.outbox_items().is_empty()).await;
    let ids: Vec<Value> = core
        .params("session.send")
        .iter()
        .map(|p| p["request_id"].clone())
        .collect();
    assert_eq!(
        ids,
        [json!(items[0].request_id), json!(items[0].request_id)]
    );
    link.send(msg("drop me"), false).await.ok();
    core.answer(|m, p| match m {
        "session.send" => json!({"error": {"code": "forbidden", "message": "no"}}),
        _ => default_answer()(m, p),
    });
    let _ = link.send(msg("refused"), false).await;
    let rid = link.outbox_items().last().unwrap().request_id.clone();
    assert!(link.outbox_discard(&rid));
    assert!(link.outbox_items().iter().all(|i| i.request_id != rid));
}

#[tokio::test]
async fn the_outbox_file_outlives_the_link() {
    let dir = std::env::temp_dir().join(format!("cindro-link-outbox-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("outbox.json");
    let _ = std::fs::remove_file(&path);
    let core = Core::start().await;
    let first = Link::with_outbox(
        Arc::new(Rec::default()),
        opts(&core.url),
        Outbox::open(&path),
    );
    let queued = first.send(msg("kept"), false).await.unwrap();
    drop(first);
    let (tx, mut rx) = mpsc::unbounded_channel::<()>();
    drop(tx);
    let _ = rx.recv().await;
    let second = Link::with_outbox(
        Arc::new(Rec::default()),
        opts(&core.url),
        Outbox::open(&path),
    );
    assert_eq!(second.outbox_items().len(), 1);
    second.connect("main").await.unwrap();
    until("the flush", 3000, || second.outbox_items().is_empty()).await;
    assert_eq!(
        core.params("session.send")[0]["request_id"],
        json!(queued.request_id)
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn watches_in_one_tick_coalesce_into_one_subscribe_of_the_union() {
    let core = Core::start().await;
    let link = Link::with_outbox(
        Arc::new(Rec::default()),
        opts(&core.url),
        Outbox::in_memory(),
    );
    link.connect("main").await.unwrap();
    until("the first subscribe", 3000, || {
        core.params("session.subscribe").len() == 1
    })
    .await;
    link.watch("main", vec!["a".into()], BTreeMap::new()).await;
    link.watch("popout", vec!["b".into()], BTreeMap::new())
        .await;
    until("the union", 3000, || {
        core.params("session.subscribe").len() >= 2
    })
    .await;
    tokio::time::sleep(Duration::from_millis(150)).await;
    let subs = core.params("session.subscribe");
    assert_eq!(subs.len(), 2, "{subs:?}");
    assert_eq!(subs[1]["session_ids"], json!(["a", "b"]));
}

/// S04: a chat's page reached seq 3, then it watches the same session again with what it
/// holds. The union is unchanged and the cursor already passed 3 (5 came live), but Core must
/// still be asked to replay after 3, and the replayed 4 must reach the window.
#[tokio::test]
async fn a_watch_with_what_it_holds_is_replayed_from_there_even_with_the_union_unchanged() {
    let core = Core::start().await;
    let rec = Arc::new(Rec::default());
    let link = Link::with_outbox(rec.clone(), opts(&core.url), Outbox::in_memory());
    link.watch("main", vec!["s".into()], BTreeMap::new()).await;
    core.answer(|m, p| match m {
        "session.subscribe" if p["since_seq"]["s"] == json!(3) => json!({"__before": [
            {"v":1,"event":"session.event","data":{"session_id":"s","seq":4,"ev":{"kind":"message"}}},
            {"v":1,"event":"session.event","data":{"session_id":"s","seq":5,"ev":{"kind":"message"}}},
            {"v":1,"event":"session.replayed","data":{"session_id":"s","last_seq":5}},
        ], "result": {"subscribed": p["session_ids"]}}),
        _ => default_answer()(m, p),
    });
    link.connect("main").await.unwrap();
    until("the first subscribe", 3000, || {
        core.params("session.subscribe").len() == 1
    })
    .await;
    let seqs = || -> Vec<i64> {
        rec.events
            .lock()
            .unwrap()
            .iter()
            .filter(|e| e["event"] == "session.event")
            .filter_map(|e| e["data"]["seq"].as_i64())
            .collect()
    };
    core.push(json!({"v":1,"event":"session.event","data":{"session_id":"s","seq":5,"ev":{"kind":"message"}}}));
    until("the live event", 3000, || seqs() == [5]).await;
    link.watch("main", vec!["s".into()], BTreeMap::from([("s".into(), 3)]))
        .await;
    until("the replay", 3000, || seqs().contains(&4)).await;
    assert_eq!(
        core.params("session.subscribe")[1]["since_seq"],
        json!({"s": 3})
    );
    assert_eq!(seqs(), [5, 4, 5]);
}

#[tokio::test]
async fn a_window_watching_nothing_does_not_hold_the_link() {
    let core = Core::start().await;
    let rec = Arc::new(Rec::default());
    let link = Link::with_outbox(rec.clone(), opts(&core.url), Outbox::in_memory());
    link.connect("main").await.unwrap();
    link.watch("popout", vec![], BTreeMap::new()).await;
    link.watch("summon", vec!["a".into()], BTreeMap::new())
        .await;
    link.watch("summon", vec![], BTreeMap::new()).await;
    link.close("main").await;
    assert!(
        rec.states
            .lock()
            .unwrap()
            .contains(&(None, LinkState::Idle)),
        "the last holder's close closes the link for every window"
    );
    assert_eq!(
        link.call("ping", json!({})).await.unwrap_err().code,
        "offline"
    );
}

#[tokio::test]
async fn only_the_connect_time_resume_is_counted_in_session_replayed() {
    let core = Core::start().await;
    let rec = Arc::new(Rec::default());
    let link = Link::with_outbox(rec.clone(), opts(&core.url), Outbox::in_memory());
    link.watch("main", vec!["a".into()], BTreeMap::from([("a".into(), 3)]))
        .await;
    core.answer(|m, p| match m {
        "session.subscribe" => {
            let before: Vec<Value> = p["since_seq"]
                .as_object()
                .unwrap()
                .iter()
                .flat_map(|(sid, seq)| {
                    let next = seq.as_i64().unwrap() + 1;
                    [
                        json!({"v":1,"event":"session.event","data":{"session_id":sid,"seq":next,"ev":{"kind":"message"}}}),
                        json!({"v":1,"event":"session.replayed","data":{"session_id":sid,"last_seq":next}}),
                    ]
                })
                .collect();
            json!({"__before": before, "result": {"subscribed": p["session_ids"]}})
        }
        _ => default_answer()(m, p),
    });
    link.connect("main").await.unwrap();
    let replayed = || -> Vec<Value> {
        rec.events
            .lock()
            .unwrap()
            .iter()
            .filter(|e| e["event"] == "session.replayed")
            .map(|e| e["data"].clone())
            .collect()
    };
    until("the connect's replay", 3000, || replayed().len() == 1).await;
    assert_eq!(
        replayed()[0],
        json!({"session_id": "a", "last_seq": 4, "count": 1})
    );
    link.watch(
        "main",
        vec!["a".into(), "b".into()],
        BTreeMap::from([("b".into(), 5)]),
    )
    .await;
    until("the resubscribe's replay", 3000, || replayed().len() == 3).await;
    for r in &replayed()[1..] {
        assert!(r.get("count").is_none(), "{r}");
    }
}

#[tokio::test]
async fn flushes_only_after_the_subscribe_replay_was_delivered() {
    let core = Core::start().await;
    let rec = Arc::new(Rec::default());
    let order = rec.order.clone();
    let link = Link::with_outbox(rec.clone(), opts(&core.url), Outbox::in_memory());
    link.watch("main", vec!["s".into()], BTreeMap::from([("s".into(), 1)]))
        .await;
    core.answer(move |m, p| match m {
        "session.subscribe" => json!({"__before": [
            {"v":1,"event":"session.event","data":{"session_id":"s","seq":2,"ev":{"kind":"message"}}},
            {"v":1,"event":"session.replayed","data":{"session_id":"s","last_seq":2}},
        ], "result": {"subscribed": p["session_ids"]}}),
        "session.send" => {
            order.lock().unwrap().push("send".into());
            json!({"accepted": true})
        }
        _ => default_answer()(m, p),
    });
    link.send(msg("queued"), false).await.unwrap();
    link.connect("main").await.unwrap();
    until("the flush", 3000, || link.outbox_items().is_empty()).await;
    assert_eq!(*rec.order.lock().unwrap(), ["replayed", "send"]);
}

#[tokio::test]
async fn a_drop_mid_send_resends_the_same_request_id_and_idempotent_replay_clears_it() {
    let core = Core::start().await;
    let link = Link::with_outbox(
        Arc::new(Rec::default()),
        opts(&core.url),
        Outbox::in_memory(),
    );
    let first = Arc::new(std::sync::atomic::AtomicBool::new(true));
    core.answer(move |m, p| match m {
        "session.send" if first.swap(false, std::sync::atomic::Ordering::SeqCst) => {
            json!({"__drop": true})
        }
        "session.send" => json!({"idempotent_replay": true}),
        _ => default_answer()(m, p),
    });
    link.connect("main").await.unwrap();
    let out = link.send(msg("flaky"), false).await.unwrap();
    assert_eq!(out.status, SendStatus::Queued);
    until("the resend after the reconnect", 5000, || {
        link.outbox_items().is_empty()
    })
    .await;
    let ids: Vec<Value> = core
        .params("session.send")
        .iter()
        .map(|p| p["request_id"].clone())
        .collect();
    assert_eq!(ids, [json!(out.request_id), json!(out.request_id)]);
}

#[tokio::test]
async fn in_progress_is_retried_with_the_same_request_id() {
    let core = Core::start().await;
    let link = Link::with_outbox(
        Arc::new(Rec::default()),
        opts(&core.url),
        Outbox::in_memory(),
    );
    let n = Arc::new(std::sync::atomic::AtomicU32::new(0));
    core.answer(move |m, p| match m {
        "session.send" if n.fetch_add(1, std::sync::atomic::Ordering::SeqCst) < 2 => {
            json!({"error": {"code": "in_progress", "message": "busy"}})
        }
        _ => default_answer()(m, p),
    });
    link.connect("main").await.unwrap();
    let out = link.send(msg("busy"), false).await.unwrap();
    assert_eq!(out.status, SendStatus::Sent);
    let ids: Vec<Value> = core
        .params("session.send")
        .iter()
        .map(|p| p["request_id"].clone())
        .collect();
    assert_eq!(ids.len(), 3);
    assert!(ids.iter().all(|i| *i == json!(out.request_id)));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_old_connections_pump_never_unresumes_the_new_one() {
    let core = Core::start().await;
    let rec = Arc::new(Rec::default());
    let link = Link::with_outbox(rec.clone(), opts(&core.url), Outbox::in_memory());
    link.connect("main").await.unwrap();
    until("the first subscribe", 3000, || {
        core.params("session.subscribe").len() == 1
    })
    .await;
    // The old connection's pump is busy with slow events when its socket dies...
    for _ in 0..4 {
        core.push(json!({"v":1,"event":"x.slow","data":{"slow":true}}));
    }
    tokio::time::sleep(Duration::from_millis(30)).await;
    core.drop_all();
    tokio::time::sleep(Duration::from_millis(30)).await;
    // ...and a Retry opens the new one, which resumes before the old pump ends.
    link.connect("main").await.unwrap();
    until("the second subscribe", 3000, || {
        core.params("session.subscribe").len() == 2
    })
    .await;
    tokio::time::sleep(Duration::from_millis(700)).await;
    let out = tokio::time::timeout(Duration::from_secs(3), link.send(msg("now"), false))
        .await
        .expect("send waited for a resume that had already happened")
        .unwrap();
    assert_eq!(out.status, SendStatus::Sent);
}

fn temp_outbox(tag: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cindro-link-{tag}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir.join("outbox.json")
}

fn saved_seq(path: &std::path::Path, sid: &str) -> Option<i64> {
    let text = std::fs::read_to_string(path).ok()?;
    serde_json::from_str::<Value>(&text).ok()?["last_seq"][sid].as_i64()
}

#[tokio::test]
async fn cursor_saves_wait_and_the_last_holders_close_writes_the_pending_one() {
    let path = temp_outbox("cursor");
    let core = Core::start().await;
    let rec = Arc::new(Rec::default());
    let link = Link::with_outbox(rec.clone(), opts(&core.url), Outbox::open(&path));
    link.watch("main", vec!["s".into()], BTreeMap::new()).await;
    link.connect("main").await.unwrap();
    until("the catch-up", 3000, || {
        core.params("events.since").len() == 1
    })
    .await;
    let count = || {
        rec.events
            .lock()
            .unwrap()
            .iter()
            .filter(|e| e["event"] == "session.event")
            .count()
    };
    for seq in 1..=30 {
        core.push(json!({"v":1,"event":"session.event","data":{"session_id":"s","seq":seq,"ev":{"kind":"message"}}}));
    }
    until("thirty events", 3000, || count() == 30).await;
    // Not once per event: the file has not caught up yet...
    assert_ne!(saved_seq(&path, "s"), Some(30));
    // ...but it does within the save window.
    until("the cursor save", 3000, || {
        saved_seq(&path, "s") == Some(30)
    })
    .await;
    for seq in 31..=35 {
        core.push(json!({"v":1,"event":"session.event","data":{"session_id":"s","seq":seq,"ev":{"kind":"message"}}}));
    }
    until("five more", 3000, || count() == 35).await;
    link.close("main").await;
    assert_eq!(saved_seq(&path, "s"), Some(35));
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

#[tokio::test]
async fn a_retryable_refusal_while_connected_is_sent_again_later() {
    let core = Core::start().await;
    let link = Link::with_outbox(
        Arc::new(Rec::default()),
        opts(&core.url),
        Outbox::in_memory(),
    );
    link.connect("main").await.unwrap();
    until("the catch-up", 3000, || {
        core.params("events.since").len() == 1
    })
    .await;
    tokio::time::sleep(Duration::from_millis(20)).await;
    let n = Arc::new(std::sync::atomic::AtomicU32::new(0));
    core.answer(move |m, p| match m {
        "session.send" if n.fetch_add(1, std::sync::atomic::Ordering::SeqCst) == 0 => {
            json!({"error": {"code": "desktop_busy", "message": "starting"}})
        }
        _ => default_answer()(m, p),
    });
    let out = link.send(msg("later"), false).await.unwrap();
    assert_eq!(out.status, SendStatus::Queued);
    until("the re-flush", 4000, || link.outbox_items().is_empty()).await;
    let ids: Vec<Value> = core
        .params("session.send")
        .iter()
        .map(|p| p["request_id"].clone())
        .collect();
    assert_eq!(ids, [json!(out.request_id), json!(out.request_id)]);
}

#[tokio::test]
async fn a_core_that_stops_answering_times_out_and_the_message_waits() {
    let core = Core::start().await;
    let mut o = opts(&core.url);
    o.call_timeout = Duration::from_millis(200);
    let link = Link::with_outbox(Arc::new(Rec::default()), o, Outbox::in_memory());
    link.connect("main").await.unwrap();
    until("the catch-up", 3000, || {
        core.params("events.since").len() == 1
    })
    .await;
    core.answer(|m, p| match m {
        "session.send" => json!({"__silent": true}),
        _ => default_answer()(m, p),
    });
    for text in ["one", "two"] {
        let out = tokio::time::timeout(Duration::from_secs(3), link.send(msg(text), false))
            .await
            .expect("a send never hangs on a silent Core")
            .unwrap();
        assert_eq!(out.status, SendStatus::Queued);
    }
    assert_eq!(link.outbox_items().len(), 2);
}
