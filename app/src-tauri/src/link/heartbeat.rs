//! Device liveness (FEATURES C.heartbeat-liveness): the server sets the interval in the
//! auth ack (`heartbeat_ms`) and may change it in each reply (`next_heartbeat_ms`).

use serde_json::{json, Map, Value};

pub const DEFAULT_MS: u64 = 30_000;
/// The interval is clamped to this range, whatever the server says: a bad value must not
/// make the app spin or go quiet long enough to be marked offline.
pub const MIN_MS: u64 = 1_000;
pub const MAX_MS: u64 = 300_000;

fn interval(v: &Value) -> Option<u64> {
    v.as_u64()
        .filter(|ms| *ms > 0)
        .map(|ms| ms.clamp(MIN_MS, MAX_MS))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Heartbeat {
    interval_ms: u64,
}

impl Heartbeat {
    pub fn from_ack(ack: &Value) -> Self {
        Self {
            interval_ms: interval(&ack["heartbeat_ms"]).unwrap_or(DEFAULT_MS),
        }
    }

    pub fn after_reply(&mut self, result: &Value) {
        if let Some(ms) = interval(&result["next_heartbeat_ms"]) {
            self.interval_ms = ms;
        }
    }

    pub fn interval_ms(&self) -> u64 {
        self.interval_ms
    }
}

/// `device.heartbeat` params. `caps` is an object (Core stores it as the device's caps, e.g.
/// `{claude_version, claude_models, claude_auth{ok, account_fingerprint, detail}}`); it is
/// omitted when `None`, so Core keeps what it has. `resources` is optional too.
pub fn params(caps: Option<Map<String, Value>>, resources: Option<Value>) -> Value {
    let mut p = json!({});
    if let Some(c) = caps {
        p["caps"] = Value::Object(c);
    }
    if let Some(r) = resources {
        p["resources"] = r;
    }
    p
}
