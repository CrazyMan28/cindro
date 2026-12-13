//! F04 live test for the Rust link: ControlConn and Link against a real jarvisd. Built only
//! with `--features contract` (CI's app-contract job runs it after building the daemon);
//! needs JARVISD. Every live call has a timeout so CI cannot hang on a silent daemon.

use std::collections::HashMap;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use cindro_sidebar_lib::config;
use cindro_sidebar_lib::link::control::{CallError, CloseReason, ControlConn};
use cindro_sidebar_lib::link::manager::{Emitter, Link, LinkOpts, LinkState, StatePayload};
use serde_json::{json, Value};

/// The values both harnesses share (app/tests/vectors/harness.json, ARCHITECTURE 10.2).
struct Vectors {
    heartbeat_ms: u64,
    startup_limit_ms: u64,
    poll_ms: u64,
    connect_timeout_ms: u64,
    env_keep: Vec<String>,
    env_keep_prefixes: Vec<String>,
    env_drop: Vec<String>,
    env_set: Vec<(String, String)>,
    inert_clis: Vec<String>,
}

fn vectors() -> &'static Vectors {
    static V: std::sync::OnceLock<Vectors> = std::sync::OnceLock::new();
    V.get_or_init(|| {
        let v: Value = serde_json::from_str(include_str!("../../tests/vectors/harness.json"))
            .expect("harness.json parses");
        let strings = |k: &str| -> Vec<String> {
            v[k].as_array()
                .unwrap_or_else(|| panic!("harness.json {k}"))
                .iter()
                .map(|x| x.as_str().unwrap().to_string())
                .collect()
        };
        let ms = |k: &str| v[k].as_u64().unwrap_or_else(|| panic!("harness.json {k}"));
        Vectors {
            heartbeat_ms: ms("heartbeat_ms"),
            startup_limit_ms: ms("startup_limit_ms"),
            poll_ms: ms("poll_ms"),
            connect_timeout_ms: ms("connect_timeout_ms"),
            env_keep: strings("env_keep"),
            env_keep_prefixes: strings("env_keep_prefixes"),
            env_drop: strings("env_drop"),
            env_set: v["env_set"]
                .as_object()
                .expect("harness.json env_set")
                .iter()
                .map(|(k, x)| (k.clone(), x.as_str().unwrap().to_string()))
                .collect(),
            inert_clis: strings("inert_clis"),
        }
    })
}

/// Every live call has a timeout so CI cannot hang on a silent daemon.
const CALL: Duration = Duration::from_secs(15);

fn startup_limit() -> Duration {
    Duration::from_millis(vectors().startup_limit_ms)
}

struct Daemon {
    child: Child,
    home: PathBuf,
    cfg: PathBuf,
    port: u16,
}

impl Drop for Daemon {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        let _ = std::fs::remove_dir_all(&self.home);
    }
}

impl Daemon {
    fn log(&self) -> String {
        std::fs::read_to_string(self.home.join("jarvisd.log")).unwrap_or_default()
    }
    fn url(&self, token: &str) -> String {
        format!("ws://127.0.0.1:{}/control/ws?token={token}", self.port)
    }
}

fn free_port() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

static STARTED: AtomicUsize = AtomicUsize::new(0);

/// A jarvisd in a throwaway HOME, from $JARVISD.
fn start() -> Daemon {
    let bin = std::env::var("JARVISD").expect("set JARVISD to a built jarvisd");
    try_start(&bin).unwrap_or_else(|e| panic!("{e}"))
}

/// Stubs for the model CLIs first on PATH, so a job worker never runs the runner's real,
/// signed-in `claude` or `codex`; on Windows Core prefers a native `<cli>.exe` anywhere on
/// PATH, so dirs holding one are dropped too. The same steps as the TS harness's inertPath.
fn inert_path(home: &std::path::Path) -> std::ffi::OsString {
    let v = vectors();
    let dir = home.join("inert-bin");
    std::fs::create_dir_all(&dir).unwrap();
    for cli in &v.inert_clis {
        let say =
            format!("cindro test harness: {cli} is a stub; live tests never run a real model CLI");
        if cfg!(windows) {
            std::fs::write(
                dir.join(format!("{cli}.cmd")),
                format!("@echo {say} 1>&2\r\n@exit /b 127\r\n"),
            )
            .unwrap();
        } else {
            let p = dir.join(cli);
            std::fs::write(&p, format!("#!/bin/sh\necho \"{say}\" >&2\nexit 127\n")).unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
            }
        }
    }
    let host = std::env::var_os("PATH").unwrap_or_default();
    let kept = std::env::split_paths(&host).filter(|d| {
        !d.as_os_str().is_empty()
            && !(cfg!(windows)
                && v.inert_clis
                    .iter()
                    .any(|c| d.join(format!("{c}.exe")).exists()))
    });
    std::env::join_paths(std::iter::once(dir).chain(kept)).unwrap()
}

/// The daemon's env: only the runner's allowlisted variables (env_drop wins: a substring, or
/// a prefix when it starts with `^`), the inert PATH and the harness's own settings.
fn daemon_env(home: &std::path::Path) -> Vec<(std::ffi::OsString, std::ffi::OsString)> {
    let v = vectors();
    let dropped = |up: &str| {
        v.env_drop.iter().any(|d| match d.strip_prefix('^') {
            Some(p) => up.starts_with(p),
            None => up.contains(d.as_str()),
        })
    };
    let mut env: Vec<(std::ffi::OsString, std::ffi::OsString)> = std::env::vars_os()
        .filter(|(k, _)| {
            let Some(up) = k.to_str().map(str::to_uppercase) else {
                return false;
            };
            up != "PATH"
                && (v.env_keep.contains(&up)
                    || v.env_keep_prefixes
                        .iter()
                        .any(|p| up.starts_with(p.as_str())))
                && !dropped(&up)
        })
        .collect();
    let mut set = |k: &str, x: std::ffi::OsString| env.push((k.into(), x));
    set("PATH", inert_path(home));
    for (k, x) in &v.env_set {
        set(k, x.into());
    }
    set("HOME", home.into());
    set("XDG_RUNTIME_DIR", home.join("run").into());
    // On Windows Core's config dir follows the profile dir, not $HOME.
    set(
        "JARVIS_CONFIG_DIR",
        home.join(".config").join("jarvis").into(),
    );
    set(
        "JARVIS_DEVICE_HEARTBEAT_MS",
        v.heartbeat_ms.to_string().into(),
    );
    if cfg!(windows) {
        set("USERPROFILE", home.into());
    }
    env
}

/// Starts `bin` in a throwaway HOME (ARCHITECTURE 10.2, the same steps as the TS harness).
/// Its stdout and stderr go to `<home>/jarvisd.log`, which is in the error when it fails to
/// start: at once with its exit status when it dies, else after the startup limit.
fn try_start(bin: &str) -> Result<Daemon, String> {
    let v = vectors();
    let n = STARTED.fetch_add(1, Ordering::SeqCst);
    let home = std::env::temp_dir().join(format!("cindro-rs-contract-{}-{n}", std::process::id()));
    let _ = std::fs::remove_dir_all(&home);
    let cfg = home.join(".config").join("jarvis");
    std::fs::create_dir_all(&cfg).unwrap();
    std::fs::create_dir_all(home.join("run")).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(home.join("run"), std::fs::Permissions::from_mode(0o700)).unwrap();
    }
    let (cp, dp) = (free_port(), free_port());
    std::fs::write(
        cfg.join("config.toml"),
        format!("let_jarvis_use_computer = false\n[ports]\ncontrol = {cp}\ndevice = {dp}\n"),
    )
    .unwrap();
    let log = std::fs::File::create(home.join("jarvisd.log")).unwrap();
    let child = match Command::new(bin)
        .env_clear()
        .envs(daemon_env(&home))
        .stdout(Stdio::from(log.try_clone().unwrap()))
        .stderr(Stdio::from(log))
        .spawn()
    {
        Ok(c) => c,
        Err(e) => {
            let _ = std::fs::remove_dir_all(&home);
            return Err(format!("jarvisd could not start ({bin}): {e}"));
        }
    };
    let mut d = Daemon {
        child,
        home,
        cfg,
        port: cp,
    };
    let poll = Duration::from_millis(v.poll_ms);
    let limit = startup_limit();
    let end = Instant::now() + limit;
    let died = |d: &mut Daemon| -> Option<String> {
        match d.child.try_wait() {
            Ok(Some(status)) => {
                std::thread::sleep(poll); // let its last output reach the log
                Some(format!(
                    "jarvisd exited at start ({status}); its log:\n{}",
                    d.log()
                ))
            }
            _ => None,
        }
    };
    let keys = [
        d.cfg.join("admin").join("admin_token"),
        d.cfg.join("control_token"),
    ];
    while !keys.iter().all(|k| k.exists()) {
        if let Some(e) = died(&mut d) {
            return Err(e);
        }
        if Instant::now() > end {
            return Err(format!(
                "jarvisd did not write its control keys within {} s; its log:\n{}",
                limit.as_secs(),
                d.log()
            ));
        }
        std::thread::sleep(poll);
    }
    // The keys are written before the control socket listens.
    let addr = std::net::SocketAddr::from(([127, 0, 0, 1], cp));
    let connect = Duration::from_millis(v.connect_timeout_ms);
    while std::net::TcpStream::connect_timeout(&addr, connect).is_err() {
        if let Some(e) = died(&mut d) {
            return Err(e);
        }
        if Instant::now() > end {
            return Err(format!(
                "jarvisd did not listen on {cp} within {} s; its log:\n{}",
                limit.as_secs(),
                d.log()
            ));
        }
        std::thread::sleep(poll);
    }
    Ok(d)
}

/// Connects once the control port listens.
async fn connect(d: &Daemon, url: &str) -> ControlConn {
    let end = Instant::now() + startup_limit();
    loop {
        if let Ok(Ok((c, _ev))) =
            tokio::time::timeout(Duration::from_secs(5), ControlConn::connect(url)).await
        {
            return c;
        }
        if Instant::now() > end {
            panic!("could not connect to jarvisd; its log:\n{}", d.log());
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

#[tokio::test]
async fn rust_link_talks_to_a_live_jarvisd() {
    let d = start();
    let vars: HashMap<String, String> = [(
        "JARVIS_CONFIG_DIR".to_string(),
        d.cfg.to_string_lossy().into_owned(),
    )]
    .into();
    let r = config::resolve(&vars, false).unwrap();
    assert_eq!(r.port, d.port);
    let conn = connect(&d, &r.url()).await;
    assert!(conn.call("ping", json!({}), Some(CALL)).await.is_ok());
    assert!(conn
        .call("status.get", json!({}), Some(CALL))
        .await
        .unwrap()
        .is_object());
    match conn.call("no.such.method", json!({}), Some(CALL)).await {
        Err(CallError::Core { code, .. }) => assert_eq!(code, "unknown_method"),
        x => panic!("{x:?}"),
    }
}

#[derive(Default)]
struct Rec(Mutex<Vec<StatePayload>>);

impl Emitter for Rec {
    fn state(&self, _to: Option<&str>, payload: &StatePayload) {
        self.0.lock().unwrap().push(payload.clone());
    }
    fn event(&self, _ev: &Value) {}
}

#[tokio::test]
async fn a_wrong_key_is_unauthorized_promptly() {
    let d = start();
    // Wait until the daemon answers the admin key, so a refusal below is about the key.
    let admin = std::fs::read_to_string(d.cfg.join("admin/admin_token")).unwrap();
    let ok = connect(&d, &d.url(admin.trim())).await;
    assert!(ok.call("ping", json!({}), Some(CALL)).await.is_ok());

    let started = Instant::now();
    let (conn, _ev) = tokio::time::timeout(CALL, ControlConn::connect(&d.url("not-the-key")))
        .await
        .expect("upgrade in time")
        .expect("Core accepts the upgrade, then refuses the key");
    let reply = conn.call("ping", json!({}), Some(CALL)).await;
    assert_eq!(reply, Err(CallError::Closed));
    let reason = tokio::time::timeout(Duration::from_secs(5), conn.closed())
        .await
        .expect("closed promptly");
    assert_eq!(reason, CloseReason::Unauthorized);
    assert!(started.elapsed() < Duration::from_secs(5));

    let rec = Arc::new(Rec::default());
    let url = d.url("not-the-key");
    let link = Link::new(
        rec.clone(),
        LinkOpts {
            url: Arc::new(move || Ok(url.clone())),
            delay: Arc::new(|_| Duration::from_secs(60)),
            handshake: CALL,
        },
    );
    let started = Instant::now();
    let err = tokio::time::timeout(Duration::from_secs(5), link.connect("main"))
        .await
        .expect("no_token promptly")
        .unwrap_err();
    assert!(started.elapsed() < Duration::from_secs(5));
    assert_eq!(err.code, "no_token");
    let states: Vec<LinkState> = rec.0.lock().unwrap().iter().map(|p| p.state).collect();
    assert_eq!(states.last(), Some(&LinkState::NoToken));
    assert!(!states.contains(&LinkState::Connected));
}

/// A stand-in jarvisd (POSIX sh) that reports its env and what `claude` resolves to into
/// `report`, then dies at start the way a broken config would.
#[cfg(unix)]
fn dying_daemon(name: &str) -> (PathBuf, PathBuf) {
    use std::os::unix::fs::PermissionsExt;
    let dir = std::env::temp_dir().join(format!("cindro-rs-fake-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let bin = dir.join("jarvisd");
    std::fs::write(
        &bin,
        format!(
            "#!/bin/sh\nenv > '{r}/env'\ncommand -v claude > '{r}/claude' 2>&1\n\
             echo 'boom: config is broken' >&2\nexit 3\n",
            r = dir.display()
        ),
    )
    .unwrap();
    std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).unwrap();
    (dir, bin)
}

#[cfg(unix)]
#[test]
fn a_daemon_that_dies_at_start_fails_fast_with_its_exit_code_and_log() {
    let (dir, bin) = dying_daemon("dies");
    let started = Instant::now();
    let err = match try_start(bin.to_str().unwrap()) {
        Err(e) => e,
        Ok(_) => panic!("a dying daemon started"),
    };
    let took = started.elapsed();
    let _ = std::fs::remove_dir_all(&dir);
    assert!(took < Duration::from_secs(10), "took {took:?}: {err}");
    assert!(err.contains("exit") && err.contains('3'), "{err}");
    assert!(err.contains("boom: config is broken"), "{err}");
}

#[cfg(unix)]
#[test]
fn the_daemon_gets_the_shared_harness_env() {
    let (dir, bin) = dying_daemon("env");
    let _ = try_start(bin.to_str().unwrap());
    let env: HashMap<String, String> = std::fs::read_to_string(dir.join("env"))
        .unwrap()
        .lines()
        .filter_map(|l| l.split_once('='))
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect();
    let claude = std::fs::read_to_string(dir.join("claude")).unwrap_or_default();
    let _ = std::fs::remove_dir_all(&dir);
    let v = vectors();
    let home = PathBuf::from(&env["HOME"]);
    let get = |k: &str| env.get(k).map(String::as_str).unwrap_or("");
    assert_eq!(
        get("JARVIS_DEVICE_HEARTBEAT_MS"),
        v.heartbeat_ms.to_string()
    );
    assert_eq!(
        get("JARVIS_CONFIG_DIR"),
        home.join(".config/jarvis").to_string_lossy()
    );
    assert_eq!(get("XDG_RUNTIME_DIR"), home.join("run").to_string_lossy());
    for (k, x) in &v.env_set {
        assert_eq!(get(k), x, "{k}");
    }
    // Every variable is one the harness sets, an allowlisted one, or the shell's own.
    let set: Vec<&str> = [
        "HOME",
        "XDG_RUNTIME_DIR",
        "JARVIS_CONFIG_DIR",
        "JARVIS_DEVICE_HEARTBEAT_MS",
        "PWD",
        "SHLVL",
        "_",
        "OLDPWD",
    ]
    .into_iter()
    .chain(v.env_set.iter().map(|(k, _)| k.as_str()))
    .collect();
    for k in env.keys() {
        let up = k.to_uppercase();
        let allowed = set.contains(&k.as_str())
            || v.env_keep.contains(&up)
            || v.env_keep_prefixes
                .iter()
                .any(|p| up.starts_with(p.as_str()));
        assert!(allowed, "{k} reached jarvisd");
    }
    // A job worker gets the inert stub, never the runner's model CLI.
    assert!(
        claude
            .trim()
            .starts_with(&*home.join("inert-bin").to_string_lossy()),
        "claude resolves to {claude:?}"
    );
}
