//! F11: the single-instance protocol (ARCHITECTURE §7 `single_instance`, FEATURES
//! N.single-instance-linux / -windows). Linux: the local socket `cindro-sidebar` in the temp
//! dir (where Qt's QLocalServer puts it). Windows: the mutex `Local\cindro-sidebar-<session>-
//! <sha256(profile)>` plus a named pipe of the same name. One line in, `ok` or `invalid` out.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use cindro_sidebar_lib::desktop::single_instance::{
    acquire, forward, present_if_running, valid_hotkey, windows_instance_name, Acquired, Command,
    Endpoint, Reply, MAX_COMMAND_BYTES,
};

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
    assert_eq!(
        Command::parse_line(&[b'a'; MAX_COMMAND_BYTES + 1]),
        None
    );
    assert_eq!(
        Command::Hotkey("Win+Space".into()).to_line(),
        "hotkey Win+Space\n"
    );
    assert_eq!(Command::Toggle.to_line(), "toggle\n");
    assert_eq!(Reply::Ok.to_line(), "ok\n");
    assert_eq!(Reply::Invalid.to_line(), "invalid\n");
}

#[test]
fn hotkeys() {
    for ok in [
        "Win+Space",
        "Ctrl+Alt+Space",
        "Ctrl+Shift+K",
        "Alt+F4",
        "Super+Return",
        "Ctrl+1",
    ] {
        assert!(valid_hotkey(ok), "{ok}");
    }
    for bad in [
        "",
        "Space",
        "Ctrl+",
        "Ctrl+Alt",
        "Ctrl+Banana",
        "Ctrl+Ctrl+K",
        "K+Ctrl",
    ] {
        assert!(!valid_hotkey(bad), "{bad}");
    }
}

#[test]
fn the_windows_instance_name_matches_the_qt_shell() {
    // sha256("C:/Users/ada/AppData/Local"), as Qt's GenericDataLocation spells it.
    assert_eq!(
        windows_instance_name(1, "C:/Users/ada/AppData/Local"),
        "cindro-sidebar-1-bd973dea4b674ed75f5771af4526a07908f1387464dfaf3b8bb0ab85bc42bebd"
    );
}

#[tokio::test]
async fn the_second_launch_forwards_to_the_first_and_gets_an_answer() {
    let ep = unique("fwd");
    let seen = Arc::new(Mutex::new(Vec::new()));
    let Acquired::Primary(listener) = acquire(&ep).await.unwrap() else {
        panic!("the first launch is primary");
    };
    let log = Arc::clone(&seen);
    let _serving = listener.serve(Arc::new(move |c: Command| {
        log.lock().unwrap().push(c.clone());
        match c {
            Command::Hotkey(combo) if !valid_hotkey(&combo) => Reply::Invalid,
            _ => Reply::Ok,
        }
    }));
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
async fn present_if_running_exits_1_when_nothing_runs() {
    let ep = unique("none");
    assert_eq!(present_if_running(&ep).await, 1);
}

#[tokio::test]
async fn a_dropped_primary_frees_the_endpoint() {
    let ep = unique("drop");
    let Acquired::Primary(l) = acquire(&ep).await.unwrap() else {
        panic!()
    };
    drop(l);
    assert!(matches!(acquire(&ep).await.unwrap(), Acquired::Primary(_)));
}

#[cfg(unix)]
#[tokio::test]
async fn a_stale_linux_socket_is_removed() {
    let ep = unique("stale");
    // A crashed instance leaves its socket file with nobody listening.
    let path = ep.path();
    let stale = std::os::unix::net::UnixListener::bind(&path).unwrap();
    drop(stale);
    assert!(path.exists());
    assert!(matches!(acquire(&ep).await.unwrap(), Acquired::Primary(_)));
    // A plain file in the way is stale too.
    let ep2 = unique("file");
    std::fs::write(ep2.path(), b"").unwrap();
    assert!(matches!(acquire(&ep2).await.unwrap(), Acquired::Primary(_)));
}

#[cfg(unix)]
#[test]
fn the_linux_socket_lives_where_qt_put_it() {
    assert_eq!(
        Endpoint::for_current_user().path(),
        std::env::temp_dir().join("cindro-sidebar")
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
