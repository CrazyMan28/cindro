//! Reconnect backoff: 1 s doubling to 30 s, ±20% jitter. Same vectors as src/protocol/backoff.ts.

pub const BASE_MS: f64 = 1000.0;
pub const CAP_MS: f64 = 30_000.0;
pub const JITTER: f64 = 0.2;

/// Delay before reconnect `attempt` (0-based); `r` is a uniform random number in [0, 1).
pub fn control_delay_ms(attempt: u32, r: f64) -> f64 {
    let base = (BASE_MS * 2f64.powi(attempt.min(30) as i32)).min(CAP_MS);
    base * (1.0 + (2.0 * r - 1.0) * JITTER)
}
