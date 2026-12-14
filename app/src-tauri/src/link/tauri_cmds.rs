//! The Tauri commands TauriLink calls (`link_connect`, `link_call`, `link_close`) over the
//! app-wide [`Link`]. Rust owns the socket and the admin key; the webview gets results, events
//! (`link://event`) and typed link states (`link://state`, `{state, retryInMs?, attempt?}`) only.
//! F06: `link_send`, `link_watch` and the outbox commands; `link://outbox` carries its items.

use std::collections::BTreeMap;
use std::sync::Arc;

use serde_json::Value;
use tauri::{AppHandle, Emitter as _, Runtime, State, Window};

use super::manager::{Emitter, Link, LinkErr, SendOutcome, StatePayload};
use super::outbox::{OutboxItem, OutboxMessage};

pub const EVENT: &str = "link://event";
pub const STATE: &str = "link://state";
pub const OUTBOX: &str = "link://outbox";
/// The commands build.rs declares and capabilities/main.json grants.
pub const COMMANDS: [&str; 8] = [
    "link_connect",
    "link_call",
    "link_close",
    "link_send",
    "link_watch",
    "link_outbox",
    "link_outbox_retry",
    "link_outbox_discard",
];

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
pub async fn link_call(
    link: State<'_, Arc<Link>>,
    method: String,
    params: Value,
) -> Result<Value, LinkErr> {
    link.call(&method, params).await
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

/// This window lets go of the link; the last window closes it.
#[tauri::command]
pub async fn link_close<R: Runtime>(
    window: Window<R>,
    link: State<'_, Arc<Link>>,
) -> Result<(), LinkErr> {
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
