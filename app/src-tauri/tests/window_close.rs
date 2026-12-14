//! F12: a window that goes away without calling link_close (closed, crashed, reloaded away) still
//! lets go of the link: lib.rs hooks `WindowEvent::Destroyed` to `tauri_cmds::window_closed`,
//! which drops its frame channel and closes its share (Link::close unwatches its watches). The
//! hook needs a real webview to fire; this checks the wiring, link_frames.rs the behaviour.

use std::path::Path;

#[test]
fn lib_rs_closes_a_destroyed_windows_share_of_the_link() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let lib = std::fs::read_to_string(root.join("src/lib.rs")).unwrap();
    let hook = lib
        .find("on_window_event")
        .expect("lib.rs handles window events");
    let rest = &lib[hook..];
    assert!(rest.contains("WindowEvent::Destroyed"), "on Destroyed");
    assert!(
        rest.contains("window_closed"),
        "it calls tauri_cmds::window_closed"
    );
    // A Windows checkout may have CRLF line ends; the search below is for "\n}\n".
    let cmds = std::fs::read_to_string(root.join("src/link/tauri_cmds.rs"))
        .unwrap()
        .replace("\r\n", "\n");
    let f = cmds
        .find("pub async fn window_closed")
        .expect("tauri_cmds::window_closed exists");
    let body = &cmds[f..];
    let body = &body[..body.find("\n}\n").unwrap()];
    assert!(
        body.contains("drop_window"),
        "drops the window's frame channel"
    );
    assert!(body.contains(".close("), "closes its share of the link");
    assert!(
        body.contains(".holds("),
        "only for a window that holds the link"
    );
}
