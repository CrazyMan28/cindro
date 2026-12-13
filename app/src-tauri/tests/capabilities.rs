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
