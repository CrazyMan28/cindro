use tauri_build::{AppManifest, Attributes};

fn main() {
    // Least privilege: the app's own commands are declared here, so each one needs an
    // explicit `allow-…` grant in capabilities/ (see src/link/tauri_cmds.rs COMMANDS).
    tauri_build::try_build(
        Attributes::new().app_manifest(AppManifest::new().commands(&[
            "link_connect",
            "link_call",
            "link_close",
        ])),
    )
    .expect("failed to run tauri-build");
}
