//! Resume pieces (ARCHITECTURE 4.4): the per-session cursor, session.subscribe params,
//! events.since paging and the replay count. The TS side has the same behaviour in
//! src/protocol/resume.ts; both run tests/vectors/resume.json.

use std::collections::BTreeMap;
use std::future::Future;

use serde_json::{json, Map, Value};

/// events.since pages at most this many times per catch-up, whatever Core says about has_more.
pub const EVENTS_SINCE_MAX_PAGES: usize = 20;
pub const EVENTS_SINCE_LIMIT: i64 = 500;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    New,
    Duplicate,
    /// An ephemeral event (a delta): no seq, always passed on.
    Unsequenced,
}

/// How far each session has been seen (its last seq), plus the global gseq.
#[derive(Debug, Clone, Default)]
pub struct Cursor {
    seqs: BTreeMap<String, i64>,
    gseq: Option<i64>,
}

impl Cursor {
    pub fn new(seqs: BTreeMap<String, i64>, gseq: Option<i64>) -> Self {
        Cursor { seqs, gseq }
    }

    /// A session.event arrived: new, already seen, or unsequenced.
    pub fn note(&mut self, session_id: &str, seq: Option<i64>) -> Verdict {
        let Some(seq) = seq else {
            return Verdict::Unsequenced;
        };
        match self.seqs.get(session_id) {
            Some(&cur) if seq <= cur => Verdict::Duplicate,
            _ => {
                self.seqs.insert(session_id.to_string(), seq);
                Verdict::New
            }
        }
    }

    /// Counts what a loaded session.history showed as seen. Never moves a cursor back; true
    /// when something moved.
    pub fn seed(&mut self, seen: &BTreeMap<String, i64>) -> bool {
        let mut moved = false;
        for (sid, &seq) in seen {
            if self.seqs.get(sid).is_none_or(|&cur| seq > cur) {
                self.seqs.insert(sid.clone(), seq);
                moved = true;
            }
        }
        moved
    }

    /// A caller holds exactly up to these seqs (a page it loaded): each cursor is set there,
    /// back or forward, so the next subscribe asks Core to replay what came after (S04). True
    /// when something moved.
    pub fn replay_from(&mut self, seen: &BTreeMap<String, i64>) -> bool {
        let mut moved = false;
        for (sid, &seq) in seen {
            if self.seqs.get(sid) != Some(&seq) {
                self.seqs.insert(sid.clone(), seq);
                moved = true;
            }
        }
        moved
    }

    pub fn last_seq(&self) -> &BTreeMap<String, i64> {
        &self.seqs
    }

    pub fn gseq(&self) -> Option<i64> {
        self.gseq
    }

    pub fn set_gseq(&mut self, g: i64) {
        self.gseq = Some(g);
    }
}

/// session.subscribe for the union: since_seq only for sessions with a cursor.
pub fn subscribe_params(union: &[String], cursor: &Cursor) -> Value {
    let mut since = Map::new();
    for id in union {
        if let Some(seq) = cursor.last_seq().get(id) {
            since.insert(id.clone(), json!(seq));
        }
    }
    json!({ "session_ids": union, "mode": "replace", "since_seq": since })
}

struct Page {
    events: Vec<Value>,
    has_more: bool,
    last_gseq: i64,
}

fn as_page(v: &Value) -> Option<Page> {
    let events = v.get("events")?.as_array()?;
    let has_more = v.get("has_more")?.as_bool()?;
    let last_gseq = v.get("last_gseq")?.as_i64()?;
    let ok = events.iter().all(|e| {
        e.get("gseq").is_some_and(Value::is_i64) && e.get("topic").is_some_and(Value::is_string)
    });
    ok.then(|| Page {
        events: events.clone(),
        has_more,
        last_gseq,
    })
}

/// Catches up on global events from `start`, page by page while Core says has_more (at most 20
/// pages). session.event topics are skipped: session.subscribe's replay covered them. With no
/// stored gseq one limit-1 call only learns where the log is. A refusal or a malformed page ends
/// paging with what it has. The last page's last_gseq is where the log ends, so a log that was
/// reset (last_gseq below the stored gseq) moves the cursor back to it. Returns the events as
/// `{event, data, gseq}` and the new gseq; -1 means "still unknown" (no stored gseq and Core did
/// not say).
pub async fn events_since<F, Fut>(mut call: F, start: Option<i64>) -> (Vec<Value>, i64)
where
    F: FnMut(Value) -> Fut,
    Fut: Future<Output = Result<Value, ()>>,
{
    let Some(start) = start else {
        let page = call(json!({"gseq": 0, "limit": 1})).await.ok();
        return (
            vec![],
            page.as_ref().and_then(as_page).map_or(-1, |p| p.last_gseq),
        );
    };
    let mut emitted = vec![];
    let mut at = start;
    for _ in 0..EVENTS_SINCE_MAX_PAGES {
        let Some(page) = call(json!({"gseq": at, "limit": EVENTS_SINCE_LIMIT}))
            .await
            .ok()
            .as_ref()
            .and_then(as_page)
        else {
            break;
        };
        for e in &page.events {
            let g = e["gseq"].as_i64().unwrap_or(at);
            let topic = e["topic"].as_str().unwrap_or("");
            if topic != "session.event" {
                let data = e.get("data").cloned().unwrap_or_else(|| json!({}));
                emitted.push(json!({"event": topic, "data": data, "gseq": g}));
            }
            at = at.max(g);
        }
        if !page.has_more {
            // The log's end; below where we were means Core's event log was reset.
            at = page.last_gseq;
            break;
        }
        if page.events.is_empty() {
            break;
        }
    }
    (emitted, at)
}

/// Counts the new events each session gets back from the subscribe a connect's resume sends, for
/// "Caught up · N new". Only that subscribe is counted (`begin` with its since_seq): a
/// session.replayed for a session it did not replay passes on without a count.
#[derive(Debug, Clone, Default)]
pub struct ReplayCounter {
    counts: BTreeMap<String, i64>,
}

impl ReplayCounter {
    /// Starts counting for the sessions in `since` (the subscribe's since_seq).
    pub fn begin(&mut self, since: &BTreeMap<String, i64>) {
        self.counts = since.keys().map(|id| (id.clone(), 0)).collect();
    }

    /// Counts a new session.event; adds `count` to a session.replayed frame in place.
    pub fn note(&mut self, frame: &mut Value, verdict: Option<Verdict>) {
        let Some(sid) = frame["data"]["session_id"].as_str().map(str::to_string) else {
            return;
        };
        match frame["event"].as_str() {
            Some("session.event") => {
                if verdict == Some(Verdict::New) {
                    if let Some(n) = self.counts.get_mut(&sid) {
                        *n += 1;
                    }
                }
            }
            Some("session.replayed") => {
                // Not one the counted subscribe replayed: passed on without a count.
                let Some(count) = self.counts.remove(&sid) else {
                    return;
                };
                if let Some(d) = frame.get_mut("data").and_then(Value::as_object_mut) {
                    d.insert("count".into(), json!(count));
                }
            }
            _ => {}
        }
    }
}
