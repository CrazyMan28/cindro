//! One running instance per user (FEATURES N.single-instance-linux / -windows), wire-compatible
//! with the Qt shell it replaces:
//! - Linux: the local socket `cindro-sidebar` in the temp dir (where Qt's QLocalServer puts it).
//!   A socket nobody listens on is stale and removed.
//! - Windows: the mutex `Local\cindro-sidebar-<session>-<sha256(profile)>` plus a named pipe of
//!   the same name.
//!
//! A second launch sends one line (`present`, `voice`, `toggle` or `hotkey <combo>`) and reads
//! `ok` or `invalid`.

use std::io;
use std::sync::Arc;
use std::time::Duration;

use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

pub const MAX_COMMAND_BYTES: usize = 128;
pub const MAX_REPLY_BYTES: usize = 16;

pub fn endpoint_base(_identifier: &str) -> &'static str {
    BASE_NAME
}

pub fn parse_reply(_bytes: &[u8], _legacy_eof_ok: bool) -> Option<Reply> {
    Some(Reply::Ok)
}
const BASE_NAME: &str = "cindro-sidebar";
/// How long a second launch keeps trying (a first instance may not be listening yet).
const FORWARD_DEADLINE: Duration = Duration::from_secs(5);
/// A client that sends nothing is dropped after this.
const IDLE: Duration = Duration::from_secs(3);

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Command {
    Present,
    Voice,
    Toggle,
    Hotkey(String),
}

impl Command {
    /// One command line, or None for anything else (including over-long input).
    pub fn parse_line(line: &[u8]) -> Option<Command> {
        if line.len() > MAX_COMMAND_BYTES {
            return None;
        }
        let text = std::str::from_utf8(line).ok()?.trim();
        match text {
            "present" => Some(Command::Present),
            "voice" => Some(Command::Voice),
            "toggle" => Some(Command::Toggle),
            _ => {
                let combo = text.strip_prefix("hotkey ")?.trim();
                (!combo.is_empty()).then(|| Command::Hotkey(combo.to_string()))
            }
        }
    }

    pub fn to_line(&self) -> String {
        match self {
            Command::Present => "present\n".into(),
            Command::Voice => "voice\n".into(),
            Command::Toggle => "toggle\n".into(),
            Command::Hotkey(c) => format!("hotkey {c}\n"),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reply {
    Ok,
    Invalid,
}

impl Reply {
    pub fn to_line(self) -> &'static str {
        match self {
            Reply::Ok => "ok\n",
            Reply::Invalid => "invalid\n",
        }
    }
}

const MODIFIERS: &[&str] = &["ctrl", "control", "alt", "shift", "win", "super", "meta"];
const NAMED_KEYS: &[&str] = &[
    "space",
    "enter",
    "return",
    "tab",
    "esc",
    "escape",
    "backspace",
    "delete",
    "insert",
    "home",
    "end",
    "pageup",
    "pagedown",
    "up",
    "down",
    "left",
    "right",
];

/// `Mod+…+Key`: at least one modifier, each once, then one key (A–Z, 0–9, F1–F24 or a named key).
pub fn valid_hotkey(combo: &str) -> bool {
    let parts: Vec<String> = combo.split('+').map(|p| p.trim().to_lowercase()).collect();
    let Some((key, mods)) = parts.split_last() else {
        return false;
    };
    if mods.is_empty() || mods.iter().any(|m| !MODIFIERS.contains(&m.as_str())) {
        return false;
    }
    let canon = |m: &str| match m {
        "control" => "ctrl".to_string(),
        "super" | "meta" => "win".to_string(),
        other => other.to_string(),
    };
    let mut seen: Vec<String> = mods.iter().map(|m| canon(m)).collect();
    seen.sort();
    seen.dedup();
    if seen.len() != mods.len() {
        return false;
    }
    let single = key.len() == 1 && key.chars().all(|c| c.is_ascii_alphanumeric());
    let function = key
        .strip_prefix('f')
        .and_then(|n| n.parse::<u8>().ok())
        .is_some_and(|n| (1..=24).contains(&n));
    single || function || NAMED_KEYS.contains(&key.as_str())
}

/// The Windows endpoint name, exactly as the Qt shell builds it.
pub fn windows_instance_name(_base: &str, session: u32, profile_dir: &str) -> String {
    let hash: String = Sha256::digest(profile_dir.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    format!("{BASE_NAME}-{session}-{hash}")
}

/// Where instances meet.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Endpoint {
    name: String,
}

pub enum Acquired {
    /// This process is the instance; serve the listener.
    Primary(Listener),
    /// Another instance runs; forward to it.
    AlreadyRunning,
}

/// The handler for each forwarded command.
pub type Handler = Arc<dyn Fn(Command) -> Reply + Send + Sync>;

/// A serving task; it stops (and frees the endpoint) when dropped.
pub struct Serving(tokio::task::JoinHandle<()>);

impl Drop for Serving {
    fn drop(&mut self) {
        self.0.abort();
    }
}

/// Reads one command line from a client and answers it.
async fn answer<S>(mut conn: S, handler: Handler)
where
    S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin,
{
    let mut buf = Vec::with_capacity(MAX_COMMAND_BYTES + 1);
    let read = async {
        let mut byte = [0u8; 1];
        loop {
            match conn.read(&mut byte).await {
                Ok(0) | Err(_) => return false,
                Ok(_) if byte[0] == b'\n' => return true,
                Ok(_) => {
                    buf.push(byte[0]);
                    if buf.len() > MAX_COMMAND_BYTES {
                        return true;
                    }
                }
            }
        }
    };
    let got_line = tokio::time::timeout(IDLE, read).await.unwrap_or(false);
    if !got_line && buf.is_empty() {
        return;
    }
    let reply = match Command::parse_line(&buf) {
        Some(cmd) => handler(cmd),
        None => Reply::Invalid,
    };
    let _ = conn.write_all(reply.to_line().as_bytes()).await;
    let _ = conn.flush().await;
    // Let the client close after it reads (a Windows pipe can drop an unread reply).
    let mut rest = [0u8; 1];
    let _ = tokio::time::timeout(IDLE, conn.read(&mut rest)).await;
}

/// Sends a command to the running instance. Old Qt instances on Linux close without
/// answering; that counts as delivered.
pub async fn forward(ep: &Endpoint, cmd: &Command) -> io::Result<Reply> {
    let deadline = tokio::time::Instant::now() + FORWARD_DEADLINE;
    let mut conn = loop {
        match ep.connect_raw().await {
            Ok(c) => break c,
            Err(e) if tokio::time::Instant::now() >= deadline => return Err(e),
            Err(_) => tokio::time::sleep(Duration::from_millis(30)).await,
        }
    };
    imp::allow_foreground(&conn);
    conn.write_all(cmd.to_line().as_bytes()).await?;
    conn.flush().await?;
    let mut reply = Vec::new();
    let read = async {
        let mut byte = [0u8; 1];
        loop {
            match conn.read(&mut byte).await {
                Ok(0) => return true,
                Ok(_) if byte[0] == b'\n' => return true,
                Ok(_) => reply.push(byte[0]),
                Err(_) => return false,
            }
        }
    };
    if !tokio::time::timeout(FORWARD_DEADLINE, read)
        .await
        .unwrap_or(false)
    {
        return Err(io::Error::new(io::ErrorKind::TimedOut, "no answer"));
    }
    Ok(match reply.as_slice() {
        b"invalid" => Reply::Invalid,
        _ => Reply::Ok,
    })
}

/// `--present-if-running`: 0 presented, 1 nothing runs (the Windows launcher relies on this),
/// 2 something runs but did not answer.
pub async fn present_if_running(ep: &Endpoint) -> i32 {
    if !imp::is_running(ep).await {
        return 1;
    }
    match forward(ep, &Command::Present).await {
        Ok(Reply::Ok) => 0,
        _ => 2,
    }
}

pub use imp::{acquire, Listener};

#[cfg(unix)]
mod imp {
    use std::io;
    use std::path::PathBuf;

    use tokio::net::{UnixListener, UnixStream};

    use super::{answer, Acquired, Endpoint, Handler, Serving, BASE_NAME};

    impl Endpoint {
        /// The endpoint every launch of this user uses.
        pub fn for_current_user(_base: &str) -> Endpoint {
            Endpoint::named(BASE_NAME)
        }

        pub fn in_dir(_dir: &std::path::Path, name: &str) -> Endpoint {
            Endpoint::named(name)
        }

        pub fn lock_path(&self) -> PathBuf {
            std::env::temp_dir().join(format!("{}.lock", self.name))
        }

        /// A named endpoint (tests use unique names).
        pub fn named(name: &str) -> Endpoint {
            Endpoint { name: name.into() }
        }

        /// The socket path: Qt's QLocalServer uses the temp dir for a bare name.
        pub fn path(&self) -> PathBuf {
            std::env::temp_dir().join(&self.name)
        }

        /// A raw connection to the endpoint.
        pub async fn connect_raw(&self) -> io::Result<UnixStream> {
            UnixStream::connect(self.path()).await
        }
    }

    pub struct Listener {
        inner: UnixListener,
        path: PathBuf,
    }

    impl Drop for Listener {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.path);
        }
    }

    fn bind(path: &PathBuf) -> io::Result<UnixListener> {
        let l = UnixListener::bind(path)?;
        use std::os::unix::fs::PermissionsExt;
        // Like Qt's UserAccessOption: only this user may connect.
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))?;
        Ok(l)
    }

    /// Becomes the instance, or finds the running one. A socket nobody answers is stale.
    pub async fn acquire(ep: &Endpoint) -> io::Result<Acquired> {
        let path = ep.path();
        let inner = match bind(&path) {
            Ok(l) => l,
            Err(e) if e.kind() == io::ErrorKind::AddrInUse => {
                if UnixStream::connect(&path).await.is_ok() {
                    return Ok(Acquired::AlreadyRunning);
                }
                std::fs::remove_file(&path)?;
                bind(&path)?
            }
            Err(e) => return Err(e),
        };
        Ok(Acquired::Primary(Listener { inner, path }))
    }

    impl Listener {
        /// Answers forwarded launches until the returned handle is dropped.
        pub fn serve(self, handler: Handler) -> Serving {
            Serving(tokio::spawn(async move {
                loop {
                    if let Ok((conn, _)) = self.inner.accept().await {
                        tokio::spawn(answer(conn, handler.clone()));
                    }
                }
            }))
        }
    }

    pub(super) async fn is_running(ep: &Endpoint) -> bool {
        ep.connect_raw().await.is_ok()
    }

    pub(super) fn allow_foreground(_conn: &UnixStream) {}
}

#[cfg(windows)]
mod imp {
    use std::ffi::c_void;
    use std::io;

    use tokio::net::windows::named_pipe::{
        ClientOptions, NamedPipeClient, NamedPipeServer, ServerOptions,
    };
    use windows_sys::Win32::Foundation::{
        CloseHandle, GetLastError, ERROR_ALREADY_EXISTS, ERROR_PIPE_BUSY,
    };
    use windows_sys::Win32::System::Pipes::GetNamedPipeServerProcessId;
    use windows_sys::Win32::System::RemoteDesktop::ProcessIdToSessionId;
    use windows_sys::Win32::System::Threading::{CreateMutexW, GetCurrentProcessId, OpenMutexW};
    use windows_sys::Win32::UI::WindowsAndMessaging::AllowSetForegroundWindow;

    use super::{answer, windows_instance_name, Acquired, Endpoint, Handler, Serving, BASE_NAME};

    const SYNCHRONIZE: u32 = 0x0010_0000;

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    impl Endpoint {
        /// `cindro-sidebar-<session>-<sha256(profile)>`, as the Qt shell names it.
        pub fn for_current_user(_base: &str) -> Endpoint {
            let mut session = 0u32;
            // SAFETY: a valid out-pointer for the current process id.
            unsafe { ProcessIdToSessionId(GetCurrentProcessId(), &mut session) };
            // Qt's GenericDataLocation: %LOCALAPPDATA% with forward slashes.
            let profile = std::env::var("LOCALAPPDATA")
                .unwrap_or_default()
                .replace('\\', "/");
            Endpoint::named(&windows_instance_name(BASE_NAME, session, &profile))
        }

        pub fn named(name: &str) -> Endpoint {
            Endpoint { name: name.into() }
        }

        fn pipe(&self) -> String {
            format!(r"\\.\pipe\{}", self.name)
        }

        fn mutex(&self) -> Vec<u16> {
            wide(&format!(r"Local\{}", self.name))
        }

        /// A raw connection to the endpoint (a busy pipe is retried by the caller).
        pub async fn connect_raw(&self) -> io::Result<NamedPipeClient> {
            match ClientOptions::new().open(self.pipe()) {
                Err(e) if e.raw_os_error() == Some(ERROR_PIPE_BUSY as i32) => {
                    Err(io::Error::new(io::ErrorKind::WouldBlock, e))
                }
                r => r,
            }
        }
    }

    struct Mutex(*mut c_void);
    // SAFETY: a mutex handle may be closed from any thread.
    unsafe impl Send for Mutex {}
    unsafe impl Sync for Mutex {}
    impl Drop for Mutex {
        fn drop(&mut self) {
            // SAFETY: we own this handle.
            unsafe { CloseHandle(self.0) };
        }
    }

    pub struct Listener {
        _mutex: Mutex,
        server: NamedPipeServer,
        pipe: String,
    }

    pub async fn acquire(ep: &Endpoint) -> io::Result<Acquired> {
        let name = ep.mutex();
        // SAFETY: a NUL-terminated wide name; no security attributes.
        let handle = unsafe { CreateMutexW(std::ptr::null(), 0, name.as_ptr()) };
        // SAFETY: reads the calling thread's last error.
        let status = unsafe { GetLastError() };
        if handle.is_null() {
            return Err(io::Error::from_raw_os_error(status as i32));
        }
        let mutex = Mutex(handle);
        if status == ERROR_ALREADY_EXISTS {
            return Ok(Acquired::AlreadyRunning);
        }
        let pipe = ep.pipe();
        let server = ServerOptions::new()
            .first_pipe_instance(true)
            .reject_remote_clients(true)
            .create(&pipe)?;
        Ok(Acquired::Primary(Listener {
            _mutex: mutex,
            server,
            pipe,
        }))
    }

    impl Listener {
        pub fn serve(self, handler: Handler) -> Serving {
            Serving(tokio::spawn(async move {
                let Listener {
                    _mutex,
                    mut server,
                    pipe,
                } = self;
                loop {
                    if server.connect().await.is_err() {
                        continue;
                    }
                    let next = match ServerOptions::new()
                        .reject_remote_clients(true)
                        .create(&pipe)
                    {
                        Ok(n) => n,
                        Err(_) => return,
                    };
                    let conn = std::mem::replace(&mut server, next);
                    tokio::spawn(answer(conn, handler.clone()));
                }
            }))
        }
    }

    pub(super) async fn is_running(ep: &Endpoint) -> bool {
        let name = ep.mutex();
        // SAFETY: a NUL-terminated wide name.
        let h = unsafe { OpenMutexW(SYNCHRONIZE, 0, name.as_ptr()) };
        if h.is_null() {
            return false;
        }
        // SAFETY: we own the handle we just opened.
        unsafe { CloseHandle(h) };
        true
    }

    /// Lets the running instance take the foreground (Qt does the same).
    pub(super) fn allow_foreground(conn: &NamedPipeClient) {
        use std::os::windows::io::AsRawHandle;
        let mut pid = 0u32;
        // SAFETY: a live pipe handle and a valid out-pointer.
        if unsafe { GetNamedPipeServerProcessId(conn.as_raw_handle() as _, &mut pid) } != 0 {
            // SAFETY: plain Win32 call.
            unsafe { AllowSetForegroundWindow(pid) };
        }
    }
}
