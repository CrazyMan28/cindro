//! F04 Rust link tests: frames and backoff against the shared JSON vectors (tests/vectors),
//! config resolution, and the control connection against an in-process WebSocket server.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::Duration;

use cindro_sidebar_lib::config::{self, TokenSource};
use cindro_sidebar_lib::link::backoff::control_delay_ms;
use cindro_sidebar_lib::link::control::{CallError, ControlConn};
use cindro_sidebar_lib::link::frames::{encode_request, parse};
use serde_json::{json, Value};

fn vectors(name: &str) -> Value {
    let p = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../tests/vectors")
        .join(name);
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

#[test]
fn frames_match_the_shared_vectors() {
    let v = vectors("frames.json");
    for c in v["cases"].as_array().unwrap() {
        let got = parse(c["text"].as_str().unwrap()).to_json();
        assert_eq!(got, c["want"], "case {}", c["name"]);
    }
    for r in v["requests"].as_array().unwrap() {
        let got = encode_request(
            r["id"].as_u64().unwrap(),
            r["method"].as_str().unwrap(),
            &r["params"],
        );
        assert_eq!(got, r["want"].as_str().unwrap());
    }
}

#[test]
fn backoff_matches_the_shared_vectors() {
    let v = vectors("backoff.json");
    for c in v["cases"].as_array().unwrap() {
        let got = control_delay_ms(
            c["attempt"].as_u64().unwrap() as u32,
            c["r"].as_f64().unwrap(),
        );
        let want = c["ms"].as_f64().unwrap();
        assert!(
            (got - want).abs() < 1e-3,
            "attempt {} r {}: {got} vs {want}",
            c["attempt"],
            c["r"]
        );
    }
}

fn vars(pairs: &[(&str, &str)]) -> HashMap<String, String> {
    pairs
        .iter()
        .map(|(k, v)| ((*k).to_string(), (*v).to_string()))
        .collect()
}

#[test]
fn config_dir_resolution() {
    assert_eq!(
        config::config_dir(
            &vars(&[("JARVIS_CONFIG_DIR", "/x/cfg"), ("HOME", "/h")]),
            false
        ),
        Some(PathBuf::from("/x/cfg"))
    );
    assert_eq!(
        config::config_dir(&vars(&[("HOME", "/h")]), false),
        Some(PathBuf::from("/h/.config/jarvis"))
    );
    // Windows uses %USERPROFILE%\.config\jarvis, never %APPDATA%.
    assert_eq!(
        config::config_dir(
            &vars(&[
                ("USERPROFILE", "C:\\Users\\a"),
                ("APPDATA", "C:\\Users\\a\\AppData\\Roaming")
            ]),
            true
        ),
        Some(PathBuf::from("C:\\Users\\a").join(".config").join("jarvis"))
    );
    assert_eq!(config::config_dir(&vars(&[]), false), None);
    // An empty JARVIS_CONFIG_DIR does not count.
    assert_eq!(
        config::config_dir(&vars(&[("JARVIS_CONFIG_DIR", ""), ("HOME", "/h")]), false),
        Some(PathBuf::from("/h/.config/jarvis"))
    );
}

#[test]
fn control_port_from_config_toml() {
    assert_eq!(config::control_port(""), 8795);
    assert_eq!(
        config::control_port("[ports]\ncontrol = 9100\ndevice = 9101\n"),
        9100
    );
    assert_eq!(
        config::control_port("x = 1\n[ports]\ndevice = 9101\n"),
        8795
    );
    assert_eq!(config::control_port("not toml ["), 8795);
    assert_eq!(config::control_port("[ports]\ncontrol = 0\n"), 8795);
}

/// The daemon's flat line parser (core/src/Config.cpp `Config::parseToml`), not strict TOML.
#[test]
fn control_port_follows_the_daemons_parser() {
    let cases: &[(&str, &str, u16)] = &[
        ("top-level control_port", "control_port = 9200\n", 9200),
        ("dotted ports.control", "ports.control = 9201\n", 9201),
        ("quoted value", "[ports]\ncontrol = \"9202\"\n", 9202),
        ("single quotes", "[ports]\ncontrol = '9203'\n", 9203),
        ("inline comment", "[ports]\ncontrol = 9204 # moved\n", 9204),
        (
            "invalid TOML elsewhere",
            "name = my laptop\npath = C:\\Users\\a\\x\"y\nbroken [\n[ports]\ncontrol = 9205\n",
            9205,
        ),
        (
            "the last value wins",
            "control_port = 9100\n[ports]\ncontrol = 9206\n",
            9206,
        ),
        (
            "control_port inside another section",
            "[x]\ncontrol_port = 9207\n",
            8795,
        ),
        (
            "the device port is not it",
            "[ports]\ndevice = 9208\n",
            8795,
        ),
        ("out of range", "[ports]\ncontrol = 70000\n", 8795),
        ("not a number", "[ports]\ncontrol = abc\n", 8795),
        ("CRLF line ends", "[ports]\r\ncontrol = 9209\r\n", 9209),
        (
            "a commented-out line",
            "[ports]\n# control = 1\ncontrol = 9210\n",
            9210,
        ),
    ];
    for (name, text, want) in cases {
        assert_eq!(config::control_port(text), *want, "{name}");
    }
}

fn tmp() -> PathBuf {
    let d = std::env::temp_dir().join(format!(
        "cindro-cfg-{}-{}",
        std::process::id(),
        rand_suffix()
    ));
    std::fs::create_dir_all(&d).unwrap();
    d
}
fn rand_suffix() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos()
}

#[test]
fn admin_token_first_then_legacy_control_token() {
    let d = tmp();
    assert!(config::read_token(&d).is_err());
    std::fs::write(d.join("control_token"), "legacy\n").unwrap();
    let t = config::read_token(&d).unwrap();
    assert_eq!(
        (t.value.as_str(), t.source),
        ("legacy", TokenSource::LegacyControl)
    );
    std::fs::create_dir_all(d.join("admin")).unwrap();
    std::fs::write(d.join("admin/admin_token"), "  adm1n \n").unwrap();
    let t = config::read_token(&d).unwrap();
    assert_eq!((t.value.as_str(), t.source), ("adm1n", TokenSource::Admin));
    std::fs::remove_dir_all(&d).unwrap();
}

#[test]
fn resolve_builds_the_local_url_and_never_prints_the_token() {
    let d = tmp();
    std::fs::create_dir_all(d.join("admin")).unwrap();
    std::fs::write(d.join("admin/admin_token"), "s3cret").unwrap();
    std::fs::write(d.join("config.toml"), "[ports]\ncontrol = 9333\n").unwrap();
    let r = config::resolve(&vars(&[("JARVIS_CONFIG_DIR", d.to_str().unwrap())]), false).unwrap();
    assert_eq!(r.port, 9333);
    assert_eq!(r.url(), "ws://127.0.0.1:9333/control/ws?token=s3cret");
    assert!(!format!("{r:?}").contains("s3cret"));
    std::fs::remove_dir_all(&d).unwrap();
}

// ---- ControlConn against an in-process server ----

mod server {
    use futures_util::{SinkExt, StreamExt};
    use serde_json::{json, Value};
    use tokio::net::TcpListener;
    use tokio_tungstenite::tungstenite::Message;

    /// Answers `fast` at once and `slow` after 80 ms; emits one event on connect.
    pub async fn start() -> String {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = l.local_addr().unwrap();
        tokio::spawn(async move {
            while let Ok((s, _)) = l.accept().await {
                tokio::spawn(async move {
                    let ws = tokio_tungstenite::accept_async(s).await.unwrap();
                    let (tx, mut rx) = ws.split();
                    let tx = std::sync::Arc::new(tokio::sync::Mutex::new(tx));
                    tx.lock()
                        .await
                        .send(Message::text(
                            json!({"v":1,"event":"hello","data":{"n":1}}).to_string(),
                        ))
                        .await
                        .ok();
                    while let Some(Ok(m)) = rx.next().await {
                        let Ok(text) = m.to_text() else { continue };
                        let req: Value = serde_json::from_str(text).unwrap_or(Value::Null);
                        let id = req["id"].clone();
                        let method = req["method"].as_str().unwrap_or("").to_string();
                        let tx = tx.clone();
                        tokio::spawn(async move {
                            let reply = match method.as_str() {
                                "slow" => {
                                    tokio::time::sleep(std::time::Duration::from_millis(80)).await;
                                    json!({"v":1,"id":id,"ok":true,"result":{"who":"slow"}})
                                }
                                "fast" => json!({"v":1,"id":id,"ok":true,"result":{"who":"fast"}}),
                                "hang" => return,
                                _ => {
                                    json!({"v":1,"id":id,"ok":false,"error":{"code":"unknown_method","message":"nope"}})
                                }
                            };
                            tx.lock()
                                .await
                                .send(Message::text(reply.to_string()))
                                .await
                                .ok();
                        });
                    }
                });
            }
        });
        format!("ws://{addr}/control/ws?token=t")
    }
}

#[tokio::test]
async fn control_conn_correlates_by_id_and_maps_errors() {
    let url = server::start().await;
    let (conn, mut events) = ControlConn::connect(&url).await.unwrap();
    let ev = tokio::time::timeout(Duration::from_secs(2), events.recv())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(ev, json!({"event":"hello","data":{"n":1}}));

    let slow = conn.call("slow", json!({}), Some(Duration::from_secs(2)));
    let fast = conn.call("fast", json!({}), Some(Duration::from_secs(2)));
    let (s, f) = tokio::join!(slow, fast);
    assert_eq!(s.unwrap(), json!({"who":"slow"}));
    assert_eq!(f.unwrap(), json!({"who":"fast"}));

    match conn.call("other", json!({}), None).await {
        Err(CallError::Core { code, message }) => assert_eq!(
            (code.as_str(), message.as_str()),
            ("unknown_method", "nope")
        ),
        x => panic!("{x:?}"),
    }
    match conn
        .call("hang", json!({}), Some(Duration::from_millis(50)))
        .await
    {
        Err(CallError::Timeout) => {}
        x => panic!("{x:?}"),
    }
}

#[tokio::test]
async fn control_conn_ids_are_monotonic() {
    let url = server::start().await;
    let (conn, _events) = ControlConn::connect(&url).await.unwrap();
    let a = conn.next_id();
    let b = conn.next_id();
    assert!(b > a && a > 0);
}

#[tokio::test]
async fn control_conn_reports_a_closed_socket() {
    match ControlConn::connect("ws://127.0.0.1:1/control/ws?token=t").await {
        Err(_) => {}
        Ok(_) => panic!("connected to a closed port"),
    }
}

/// Accepts one socket and closes it at once with `code` / `reason`.
async fn closing_server(code: u16, reason: &'static str) -> String {
    use futures_util::SinkExt;
    use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;
    use tokio_tungstenite::tungstenite::protocol::CloseFrame;
    use tokio_tungstenite::tungstenite::Message;
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async move {
        let (s, _) = l.accept().await.unwrap();
        let mut ws = tokio_tungstenite::accept_async(s).await.unwrap();
        ws.send(Message::Close(Some(CloseFrame {
            code: CloseCode::from(code),
            reason: reason.into(),
        })))
        .await
        .ok();
        tokio::time::sleep(Duration::from_millis(200)).await;
    });
    format!("ws://{addr}/control/ws?token=t")
}

#[tokio::test]
async fn a_1008_unauthorized_close_is_unauthorized_and_other_1008s_keep_their_reason() {
    use cindro_sidebar_lib::link::control::CloseReason;
    let (conn, _ev) = ControlConn::connect(&closing_server(1008, "unauthorized").await)
        .await
        .unwrap();
    assert_eq!(
        tokio::time::timeout(Duration::from_secs(2), conn.closed())
            .await
            .unwrap(),
        CloseReason::Unauthorized
    );
    let (conn, _ev) = ControlConn::connect(&closing_server(1008, "missed heartbeats").await)
        .await
        .unwrap();
    assert_eq!(
        tokio::time::timeout(Duration::from_secs(2), conn.closed())
            .await
            .unwrap(),
        CloseReason::Policy("missed heartbeats".into())
    );
    let (conn, _ev) = ControlConn::connect(&closing_server(1001, "bye").await)
        .await
        .unwrap();
    assert_eq!(
        tokio::time::timeout(Duration::from_secs(2), conn.closed())
            .await
            .unwrap(),
        CloseReason::Lost
    );
}

/// F04 behaviour, unchanged: on the control socket a 1008 means the admin key was refused.
#[test]
fn the_control_link_shows_no_token_after_a_1008_and_reconnects_otherwise() {
    use cindro_sidebar_lib::link::control::CloseReason;
    use cindro_sidebar_lib::link::manager::{state_after_close, LinkState};
    assert_eq!(
        state_after_close(&CloseReason::Unauthorized),
        LinkState::NoToken
    );
    assert_eq!(
        state_after_close(&CloseReason::Policy("loopback only".into())),
        LinkState::NoToken
    );
    assert_eq!(state_after_close(&CloseReason::Lost), LinkState::Offline);
}
