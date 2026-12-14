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

/// One ping to this machine's Cindro Core (N.daemon-connect-local): its config dir, port and
/// admin key, then the first reply. Any reply, even an error, proves Core took the key.
pub async fn core_reachable(timeout: std::time::Duration) -> bool {
    let vars = std::env::vars().collect();
    let Ok(resolved) = config::resolve(&vars, cfg!(windows)) else {
        return false;
    };
    let Ok(Ok((conn, _events))) = tokio::time::timeout(
        timeout,
        link::control::ControlConn::connect(&resolved.url()),
    )
    .await
    else {
        return false;
    };
    let ok = matches!(
        conn.call("ping", serde_json::json!({}), Some(timeout))
            .await,
        Ok(_) | Err(link::control::CallError::Core { .. })
    );
    conn.close().await;
    ok
}

/// Runs `--selftest` and returns the process exit code: 0 when the bundled config checks out,
/// whether or not Cindro Core answers (the line ends `core=connected` or `core=unreachable`).
pub fn run_selftest() -> i32 {
    match selftest() {
        Ok(report) => {
            let core =
                tauri::async_runtime::block_on(core_reachable(std::time::Duration::from_secs(5)));
            println!(
                "{} core={}",
                report.summary(),
                if core { "connected" } else { "unreachable" }
            );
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
    let hub = desktop::Hub::new(std::env::temp_dir(), false);
    builder(desktop::launch_flags::UiFlags::default(), Arc::clone(&hub))
        .setup(move |app| {
            manage_link(app);
            let host = Arc::new(desktop::TauriHost(app.handle().clone()));
            hub.attach(host, desktop::single_instance::Command::Present);
            Ok(())
        })
        .run(context())
        .expect("error while running the Cindro app");
}

/// The app-wide Contract A link (F04), the Contract C device link (F05) and the frame channels (F12). `Builder::setup`
/// replaces any earlier setup, so every entry point calls this from its one setup closure.
fn manage_link(app: &mut tauri::App<tauri::Wry>) {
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
    // F12: the binary frame channels, one per window.
    app.manage(Arc::new(link::tauri_cmds::FrameChannels::default()));
}

/// The app's own commands. Each one is also in `generate_handler!` below, in build.rs's
/// AppManifest and granted in capabilities/main.json (tests/capabilities.rs keeps them in step).
pub const APP_COMMANDS: [&str; 16] = [
    "link_connect",
    "link_call",
    "link_close",
    "link_send",
    "link_watch",
    "link_outbox",
    "link_outbox_retry",
    "link_outbox_discard",
    "link_frames",
    "link_frames_ack",
    "device_pair",
    "device_connect",
    "device_call",
    "device_close",
    "device_saved",
    "device_forget",
    "launch_flags",
    "instance_ready",
];

fn builder(
    flags: desktop::launch_flags::UiFlags,
    hub: Arc<desktop::Hub>,
) -> tauri::Builder<tauri::Wry> {
    tauri::Builder::default()
        .manage(flags)
        .manage(hub)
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
            link::device_cmds::device_close,
            link::device_cmds::device_saved,
            link::device_cmds::device_forget,
            desktop::launch_flags,
            desktop::instance_ready
        ])
}

/// Exit code for a command line the app can't use (EX_USAGE).
pub const EXIT_USAGE: i32 = 64;

/// How a launch ends up with the single-instance lock.
#[cfg(desktop)]
enum Lock {
    /// This process is the instance (`None`: running without the lock, Linux only).
    Run(Option<desktop::single_instance::Serving>),
    /// It forwarded to the running instance, or failed: exit with this code.
    Exit(i32),
}

/// Takes the lock and starts serving at once, or forwards `first` to the running instance.
/// An instance that quits between the two is taken over (up to three tries).
#[cfg(desktop)]
fn take_the_lock(
    endpoint: &desktop::single_instance::Endpoint,
    first: &desktop::single_instance::Command,
    hub: &Arc<desktop::Hub>,
) -> Lock {
    use desktop::single_instance::{self as si, Acquired, Reply};
    use tauri::async_runtime::block_on;

    const TRIES: usize = 3;
    for attempt in 1..=TRIES {
        match block_on(si::acquire(endpoint)) {
            Ok(Acquired::Primary(listener)) => {
                let hub = Arc::clone(hub);
                let handler: si::Handler = Arc::new(move |cmd| hub.handle(cmd));
                // Serve now: a launch that comes before Tauri is up waits in the hub.
                return Lock::Run(Some(block_on(async move { listener.serve(handler) })));
            }
            Ok(Acquired::AlreadyRunning) => match block_on(si::forward(endpoint, first)) {
                Ok(Reply::Ok) => return Lock::Exit(0),
                Ok(Reply::Invalid) => {
                    eprintln!(
                        "cindro-sidebar: the running app refused {}",
                        first.to_line().trim()
                    );
                    return Lock::Exit(2);
                }
                Err(e) if e.kind() == std::io::ErrorKind::NotFound && attempt < TRIES => {}
                Err(e) => {
                    eprintln!("cindro-sidebar: the running app did not answer: {e}");
                    return Lock::Exit(2);
                }
            },
            // Windows exits like the Qt shell; Linux runs without the lock (a later launch
            // may then open a second window).
            Err(e) if cfg!(windows) => {
                eprintln!("cindro-sidebar: could not open the desktop instance lock: {e}");
                return Lock::Exit(2);
            }
            Err(e) => {
                eprintln!(
                    "cindro-sidebar: single-instance lock unavailable, running without it: {e}"
                );
                return Lock::Run(None);
            }
        }
    }
    Lock::Exit(2)
}

/// The desktop entry point: parses the flags, keeps one instance per user and runs the app.
/// Returns the process exit code for runs that end without opening a window.
#[cfg(desktop)]
pub fn launch<I, S>(args: I) -> i32
where
    I: IntoIterator<Item = S>,
    S: Into<String>,
{
    use desktop::launch_flags::{parse, USAGE};
    use desktop::single_instance as si;

    let flags = match parse(args) {
        Ok(f) => f,
        Err(e) => {
            eprintln!("cindro-sidebar: {e} (cindro-sidebar --help lists the options)");
            return EXIT_USAGE;
        }
    };
    if flags.help {
        print!("{USAGE}");
        return 0;
    }
    for flag in &flags.ignored {
        eprintln!("cindro-sidebar: ignoring {flag}, a design-preview option of the old Qt app");
    }
    if flags.selftest {
        return run_selftest();
    }
    if flags.is_diagnostic() {
        eprintln!("cindro-sidebar: --shot, --sync-once and --pair-once are not in this build yet");
        return EXIT_USAGE;
    }
    let ctx = context();
    let identifier = ctx.config().identifier.clone();
    let endpoint = si::Endpoint::for_current_user(si::endpoint_base(&identifier));
    if flags.present_if_running {
        return tauri::async_runtime::block_on(si::present_if_running(&endpoint));
    }
    let hotkey_dir = desktop::hotkey::config_dir(&identifier)
        .unwrap_or_else(|| std::env::temp_dir().join(&identifier));
    let hub = desktop::Hub::new(hotkey_dir, flags.log_ui);
    let first = flags.forward_command();
    let mut serving = match take_the_lock(&endpoint, &first, &hub) {
        Lock::Run(s) => s,
        Lock::Exit(code) => return code,
    };
    let setup_hub = Arc::clone(&hub);
    let app = builder(flags.ui(), hub)
        .setup(move |app| {
            manage_link(app);
            let host = Arc::new(desktop::TauriHost(app.handle().clone()));
            setup_hub.attach(host, first);
            Ok(())
        })
        .build(ctx);
    let app = match app {
        Ok(app) => app,
        Err(e) => {
            eprintln!("cindro-sidebar: could not start: {e}");
            return 1;
        }
    };
    app.run(move |_, event| {
        // The event loop ends the process without running destructors: remove the socket and
        // free the lock here.
        if let tauri::RunEvent::Exit = event {
            drop(serving.take());
        }
    });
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
