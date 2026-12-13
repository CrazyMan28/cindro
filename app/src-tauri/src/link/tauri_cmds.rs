//! The Tauri commands TauriLink calls (`link_connect`, `link_call`, `link_close`) over the
//! app-wide [`Link`]. Rust owns the socket and the admin key; the webview gets results, events
//! (`link://event`) and typed link states (`link://state`, `{state, retryInMs?, attempt?}`) only.
//! F06: `link_send`, `link_watch` and the outbox commands; `link://outbox` carries its items.
//! F12: `link_frames` gives Rust a window's Tauri `Channel`; binary frames go down it unchanged.

use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex};

use serde_json::Value;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Emitter as _, Manager as _, Runtime, State, Window};

use super::manager::{Emitter, Link, LinkErr, SendOutcome, StatePayload};
use super::outbox::{OutboxItem, OutboxMessage};

pub const EVENT: &str = "link://event";
pub const STATE: &str = "link://state";
pub const OUTBOX: &str = "link://outbox";
/// The commands build.rs declares and capabilities/main.json grants.
pub const COMMANDS: [&str; 9] = [
    "link_connect",
    "link_call",
    "link_close",
    "link_send",
    "link_watch",
    "link_outbox",
    "link_outbox_retry",
    "link_outbox_discard",
    "link_frames",
];

/// F12: each window's frame channel (`link_frames`), by window label.
#[derive(Default)]
pub struct FrameChannels(Mutex<HashMap<String, Channel<InvokeResponseBody>>>);

impl FrameChannels {
    fn set(&self, label: &str, channel: Channel<InvokeResponseBody>) {
        if let Ok(mut m) = self.0.lock() {
            m.insert(label.to_string(), channel);
        }
    }
    fn drop_window(&self, label: &str) {
        if let Ok(mut m) = self.0.lock() {
            m.remove(label);
        }
    }
    /// Sends to one window, or to every window with a channel. A channel whose window is gone
    /// fails to send and is forgotten.
    fn send(&self, to: Option<&str>, bytes: &[u8]) {
        let Ok(mut m) = self.0.lock() else { return };
        let labels: Vec<String> = match to {
            Some(l) => vec![l.to_string()],
            None => m.keys().cloned().collect(),
        };
        for label in labels {
            let Some(ch) = m.get(&label) else { continue };
            if ch.send(InvokeResponseBody::Raw(bytes.to_vec())).is_err() {
                m.remove(&label);
            }
        }
    }
}

/// Sends the link's states and events to the webviews.
pub struct TauriEmitter<R: Runtime>(pub AppHandle<R>);

impl<R: Runtime> Emitter for TauriEmitter<R> {
    fn state(&self, to: Option<&str>, payload: &StatePayload) {
        let _ = match to {
            Some(label) => self.0.emit_to(label, STATE, payload),
            None => self.0.emit(STATE, payload),
        };
    }
    fn event(&self, ev: &Value) {
        let _ = self.0.emit(EVENT, ev);
    }
    fn outbox(&self, items: &[OutboxItem]) {
        let _ = self.0.emit(OUTBOX, items);
    }
    fn frame(&self, to: Option<&str>, bytes: &[u8]) {
        if let Some(channels) = self.0.try_state::<Arc<FrameChannels>>() {
            channels.send(to, bytes);
        }
    }
}

/// Opens the link for this window, or retries now (the backoff starts over). Returns the state
/// it reached; a failure says which state it leaves (`offline`, or `no_token` for the key).
#[tauri::command]
pub async fn link_connect<R: Runtime>(
    window: Window<R>,
    link: State<'_, Arc<Link>>,
) -> Result<StatePayload, LinkErr> {
    link.connect(window.label()).await
}

#[tauri::command]
pub async fn link_call<R: Runtime>(
    window: Window<R>,
    link: State<'_, Arc<Link>>,
    method: String,
    params: Value,
) -> Result<Value, LinkErr> {
    link.call_from(window.label(), &method, params).await
}

/// F12: this window's channel for binary frames (its desktop watches, and the mirror).
#[tauri::command]
pub async fn link_frames<R: Runtime>(
    window: Window<R>,
    channels: State<'_, Arc<FrameChannels>>,
    channel: Channel<InvokeResponseBody>,
) -> Result<(), LinkErr> {
    channels.set(window.label(), channel);
    Ok(())
}

/// session.send through the outbox (`secure` is never queued). `timeZone` is the window's IANA
/// zone, stamped on the item.
#[tauri::command]
pub async fn link_send(
    link: State<'_, Arc<Link>>,
    msg: OutboxMessage,
    secure: Option<bool>,
    time_zone: Option<String>,
) -> Result<SendOutcome, LinkErr> {
    if let Some(zone) = time_zone {
        link.set_time_zone(&zone);
    }
    link.send(msg, secure.unwrap_or(false)).await
}

/// This window's watched sessions; `seen` seeds the cursor from its loaded history.
#[tauri::command]
pub async fn link_watch<R: Runtime>(
    window: Window<R>,
    link: State<'_, Arc<Link>>,
    ids: Vec<String>,
    seen: Option<BTreeMap<String, i64>>,
) -> Result<(), LinkErr> {
    link.watch(window.label(), ids, seen.unwrap_or_default())
        .await;
    Ok(())
}

#[tauri::command]
pub async fn link_outbox(link: State<'_, Arc<Link>>) -> Result<Vec<OutboxItem>, LinkErr> {
    Ok(link.outbox_items())
}

#[tauri::command]
pub async fn link_outbox_retry(
    link: State<'_, Arc<Link>>,
    request_id: String,
) -> Result<(), LinkErr> {
    link.outbox_retry(&request_id).await
}

#[tauri::command]
pub async fn link_outbox_discard(
    link: State<'_, Arc<Link>>,
    request_id: String,
) -> Result<bool, LinkErr> {
    Ok(link.outbox_discard(&request_id))
}

/// F12: a window went away (closed, crashed, or navigated off) without its own link_close: its
/// frame channel goes, and its share of the link (Link::close unwatches its desktop watches).
pub async fn window_closed<R: Runtime>(app: &AppHandle<R>, label: &str) {
    if let Some(channels) = app.try_state::<Arc<FrameChannels>>() {
        channels.drop_window(label);
    }
    let Some(link) = app.try_state::<Arc<Link>>() else {
        return;
    };
    let link = Arc::clone(&link);
    if link.holds(label) {
        link.close(label).await;
    }
}

/// This window lets go of the link; the last window closes it.
#[tauri::command]
pub async fn link_close<R: Runtime>(
    window: Window<R>,
    link: State<'_, Arc<Link>>,
    channels: State<'_, Arc<FrameChannels>>,
) -> Result<(), LinkErr> {
    channels.drop_window(window.label());
    link.close(window.label()).await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::super::control::CallError;
    use super::super::manager::LinkState;
    use super::*;

    #[test]
    fn call_errors_map_to_what_taurilink_expects() {
        let core = LinkErr::from(CallError::Core {
            code: "forbidden".into(),
            message: "admin only".into(),
        });
        assert_eq!((core.code.as_str(), core.state), ("forbidden", None));
        assert_eq!(
            LinkErr::from(CallError::Closed).state,
            Some(LinkState::Offline)
        );
        assert_eq!(LinkErr::from(CallError::Timeout).code, "timeout");
        let json = serde_json::to_value(LinkErr::no_key("x")).unwrap();
        assert_eq!(json["state"], "no_token");
        assert!(serde_json::to_value(core).unwrap().get("state").is_none());
    }
}
