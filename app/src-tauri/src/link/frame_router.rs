//! F12: binary frames to each window, behind a credit (ARCHITECTURE 4.5). Tauri's per-webview
//! channel queue has no bound, and `Channel::send` succeeds even for a webview that is gone, so
//! a window that does not keep up would pile up 2 MiB frames. The router sends a window at most
//! [`WINDOW_CREDIT`] frames it has not acked (`link_frames_ack`); past that it keeps only the
//! newest frame of each stream (a desktop watch, or the mirror) and sends it on the next ack.

use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use super::frames::{split_binary, BinaryKind};

/// Frames a window may have unread before the router holds back.
pub const WINDOW_CREDIT: usize = 2;

/// Where a window's frames go (its Tauri `Channel`). `false`: the window is gone.
pub trait FrameSink: Send {
    fn send(&self, bytes: &[u8]) -> bool;
}

struct Window<S> {
    sink: S,
    unacked: usize,
    /// The newest held-back frame of each stream, by stream key.
    waiting: BTreeMap<String, Vec<u8>>,
}

pub struct FrameRouter<S> {
    windows: Mutex<HashMap<String, Window<S>>>,
    skipped: AtomicU64,
}

impl<S> Default for FrameRouter<S> {
    fn default() -> Self {
        FrameRouter {
            windows: Mutex::new(HashMap::new()),
            skipped: AtomicU64::new(0),
        }
    }
}

/// Which stream a frame belongs to; `None` for bytes that do not split.
fn stream_of(bytes: &[u8]) -> Option<String> {
    match split_binary(bytes).ok()?.kind {
        BinaryKind::Desktop { watch_id, .. } => Some(format!("desktop:{watch_id}")),
        BinaryKind::Mirror { session_id } => Some(format!("mirror:{session_id}")),
    }
}

impl<S: FrameSink> FrameRouter<S> {
    /// Window `label`'s channel (`link_frames`), with its full credit.
    pub fn set(&self, label: &str, sink: S) {
        if let Ok(mut w) = self.windows.lock() {
            w.insert(
                label.to_string(),
                Window {
                    sink,
                    unacked: 0,
                    waiting: BTreeMap::new(),
                },
            );
        }
    }

    /// Forgets window `label`: its channel, credit and held-back frames.
    pub fn drop_window(&self, label: &str) {
        if let Ok(mut w) = self.windows.lock() {
            w.remove(label);
        }
    }

    /// Whether window `label` has a channel.
    pub fn has(&self, label: &str) -> bool {
        self.windows.lock().is_ok_and(|w| w.contains_key(label))
    }

    /// Frames held back and then replaced by a newer one of their stream.
    pub fn skipped(&self) -> u64 {
        self.skipped.load(Ordering::Relaxed)
    }

    /// Sends a frame to one window, or (`None`) to every window with a channel.
    pub fn send(&self, to: Option<&str>, bytes: &[u8]) {
        let Some(stream) = stream_of(bytes) else {
            return;
        };
        let Ok(mut windows) = self.windows.lock() else {
            return;
        };
        let labels: Vec<String> = match to {
            Some(l) => vec![l.to_string()],
            None => windows.keys().cloned().collect(),
        };
        for label in labels {
            let Some(w) = windows.get_mut(&label) else {
                continue;
            };
            if w.unacked >= WINDOW_CREDIT {
                if w.waiting.insert(stream.clone(), bytes.to_vec()).is_some() {
                    self.skipped.fetch_add(1, Ordering::Relaxed);
                }
                continue;
            }
            if w.sink.send(bytes) {
                w.unacked += 1;
            } else {
                windows.remove(&label);
            }
        }
    }

    /// Window `label` read one frame: the newest held-back one may go.
    pub fn ack(&self, label: &str) {
        let Ok(mut windows) = self.windows.lock() else {
            return;
        };
        let Some(w) = windows.get_mut(label) else {
            return;
        };
        w.unacked = w.unacked.saturating_sub(1);
        while w.unacked < WINDOW_CREDIT {
            let Some(stream) = w.waiting.keys().next().cloned() else {
                break;
            };
            let Some(bytes) = w.waiting.remove(&stream) else {
                break;
            };
            if !w.sink.send(&bytes) {
                windows.remove(label);
                return;
            }
            w.unacked += 1;
        }
    }
}
