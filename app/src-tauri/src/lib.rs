//! Cindro app shell (Tauri 2) for Windows, Linux and Android.
//!
//! F01: the Tauri builder, the main window and a display-free `--selftest`.
//! F04: the Contract A link to Cindro Core (`config`, `link`).
//! F05: the device identity (`identity`) and the Contract C device link (`link::device`).
//! F11: launch flags and the single-instance lock (`desktop`). More desktop natives arrive in N-units.

pub mod config;
pub mod desktop;
pub mod identity;
pub mod link;

use std::ffi::OsStr;
use std::sync::Arc;

use tauri::utils::assets::AssetKey;
use tauri::Manager;

pub const APP_COMMANDS: [&str; 4] = ["link_connect", "link_call", "link_close", "launch_flags"];

/// The flag that makes the binary check itself and exit without opening a window.
pub const SELFTEST_FLAG: &str = "--selftest";

/// Whether `--selftest` was passed as a flag. `args` includes argv[0], which is skipped;
/// anything after a `--` terminator is a positional argument, not a flag.
pub fn selftest_requested<I, S>(args: I) -> bool
where
    I: IntoIterator<Item = S>,
    S: AsRef<OsStr>,
{
    args.into_iter()
        .skip(1)
        .take_while(|arg| arg.as_ref() != OsStr::new("--"))
        .any(|arg| arg.as_ref() == OsStr::new(SELFTEST_FLAG))
}

/// Where the webview loads the UI from in this build.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FrontendSource {
    /// Release builds: the Vite output is embedded in the binary.
    Embedded,
    /// Dev builds (`tauri dev`, `cargo test`): the UI comes from the Vite dev server.
    DevServer,
}

/// What `--selftest` checked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SelftestReport {
    pub product_name: String,
    pub identifier: String,
    pub version: String,
    pub frontend: FrontendSource,
}

impl SelftestReport {
    /// One line for logs and CI, e.g. `selftest: ok Cindro 0.1.0 (com.cindro.app) frontend=embedded`.
    pub fn summary(&self) -> String {
        let frontend = match self.frontend {
            FrontendSource::Embedded => "embedded",
            FrontendSource::DevServer => "dev-server",
        };
        format!(
            "selftest: ok {} {} ({}) frontend={frontend}",
            self.product_name, self.version, self.identifier
        )
    }
}

fn context() -> tauri::Context<tauri::Wry> {
    tauri::generate_context!()
}

/// Checks the bundled configuration and, in release builds, that the UI is embedded.
/// It never creates a window or touches GTK/WebView, so it runs with no display.
pub fn selftest() -> Result<SelftestReport, String> {
    let context = context();
    let config = context.config();

    let product_name = config
        .product_name
        .clone()
        .ok_or("tauri.conf.json has no productName")?;
    let version = config
        .version
        .clone()
        .ok_or("tauri.conf.json has no version")?;
    if !config.app.windows.iter().any(|w| w.label == "main") {
        return Err("tauri.conf.json defines no \"main\" window".into());
    }

    let frontend = if cfg!(dev) {
        FrontendSource::DevServer
    } else if context
        .assets()
        .get(&AssetKey::from("index.html"))
        .is_some()
    {
        FrontendSource::Embedded
    } else {
        return Err("the UI (index.html) is not embedded in this build".into());
    };

    Ok(SelftestReport {
        product_name,
        identifier: config.identifier.clone(),
        version,
        frontend,
    })
}

/// Runs `--selftest` and returns the process exit code (0 on success).
pub fn run_selftest() -> i32 {
    match selftest() {
        Ok(report) => {
            println!("{}", report.summary());
            0
        }
        Err(err) => {
            eprintln!("selftest: failed: {err}");
            1
        }
    }
}

/// Starts the app. On Android this is the mobile entry point.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    builder(desktop::launch_flags::UiFlags::default())
        .setup(|app| {
            manage_link(app);
            Ok(())
        })
        .run(context())
        .expect("error while running the Cindro app");
}

/// The app-wide Contract A link (F04). `Builder::setup` replaces any earlier setup, so every
/// entry point calls this from its one setup closure.
fn manage_link(app: &mut tauri::App<tauri::Wry>) {
    let emitter = Arc::new(link::tauri_cmds::TauriEmitter(app.handle().clone()));
    app.manage(link::manager::Link::new(
        emitter,
        link::manager::LinkOpts::local(),
    ));
}

fn builder(flags: desktop::launch_flags::UiFlags) -> tauri::Builder<tauri::Wry> {
    tauri::Builder::default()
        .manage(flags)
        .invoke_handler(tauri::generate_handler![
            link::tauri_cmds::link_connect,
            link::tauri_cmds::link_call,
            link::tauri_cmds::link_close,
            desktop::launch_flags
        ])
}

/// Exit code for a command line the app can't use (EX_USAGE).
pub const EXIT_USAGE: i32 = 64;

/// The desktop entry point: parses the flags, keeps one instance per user and runs the app.
/// Returns the process exit code for runs that end without opening a window.
#[cfg(desktop)]
pub fn launch<I, S>(args: I) -> i32
where
    I: IntoIterator<Item = S>,
    S: Into<String>,
{
    use desktop::single_instance::{self as si, Acquired, Reply};

    let flags = match desktop::launch_flags::parse(args) {
        Ok(f) => f,
        Err(e) => {
            eprintln!("cindro-sidebar: {e}");
            return EXIT_USAGE;
        }
    };
    if flags.selftest {
        return run_selftest();
    }
    if flags.is_diagnostic() {
        eprintln!("cindro-sidebar: --shot, --sync-once and --pair-once are not in this build yet");
        return EXIT_USAGE;
    }
    let endpoint = si::Endpoint::for_current_user("cindro-sidebar");
    if flags.present_if_running {
        return tauri::async_runtime::block_on(si::present_if_running(&endpoint));
    }
    let listener = match tauri::async_runtime::block_on(si::acquire(&endpoint)) {
        Ok(Acquired::Primary(listener)) => Some(listener),
        Ok(Acquired::AlreadyRunning) => {
            let cmd = flags.forward_command();
            return match tauri::async_runtime::block_on(si::forward(&endpoint, &cmd)) {
                Ok(Reply::Ok) => 0,
                Ok(Reply::Invalid) => {
                    eprintln!(
                        "cindro-sidebar: the running app refused {}",
                        cmd.to_line().trim()
                    );
                    2
                }
                Err(e) => {
                    eprintln!("cindro-sidebar: the running app did not answer: {e}");
                    2
                }
            };
        }
        // Without the lock the app still runs; a second launch then opens a second window.
        Err(e) => {
            eprintln!("cindro-sidebar: single-instance lock unavailable: {e}");
            None
        }
    };
    let first = flags.forward_command();
    builder(flags.ui())
        .setup(move |app| {
            manage_link(app);
            if let Some(listener) = listener {
                let handle = app.handle().clone();
                let handler: si::Handler =
                    Arc::new(move |cmd| desktop::on_instance_command(&handle, cmd));
                let serving =
                    tauri::async_runtime::block_on(async move { listener.serve(handler) });
                tauri::Manager::manage(app, serving);
            }
            if first != si::Command::Present {
                desktop::on_instance_command(app.handle(), first);
            }
            Ok(())
        })
        .run(context())
        .expect("error while running the Cindro app");
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selftest_flag_is_detected_after_argv0() {
        assert!(selftest_requested(["cindro-sidebar", "--selftest"]));
        assert!(selftest_requested([
            "cindro-sidebar",
            "--toggle",
            "--selftest"
        ]));
    }

    #[test]
    fn selftest_flag_is_not_detected_when_absent_or_only_argv0() {
        assert!(!selftest_requested(["cindro-sidebar"]));
        assert!(!selftest_requested(["--selftest"]));
        assert!(!selftest_requested(["cindro-sidebar", "--selftest=1"]));
        assert!(!selftest_requested(["cindro-sidebar", "--", "--selftest"]));
    }

    #[test]
    fn selftest_report_checks_the_bundled_config() {
        let report = selftest().expect("selftest passes on the bundled config");
        assert_eq!(report.product_name, "Cindro");
        assert_eq!(report.identifier, "com.cindro.app");
    }
}
