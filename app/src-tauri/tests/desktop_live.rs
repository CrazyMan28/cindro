//! F11 live: launch the real binary. The second launch forwards to the first and exits;
//! `--present-if-running` exits 0 while one runs, 1 when none does and 2 when one runs but does
//! not answer. The first instance runs with `--log-ui`, which prints `uistate:window shown` or
//! `uistate:window hidden` each time it applies a launch, so the window state is checked, not
//! only exit codes. Needs a display (CI runs it under xvfb-run); built only with
//! `--features desktop-live`.
//!
//! Each test gets its own temp dir (TMPDIR/TEMP/TMP; the Linux socket and lock live there) and
//! config dirs. On Windows the endpoint is per session and profile, so the tests run one at a
//! time.

use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use cindro_sidebar_lib::desktop::single_instance::{acquire, Acquired, Endpoint};

const BIN: &str = env!("CARGO_BIN_EXE_cindro-sidebar");
static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());
const SHOWN: &str = "uistate:window shown";
const HIDDEN: &str = "uistate:window hidden";

struct Kill(Child);
impl Drop for Kill {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

struct Sandbox {
    tmp: PathBuf,
}

impl Sandbox {
    fn new(tag: &str) -> Sandbox {
        let tmp = std::env::temp_dir().join(format!("cindro-live-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(&tmp).unwrap();
        Sandbox { tmp }
    }

    fn app(&self, args: &[&str]) -> Command {
        let mut c = Command::new(BIN);
        c.args(args)
            .env("TMPDIR", &self.tmp)
            .env("TEMP", &self.tmp)
            .env("TMP", &self.tmp)
            .env("LOCALAPPDATA", &self.tmp)
            .env("XDG_CONFIG_HOME", self.tmp.join("config"))
            .env("XDG_DATA_HOME", self.tmp.join("data"))
            .env("XDG_CACHE_HOME", self.tmp.join("cache"))
            .env("JARVIS_CONFIG_DIR", self.tmp.join("jarvis"))
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        c
    }

    /// The first instance, with its stderr in `<tmp>/<name>.log`.
    fn first(&self, name: &str, args: &[&str]) -> (Kill, PathBuf) {
        let log = self.tmp.join(format!("{name}.log"));
        let mut c = self.app(args);
        c.stderr(std::fs::File::create(&log).unwrap());
        (Kill(c.spawn().unwrap()), log)
    }

    /// Waits until `--present-if-running` finds the instance.
    fn wait_listening(&self) {
        let start = Instant::now();
        while exit_code(self.app(&["--present-if-running"])) != 0 {
            assert!(
                start.elapsed() < Duration::from_secs(60),
                "the first instance never listened"
            );
            std::thread::sleep(Duration::from_millis(200));
        }
    }
}

impl Drop for Sandbox {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.tmp);
    }
}

fn exit_code(mut c: Command) -> i32 {
    let mut child = c.spawn().unwrap();
    let start = Instant::now();
    loop {
        if let Some(s) = child.try_wait().unwrap() {
            return s.code().unwrap_or(-1);
        }
        assert!(
            start.elapsed() < Duration::from_secs(20),
            "a forwarding launch must exit quickly"
        );
        std::thread::sleep(Duration::from_millis(50));
    }
}

fn count(log: &Path, needle: &str) -> usize {
    std::fs::read_to_string(log)
        .unwrap_or_default()
        .lines()
        .filter(|l| l.trim() == needle)
        .count()
}

/// The last `uistate:window …` line.
fn last_state(log: &Path) -> Option<String> {
    std::fs::read_to_string(log)
        .unwrap_or_default()
        .lines()
        .rev()
        .find(|l| l.starts_with("uistate:window"))
        .map(|l| l.trim().to_string())
}

/// Waits until `needle` has been logged `n` times.
fn wait_logged(log: &Path, needle: &str, n: usize) {
    let start = Instant::now();
    while count(log, needle) < n {
        assert!(
            start.elapsed() < Duration::from_secs(20),
            "{needle} was logged {} times, not {n}; log:\n{}",
            count(log, needle),
            std::fs::read_to_string(log).unwrap_or_default()
        );
        std::thread::sleep(Duration::from_millis(50));
    }
}

/// How many cindro-sidebar processes this sandbox runs.
#[cfg(target_os = "linux")]
fn instances(sb: &Sandbox) -> usize {
    let want = format!("TMPDIR={}", sb.tmp.display());
    std::fs::read_dir("/proc")
        .unwrap()
        .filter_map(Result::ok)
        .filter(|e| e.file_name().to_string_lossy().parse::<u32>().is_ok())
        .filter(|e| {
            let cmd = std::fs::read(e.path().join("cmdline")).unwrap_or_default();
            let argv0 = cmd.split(|b| *b == 0).next().unwrap_or_default();
            if argv0 != BIN.as_bytes() {
                return false;
            }
            let env = std::fs::read(e.path().join("environ")).unwrap_or_default();
            env.split(|b| *b == 0).any(|v| v == want.as_bytes())
        })
        .count()
}

/// How many cindro-sidebar processes run (the tests run one at a time).
#[cfg(windows)]
fn instances(_sb: &Sandbox) -> usize {
    let out = Command::new("tasklist")
        .args([
            "/FI",
            "IMAGENAME eq cindro-sidebar.exe",
            "/FO",
            "CSV",
            "/NH",
        ])
        .output()
        .unwrap();
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter(|l| l.contains("cindro-sidebar.exe"))
        .count()
}

/// The endpoint the binary uses in this sandbox.
fn endpoint(sb: &Sandbox) -> Endpoint {
    #[cfg(unix)]
    return Endpoint::in_dir(&sb.tmp, "cindro-sidebar");
    #[cfg(windows)]
    {
        let _ = sb;
        Endpoint::for_current_user("cindro-sidebar")
    }
}

/// Lets the processes a test just ended go away before counting.
fn settle(sb: &Sandbox, n: usize) {
    let start = Instant::now();
    while instances(sb) != n && start.elapsed() < Duration::from_secs(10) {
        std::thread::sleep(Duration::from_millis(100));
    }
}

#[test]
fn a_second_launch_forwards_and_exits() {
    let _one = ONE_AT_A_TIME.lock().unwrap_or_else(|e| e.into_inner());
    let sb = Sandbox::new("fwd");
    assert_eq!(
        exit_code(sb.app(&["--present-if-running"])),
        1,
        "nothing runs yet"
    );

    // A first launch with --toggle shows the window; it never hides it. (Its own toggle is
    // applied before the launches that wait_listening forwarded meanwhile.)
    let (first, log) = sb.first("first", &["--log-ui", "--toggle"]);
    sb.wait_listening();
    wait_logged(&log, SHOWN, 1);
    let lines = std::fs::read_to_string(&log).unwrap();
    let first_state = lines.lines().find(|l| l.starts_with("uistate:window"));
    assert_eq!(first_state, Some(SHOWN), "log:\n{lines}");
    assert_eq!(count(&log, HIDDEN), 0);

    // Each forwarded --toggle flips the window: the second one only shows it again if the
    // first really hid it. (Launches are applied in order on the main thread, so once the
    // toggle is logged every earlier one is too.)
    assert_eq!(exit_code(sb.app(&["--toggle"])), 0);
    wait_logged(&log, HIDDEN, 1);
    assert_eq!(last_state(&log).as_deref(), Some(HIDDEN));
    let shown = count(&log, SHOWN);
    assert_eq!(exit_code(sb.app(&["--toggle"])), 0);
    wait_logged(&log, SHOWN, shown + 1);
    assert_eq!(exit_code(sb.app(&["--voice"])), 0);
    wait_logged(&log, SHOWN, shown + 2);
    assert_eq!(exit_code(sb.app(&[])), 0);
    wait_logged(&log, SHOWN, shown + 3);
    assert_eq!(
        exit_code(sb.app(&["--hotkey", "Ctrl+Banana"])),
        2,
        "an invalid hotkey is refused"
    );
    settle(&sb, 1);
    assert_eq!(instances(&sb), 1, "only the first instance runs");
    assert_eq!(count(&log, HIDDEN), 1);

    drop(first);
    assert_eq!(
        exit_code(sb.app(&["--present-if-running"])),
        1,
        "gone again"
    );
}

#[test]
fn a_relaunch_after_the_first_instance_dies_takes_over() {
    let _one = ONE_AT_A_TIME.lock().unwrap_or_else(|e| e.into_inner());
    let sb = Sandbox::new("relaunch");
    let (first, _) = sb.first("first", &[]);
    sb.wait_listening();
    // Killed, not closed: on Linux its socket file stays behind.
    drop(first);
    settle(&sb, 0);
    #[cfg(unix)]
    assert!(
        endpoint(&sb).path().exists(),
        "a killed instance leaves its socket"
    );
    assert_eq!(exit_code(sb.app(&["--present-if-running"])), 1);

    let (mut second, log) = sb.first("second", &["--log-ui"]);
    sb.wait_listening();
    assert!(
        second.0.try_wait().unwrap().is_none(),
        "the relaunch must run, not forward to a dead instance"
    );
    assert_eq!(exit_code(sb.app(&["--toggle"])), 0);
    wait_logged(&log, HIDDEN, 1);
    settle(&sb, 1);
    assert_eq!(instances(&sb), 1);
}

#[test]
fn present_if_running_exits_2_when_the_instance_does_not_answer() {
    let _one = ONE_AT_A_TIME.lock().unwrap_or_else(|e| e.into_inner());
    let sb = Sandbox::new("mute");
    let rt = tokio::runtime::Runtime::new().unwrap();
    // This test holds the endpoint like a hung instance: the lock and the socket or pipe exist,
    // but nobody answers.
    let held = rt.block_on(acquire(&endpoint(&sb))).unwrap();
    assert!(matches!(held, Acquired::Primary(_)));
    assert_eq!(exit_code(sb.app(&["--present-if-running"])), 2);
    drop(held);
    assert_eq!(exit_code(sb.app(&["--present-if-running"])), 1);
}
