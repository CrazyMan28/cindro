//! Where Cindro Core keeps its config and control keys (ARCHITECTURE 9, FEATURES X1).
//!
//! The admin key is read here, in Rust, and never handed to the webview.

use std::collections::HashMap;
use std::fmt;
use std::path::{Path, PathBuf};

/// Core's default control port (`config.toml [ports] control`).
pub const DEFAULT_CONTROL_PORT: u16 = 8795;

/// `$JARVIS_CONFIG_DIR`, else `~/.config/jarvis` (on Windows `%USERPROFILE%\.config\jarvis`,
/// never `%APPDATA%`, matching the daemon's `Config::configDir`).
pub fn config_dir(vars: &HashMap<String, String>, windows: bool) -> Option<PathBuf> {
    if let Some(dir) = vars.get("JARVIS_CONFIG_DIR").filter(|d| !d.is_empty()) {
        return Some(PathBuf::from(dir));
    }
    let home_key = if windows { "USERPROFILE" } else { "HOME" };
    let home = vars.get(home_key).filter(|h| !h.is_empty())?;
    Some(PathBuf::from(home).join(".config").join("jarvis"))
}

/// The control port from `config.toml`; the default when it is missing, zero or unreadable.
pub fn control_port(text: &str) -> u16 {
    let Ok(doc) = text.parse::<toml::Table>() else {
        return DEFAULT_CONTROL_PORT;
    };
    doc.get("ports")
        .and_then(|p| p.get("control"))
        .and_then(|v| v.as_integer())
        .and_then(|n| u16::try_from(n).ok())
        .filter(|&n| n != 0)
        .unwrap_or(DEFAULT_CONTROL_PORT)
}

/// Which file the key came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TokenSource {
    /// `admin/admin_token`: full Contract A.
    Admin,
    /// `control_token`: the pre-split single key. Newer Cores give it the engine scope only.
    LegacyControl,
}

/// A control key. Its `Debug` never prints the value.
#[derive(Clone)]
pub struct Token {
    pub value: String,
    pub source: TokenSource,
}

impl fmt::Debug for Token {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Token")
            .field("source", &self.source)
            .finish_non_exhaustive()
    }
}

fn read_trimmed(path: &Path) -> Option<String> {
    let text = std::fs::read_to_string(path).ok()?;
    let t = text.trim();
    (!t.is_empty()).then(|| t.to_string())
}

/// The admin key, falling back to the legacy `control_token`.
pub fn read_token(dir: &Path) -> Result<Token, String> {
    if let Some(value) = read_trimmed(&dir.join("admin").join("admin_token")) {
        return Ok(Token {
            value,
            source: TokenSource::Admin,
        });
    }
    if let Some(value) = read_trimmed(&dir.join("control_token")) {
        return Ok(Token {
            value,
            source: TokenSource::LegacyControl,
        });
    }
    Err(format!("no control key in {}", dir.display()))
}

/// Everything needed to open the local control socket.
#[derive(Clone)]
pub struct Resolved {
    pub port: u16,
    pub token: Token,
}

impl Resolved {
    /// `ws://127.0.0.1:<port>/control/ws?token=…`. Contains the key: never log it.
    pub fn url(&self) -> String {
        format!(
            "ws://127.0.0.1:{}/control/ws?token={}",
            self.port,
            urlencode(&self.token.value)
        )
    }
}

impl fmt::Debug for Resolved {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Resolved")
            .field("port", &self.port)
            .field("token", &self.token)
            .finish()
    }
}

fn urlencode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

/// Reads the config dir, port and key for this machine.
pub fn resolve(vars: &HashMap<String, String>, windows: bool) -> Result<Resolved, String> {
    let dir = config_dir(vars, windows).ok_or("no home directory")?;
    let port = control_port(&std::fs::read_to_string(dir.join("config.toml")).unwrap_or_default());
    let token = read_token(&dir)?;
    Ok(Resolved { port, token })
}
