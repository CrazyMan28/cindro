//! Contract A frames (FEATURES X1). Same vectors as src/protocol/contractA/frames.ts.

use serde_json::{json, Map, Value};

#[derive(Debug, Clone, PartialEq)]
pub enum Frame {
    Ok {
        id: i64,
        result: Value,
    },
    Err {
        id: i64,
        code: String,
        message: String,
    },
    Event {
        event: String,
        data: Value,
    },
    Bad,
}

impl Frame {
    /// The vector shape: `{kind, …}`.
    pub fn to_json(&self) -> Value {
        match self {
            Frame::Ok { id, result } => {
                json!({"kind":"response","id":id,"ok":true,"result":result})
            }
            Frame::Err { id, code, message } => {
                json!({"kind":"response","id":id,"ok":false,"error":{"code":code,"message":message}})
            }
            Frame::Event { event, data } => json!({"kind":"event","event":event,"data":data}),
            Frame::Bad => json!({"kind":"bad"}),
        }
    }
}

/// An integer written either way JSON allows (`7` or `7.0`), as JS's `Number.isInteger` sees it.
fn integer(v: &Value) -> Option<i64> {
    if let Some(n) = v.as_i64() {
        return Some(n);
    }
    let f = v.as_f64()?;
    (f.fract() == 0.0 && f >= i64::MIN as f64 && f <= i64::MAX as f64).then_some(f as i64)
}

fn str_of(o: &Map<String, Value>, k: &str) -> Option<String> {
    o.get(k).and_then(Value::as_str).map(str::to_string)
}

pub fn parse(text: &str) -> Frame {
    let Ok(Value::Object(f)) = serde_json::from_str::<Value>(text) else {
        return Frame::Bad;
    };
    if f.get("v").and_then(integer) != Some(1) {
        return Frame::Bad;
    }
    if let Some(event) = str_of(&f, "event") {
        return Frame::Event {
            event,
            data: f.get("data").cloned().unwrap_or(Value::Null),
        };
    }
    let Some(id) = f.get("id").and_then(integer) else {
        return Frame::Bad;
    };
    if f.get("ok") == Some(&Value::Bool(true)) {
        return Frame::Ok {
            id,
            result: f.get("result").cloned().unwrap_or(Value::Null),
        };
    }
    let empty = Map::new();
    let e = f.get("error").and_then(Value::as_object).unwrap_or(&empty);
    Frame::Err {
        id,
        code: str_of(e, "code").unwrap_or_else(|| "unknown".into()),
        message: str_of(e, "message").unwrap_or_default(),
    }
}

/// `{"v":1,"id":…,"method":…,"params":…}` in that key order, byte-identical to the TS encoder:
/// serde_json's `preserve_order` keeps the params' keys in insertion order, as JSON.stringify does.
pub fn encode_request(id: u64, method: &str, params: &Value) -> String {
    format!(
        r#"{{"v":1,"id":{id},"method":{},"params":{params}}}"#,
        Value::from(method)
    )
}
