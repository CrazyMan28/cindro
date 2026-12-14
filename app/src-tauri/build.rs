use tauri_build::{AppManifest, Attributes};

fn main() {
    // Least privilege: the app's own commands are declared here, so each one needs an
    // explicit `allow-…` grant in capabilities/ (see APP_COMMANDS in src/lib.rs;
    // tests/capabilities.rs keeps this list, the grants and generate_handler! in step).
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
            "device_saved",
            "device_forget",
            "launch_flags",
            "instance_ready",
        ])),
    )
    .expect("failed to run tauri-build");
}
