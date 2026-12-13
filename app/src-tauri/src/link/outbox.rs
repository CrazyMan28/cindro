//! The outbox (ARCHITECTURE 4.4): messages typed while Core is away, kept in order with their
//! request_id so each reaches Core exactly once, saved with the resume cursor. The file has the
//! shape the TS store writes (`{version:1, items, last_seq, gseq?}`); both sides run
//! tests/vectors/outbox.json.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::resume::Cursor;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SendClass {
    Sent,
    /// Not now (offline, timeout, in_progress, unavailable, desktop_busy): keep it, stop the
    /// flush, try again later.
    Retry,
    /// Core refused it for good: keep it as failed until retry or discard.
    Failed,
}

const RETRY: [&str; 5] = [
    "offline",
    "timeout",
    "in_progress",
    "unavailable",
    "desktop_busy",
];

/// What a session.send reply means: a result, or Core's `(code, message)`.
pub fn classify(reply: &Result<Value, (String, String)>) -> SendClass {
    match reply {
        Ok(_) => SendClass::Sent,
        Err((code, _)) if RETRY.contains(&code.as_str()) => SendClass::Retry,
        Err(_) => SendClass::Failed,
    }
}

/// What the webview asks to send.
#[derive(Debug, Clone, Deserialize)]
pub struct OutboxMessage {
    pub session_id: String,
    pub text: String,
    #[serde(default)]
    pub images: Option<Vec<Value>>,
    /// The chat bubble's id, when it is a lowercase UUID: it becomes the item's request_id too.
    /// Core's device channel honours client_message_id only when it equals request_id (and
    /// admin session.send ignores it), so anything else is not sent.
    #[serde(default)]
    pub client_message_id: Option<String>,
}

/// What Core's device channel accepts as a client_message_id (DeviceServer devSessionSend):
/// a lowercase UUID.
pub fn is_message_id(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, &c)| match i {
            8 | 13 | 18 | 23 => c == b'-',
            _ => c.is_ascii_digit() || (b'a'..=b'f').contains(&c),
        })
}

/// The request_id (and client_message_id) of a message: the caller's UUID, else a fresh one.
pub fn message_id(given: Option<String>) -> String {
    given
        .filter(|g| is_message_id(g))
        .unwrap_or_else(new_request_id)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Failure {
    pub code: String,
    #[serde(default)]
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct OutboxItem {
    pub request_id: String,
    /// Always equal to request_id.
    pub client_message_id: String,
    pub session_id: String,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub images: Option<Vec<Value>>,
    pub time_zone: String,
    pub queued_at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub failed: Option<Failure>,
}

impl OutboxItem {
    /// The params of session.send for this item, request_id included.
    pub fn params(&self) -> Value {
        let mut p = json!({
            "session_id": self.session_id,
            "text": self.text,
            "time_zone": self.time_zone,
            "client_message_id": self.client_message_id,
            "request_id": self.request_id,
        });
        if let Some(images) = &self.images {
            p["images"] = json!(images);
        }
        p
    }
}

/// A UUIDv7, as the TS side's newRequestId: time-ordered, so Core's logs read in order.
pub fn new_request_id() -> String {
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let mut b = [0u8; 16];
    let _ = getrandom::fill(&mut b[6..]);
    b[..6].copy_from_slice(&ms.to_be_bytes()[2..]);
    b[6] = (b[6] & 0x0f) | 0x70;
    b[8] = (b[8] & 0x3f) | 0x80;
    let h: String = b.iter().map(|x| format!("{x:02x}")).collect();
    format!(
        "{}-{}-{}-{}-{}",
        &h[..8],
        &h[8..12],
        &h[12..16],
        &h[16..20],
        &h[20..]
    )
}

const RENAME_PAUSE: std::time::Duration = std::time::Duration::from_millis(40);

/// Runs `op` up to `tries` times, pausing between failures (a file a virus scanner or indexer
/// has open on Windows refuses a rename for a moment).
pub fn with_retries<T>(
    tries: u32,
    pause: std::time::Duration,
    mut op: impl FnMut() -> std::io::Result<T>,
) -> std::io::Result<T> {
    let mut left = tries.max(1);
    loop {
        match op() {
            Ok(v) => return Ok(v),
            Err(e) if left <= 1 => return Err(e),
            Err(_) => {
                left -= 1;
                std::thread::sleep(pause);
            }
        }
    }
}

#[derive(Debug, Default)]
pub struct Outbox {
    items: Vec<OutboxItem>,
    cursor: Cursor,
    path: Option<PathBuf>,
    /// The cursor moved since the last write (cursor-only saves wait; see `save_if_dirty`).
    cursor_dirty: bool,
}

/// The file's items and cursor; None when it is not an outbox this app can read (not JSON, or
/// another version).
fn read_file(text: &str) -> Option<(Vec<OutboxItem>, Cursor)> {
    let v = serde_json::from_str::<Value>(text).ok()?;
    if v.get("version").and_then(Value::as_i64) != Some(1) {
        return None;
    }
    let items = v
        .get("items")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|i| serde_json::from_value::<OutboxItem>(i.clone()).ok())
                .collect()
        })
        .unwrap_or_default();
    let seqs: BTreeMap<String, i64> = v
        .get("last_seq")
        .and_then(Value::as_object)
        .map(|o| {
            o.iter()
                .filter_map(|(k, s)| s.as_i64().map(|s| (k.clone(), s)))
                .collect()
        })
        .unwrap_or_default();
    let gseq = v.get("gseq").and_then(Value::as_i64);
    Some((items, Cursor::new(seqs, gseq)))
}

fn now_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

impl Outbox {
    pub fn in_memory() -> Self {
        Outbox::default()
    }

    /// The outbox kept at `path`; a missing file starts empty. A file it cannot read (not
    /// JSON, another version) is moved aside to `outbox.json.unreadable-<ms>`, never
    /// overwritten, so no queued message is lost to the next save.
    pub fn open(path: impl AsRef<Path>) -> Self {
        let path = path.as_ref().to_path_buf();
        let (items, cursor) = match std::fs::read(&path) {
            Err(_) => Default::default(),
            Ok(bytes) => match std::str::from_utf8(&bytes).ok().and_then(read_file) {
                Some(kept) => kept,
                None => {
                    let mut aside = path.clone().into_os_string();
                    aside.push(format!(".unreadable-{}", now_ms()));
                    let _ = with_retries(5, RENAME_PAUSE, || std::fs::rename(&path, &aside));
                    Default::default()
                }
            },
        };
        Outbox {
            items,
            cursor,
            path: Some(path),
            cursor_dirty: false,
        }
    }

    pub fn items(&self) -> &[OutboxItem] {
        &self.items
    }

    /// Appends a message; the same client_message_id twice gives back the item already kept.
    pub fn enqueue(&mut self, msg: OutboxMessage, now_ms: u64, time_zone: &str) -> OutboxItem {
        let id = message_id(msg.client_message_id);
        if let Some(kept) = self.items.iter().find(|i| i.request_id == id) {
            return kept.clone();
        }
        let item = OutboxItem {
            request_id: id.clone(),
            client_message_id: id,
            session_id: msg.session_id,
            text: msg.text,
            images: msg.images,
            time_zone: time_zone.to_string(),
            queued_at: now_ms,
            failed: None,
        };
        self.items.push(item.clone());
        let _ = self.save();
        item
    }

    /// The first item that is neither sent nor failed: the next to flush.
    pub fn next_unsent(&self) -> Option<OutboxItem> {
        self.items.iter().find(|i| i.failed.is_none()).cloned()
    }

    /// Records what session.send answered for `request_id` and says what it meant.
    pub fn record(
        &mut self,
        request_id: &str,
        reply: &Result<Value, (String, String)>,
    ) -> SendClass {
        let class = classify(reply);
        let Some(pos) = self.items.iter().position(|i| i.request_id == request_id) else {
            return class;
        };
        match (&class, reply) {
            (SendClass::Sent, _) => {
                self.items.remove(pos);
            }
            (SendClass::Failed, Err((code, message))) => {
                self.items[pos].failed = Some(Failure {
                    code: code.clone(),
                    message: message.clone(),
                });
            }
            _ => return class,
        }
        let _ = self.save();
        class
    }

    /// Clears a failure so the next flush sends it again; false for an unknown id.
    pub fn retry(&mut self, request_id: &str) -> bool {
        let Some(item) = self.items.iter_mut().find(|i| i.request_id == request_id) else {
            return false;
        };
        if item.failed.take().is_some() {
            let _ = self.save();
        }
        true
    }

    pub fn discard(&mut self, request_id: &str) -> bool {
        let before = self.items.len();
        self.items.retain(|i| i.request_id != request_id);
        if self.items.len() == before {
            return false;
        }
        let _ = self.save();
        true
    }

    pub fn cursor(&self) -> &Cursor {
        &self.cursor
    }

    /// Change the cursor, then `cursor_moved()` (or `save()`).
    pub fn cursor_mut(&mut self) -> &mut Cursor {
        &mut self.cursor
    }

    /// The cursor changed: the next `save_if_dirty` (or any save) writes it.
    pub fn cursor_moved(&mut self) {
        self.cursor_dirty = true;
    }

    /// Writes the file if the cursor moved since the last write.
    pub fn save_if_dirty(&mut self) -> std::io::Result<()> {
        if self.cursor_dirty {
            self.save()
        } else {
            Ok(())
        }
    }

    /// Writes the file atomically: a temp file, synced to disk, renamed over it (tried again
    /// while Windows refuses the rename). No-op in memory.
    pub fn save(&mut self) -> std::io::Result<()> {
        self.cursor_dirty = false;
        let Some(path) = &self.path else {
            return Ok(());
        };
        let mut file = json!({
            "version": 1,
            "items": self.items,
            "last_seq": self.cursor.last_seq(),
        });
        if let Some(g) = self.cursor.gseq() {
            file["gseq"] = json!(g);
        }
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let tmp = path.with_extension("json.tmp");
        {
            let mut f = std::fs::File::create(&tmp)?;
            std::io::Write::write_all(&mut f, &serde_json::to_vec(&file)?)?;
            f.sync_all()?;
        }
        with_retries(5, RENAME_PAUSE, || std::fs::rename(&tmp, path))
    }
}
