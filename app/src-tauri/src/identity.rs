//! The app's device identity (ARCHITECTURE §3 `identity`): an Ed25519 seed that never
//! leaves Rust. On desktop it lives in the OS keychain (`KeychainStore`); tests use
//! `MemoryStore`. `device_id` and the server `fp` are both `sha256(pubkey)[0:16]` in hex.
//!
//! The app's only entry point is [`load_or_migrate`]: it adopts the Qt desktop app's
//! `client_identity.key` (copied, never moved) so both apps are the same device to Core and
//! never kick each other off as "the same machine came online as another OS".
//!
//! Keychain calls block (D-Bus on Linux, CredRead on Windows): callers must not run them on
//! the async runtime; use `tokio::task::spawn_blocking` (the Tauri device commands do).

use std::fmt;
use std::path::Path;
use std::sync::Mutex;

use base64::Engine;
use ed25519_dalek::{Signer, SigningKey};
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

/// A 32-byte seed, wiped when dropped.
pub type Seed = Zeroizing<[u8; 32]>;

/// The Qt desktop app's key file in Core's config dir (desktop/src/RemoteServer.h).
pub const QT_KEY_FILE: &str = "client_identity.key";

/// `sha256(public key)`, first 8 bytes, as 16 hex chars.
pub fn fingerprint_for(public_key: &[u8]) -> String {
    Sha256::digest(public_key)[..8]
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

pub struct Identity {
    key: SigningKey,
}

impl Identity {
    pub fn from_seed(seed: [u8; 32]) -> Self {
        let seed = Zeroizing::new(seed);
        Self {
            key: SigningKey::from_bytes(&seed),
        }
    }

    /// A fresh random identity.
    pub fn generate() -> Self {
        Self::from_seed(*random_seed())
    }

    pub fn public_key(&self) -> [u8; 32] {
        self.key.verifying_key().to_bytes()
    }

    pub fn public_b64(&self) -> String {
        base64::engine::general_purpose::STANDARD.encode(self.public_key())
    }

    pub fn device_id(&self) -> String {
        fingerprint_for(&self.public_key())
    }

    pub fn sign(&self, message: &[u8]) -> [u8; 64] {
        self.key.sign(message).to_bytes()
    }

    fn seed(&self) -> Seed {
        Zeroizing::new(self.key.to_bytes())
    }
}

impl fmt::Debug for Identity {
    /// Never prints the seed.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Identity")
            .field("device_id", &self.device_id())
            .finish_non_exhaustive()
    }
}

fn random_seed() -> Seed {
    let mut seed = Zeroizing::new([0u8; 32]);
    getrandom::fill(seed.as_mut()).expect("the OS random source is available");
    seed
}

/// Where the seed is kept.
pub trait SeedStore {
    fn load(&self) -> Result<Option<Seed>, String>;
    fn save(&self, seed: &[u8; 32]) -> Result<(), String>;
}

/// Saves `seed` and reads it back, so a keychain that drops writes is caught now.
fn save_verified(store: &dyn SeedStore, seed: &[u8; 32]) -> Result<(), String> {
    store.save(seed)?;
    match store.load()? {
        Some(back) if *back == *seed => Ok(()),
        _ => Err("the keychain did not keep this device's key".into()),
    }
}

/// The stored identity, or a new one saved first. The app uses [`load_or_migrate`].
pub fn load_or_create(store: &dyn SeedStore) -> Result<Identity, String> {
    load_or_migrate(store, None)
}

/// Reads the Qt app's `client_identity.key`: base64 of a 32-byte seed. `Ok(None)` when absent.
fn read_qt_key(cfg_dir: &Path) -> Result<Option<Seed>, String> {
    let path = cfg_dir.join(QT_KEY_FILE);
    let text = match std::fs::read_to_string(&path) {
        Ok(t) => Zeroizing::new(t),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("could not read {}: {e}", path.display())),
    };
    let damaged = || format!("{} is damaged; re-pair this computer", path.display());
    let bytes = Zeroizing::new(
        base64::engine::general_purpose::STANDARD
            .decode(text.trim())
            .map_err(|_| damaged())?,
    );
    let seed: [u8; 32] = bytes.as_slice().try_into().map_err(|_| damaged())?;
    Ok(Some(Zeroizing::new(seed)))
}

/// The app's identity:
/// 1. the seed in the keychain, if there is one;
/// 2. else the Qt app's `<cfg_dir>/client_identity.key`, COPIED into the keychain and read
///    back to verify (the file is never moved or deleted: the Qt app may still run);
/// 3. else a new seed, saved to the keychain only.
///
/// A damaged key file is an error, never a reason to make a new key (that would orphan the
/// pairing). Blocking: see the module docs.
pub fn load_or_migrate(store: &dyn SeedStore, cfg_dir: Option<&Path>) -> Result<Identity, String> {
    if let Some(seed) = store.load()? {
        return Ok(Identity::from_seed(*seed));
    }
    if let Some(seed) = cfg_dir.map(read_qt_key).transpose()?.flatten() {
        save_verified(store, &seed)?;
        return Ok(Identity::from_seed(*seed));
    }
    let id = Identity::generate();
    save_verified(store, &id.seed())?;
    Ok(id)
}

/// In-memory seed storage, for tests.
#[derive(Default)]
pub struct MemoryStore(Mutex<Option<Seed>>);

impl SeedStore for MemoryStore {
    fn load(&self) -> Result<Option<Seed>, String> {
        Ok(self.0.lock().map_err(|e| e.to_string())?.clone())
    }
    fn save(&self, seed: &[u8; 32]) -> Result<(), String> {
        *self.0.lock().map_err(|e| e.to_string())? = Some(Zeroizing::new(*seed));
        Ok(())
    }
}

// ---- machine id and kind (what the hello says about this computer) ----

/// The first non-empty file of `paths`, its first 32 bytes trimmed (QSysInfo reads 32).
pub fn machine_id_from(paths: &[&Path]) -> Option<String> {
    paths.iter().find_map(|p| {
        let bytes = std::fs::read(p).ok()?;
        let id = String::from_utf8_lossy(&bytes[..bytes.len().min(32)])
            .trim()
            .to_string();
        (!id.is_empty()).then_some(id)
    })
}

/// `MachineGuid` from `reg query HKLM\SOFTWARE\Microsoft\Cryptography /v MachineGuid`.
pub fn parse_machine_guid(reg_output: &str) -> Option<String> {
    reg_output.lines().find_map(|line| {
        let mut parts = line.split_whitespace();
        (parts.next()? == "MachineGuid" && parts.next()? == "REG_SZ")
            .then(|| parts.next().map(str::to_string))
            .flatten()
    })
}

/// This computer's id, as the Qt app sends it (`QSysInfo::machineUniqueId`), so a dual-boot
/// machine is one machine to Core (E04.09).
/// - Linux: Qt reads `/var/lib/dbus/machine-id`, then `/usr/local/var/lib/dbus/machine-id`
///   (its first 32 bytes). `/etc/machine-id` is a last resort where Qt would send nothing.
/// - Windows: `HKLM\SOFTWARE\Microsoft\Cryptography\MachineGuid` from the 64-bit registry
///   view, as stored (Qt reads it with KEY_WOW64_64KEY).
pub fn machine_id() -> Option<String> {
    #[cfg(target_os = "linux")]
    {
        machine_id_from(&[
            Path::new("/var/lib/dbus/machine-id"),
            Path::new("/usr/local/var/lib/dbus/machine-id"),
            Path::new("/etc/machine-id"),
        ])
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let out = std::process::Command::new("reg")
            .args([
                "query",
                r"HKLM\SOFTWARE\Microsoft\Cryptography",
                "/v",
                "MachineGuid",
                "/reg:64",
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .ok()?;
        parse_machine_guid(&String::from_utf8_lossy(&out.stdout))
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        None
    }
}

/// Whether `power_supply` (sysfs `/sys/class/power_supply`) lists a system battery. Peripheral
/// batteries (`scope` = `Device`, e.g. a mouse) do not count. `None` when it cannot be read.
pub fn has_battery_in(power_supply: &Path) -> Option<bool> {
    let entries = std::fs::read_dir(power_supply).ok()?;
    let read = |p: &Path, f: &str| {
        std::fs::read_to_string(p.join(f))
            .map(|s| s.trim().to_string())
            .unwrap_or_default()
    };
    Some(entries.flatten().any(|e| {
        let p = e.path();
        read(&p, "type") == "Battery" && read(&p, "scope") != "Device"
    }))
}

/// The hello `kind` for a desktop: `laptop` or `pc` (FEATURES; Core sends `judge.request`
/// only to those). A system battery means a laptop and none means a pc. When that is unknown
/// (Windows, where the app does not query power yet), it is what the Qt app always said:
/// `pc` on Windows, `laptop` elsewhere.
pub fn kind_for(has_battery: Option<bool>, windows: bool) -> &'static str {
    match (has_battery, windows) {
        (Some(true), _) => "laptop",
        (Some(false), _) => "pc",
        (None, true) => "pc",
        (None, false) => "laptop",
    }
}

/// This computer's hello `kind` (see [`kind_for`]).
pub fn desktop_kind() -> &'static str {
    #[cfg(target_os = "linux")]
    let battery = has_battery_in(Path::new("/sys/class/power_supply"));
    #[cfg(not(target_os = "linux"))]
    let battery = None;
    kind_for(battery, cfg!(windows))
}

/// The OS keychain (Secret Service on Linux, Credential Manager on Windows).
///
/// Windows: keyring 3 always writes with `CRED_PERSIST_ENTERPRISE`, so the credential roams
/// with a roaming profile. It has no option for `CRED_PERSIST_LOCAL_MACHINE`; changing that
/// would mean a fork or our own CredWriteW, which is not done here.
///
/// Every call blocks: see the module docs.
#[cfg(any(target_os = "linux", target_os = "windows"))]
pub struct KeychainStore {
    entry: keyring::Entry,
}

#[cfg(any(target_os = "linux", target_os = "windows"))]
impl KeychainStore {
    pub const SERVICE: &'static str = "com.cindro.app";
    pub const ACCOUNT: &'static str = "device-identity";

    pub fn new() -> Result<Self, String> {
        keyring::Entry::new(Self::SERVICE, Self::ACCOUNT)
            .map(Self::from_entry)
            .map_err(|e| keychain_error("open", &e))
    }

    /// A store over a given entry (tests use keyring's mock credential).
    pub fn from_entry(entry: keyring::Entry) -> Self {
        Self { entry }
    }
}

/// Plain words for a keychain failure, with the detail after them.
#[cfg(any(target_os = "linux", target_os = "windows"))]
fn keychain_error(doing: &str, e: &keyring::Error) -> String {
    let words = match e {
        keyring::Error::NoStorageAccess(_) => {
            "The keychain is locked or refused access. Unlock it and try again."
        }
        keyring::Error::PlatformFailure(_) if cfg!(windows) => {
            "Windows Credential Manager is not available."
        }
        keyring::Error::PlatformFailure(_) => {
            "No keychain is running. Cindro keeps this device's key in the Secret Service: \
             start GNOME Keyring or KWallet (or sign in to a desktop session), then try again."
        }
        _ => "Could not use the keychain.",
    };
    format!("{words} (keychain {doing}: {e})")
}

#[cfg(any(target_os = "linux", target_os = "windows"))]
impl SeedStore for KeychainStore {
    fn load(&self) -> Result<Option<Seed>, String> {
        match self.entry.get_secret() {
            Ok(bytes) => {
                let bytes = Zeroizing::new(bytes);
                <[u8; 32]>::try_from(bytes.as_slice())
                    .map(|s| Some(Zeroizing::new(s)))
                    .map_err(|_| "the stored device identity is damaged".to_string())
            }
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(keychain_error("read", &e)),
        }
    }
    fn save(&self, seed: &[u8; 32]) -> Result<(), String> {
        self.entry
            .set_secret(seed)
            .map_err(|e| keychain_error("write", &e))
    }
}

/// The app's identity on this desktop: the keychain, migrating the Qt app's key from Core's
/// config dir. Blocking: run it with `spawn_blocking`.
#[cfg(any(target_os = "linux", target_os = "windows"))]
pub fn load_app_identity() -> Result<Identity, String> {
    let vars: std::collections::HashMap<String, String> = std::env::vars().collect();
    let cfg = crate::config::config_dir(&vars, cfg!(windows));
    load_or_migrate(&KeychainStore::new()?, cfg.as_deref())
}
