//! Desktop bootstrap natives (F11): launch flags, the single-instance lock and what the running
//! app does with a launch. The binary keeps the name `cindro-sidebar` and the Qt app's flags and
//! IPC, so the Sway keybind, the KDE applet and jarvis-launch.vbs keep working (ARCHITECTURE §7).
//!
//! A launch reaches the [`Hub`]: a second launch through the single-instance listener (which
//! starts serving as soon as the lock is taken, before Tauri is up), the first launch's own
//! `--toggle`/`--voice`/`--hotkey` from setup. Window work runs on the main thread through a
//! [`Host`]; what the UI should hear waits until the UI calls `instance_ready`.

pub mod hotkey;
pub mod launch_flags;
pub mod popout;
pub mod single_instance;

use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

use self::launch_flags::UiFlags;
use self::single_instance::{valid_hotkey, Command, Reply};

/// The UI hears launches on this event (`src/native/index.ts`).
pub const INSTANCE_EVENT: &str = "instance://command";

/// The flags the UI opens on (`launchFlags()` in `src/native/index.ts`).
#[tauri::command]
pub fn launch_flags(flags: State<'_, UiFlags>) -> UiFlags {
    flags.inner().clone()
}

/// The UI listens now: returns what arrived before, and from now on emits `INSTANCE_EVENT`.
#[tauri::command]
pub fn instance_ready(hub: State<'_, Arc<Hub>>) -> Vec<Value> {
    hub.ui_ready()
}

/// What a launch does to the main window.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WindowAction {
    /// Unminimize, show and focus.
    Present,
    Hide,
    Nothing,
}

/// Qt's `WindowController::toggleVisibility`: a toggle hides a window that is shown and not
/// minimized, and presents it otherwise. A first launch (`cold`) never hides: its window has
/// only just opened.
pub fn window_action(cmd: &Command, visible: bool, minimized: bool, cold: bool) -> WindowAction {
    match cmd {
        Command::Hotkey(_) => WindowAction::Nothing,
        Command::Toggle if !cold && visible && !minimized => WindowAction::Hide,
        _ => WindowAction::Present,
    }
}

/// What the UI hears for a command; `shown` is how the window ended (toggle only).
pub fn payload(cmd: &Command, shown: bool) -> Value {
    match cmd {
        Command::Present => json!({ "command": "present" }),
        Command::Voice => json!({ "command": "voice" }),
        Command::Toggle => json!({ "command": "toggle", "shown": shown }),
        Command::Hotkey(combo) => json!({ "command": "hotkey", "combo": combo }),
    }
}

/// The main window and the webview, as the hub sees them.
pub trait Host: Send + Sync + 'static {
    /// Runs `f` on the main (UI) thread.
    fn on_main(&self, f: Box<dyn FnOnce() + Send>);
    /// The main window's `(visible, minimized)`.
    fn view(&self) -> (bool, bool);
    fn apply(&self, action: WindowAction);
    /// Sends `INSTANCE_EVENT` to the UI.
    fn emit(&self, payload: Value);
}

#[derive(Default)]
struct HubState {
    host: Option<Arc<dyn Host>>,
    /// Forwarded launches that came before the app was up.
    early: Vec<Command>,
    ui_ready: bool,
    /// Payloads for the UI before it listened.
    for_ui: Vec<Value>,
}

/// Where launches go (see the module docs).
pub struct Hub {
    state: Mutex<HubState>,
    hotkey_dir: PathBuf,
    log_ui: bool,
}

impl Hub {
    /// `hotkey_dir`: where `hotkey.json` goes (the app config dir). `log_ui`: print
    /// `uistate:window shown|hidden` after each launch is applied (`--log-ui`).
    pub fn new(hotkey_dir: PathBuf, log_ui: bool) -> Arc<Hub> {
        Arc::new(Hub {
            state: Mutex::new(HubState::default()),
            hotkey_dir,
            log_ui,
        })
    }

    fn lock(&self) -> MutexGuard<'_, HubState> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// A launch forwarded by a second process. Present, voice and toggle are answered once
    /// scheduled; a hotkey only once it is saved.
    pub fn handle(self: &Arc<Self>, cmd: Command) -> Reply {
        if let Command::Hotkey(combo) = &cmd {
            return self.hotkey(combo);
        }
        let host = {
            let mut s = self.lock();
            match &s.host {
                Some(h) => Arc::clone(h),
                None => {
                    s.early.push(cmd);
                    return Reply::Ok;
                }
            }
        };
        self.apply(host, cmd, false);
        Reply::Ok
    }

    /// The app is up: applies the first launch's own command (which never hides the window),
    /// then whatever second launches sent meanwhile.
    pub fn attach(self: &Arc<Self>, host: Arc<dyn Host>, first: Command) {
        match &first {
            Command::Hotkey(combo) => {
                if self.hotkey(combo) == Reply::Invalid {
                    eprintln!("cindro-sidebar: --hotkey {combo} was not saved");
                }
            }
            _ => self.apply(Arc::clone(&host), first, true),
        }
        let early = {
            let mut s = self.lock();
            s.host = Some(Arc::clone(&host));
            std::mem::take(&mut s.early)
        };
        for cmd in early {
            self.apply(Arc::clone(&host), cmd, false);
        }
    }

    /// The UI listens: what it missed, oldest first. Later payloads are emitted.
    pub fn ui_ready(&self) -> Vec<Value> {
        let mut s = self.lock();
        s.ui_ready = true;
        std::mem::take(&mut s.for_ui)
    }

    fn deliver(&self, payload: Value) {
        let host = {
            let mut s = self.lock();
            if !s.ui_ready {
                s.for_ui.push(payload);
                return;
            }
            s.host.clone()
        };
        if let Some(h) = host {
            h.emit(payload);
        }
    }

    fn hotkey(&self, combo: &str) -> Reply {
        if !valid_hotkey(combo) || hotkey::save(&self.hotkey_dir, combo).is_err() {
            return Reply::Invalid;
        }
        self.deliver(payload(&Command::Hotkey(combo.to_string()), true));
        Reply::Ok
    }

    /// Window work on the main thread, then the payload. A cold plain launch tells the UI
    /// nothing: it opened on its own.
    fn apply(self: &Arc<Self>, host: Arc<dyn Host>, cmd: Command, cold: bool) {
        let hub = Arc::clone(self);
        let main = Arc::clone(&host);
        host.on_main(Box::new(move || {
            let (visible, minimized) = main.view();
            let action = window_action(&cmd, visible, minimized, cold);
            main.apply(action);
            // From the action, not a second look: the window applies it asynchronously.
            let shown = match action {
                WindowAction::Present => true,
                WindowAction::Hide => false,
                WindowAction::Nothing => visible && !minimized,
            };
            if hub.log_ui {
                eprintln!("uistate:window {}", if shown { "shown" } else { "hidden" });
            }
            if !(cold && cmd == Command::Present) {
                hub.deliver(payload(&cmd, shown));
            }
        }));
    }
}

/// The real host: the `main` webview window of a running app.
pub struct TauriHost<R: Runtime>(pub AppHandle<R>);

impl<R: Runtime> Host for TauriHost<R> {
    fn on_main(&self, f: Box<dyn FnOnce() + Send>) {
        if let Err(e) = self.0.run_on_main_thread(f) {
            eprintln!("cindro-sidebar: could not reach the window: {e}");
        }
    }

    fn view(&self) -> (bool, bool) {
        match self.0.get_webview_window("main") {
            Some(w) => (
                w.is_visible().unwrap_or(false),
                w.is_minimized().unwrap_or(false),
            ),
            None => (false, false),
        }
    }

    fn apply(&self, action: WindowAction) {
        let Some(w) = self.0.get_webview_window("main") else {
            return;
        };
        match action {
            WindowAction::Present => {
                // Mobile windows have no minimized state (and no unminimize).
                #[cfg(desktop)]
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
            WindowAction::Hide => {
                let _ = w.hide();
            }
            WindowAction::Nothing => {}
        }
    }

    fn emit(&self, payload: Value) {
        let _ = self.0.emit(INSTANCE_EVENT, payload);
    }
}
