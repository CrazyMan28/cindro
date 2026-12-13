//! F06: the Rust outbox and resume pieces (ARCHITECTURE 4.4) against the vectors the TS side
//! shares (tests/vectors/outbox.json and resume.json), plus the file on disk.

use std::collections::BTreeMap;
use std::path::PathBuf;

use cindro_sidebar_lib::link::outbox::{classify, with_retries, Outbox, OutboxMessage, SendClass};
use cindro_sidebar_lib::link::resume::{
    events_since, subscribe_params, Cursor, ReplayCounter, Verdict,
};
use cindro_sidebar_lib::link::subscriptions::Subscriptions;
use serde_json::{json, Value};

fn vectors(name: &str) -> Value {
    let p = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../tests/vectors")
        .join(name);
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// A vector reply as what a send gave back: a result, or Core's error code.
fn reply(v: &Value) -> Result<Value, (String, String)> {
    if v["ok"].as_bool() == Some(true) {
        Ok(v["result"].clone())
    } else {
        Err((v["code"].as_str().unwrap().to_string(), "x".into()))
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

fn texts(o: &Outbox) -> Vec<String> {
    o.items().iter().map(|i| i.text.clone()).collect()
}

/// Flushes like the link does: next unsent item, record its reply, stop on a retryable one.
fn flush(o: &mut Outbox, replies: &mut Vec<Value>) -> Vec<String> {
    let mut sent = vec![];
    while let Some(item) = o.next_unsent() {
        let r = reply(&replies.remove(0));
        let class = o.record(&item.request_id, &r);
        if class == SendClass::Sent {
            sent.push(item.text.clone());
        }
        if class == SendClass::Retry {
            break;
        }
    }
    sent
}

fn temp_file(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cindro-outbox-{tag}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir.join("outbox.json")
}

#[test]
fn classify_vectors() {
    for c in vectors("outbox.json")["classify"].as_array().unwrap() {
        let want = match c["is"].as_str().unwrap() {
            "sent" => SendClass::Sent,
            "retry" => SendClass::Retry,
            _ => SendClass::Failed,
        };
        assert_eq!(classify(&reply(&c["reply"])), want, "{c}");
    }
}

#[test]
fn flush_vectors() {
    for v in vectors("outbox.json")["flush"].as_array().unwrap() {
        let mut o = Outbox::in_memory();
        for t in v["queue"].as_array().unwrap() {
            o.enqueue(msg(t.as_str().unwrap()), 1_000, "UTC");
        }
        let mut replies = v["replies"].as_array().unwrap().clone();
        let mut sent = flush(&mut o, &mut replies);
        if v.get("then_flush_replies").is_some() {
            sent.extend(flush(&mut o, &mut vec![]));
        }
        let name = v["name"].as_str().unwrap();
        assert_eq!(json!(sent), v["sent"], "{name}: sent");
        assert_eq!(json!(texts(&o)), v["left"], "{name}: left");
        let failed: Vec<String> = o
            .items()
            .iter()
            .filter(|i| i.failed.is_some())
            .map(|i| i.text.clone())
            .collect();
        assert_eq!(json!(failed), v["failed"], "{name}: failed");
    }
}

#[test]
fn enqueue_stamps_ids_and_time_zone_and_client_message_id_is_the_request_id() {
    let mut o = Outbox::in_memory();
    let a = o.enqueue(msg("hi"), 7, "Europe/Berlin");
    assert_eq!((a.time_zone.as_str(), a.queued_at), ("Europe/Berlin", 7));
    assert!(!a.request_id.is_empty());
    // Core's device channel honours client_message_id only when it equals request_id.
    assert_eq!(a.client_message_id, a.request_id);
    let bubble = "0190a5b2-7c3d-7e4f-8a1b-2c3d4e5f6a7b";
    let b = o.enqueue(
        OutboxMessage {
            client_message_id: Some(bubble.into()),
            ..msg("x")
        },
        8,
        "UTC",
    );
    assert_eq!(
        (b.request_id.as_str(), b.client_message_id.as_str()),
        (bubble, bubble)
    );
    for not_uuid in ["bubble-7", &bubble.to_uppercase()] {
        let c = o.enqueue(
            OutboxMessage {
                client_message_id: Some(not_uuid.to_string()),
                ..msg("y")
            },
            9,
            "UTC",
        );
        assert_ne!(c.request_id, not_uuid);
        assert_eq!(c.client_message_id, c.request_id);
    }
    // The same client_message_id twice is one item.
    let again = o.enqueue(
        OutboxMessage {
            client_message_id: Some(bubble.into()),
            ..msg("x")
        },
        10,
        "UTC",
    );
    assert_eq!(again, b);
    assert_eq!(o.items().len(), 4);
    // The wire params of session.send.
    let p = o.items()[1].params();
    assert_eq!(p["session_id"], "s1");
    assert_eq!(p["request_id"], bubble);
    assert_eq!(p["client_message_id"], bubble);
    assert_eq!(p["time_zone"], "UTC");
    assert!(p.get("images").is_none());
}

#[test]
fn retry_and_discard() {
    let mut o = Outbox::in_memory();
    let a = o.enqueue(msg("a"), 1, "UTC");
    o.record(&a.request_id, &Err(("no_session".into(), "gone".into())));
    assert_eq!(o.items()[0].failed.as_ref().unwrap().code, "no_session");
    assert!(o.next_unsent().is_none());
    assert!(o.retry(&a.request_id));
    assert!(o.items()[0].failed.is_none());
    assert!(o.discard(&a.request_id));
    assert!(o.items().is_empty());
    assert!(!o.retry("nope") && !o.discard("nope"));
}

#[test]
fn survives_a_restart_on_disk_with_the_cursor() {
    let path = temp_file("restart");
    {
        let mut o = Outbox::open(&path);
        o.enqueue(msg("one"), 1, "UTC");
        let two = o.enqueue(msg("two"), 2, "UTC");
        o.record(&two.request_id, &Err(("forbidden".into(), "no".into())));
        o.cursor_mut().note("s1", Some(12));
        o.cursor_mut().set_gseq(40);
        o.save().unwrap();
    }
    let o = Outbox::open(&path);
    assert_eq!(texts(&o), ["one", "two"]);
    assert_eq!(o.items()[1].failed.as_ref().unwrap().code, "forbidden");
    assert_eq!(o.cursor().last_seq().get("s1"), Some(&12));
    assert_eq!(o.cursor().gseq(), Some(40));
    // Atomic write: no temp file is left next to it.
    let left: Vec<_> = std::fs::read_dir(path.parent().unwrap())
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    assert_eq!(left, ["outbox.json"]);
    // The file is the same shape the TS store writes.
    let file: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
    assert_eq!(file["version"], 1);
    assert_eq!(file["last_seq"]["s1"], 12);
    assert_eq!(file["items"][0]["text"], "one");
}

#[test]
fn a_missing_or_unreadable_file_starts_empty() {
    for junk in [
        "",
        "nope",
        "42",
        r#"{"version":9}"#,
        r#"{"version":1,"items":"x"}"#,
    ] {
        let path = temp_file("junk");
        std::fs::write(&path, junk).unwrap();
        let o = Outbox::open(&path);
        assert!(o.items().is_empty(), "{junk}");
        assert!(o.cursor().last_seq().is_empty(), "{junk}");
    }
    assert!(Outbox::open(temp_file("missing")).items().is_empty());
}

#[test]
fn bad_stored_items_are_dropped_and_good_ones_kept() {
    let path = temp_file("mixed");
    std::fs::write(
        &path,
        json!({"version":1,"items":[
            {"request_id":"r1","client_message_id":"c1","session_id":"s","text":"t","time_zone":"UTC","queued_at":1},
            {"text":3}, null],
            "last_seq":{"s":2,"t":"x"}})
        .to_string(),
    )
    .unwrap();
    let o = Outbox::open(&path);
    assert_eq!(texts(&o), ["t"]);
    assert_eq!(o.cursor().last_seq().len(), 1);
}

#[test]
fn cursor_vectors() {
    for v in vectors("resume.json")["cursor"].as_array().unwrap() {
        let mut c = Cursor::default();
        let seed: BTreeMap<String, i64> = serde_json::from_value(v["seed"].clone()).unwrap();
        c.seed(&seed);
        let got: Vec<&str> = v["events"]
            .as_array()
            .unwrap()
            .iter()
            .map(
                |e| match c.note(e["session_id"].as_str().unwrap(), e["seq"].as_i64()) {
                    Verdict::New => "new",
                    Verdict::Duplicate => "duplicate",
                    Verdict::Unsequenced => "unsequenced",
                },
            )
            .collect();
        assert_eq!(json!(got), v["verdicts"], "{}", v["name"]);
        assert_eq!(json!(c.last_seq()), v["last_seq"], "{}", v["name"]);
    }
}

#[test]
fn subscribe_vectors() {
    for v in vectors("resume.json")["subscribe"].as_array().unwrap() {
        let mut s = Subscriptions::default();
        for (holder, ids) in v["holders"].as_object().unwrap() {
            let ids: Vec<String> = serde_json::from_value(ids.clone()).unwrap();
            s.set(holder, ids);
        }
        let last: BTreeMap<String, i64> = serde_json::from_value(v["last_seq"].clone()).unwrap();
        let mut c = Cursor::default();
        c.seed(&last);
        assert_eq!(
            subscribe_params(&s.union(), &c),
            v["params"],
            "{}",
            v["name"]
        );
    }
}

#[test]
fn subscriptions_say_when_the_union_changed() {
    let mut s = Subscriptions::default();
    assert!(s.set("main", vec!["a".into()]));
    assert!(!s.set("popout", vec!["a".into()]));
    assert!(!s.drop_holder("main"));
    assert!(s.drop_holder("popout"));
    assert!(s.union().is_empty());
}

#[tokio::test]
async fn events_since_vectors() {
    for v in vectors("resume.json")["events_since"].as_array().unwrap() {
        let calls = std::sync::Arc::new(std::sync::Mutex::new(Vec::<Value>::new()));
        let pages = std::sync::Arc::new(std::sync::Mutex::new(
            v.get("pages")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default(),
        ));
        let repeat = v.get("repeat_page").cloned();
        let (c2, p2) = (calls.clone(), pages.clone());
        let call = move |params: Value| {
            c2.lock().unwrap().push(params);
            let page = repeat
                .clone()
                .unwrap_or_else(|| p2.lock().unwrap().remove(0));
            async move { Ok::<Value, ()>(page) }
        };
        let (emitted, gseq) = events_since(call, v["start_gseq"].as_i64()).await;
        let calls = calls.lock().unwrap().clone();
        let name = v["name"].as_str().unwrap();
        if let Some(max) = v.get("max_pages") {
            assert_eq!(calls.len() as u64, max.as_u64().unwrap(), "{name}");
            assert_eq!(gseq, v["gseq_after_pages"].as_i64().unwrap(), "{name}");
            continue;
        }
        assert_eq!(json!(calls), v["calls"], "{name}");
        assert_eq!(json!(emitted), v["emitted"], "{name}");
        assert_eq!(gseq, v["gseq"].as_i64().unwrap(), "{name}");
    }
}

#[test]
fn replay_count_vectors() {
    for v in vectors("resume.json")["replay_count"].as_array().unwrap() {
        let since: BTreeMap<String, i64> = serde_json::from_value(v["since_seq"].clone()).unwrap();
        let mut cursor = Cursor::default();
        cursor.seed(&since);
        let mut counter = ReplayCounter::default();
        counter.begin(&since);
        let mut out = vec![];
        for f in v["frames"].as_array().unwrap() {
            let mut f = f.clone();
            let verdict = (f["event"] == "session.event").then(|| {
                cursor.note(
                    f["data"]["session_id"].as_str().unwrap(),
                    f["data"]["seq"].as_i64(),
                )
            });
            counter.note(&mut f, verdict);
            if f["event"] == "session.replayed" {
                out.push(f["data"].clone());
            }
        }
        assert_eq!(json!(out), v["replayed"], "{}", v["name"]);
    }
}

#[test]
fn an_unreadable_file_is_moved_aside_never_overwritten() {
    for junk in ["{not json", r#"{"version":2,"items":[]}"#] {
        let path = temp_file("aside");
        std::fs::write(&path, junk).unwrap();
        let mut o = Outbox::open(&path);
        assert!(o.items().is_empty());
        o.enqueue(msg("new"), 1, "UTC");
        let dir = path.parent().unwrap();
        let aside: Vec<_> = std::fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().path())
            .filter(|p| p != &path)
            .collect();
        assert_eq!(aside.len(), 1, "{junk}: {aside:?}");
        assert!(aside[0]
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("outbox.json.unreadable-"));
        assert_eq!(std::fs::read_to_string(&aside[0]).unwrap(), junk);
        let _ = std::fs::remove_dir_all(dir);
    }
    // A readable file is never moved.
    let path = temp_file("kept");
    std::fs::write(&path, r#"{"version":1,"items":"x"}"#).unwrap();
    Outbox::open(&path);
    assert_eq!(
        std::fs::read_dir(path.parent().unwrap()).unwrap().count(),
        1
    );
}

#[test]
fn a_refused_rename_is_tried_again() {
    let pause = std::time::Duration::from_millis(1);
    let mut calls = 0;
    let ok = with_retries(5, pause, || {
        calls += 1;
        if calls < 3 {
            Err(std::io::Error::from(std::io::ErrorKind::PermissionDenied))
        } else {
            Ok(calls)
        }
    });
    assert_eq!((ok.unwrap(), calls), (3, 3));
    let mut calls = 0;
    let err = with_retries(4, pause, || -> std::io::Result<()> {
        calls += 1;
        Err(std::io::Error::from(std::io::ErrorKind::PermissionDenied))
    });
    assert!(err.is_err());
    assert_eq!(calls, 4);
}
