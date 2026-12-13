//! Reconnect backoff, ±20% jitter. Control: 1 s doubling to 30 s (vectors in
//! tests/vectors/backoff.json). Device: 500 ms doubling to 15 s (tests/vectors/handshake.json).

pub const BASE_MS: f64 = 1000.0;
pub const CAP_MS: f64 = 30_000.0;
pub const JITTER: f64 = 0.2;

/// Delay before reconnect `attempt` (0-based); `r` is a uniform random number in [0, 1).
pub fn control_delay_ms(attempt: u32, r: f64) -> f64 {
    let base = (BASE_MS * 2f64.powi(attempt.min(30) as i32)).min(CAP_MS);
    base * (1.0 + (2.0 * r - 1.0) * JITTER)
}

pub const DEVICE_BASE_MS: f64 = 500.0;
pub const DEVICE_CAP_MS: f64 = 15_000.0;

/// Delay before device reconnect `attempt` (0-based); `r` is uniform in [0, 1).
pub fn device_delay_ms(attempt: u32, r: f64) -> f64 {
    let base = (DEVICE_BASE_MS * 2f64.powi(attempt.min(30) as i32)).min(DEVICE_CAP_MS);
    base * (1.0 + (2.0 * r - 1.0) * JITTER)
}
