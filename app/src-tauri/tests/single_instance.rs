//! F11: the single-instance protocol (ARCHITECTURE §7 `single_instance`, FEATURES
//! N.single-instance-linux / -windows). Linux: the local socket `cindro-sidebar` in the temp
//! dir (where Qt's QLocalServer puts it), guarded by a `flock` on a sibling lock file.
//! Windows: the mutex `Local\cindro-sidebar-<session>-<sha256(profile)>` plus a named pipe of
//! the same name. One line in, `ok` or `invalid` out.

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use cindro_sidebar_lib::desktop::single_instance::{
    acquire, endpoint_base, forward, parse_reply, present_if_running, valid_hotkey,
    windows_instance_name, Acquired, Command, Endpoint, Reply, MAX_COMMAND_BYTES, MAX_REPLY_BYTES,
};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

fn unique(tag: &str) -> Endpoint {
    static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let n = N.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    Endpoint::named(&format!("cindro-test-{tag}-{}-{n}", std::process::id()))
}

#[test]
fn command_lines() {
    assert_eq!(Command::parse_line(b"present\n"), Some(Command::Present));
    assert_eq!(Command::parse_line(b"voice"), Some(Command::Voice));
    assert_eq!(Command::parse_line(b"toggle\r\n"), Some(Command::Toggle));
    assert_eq!(
        Command::parse_line(b"hotkey Ctrl+Alt+Space\n"),
        Some(Command::Hotkey("Ctrl+Alt+Space".into()))
    );
    assert_eq!(Command::parse_line(b"hotkey \n"), None);
    assert_eq!(Command::parse_line(b"launch\n"), None);
    assert_eq!(Command::parse_line(&[b'a'; MAX_COMMAND_BYTES + 1]), None);
    assert_eq!(
        Command::Hotkey("Win+Space".into()).to_line(),
        "hotkey Win+Space\n"
    );
    assert_eq!(Command::Toggle.to_line(), "toggle\n");
    assert_eq!(Reply::Ok.to_line(), "ok\n");
    assert_eq!(Reply::Invalid.to_line(), "invalid\n");
}

/// WindowController::parseHotkey (windows/shell/WindowController.cpp): split on '+' skipping
/// empty parts; each part trimmed and lower-cased; win/meta/super, ctrl/control, alt and shift
/// are modifiers (repeats are fine, they OR together); only the last part may be the key:
/// space, enter/return, one ASCII letter or digit, or f1–f24; a key and a modifier are both
/// required.
#[test]
fn hotkeys_match_qt_parse_hotkey() {
    for ok in [
        "Win+Space",
        "Ctrl+Alt+Space",
        "Ctrl+Shift+K",
        "Alt+F4",
        "Super+Return",
        "Meta+Enter",
        "Control+1",
        "ctrl+alt+j",
        " Ctrl + Alt + J ",
        "Ctrl+Ctrl+K",
        "Ctrl++K",
        "+Ctrl+K",
        "Ctrl+K+",
        "Shift+F24",
        "Alt+F01",
        "Win+z",
        // One letter wins over the F-key rule: this is the F key.
        "Ctrl+F",
    ] {
        assert!(valid_hotkey(ok), "Qt accepts {ok:?}");
    }
    for bad in [
        "",
        "+",
        "Space",
        "K",
        "F5",
        "Ctrl+",
        "Ctrl+Alt",
        "Ctrl+Banana",
        "K+Ctrl",
        "Ctrl+K+J",
        "Ctrl+ +K",
        "Ctrl+Tab",
        "Ctrl+Esc",
        "Ctrl+Up",
        "Ctrl+F0",
        "Ctrl+F25",
        "Ctrl+é",
        "Ctrl+-",
        "Hyper+K",
    ] {
        assert!(!valid_hotkey(bad), "Qt refuses {bad:?}");
    }
}

#[test]
fn the_windows_instance_name_matches_the_qt_shell() {
    // sha256("C:/Users/ada/AppData/Local"), as Qt's GenericDataLocation spells it.
    assert_eq!(
        windows_instance_name("cindro-sidebar", 1, "C:/Users/ada/AppData/Local"),
        "cindro-sidebar-1-bd973dea4b674ed75f5771af4526a07908f1387464dfaf3b8bb0ab85bc42bebd"
    );
}

#[test]
fn cindro_preview_never_shares_the_qt_lock() {
    assert_eq!(endpoint_base("com.cindro.app"), "cindro-sidebar");
    assert_eq!(endpoint_base("com.cindro.preview"), "cindro-preview");
    assert_eq!(endpoint_base(""), "cindro-preview");
    // The CI installers build with tauri.preview.conf.json: its identifier must not be the
    // product's, or Cindro Preview would forward to (or hijack) the Qt Cindro.
    let p = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tauri.preview.conf.json");
    let conf: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let id = conf["identifier"]
        .as_str()
        .expect("the preview has its own identifier");
    assert_eq!(endpoint_base(id), "cindro-preview");
}

#[test]
fn replies_are_ok_or_invalid_and_nothing_else() {
    assert_eq!(parse_reply(b"ok\n", false), Some(Reply::Ok));
    assert_eq!(parse_reply(b"ok", false), Some(Reply::Ok));
    assert_eq!(parse_reply(b"ok\r\n", false), Some(Reply::Ok));
    assert_eq!(parse_reply(b"invalid\n", false), Some(Reply::Invalid));
    assert_eq!(parse_reply(b"nope\n", false), None);
    assert_eq!(parse_reply(b"oki\n", false), None);
    assert_eq!(parse_reply(&[b'o'; MAX_REPLY_BYTES + 1], false), None);
    // An empty reply before EOF is an old Qt instance on Linux; elsewhere it is a failure.
    assert_eq!(parse_reply(b"", true), Some(Reply::Ok));
    assert_eq!(parse_reply(b"", false), None);
}

async fn serve_recording(
    ep: &Endpoint,
) -> (
    cindro_sidebar_lib::desktop::single_instance::Serving,
    Arc<Mutex<Vec<Command>>>,
) {
    let seen = Arc::new(Mutex::new(Vec::new()));
    let Acquired::Primary(listener) = acquire(ep).await.unwrap() else {
        panic!("the first launch is primary");
    };
    let log = Arc::clone(&seen);
    let serving = listener.serve(Arc::new(move |c: Command| {
        log.lock().unwrap().push(c.clone());
        match c {
            Command::Hotkey(combo) if !valid_hotkey(&combo) => Reply::Invalid,
            _ => Reply::Ok,
        }
    }));
    (serving, seen)
}

#[tokio::test]
async fn the_second_launch_forwards_to_the_first_and_gets_an_answer() {
    let ep = unique("fwd");
    let (_serving, seen) = serve_recording(&ep).await;
    assert!(matches!(
        acquire(&ep).await.unwrap(),
        Acquired::AlreadyRunning
    ));
    assert_eq!(forward(&ep, &Command::Toggle).await.unwrap(), Reply::Ok);
    assert_eq!(forward(&ep, &Command::Voice).await.unwrap(), Reply::Ok);
    assert_eq!(
        forward(&ep, &Command::Hotkey("Ctrl+Banana".into()))
            .await
            .unwrap(),
        Reply::Invalid
    );
    assert_eq!(present_if_running(&ep).await, 0);
    assert_eq!(
        *seen.lock().unwrap(),
        vec![
            Command::Toggle,
            Command::Voice,
            Command::Hotkey("Ctrl+Banana".into()),
            Command::Present
        ]
    );
}

#[tokio::test]
async fn an_oversize_line_over_the_wire_is_invalid() {
    let ep = unique("big");
    let (_serving, seen) = serve_recording(&ep).await;
    let mut c = ep.connect_raw().await.unwrap();
    let mut line = vec![b'a'; MAX_COMMAND_BYTES + 40];
    line.push(b'\n');
    let _ = c.write_all(&line).await;
    let mut reply = Vec::new();
    let _ = tokio::time::timeout(Duration::from_secs(5), async {
        let mut b = [0u8; 1];
        while let Ok(1) = c.read(&mut b).await {
            if b[0] == b'\n' {
                break;
            }
            reply.push(b[0]);
        }
    })
    .await;
    assert_eq!(reply, b"invalid");
    assert!(seen.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_qt_style_client_that_closes_right_after_toggle_is_still_heard() {
    // desktop/src/main.cpp sendToggleToRunningInstance(): write "toggle\n", flush, disconnect.
    let ep = unique("qtclient");
    let (_serving, seen) = serve_recording(&ep).await;
    let mut c = ep.connect_raw().await.unwrap();
    c.write_all(b"toggle\n").await.unwrap();
    c.flush().await.unwrap();
    drop(c);
    let end = Instant::now() + Duration::from_secs(5);
    while seen.lock().unwrap().is_empty() {
        assert!(Instant::now() < end, "the toggle was never handled");
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert_eq!(*seen.lock().unwrap(), vec![Command::Toggle]);
}

#[tokio::test]
async fn present_if_running_exits_1_when_nothing_runs() {
    let ep = unique("none");
    assert_eq!(present_if_running(&ep).await, 1);
}

#[tokio::test]
async fn present_if_running_exits_2_when_the_instance_does_not_answer() {
    let ep = unique("mute");
    // The lock is held and the endpoint exists, but nobody serves it.
    let Acquired::Primary(_held) = acquire(&ep).await.unwrap() else {
        panic!()
    };
    let started = Instant::now();
    assert_eq!(present_if_running(&ep).await, 2);
    assert!(started.elapsed() < Duration::from_secs(15));
}

#[tokio::test]
async fn a_dropped_primary_frees_the_endpoint() {
    let ep = unique("drop");
    let Acquired::Primary(l) = acquire(&ep).await.unwrap() else {
        panic!()
    };
    drop(l);
    assert!(matches!(acquire(&ep).await.unwrap(), Acquired::Primary(_)));
    let (serving, _) = serve_recording(&unique("drop-serving")).await;
    drop(serving);
}

#[tokio::test]
async fn forwarding_to_an_instance_that_just_quit_fails_fast_so_launch_can_take_over() {
    let ep = unique("gone");
    let Acquired::Primary(l) = acquire(&ep).await.unwrap() else {
        panic!()
    };
    drop(l);
    let started = Instant::now();
    let err = forward(&ep, &Command::Present).await.unwrap_err();
    assert_eq!(err.kind(), std::io::ErrorKind::NotFound, "{err}");
    assert!(
        started.elapsed() < Duration::from_secs(2),
        "took {:?}",
        started.elapsed()
    );
}

#[tokio::test]
async fn a_client_that_never_writes_is_dropped_and_others_still_get_through() {
    let ep = unique("idle");
    let Acquired::Primary(l) = acquire(&ep).await.unwrap() else {
        panic!()
    };
    let _s = l.serve(Arc::new(|_| Reply::Ok));
    let _silent = ep.connect_raw().await.unwrap();
    let r = tokio::time::timeout(Duration::from_secs(5), forward(&ep, &Command::Present)).await;
    assert_eq!(r.unwrap().unwrap(), Reply::Ok);
}

#[cfg(unix)]
mod linux {
    use super::*;
    use std::os::unix::fs::{MetadataExt, PermissionsExt};

    use tokio::net::UnixListener;

    /// A server that answers one connection with `reply` (an old or broken instance).
    fn fake_server(ep: &Endpoint, reply: &'static [u8]) -> tokio::task::JoinHandle<()> {
        let l = UnixListener::bind(ep.path()).unwrap();
        tokio::spawn(async move {
            while let Ok((mut c, _)) = l.accept().await {
                let mut b = [0u8; 64];
                let _ = c.read(&mut b).await;
                let _ = c.write_all(reply).await;
                drop(c);
            }
        })
    }

    #[tokio::test]
    async fn a_legacy_qt_server_that_closes_without_replying_counts_as_delivered() {
        let ep = unique("legacy");
        let _s = fake_server(&ep, b"");
        assert_eq!(forward(&ep, &Command::Toggle).await.unwrap(), Reply::Ok);
    }

    #[tokio::test]
    async fn a_server_that_answers_garbage_is_an_error() {
        let ep = unique("garbage");
        let _s = fake_server(&ep, b"nope\n");
        assert!(forward(&ep, &Command::Toggle).await.is_err());
        let ep = unique("long");
        let _s = fake_server(&ep, b"okokokokokokokokokokokok\n");
        assert!(forward(&ep, &Command::Toggle).await.is_err());
        assert_eq!(present_if_running(&ep).await, 2);
    }

    #[tokio::test]
    async fn a_stale_linux_socket_is_removed() {
        let ep = unique("stale");
        // A crashed instance leaves its socket file with nobody listening.
        let path = ep.path();
        let stale = std::os::unix::net::UnixListener::bind(&path).unwrap();
        drop(stale);
        assert!(path.exists());
        assert_eq!(
            present_if_running(&ep).await,
            1,
            "a stale socket is not running"
        );
        assert!(matches!(acquire(&ep).await.unwrap(), Acquired::Primary(_)));
        // A plain file in the way is stale too.
        let ep2 = unique("file");
        std::fs::write(ep2.path(), b"").unwrap();
        assert!(matches!(acquire(&ep2).await.unwrap(), Acquired::Primary(_)));
    }

    #[tokio::test]
    async fn the_socket_and_its_lock_are_0600() {
        let ep = unique("mode");
        let Acquired::Primary(_l) = acquire(&ep).await.unwrap() else {
            panic!()
        };
        for p in [ep.path(), ep.lock_path()] {
            let mode = std::fs::symlink_metadata(&p).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600, "{}", p.display());
        }
        assert_eq!(
            ep.lock_path(),
            std::env::temp_dir().join(format!(
                "{}.lock",
                ep.path().file_name().unwrap().to_str().unwrap()
            ))
        );
    }

    #[tokio::test]
    async fn a_primary_never_unlinks_a_socket_it_did_not_bind() {
        // A Qt instance removes our socket and listens on the same path (removeServer + listen).
        let ep = unique("hijack");
        let Acquired::Primary(l) = acquire(&ep).await.unwrap() else {
            panic!()
        };
        std::fs::remove_file(ep.path()).unwrap();
        let qt = std::os::unix::net::UnixListener::bind(ep.path()).unwrap();
        let ino = std::fs::metadata(ep.path()).unwrap().ino();
        drop(l);
        assert_eq!(
            std::fs::metadata(ep.path()).map(|m| m.ino()).ok(),
            Some(ino),
            "the Qt instance's socket must survive"
        );
        drop(qt);
    }

    #[test]
    fn concurrent_launches_over_a_stale_socket_make_exactly_one_primary() {
        let rt = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(8)
            .enable_all()
            .build()
            .unwrap();
        for round in 0..60 {
            let ep = unique("race");
            drop(std::os::unix::net::UnixListener::bind(ep.path()).unwrap());
            let results = rt.block_on(async {
                let tasks: Vec<_> = (0..12)
                    .map(|_| {
                        let ep = ep.clone();
                        tokio::spawn(async move { acquire(&ep).await })
                    })
                    .collect();
                let mut out = Vec::new();
                for t in tasks {
                    out.push(t.await.unwrap());
                }
                out
            });
            let mut primaries = 0;
            for r in &results {
                match r {
                    Ok(Acquired::Primary(_)) => primaries += 1,
                    Ok(Acquired::AlreadyRunning) => {}
                    Err(e) => panic!("round {round}: acquire failed: {e}"),
                }
            }
            assert_eq!(primaries, 1, "round {round}");
            drop(results);
        }
    }

    #[test]
    fn the_linux_socket_lives_where_qt_put_it() {
        assert_eq!(
            Endpoint::for_current_user("cindro-sidebar").path(),
            std::env::temp_dir().join("cindro-sidebar")
        );
    }

    #[test]
    fn a_socket_another_user_owns_is_left_alone_for_a_per_uid_name() {
        let dir = std::env::temp_dir().join(format!("cindro-owner-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let me = std::fs::metadata(&dir).unwrap().uid();
        assert_eq!(
            Endpoint::in_dir(&dir, "cindro-sidebar").path(),
            dir.join("cindro-sidebar")
        );
        std::fs::write(dir.join("cindro-sidebar"), b"").unwrap();
        if me == 0 {
            // Only root can hand a file to someone else; elsewhere the fallback is not exercised.
            std::os::unix::fs::chown(dir.join("cindro-sidebar"), Some(4242), None).unwrap();
            assert_eq!(
                Endpoint::in_dir(&dir, "cindro-sidebar").path(),
                dir.join(format!("cindro-sidebar-{me}"))
            );
        }
        let _ = std::fs::remove_dir_all(&dir);
    }
}
