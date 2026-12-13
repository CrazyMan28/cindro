//! Least privilege (ARCHITECTURE 9): the link commands are declared to tauri-build and the main
//! window is granted exactly them, so an undeclared command is refused at the IPC boundary.

use std::path::Path;

use serde_json::Value;

const COMMANDS: [&str; 3] = ["link_connect", "link_call", "link_close"];

fn json(rel: &str) -> Value {
    let p = Path::new(env!("CARGO_MANIFEST_DIR")).join(rel);
    serde_json::from_str(
        &std::fs::read_to_string(&p).unwrap_or_else(|e| panic!("{}: {e}", p.display())),
    )
    .unwrap()
}

#[test]
fn build_rs_declares_the_link_commands_as_app_permissions() {
    // tauri-build writes the app's ACL here from build.rs's AppManifest.
    let acl = json("gen/schemas/acl-manifests.json");
    let app = acl
        .get("__app-acl__")
        .expect("build.rs declares app commands (AppManifest::commands)");
    let perms = app["permissions"].as_object().expect("app permissions");
    for cmd in COMMANDS {
        let allow = format!("allow-{}", cmd.replace('_', "-"));
        assert!(perms.contains_key(&allow), "missing {allow}");
    }
}

#[test]
fn the_main_window_is_granted_exactly_the_link_commands() {
    let cap = json("capabilities/main.json");
    let granted: Vec<&str> = cap["permissions"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(Value::as_str)
        .collect();
    for cmd in COMMANDS {
        let allow = format!("allow-{}", cmd.replace('_', "-"));
        assert!(granted.contains(&allow.as_str()), "main.json lacks {allow}");
    }
    assert!(granted.contains(&"core:event:allow-listen"));
}

/// Every command `generate_handler!` registers is declared in build.rs and granted to the main
/// window, and nothing else is: the three lists cannot drift apart (F05 adds device commands, F06
/// the outbox ones).
#[test]
fn handler_build_manifest_and_capability_list_the_same_commands() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let lib = std::fs::read_to_string(root.join("src/lib.rs")).unwrap();
    let start = lib
        .find("generate_handler![")
        .expect("lib.rs registers commands");
    let block = &lib[start + "generate_handler![".len()..];
    let block = &block[..block.find(']').unwrap()];
    let mut handled: Vec<String> = block
        .split(',')
        .map(|s| s.trim().rsplit("::").next().unwrap_or("").to_string())
        .filter(|s| !s.is_empty())
        .collect();
    handled.sort();

    let build = std::fs::read_to_string(root.join("build.rs")).unwrap();
    let start = build
        .find(".commands(&[")
        .expect("build.rs declares commands");
    let list = &build[start + ".commands(&[".len()..];
    let list = &list[..list.find(']').unwrap()];
    let mut declared: Vec<String> = list
        .split(',')
        .map(|s| s.trim().trim_matches('"').to_string())
        .filter(|s| !s.is_empty())
        .collect();
    declared.sort();

    let cap = json("capabilities/main.json");
    let mut granted: Vec<String> = cap["permissions"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(Value::as_str)
        .filter_map(|p| p.strip_prefix("allow-"))
        .map(|p| p.replace('-', "_"))
        .collect();
    granted.sort();

    assert_eq!(handled, declared, "generate_handler! vs build.rs");
    assert_eq!(declared, granted, "build.rs vs capabilities/main.json");
    let mut consts: Vec<String> = cindro_sidebar_lib::link::tauri_cmds::COMMANDS
        .iter()
        .chain(cindro_sidebar_lib::link::device_cmds::COMMANDS.iter())
        .map(|s| s.to_string())
        .collect();
    consts.sort();
    assert_eq!(consts, handled, "the COMMANDS consts");
    for c in [
        "device_pair",
        "device_connect",
        "device_call",
        "device_close",
        // F06: the outbox and the window's watched sessions.
        "link_send",
        "link_watch",
        "link_outbox",
        "link_outbox_retry",
        "link_outbox_discard",
        // F12: binary frames over a Tauri Channel.
        "link_frames",
    ] {
        assert!(handled.iter().any(|h| h == c), "{c} is registered");
    }
}
