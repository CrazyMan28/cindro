//! The Tauri commands TauriLink calls (`link_connect`, `link_call`, `link_close`) over the
//! app-wide [`Link`]. Rust owns the socket and the admin key; the webview gets results, events
//! (`link://event`) and typed link states (`link://state`, `{state, retryInMs?, attempt?}`) only.

use std::sync::Arc;

use serde_json::Value;
use tauri::{AppHandle, Emitter as _, Runtime, State, Window};

use super::manager::{Emitter, Link, LinkErr, StatePayload};

pub const EVENT: &str = "link://event";
pub const STATE: &str = "link://state";
/// The commands build.rs declares and capabilities/main.json grants.
pub const COMMANDS: [&str; 3] = ["link_connect", "link_call", "link_close"];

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
