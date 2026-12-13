//! F11: the launch flag parser (ARCHITECTURE §7 `launch_flags`). The binary keeps the name
//! `cindro-sidebar` and the Qt app's flags, so the Sway keybind, the KDE applet and
//! jarvis-launch.vbs keep working.

use cindro_sidebar_lib::desktop::launch_flags::{parse, FlagError, LaunchFlags};
use cindro_sidebar_lib::desktop::single_instance::Command;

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
fn pair_once_and_sync_once_split_on_the_first_equals_sign() {
    let f = p(&[
        "--pair-once",
        "core.tail.net=123456",
        "--sync-once=Atlas=/home/a/x=y",
    ])
    .unwrap();
    assert_eq!(f.pair_once, Some(("core.tail.net".into(), "123456".into())));
    assert_eq!(f.sync_once, Some(("Atlas".into(), "/home/a/x=y".into())));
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
    assert_eq!(
        p(&["--page"]),
        Err(FlagError::MissingValue("--page".into()))
    );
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
    // --demo is for screenshot fixture builds only, never in product builds.
    assert_eq!(p(&["--demo"]), Err(FlagError::Unknown("--demo".into())));
    // Positional arguments are not flags (a desktop launcher may pass a file or URL).
    assert!(p(&["--", "--toggle"]).unwrap().positional == vec!["--toggle".to_string()]);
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
