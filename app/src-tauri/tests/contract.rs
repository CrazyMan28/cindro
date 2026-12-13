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

/// The TS harness waits as long: a loaded CI box can take well over 10 s to start jarvisd.
const STARTUP: Duration = Duration::from_secs(45);
const CALL: Duration = Duration::from_secs(15);

struct Daemon {
    child: Child,
    home: PathBuf,
    cfg: PathBuf,
    port: u16,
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

/// A jarvisd in a throwaway HOME. Its stdout and stderr go to `<home>/jarvisd.log`, which is
/// printed when it fails to start.
fn start() -> Daemon {
    let bin = std::env::var("JARVISD").expect("set JARVISD to a built jarvisd");
    let n = STARTED.fetch_add(1, Ordering::SeqCst);
    let home = std::env::temp_dir().join(format!("cindro-rs-contract-{}-{n}", std::process::id()));
    let cfg = home.join(".config/jarvis");
    std::fs::create_dir_all(&cfg).unwrap();
    std::fs::create_dir_all(home.join("run")).unwrap();
    let (cp, dp) = (free_port(), free_port());
    std::fs::write(
        cfg.join("config.toml"),
        format!("let_jarvis_use_computer = false\n[ports]\ncontrol = {cp}\ndevice = {dp}\n"),
    )
    .unwrap();
    let log = std::fs::File::create(home.join("jarvisd.log")).unwrap();
    let child = Command::new(bin)
        .env_clear()
        .env("PATH", std::env::var("PATH").unwrap_or_default())
        .env("HOME", &home)
        .env("XDG_RUNTIME_DIR", home.join("run"))
        .env("QT_QPA_PLATFORM", "offscreen")
        .env("JARVIS_DEVICE_HEARTBEAT_MS", "1000")
        .stdout(Stdio::from(log.try_clone().unwrap()))
        .stderr(Stdio::from(log))
        .spawn()
        .unwrap();
    let d = Daemon {
        child,
        home,
        cfg,
        port: cp,
        device_port: dp,
    };
    let keys = [d.cfg.join("admin/admin_token"), d.cfg.join("control_token")];
    let end = Instant::now() + STARTUP;
    while !keys.iter().all(|k| k.exists()) {
        if Instant::now() > end {
            panic!(
                "jarvisd did not write its control keys within {} s; its log:\n{}",
                STARTUP.as_secs(),
                d.log()
            );
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    d
}

/// Connects once the control port listens.
async fn connect(d: &Daemon, url: &str) -> ControlConn {
    let end = Instant::now() + STARTUP;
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

async fn admin_conn(d: &Daemon) -> ControlConn {
    let vars: HashMap<String, String> = [(
        "JARVIS_CONFIG_DIR".to_string(),
        d.cfg.to_string_lossy().into_owned(),
    )]
    .into();
    let r = config::resolve(&vars, false).unwrap();
    connect(d, &r.url()).await
}

#[tokio::test]
async fn rust_device_link_pairs_authenticates_heartbeats_and_ends_on_revoke() {
    use cindro_sidebar_lib::identity::Identity;
    use cindro_sidebar_lib::link::device;
    use cindro_sidebar_lib::link::handshake::{classify_close, CloseKind, PairInfo, Role};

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
                "desktop"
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

        // Pair: the server's key is pinned from the ack.
        let paired = device::pair(&url, &id, &info, &code).await.expect("pairs");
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

/// N.daemon-connect-local: the built binary's `--selftest` reaches the harness jarvisd
/// (app-contract runs this as its own step).
#[test]
fn the_built_binary_selftest_reaches_the_harness_jarvisd() {
    let d = start();
    let mut last = String::new();
    // jarvisd may still be opening its control port.
    let end = Instant::now() + STARTUP;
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
