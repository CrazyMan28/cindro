//! The launch flag parser (ARCHITECTURE §7 `launch_flags`, FEATURES N.launch-flags-and-diagnostics).

use std::fmt;
use std::path::PathBuf;

use serde::Serialize;

use super::single_instance::Command;

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct LaunchFlags {
    pub toggle: bool,
    pub voice: bool,
    pub hotkey: Option<String>,
    pub present_if_running: bool,
    pub page: Option<String>,
    pub settings: Option<String>,
    pub lens: Option<String>,
    pub selftest: bool,
    pub shot: Option<PathBuf>,
    pub pair_once: Option<(String, String)>,
    pub sync_once: Option<(String, String)>,
    pub log_ui: bool,
    pub reduced_motion: bool,
    pub driving_demo: bool,
    /// Anything after `--`.
    pub positional: Vec<String>,
    pub help: bool,
    pub ignored: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FlagError {
    Unknown(String),
    MissingValue(String),
    BadValue { flag: String, value: String },
}

impl fmt::Display for FlagError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            FlagError::Unknown(flag) => write!(f, "unknown option {flag}"),
            FlagError::MissingValue(flag) => write!(f, "{flag} needs a value"),
            FlagError::BadValue { flag, value } => write!(f, "{flag} can't take \"{value}\""),
        }
    }
}

impl std::error::Error for FlagError {}

impl LaunchFlags {
    /// What a second launch asks the running instance to do (Qt order: voice, toggle, hotkey).
    pub fn forward_command(&self) -> Command {
        if self.voice {
            Command::Voice
        } else if self.toggle {
            Command::Toggle
        } else if let Some(combo) = &self.hotkey {
            Command::Hotkey(combo.clone())
        } else {
            Command::Present
        }
    }

    /// Diagnostic runs print and exit; they never take or forward to the single-instance lock.
    pub fn is_diagnostic(&self) -> bool {
        self.selftest || self.shot.is_some() || self.sync_once.is_some() || self.pair_once.is_some()
    }

    pub fn ui_with(&self, _reduced_motion_env: Option<&str>) -> UiFlags {
        self.ui()
    }

    /// The part the UI reads on start.
    pub fn ui(&self) -> UiFlags {
        UiFlags {
            page: self.page.clone(),
            settings: self.settings.clone(),
            lens: self.lens.clone(),
            voice: self.voice,
            reduced_motion: self.reduced_motion,
            log_ui: self.log_ui,
            hotkey: None,
            driving_demo: false,
        }
    }
}

/// What `launch_flags` returns to the UI.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UiFlags {
    pub page: Option<String>,
    pub settings: Option<String>,
    pub lens: Option<String>,
    pub voice: bool,
    pub reduced_motion: bool,
    pub log_ui: bool,
    pub hotkey: Option<String>,
    pub driving_demo: bool,
}

const SWITCHES: &[&str] = &[
    "--toggle",
    "--voice",
    "--present-if-running",
    "--selftest",
    "--log-ui",
    "--reduced-motion",
    "--driving-demo",
];
const VALUED: &[&str] = &[
    "--hotkey",
    "--page",
    "--settings",
    "--lens",
    "--shot",
    "--pair-once",
    "--sync-once",
];

fn split_pair(flag: &str, value: String) -> Result<(String, String), FlagError> {
    match value.split_once('=') {
        Some((a, b)) if !a.is_empty() && !b.is_empty() => Ok((a.to_string(), b.to_string())),
        _ => Err(FlagError::BadValue {
            flag: flag.into(),
            value,
        }),
    }
}

/// Parses argv (argv[0] is skipped). Flags take `--flag value` or `--flag=value`.
pub fn parse<I, S>(args: I) -> Result<LaunchFlags, FlagError>
where
    I: IntoIterator<Item = S>,
    S: Into<String>,
{
    let mut it = args.into_iter().map(Into::into).skip(1).peekable();
    let mut f = LaunchFlags::default();
    while let Some(arg) = it.next() {
        if arg == "--" {
            f.positional.extend(it.by_ref());
            break;
        }
        let (flag, inline) = match arg.split_once('=') {
            Some((k, v)) if k.starts_with("--") => (k.to_string(), Some(v.to_string())),
            _ => (arg.clone(), None),
        };
        if SWITCHES.contains(&flag.as_str()) {
            if let Some(value) = inline {
                return Err(FlagError::BadValue { flag, value });
            }
            match flag.as_str() {
                "--toggle" => f.toggle = true,
                "--voice" => f.voice = true,
                "--present-if-running" => f.present_if_running = true,
                "--selftest" => f.selftest = true,
                "--log-ui" => f.log_ui = true,
                "--reduced-motion" => f.reduced_motion = true,
                _ => f.driving_demo = true,
            }
            continue;
        }
        if VALUED.contains(&flag.as_str()) {
            let value = match inline {
                Some(v) => v,
                None => match it.peek() {
                    Some(next) if !next.starts_with("--") => it.next().unwrap_or_default(),
                    _ => return Err(FlagError::MissingValue(flag)),
                },
            };
            if value.is_empty() {
                return Err(FlagError::MissingValue(flag));
            }
            match flag.as_str() {
                "--hotkey" => f.hotkey = Some(value),
                "--page" => f.page = Some(value),
                "--settings" => f.settings = Some(value),
                "--lens" => f.lens = Some(value),
                "--shot" => f.shot = Some(PathBuf::from(value)),
                "--pair-once" => f.pair_once = Some(split_pair(&flag, value)?),
                _ => f.sync_once = Some(split_pair(&flag, value)?),
            }
            continue;
        }
        if arg.starts_with('-') {
            return Err(FlagError::Unknown(flag));
        }
        f.positional.push(arg);
    }
    Ok(f)
}
