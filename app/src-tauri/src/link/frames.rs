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

// ---- Binary frames (F12, FEATURES X7) ------------------------------------------------------

/// The largest JSON header Core sends (`DesktopFrame::MaxHeader`).
pub const MAX_HEADER: usize = 4096;
/// The largest image Core sends (`DesktopFrame::MaxImage`).
pub const MAX_IMAGE: usize = 2 * 1024 * 1024;

/// What a binary frame is for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BinaryKind {
    /// A `desktop.watch` frame.
    Desktop { watch_id: String, desk_id: String },
    /// The phone's legacy `mirror.start` frame.
    Mirror { session_id: String },
}

/// One split binary frame; `image` borrows the received bytes.
#[derive(Debug, PartialEq, Eq)]
pub struct BinaryFrame<'a> {
    pub kind: BinaryKind,
    pub image: &'a [u8],
}

/// Why a binary message was dropped (the names tests/vectors/binary-frames.json uses).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BinaryError {
    Short,
    HeaderSize,
    Truncated,
    HeaderJson,
    Kind,
    Length,
    ImageSize,
    Fields,
}

impl BinaryError {
    pub fn as_str(self) -> &'static str {
        match self {
            BinaryError::Short => "short",
            BinaryError::HeaderSize => "header_size",
            BinaryError::Truncated => "truncated",
            BinaryError::HeaderJson => "header_json",
            BinaryError::Kind => "kind",
            BinaryError::Length => "length",
            BinaryError::ImageSize => "image_size",
            BinaryError::Fields => "fields",
        }
    }
}

/// Splits `[u32 BE header length][JSON header ≤ 4096][JPEG ≤ 2 MiB]`, as TS `splitFrame` does.
pub fn split_binary(bytes: &[u8]) -> Result<BinaryFrame<'_>, BinaryError> {
    if bytes.len() < 5 {
        return Err(BinaryError::Short);
    }
    let header_len = u32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) as usize;
    if header_len == 0 || header_len > MAX_HEADER {
        return Err(BinaryError::HeaderSize);
    }
    if bytes.len() <= 4 + header_len {
        return Err(BinaryError::Truncated);
    }
    let Ok(Value::Object(h)) = serde_json::from_slice::<Value>(&bytes[4..4 + header_len]) else {
        return Err(BinaryError::HeaderJson);
    };
    let t = h.get("t").and_then(Value::as_str);
    if t != Some("desktop.frame") && t != Some("mirror.frame") {
        return Err(BinaryError::Kind);
    }
    let image = &bytes[4 + header_len..];
    if image.len() > MAX_IMAGE {
        return Err(BinaryError::ImageSize);
    }
    if h.get("len").and_then(integer) != Some(image.len() as i64) {
        return Err(BinaryError::Length);
    }
    let field = |k: &str| {
        h.get(k)
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    };
    let kind = if t == Some("desktop.frame") {
        match (field("watch_id"), field("desk_id")) {
            (Some(watch_id), Some(desk_id)) => BinaryKind::Desktop { watch_id, desk_id },
            _ => return Err(BinaryError::Fields),
        }
    } else {
        match field("session_id") {
            Some(session_id) => BinaryKind::Mirror { session_id },
            None => return Err(BinaryError::Fields),
        }
    };
    Ok(BinaryFrame { kind, image })
}
