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
