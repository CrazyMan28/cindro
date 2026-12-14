//! S01: the saved pairing as Connect and the app's start see it. `device_saved` tells the webview
//! which server is paired (its address and name, never its key or fp: the pin stays in Rust),
//! `device_forget` drops the pairing ("Use this PC"), and a pairing says whether it reached the
//! same Core as before, so the app keeps or clears what it saved from the old one.

use std::path::PathBuf;

use cindro_sidebar_lib::link::device_cmds::{
    forget_saved, host_of, read_saved, same_core, save_link, saved_server, SavedLink, COMMANDS,
};

fn temp_dir(tag: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("cindro-saved-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    d
}

fn link(fp: &str) -> SavedLink {
    SavedLink {
        url: "ws://cindro-core:8796/device/ws".into(),
        fp: fp.into(),
        server_pk: "cGs=".into(),
        device_id: "dev-1".into(),
        name: "Laptop".into(),
    }
}

#[test]
fn the_saved_server_is_its_address_and_name_never_its_key() {
    let s = saved_server(&link("00ff00ff00ff00ff"));
    let v = serde_json::to_value(&s).unwrap();
    assert_eq!(v["host"], "cindro-core:8796");
    assert_eq!(v["deviceId"], "dev-1");
    assert_eq!(v["name"], "Laptop");
    let text = v.to_string();
    assert!(
        !text.contains("00ff00ff00ff00ff"),
        "the fp stays in Rust: {text}"
    );
    assert!(
        !text.contains("cGs="),
        "the server key stays in Rust: {text}"
    );
}

#[test]
fn the_host_comes_from_the_device_url() {
    assert_eq!(
        host_of("ws://cindro-core:8796/device/ws").as_deref(),
        Some("cindro-core:8796")
    );
    assert_eq!(
        host_of("ws://10.0.0.5:9000/device/ws").as_deref(),
        Some("10.0.0.5:9000")
    );
    assert_eq!(host_of("not a url"), None);
}

#[test]
fn a_pairing_is_read_back_and_forgotten() {
    let dir = temp_dir("forget");
    let path = dir.join("device_link.json");
    assert_eq!(read_saved(&path), None, "nothing paired yet");
    save_link(&path, &link("aa")).unwrap();
    assert_eq!(read_saved(&path), Some(link("aa")));
    forget_saved(&path).unwrap();
    assert_eq!(read_saved(&path), None);
    // Forgetting twice is fine: "Use this PC" with nothing paired just goes local.
    forget_saved(&path).unwrap();
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_broken_file_reads_as_not_paired() {
    let dir = temp_dir("broken");
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("device_link.json");
    std::fs::write(&path, "{not json").unwrap();
    assert_eq!(read_saved(&path), None);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_pairing_is_the_same_core_only_when_the_fp_matches_the_saved_one() {
    assert!(same_core(Some(&link("aa")), "aa"));
    assert!(!same_core(Some(&link("aa")), "bb"));
    assert!(
        !same_core(None, "aa"),
        "a first pairing is a new Core for this app"
    );
}

#[test]
fn the_device_commands_include_saved_and_forget() {
    assert!(COMMANDS.contains(&"device_saved"));
    assert!(COMMANDS.contains(&"device_forget"));
}
