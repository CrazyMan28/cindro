//! The Rust side of CoreLink (ARCHITECTURE §3 and §9): Contract A frames, reconnect backoff,
//! the control connection, the app-wide link with its reconnect loop, the Tauri commands
//! TauriLink calls, (F06) the outbox and resume steps, and (F05) the Contract C device link: handshake, heartbeat and DeviceConn.

pub mod backoff;
pub mod control;
pub mod device;
pub mod device_cmds;
pub mod device_conn;
pub mod frame_router;
pub mod frames;
pub mod handshake;
pub mod heartbeat;
pub mod manager;
pub mod outbox;
pub mod resume;
pub mod subscriptions;
pub mod tauri_cmds;
