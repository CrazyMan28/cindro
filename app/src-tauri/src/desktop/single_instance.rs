//! One running instance per user (FEATURES N.single-instance-linux / -windows), wire-compatible
//! with the Qt shell it replaces. The endpoint base comes from the bundle identifier:
//! `com.cindro.app` uses `cindro-sidebar` (the Qt app's), anything else (Cindro Preview)
//! `cindro-preview`, so a preview build never forwards to or takes over the Qt app.
//!
//! - Linux: the local socket `<tmp>/<base>` (where Qt's QLocalServer puts a bare name), 0600,
//!   guarded by a `flock` on the 0600 sibling `<tmp>/<base>.lock` that the primary holds for
//!   its whole life. Only the lock holder may remove a dead socket and bind; everyone else
//!   forwards. A socket is dead only on ECONNREFUSED or ENOENT, and is removed only if this
//!   user owns it. If another user owns `<tmp>/<base>`, this user meets at `<tmp>/<base>-<uid>`
//!   (launchers run the binary, never the socket). Both ends check the peer's uid.
//! - Windows: the mutex `Local\<base>-<session>-<sha256(profile)>` plus a named pipe of the same
//!   name whose every instance only this user may open. A client checks that the server runs
//!   in its session as its user before it lets it take the foreground or sends anything.
//!
//! A second launch sends one line (`present`, `voice`, `toggle` or `hotkey <combo>`) and reads
//! `ok` or `invalid` (at most 16 bytes). An old Qt instance on Linux closes without answering;
//! that counts as delivered there, and as a failure on Windows.

use std::io;
use std::sync::Arc;
use std::time::Duration;

use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

pub const MAX_COMMAND_BYTES: usize = 128;
/// The longest answer a second launch reads.
pub const MAX_REPLY_BYTES: usize = 16;
/// How long a second launch keeps trying (a first instance may not be listening yet).
const FORWARD_DEADLINE: Duration = Duration::from_secs(5);
/// A client that sends nothing is dropped after this.
const IDLE: Duration = Duration::from_secs(3);

/// The endpoint base for a bundle identifier.
pub fn endpoint_base(identifier: &str) -> &'static str {
    if identifier == "com.cindro.app" {
        "cindro-sidebar"
    } else {
        "cindro-preview"
    }
}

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

/// An answer: `ok` or `invalid`, with an optional `\r\n` or `\n`. `eof_empty_ok`: the server
/// closed without a byte, which an old Qt instance on Linux does after any command.
pub fn parse_reply(bytes: &[u8], eof_empty_ok: bool) -> Option<Reply> {
    if bytes.len() > MAX_REPLY_BYTES {
        return None;
    }
    let line = bytes.strip_suffix(b"\n").unwrap_or(bytes);
    let line = line.strip_suffix(b"\r").unwrap_or(line);
    match line {
        b"ok" => Some(Reply::Ok),
        b"invalid" => Some(Reply::Invalid),
        b"" if bytes.is_empty() && eof_empty_ok => Some(Reply::Ok),
        _ => None,
    }
}

/// Qt's `WindowController::parseHotkey` (windows/shell/WindowController.cpp), rule for rule:
/// split on `+` dropping empty parts; trim and lower-case each part; `win`/`meta`/`super`,
/// `ctrl`/`control`, `alt` and `shift` are modifiers (repeats OR together); any other part
/// must be the last one and be `space`, `enter`/`return`, one ASCII letter or digit, or
/// `f1`–`f24`; a modifier and a key are both required (a bare key would steal it from every
/// app).
pub fn valid_hotkey(spec: &str) -> bool {
    let parts: Vec<&str> = spec.split('+').filter(|p| !p.is_empty()).collect();
    let (mut modifier, mut key) = (false, false);
    for (i, part) in parts.iter().enumerate() {
        let t = part.trim().to_lowercase();
        let last = i + 1 == parts.len();
        if matches!(
            t.as_str(),
            "win" | "meta" | "super" | "ctrl" | "control" | "alt" | "shift"
        ) {
            modifier = true;
        } else if !last {
            return false;
        } else if matches!(t.as_str(), "space" | "enter" | "return")
            || (t.len() == 1 && t.as_bytes()[0].is_ascii_alphanumeric())
        {
            key = true;
        } else if let Some(n) = t.strip_prefix('f') {
            // QString::toInt: optional leading spaces and sign, base 10.
            let n = n.trim_start_matches(|c: char| c.is_ascii_whitespace());
            if !n.parse::<i64>().is_ok_and(|n| (1..=24).contains(&n)) {
                return false;
            }
            key = true;
        } else {
            return false;
        }
    }
    modifier && key
}

/// The Windows endpoint name, exactly as the Qt shell builds it (with its base).
pub fn windows_instance_name(base: &str, session: u32, profile_dir: &str) -> String {
    let hash: String = Sha256::digest(profile_dir.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    format!("{base}-{session}-{hash}")
}

/// Where instances meet.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Endpoint {
    name: String,
    #[cfg(unix)]
    dir: std::path::PathBuf,
}

pub enum Acquired {
    /// This process is the instance; serve the listener.
    Primary(Listener),
    /// Another instance runs (or is starting); forward to it.
    AlreadyRunning,
}

/// The handler for each forwarded command.
pub type Handler = Arc<dyn Fn(Command) -> Reply + Send + Sync>;

/// A serving task and the lock it serves under. Keep it for the life of the process: dropping
/// it stops serving, removes the socket this process bound (Linux) and frees the lock.
pub struct Serving {
    task: tokio::task::JoinHandle<()>,
    _guard: imp::Guard,
}

impl Drop for Serving {
    fn drop(&mut self) {
        self.task.abort();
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

/// Sends a command to the running instance. Fails with `NotFound` straight away when the
/// instance is gone (it quit after `acquire` saw it), so the caller can take over.
pub async fn forward(ep: &Endpoint, cmd: &Command) -> io::Result<Reply> {
    let deadline = tokio::time::Instant::now() + FORWARD_DEADLINE;
    let mut conn = loop {
        match ep.connect().await {
            Ok(c) => break c,
            Err(e) if e.kind() == io::ErrorKind::PermissionDenied => return Err(e),
            Err(e) => {
                if imp::gone(ep) {
                    return Err(io::Error::new(
                        io::ErrorKind::NotFound,
                        format!("the running app quit ({e})"),
                    ));
                }
                if tokio::time::Instant::now() >= deadline {
                    return Err(e);
                }
                tokio::time::sleep(Duration::from_millis(30)).await;
            }
        }
    };
    conn.write_all(cmd.to_line().as_bytes()).await?;
    conn.flush().await?;
    let mut reply = Vec::new();
    let read = async {
        let mut chunk = [0u8; MAX_REPLY_BYTES + 1];
        loop {
            let n = conn.read(&mut chunk).await?;
            if n == 0 {
                return Ok(true);
            }
            reply.extend_from_slice(&chunk[..n]);
            if let Some(end) = reply.iter().position(|b| *b == b'\n') {
                reply.truncate(end + 1);
                return Ok(false);
            }
            if reply.len() > MAX_REPLY_BYTES {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "answer too long",
                ));
            }
        }
    };
    let eof = tokio::time::timeout(FORWARD_DEADLINE, read)
        .await
        .map_err(|_| io::Error::new(io::ErrorKind::TimedOut, "no answer"))??;
    parse_reply(&reply, eof && cfg!(unix)).ok_or_else(|| {
        io::Error::new(
            io::ErrorKind::InvalidData,
            format!("unexpected answer {:?}", String::from_utf8_lossy(&reply)),
        )
    })
}

/// What `--present-if-running` found before it forwards.
enum Probe {
    Running,
    /// The mutex or socket is missing (or the socket is dead and nobody holds the lock).
    Absent,
    /// Anything else.
    Unknown,
}

/// `--present-if-running`: 0 presented, 1 nothing runs (the Windows launcher relies on this),
/// 2 something runs but did not answer, or the check itself failed.
pub async fn present_if_running(ep: &Endpoint) -> i32 {
    match imp::probe(ep).await {
        Probe::Absent => 1,
        Probe::Unknown => 2,
        Probe::Running => match forward(ep, &Command::Present).await {
            Ok(Reply::Ok) => 0,
            _ => 2,
        },
    }
}

pub use imp::{acquire, Listener};

#[cfg(unix)]
mod imp {
    use std::fs::{File, OpenOptions};
    use std::io;
    use std::os::fd::AsRawFd;
    use std::os::unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt};
    use std::path::{Path, PathBuf};
    use std::time::Duration;

    use tokio::net::{UnixListener, UnixStream};

    use super::{answer, Acquired, Endpoint, Handler, Probe, Serving};

    /// A connect that takes longer than this (a hung listener's full backlog) counts as live.
    const CONNECT: Duration = Duration::from_secs(2);

    fn uid() -> u32 {
        // SAFETY: getuid has no preconditions and cannot fail.
        unsafe { libc::getuid() }
    }

    fn denied(what: &str) -> io::Error {
        io::Error::new(io::ErrorKind::PermissionDenied, what.to_string())
    }

    impl Endpoint {
        /// The endpoint every launch of this user meets at, in the temp dir.
        pub fn for_current_user(base: &str) -> Endpoint {
            Endpoint::in_dir(&std::env::temp_dir(), base)
        }

        /// `<dir>/<base>`, or `<dir>/<base>-<uid>` when another user owns that socket or its
        /// lock (on a shared /tmp, another user's Cindro is not ours to forward to or remove).
        pub fn in_dir(dir: &Path, base: &str) -> Endpoint {
            let me = uid();
            let foreign = |p: PathBuf| std::fs::symlink_metadata(p).is_ok_and(|m| m.uid() != me);
            let name = if foreign(dir.join(base)) || foreign(dir.join(format!("{base}.lock"))) {
                format!("{base}-{me}")
            } else {
                base.to_string()
            };
            Endpoint {
                name,
                dir: dir.to_path_buf(),
            }
        }

        /// A named endpoint in the temp dir (tests use unique names).
        pub fn named(name: &str) -> Endpoint {
            Endpoint {
                name: name.into(),
                dir: std::env::temp_dir(),
            }
        }

        /// The socket path.
        pub fn path(&self) -> PathBuf {
            self.dir.join(&self.name)
        }

        /// The lock file next to the socket.
        pub fn lock_path(&self) -> PathBuf {
            self.dir.join(format!("{}.lock", self.name))
        }

        /// A raw connection to the endpoint, with no checks.
        pub async fn connect_raw(&self) -> io::Result<UnixStream> {
            UnixStream::connect(self.path()).await
        }

        /// A connection to an instance this user runs.
        pub(super) async fn connect(&self) -> io::Result<UnixStream> {
            let c = tokio::time::timeout(CONNECT, self.connect_raw())
                .await
                .map_err(|_| io::Error::new(io::ErrorKind::TimedOut, "connect timed out"))??;
            check_peer(&c)?;
            Ok(c)
        }
    }

    /// The other end must run as this user.
    fn check_peer(c: &UnixStream) -> io::Result<()> {
        if c.peer_cred()?.uid() == uid() {
            Ok(())
        } else {
            Err(denied("the single-instance socket belongs to another user"))
        }
    }

    /// Opens (or creates, 0600) the lock file; never through a link, and only if this user
    /// owns it.
    fn open_lock(path: &Path, create: bool) -> io::Result<File> {
        let f = OpenOptions::new()
            .read(true)
            .write(true)
            .create(create)
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
            .open(path)?;
        let m = f.metadata()?;
        if m.uid() != uid() || !m.is_file() {
            return Err(denied("the single-instance lock is not this user's file"));
        }
        if m.mode() & 0o777 != 0o600 {
            f.set_permissions(std::fs::Permissions::from_mode(0o600))?;
        }
        Ok(f)
    }

    /// Takes the lock if nobody holds it.
    fn try_lock(f: &File) -> io::Result<bool> {
        loop {
            // SAFETY: a valid open descriptor.
            if unsafe { libc::flock(f.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } == 0 {
                return Ok(true);
            }
            let e = io::Error::last_os_error();
            match e.raw_os_error() {
                Some(libc::EWOULDBLOCK) => return Ok(false),
                Some(libc::EINTR) => continue,
                _ => return Err(e),
            }
        }
    }

    /// Whether some process holds the endpoint's lock (it runs, or is starting).
    fn lock_held(ep: &Endpoint) -> bool {
        match open_lock(&ep.lock_path(), false) {
            // Taken and released again when `f` closes.
            Ok(f) => matches!(try_lock(&f), Ok(false)),
            Err(_) => false,
        }
    }

    enum Sock {
        Live(UnixStream),
        Dead,
    }

    /// Only ECONNREFUSED (nobody listens, or not a socket) and ENOENT mean dead.
    async fn probe_socket(path: &Path) -> io::Result<Sock> {
        match tokio::time::timeout(CONNECT, UnixStream::connect(path)).await {
            Err(_) => Err(io::Error::new(io::ErrorKind::TimedOut, "connect timed out")),
            Ok(Ok(s)) => Ok(Sock::Live(s)),
            Ok(Err(e))
                if matches!(
                    e.kind(),
                    io::ErrorKind::ConnectionRefused | io::ErrorKind::NotFound
                ) =>
            {
                Ok(Sock::Dead)
            }
            Ok(Err(e)) => Err(e),
        }
    }

    /// Removes a dead socket (or file) this user owns.
    fn remove_stale(path: &Path) -> io::Result<()> {
        match std::fs::symlink_metadata(path) {
            Ok(m) if m.uid() != uid() => Err(denied("the single-instance socket is not ours")),
            Ok(m) if m.is_dir() => Err(io::Error::new(
                io::ErrorKind::AlreadyExists,
                "a directory is where the single-instance socket goes",
            )),
            Ok(_) => match std::fs::remove_file(path) {
                Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
                r => r,
            },
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e),
        }
    }

    /// umask is per process: one bind at a time changes it.
    static UMASK: std::sync::Mutex<()> = std::sync::Mutex::new(());

    /// Binds with umask 0177, so the socket is never connectable by others, even for an
    /// instant; then makes sure it is 0600, removing it if that fails.
    fn bind_private(path: &Path) -> io::Result<(UnixListener, u64, u64)> {
        let std_listener = {
            let _one = UMASK.lock().unwrap_or_else(|e| e.into_inner());
            // SAFETY: umask has no preconditions; the old mask is restored right after.
            let old = unsafe { libc::umask(0o177) };
            let bound = std::os::unix::net::UnixListener::bind(path);
            // SAFETY: as above.
            unsafe { libc::umask(old) };
            bound?
        };
        let checked = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))
            .and_then(|()| std::fs::symlink_metadata(path))
            .and_then(|m| {
                std_listener.set_nonblocking(true)?;
                Ok(m)
            });
        let meta = match checked {
            Ok(m) => m,
            Err(e) => {
                let _ = std::fs::remove_file(path);
                return Err(e);
            }
        };
        Ok((
            UnixListener::from_std(std_listener)?,
            meta.dev(),
            meta.ino(),
        ))
    }

    /// The lock, and the socket this process bound.
    pub struct Guard {
        path: PathBuf,
        dev: u64,
        ino: u64,
        _lock: File,
    }

    impl Drop for Guard {
        fn drop(&mut self) {
            // Only our socket: a Qt instance may have removed it and listened on the same path.
            if std::fs::symlink_metadata(&self.path)
                .is_ok_and(|m| m.dev() == self.dev && m.ino() == self.ino)
            {
                let _ = std::fs::remove_file(&self.path);
            }
            // The lock goes when `_lock` closes, after the socket.
        }
    }

    pub struct Listener {
        inner: UnixListener,
        guard: Guard,
    }

    /// Becomes the instance, or finds the running one.
    pub async fn acquire(ep: &Endpoint) -> io::Result<Acquired> {
        let path = ep.path();
        for _ in 0..3 {
            let lock = open_lock(&ep.lock_path(), true)?;
            if !try_lock(&lock)? {
                return Ok(Acquired::AlreadyRunning);
            }
            match probe_socket(&path).await {
                // An instance that takes no lock (the Qt app) listens there.
                Ok(Sock::Live(s)) => {
                    check_peer(&s)?;
                    return Ok(Acquired::AlreadyRunning);
                }
                Err(e) if e.kind() == io::ErrorKind::TimedOut => {
                    return Ok(Acquired::AlreadyRunning)
                }
                Err(e) => return Err(e),
                Ok(Sock::Dead) => {}
            }
            remove_stale(&path)?;
            match bind_private(&path) {
                Ok((inner, dev, ino)) => {
                    return Ok(Acquired::Primary(Listener {
                        inner,
                        guard: Guard {
                            path,
                            dev,
                            ino,
                            _lock: lock,
                        },
                    }))
                }
                // Someone without the lock took the path meanwhile: look again.
                Err(e)
                    if matches!(e.kind(), io::ErrorKind::AddrInUse | io::ErrorKind::NotFound) => {}
                Err(e) => return Err(e),
            }
        }
        Err(io::Error::new(
            io::ErrorKind::AddrInUse,
            "another program keeps taking the single-instance socket",
        ))
    }

    impl Listener {
        /// Answers forwarded launches from this user until the returned handle is dropped.
        pub fn serve(self, handler: Handler) -> Serving {
            let Listener { inner, guard } = self;
            Serving {
                task: tokio::spawn(async move {
                    loop {
                        match inner.accept().await {
                            Ok((conn, _)) => {
                                if check_peer(&conn).is_ok() {
                                    tokio::spawn(answer(conn, handler.clone()));
                                }
                            }
                            // Out of descriptors and the like: do not spin.
                            Err(_) => tokio::time::sleep(Duration::from_millis(50)).await,
                        }
                    }
                }),
                _guard: guard,
            }
        }
    }

    pub(super) async fn probe(ep: &Endpoint) -> Probe {
        match probe_socket(&ep.path()).await {
            Ok(Sock::Live(_)) => Probe::Running,
            // A starting instance holds the lock before it binds.
            Ok(Sock::Dead) if lock_held(ep) => Probe::Running,
            Ok(Sock::Dead) => Probe::Absent,
            Err(_) => Probe::Unknown,
        }
    }

    /// After a failed connect: nobody holds the lock, so no instance is starting either.
    pub(super) fn gone(ep: &Endpoint) -> bool {
        !lock_held(ep)
    }
}

#[cfg(windows)]
mod imp {
    use std::ffi::c_void;
    use std::io;
    use std::os::windows::io::AsRawHandle;
    use std::time::Duration;

    use tokio::net::windows::named_pipe::{
        ClientOptions, NamedPipeClient, NamedPipeServer, ServerOptions,
    };
    use windows_sys::core::PWSTR;
    use windows_sys::Win32::Foundation::{
        CloseHandle, GetLastError, LocalFree, ERROR_ACCESS_DENIED, ERROR_ALREADY_EXISTS,
        ERROR_FILE_NOT_FOUND, ERROR_PIPE_BUSY, HANDLE,
    };
    use windows_sys::Win32::Security::Authorization::{
        ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW,
        SDDL_REVISION_1,
    };
    use windows_sys::Win32::Security::{
        EqualSid, GetTokenInformation, TokenUser, PSECURITY_DESCRIPTOR, PSID, SECURITY_ATTRIBUTES,
        TOKEN_QUERY, TOKEN_USER,
    };
    use windows_sys::Win32::System::Com::CoTaskMemFree;
    use windows_sys::Win32::System::Pipes::GetNamedPipeServerProcessId;
    use windows_sys::Win32::System::RemoteDesktop::ProcessIdToSessionId;
    use windows_sys::Win32::System::Threading::{
        CreateMutexW, GetCurrentProcess, GetCurrentProcessId, OpenMutexW, OpenProcess,
        OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION, SYNCHRONIZATION_SYNCHRONIZE,
    };
    use windows_sys::Win32::UI::Shell::{
        FOLDERID_LocalAppData, SHGetKnownFolderPath, KF_FLAG_DONT_VERIFY,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::AllowSetForegroundWindow;

    use super::{answer, windows_instance_name, Acquired, Endpoint, Handler, Probe, Serving};

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// A NUL-terminated wide string.
    ///
    /// SAFETY: `p` is null or points at a NUL-terminated UTF-16 string.
    unsafe fn from_wide(p: *const u16) -> String {
        if p.is_null() {
            return String::new();
        }
        let mut n = 0;
        while *p.add(n) != 0 {
            n += 1;
        }
        String::from_utf16_lossy(std::slice::from_raw_parts(p, n))
    }

    fn last_error() -> u32 {
        // SAFETY: reads the calling thread's last error.
        unsafe { GetLastError() }
    }

    fn denied(what: &str) -> io::Error {
        io::Error::new(io::ErrorKind::PermissionDenied, what.to_string())
    }

    fn session_of(pid: u32) -> io::Result<u32> {
        let mut session = 0u32;
        // SAFETY: a valid out-pointer.
        if unsafe { ProcessIdToSessionId(pid, &mut session) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(session)
    }

    /// Qt's GenericDataLocation on Windows: the known folder LocalAppData (not the
    /// environment variable), with forward slashes.
    fn local_app_data() -> Option<String> {
        let mut p: PWSTR = std::ptr::null_mut();
        // SAFETY: a valid GUID and out-pointer; the buffer is freed below either way.
        let hr = unsafe {
            SHGetKnownFolderPath(
                &FOLDERID_LocalAppData,
                KF_FLAG_DONT_VERIFY as u32,
                std::ptr::null_mut(),
                &mut p,
            )
        };
        // SAFETY: on success `p` is a NUL-terminated string.
        let path = (hr >= 0).then(|| unsafe { from_wide(p) });
        // SAFETY: CoTaskMemFree accepts null and the buffer SHGetKnownFolderPath allocated.
        unsafe { CoTaskMemFree(p as *const c_void) };
        path.map(|s| s.replace('\\', "/"))
    }

    struct Handle(HANDLE);
    // SAFETY: a kernel handle may be used and closed from any thread.
    unsafe impl Send for Handle {}
    unsafe impl Sync for Handle {}
    impl Drop for Handle {
        fn drop(&mut self) {
            // SAFETY: we own this handle.
            unsafe { CloseHandle(self.0) };
        }
    }

    /// A process's TOKEN_USER (kept in a u64 buffer for alignment).
    struct UserSid(Vec<u64>);

    impl UserSid {
        fn of(process: HANDLE) -> io::Result<UserSid> {
            let mut token: HANDLE = std::ptr::null_mut();
            // SAFETY: a process handle with query access and a valid out-pointer.
            if unsafe { OpenProcessToken(process, TOKEN_QUERY, &mut token) } == 0 {
                return Err(io::Error::last_os_error());
            }
            let token = Handle(token);
            let mut len = 0u32;
            // SAFETY: a size query with no buffer.
            unsafe { GetTokenInformation(token.0, TokenUser, std::ptr::null_mut(), 0, &mut len) };
            let mut buf = vec![0u64; (len as usize).div_ceil(8).max(1)];
            // SAFETY: the buffer holds `len` bytes.
            if unsafe {
                GetTokenInformation(token.0, TokenUser, buf.as_mut_ptr().cast(), len, &mut len)
            } == 0
            {
                return Err(io::Error::last_os_error());
            }
            Ok(UserSid(buf))
        }

        fn sid(&self) -> PSID {
            // SAFETY: GetTokenInformation wrote a TOKEN_USER at the start of the buffer.
            unsafe { (*self.0.as_ptr().cast::<TOKEN_USER>()).User.Sid }
        }
    }

    fn current_user() -> io::Result<UserSid> {
        // SAFETY: the pseudo-handle of this process needs no closing.
        UserSid::of(unsafe { GetCurrentProcess() })
    }

    /// A security descriptor that lets only the current user open the pipe.
    struct PipeSecurity(PSECURITY_DESCRIPTOR);
    // SAFETY: the descriptor is read-only after creation and freed once.
    unsafe impl Send for PipeSecurity {}
    unsafe impl Sync for PipeSecurity {}

    impl PipeSecurity {
        fn current_user() -> io::Result<PipeSecurity> {
            let user = current_user()?;
            let mut s: PWSTR = std::ptr::null_mut();
            // SAFETY: a valid SID and out-pointer; the string is freed with LocalFree.
            if unsafe { ConvertSidToStringSidW(user.sid(), &mut s) } == 0 {
                return Err(io::Error::last_os_error());
            }
            // SAFETY: a NUL-terminated string from ConvertSidToStringSidW.
            let sid = unsafe { from_wide(s) };
            // SAFETY: allocated by ConvertSidToStringSidW.
            unsafe { LocalFree(s.cast()) };
            let sddl = wide(&format!("D:P(A;;GA;;;{sid})"));
            let mut sd: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
            // SAFETY: a NUL-terminated SDDL string and a valid out-pointer.
            if unsafe {
                ConvertStringSecurityDescriptorToSecurityDescriptorW(
                    sddl.as_ptr(),
                    SDDL_REVISION_1,
                    &mut sd,
                    std::ptr::null_mut(),
                )
            } == 0
            {
                return Err(io::Error::last_os_error());
            }
            Ok(PipeSecurity(sd))
        }

        /// One pipe instance only this user may open.
        fn create(&self, pipe: &str, first: bool) -> io::Result<NamedPipeServer> {
            let mut attrs = SECURITY_ATTRIBUTES {
                nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
                lpSecurityDescriptor: self.0,
                bInheritHandle: 0,
            };
            // SAFETY: `attrs` and the descriptor it points at outlive the call.
            unsafe {
                ServerOptions::new()
                    .first_pipe_instance(first)
                    .reject_remote_clients(true)
                    .create_with_security_attributes_raw(
                        pipe,
                        (&mut attrs as *mut SECURITY_ATTRIBUTES).cast(),
                    )
            }
        }
    }

    impl Drop for PipeSecurity {
        fn drop(&mut self) {
            // SAFETY: allocated by ConvertStringSecurityDescriptorToSecurityDescriptorW.
            unsafe { LocalFree(self.0) };
        }
    }

    impl Endpoint {
        /// `<base>-<session>-<sha256(profile)>`, as the Qt shell names it.
        pub fn for_current_user(base: &str) -> Endpoint {
            // SAFETY: plain Win32 call.
            let session = session_of(unsafe { GetCurrentProcessId() }).unwrap_or(0);
            let profile = local_app_data().unwrap_or_default();
            Endpoint::named(&windows_instance_name(base, session, &profile))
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

        /// A connection to an instance this user runs in this session; it may then take the
        /// foreground (Qt does the same).
        pub(super) async fn connect(&self) -> io::Result<NamedPipeClient> {
            let c = self.connect_raw().await?;
            let pid = check_server(&c)?;
            // SAFETY: plain Win32 call.
            unsafe { AllowSetForegroundWindow(pid) };
            Ok(c)
        }
    }

    /// The pipe's server runs in this session as this user; returns its pid.
    fn check_server(conn: &NamedPipeClient) -> io::Result<u32> {
        let mut pid = 0u32;
        // SAFETY: a live pipe handle and a valid out-pointer.
        if unsafe { GetNamedPipeServerProcessId(conn.as_raw_handle() as HANDLE, &mut pid) } == 0 {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: plain Win32 call.
        if session_of(pid)? != session_of(unsafe { GetCurrentProcessId() })? {
            return Err(denied("the running app is in another session"));
        }
        // SAFETY: plain Win32 call; the handle is closed by `Handle`.
        let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
        if process.is_null() {
            return Err(io::Error::last_os_error());
        }
        let process = Handle(process);
        let (them, me) = (UserSid::of(process.0)?, current_user()?);
        // SAFETY: two valid SIDs.
        if unsafe { EqualSid(them.sid(), me.sid()) } == 0 {
            return Err(denied("the running app belongs to another user"));
        }
        Ok(pid)
    }

    /// The instance mutex, held for the life of the process.
    pub struct Guard {
        _mutex: Handle,
    }

    pub struct Listener {
        guard: Guard,
        security: PipeSecurity,
        server: NamedPipeServer,
        pipe: String,
    }

    pub async fn acquire(ep: &Endpoint) -> io::Result<Acquired> {
        let name = ep.mutex();
        // SAFETY: a NUL-terminated wide name; default security, as the Qt shell.
        let handle = unsafe { CreateMutexW(std::ptr::null(), 0, name.as_ptr()) };
        let status = last_error();
        if handle.is_null() {
            // Another instance (elevated, say) created it with a DACL we cannot open.
            if status == ERROR_ACCESS_DENIED {
                return Ok(Acquired::AlreadyRunning);
            }
            return Err(io::Error::from_raw_os_error(status as i32));
        }
        let mutex = Handle(handle);
        if status == ERROR_ALREADY_EXISTS {
            return Ok(Acquired::AlreadyRunning);
        }
        let security = PipeSecurity::current_user()?;
        let pipe = ep.pipe();
        let server = security.create(&pipe, true)?;
        Ok(Acquired::Primary(Listener {
            guard: Guard { _mutex: mutex },
            security,
            server,
            pipe,
        }))
    }

    /// A fresh pipe instance; on failure retries with backoff (up to 2 s apart), never gives up.
    async fn next_instance(security: &PipeSecurity, pipe: &str) -> NamedPipeServer {
        let mut wait = Duration::from_millis(50);
        loop {
            match security.create(pipe, false) {
                Ok(s) => return s,
                Err(_) => {
                    tokio::time::sleep(wait).await;
                    wait = (wait * 2).min(Duration::from_secs(2));
                }
            }
        }
    }

    impl Listener {
        /// Answers forwarded launches until the returned handle is dropped. The mutex stays
        /// with the handle, not the task.
        pub fn serve(self, handler: Handler) -> Serving {
            let Listener {
                guard,
                security,
                mut server,
                pipe,
            } = self;
            Serving {
                task: tokio::spawn(async move {
                    loop {
                        match server.connect().await {
                            Ok(()) => {
                                let next = next_instance(&security, &pipe).await;
                                let conn = std::mem::replace(&mut server, next);
                                tokio::spawn(answer(conn, handler.clone()));
                            }
                            Err(_) => {
                                // A client that left before it was accepted, or a broken
                                // instance: replace it (the old one closes, disconnecting it),
                                // then back off so a failing pipe cannot spin.
                                server = next_instance(&security, &pipe).await;
                                tokio::task::yield_now().await;
                                tokio::time::sleep(Duration::from_millis(50)).await;
                            }
                        }
                    }
                }),
                _guard: guard,
            }
        }
    }

    fn open_mutex(ep: &Endpoint) -> Result<(), u32> {
        let name = ep.mutex();
        // SAFETY: a NUL-terminated wide name.
        let h = unsafe { OpenMutexW(SYNCHRONIZATION_SYNCHRONIZE, 0, name.as_ptr()) };
        if h.is_null() {
            return Err(last_error());
        }
        drop(Handle(h));
        Ok(())
    }

    pub(super) async fn probe(ep: &Endpoint) -> Probe {
        match open_mutex(ep) {
            Ok(()) => Probe::Running,
            Err(ERROR_FILE_NOT_FOUND) => Probe::Absent,
            Err(_) => Probe::Unknown,
        }
    }

    /// After a failed connect: the mutex is gone, so the instance quit.
    pub(super) fn gone(ep: &Endpoint) -> bool {
        open_mutex(ep) == Err(ERROR_FILE_NOT_FOUND)
    }
}
