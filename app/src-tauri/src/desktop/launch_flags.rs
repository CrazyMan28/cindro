//! The launch flag parser (ARCHITECTURE §7 `launch_flags`, FEATURES N.launch-flags-and-diagnostics).
//!
//! It follows QCommandLineParser as the Qt app used it: `--flag value` or `--flag=value` (an
//! empty `--flag=` is an empty value), the last value wins, `--` ends the flags, a lone `-` is
//! positional, `--help`/`-h`/`-?` print the usage and exit 0, and a bad flag beats `--help`.
//! One deliberate difference: `--page --toggle` is a missing value here, not the page
//! "--toggle", so a launcher that forgot a value does not swallow the next flag.
//!
//! The Qt app's design-preview flags that our scripts still pass (`--demo --bigview
//! --coding-big --detailed --bot-panel --bot-tab <tab> --palette <query>`) are accepted and
//! ignored with a note on stderr; the ones nothing passes (`--peek --demo-helper --onb-stage`)
//! are unknown.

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
    /// Anything after `--`, and a lone `-`.
    pub positional: Vec<String>,
    /// `--help`, `-h` or `-?`: print [`USAGE`] and exit 0.
    pub help: bool,
    /// Qt design-preview flags that were accepted and ignored, in order.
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

/// What `--help` prints.
pub const USAGE: &str = "\
Usage: cindro-sidebar [options]
Cindro desktop app

Options:
  -h, --help                Show this help and exit.
  --toggle                  Show or hide a running Cindro, else open it.
  --voice                   Open on Voice Mode (or switch a running Cindro to it).
  --hotkey <combo>          Save the global hotkey, e.g. Ctrl+Alt+Space.
  --present-if-running      Bring a running Cindro forward. Exit 1 if none runs.
  --page <page>             Open on a page.
  --settings <section>      Open a Settings section.
  --lens <query>            Open the lens with a query.
  --reduced-motion          Honour reduced motion (also CINDRO_REDUCED_MOTION=1).
  --log-ui                  Print uistate lines for live smokes.
  --driving-demo            Show the take-over overlay with a fake agent pointer.
  --selftest                Check this build and the link to Cindro Core, then exit.
  --shot <path>             Save a screenshot, then exit (not in this build yet).
  --sync-once <bot=folder>  Sync one bot folder, then exit (not in this build yet).
  --pair-once <server=code> Pair with a server, then exit (not in this build yet).
";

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

    /// The part the UI reads on start, with this process's `CINDRO_REDUCED_MOTION`.
    pub fn ui(&self) -> UiFlags {
        self.ui_with(std::env::var("CINDRO_REDUCED_MOTION").ok().as_deref())
    }

    /// The part the UI reads on start. Reduced motion is the flag or `CINDRO_REDUCED_MOTION=1`
    /// (Qt: `qEnvironmentVariableIntValue(...) == 1`); the OS setting is read by the UI (F09).
    pub fn ui_with(&self, reduced_motion_env: Option<&str>) -> UiFlags {
        UiFlags {
            page: self.page.clone(),
            settings: self.settings.clone(),
            lens: self.lens.clone(),
            voice: self.voice,
            reduced_motion: self.reduced_motion || reduced_motion_env.and_then(qt_int) == Some(1),
            log_ui: self.log_ui,
            hotkey: self.hotkey.clone(),
            driving_demo: self.driving_demo,
        }
    }
}

/// `QByteArray::toInt(&ok, 0)` as `qEnvironmentVariableIntValue` uses it: surrounding
/// whitespace, an optional sign, then `0x` hex, a leading-`0` octal or decimal.
fn qt_int(s: &str) -> Option<i64> {
    let t = s.trim();
    let (neg, t) = match t.as_bytes().first() {
        Some(b'-') => (true, &t[1..]),
        Some(b'+') => (false, &t[1..]),
        _ => (false, t),
    };
    if t.starts_with(['+', '-']) {
        return None;
    }
    let n = if let Some(h) = t.strip_prefix("0x").or_else(|| t.strip_prefix("0X")) {
        i64::from_str_radix(h, 16).ok()?
    } else if t.len() > 1 && t.starts_with('0') {
        i64::from_str_radix(&t[1..], 8).ok()?
    } else {
        t.parse().ok()?
    };
    Some(if neg { -n } else { n })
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
    /// The `--hotkey` of a first launch (saved to `hotkey.json`; N02 registers it).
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
/// Qt design-preview switches scripts still pass: accepted, ignored.
const IGNORED_SWITCHES: &[&str] = &[
    "--demo",
    "--bigview",
    "--coding-big",
    "--detailed",
    "--bot-panel",
];
/// Qt design-preview flags with a value scripts still pass (`--palette` is `--lens` here).
const IGNORED_VALUED: &[&str] = &["--bot-tab", "--palette"];
const HELP: &[&str] = &["--help", "-h", "-?"];

/// `a=b` split at the first (`last == false`) or last `=`; both sides must be non-empty.
fn split_pair(flag: &str, value: String, last: bool) -> Result<(String, String), FlagError> {
    let split = if last {
        value.rsplit_once('=')
    } else {
        value.split_once('=')
    };
    match split {
        Some((a, b)) if !a.is_empty() && !b.is_empty() => Ok((a.to_string(), b.to_string())),
        _ => Err(FlagError::BadValue {
            flag: flag.into(),
            value,
        }),
    }
}

/// Parses argv (argv[0] is skipped).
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
        if arg == "-" || !arg.starts_with('-') {
            f.positional.push(arg);
            continue;
        }
        if HELP.contains(&arg.as_str()) {
            f.help = true;
            continue;
        }
        let (flag, inline) = match arg.split_once('=') {
            Some((k, v)) if k.starts_with("--") => (k.to_string(), Some(v.to_string())),
            _ => (arg.clone(), None),
        };
        let switch = SWITCHES.contains(&flag.as_str());
        let ignored_switch = IGNORED_SWITCHES.contains(&flag.as_str());
        if switch || ignored_switch {
            if let Some(value) = inline {
                return Err(FlagError::BadValue { flag, value });
            }
            match flag.as_str() {
                _ if ignored_switch => f.ignored.push(flag),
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
        let ignored_valued = IGNORED_VALUED.contains(&flag.as_str());
        if ignored_valued || VALUED.contains(&flag.as_str()) {
            let value = match inline {
                Some(v) => v,
                None => match it.peek() {
                    Some(next) if !next.starts_with("--") => it.next().unwrap_or_default(),
                    _ => return Err(FlagError::MissingValue(flag)),
                },
            };
            match flag.as_str() {
                _ if ignored_valued => f.ignored.push(flag),
                "--hotkey" => f.hotkey = Some(value),
                "--page" => f.page = Some(value),
                "--settings" => f.settings = Some(value),
                "--lens" => f.lens = Some(value),
                "--shot" => f.shot = Some(PathBuf::from(value)),
                "--pair-once" => f.pair_once = Some(split_pair(&flag, value, true)?),
                _ => f.sync_once = Some(split_pair(&flag, value, false)?),
            }
            continue;
        }
        return Err(FlagError::Unknown(flag));
    }
    Ok(f)
}
