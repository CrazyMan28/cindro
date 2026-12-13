//! F12: binary frames go to each window behind a credit. Tauri's per-webview channel queue has no
//! bound (and `Channel::send` succeeds for a webview that is gone), so the router sends a window
//! at most `WINDOW_CREDIT` frames it has not acked (`link_frames_ack`); past that it keeps only
//! the newest frame of each stream and sends it on the next ack.

use std::sync::{Arc, Mutex};

use cindro_sidebar_lib::link::frame_router::{FrameRouter, FrameSink, WINDOW_CREDIT};
use serde_json::{json, Value};

fn frame(header: Value) -> Vec<u8> {
    let mut h = header;
    h["len"] = json!(2);
    let head = serde_json::to_vec(&h).unwrap();
    let mut out = (head.len() as u32).to_be_bytes().to_vec();
    out.extend_from_slice(&head);
    out.extend_from_slice(&[0xff, 0xd8]);
    out
}

fn desk(id: &str, n: u32) -> Vec<u8> {
    frame(json!({"t":"desktop.frame","watch_id":id,"desk_id":"d","n":n}))
}

fn mirror(n: u32) -> Vec<u8> {
    frame(json!({"t":"mirror.frame","session_id":"s1","ts":n}))
}

/// Records what a window was sent; `alive: false` is a window that is gone.
#[derive(Clone, Default)]
struct Sink {
    got: Arc<Mutex<Vec<Vec<u8>>>>,
    gone: Arc<Mutex<bool>>,
}

impl FrameSink for Sink {
    fn send(&self, bytes: &[u8]) -> bool {
        if *self.gone.lock().unwrap() {
            return false;
        }
        self.got.lock().unwrap().push(bytes.to_vec());
        true
    }
}

impl Sink {
    fn got(&self) -> Vec<Vec<u8>> {
        self.got.lock().unwrap().clone()
    }
}

#[test]
fn a_window_gets_at_most_its_credit_and_the_newest_waiting_frame_on_each_ack() {
    assert_eq!(WINDOW_CREDIT, 2);
    let r = FrameRouter::<Sink>::default();
    let main = Sink::default();
    r.set("main", main.clone());
    for n in 0..5 {
        r.send(Some("main"), &desk("w1", n));
    }
    assert_eq!(main.got(), vec![desk("w1", 0), desk("w1", 1)]);
    assert_eq!(r.skipped(), 2, "frames 2 and 3 were replaced by 4");
    r.ack("main");
    assert_eq!(main.got().last(), Some(&desk("w1", 4)));
    r.ack("main");
    r.ack("main");
    r.ack("main");
    assert_eq!(main.got().len(), 3, "nothing left to send");
    // Credit back: the next frames go at once.
    r.send(Some("main"), &desk("w1", 5));
    r.send(Some("main"), &desk("w1", 6));
    assert_eq!(main.got().len(), 5);
}

#[test]
fn each_stream_keeps_its_own_newest_frame() {
    let r = FrameRouter::<Sink>::default();
    let main = Sink::default();
    r.set("main", main.clone());
    r.send(Some("main"), &desk("w1", 0));
    r.send(Some("main"), &desk("w2", 0));
    r.send(Some("main"), &desk("w1", 1));
    r.send(Some("main"), &desk("w2", 1));
    r.send(Some("main"), &desk("w1", 2));
    r.ack("main");
    r.ack("main");
    let got = main.got();
    assert_eq!(got.len(), 4);
    assert!(got[2..].contains(&desk("w1", 2)) && got[2..].contains(&desk("w2", 1)));
}

#[test]
fn mirror_frames_go_to_every_window_each_behind_its_own_credit() {
    let r = FrameRouter::<Sink>::default();
    let (a, b) = (Sink::default(), Sink::default());
    r.set("main", a.clone());
    r.set("popout", b.clone());
    for n in 0..3 {
        r.send(None, &mirror(n));
    }
    assert_eq!(a.got(), vec![mirror(0), mirror(1)]);
    assert_eq!(b.got(), vec![mirror(0), mirror(1)]);
    r.ack("popout");
    assert_eq!(b.got().len(), 3);
    assert_eq!(a.got().len(), 2);
}

#[test]
fn a_window_that_is_gone_or_dropped_is_forgotten_and_a_new_channel_starts_fresh() {
    let r = FrameRouter::<Sink>::default();
    let main = Sink::default();
    r.set("main", main.clone());
    *main.gone.lock().unwrap() = true;
    r.send(Some("main"), &desk("w1", 0));
    assert!(!r.has("main"), "a failed send forgets the window");
    let again = Sink::default();
    r.set("main", again.clone());
    r.send(Some("main"), &desk("w1", 1));
    r.send(Some("main"), &desk("w1", 2));
    r.send(Some("main"), &desk("w1", 3));
    r.drop_window("main");
    r.ack("main");
    assert_eq!(again.got().len(), 2);
    let fresh = Sink::default();
    r.set("main", fresh.clone());
    r.send(Some("main"), &desk("w1", 4));
    r.send(Some("main"), &desk("w1", 5));
    assert_eq!(fresh.got().len(), 2, "full credit for a new channel");
    r.send(Some("nobody"), &desk("w9", 0));
    r.send(Some("main"), b"not a frame");
    assert_eq!(fresh.got().len(), 2);
}
