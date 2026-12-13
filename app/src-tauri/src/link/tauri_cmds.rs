//! The Tauri commands TauriLink calls (`link_connect`, `link_call`, `link_close`) and the
//! reconnect loop. Rust owns the socket and the admin key; the webview gets results, events
//! (`link://event`) and link states (`link://state`) only.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use futures_util::future::BoxFuture;
use serde::Serialize;
use serde_json::Value;
use tauri::async_runtime::spawn;
use tauri::{AppHandle, Emitter, Runtime, State};
use tokio::sync::Mutex;

use super::backoff::control_delay_ms;
use super::control::{CallError, CloseReason, ControlConn};
use crate::config;

pub const EVENT: &str = "link://event";
pub const STATE: &str = "link://state";

/// What a command rejects with: `{code, message, state?}`. `state` is the link state the
/// failure leaves behind, so TauriLink can show it without guessing.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct LinkErr {
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub state: Option<&'static str>,
}

impl LinkErr {
    fn offline(message: impl Into<String>) -> Self {
        LinkErr {
            code: "offline".into(),
            message: message.into(),
            state: Some("offline"),
        }
    }
    fn no_key(message: impl Into<String>) -> Self {
        LinkErr {
            code: "no_admin_key".into(),
            message: message.into(),
            state: Some("no_token"),
        }
    }
}

impl From<CallError> for LinkErr {
    fn from(e: CallError) -> Self {
        match e {
            CallError::Core { code, message } => LinkErr {
                code,
                message,
                state: None,
            },
            CallError::Timeout => LinkErr {
                code: "timeout".into(),
                message: String::new(),
                state: None,
            },
            CallError::Closed => LinkErr::offline("connection lost"),
        }
    }
}

/// The link state the control socket shows after it closed. On the control socket any 1008
/// means Core refused the key (F04: "unauthorized", or "loopback only"), so the user must act;
/// anything else is offline and reconnects.
pub fn state_after_close(reason: &CloseReason) -> &'static str {
    match reason {
        CloseReason::Unauthorized | CloseReason::Policy(_) => "no_token",
        CloseReason::Open | CloseReason::Lost => "offline",
    }
}

/// The app-wide link: at most one connection, and a generation that `link_close` bumps so a
/// stale reconnect loop stops.
#[derive(Default)]
pub struct Link {
    conn: Mutex<Option<ControlConn>>,
    generation: AtomicU64,
    reconnecting: Mutex<bool>,
}

fn jitter() -> f64 {
    let n = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.subsec_nanos())
        .unwrap_or(0);
    f64::from(n % 1000) / 1000.0
}

fn resolve() -> Result<config::Resolved, LinkErr> {
    let vars: HashMap<String, String> = std::env::vars().collect();
    config::resolve(&vars, cfg!(windows)).map_err(LinkErr::no_key)
}

impl Link {
    async fn current(&self) -> Option<ControlConn> {
        self.conn
            .lock()
            .await
            .clone()
            .filter(|c| c.close_reason() == CloseReason::Open)
    }

    /// Boxed because open → pump → reconnect → open is recursive.
    fn open<'a, R: Runtime>(
        self: &'a Arc<Self>,
        app: &'a AppHandle<R>,
    ) -> BoxFuture<'a, Result<(), LinkErr>> {
        Box::pin(self.open_inner(app))
    }

    async fn open_inner<R: Runtime>(self: &Arc<Self>, app: &AppHandle<R>) -> Result<(), LinkErr> {
        if self.current().await.is_some() {
            return Ok(());
        }
        let resolved = resolve()?;
        let generation = self.generation.load(Ordering::SeqCst);
        let (conn, mut events) = ControlConn::connect(&resolved.url())
            .await
            .map_err(LinkErr::offline)?;
        *self.conn.lock().await = Some(conn.clone());
        let _ = app.emit(STATE, "connected");
        let (link, app) = (Arc::clone(self), app.clone());
        spawn(async move {
            while let Some(ev) = events.recv().await {
                let _ = app.emit(EVENT, ev);
            }
            let reason = conn.closed().await;
            if link.generation.load(Ordering::SeqCst) != generation {
                return;
            }
            let state = state_after_close(&reason);
            let _ = app.emit(STATE, state);
            if state == "no_token" {
                return;
            }
            link.reconnect(app).await;
        });
        Ok(())
    }

    /// Retries with backoff until connected, closed, or refused.
    async fn reconnect<R: Runtime>(self: Arc<Self>, app: AppHandle<R>) {
        {
            let mut busy = self.reconnecting.lock().await;
            if *busy {
                return;
            }
            *busy = true;
        }
        let generation = self.generation.load(Ordering::SeqCst);
        let mut attempt = 0u32;
        loop {
            tokio::time::sleep(Duration::from_millis(
                control_delay_ms(attempt, jitter()) as u64
            ))
            .await;
            if self.generation.load(Ordering::SeqCst) != generation {
                break;
            }
            match self.open(&app).await {
                Ok(()) => break,
                Err(e) if e.code == "no_admin_key" => {
                    let _ = app.emit(STATE, "no_token");
                    break;
                }
                Err(_) => attempt = attempt.saturating_add(1),
            }
        }
        *self.reconnecting.lock().await = false;
    }
}

#[tauri::command]
pub async fn link_connect<R: Runtime>(
    app: AppHandle<R>,
    link: State<'_, Arc<Link>>,
) -> Result<(), LinkErr> {
    let link = Arc::clone(&link);
    match link.open(&app).await {
        Ok(()) => Ok(()),
        Err(e) => {
            if e.code == "offline" {
                spawn(Arc::clone(&link).reconnect(app));
            }
            Err(e)
        }
    }
}

#[tauri::command]
pub async fn link_call(
    link: State<'_, Arc<Link>>,
    method: String,
    params: Value,
) -> Result<Value, LinkErr> {
    let conn = link
        .current()
        .await
        .ok_or_else(|| LinkErr::offline("not connected"))?;
    Ok(conn.call(&method, params, None).await?)
}

#[tauri::command]
pub async fn link_close(link: State<'_, Arc<Link>>) -> Result<(), LinkErr> {
    link.generation.fetch_add(1, Ordering::SeqCst);
    if let Some(conn) = link.conn.lock().await.take() {
        conn.close().await;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn call_errors_map_to_what_taurilink_expects() {
        let core = LinkErr::from(CallError::Core {
            code: "forbidden".into(),
            message: "admin only".into(),
        });
        assert_eq!((core.code.as_str(), core.state), ("forbidden", None));
        assert_eq!(LinkErr::from(CallError::Closed).state, Some("offline"));
        assert_eq!(LinkErr::from(CallError::Timeout).code, "timeout");
        let json = serde_json::to_value(LinkErr::no_key("x")).unwrap();
        assert_eq!(json["state"], "no_token");
        assert!(serde_json::to_value(core).unwrap().get("state").is_none());
    }
}
