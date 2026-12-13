//! stub
use std::path::Path;

pub const HOTKEY_FILE: &str = "hotkey.json";

pub fn save(_dir: &Path, _combo: &str) -> std::io::Result<()> {
    Ok(())
}

pub fn load(_dir: &Path) -> Option<String> {
    None
}
