//! F04/F05 live tests for the Rust link: ControlConn, Link and the Contract C device link
//! against a real jarvisd. Built only with `--features contract` (CI's app-contract job runs it
//! after building the daemon); needs JARVISD. Every live call has a timeout so CI cannot hang
//! on a silent daemon.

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
    /// The Contract C device port (F05).
    device_port: u16,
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
        device_port: dp,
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
            call_timeout: CALL,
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

// ---- F12: desktop watches ----

/// A window that closes while another keeps the socket lets go of its desktop watch at Core (the
/// socket stays open, so Core would keep it otherwise). Checked with a second unwatch from the
/// window that stays: Core answers `removed: false` for a watch it already dropped.
#[tokio::test]
async fn a_closing_windows_desktop_watch_is_dropped_at_core() {
    let d = start();
    let admin = std::fs::read_to_string(d.cfg.join("admin/admin_token")).unwrap();
    let ready = connect(&d, &d.url(admin.trim())).await;
    assert!(ready.call("ping", json!({}), Some(CALL)).await.is_ok());
    let url = d.url(admin.trim());
    let link = Link::new(
        Arc::new(Rec::default()),
        LinkOpts {
            url: Arc::new(move || Ok(url.clone())),
            delay: Arc::new(|_| Duration::from_secs(60)),
            handshake: CALL,
            call_timeout: CALL,
        },
    );
    link.connect("main").await.unwrap();
    link.connect("popout").await.unwrap();
    let standing = tokio::time::timeout(CALL, link.call("bots.standing", json!({"id":"exec"})))
        .await
        .unwrap()
        .unwrap();
    let sid = standing["session_id"].as_str().expect("a standing session");
    let watch = |holder: &'static str| {
        let link = link.clone();
        let params = json!({"session_id": sid, "mode": "thumb", "width": 320});
        async move {
            tokio::time::timeout(CALL, link.call_from(holder, "desktop.watch", params))
                .await
                .unwrap()
                .unwrap()["watch_id"]
                .as_str()
                .unwrap()
                .to_string()
        }
    };
    let kept = watch("main").await;
    let gone = watch("popout").await;
    link.close("popout").await;
    tokio::time::sleep(Duration::from_secs(1)).await;
    let unwatch = |id: String| {
        let link = link.clone();
        async move {
            tokio::time::timeout(
                CALL,
                link.call_from("main", "desktop.unwatch", json!({"watch_id": id})),
            )
            .await
            .unwrap()
            .unwrap()
        }
    };
    assert_eq!(
        unwatch(gone).await,
        json!({"removed": false}),
        "Core dropped it"
    );
    assert_eq!(
        unwatch(kept).await,
        json!({"removed": true}),
        "main's is kept"
    );
    link.close("main").await;
}

// ---- F05: Contract C device link ----

/// The admin control connection (the local app's key).
async fn admin_conn(d: &Daemon) -> ControlConn {
    let token = std::fs::read_to_string(d.cfg.join("admin/admin_token")).unwrap();
    connect(d, &d.url(token.trim())).await
}

#[tokio::test]
async fn rust_device_link_pairs_authenticates_heartbeats_and_ends_on_revoke() {
    use cindro_sidebar_lib::identity::Identity;
    use cindro_sidebar_lib::link::device;
    use cindro_sidebar_lib::link::handshake::{
        classify_close, parse_pair_payload, CloseKind, PairInfo, Role,
    };

    let d = start();
    let admin = admin_conn(&d).await;
    let url = format!("ws://127.0.0.1:{}/device/ws", d.device_port);

    for role in [Role::Client, Role::Phone] {
        let role_name = match role {
            Role::Client => "client",
            Role::Phone => "phone",
        };
        let id = Identity::generate();
        let info = PairInfo {
            name: format!("rust {role_name}"),
            kind: if role == Role::Phone {
                "phone"
            } else {
                cindro_sidebar_lib::identity::desktop_kind()
            }
            .into(),
            platform: "linux".into(),
            machine_id: format!("rs-{role_name}"),
        };
        let started = admin
            .call("devices.pair_start", json!({"role": role_name}), Some(CALL))
            .await
            .expect("pair_start");
        let code = started["code"].as_str().expect("a pair code").to_string();
        // The QR the admin shows carries the fp: that is the trust anchor, not the ack.
        let qr = parse_pair_payload(started["payload"].as_str().expect("a QR payload"))
            .expect("a jarvis://pair payload");
        assert_eq!(qr.code, code);
        let qr_fp = qr.fp.expect("the QR carries the fp");

        // Pair: the ack must agree with the QR fp.
        let paired = device::pair(&url, &id, &info, &code, Some(&qr_fp), role)
            .await
            .expect("pairs");
        assert_eq!(paired.pin.fp, qr_fp);
        assert!(paired.fp_warning.is_none());
        assert_eq!(paired.device_id, id.device_id());
        assert_eq!(
            cindro_sidebar_lib::identity::fingerprint_for(
                &base64::Engine::decode(
                    &base64::engine::general_purpose::STANDARD,
                    &paired.pin.server_pk_b64
                )
                .unwrap()
            ),
            paired.pin.fp
        );
        assert!(paired.capabilities.as_object().unwrap().len() > 10);

        // Reconnect with mutual auth.
        let authed = device::connect(&url, &id, &info, &paired.pin, role)
            .await
            .expect("authenticates");
        assert_eq!(authed.device_id, id.device_id());
        assert!(authed.fp_warning.is_none());
        assert_eq!(authed.heartbeat.interval_ms(), 1000);
        assert!(authed.capabilities.get("device.heartbeat").is_some());

        // After auth the envelope is Contract A.
        let hb = authed
            .conn
            .call("device.heartbeat", json!({}), Some(Duration::from_secs(5)))
            .await
            .expect("heartbeat");
        assert_eq!(hb["next_heartbeat_ms"], 1000);

        // Caps go as an object and Core stores them (devices.list shows them).
        let caps = json!({"claude_version": "2.1.0", "claude_models": ["sonnet"],
                          "claude_auth": {"ok": true, "account_fingerprint": "ab12", "detail": ""}});
        authed
            .conn
            .call(
                "device.heartbeat",
                cindro_sidebar_lib::link::heartbeat::params(
                    Some(caps.as_object().unwrap().clone()),
                    None,
                ),
                Some(Duration::from_secs(5)),
            )
            .await
            .expect("heartbeat with caps");
        let listed = admin
            .call("devices.list", json!({}), Some(CALL))
            .await
            .expect("devices.list");
        let row = listed["devices"]
            .as_array()
            .unwrap()
            .iter()
            .find(|d| d["id"] == json!(id.device_id()))
            .expect("the device is listed")
            .clone();
        assert_eq!(row["caps"], caps, "{row}");
        if role == Role::Client {
            match authed
                .conn
                .call(
                    "auth.approve",
                    json!({"challenge_id": "none"}),
                    Some(Duration::from_secs(5)),
                )
                .await
            {
                Err(CallError::Core { code, .. }) => assert_eq!(code, "forbidden"),
                x => panic!("a client must not approve: {x:?}"),
            }
        }

        // Revoke: a terminal close that wipes launcher previews.
        admin
            .call("devices.revoke", json!({"id": id.device_id()}), Some(CALL))
            .await
            .expect("revoke");
        tokio::time::timeout(Duration::from_secs(10), authed.conn.closed())
            .await
            .expect("closes after revoke");
        let (_, reason) = authed.conn.close_detail().expect("a close frame");
        assert_eq!(reason, "device revoked");
        assert_eq!(
            classify_close(&reason),
            CloseKind {
                terminal: true,
                wipe_previews: true
            }
        );

        // And the key no longer gets in.
        match device::connect(&url, &id, &info, &paired.pin, role).await {
            Err(device::DeviceError::Refused { code, kind }) => {
                assert_eq!(code, "not_paired");
                assert!(kind.terminal && kind.wipe_previews);
            }
            Err(e) => panic!("expected not_paired, got {e:?}"),
            Ok(_) => panic!("a revoked device must not authenticate"),
        }
    }
}

/// The supervised DeviceConn heartbeats on its own: with a 1 s heartbeat Core would close a
/// silent one-shot socket after about 3 s ("missed heartbeats"); this one stays connected.
#[tokio::test]
async fn a_supervised_device_conn_stays_connected_with_a_fast_heartbeat() {
    use std::sync::Arc;

    use cindro_sidebar_lib::identity::{desktop_kind, Identity};
    use cindro_sidebar_lib::link::device;
    use cindro_sidebar_lib::link::device_conn::{
        DeviceConn, DeviceConnOpts, DeviceEmitter, DeviceState,
    };
    use cindro_sidebar_lib::link::handshake::{parse_pair_payload, PairInfo, Role};

    #[derive(Default)]
    struct Heard(Mutex<Vec<DeviceState>>);
    impl DeviceEmitter for Heard {
        fn state(&self, s: &DeviceState) {
            self.0.lock().unwrap().push(s.clone());
        }
        fn event(&self, _ev: &Value) {}
    }

    let d = start();
    let admin = admin_conn(&d).await;
    let url = format!("ws://127.0.0.1:{}/device/ws", d.device_port);
    let id = Arc::new(Identity::generate());
    let info = PairInfo {
        name: "supervised".into(),
        kind: desktop_kind().into(),
        platform: "linux".into(),
        machine_id: "rs-supervised".into(),
    };
    let started = admin
        .call("devices.pair_start", json!({"role": "client"}), Some(CALL))
        .await
        .expect("pair_start");
    let qr = parse_pair_payload(started["payload"].as_str().unwrap()).unwrap();
    let paired = device::pair(&url, &id, &info, &qr.code, qr.fp.as_deref(), Role::Client)
        .await
        .expect("pairs");

    let heard = Arc::new(Heard::default());
    let mut opts = DeviceConnOpts::new(url, info, paired.pin, Role::Client);
    opts.ping_every = Duration::from_millis(500);
    let conn = DeviceConn::start(Arc::clone(&id), opts, heard.clone());
    let end = Instant::now() + CALL;
    while !heard
        .0
        .lock()
        .unwrap()
        .iter()
        .any(|s| matches!(s, DeviceState::Connected { .. }))
    {
        assert!(
            Instant::now() < end,
            "never connected: {:?}",
            heard.0.lock().unwrap()
        );
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    tokio::time::sleep(Duration::from_millis(4500)).await;
    {
        let states = heard.0.lock().unwrap();
        assert!(
            !states
                .iter()
                .any(|s| matches!(s, DeviceState::Offline { .. } | DeviceState::Blocked { .. })),
            "it dropped: {states:?}; jarvisd log:\n{}",
            d.log()
        );
    }
    assert!(conn.call("ping", json!({}), Some(CALL)).await.is_ok());
    assert!(
        conn.launcher_grant().is_some(),
        "a normal reconnect is granted"
    );
    conn.close().await;
    assert_eq!(heard.0.lock().unwrap().last(), Some(&DeviceState::Idle));
}

/// The next handshake frame (events skipped), or `{close: reason}`.
async fn next_frame(
    rx: &mut futures_util::stream::SplitStream<cindro_sidebar_lib::link::control::Stream>,
) -> Value {
    use futures_util::StreamExt;
    use tokio_tungstenite::tungstenite::Message;
    let fut = async {
        loop {
            match rx.next().await {
                Some(Ok(Message::Text(t))) => {
                    let v: Value = serde_json::from_str(t.as_str()).unwrap();
                    if v.get("event").is_none() {
                        return v;
                    }
                }
                Some(Ok(Message::Close(f))) => {
                    return json!({"close": f.map(|f| f.reason.to_string())})
                }
                Some(Ok(_)) => {}
                _ => return Value::Null,
            }
        }
    };
    tokio::time::timeout(CALL, fut)
        .await
        .expect("a frame in time")
}

/// Pairs a fresh client or phone with the QR fp and returns what reconnecting needs.
async fn pair_live(
    admin: &ControlConn,
    url: &str,
    role: cindro_sidebar_lib::link::handshake::Role,
    expected_fp: Option<&str>,
) -> (
    cindro_sidebar_lib::identity::Identity,
    cindro_sidebar_lib::link::handshake::PairInfo,
    cindro_sidebar_lib::link::device::Paired,
    String,
) {
    use cindro_sidebar_lib::identity::{desktop_kind, Identity};
    use cindro_sidebar_lib::link::device;
    use cindro_sidebar_lib::link::handshake::{parse_pair_payload, PairInfo, Role};
    let role_name = if role == Role::Phone {
        "phone"
    } else {
        "client"
    };
    let id = Identity::generate();
    let info = PairInfo {
        name: format!("rust {role_name}"),
        kind: if role == Role::Phone {
            "phone"
        } else {
            desktop_kind()
        }
        .into(),
        platform: "linux".into(),
        machine_id: format!("rs-{role_name}-{}", id.device_id()),
    };
    let started = admin
        .call("devices.pair_start", json!({"role": role_name}), Some(CALL))
        .await
        .expect("pair_start");
    let qr = parse_pair_payload(started["payload"].as_str().unwrap()).unwrap();
    let qr_fp = qr.fp.clone().unwrap();
    let paired = device::pair(
        url,
        &id,
        &info,
        &qr.code,
        Some(expected_fp.unwrap_or(&qr_fp)),
        role,
    )
    .await
    .expect("pairs");
    (id, info, paired, qr_fp)
}

#[tokio::test]
async fn live_server_proof_grants_bad_signatures_and_the_kill_switch() {
    use cindro_sidebar_lib::identity::{fingerprint_for, Identity};
    use cindro_sidebar_lib::link::device::{self, DeviceError};
    use cindro_sidebar_lib::link::handshake::{
        classify_close, classify_handshake_error, reconnect_hello, CloseKind, Pin, Role,
        ServerProofError,
    };
    use futures_util::{SinkExt, StreamExt};
    use tokio_tungstenite::tungstenite::Message;

    let d = start();
    let admin = admin_conn(&d).await;
    let url = format!("ws://127.0.0.1:{}/device/ws", d.device_port);

    // A normal reconnect is granted launcher previews, for a client and for a phone
    // (DeviceServer issues the grant whenever the device is not stopped).
    for role in [Role::Client, Role::Phone] {
        let (id, info, paired, _) = pair_live(&admin, &url, role, None).await;
        let a = device::connect(&url, &id, &info, &paired.pin, role)
            .await
            .expect("authenticates");
        assert!(a.launcher_preview_sig.is_some(), "{role:?} is granted");
        a.conn.close().await;
    }

    // A client whose pin is another key (with that key's own fp) refuses the server.
    let (id, info, _paired, _) = pair_live(&admin, &url, Role::Client, None).await;
    let other = Identity::generate();
    let other_pin = Pin {
        fp: fingerprint_for(&other.public_key()),
        server_pk_b64: other.public_b64(),
    };
    match device::connect(&url, &id, &info, &other_pin, Role::Client).await {
        Err(DeviceError::ServerProof(ServerProofError::FpMismatch)) => {}
        Err(e) => panic!("expected FpMismatch, got {e:?}"),
        Ok(_) => panic!("a client must refuse another server key"),
    }

    // A client paired against a QR fp that is not the server's is refused at pairing...
    let started = admin
        .call("devices.pair_start", json!({"role": "client"}), Some(CALL))
        .await
        .unwrap();
    let code = started["code"].as_str().unwrap();
    match device::pair(
        &url,
        &Identity::generate(),
        &info,
        code,
        Some("0000000000000000"),
        Role::Client,
    )
    .await
    {
        Err(DeviceError::ServerProof(ServerProofError::FpMismatch)) => {}
        x => panic!("expected FpMismatch, got {x:?}"),
    }
    // ...while a phone keeps the QR pin, is warned, and gets no grant on reconnect.
    let (pid, pinfo, ppaired, _) =
        pair_live(&admin, &url, Role::Phone, Some("0000000000000000")).await;
    assert_eq!(ppaired.fp_warning, Some(ServerProofError::FpMismatch));
    assert_eq!(ppaired.pin.fp, "0000000000000000");
    let warned = device::connect(&url, &pid, &pinfo, &ppaired.pin, Role::Phone)
        .await
        .expect("a phone continues with a warning");
    assert_eq!(warned.fp_warning, Some(ServerProofError::FpMismatch));
    assert!(warned.launcher_preview_sig.is_none());
    warned.conn.close().await;

    // Signing the wrong bytes: a terminal bad_signature that wipes previews.
    let (ws, _) = tokio_tungstenite::connect_async(&url).await.unwrap();
    let (mut tx, mut rx) = ws.split();
    tx.send(Message::text(
        reconnect_hello(&id, &info, &[7u8; 32]).to_string(),
    ))
    .await
    .unwrap();
    let challenge = next_frame(&mut rx).await;
    assert!(challenge["challenge"].is_string());
    let wrong = base64::Engine::encode(
        &base64::engine::general_purpose::STANDARD,
        id.sign(b"not the challenge"),
    );
    tx.send(Message::text(json!({ "sig": wrong }).to_string()))
        .await
        .unwrap();
    let refused = next_frame(&mut rx).await;
    assert_eq!(refused["error"]["code"], "bad_signature", "{refused}");
    assert_eq!(
        classify_handshake_error("bad_signature"),
        CloseKind {
            terminal: true,
            wipe_previews: true
        }
    );
    let closed = next_frame(&mut rx).await;
    assert_eq!(closed["close"], "bad signature");

    // The kill switch for one device: previews are wiped, but it is not terminal; the device
    // reconnects (without a grant) and is granted again once the switch is cleared.
    let (kid, kinfo, kpaired, _) = pair_live(&admin, &url, Role::Client, None).await;
    let a = device::connect(&url, &kid, &kinfo, &kpaired.pin, Role::Client)
        .await
        .expect("authenticates");
    admin
        .call(
            "killswitch.set",
            json!({"scope": "device", "id": kid.device_id(), "reason": "contract test"}),
            Some(CALL),
        )
        .await
        .expect("killswitch.set");
    tokio::time::timeout(CALL, a.conn.closed())
        .await
        .expect("closed by the kill switch");
    let (_, reason) = a.conn.close_detail().expect("a close frame");
    assert_eq!(reason, "device stopped by a kill switch");
    assert_eq!(
        classify_close(&reason),
        CloseKind {
            terminal: false,
            wipe_previews: true
        }
    );
    let again = device::connect(&url, &kid, &kinfo, &kpaired.pin, Role::Client)
        .await
        .expect("a stopped device stays paired");
    assert!(
        again.launcher_preview_sig.is_none(),
        "no grant while stopped"
    );
    again.conn.close().await;
    admin
        .call(
            "killswitch.clear",
            json!({"scope": "device", "id": kid.device_id()}),
            Some(CALL),
        )
        .await
        .expect("killswitch.clear");
    let back = device::connect(&url, &kid, &kinfo, &kpaired.pin, Role::Client)
        .await
        .expect("authenticates");
    assert!(back.launcher_preview_sig.is_some(), "granted again");
    back.conn.close().await;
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

/// N.daemon-connect-local: the built binary's `--selftest` reaches the harness jarvisd
/// (app-contract runs this as its own step).
#[test]
fn the_built_binary_selftest_reaches_the_harness_jarvisd() {
    let d = start();
    let mut last = String::new();
    // jarvisd may still be opening its control port.
    let end = Instant::now() + startup_limit();
    while Instant::now() < end {
        let out = Command::new(env!("CARGO_BIN_EXE_cindro-sidebar"))
            .arg("--selftest")
            .env("JARVIS_CONFIG_DIR", &d.cfg)
            .env_remove("DISPLAY")
            .env_remove("WAYLAND_DISPLAY")
            .output()
            .expect("spawn cindro-sidebar --selftest");
        assert!(out.status.success(), "{out:?}");
        last = String::from_utf8_lossy(&out.stdout).into_owned();
        if last.lines().any(|l| l.ends_with(" core=connected")) {
            return;
        }
        std::thread::sleep(Duration::from_millis(500));
    }
    panic!(
        "selftest never said core=connected; last stdout:\n{last}\njarvisd log:\n{}",
        d.log()
    );
}
