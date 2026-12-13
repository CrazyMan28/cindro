//! Cindro app shell (Tauri 2) for Windows, Linux and Android.
//!
//! F01: the Tauri builder, the main window and a display-free `--selftest`.
//! F04: the Contract A link to Cindro Core (`config`, `link`).
//! F05: the device identity (`identity`) and the Contract C device link (`link::device`).
//! Launch flags and desktop natives arrive in later units.

pub mod config;
pub mod identity;
pub mod link;

use std::ffi::OsStr;
use std::sync::Arc;

use tauri::utils::assets::AssetKey;
use tauri::Manager;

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
    tauri::Builder::default()
        .setup(|app| {
            let emitter = Arc::new(link::tauri_cmds::TauriEmitter(app.handle().clone()));
            // The outbox outlives the app: it is kept in the app's data dir (ARCHITECTURE 4.4).
            let outbox = match app.path().app_data_dir() {
                Ok(dir) => link::outbox::Outbox::open(dir.join("outbox.json")),
                Err(_) => link::outbox::Outbox::in_memory(),
            };
            app.manage(link::manager::Link::with_outbox(
                emitter,
                link::manager::LinkOpts::local(),
                outbox,
            ));
            app.manage(Arc::new(link::device_cmds::DeviceLink::default()));
            app.manage(Arc::new(link::tauri_cmds::FrameChannels::default()));
            Ok(())
        })
        // F12: a window that goes away lets go of the link (and its desktop watches at Core).
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                let app = window.app_handle().clone();
                let label = window.label().to_string();
                tauri::async_runtime::spawn(async move {
                    link::tauri_cmds::window_closed(&app, &label).await;
                });
            }
        })
        .invoke_handler(tauri::generate_handler![
            link::tauri_cmds::link_connect,
            link::tauri_cmds::link_call,
            link::tauri_cmds::link_close,
            link::tauri_cmds::link_send,
            link::tauri_cmds::link_watch,
            link::tauri_cmds::link_outbox,
            link::tauri_cmds::link_outbox_retry,
            link::tauri_cmds::link_outbox_discard,
            link::tauri_cmds::link_frames,
            link::tauri_cmds::link_frames_ack,
            link::device_cmds::device_pair,
            link::device_cmds::device_connect,
            link::device_cmds::device_call,
            link::device_cmds::device_close
        ])
        .run(context())
        .expect("error while running the Cindro app");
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
