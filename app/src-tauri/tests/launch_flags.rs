//! F11: the launch flag parser (ARCHITECTURE §7 `launch_flags`). The binary keeps the name
//! `cindro-sidebar` and the Qt app's flags, so the Sway keybind, the KDE applet and
//! jarvis-launch.vbs keep working.

use cindro_sidebar_lib::desktop::launch_flags::{parse, FlagError, LaunchFlags, UiFlags};
use cindro_sidebar_lib::desktop::single_instance::Command;
use cindro_sidebar_lib::{launch, EXIT_USAGE};

fn p(args: &[&str]) -> Result<LaunchFlags, FlagError> {
    parse(std::iter::once("cindro-sidebar").chain(args.iter().copied()))
}

#[test]
fn no_flags_is_a_plain_launch_that_presents() {
    let f = p(&[]).unwrap();
    assert_eq!(f, LaunchFlags::default());
    assert_eq!(f.forward_command(), Command::Present);
    assert!(!f.is_diagnostic());
}

#[test]
fn switches() {
    let f = p(&[
        "--toggle",
        "--voice",
        "--present-if-running",
        "--selftest",
        "--log-ui",
        "--reduced-motion",
        "--driving-demo",
    ])
    .unwrap();
    assert!(f.toggle && f.voice && f.present_if_running && f.selftest);
    assert!(f.log_ui && f.reduced_motion && f.driving_demo);
}

#[test]
fn values_with_a_space_or_an_equals_sign() {
    let f = p(&[
        "--page",
        "bots",
        "--settings=devices",
        "--lens",
        "what's on",
        "--shot",
        "/tmp/a.png",
    ])
    .unwrap();
    assert_eq!(f.page.as_deref(), Some("bots"));
    assert_eq!(f.settings.as_deref(), Some("devices"));
    assert_eq!(f.lens.as_deref(), Some("what's on"));
    assert_eq!(f.shot.as_deref(), Some(std::path::Path::new("/tmp/a.png")));
    let f = p(&["--hotkey=Ctrl+Alt+Space"]).unwrap();
    assert_eq!(f.hotkey.as_deref(), Some("Ctrl+Alt+Space"));
}

#[test]
fn pair_once_splits_on_the_last_equals_sign_and_sync_once_on_the_first_like_qt() {
    // Qt: --pair-once takes section('=', 0, -2) / section('=', -1), so a server URL may
    // contain '='; --sync-once takes section('=', 0, 0) / section('=', 1), so a folder may.
    let f = p(&[
        "--pair-once",
        "https://core.tail.net/?a=b=123456",
        "--sync-once=Atlas=/home/a/x=y",
    ])
    .unwrap();
    assert_eq!(
        f.pair_once,
        Some(("https://core.tail.net/?a=b".into(), "123456".into()))
    );
    assert_eq!(f.sync_once, Some(("Atlas".into(), "/home/a/x=y".into())));
    let f = p(&["--pair-once", "core.tail.net=123456"]).unwrap();
    assert_eq!(f.pair_once, Some(("core.tail.net".into(), "123456".into())));
    assert_eq!(
        p(&["--pair-once", "nocode"]),
        Err(FlagError::BadValue {
            flag: "--pair-once".into(),
            value: "nocode".into()
        })
    );
}

#[test]
fn errors() {
    assert_eq!(p(&["--nope"]), Err(FlagError::Unknown("--nope".into())));
    assert_eq!(p(&["-x"]), Err(FlagError::Unknown("-x".into())));
    assert_eq!(
        p(&["--page"]),
        Err(FlagError::MissingValue("--page".into()))
    );
    // QCommandLineParser would take "--toggle" as the page; we refuse it, so a launcher that
    // forgot the value does not silently swallow the next flag.
    assert_eq!(
        p(&["--page", "--toggle"]),
        Err(FlagError::MissingValue("--page".into()))
    );
    assert_eq!(
        p(&["--toggle=1"]),
        Err(FlagError::BadValue {
            flag: "--toggle".into(),
            value: "1".into()
        })
    );
    // Positional arguments are not flags (a desktop launcher may pass a file or URL).
    assert!(p(&["--", "--toggle"]).unwrap().positional == vec!["--toggle".to_string()]);
}

#[test]
fn parser_edge_cases_match_qcommandlineparser() {
    // `--flag=` is an empty value, not a missing one.
    let f = p(&["--page=", "--hotkey="]).unwrap();
    assert_eq!(f.page.as_deref(), Some(""));
    assert_eq!(f.hotkey.as_deref(), Some(""));
    // A lone `-` is positional (stdin, by convention).
    assert_eq!(p(&["-"]).unwrap().positional, vec!["-".to_string()]);
    // The last value wins.
    assert_eq!(
        p(&["--page", "a", "--page", "b"]).unwrap().page.as_deref(),
        Some("b")
    );
    // --help, -h and -? ask for the usage (addHelpOption).
    for h in ["--help", "-h", "-?"] {
        assert!(p(&[h]).unwrap().help, "{h}");
    }
    // A bad flag still wins over --help, as in QCommandLineParser::process.
    assert_eq!(
        p(&["--help", "--nope"]),
        Err(FlagError::Unknown("--nope".into()))
    );
}

#[test]
fn qt_design_preview_flags_that_scripts_pass_are_ignored_not_refused() {
    // scripts/demo_pages_smoke.sh and scripts/ui_shots.sh pass these to the Qt app.
    let f = p(&[
        "--demo",
        "--bigview",
        "--coding-big",
        "--detailed",
        "--bot-panel",
        "--bot-tab",
        "tasks",
        "--palette=plan",
        "--page",
        "home",
    ])
    .unwrap();
    assert_eq!(
        f.ignored,
        vec![
            "--demo",
            "--bigview",
            "--coding-big",
            "--detailed",
            "--bot-panel",
            "--bot-tab",
            "--palette"
        ]
    );
    assert_eq!(f.page.as_deref(), Some("home"));
    assert_eq!(
        p(&["--bot-tab"]),
        Err(FlagError::MissingValue("--bot-tab".into()))
    );
    // Qt-only flags no launcher or script passes are refused.
    for gone in ["--peek", "--demo-helper", "--onb-stage"] {
        assert_eq!(p(&[gone]), Err(FlagError::Unknown(gone.into())), "{gone}");
    }
}

#[test]
fn launch_exits_64_on_a_bad_command_line_and_0_on_help() {
    assert_eq!(launch(["cindro-sidebar", "--nope"]), EXIT_USAGE);
    assert_eq!(launch(["cindro-sidebar", "--page"]), EXIT_USAGE);
    assert_eq!(launch(["cindro-sidebar", "--help"]), 0);
    // Diagnostics that land in later units exit 64 without taking the lock.
    assert_eq!(launch(["cindro-sidebar", "--shot", "a.png"]), EXIT_USAGE);
}

#[test]
fn what_the_ui_reads() {
    let f = p(&[
        "--page",
        "bots",
        "--hotkey",
        "Ctrl+Alt+Space",
        "--driving-demo",
        "--voice",
    ])
    .unwrap();
    let ui = f.ui_with(None);
    assert_eq!(ui.page.as_deref(), Some("bots"));
    assert_eq!(ui.hotkey.as_deref(), Some("Ctrl+Alt+Space"));
    assert!(ui.driving_demo && ui.voice && !ui.reduced_motion);
    assert_eq!(
        serde_json::to_value(&ui).unwrap(),
        serde_json::json!({
            "page": "bots", "settings": null, "lens": null, "voice": true,
            "reducedMotion": false, "logUi": false, "hotkey": "Ctrl+Alt+Space",
            "drivingDemo": true
        })
    );
    assert_eq!(UiFlags::default().hotkey, None);
}

#[test]
fn reduced_motion_is_the_flag_or_cindro_reduced_motion_1() {
    let plain = p(&[]).unwrap();
    let flag = p(&["--reduced-motion"]).unwrap();
    // qEnvironmentVariableIntValue("CINDRO_REDUCED_MOTION") == 1.
    for (env, want) in [
        (None, false),
        (Some("1"), true),
        (Some(" 1 "), true),
        (Some("0x1"), true),
        (Some("0"), false),
        (Some("2"), false),
        (Some("yes"), false),
        (Some(""), false),
    ] {
        assert_eq!(plain.ui_with(env).reduced_motion, want, "{env:?}");
        assert!(flag.ui_with(env).reduced_motion, "{env:?}");
    }
}

#[test]
fn which_command_a_second_launch_forwards() {
    assert_eq!(p(&["--voice"]).unwrap().forward_command(), Command::Voice);
    assert_eq!(p(&["--toggle"]).unwrap().forward_command(), Command::Toggle);
    assert_eq!(
        p(&["--hotkey", "Win+Space"]).unwrap().forward_command(),
        Command::Hotkey("Win+Space".into())
    );
    // The Qt order: voice beats toggle beats hotkey.
    assert_eq!(
        p(&["--toggle", "--voice"]).unwrap().forward_command(),
        Command::Voice
    );
}

#[test]
fn diagnostics_never_take_the_single_instance_lock() {
    for d in [
        &["--selftest"][..],
        &["--shot", "a.png"],
        &["--sync-once", "a=b"],
        &["--pair-once", "a=b"],
    ] {
        assert!(p(d).unwrap().is_diagnostic(), "{d:?}");
    }
}
