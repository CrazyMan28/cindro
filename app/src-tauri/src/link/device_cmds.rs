//! The Tauri commands for the Contract C device link (a remote desktop client pairing with and
//! connecting to Cindro Core): `device_pair`, `device_connect`, `device_call`, `device_close`.
//! Rust holds the device key (OS keychain) and the socket; the webview gets results, events
//! (`device://event`) and typed states (`device://state`, see [`DeviceState`]) only.
//! The S01 UI comes later; these stay small.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter as _, Manager, Runtime, State};
use tokio::sync::Mutex;

use super::control::CallError;
use super::device::{self, DeviceError};
use super::device_conn::{DeviceConn, DeviceConnOpts, DeviceEmitter, DeviceState};
use super::handshake::{PairInfo, Pin, Role};
use super::manager::LinkErr;
use crate::identity::{self, Identity};

pub const STATE: &str = "device://state";
pub const EVENT: &str = "device://event";
/// The commands build.rs declares and capabilities/main.json grants.
pub const COMMANDS: [&str; 4] = [
    "device_pair",
    "device_connect",
    "device_call",
    "device_close",
];

/// The paired server, kept in the app's config dir (its key and fp are public).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SavedLink {
    pub url: String,
    pub fp: String,
    pub server_pk: String,
    pub device_id: String,
    pub name: String,
}

const SAVED: &str = "device_link.json";

/// This build's role: the desktop app is a remote client; Android is a phone.
fn role() -> Role {
    if cfg!(target_os = "android") {
        Role::Phone
    } else {
        Role::Client
    }
}

fn err(code: &str, message: impl Into<String>) -> LinkErr {
    LinkErr {
        code: code.into(),
        message: message.into(),
        state: None,
    }
}

impl From<DeviceError> for LinkErr {
    fn from(e: DeviceError) -> Self {
        match e {
            DeviceError::Unreachable(m) => LinkErr::offline(m),
            DeviceError::Refused { code, .. } => err(&code, "Cindro Core refused this device"),
            DeviceError::Closed { reason, .. } => err("closed", reason),
            DeviceError::ServerProof(p) => err("fp_mismatch", format!("{p:?}")),
            DeviceError::Protocol(m) => err("bad_request", m),
        }
    }
}

/// The app's device identity, read off the async runtime (keychain calls block).
async fn load_identity() -> Result<Arc<Identity>, LinkErr> {
    #[cfg(any(target_os = "linux", target_os = "windows"))]
    {
        tokio::task::spawn_blocking(identity::load_app_identity)
            .await
            .map_err(|e| err("keychain", e.to_string()))?
            .map(Arc::new)
            .map_err(|m| err("keychain", m))
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        Err(err(
            "keychain",
            "the device key is not available on this platform yet",
        ))
    }
}

fn info(name: String) -> PairInfo {
    PairInfo {
        name,
        kind: identity::desktop_kind().into(),
        platform: if cfg!(windows) { "windows" } else { "linux" }.into(),
        machine_id: identity::machine_id().unwrap_or_default(),
    }
}

fn saved_path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, LinkErr> {
    app.path()
        .app_config_dir()
        .map(|d| d.join(SAVED))
        .map_err(|e| err("io", e.to_string()))
}

/// Writes atomically: a temp file renamed over the old one.
fn save(path: &PathBuf, link: &SavedLink) -> Result<(), LinkErr> {
    let io = |e: std::io::Error| err("io", e.to_string());
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(io)?;
    }
    let tmp = path.with_extension("json.tmp");
    let text = serde_json::to_string_pretty(link).map_err(|e| err("io", e.to_string()))?;
    std::fs::write(&tmp, text).map_err(io)?;
    std::fs::rename(&tmp, path).map_err(io)
}

/// Sends DeviceConn's states and events to the webviews.
pub struct TauriDeviceEmitter<R: Runtime>(pub AppHandle<R>);

impl<R: Runtime> DeviceEmitter for TauriDeviceEmitter<R> {
    fn state(&self, s: &DeviceState) {
        let _ = self.0.emit(STATE, s);
    }
    fn event(&self, ev: &Value) {
        let _ = self.0.emit(EVENT, ev);
    }
}

/// The app's one device link.
#[derive(Default)]
pub struct DeviceLink {
    conn: Mutex<Option<DeviceConn>>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PairReply {
    pub device_id: String,
    pub fp: String,
    /// A phone paired although the ack disagreed with the QR fp.
    pub fp_warning: bool,
    pub capabilities: Value,
}

/// Pairs with the code (and the fp, when it came from the QR) from `devices.pair_start`.
#[tauri::command]
pub async fn device_pair<R: Runtime>(
    app: AppHandle<R>,
    host: String,
    code: String,
    fp: Option<String>,
    name: String,
) -> Result<PairReply, LinkErr> {
    let id = load_identity().await?;
    let url = format!("ws://{host}/device/ws");
    let paired = device::pair(&url, &id, &info(name.clone()), &code, fp.as_deref(), role()).await?;
    save(
        &saved_path(&app)?,
        &SavedLink {
            url,
            fp: paired.pin.fp.clone(),
            server_pk: paired.pin.server_pk_b64.clone(),
            device_id: paired.device_id.clone(),
            name,
        },
    )?;
    Ok(PairReply {
        device_id: paired.device_id,
        fp: paired.pin.fp,
        fp_warning: paired.fp_warning.is_some(),
        capabilities: paired.capabilities,
    })
}

/// Starts the supervised link to the paired server (restarting it if it runs).
#[tauri::command]
pub async fn device_connect<R: Runtime>(
    app: AppHandle<R>,
    link: State<'_, Arc<DeviceLink>>,
) -> Result<(), LinkErr> {
    let path = saved_path(&app)?;
    let text = std::fs::read_to_string(&path).map_err(|_| err("not_paired", "pair first"))?;
    let saved: SavedLink = serde_json::from_str(&text).map_err(|e| err("io", e.to_string()))?;
    let id = load_identity().await?;
    let pin = Pin {
        fp: saved.fp,
        server_pk_b64: saved.server_pk,
    };
    let opts = DeviceConnOpts::new(saved.url, info(saved.name), pin, role());
    let mut slot = link.conn.lock().await;
    if let Some(old) = slot.take() {
        old.close().await;
    }
    *slot = Some(DeviceConn::start(
        id,
        opts,
        Arc::new(TauriDeviceEmitter(app.clone())),
    ));
    Ok(())
}

#[tauri::command]
pub async fn device_call(
    link: State<'_, Arc<DeviceLink>>,
    method: String,
    params: Value,
) -> Result<Value, LinkErr> {
    let conn = link
        .conn
        .lock()
        .await
        .clone()
        .ok_or_else(|| LinkErr::offline("not connected"))?;
    let timeout = Some(Duration::from_secs(300));
    conn.call(&method, params, timeout)
        .await
        .map_err(|e: CallError| e.into())
}

#[tauri::command]
pub async fn device_close(link: State<'_, Arc<DeviceLink>>) -> Result<(), LinkErr> {
    if let Some(c) = link.conn.lock().await.take() {
        c.close().await;
    }
    Ok(())
}
