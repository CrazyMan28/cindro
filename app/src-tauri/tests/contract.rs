//! F04 live test for the Rust link: ControlConn against a real jarvisd. Built only with
//! `--features contract` (CI's build-test job runs it after building the daemon); needs JARVISD.

use std::collections::HashMap;
use std::process::{Child, Command, Stdio};
use std::time::Duration;

use cindro_sidebar_lib::config;
use cindro_sidebar_lib::link::control::{CallError, ControlConn};
use serde_json::json;

struct Daemon {
    child: Child,
    home: std::path::PathBuf,
}
impl Drop for Daemon {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        let _ = std::fs::remove_dir_all(&self.home);
    }
}

fn free_port() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

fn start() -> (Daemon, std::path::PathBuf) {
    let (d, cfg, _) = start_with_ports();
    (d, cfg)
}

/// Starts jarvisd and also returns its device port.
fn start_with_ports() -> (Daemon, std::path::PathBuf, u16) {
    let bin = std::env::var("JARVISD").expect("set JARVISD to a built jarvisd");
    static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let n = N.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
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
    let child = Command::new(bin)
        .env_clear()
        .env("PATH", std::env::var("PATH").unwrap_or_default())
        .env("HOME", &home)
        .env("XDG_RUNTIME_DIR", home.join("run"))
        .env("QT_QPA_PLATFORM", "offscreen")
        .env("JARVIS_DEVICE_HEARTBEAT_MS", "1000")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    for _ in 0..900 {
        if cfg.join("admin/admin_token").exists() {
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    (Daemon { child, home }, cfg, dp)
}

#[tokio::test]
async fn rust_link_talks_to_a_live_jarvisd() {
    let (_d, cfg) = start();
    let vars: HashMap<String, String> = [(
        "JARVIS_CONFIG_DIR".to_string(),
        cfg.to_string_lossy().into_owned(),
    )]
    .into();
    let r = config::resolve(&vars, false).unwrap();
    let mut conn = None;
    for _ in 0..100 {
        if let Ok((c, _ev)) = ControlConn::connect(&r.url()).await {
            conn = Some(c);
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let conn = conn.expect("connects to jarvisd");
    assert!(conn.call("ping", json!({}), None).await.is_ok());
    assert!(conn
        .call("status.get", json!({}), None)
        .await
        .unwrap()
        .is_object());
    match conn.call("no.such.method", json!({}), None).await {
        Err(CallError::Core { code, .. }) => assert_eq!(code, "unknown_method"),
        x => panic!("{x:?}"),
    }
}

async fn admin_conn(cfg: &std::path::Path) -> ControlConn {
    let vars: HashMap<String, String> = [(
        "JARVIS_CONFIG_DIR".to_string(),
        cfg.to_string_lossy().into_owned(),
    )]
    .into();
    let r = config::resolve(&vars, false).unwrap();
    for _ in 0..100 {
        if let Ok((c, _ev)) = ControlConn::connect(&r.url()).await {
            return c;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("admin connects to jarvisd");
}

#[tokio::test]
async fn rust_device_link_pairs_authenticates_heartbeats_and_ends_on_revoke() {
    use cindro_sidebar_lib::identity::Identity;
    use cindro_sidebar_lib::link::device;
    use cindro_sidebar_lib::link::handshake::{
        classify_close, parse_pair_payload, CloseKind, PairInfo, Role,
    };

    let (_d, cfg, device_port) = start_with_ports();
    let admin = admin_conn(&cfg).await;
    let url = format!("ws://127.0.0.1:{device_port}/device/ws");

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
            .call("devices.pair_start", json!({"role": role_name}), None)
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
            .call("devices.list", json!({}), None)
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
            .call("devices.revoke", json!({"id": id.device_id()}), None)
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
