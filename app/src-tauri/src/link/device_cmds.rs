//! The Tauri commands for the Contract C device link (a remote desktop client pairing with and
//! connecting to Cindro Core): `device_pair`, `device_connect`, `device_call`, `device_close`,
//! and for S01's Connect and the app's start `device_saved` (which server is paired: its address,
//! never its key or fp) and `device_forget` ("Use this PC").
//! Rust holds the device key (OS keychain), the pin and the socket; the webview gets results,
//! events (`device://event`) and typed states (`device://state`, see [`DeviceState`]) only.

use std::path::{Path, PathBuf};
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
pub const COMMANDS: [&str; 6] = [
    "device_pair",
    "device_connect",
    "device_call",
    "device_close",
    "device_saved",
    "device_forget",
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
pub fn save_link(path: &Path, link: &SavedLink) -> Result<(), LinkErr> {
    let io = |e: std::io::Error| err("io", e.to_string());
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(io)?;
    }
    let tmp = path.with_extension("json.tmp");
    let text = serde_json::to_string_pretty(link).map_err(|e| err("io", e.to_string()))?;
    std::fs::write(&tmp, text).map_err(io)?;
    std::fs::rename(&tmp, path).map_err(io)
}

/// The saved pairing, or `None` when there is none or it can't be read (the app then starts on
/// this computer's Core, never blank).
pub fn read_saved(path: &Path) -> Option<SavedLink> {
    let text = std::fs::read_to_string(path).ok()?;
    serde_json::from_str(&text).ok()
}

/// Drops the saved pairing; nothing saved is fine.
pub fn forget_saved(path: &Path) -> Result<(), LinkErr> {
    match std::fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(err("io", e.to_string())),
    }
}

/// `host:port` from the saved `ws://host:port/device/ws`.
pub fn host_of(url: &str) -> Option<String> {
    let rest = url
        .strip_prefix("ws://")
        .or_else(|| url.strip_prefix("wss://"))?;
    let host = rest.split('/').next()?;
    (!host.is_empty()).then(|| host.to_string())
}

/// Whether a new pairing reached the Core this app was paired with before (same fp): the app
/// keeps what it saved from that Core, and clears it for a new one.
pub fn same_core(previous: Option<&SavedLink>, fp: &str) -> bool {
    previous.is_some_and(|p| p.fp == fp)
}

/// What the webview may know about the paired server: where it is, and this device's id.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SavedServer {
    pub host: String,
    pub device_id: String,
    pub name: String,
}

pub fn saved_server(link: &SavedLink) -> SavedServer {
    SavedServer {
        host: host_of(&link.url).unwrap_or_default(),
        device_id: link.device_id.clone(),
        name: link.name.clone(),
    }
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
    /// The pairing reached the same Core as the saved one (S01: keep or clear the app's cache).
    pub same_core: bool,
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
    let path = saved_path(&app)?;
    let same = same_core(read_saved(&path).as_ref(), &paired.pin.fp);
    save_link(
        &path,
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
        same_core: same,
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

/// The paired server, if any (address and this device's id; the pin stays here).
#[tauri::command]
pub async fn device_saved<R: Runtime>(app: AppHandle<R>) -> Result<Option<SavedServer>, LinkErr> {
    Ok(read_saved(&saved_path(&app)?).as_ref().map(saved_server))
}

/// Forgets the paired server and stops its link: the app goes back to this computer's Core.
#[tauri::command]
pub async fn device_forget<R: Runtime>(
    app: AppHandle<R>,
    link: State<'_, Arc<DeviceLink>>,
) -> Result<(), LinkErr> {
    if let Some(c) = link.conn.lock().await.take() {
        c.close().await;
    }
    forget_saved(&saved_path(&app)?)
}
