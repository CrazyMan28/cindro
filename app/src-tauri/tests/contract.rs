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

/// The TS harness waits as long: a loaded CI box can take well over 10 s to start jarvisd.
const STARTUP: Duration = Duration::from_secs(45);
const CALL: Duration = Duration::from_secs(15);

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
        // F05: a fast heartbeat so the live device tests see it in seconds.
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
