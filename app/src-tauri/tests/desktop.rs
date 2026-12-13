//! F11: what the running app does with a launch (ARCHITECTURE §7 `single_instance`), without a
//! window: a fake `Host` stands in for the main window and the webview.
//! - toggle hides only a window that is shown and not minimized, and only when forwarded (Qt's
//!   `WindowController::toggleVisibility`); a first launch with `--toggle` or `--voice` shows.
//! - commands that arrive before the app is up are applied once it is; what the UI should hear
//!   waits until it calls `instance_ready` (the payloads match tests/vectors/instance-command.json).
//! - a valid hotkey is saved to `hotkey.json` before the answer is `ok`.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use cindro_sidebar_lib::desktop::hotkey;
use cindro_sidebar_lib::desktop::single_instance::{Command, Reply};
use cindro_sidebar_lib::desktop::{payload, window_action, Host, Hub, WindowAction};
use serde_json::{json, Value};

#[test]
fn toggle_hides_only_a_shown_window_and_only_when_forwarded() {
    use WindowAction::{Hide, Nothing, Present};
    // (visible, minimized) → forwarded toggle
    assert_eq!(window_action(&Command::Toggle, true, false, false), Hide);
    assert_eq!(window_action(&Command::Toggle, true, true, false), Present);
    assert_eq!(
        window_action(&Command::Toggle, false, false, false),
        Present
    );
    assert_eq!(window_action(&Command::Toggle, false, true, false), Present);
    // A first launch never hides.
    for (v, m) in [(true, false), (true, true), (false, false)] {
        assert_eq!(window_action(&Command::Toggle, v, m, true), Present);
        assert_eq!(window_action(&Command::Voice, v, m, true), Present);
        assert_eq!(window_action(&Command::Present, v, m, false), Present);
        assert_eq!(window_action(&Command::Voice, v, m, false), Present);
        assert_eq!(
            window_action(&Command::Hotkey("Win+Space".into()), v, m, false),
            Nothing
        );
    }
}

fn vectors() -> Value {
    let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/vectors/instance-command.json");
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

#[test]
fn payloads_match_the_shared_vectors() {
    for c in vectors()["valid"].as_array().unwrap() {
        let line = c["line"].as_str().unwrap();
        let cmd = Command::parse_line(line.as_bytes()).expect(line);
        let shown = c["shown"].as_bool().unwrap();
        assert_eq!(payload(&cmd, shown), c["payload"], "{line}");
    }
}

#[derive(Default)]
struct Fake {
    visible: Mutex<bool>,
    minimized: Mutex<bool>,
    applied: Mutex<Vec<WindowAction>>,
    emitted: Mutex<Vec<Value>>,
}

impl Fake {
    fn shown() -> Arc<Fake> {
        let f = Fake::default();
        *f.visible.lock().unwrap() = true;
        Arc::new(f)
    }
    fn emitted(&self) -> Vec<Value> {
        self.emitted.lock().unwrap().clone()
    }
}

impl Host for Fake {
    fn on_main(&self, f: Box<dyn FnOnce() + Send>) {
        f();
    }
    fn view(&self) -> (bool, bool) {
        (
            *self.visible.lock().unwrap(),
            *self.minimized.lock().unwrap(),
        )
    }
    fn apply(&self, action: WindowAction) {
        match action {
            WindowAction::Present => {
                *self.visible.lock().unwrap() = true;
                *self.minimized.lock().unwrap() = false;
            }
            WindowAction::Hide => *self.visible.lock().unwrap() = false,
            WindowAction::Nothing => {}
        }
        self.applied.lock().unwrap().push(action);
    }
    fn emit(&self, payload: Value) {
        self.emitted.lock().unwrap().push(payload);
    }
}

fn dir(tag: &str) -> PathBuf {
    static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let n = N.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let d = std::env::temp_dir().join(format!("cindro-hub-{tag}-{}-{n}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    d
}

#[test]
fn early_commands_wait_for_the_app_and_payloads_wait_for_the_ui() {
    let hub = Hub::new(dir("early"), false);
    // A second launch arrives before the AppHandle exists: answered, and applied later.
    assert_eq!(hub.handle(Command::Toggle), Reply::Ok);
    let host = Fake::shown();
    hub.attach(host.clone(), Command::Present);
    // The window was shown, so the forwarded toggle hid it; the plain first launch says nothing.
    assert_eq!(
        *host.applied.lock().unwrap(),
        vec![WindowAction::Present, WindowAction::Hide]
    );
    assert!(
        host.emitted().is_empty(),
        "nothing is emitted before the UI listens"
    );
    assert_eq!(
        hub.ui_ready(),
        vec![json!({"command": "toggle", "shown": false})]
    );
    // From now on, straight to the UI.
    assert_eq!(hub.handle(Command::Toggle), Reply::Ok);
    assert_eq!(
        host.emitted(),
        vec![json!({"command": "toggle", "shown": true})]
    );
    assert_eq!(hub.handle(Command::Voice), Reply::Ok);
    assert_eq!(host.emitted()[1], json!({"command": "voice"}));
    assert!(
        hub.ui_ready().is_empty(),
        "a reloaded page gets nothing twice"
    );
}

#[test]
fn a_first_launch_with_toggle_or_voice_shows_the_window() {
    for (first, said) in [
        (Command::Toggle, json!({"command": "toggle", "shown": true})),
        (Command::Voice, json!({"command": "voice"})),
    ] {
        let hub = Hub::new(dir("cold"), false);
        let host = Fake::shown();
        hub.attach(host.clone(), first);
        assert!(*host.visible.lock().unwrap());
        assert_eq!(*host.applied.lock().unwrap(), vec![WindowAction::Present]);
        assert_eq!(hub.ui_ready(), vec![said]);
    }
}

#[test]
fn a_valid_hotkey_is_saved_before_ok_and_an_invalid_one_is_not() {
    let d = dir("hotkey");
    let hub = Hub::new(d.clone(), false);
    let host = Fake::shown();
    hub.attach(host.clone(), Command::Present);
    assert_eq!(
        hub.handle(Command::Hotkey("Ctrl+Banana".into())),
        Reply::Invalid
    );
    assert_eq!(hotkey::load(&d), None);
    assert_eq!(
        hub.handle(Command::Hotkey("Ctrl+Alt+Space".into())),
        Reply::Ok
    );
    assert_eq!(hotkey::load(&d).as_deref(), Some("Ctrl+Alt+Space"));
    let saved: Value =
        serde_json::from_str(&std::fs::read_to_string(d.join(hotkey::HOTKEY_FILE)).unwrap())
            .unwrap();
    assert_eq!(saved, json!({"hotkey": "Ctrl+Alt+Space"}));
    assert_eq!(
        hub.ui_ready(),
        vec![json!({"command": "hotkey", "combo": "Ctrl+Alt+Space"})]
    );
    // The window is left alone.
    assert_eq!(*host.applied.lock().unwrap(), vec![WindowAction::Present]);
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_hotkey_that_cannot_be_saved_is_invalid() {
    let d = dir("unsaveable");
    std::fs::write(&d, b"a file where the config dir should be").unwrap();
    let hub = Hub::new(d.clone(), false);
    assert_eq!(
        hub.handle(Command::Hotkey("Win+Space".into())),
        Reply::Invalid
    );
    let _ = std::fs::remove_file(&d);
}

#[test]
fn a_first_launch_hotkey_is_saved_too() {
    let d = dir("cold-hotkey");
    let hub = Hub::new(d.clone(), false);
    hub.attach(Fake::shown(), Command::Hotkey("Win+J".into()));
    assert_eq!(hotkey::load(&d).as_deref(), Some("Win+J"));
    let hub = Hub::new(dir("cold-bad-hotkey"), false);
    hub.attach(Fake::shown(), Command::Hotkey("J".into()));
    assert!(hub.ui_ready().is_empty());
    let _ = std::fs::remove_dir_all(&d);
}
