//! Device liveness (FEATURES C.heartbeat-liveness): the server sets the interval in the
//! auth ack (`heartbeat_ms`) and may change it in each reply (`next_heartbeat_ms`).

use serde_json::{json, Value};

pub const DEFAULT_MS: u64 = 30_000;

fn positive(v: &Value) -> Option<u64> {
    v.as_u64().filter(|ms| *ms > 0)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Heartbeat {
    interval_ms: u64,
}

impl Heartbeat {
    pub fn from_ack(ack: &Value) -> Self {
        Self {
            interval_ms: positive(&ack["heartbeat_ms"]).unwrap_or(DEFAULT_MS),
        }
    }

    pub fn after_reply(&mut self, result: &Value) {
        if let Some(ms) = positive(&result["next_heartbeat_ms"]) {
            self.interval_ms = ms;
        }
    }

    pub fn interval_ms(&self) -> u64 {
        self.interval_ms
    }
}

/// `device.heartbeat` params: the capabilities this device offers, and optional resources.
pub fn params(caps: &[String], resources: Option<Value>) -> Value {
    let mut p = json!({ "caps": caps });
    if let Some(r) = resources {
        p["resources"] = r;
    }
    p
}
