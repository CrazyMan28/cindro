use tauri_build::{AppManifest, Attributes};

fn main() {
    // Least privilege: the app's own commands are declared here, so each one needs an
    // explicit `allow-…` grant in capabilities/ (see the COMMANDS in src/link/tauri_cmds.rs and src/link/device_cmds.rs).
    tauri_build::try_build(
        Attributes::new().app_manifest(AppManifest::new().commands(&[
            "link_connect",
            "link_call",
            "link_close",
            "link_send",
            "link_watch",
            "link_outbox",
            "link_outbox_retry",
            "link_outbox_discard",
            "link_frames",
            "link_frames_ack",
            "device_pair",
            "device_connect",
            "device_call",
            "device_close",
        ])),
    )
    .expect("failed to run tauri-build");
}
