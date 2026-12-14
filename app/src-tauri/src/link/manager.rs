//! The app-wide link to Cindro Core (ARCHITECTURE 9): at most one control connection, shared by
//! every window, with the reconnect loop. It knows nothing about Tauri: what the webview should
//! hear goes through an [`Emitter`], so tests drive it against a local server.
//!
//! Rules it keeps:
//! - Opening is serialised (`opening`), so a Retry racing the loop never opens two sockets.
//! - `close` bumps a generation; anything begun before it (an in-flight open, a sleeping loop, a
//!   pump) re-checks it and stops. A socket opened after close is closed again.
//! - "connected" only after Core answers the first ping: Core accepts the upgrade before it
//!   checks the key, then refuses it with close 1008.
//! - Each window holds the link; the last one to release it closes it.
//! - No admin key yet (a first run, before jarvisd has written `admin/admin_token`) is
//!   `no_token` while the loop keeps re-reading the key on backoff; a key Core refuses is final.

use std::collections::BTreeSet;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use tokio::sync::{mpsc, Notify};

use super::backoff::control_delay_ms;
use super::control::{CallError, CloseReason, ControlConn};
use crate::config;

/// The link's state, as TauriLink's `LinkState`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LinkState {
    Idle,
    Connecting,
    Connected,
    Offline,
    NoToken,
    Blocked,
}

/// What `link://state` carries and `link_connect` returns: `{state, retryInMs?, attempt?}`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatePayload {
    pub state: LinkState,
    /// Set while the loop waits to reconnect: with `offline`, or with `no_token` while it waits
    /// for the admin key.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retry_in_ms: Option<u64>,
    /// Reconnects scheduled since the link was last connected (1 for the first).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attempt: Option<u32>,
}

impl StatePayload {
    pub fn of(state: LinkState) -> Self {
        StatePayload {
            state,
            retry_in_ms: None,
            attempt: None,
        }
    }
}

/// The state the control link shows after its socket closed. On the control socket any 1008
/// means Core refused the key ("unauthorized", or "loopback only"), so the user must act; the
/// device layer instead classifies 1008 reasons (`handshake::classify_close_reason`). Anything
/// else is offline and reconnects.
pub fn state_after_close(reason: &CloseReason) -> LinkState {
    match reason {
        CloseReason::Unauthorized | CloseReason::Policy(_) => LinkState::NoToken,
        CloseReason::Open | CloseReason::Lost => LinkState::Offline,
    }
}

/// What a command rejects with: `{code, message, state?}`. `state` is the link state the
/// failure leaves behind, so TauriLink can show it without guessing.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct LinkErr {
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub state: Option<LinkState>,
}

impl LinkErr {
    pub fn offline(message: impl Into<String>) -> Self {
        LinkErr {
            code: "offline".into(),
            message: message.into(),
            state: Some(LinkState::Offline),
        }
    }
    /// No admin key on this computer.
    pub fn no_key(message: impl Into<String>) -> Self {
        LinkErr {
            code: "no_admin_key".into(),
            message: message.into(),
            state: Some(LinkState::NoToken),
        }
    }
    /// Core refused the key (close 1008 "unauthorized").
    pub fn refused() -> Self {
        LinkErr {
            code: "no_token".into(),
            message: "Cindro Core refused the key".into(),
            state: Some(LinkState::NoToken),
        }
    }
    /// The link was closed while this was in flight.
    pub fn closed() -> Self {
        LinkErr {
            code: "offline".into(),
            message: "closed".into(),
            state: Some(LinkState::Idle),
        }
    }
}

impl From<CallError> for LinkErr {
    fn from(e: CallError) -> Self {
        match e {
            CallError::Core { code, message } => LinkErr {
                code,
                message,
                state: None,
            },
            CallError::Timeout => LinkErr {
                code: "timeout".into(),
                message: String::new(),
                state: None,
            },
            CallError::Closed => LinkErr::offline("connection lost"),
        }
    }
}

/// Where the link's states and events go (the webview, or a test's recorder).
pub trait Emitter: Send + Sync + 'static {
    /// `to` is a window label, or `None` for every window.
    fn state(&self, to: Option<&str>, payload: &StatePayload);
    /// A Core event, `{"event", "data"}`, for every window.
    fn event(&self, ev: &Value);
}

pub type UrlSource = Arc<dyn Fn() -> Result<String, LinkErr> + Send + Sync>;
pub type Delay = Arc<dyn Fn(u32) -> Duration + Send + Sync>;

/// How the link finds Core and paces its retries.
#[derive(Clone)]
pub struct LinkOpts {
    /// The control URL, with the key. Errs with `no_admin_key` when there is none.
    pub url: UrlSource,
    /// The wait before reconnect attempt `n` (0-based).
    pub delay: Delay,
    /// How long Core may take to answer the first ping.
    pub handshake: Duration,
}

fn jitter() -> f64 {
    let n = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.subsec_nanos())
        .unwrap_or(0);
    f64::from(n % 1000) / 1000.0
}

impl LinkOpts {
    /// This machine's Core: config dir, port and admin key from `config`, 1 s→30 s backoff.
    pub fn local() -> Self {
        LinkOpts {
            url: Arc::new(|| {
                let vars = std::env::vars().collect();
                config::resolve(&vars, cfg!(windows))
                    .map(|r| r.url())
                    .map_err(LinkErr::no_key)
            }),
            delay: Arc::new(|attempt| {
                Duration::from_millis(control_delay_ms(attempt, jitter()) as u64)
            }),
            handshake: Duration::from_secs(10),
        }
    }
}

struct Shared {
    conn: Option<ControlConn>,
    holders: BTreeSet<String>,
    /// The backoff index of the next reconnect.
    attempt: u32,
    /// The generation whose reconnect loop is running, if any.
    loop_gen: Option<u64>,
    /// Wakes this generation's loop; replaced on close.
    wake: Arc<Notify>,
    /// The last attempt found no admin key: the loop waits for one, showing `no_token`.
    waiting_for_key: bool,
}

pub struct Link {
    emitter: Arc<dyn Emitter>,
    opts: LinkOpts,
    shared: Mutex<Shared>,
    opening: tokio::sync::Mutex<()>,
    generation: AtomicU64,
}

impl Link {
    pub fn new(emitter: Arc<dyn Emitter>, opts: LinkOpts) -> Arc<Self> {
        Arc::new(Link {
            emitter,
            opts,
            shared: Mutex::new(Shared {
                conn: None,
                holders: BTreeSet::new(),
                attempt: 0,
                loop_gen: None,
                wake: Arc::new(Notify::new()),
                waiting_for_key: false,
            }),
            opening: tokio::sync::Mutex::new(()),
            generation: AtomicU64::new(0),
        })
    }

    fn lock(&self) -> MutexGuard<'_, Shared> {
        self.shared.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn gen(&self) -> u64 {
        self.generation.load(Ordering::SeqCst)
    }

    fn emit(&self, state: LinkState) {
        self.emitter.state(None, &StatePayload::of(state));
    }

    fn current(&self) -> Option<ControlConn> {
        self.lock()
            .conn
            .clone()
            .filter(|c| c.close_reason() == CloseReason::Open)
    }

    /// Opens the link for window `holder` (Retry included): tries now, and on failure resets
    /// the backoff and (re)starts the loop. Returns the state it reached.
    pub async fn connect(self: &Arc<Self>, holder: &str) -> Result<StatePayload, LinkErr> {
        let gen = {
            let mut s = self.lock();
            s.holders.insert(holder.to_string());
            s.attempt = 0;
            self.gen()
        };
        match self.open().await {
            Ok(()) => Ok(StatePayload::of(LinkState::Connected)),
            Err(e) => {
                match e.state {
                    Some(LinkState::NoToken) => {
                        self.emit(LinkState::NoToken);
                        if e.code == "no_admin_key" {
                            self.ensure_loop(gen);
                        }
                    }
                    Some(LinkState::Offline) => self.ensure_loop(gen),
                    _ => {}
                }
                Err(e)
            }
        }
    }

    /// Sends one request on the open connection.
    pub async fn call(&self, method: &str, params: Value) -> Result<Value, LinkErr> {
        let conn = self
            .current()
            .ok_or_else(|| LinkErr::offline("not connected"))?;
        Ok(conn.call(method, params, None).await?)
    }

    /// Window `holder` lets go. The last one closes the link and every window hears `idle`.
    pub async fn close(&self, holder: &str) {
        let (conn, wake) = {
            let mut s = self.lock();
            s.holders.remove(holder);
            if !s.holders.is_empty() {
                drop(s);
                self.emitter
                    .state(Some(holder), &StatePayload::of(LinkState::Idle));
                return;
            }
            self.generation.fetch_add(1, Ordering::SeqCst);
            s.attempt = 0;
            let wake = std::mem::replace(&mut s.wake, Arc::new(Notify::new()));
            (s.conn.take(), wake)
        };
        // A loop of the old generation wakes, sees it, and stops.
        wake.notify_waiters();
        wake.notify_one();
        if let Some(c) = conn {
            c.close().await;
        }
        self.emit(LinkState::Idle);
    }

    /// One serialised attempt: connect, prove the key with a ping, store, start the pump.
    async fn open(self: &Arc<Self>) -> Result<(), LinkErr> {
        let _one_at_a_time = self.opening.lock().await;
        if self.current().is_some() {
            return Ok(());
        }
        let gen = self.gen();
        // Read the key on every attempt: jarvisd may write it after the app started.
        let url = (self.opts.url)();
        self.lock().waiting_for_key = url.as_ref().is_err_and(|e| e.code == "no_admin_key");
        let url = url?;
        self.emit(LinkState::Connecting);
        let (conn, events) = ControlConn::connect(&url).await.map_err(LinkErr::offline)?;
        if self.gen() != gen {
            conn.close().await;
            return Err(LinkErr::closed());
        }
        match conn
            .call("ping", json!({}), Some(self.opts.handshake))
            .await
        {
            // Any reply, even an error, proves Core accepted the key.
            Ok(_) | Err(CallError::Core { .. }) => {}
            Err(CallError::Closed) => {
                return Err(match state_after_close(&conn.closed().await) {
                    LinkState::NoToken => LinkErr::refused(),
                    _ => LinkErr::offline("Cindro Core closed the connection"),
                });
            }
            Err(CallError::Timeout) => {
                conn.close().await;
                return Err(LinkErr::offline("Cindro Core did not answer"));
            }
        }
        {
            let mut s = self.lock();
            if self.gen() != gen {
                drop(s);
                conn.close().await;
                return Err(LinkErr::closed());
            }
            s.conn = Some(conn.clone());
            s.attempt = 0;
        }
        self.emit(LinkState::Connected);
        tokio::spawn(Arc::clone(self).pump(conn, events, gen));
        Ok(())
    }

    /// Forwards events until the connection ends, then reports why and reconnects.
    async fn pump(
        self: Arc<Self>,
        conn: ControlConn,
        mut events: mpsc::UnboundedReceiver<Value>,
        gen: u64,
    ) {
        while let Some(ev) = events.recv().await {
            if self.gen() == gen {
                self.emitter.event(&ev);
            }
        }
        let reason = conn.closed().await;
        {
            let mut s = self.lock();
            let ours = s.conn.as_ref().is_some_and(|c| c.same(&conn));
            if self.gen() != gen || !ours {
                return;
            }
            s.conn = None;
        }
        if state_after_close(&reason) == LinkState::NoToken {
            self.emit(LinkState::NoToken);
            return;
        }
        self.ensure_loop(gen);
    }

    /// Starts this generation's reconnect loop, or wakes it so it starts its wait over.
    fn ensure_loop(self: &Arc<Self>, gen: u64) {
        let wake = {
            let mut s = self.lock();
            if self.gen() != gen {
                return;
            }
            if s.loop_gen != Some(gen) {
                s.loop_gen = Some(gen);
                None
            } else {
                Some(Arc::clone(&s.wake))
            }
        };
        match wake {
            Some(w) => w.notify_one(),
            None => {
                tokio::spawn(Arc::clone(self).run_loop(gen));
            }
        }
    }

    /// Retries with backoff until connected, closed, or refused.
    async fn run_loop(self: Arc<Self>, gen: u64) {
        loop {
            let (attempt, wake, no_key) = {
                let s = self.lock();
                if self.gen() != gen {
                    break;
                }
                (s.attempt, Arc::clone(&s.wake), s.waiting_for_key)
            };
            let delay = (self.opts.delay)(attempt);
            self.emitter.state(
                None,
                &StatePayload {
                    state: if no_key {
                        LinkState::NoToken
                    } else {
                        LinkState::Offline
                    },
                    retry_in_ms: Some(delay.as_millis() as u64),
                    attempt: Some(attempt.saturating_add(1)),
                },
            );
            tokio::select! {
                _ = tokio::time::sleep(delay) => {}
                // Retry (backoff reset) or close: start the wait over, or stop.
                _ = wake.notified() => continue,
            }
            {
                let mut s = self.lock();
                if self.gen() != gen {
                    break;
                }
                s.attempt = s.attempt.saturating_add(1);
            }
            match self.open().await {
                Ok(()) => {
                    let mut s = self.lock();
                    // Keep going if that connection already dropped: its pump saw this loop
                    // running and left the reconnecting to it.
                    if s.conn.is_some() || self.gen() != gen {
                        if s.loop_gen == Some(gen) {
                            s.loop_gen = None;
                        }
                        return;
                    }
                }
                // Still no admin key: keep waiting for jarvisd to write it.
                Err(e) if e.code == "no_admin_key" => {}
                Err(e) if e.state == Some(LinkState::NoToken) => {
                    self.emit(LinkState::NoToken);
                    break;
                }
                Err(_) => {}
            }
        }
        let mut s = self.lock();
        if s.loop_gen == Some(gen) {
            s.loop_gen = None;
        }
    }
}
