//! The Rust side of CoreLink (ARCHITECTURE 9): Contract A frames, reconnect backoff, the
//! control connection, the Tauri commands TauriLink calls, and (F05) the Contract C device
//! link: handshake, heartbeat and DeviceConn.

pub mod backoff;
pub mod control;
pub mod device;
pub mod frames;
pub mod handshake;
pub mod heartbeat;
pub mod tauri_cmds;
