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
//! - F06 (ARCHITECTURE 4.4): on every connect it subscribes to the windows' union, catches up by
//!   events.since, then flushes the outbox; seen session.events are dropped before any window
//!   hears them, and session.replayed carries how many new events came back.
//! - No admin key yet (a first run, before jarvisd has written `admin/admin_token`) is
//!   `no_token` while the loop keeps re-reading the key on backoff; a key Core refuses is final.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use tokio::sync::{mpsc, Notify};

use super::backoff::control_delay_ms;
use super::control::{CallError, CloseReason, ControlConn, FrameRx};
use super::frames::{split_binary, BinaryKind};
use super::outbox::{Outbox, OutboxItem, OutboxMessage, SendClass};
use super::resume::{events_since, subscribe_params, ReplayCounter, Verdict};
use super::subscriptions::Subscriptions;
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
    /// A secure call is never queued: it needs Core now (ARCHITECTURE 4.4).
    pub fn offline_secure() -> Self {
        LinkErr {
            code: "offline_secure".into(),
            message: "a secure call is never queued: connect to Cindro Core first".into(),
            state: None,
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
    /// The outbox changed: every item still waiting, for every window (`link://outbox`).
    fn outbox(&self, _items: &[OutboxItem]) {}
    /// F12: one binary frame, unchanged. `to` is the window that watched it, or `None` for
    /// every window that asked for frames (the legacy `mirror.frame`).
    fn frame(&self, _to: Option<&str>, _bytes: &[u8]) {}
}

/// What `send` did with a message: Core took it, or it waits for the next connect.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SendStatus {
    Sent,
    Queued,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SendOutcome {
    pub status: SendStatus,
    pub request_id: String,
}

/// The outbox and resume state; a std mutex, never held across an await.
struct Resume {
    outbox: Outbox,
    subs: Subscriptions,
    counter: ReplayCounter,
    /// The connection whose resume finished (subscribe, catch-up); flushes wait for it. Kept as
    /// the connection, so an old connection's pump or resume never touches a newer one's.
    resumed: Option<ControlConn>,
    union_version: u64,
    subscribed_version: u64,
    /// A coalesced resubscribe is scheduled.
    sub_pending: bool,
    /// A cursor save is scheduled.
    save_pending: bool,
    time_zone: String,
}

/// Union changes within this window coalesce into one session.subscribe.
const SUBSCRIBE_COALESCE_MS: u64 = 15;
/// A cursor move is written after this long: one write per burst of events, not one per event.
const CURSOR_SAVE_MS: u64 = 1000;
/// Waits before flushing again after a retryable stop while connected (as the TS link).
const REFLUSH_DELAYS_MS: [u64; 5] = [1000, 2000, 5000, 10_000, 30_000];

/// Delays between in_progress retries of one session.send (as the TS link).
const IN_PROGRESS_DELAYS_MS: [u64; 4] = [250, 500, 1000, 2000];

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// The zone this computer is in, until a window tells the link (`set_time_zone`).
fn default_zone() -> String {
    std::env::var("TZ")
        .ok()
        .filter(|z| z.contains('/'))
        .unwrap_or_else(|| "UTC".into())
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
    /// How long Core may take to answer the link's own calls (subscribe, catch-up, flush).
    pub call_timeout: Duration,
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
            call_timeout: Duration::from_secs(15),
        }
    }
}

struct Shared {
    conn: Option<ControlConn>,
    /// Windows that called connect.
    holders: BTreeSet<String>,
    /// Windows watching at least one session; they hold the link too.
    watching: BTreeSet<String>,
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
    resume: Mutex<Resume>,
    /// One flush at a time, in order.
    flushing: tokio::sync::Mutex<()>,
    /// Wakes sends waiting for a resume to finish.
    resume_done: Notify,
    /// A flush stopped on a retryable code: the connection's re-flush loop tries again later.
    reflush: Notify,
    /// F12: which window made each desktop watch (`watch_id` → window label). Core's watches
    /// belong to the socket, so a new connection starts empty.
    watch_owners: Mutex<HashMap<String, String>>,
}

impl Link {
    /// A link whose outbox lives in memory (tests); the app uses `with_outbox` and a file.
    pub fn new(emitter: Arc<dyn Emitter>, opts: LinkOpts) -> Arc<Self> {
        Link::with_outbox(emitter, opts, Outbox::in_memory())
    }

    pub fn with_outbox(emitter: Arc<dyn Emitter>, opts: LinkOpts, outbox: Outbox) -> Arc<Self> {
        Arc::new(Link {
            resume: Mutex::new(Resume {
                outbox,
                subs: Subscriptions::default(),
                counter: ReplayCounter::default(),
                resumed: None,
                union_version: 0,
                subscribed_version: 0,
                sub_pending: false,
                save_pending: false,
                time_zone: default_zone(),
            }),
            flushing: tokio::sync::Mutex::new(()),
            resume_done: Notify::new(),
            reflush: Notify::new(),
            watch_owners: Mutex::new(HashMap::new()),
            emitter,
            opts,
            shared: Mutex::new(Shared {
                conn: None,
                holders: BTreeSet::new(),
                watching: BTreeSet::new(),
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

    fn res(&self) -> MutexGuard<'_, Resume> {
        self.resume.lock().unwrap_or_else(|e| e.into_inner())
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

    /// `call` on behalf of window `holder` (F12): a `desktop.watch` it makes sends its frames to
    /// it, until its `desktop.unwatch` or its close. A window may only unwatch its own watches
    /// (another's answers `removed: false` without asking Core), and the owner is forgotten
    /// before Core is asked, so a failed unwatch cannot keep it.
    pub async fn call_from(
        self: &Arc<Self>,
        holder: &str,
        method: &str,
        params: Value,
    ) -> Result<Value, LinkErr> {
        match method {
            "desktop.unwatch" => {
                if let Some(id) = params["watch_id"].as_str() {
                    let mut owners = self.owners();
                    match owners.get(id) {
                        Some(owner) if owner != holder => return Ok(json!({"removed": false})),
                        Some(_) => {
                            owners.remove(id);
                        }
                        None => {}
                    }
                }
                self.call(method, params).await
            }
            "desktop.watch" => self.watch_from(holder, params).await,
            _ => self.call(method, params).await,
        }
    }

    async fn watch_from(self: &Arc<Self>, holder: &str, params: Value) -> Result<Value, LinkErr> {
        let conn = self
            .current()
            .ok_or_else(|| LinkErr::offline("not connected"))?;
        let result = conn.call("desktop.watch", params, None).await?;
        let Some(id) = result["watch_id"].as_str().map(str::to_string) else {
            return Ok(result);
        };
        let orphan = {
            // Under the link's lock, so a close either sees this owner or this sees the close.
            let s = self.lock();
            let here = s.holders.contains(holder) || s.watching.contains(holder);
            let same = s.conn.as_ref().is_some_and(|c| c.same(&conn));
            if !same {
                // That socket closed, and Core forgot the watch with it.
                return Ok(result);
            }
            if here {
                self.owners().insert(id.clone(), holder.to_string());
            }
            !here
        };
        if orphan {
            // The window closed while its watch was being made: let it go.
            self.unwatch_on(conn, vec![id]);
        }
        Ok(result)
    }

    /// Asks Core to drop these watches, in the background.
    fn unwatch_on(&self, conn: ControlConn, ids: Vec<String>) {
        if ids.is_empty() {
            return;
        }
        let timeout = self.opts.call_timeout;
        tokio::spawn(async move {
            for id in ids {
                let _ = conn
                    .call("desktop.unwatch", json!({"watch_id": id}), Some(timeout))
                    .await;
            }
        });
    }

    /// Whether window `label` holds the link (called connect or watches sessions).
    pub fn holds(&self, label: &str) -> bool {
        let s = self.lock();
        s.holders.contains(label) || s.watching.contains(label)
    }

    fn owners(&self) -> MutexGuard<'_, HashMap<String, String>> {
        self.watch_owners.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Hands each good binary frame to the window it is for, while this generation lives.
    async fn forward_frames(self: Arc<Self>, mut frames: FrameRx, gen: u64) {
        while let Some(bytes) = frames.recv().await {
            if self.gen() != gen {
                break;
            }
            let Ok(frame) = split_binary(&bytes) else {
                continue;
            };
            match frame.kind {
                BinaryKind::Desktop { watch_id, .. } => {
                    let to = self.owners().get(&watch_id).cloned();
                    if let Some(label) = to {
                        self.emitter.frame(Some(&label), &bytes);
                    }
                }
                BinaryKind::Mirror { .. } => self.emitter.frame(None, &bytes),
            }
        }
    }

    /// Window `holder` lets go. The last one closes the link and every window hears `idle`.
    /// While other windows keep the socket, Core is asked to drop this window's desktop watches
    /// (F12); with the last one the socket closes and Core forgets them by itself.
    pub async fn close(self: &Arc<Self>, holder: &str) {
        let changed = self.res().subs.drop_holder(holder);
        let (others, conn) = {
            let mut s = self.lock();
            s.holders.remove(holder);
            s.watching.remove(holder);
            (
                !s.holders.is_empty() || !s.watching.is_empty(),
                s.conn.clone(),
            )
        };
        let mine: Vec<String> = {
            let mut owners = self.owners();
            let ids = owners
                .iter()
                .filter(|(_, label)| *label == holder)
                .map(|(id, _)| id.clone())
                .collect();
            owners.retain(|_, label| label != holder);
            ids
        };
        if others {
            if let Some(conn) = conn {
                self.unwatch_on(conn, mine);
            }
            self.emitter
                .state(Some(holder), &StatePayload::of(LinkState::Idle));
            if changed {
                self.resubscribe();
            }
            return;
        }
        let (conn, wake) = {
            let mut s = self.lock();
            self.generation.fetch_add(1, Ordering::SeqCst);
            s.attempt = 0;
            let wake = std::mem::replace(&mut s.wake, Arc::new(Notify::new()));
            (s.conn.take(), wake)
        };
        // A loop of the old generation wakes, sees it, and stops.
        wake.notify_waiters();
        wake.notify_one();
        {
            let mut r = self.res();
            r.resumed = None;
            // The last holder's close writes a pending cursor save now.
            let _ = r.outbox.save_if_dirty();
        }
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
        self.owners().clear();
        if let Some(frames) = conn.frames() {
            tokio::spawn(Arc::clone(self).forward_frames(frames, gen));
        }
        self.emit(LinkState::Connected);
        tokio::spawn(Arc::clone(self).pump(conn.clone(), events, gen));
        tokio::spawn(Arc::clone(self).resume_steps(conn));
        Ok(())
    }

    /// Forwards events until the connection ends, then reports why and reconnects.
    async fn pump(
        self: Arc<Self>,
        conn: ControlConn,
        mut events: mpsc::UnboundedReceiver<Value>,
        gen: u64,
    ) {
        while let Some(mut ev) = events.recv().await {
            if self.gen() == gen && Link::incoming(&self, &mut ev) {
                self.emitter.event(&ev);
            }
        }
        {
            // Only this connection's resume: a newer one may already have resumed.
            let mut r = self.res();
            if r.resumed.as_ref().is_some_and(|c| c.same(&conn)) {
                r.resumed = None;
            }
            // A drop writes a pending cursor save now.
            let _ = r.outbox.save_if_dirty();
        }
        self.resume_done.notify_waiters();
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

/// F06: the outbox and resume steps (ARCHITECTURE 4.4).
impl Link {
    /// True while `conn` is still the link's open connection.
    fn live(&self, conn: &ControlConn) -> bool {
        self.current().is_some_and(|c| c.same(conn))
    }

    /// True once the open connection's resume has finished.
    fn resumed_now(&self) -> bool {
        let done = self.res().resumed.clone();
        done.is_some_and(|c| self.live(&c))
    }

    /// Drops a seen session.event (false) and counts new ones into session.replayed. A new
    /// one moves the cursor, which is saved a little later (`cursor_moved`).
    fn incoming(self: &Arc<Self>, ev: &mut Value) -> bool {
        let mut moved = false;
        {
            let mut r = self.res();
            let mut verdict = None;
            if ev["event"] == "session.event" {
                if let Some(sid) = ev["data"]["session_id"].as_str().map(str::to_string) {
                    let v = r.outbox.cursor_mut().note(&sid, ev["data"]["seq"].as_i64());
                    if v == Verdict::Duplicate {
                        return false;
                    }
                    moved = v == Verdict::New;
                    verdict = Some(v);
                }
            }
            r.counter.note(ev, verdict);
        }
        if moved {
            self.cursor_moved();
        }
        true
    }

    /// The cursor moved: write it within CURSOR_SAVE_MS, once for a whole burst of events.
    /// Item changes (enqueue, record, discard) are written at once and take it with them.
    fn cursor_moved(self: &Arc<Self>) {
        {
            let mut r = self.res();
            r.outbox.cursor_moved();
            if r.save_pending {
                return;
            }
            r.save_pending = true;
        }
        let link = Arc::clone(self);
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(CURSOR_SAVE_MS)).await;
            let mut r = link.res();
            r.save_pending = false;
            let _ = r.outbox.save_if_dirty();
        });
    }

    /// One of the link's own calls (subscribe, catch-up, flush): times out after
    /// `call_timeout`, so a Core that stops answering never holds the flush.
    async fn call_core(&self, method: &str, params: Value) -> Result<Value, LinkErr> {
        let conn = self
            .current()
            .ok_or_else(|| LinkErr::offline("not connected"))?;
        Ok(conn
            .call(method, params, Some(self.opts.call_timeout))
            .await?)
    }

    /// On every connect: subscribe, catch up, then flush. A step Core refuses is skipped.
    async fn resume_steps(self: Arc<Self>, conn: ControlConn) {
        self.subscribe(true).await;
        if !self.live(&conn) {
            return;
        }
        let start = self.res().outbox.cursor().gseq();
        let link = Arc::clone(&self);
        let (emitted, gseq) = events_since(
            move |p| {
                let link = Arc::clone(&link);
                async move { link.call_core("events.since", p).await.map_err(|_| ()) }
            },
            start,
        )
        .await;
        if !self.live(&conn) {
            return;
        }
        for e in &emitted {
            self.emitter.event(e);
        }
        if gseq >= 0 && self.res().outbox.cursor().gseq() != Some(gseq) {
            self.res().outbox.cursor_mut().set_gseq(gseq);
            self.cursor_moved();
        }
        let stale = {
            let mut r = self.res();
            // Set under the same check as live(): a dropped connection never counts as resumed.
            if !self.live(&conn) {
                return;
            }
            r.resumed = Some(conn.clone());
            r.union_version != r.subscribed_version
        };
        self.resume_done.notify_waiters();
        if stale {
            self.subscribe(false).await;
        }
        self.flush().await;
        self.reflush_loop(conn).await;
    }

    /// While `conn` stays open: each time a flush stops on a retryable code, waits (with
    /// backoff) and flushes again, so a queued message does not wait for the next connect.
    async fn reflush_loop(&self, conn: ControlConn) {
        let mut attempt = 0;
        loop {
            tokio::select! {
                _ = self.reflush.notified() => {}
                _ = conn.closed() => return,
            }
            let delay = REFLUSH_DELAYS_MS[attempt.min(REFLUSH_DELAYS_MS.len() - 1)];
            attempt += 1;
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_millis(delay)) => {}
                _ = conn.closed() => return,
            }
            if !self.live(&conn) {
                return;
            }
            if !self.flush().await {
                attempt = 0;
            }
        }
    }

    /// session.subscribe{mode: replace} of the union, with each session's cursor. `resume`: the
    /// subscribe of a connect's resume, the only one counted for "Caught up · N new".
    async fn subscribe(&self, resume: bool) {
        let params = {
            let mut r = self.res();
            let union = r.subs.union();
            let params = subscribe_params(&union, r.outbox.cursor());
            if resume {
                let since: BTreeMap<String, i64> =
                    serde_json::from_value(params["since_seq"].clone()).unwrap_or_default();
                r.counter.begin(&since);
            }
            r.subscribed_version = r.union_version;
            params
        };
        // An older Core without session.subscribe still gets the rest of the resume.
        let _ = self.call_core("session.subscribe", params).await;
    }

    /// The union changed: changes within a short window coalesce into one resubscribe, sent
    /// once this connection has resumed (a resume in progress sends its own).
    fn resubscribe(self: &Arc<Self>) {
        {
            let mut r = self.res();
            r.union_version += 1;
            if r.sub_pending {
                return;
            }
            r.sub_pending = true;
        }
        let link = Arc::clone(self);
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(SUBSCRIBE_COALESCE_MS)).await;
            let stale = {
                let mut r = link.res();
                r.sub_pending = false;
                r.union_version != r.subscribed_version
            };
            if stale && link.resumed_now() {
                link.subscribe(false).await;
            }
        });
    }

    /// Window `holder` watches `ids`. `seen` is what the window already holds (a loaded
    /// session.history page): the cursor is set there and Core is asked again to replay after
    /// it, even when the union is unchanged (S04). A window watching sessions holds the link
    /// like a connected one; one watching none does not (so a window that lets go never keeps
    /// the link open).
    pub async fn watch(
        self: &Arc<Self>,
        holder: &str,
        ids: Vec<String>,
        seen: BTreeMap<String, i64>,
    ) {
        let watching = !ids.is_empty();
        let replay = !seen.is_empty();
        let (changed, moved) = {
            let mut r = self.res();
            let moved = r.outbox.cursor_mut().replay_from(&seen);
            (r.subs.set(holder, ids), moved)
        };
        if moved {
            self.cursor_moved();
        }
        {
            let mut s = self.lock();
            if watching {
                s.watching.insert(holder.to_string());
            } else {
                s.watching.remove(holder);
            }
        }
        if changed || replay {
            self.resubscribe();
        }
    }

    /// The zone the next messages are stamped with (the window's IANA zone).
    pub fn set_time_zone(&self, zone: &str) {
        if !zone.is_empty() {
            self.res().time_zone = zone.to_string();
        }
    }

    /// session.send through the outbox: sent at once when connected, else kept for the next
    /// connect. Errs with Core's error when Core refuses it for good (the item waits as
    /// failed). A secure send is never kept: offline it errs with offline_secure.
    pub async fn send(
        self: &Arc<Self>,
        msg: OutboxMessage,
        secure: bool,
    ) -> Result<SendOutcome, LinkErr> {
        if secure {
            if self.current().is_none() {
                return Err(LinkErr::offline_secure());
            }
            let request_id = super::outbox::message_id(msg.client_message_id);
            let zone = self.res().time_zone.clone();
            let mut p = json!({
                "session_id": msg.session_id,
                "text": msg.text,
                "time_zone": zone,
                "client_message_id": request_id,
                "request_id": request_id,
            });
            if let Some(images) = msg.images {
                p["images"] = json!(images);
            }
            self.call_core("session.send", p).await?;
            return Ok(SendOutcome {
                status: SendStatus::Sent,
                request_id,
            });
        }
        let item = {
            let mut r = self.res();
            let zone = r.time_zone.clone();
            r.outbox.enqueue(msg, now_ms(), &zone)
        };
        self.emit_outbox();
        // Wait for this connection's resume (it flushes in order), then flush.
        for _ in 0..100 {
            if self.current().is_none() {
                break;
            }
            let waiter = self.resume_done.notified();
            if self.resumed_now() {
                self.flush().await;
                break;
            }
            let _ = tokio::time::timeout(Duration::from_millis(100), waiter).await;
        }
        let r = self.res();
        match r
            .outbox
            .items()
            .iter()
            .find(|i| i.request_id == item.request_id)
        {
            None => Ok(SendOutcome {
                status: SendStatus::Sent,
                request_id: item.request_id,
            }),
            Some(i) => match &i.failed {
                Some(f) => Err(LinkErr {
                    code: f.code.clone(),
                    message: f.message.clone(),
                    state: None,
                }),
                None => Ok(SendOutcome {
                    status: SendStatus::Queued,
                    request_id: item.request_id,
                }),
            },
        }
    }

    /// Sends every waiting item in order, one at a time. A retryable reply stops it (true) and
    /// wakes the connection's re-flush loop.
    async fn flush(&self) -> bool {
        let _one = self.flushing.lock().await;
        loop {
            let Some(item) = self.res().outbox.next_unsent() else {
                return false;
            };
            let reply = self.send_item(&item).await;
            let class = self.res().outbox.record(&item.request_id, &reply);
            self.emit_outbox();
            if class == SendClass::Retry {
                self.reflush.notify_one();
                return true;
            }
        }
    }

    async fn send_item(&self, item: &OutboxItem) -> Result<Value, (String, String)> {
        let mut delays = IN_PROGRESS_DELAYS_MS.iter();
        loop {
            match self.call_core("session.send", item.params()).await {
                Ok(v) => return Ok(v),
                Err(e) if e.code == "in_progress" => match delays.next() {
                    Some(&ms) => tokio::time::sleep(Duration::from_millis(ms)).await,
                    None => return Err((e.code, e.message)),
                },
                Err(e) => return Err((e.code, e.message)),
            }
        }
    }

    fn emit_outbox(&self) {
        let items = self.outbox_items();
        self.emitter.outbox(&items);
    }

    pub fn outbox_items(&self) -> Vec<OutboxItem> {
        self.res().outbox.items().to_vec()
    }

    /// Clears a failure and flushes again when connected.
    pub async fn outbox_retry(&self, request_id: &str) -> Result<(), LinkErr> {
        if !self.res().outbox.retry(request_id) {
            return Ok(());
        }
        self.emit_outbox();
        if self.resumed_now() {
            self.flush().await;
        }
        Ok(())
    }

    pub fn outbox_discard(&self, request_id: &str) -> bool {
        let gone = self.res().outbox.discard(request_id);
        if gone {
            self.emit_outbox();
        }
        gone
    }
}
