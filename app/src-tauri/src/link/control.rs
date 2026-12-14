//! One Contract A control connection: correlates replies by id, forwards events, and says
//! why it closed. Reconnecting is the caller's job (tauri_cmds).

use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::stream::SplitSink;
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio::net::TcpStream;
use tokio::sync::{mpsc, oneshot, watch, Notify};
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};

use super::frames::{encode_request, parse, split_binary, Frame};

/// Good binary frames waiting for the link. Frames are big (≤ 2 MiB) and a newer one replaces an
/// older one on screen, so while the queue is full the oldest is dropped (and counted).
const FRAME_QUEUE: usize = 4;

/// The binary frames between the socket reader and the link: at most `FRAME_QUEUE`, oldest out.
#[derive(Default)]
struct FrameQueue {
    frames: Mutex<VecDeque<Vec<u8>>>,
    ready: Notify,
    ended: AtomicBool,
}

impl FrameQueue {
    /// Queues a frame; returns whether an older one was dropped to make room.
    fn push(&self, bytes: Vec<u8>) -> bool {
        let dropped = match self.frames.lock() {
            Ok(mut q) => {
                let full = q.len() >= FRAME_QUEUE;
                if full {
                    q.pop_front();
                }
                q.push_back(bytes);
                full
            }
            Err(_) => true,
        };
        self.ready.notify_one();
        dropped
    }

    fn end(&self) {
        self.ended.store(true, Ordering::SeqCst);
        self.ready.notify_one();
    }
}

/// The receiving end of a connection's good binary frames (`ControlConn::frames`).
pub struct FrameRx {
    queue: Arc<FrameQueue>,
}

impl FrameRx {
    /// The oldest frame still queued; `None` once the connection ended and the queue is empty.
    pub async fn recv(&mut self) -> Option<Vec<u8>> {
        loop {
            if let Some(f) = self
                .queue
                .frames
                .lock()
                .ok()
                .and_then(|mut q| q.pop_front())
            {
                return Some(f);
            }
            if self.queue.ended.load(Ordering::SeqCst) {
                return None;
            }
            // notify_one keeps a permit, so a push between the checks and here is not missed.
            self.queue.ready.notified().await;
        }
    }
}

/// A client WebSocket to Core.
pub type Stream = WebSocketStream<MaybeTlsStream<TcpStream>>;
type Sink = SplitSink<Stream, Message>;
type Reply = Result<Value, CallError>;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CallError {
    /// Core answered with an error.
    Core { code: String, message: String },
    /// No answer in time.
    Timeout,
    /// The connection is gone; the call may or may not have run.
    Closed,
}

/// Why a connection ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CloseReason {
    /// Still open.
    Open,
    /// Core refused the key (close 1008 "unauthorized").
    Unauthorized,
    /// Any other 1008 close, with its reason. Core closes every device socket with 1008
    /// ("device revoked", "missed heartbeats", ...), so the device layer classifies the reason
    /// (`handshake::classify_close_reason`); the control link treats it like Unauthorized.
    Policy(String),
    /// Core went away or the network dropped.
    Lost,
}

struct Inner {
    sink: tokio::sync::Mutex<Sink>,
    pending: Mutex<HashMap<i64, oneshot::Sender<Reply>>>,
    next: AtomicU64,
    closed: watch::Receiver<CloseReason>,
    close_frame: Mutex<Option<(u16, String)>>,
    /// F12: the good binary frames, until someone takes them.
    frames: Arc<FrameQueue>,
    frames_taken: AtomicBool,
    /// Binary frames dropped: ones that did not split, and ones the reader was too slow for.
    dropped: AtomicU64,
}

#[derive(Clone)]
pub struct ControlConn {
    inner: Arc<Inner>,
}

impl ControlConn {
    /// Opens the socket. The receiver yields every event as `{"event", "data"}` and ends when
    /// the connection closes.
    pub async fn connect(
        url: &str,
    ) -> Result<(ControlConn, mpsc::UnboundedReceiver<Value>), String> {
        // Never echo the URL: it carries the key.
        let (ws, _) = tokio_tungstenite::connect_async(url)
            .await
            .map_err(|e| format!("could not reach Cindro Core: {}", redact(&e.to_string())))?;
        Ok(Self::from_stream(ws))
    }

    /// Takes over a socket whose handshake is done (Contract C hands the device socket over
    /// after mutual auth; from then on the envelope is Contract A).
    pub fn from_stream(ws: Stream) -> (ControlConn, mpsc::UnboundedReceiver<Value>) {
        let (sink, mut stream) = ws.split();
        let (closed_tx, closed_rx) = watch::channel(CloseReason::Open);
        let inner = Arc::new(Inner {
            sink: tokio::sync::Mutex::new(sink),
            pending: Mutex::new(HashMap::new()),
            next: AtomicU64::new(1),
            closed: closed_rx,
            close_frame: Mutex::new(None),
            frames: Arc::default(),
            frames_taken: AtomicBool::new(false),
            dropped: AtomicU64::new(0),
        });
        let (ev_tx, ev_rx) = mpsc::unbounded_channel();
        let reader = Arc::clone(&inner);
        tokio::spawn(async move {
            let mut reason = CloseReason::Lost;
            while let Some(msg) = stream.next().await {
                match msg {
                    Ok(Message::Text(t)) => match parse(t.as_str()) {
                        Frame::Event { event, data } => {
                            let _ = ev_tx.send(json!({"event": event, "data": data}));
                        }
                        Frame::Ok { id, result } => reader.answer(id, Ok(result)),
                        Frame::Err { id, code, message } => {
                            reader.answer(id, Err(CallError::Core { code, message }))
                        }
                        Frame::Bad => {}
                    },
                    Ok(Message::Binary(b)) => {
                        let dropped = split_binary(&b).is_err() || reader.frames.push(b.into());
                        if dropped {
                            reader.dropped.fetch_add(1, Ordering::Relaxed);
                        }
                    }
                    Ok(Message::Close(frame)) => {
                        if let Some(f) = frame {
                            if f.code == CloseCode::Policy {
                                reason = if f.reason == "unauthorized" {
                                    CloseReason::Unauthorized
                                } else {
                                    CloseReason::Policy(f.reason.to_string())
                                };
                            }
                            if let Ok(mut c) = reader.close_frame.lock() {
                                *c = Some((u16::from(f.code), f.reason.to_string()));
                            }
                        }
                        break;
                    }
                    Ok(_) => {}
                    Err(_) => break,
                }
            }
            // Mark the end first, then drain: a call that inserts after the drain sees the end
            // when it re-checks, so no reply slot is left waiting forever.
            let _ = closed_tx.send(reason);
            reader.frames.end();
            let waiting: Vec<_> = reader
                .pending
                .lock()
                .map(|mut p| p.drain().collect())
                .unwrap_or_default();
            for (_, tx) in waiting {
                let _ = tx.send(Err(CallError::Closed));
            }
        });
        (ControlConn { inner }, ev_rx)
    }

    /// F12: the good binary frames, unchanged; only the first caller gets them. The receiver ends
    /// when the connection does.
    pub fn frames(&self) -> Option<FrameRx> {
        if self.inner.frames_taken.swap(true, Ordering::SeqCst) {
            return None;
        }
        Some(FrameRx {
            queue: Arc::clone(&self.inner.frames),
        })
    }

    /// Binary frames dropped so far: ones that did not split (ARCHITECTURE 4.5), and the oldest
    /// ones a slow reader lost.
    pub fn dropped_frames(&self) -> u64 {
        self.inner.dropped.load(Ordering::Relaxed)
    }

    /// A fresh request id, starting at 1.
    pub fn next_id(&self) -> u64 {
        self.inner.next.fetch_add(1, Ordering::Relaxed)
    }

    /// Whether `other` is this same connection.
    pub fn same(&self, other: &ControlConn) -> bool {
        Arc::ptr_eq(&self.inner, &other.inner)
    }

    /// Why the connection ended, or `Open`.
    pub fn close_reason(&self) -> CloseReason {
        self.inner.closed.borrow().clone()
    }

    /// The close code and reason Core sent, once it has (e.g. 1008 "device revoked").
    pub fn close_detail(&self) -> Option<(u16, String)> {
        self.inner.close_frame.lock().ok().and_then(|c| c.clone())
    }

    /// Resolves when the connection ends.
    pub async fn closed(&self) -> CloseReason {
        let mut rx = self.inner.closed.clone();
        let _ = rx.wait_for(|r| *r != CloseReason::Open).await;
        let reason = rx.borrow().clone();
        reason
    }

    /// Sends one request and waits for its reply. `None` waits until the connection ends.
    pub async fn call(&self, method: &str, params: Value, timeout: Option<Duration>) -> Reply {
        if self.close_reason() != CloseReason::Open {
            return Err(CallError::Closed);
        }
        let id = self.next_id();
        let key = id as i64;
        let (tx, rx) = oneshot::channel();
        if let Ok(mut p) = self.inner.pending.lock() {
            p.insert(key, tx);
        }
        // The reader may have ended (and drained) between the check above and the insert.
        if self.close_reason() != CloseReason::Open {
            self.inner.forget(key);
            return Err(CallError::Closed);
        }
        let text = encode_request(id, method, &params);
        if self
            .inner
            .sink
            .lock()
            .await
            .send(Message::text(text))
            .await
            .is_err()
        {
            self.inner.forget(key);
            return Err(CallError::Closed);
        }
        // Also watch the connection's end, so a reply slot nobody answers cannot hang the call.
        let reply = async {
            tokio::select! {
                r = rx => r.unwrap_or(Err(CallError::Closed)),
                _ = self.closed() => {
                    self.inner.forget(key);
                    Err(CallError::Closed)
                }
            }
        };
        match timeout {
            None => reply.await,
            Some(d) => match tokio::time::timeout(d, reply).await {
                Ok(r) => r,
                Err(_) => {
                    self.inner.forget(key);
                    Err(CallError::Timeout)
                }
            },
        }
    }

    /// Closes the socket.
    pub async fn close(&self) {
        let _ = self.inner.sink.lock().await.close().await;
    }
}

impl Inner {
    fn answer(&self, id: i64, reply: Reply) {
        let tx = self.pending.lock().ok().and_then(|mut p| p.remove(&id));
        if let Some(tx) = tx {
            let _ = tx.send(reply);
        }
    }
    fn forget(&self, id: i64) {
        if let Ok(mut p) = self.pending.lock() {
            p.remove(&id);
        }
    }
}

/// Masks `token=…` in error text.
pub fn redact(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find("token=") {
        out.push_str(&rest[..i + 6]);
        out.push_str("‹redacted›");
        let tail = &rest[i + 6..];
        let end = tail
            .find(|c: char| c == '&' || c == '#' || c.is_whitespace() || c == '"')
            .unwrap_or(tail.len());
        rest = &tail[end..];
    }
    out.push_str(rest);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::net::TcpListener;

    /// Accepts one client, reads its first request, then drops the connection when told.
    async fn server() -> (String, oneshot::Sender<()>) {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = l.local_addr().unwrap();
        let (tx, rx) = oneshot::channel::<()>();
        tokio::spawn(async move {
            let (s, _) = l.accept().await.unwrap();
            let mut ws = tokio_tungstenite::accept_async(s).await.unwrap();
            let _ = ws.next().await;
            let _ = rx.await;
        });
        (format!("ws://{addr}/control/ws?token=t"), tx)
    }

    /// An entry the reader never answers (inserted after it drained) must not hang a call
    /// with no timeout: the call also watches the connection's end.
    #[tokio::test]
    async fn a_call_without_timeout_ends_with_the_connection() {
        let (url, drop_it) = server().await;
        let (conn, _ev) = ControlConn::connect(&url).await.unwrap();
        let c2 = conn.clone();
        let call = tokio::spawn(async move { c2.call("hang", json!({}), None).await });
        let mut stolen = None;
        for _ in 0..200 {
            stolen = conn.inner.pending.lock().unwrap().drain().next();
            if stolen.is_some() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        assert!(stolen.is_some(), "the call registered its reply slot");
        drop_it.send(()).unwrap();
        let got = tokio::time::timeout(Duration::from_secs(3), call)
            .await
            .expect("the call ended with the connection")
            .unwrap();
        assert_eq!(got, Err(CallError::Closed));
        drop(stolen);
    }

    #[tokio::test]
    async fn a_call_after_the_end_is_closed_at_once() {
        let (url, drop_it) = server().await;
        let (conn, _ev) = ControlConn::connect(&url).await.unwrap();
        let _ = conn
            .call("first", json!({}), Some(Duration::from_millis(20)))
            .await;
        drop_it.send(()).unwrap();
        conn.closed().await;
        assert_eq!(
            conn.call("x", json!({}), None).await,
            Err(CallError::Closed)
        );
        assert!(conn.inner.pending.lock().unwrap().is_empty());
    }
}
