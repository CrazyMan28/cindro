//! Desktop bootstrap natives (F11): launch flags and the single-instance lock. The binary keeps
//! the name `cindro-sidebar` and the Qt app's flags and IPC, so the Sway keybind, the KDE
//! applet and jarvis-launch.vbs keep working (ARCHITECTURE §7).

pub mod hotkey;
pub mod launch_flags;
pub mod single_instance;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

use self::launch_flags::UiFlags;
use self::single_instance::{valid_hotkey, Command, Reply};

/// The UI hears forwarded launches on this event (`src/native/index.ts`).
pub const INSTANCE_EVENT: &str = "instance://command";

/// The flags the UI opens on (`launchFlags()` in `src/native/index.ts`).
#[tauri::command]
pub fn launch_flags(flags: State<'_, UiFlags>) -> UiFlags {
    flags.inner().clone()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WindowAction {
    Present,
    Hide,
    Nothing,
}

pub fn window_action(cmd: &Command, visible: bool, minimized: bool, _cold: bool) -> WindowAction {
    match cmd {
        Command::Toggle if visible && !minimized => WindowAction::Hide,
        Command::Hotkey(_) => WindowAction::Nothing,
        _ => WindowAction::Present,
    }
}

pub trait Host: Send + Sync + 'static {
    fn on_main(&self, f: Box<dyn FnOnce() + Send>);
    fn view(&self) -> (bool, bool);
    fn apply(&self, action: WindowAction);
    fn emit(&self, payload: Value);
}

pub struct Hub;

impl Hub {
    pub fn new(_hotkey_dir: std::path::PathBuf, _log_ui: bool) -> std::sync::Arc<Hub> {
        std::sync::Arc::new(Hub)
    }
    pub fn handle(&self, _cmd: Command) -> Reply {
        Reply::Ok
    }
    pub fn attach(&self, _host: std::sync::Arc<dyn Host>, _first: Command) {}
    pub fn ui_ready(&self) -> Vec<Value> {
        Vec::new()
    }
}

/// The event payload for a command.
pub fn payload(cmd: &Command, _shown: bool) -> Value {
    match cmd {
        Command::Present => json!({ "command": "present" }),
        Command::Voice => json!({ "command": "voice" }),
        Command::Toggle => json!({ "command": "toggle" }),
        Command::Hotkey(combo) => json!({ "command": "hotkey", "combo": combo }),
    }
}

/// Applies a command from a second launch to the main window and tells the UI.
pub fn on_instance_command<R: Runtime>(app: &AppHandle<R>, cmd: Command) -> Reply {
    if let Command::Hotkey(combo) = &cmd {
        if !valid_hotkey(combo) {
            return Reply::Invalid;
        }
    }
    if let Some(window) = app.get_webview_window("main") {
        let shown = window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(false);
        let focused = window.is_focused().unwrap_or(false);
        match cmd {
            Command::Toggle if shown && focused => {
                let _ = window.hide();
            }
            Command::Hotkey(_) => {}
            _ => {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }
    }
    let _ = app.emit(INSTANCE_EVENT, payload(&cmd, true));
    Reply::Ok
}
