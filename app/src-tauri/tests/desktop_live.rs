//! F11 live: launch the real binary twice. The second launch forwards to the first and exits;
//! `--present-if-running` exits 0 while one runs and 1 after it is gone. Needs a display
//! (CI runs it under xvfb-run); built only with `--features desktop-live`.

use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

const BIN: &str = env!("CARGO_BIN_EXE_cindro-sidebar");

struct Kill(Child);
impl Drop for Kill {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn app(tmp: &std::path::Path, args: &[&str]) -> Command {
    let mut c = Command::new(BIN);
    c.args(args)
        .env("TMPDIR", tmp)
        .env("TEMP", tmp)
        .env("TMP", tmp)
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    c
}

fn exit_code(mut c: Command) -> i32 {
    let mut child = c.spawn().unwrap();
    let start = Instant::now();
    loop {
        if let Some(s) = child.try_wait().unwrap() {
            return s.code().unwrap_or(-1);
        }
        assert!(
            start.elapsed() < Duration::from_secs(15),
            "a forwarding launch must exit quickly"
        );
        std::thread::sleep(Duration::from_millis(50));
    }
}

#[test]
fn a_second_launch_forwards_and_exits() {
    let tmp = std::env::temp_dir().join(format!("cindro-live-{}", std::process::id()));
    std::fs::create_dir_all(&tmp).unwrap();
    assert_eq!(
        exit_code(app(&tmp, &["--present-if-running"])),
        1,
        "nothing runs yet"
    );

    let first = Kill(app(&tmp, &[]).spawn().unwrap());
    let start = Instant::now();
    while exit_code(app(&tmp, &["--present-if-running"])) != 0 {
        assert!(
            start.elapsed() < Duration::from_secs(60),
            "the first instance never listened"
        );
        std::thread::sleep(Duration::from_millis(200));
    }
    assert_eq!(exit_code(app(&tmp, &["--toggle"])), 0);
    assert_eq!(exit_code(app(&tmp, &["--voice"])), 0);
    assert_eq!(exit_code(app(&tmp, &[])), 0);
    assert_eq!(
        exit_code(app(&tmp, &["--hotkey", "Ctrl+Banana"])),
        2,
        "an invalid hotkey is refused"
    );
    drop(first);
    assert_eq!(
        exit_code(app(&tmp, &["--present-if-running"])),
        1,
        "gone again"
    );
    let _ = std::fs::remove_dir_all(&tmp);
}
