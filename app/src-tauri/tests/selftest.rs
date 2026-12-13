//! The packaged binary must answer `--selftest` and exit 0 without opening a window,
//! so CI and install scripts can smoke-test it with no display.

use std::process::Command;

#[test]
fn binary_selftest_exits_zero_without_a_display() {
    let output = Command::new(env!("CARGO_BIN_EXE_cindro-sidebar"))
        .arg("--selftest")
        // No display: the selftest must not touch GTK/WebView.
        .env_remove("DISPLAY")
        .env_remove("WAYLAND_DISPLAY")
        .output()
        .expect("spawn cindro-sidebar --selftest");

    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(
        output.status.success(),
        "exit status {:?}\nstdout:\n{stdout}\nstderr:\n{stderr}",
        output.status.code()
    );
    assert!(
        stdout.lines().any(|l| l.starts_with("selftest: ok")),
        "missing 'selftest: ok' line\nstdout:\n{stdout}"
    );
}

/// N.daemon-connect-local: `--selftest` also pings Cindro Core once and says whether it
/// answered; an unreachable Core is reported, not a failure.
#[test]
fn binary_selftest_reports_an_unreachable_core_and_still_exits_zero() {
    let empty = std::env::temp_dir().join(format!("cindro-selftest-{}", std::process::id()));
    std::fs::create_dir_all(&empty).unwrap();
    let output = Command::new(env!("CARGO_BIN_EXE_cindro-sidebar"))
        .arg("--selftest")
        .env("JARVIS_CONFIG_DIR", &empty)
        .env_remove("DISPLAY")
        .env_remove("WAYLAND_DISPLAY")
        .output()
        .expect("spawn cindro-sidebar --selftest");
    let stdout = String::from_utf8_lossy(&output.stdout);
    assert!(output.status.success(), "stdout:\n{stdout}");
    let line = stdout
        .lines()
        .find(|l| l.starts_with("selftest: ok"))
        .unwrap_or_else(|| panic!("no selftest line\n{stdout}"));
    assert!(line.ends_with(" core=unreachable"), "{line}");
    let _ = std::fs::remove_dir_all(&empty);
}
