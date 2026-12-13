//! The Rust side of CoreLink (ARCHITECTURE 9): Contract A frames, reconnect backoff, the
//! control connection, and the Tauri commands TauriLink calls.

pub mod backoff;
pub mod control;
pub mod frames;
pub mod tauri_cmds;
