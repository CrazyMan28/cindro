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
    let bin = std::env::var("JARVISD").expect("set JARVISD to a built jarvisd");
    let home = std::env::temp_dir().join(format!("cindro-rs-contract-{}", std::process::id()));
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
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    for _ in 0..200 {
        if cfg.join("admin/admin_token").exists() {
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    (Daemon { child, home }, cfg)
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
