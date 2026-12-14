//! DeviceConn (ARCHITECTURE §3, §4.3): the supervised Contract C connection. It owns what must
//! survive the webview: the signed handshake on every (re)connect with a fresh nonce, the
//! heartbeat at the server's interval, a 10 s `ping` for the latency label, reconnect with
//! 500 ms·2^n backoff, and the launcher preview grant. It knows nothing about Tauri: states and
//! events go through a [`DeviceEmitter`], so tests drive it against a local server.
//!
//! How a connection ends decides what happens next (`handshake::classify_close_reason`; Core
//! closes every device socket with 1008, so the reason text decides):
//! - terminal (revoked, not paired, bad signature, "the same machine came online as another
//!   OS", a server that fails its proof) → `blocked{reason}`, and the loop stops;
//! - a wiping close (revoked, kill switch, …) drops the launcher grant;
//! - anything else → `offline{retryInMs, attempt}` and a retry.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Map, Value};
use tokio::sync::Notify;
use tokio::time::Instant;

use super::backoff::device_delay_ms;
use super::control::{CallError, ControlConn};
use super::device::{connect_within, Authed, DeviceError, HANDSHAKE};
use super::handshake::{classify_close_reason, PairInfo, Pin, Role, ServerProofError};
use super::heartbeat;
use crate::identity::Identity;

/// The latency ping interval (ARCHITECTURE §4.3).
pub const PING_EVERY: Duration = Duration::from_secs(10);
/// How long a heartbeat or a ping may wait for its reply before the socket counts as dead.
pub const BEAT_TIMEOUT: Duration = Duration::from_secs(10);

/// What `device://state` carries.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(
    tag = "state",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum DeviceState {
    Idle,
    Connecting,
    Connected {
        #[serde(skip_serializing_if = "Option::is_none")]
        latency_ms: Option<u64>,
    },
    /// A phone connected although Core's key is not the pinned one (FEATURES C.reconnect-auth).
    FpWarning {
        #[serde(skip_serializing_if = "Option::is_none")]
        latency_ms: Option<u64>,
    },
    Offline {
        retry_in_ms: u64,
        attempt: u32,
    },
    /// Terminal: the user must act (re-pair, ask the admin). See [`blocked_reason`].
    Blocked {
        reason: String,
    },
}

/// A short name for why the link is blocked, from a close reason or an id-0 error code.
pub fn blocked_reason(close_or_code: &str) -> &'static str {
    match close_or_code {
        "device revoked" => "revoked",
        "not paired" | "not_paired" => "not_paired",
        "bad signature" | "bad_signature" => "bad_signature",
        "the same machine came online as another OS" => "same_machine",
        "bad pubkey" | "bad_pubkey" => "bad_pubkey",
        "bad pair code" | "bad_pair_code" => "bad_pair_code",
        "provider protocol required" => "provider_protocol_required",
        _ => "other",
    }
}

fn proof_reason(e: ServerProofError) -> &'static str {
    match e {
        ServerProofError::FpMismatch => "fp_mismatch",
        ServerProofError::BadServerSig => "bad_server_sig",
        ServerProofError::NoServerProof => "no_server_proof",
    }
}

/// Where DeviceConn reports to (Tauri events in the app, a recorder in tests).
pub trait DeviceEmitter: Send + Sync + 'static {
    fn state(&self, s: &DeviceState);
    fn event(&self, ev: &Value);
}

/// A uniform random number in [0, 1), for the backoff jitter.
pub type Random = Arc<dyn Fn() -> f64 + Send + Sync>;

fn os_random() -> f64 {
    let mut b = [0u8; 4];
    if getrandom::fill(&mut b).is_err() {
        return 0.5;
    }
    f64::from(u32::from_le_bytes(b)) / (f64::from(u32::MAX) + 1.0)
}

pub struct DeviceConnOpts {
    /// `ws://<host>:8796/device/ws`.
    pub url: String,
    pub info: PairInfo,
    pub pin: Pin,
    pub role: Role,
    /// Caps sent with each heartbeat (`None`: Core keeps what it has).
    pub caps: Option<Map<String, Value>>,
    pub ping_every: Duration,
    /// The overall deadline for each handshake.
    pub handshake: Duration,
    pub random: Random,
}

impl DeviceConnOpts {
    pub fn new(url: String, info: PairInfo, pin: Pin, role: Role) -> Self {
        DeviceConnOpts {
            url,
            info,
            pin,
            role,
            caps: None,
            ping_every: PING_EVERY,
            handshake: HANDSHAKE,
            random: Arc::new(os_random),
        }
    }
}

#[derive(Default)]
struct Shared {
    conn: Option<ControlConn>,
    grant: Option<String>,
    state: Option<DeviceState>,
}

struct Inner {
    id: Arc<Identity>,
    opts: DeviceConnOpts,
    emitter: Arc<dyn DeviceEmitter>,
    shared: Mutex<Shared>,
    stopped: AtomicBool,
    stop: Notify,
}

/// A running supervised device connection. Dropping it does not stop it: call [`close`].
///
/// [`close`]: DeviceConn::close
#[derive(Clone)]
pub struct DeviceConn {
    inner: Arc<Inner>,
}

/// How one authed session ended.
enum Ended {
    Stopped,
    Closed,
}

impl DeviceConn {
    /// Starts connecting at once, and keeps the link up until `close` or a terminal close.
    pub fn start(
        id: Arc<Identity>,
        opts: DeviceConnOpts,
        emitter: Arc<dyn DeviceEmitter>,
    ) -> DeviceConn {
        let inner = Arc::new(Inner {
            id,
            opts,
            emitter,
            shared: Mutex::new(Shared::default()),
            stopped: AtomicBool::new(false),
            stop: Notify::new(),
        });
        tokio::spawn(Arc::clone(&inner).run());
        DeviceConn { inner }
    }

    /// Sends one Contract A request over the authed socket.
    pub async fn call(
        &self,
        method: &str,
        params: Value,
        timeout: Option<Duration>,
    ) -> Result<Value, CallError> {
        let conn = self.inner.lock().conn.clone().ok_or(CallError::Closed)?;
        conn.call(method, params, timeout).await
    }

    /// The verified launcher preview grant, while it holds.
    pub fn launcher_grant(&self) -> Option<String> {
        self.inner.lock().grant.clone()
    }

    /// The last state emitted.
    pub fn state(&self) -> DeviceState {
        self.inner.lock().state.clone().unwrap_or(DeviceState::Idle)
    }

    /// Stops the loop and closes the socket; emits `idle`.
    pub async fn close(&self) {
        self.inner.stopped.store(true, Ordering::SeqCst);
        self.inner.stop.notify_waiters();
        let conn = self.inner.lock().conn.take();
        if let Some(c) = conn {
            c.close().await;
        }
        self.inner.emit(DeviceState::Idle);
    }
}

impl Inner {
    fn lock(&self) -> MutexGuard<'_, Shared> {
        self.shared.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn stopped(&self) -> bool {
        self.stopped.load(Ordering::SeqCst)
    }

    fn emit(&self, s: DeviceState) {
        // After close, only the final `idle` is reported.
        if self.stopped() && s != DeviceState::Idle {
            return;
        }
        self.lock().state = Some(s.clone());
        self.emitter.state(&s);
    }

    fn block(&self, reason: &str) {
        self.emit(DeviceState::Blocked {
            reason: reason.to_string(),
        });
    }

    async fn run(self: Arc<Self>) {
        let mut attempt: u32 = 0;
        while !self.stopped() {
            self.emit(DeviceState::Connecting);
            let o = &self.opts;
            let result =
                connect_within(&o.url, &self.id, &o.info, &o.pin, o.role, o.handshake).await;
            if self.stopped() {
                if let Ok(a) = result {
                    a.conn.close().await;
                }
                return;
            }
            match result {
                Ok(authed) => {
                    attempt = 0;
                    let conn = authed.conn.clone();
                    if let Ended::Stopped = Arc::clone(&self).session(authed).await {
                        conn.close().await;
                        return;
                    }
                    if self.stopped() {
                        return;
                    }
                    self.lock().conn = None;
                    let reason = conn.closed().await;
                    let kind = classify_close_reason(&reason);
                    if kind.wipe_previews {
                        self.lock().grant = None;
                    }
                    if kind.terminal {
                        let detail = conn.close_detail().map(|(_, r)| r).unwrap_or_default();
                        self.block(blocked_reason(&detail));
                        return;
                    }
                }
                Err(DeviceError::Refused { code, kind }) => {
                    if kind.wipe_previews {
                        self.lock().grant = None;
                    }
                    if kind.terminal {
                        self.block(blocked_reason(&code));
                        return;
                    }
                }
                Err(DeviceError::Closed { reason, kind }) => {
                    if kind.wipe_previews {
                        self.lock().grant = None;
                    }
                    if kind.terminal {
                        self.block(blocked_reason(&reason));
                        return;
                    }
                }
                Err(DeviceError::ServerProof(e)) => {
                    // The server did not prove it is the one we paired with: never retry.
                    self.lock().grant = None;
                    self.block(proof_reason(e));
                    return;
                }
                Err(DeviceError::Unreachable(_) | DeviceError::Protocol(_)) => {}
            }
            if self.stopped() {
                return;
            }
            let delay = device_delay_ms(attempt, (self.opts.random)()).round() as u64;
            attempt = attempt.saturating_add(1);
            self.emit(DeviceState::Offline {
                retry_in_ms: delay,
                attempt,
            });
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_millis(delay)) => {}
                _ = self.stop.notified() => return,
            }
        }
    }

    /// Serves one authed socket: heartbeats, pings and events, until it closes or we stop.
    async fn session(self: Arc<Self>, authed: Authed) -> Ended {
        let Authed {
            conn,
            mut events,
            heartbeat: mut hb,
            launcher_preview_sig,
            fp_warning,
            ..
        } = authed;
        {
            let mut s = self.lock();
            s.conn = Some(conn.clone());
            s.grant = launcher_preview_sig;
        }
        let warned = fp_warning.is_some();
        let connected = |latency_ms| {
            if warned {
                DeviceState::FpWarning { latency_ms }
            } else {
                DeviceState::Connected { latency_ms }
            }
        };
        self.emit(connected(None));
        if self.stopped() {
            return Ended::Stopped;
        }
        // The first heartbeat goes at once: Core counts a device as heartbeating from then.
        let mut next_beat = Instant::now();
        let mut next_ping = Instant::now() + self.opts.ping_every;
        loop {
            tokio::select! {
                _ = self.stop.notified() => return Ended::Stopped,
                ev = events.recv() => match ev {
                    Some(ev) => self.emitter.event(&ev),
                    None => return Ended::Closed,
                },
                _ = tokio::time::sleep_until(next_beat) => {
                    let params = heartbeat::params(self.opts.caps.clone(), None);
                    match conn.call("device.heartbeat", params, Some(BEAT_TIMEOUT)).await {
                        Ok(r) => hb.after_reply(&r),
                        Err(CallError::Core { .. }) => {}
                        Err(CallError::Timeout) => {
                            conn.close().await;
                            return Ended::Closed;
                        }
                        Err(CallError::Closed) => return Ended::Closed,
                    }
                    next_beat = Instant::now() + Duration::from_millis(hb.interval_ms());
                }
                _ = tokio::time::sleep_until(next_ping) => {
                    let sent = Instant::now();
                    match conn.call("ping", json!({}), Some(BEAT_TIMEOUT)).await {
                        Ok(_) | Err(CallError::Core { .. }) => {
                            let ms = u64::try_from(sent.elapsed().as_millis()).unwrap_or(u64::MAX);
                            self.emit(connected(Some(ms)));
                        }
                        Err(CallError::Timeout) => {
                            conn.close().await;
                            return Ended::Closed;
                        }
                        Err(CallError::Closed) => return Ended::Closed,
                    }
                    next_ping = Instant::now() + self.opts.ping_every;
                }
            }
        }
    }
}
