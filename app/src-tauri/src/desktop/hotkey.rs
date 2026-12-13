//! The saved global hotkey (F11 writes it; N02 registers it). A valid `--hotkey <combo>`, from a
//! first launch or forwarded by a second one, is written to `hotkey.json` in the app config dir
//! (`{"hotkey": "Ctrl+Alt+Space"}`) before the launch is answered `ok`, as the Qt shell saved
//! it to QSettings before answering. Validation is `single_instance::valid_hotkey` (Qt's
//! `WindowController::parseHotkey`).

use std::io;
use std::path::{Path, PathBuf};

use serde_json::{json, Value};

pub const HOTKEY_FILE: &str = "hotkey.json";

/// The app config dir as Tauri's `app_config_dir()` resolves it: the OS config dir plus the
/// bundle identifier.
pub fn config_dir(identifier: &str) -> Option<PathBuf> {
    dirs::config_dir().map(|d| d.join(identifier))
}

/// Writes `combo` to `<dir>/hotkey.json` atomically (a temp file, then a rename).
pub fn save(dir: &Path, combo: &str) -> io::Result<()> {
    std::fs::create_dir_all(dir)?;
    let tmp = dir.join(format!(".{HOTKEY_FILE}.{}", std::process::id()));
    let body = serde_json::to_vec(&json!({ "hotkey": combo })).map_err(io::Error::other)?;
    std::fs::write(&tmp, body)?;
    std::fs::rename(&tmp, dir.join(HOTKEY_FILE)).inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
    })
}

/// The saved combo, if any.
pub fn load(dir: &Path) -> Option<String> {
    let text = std::fs::read_to_string(dir.join(HOTKEY_FILE)).ok()?;
    let v: Value = serde_json::from_str(&text).ok()?;
    v["hotkey"].as_str().map(str::to_string)
}
