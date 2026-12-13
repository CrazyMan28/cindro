//! Desktop bootstrap natives (F11): launch flags and the single-instance lock. The binary keeps
//! the name `cindro-sidebar` and the Qt app's flags and IPC, so the Sway keybind, the KDE
//! applet and jarvis-launch.vbs keep working (ARCHITECTURE §7).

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

/// The event payload for a command.
pub fn payload(cmd: &Command) -> Value {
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
    let _ = app.emit(INSTANCE_EVENT, payload(&cmd));
    Reply::Ok
}
