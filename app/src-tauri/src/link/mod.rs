//! The Rust side of CoreLink (ARCHITECTURE §3 and §9): Contract A frames, reconnect backoff,
//! the control connection, the app-wide link with its reconnect loop, and the Tauri commands
//! TauriLink calls.

pub mod backoff;
pub mod control;
pub mod frames;
pub mod manager;
pub mod tauri_cmds;
