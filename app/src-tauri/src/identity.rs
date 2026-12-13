//! The app's device identity (ARCHITECTURE §3 `identity`): an Ed25519 seed that never
//! leaves Rust. On desktop it lives in the OS keychain (`KeychainStore`); tests use
//! `MemoryStore`. `device_id` and the server `fp` are both `sha256(pubkey)[0:16]` in hex.

use std::fmt;
use std::sync::Mutex;

use base64::Engine;
use ed25519_dalek::{Signer, SigningKey};
use sha2::{Digest, Sha256};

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
        Self {
            key: SigningKey::from_bytes(&seed),
        }
    }

    /// A fresh random identity.
    pub fn generate() -> Self {
        Self::from_seed(random_seed())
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

    fn seed(&self) -> [u8; 32] {
        self.key.to_bytes()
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

fn random_seed() -> [u8; 32] {
    let mut seed = [0u8; 32];
    getrandom::fill(&mut seed).expect("the OS random source is available");
    seed
}

/// Where the seed is kept.
pub trait SeedStore {
    fn load(&self) -> Result<Option<[u8; 32]>, String>;
    fn save(&self, seed: &[u8; 32]) -> Result<(), String>;
}

/// The stored identity, or a new one saved first.
pub fn load_or_create(store: &dyn SeedStore) -> Result<Identity, String> {
    if let Some(seed) = store.load()? {
        return Ok(Identity::from_seed(seed));
    }
    let id = Identity::generate();
    store.save(&id.seed())?;
    Ok(id)
}

/// In-memory seed storage, for tests.
#[derive(Default)]
pub struct MemoryStore(Mutex<Option<[u8; 32]>>);

impl SeedStore for MemoryStore {
    fn load(&self) -> Result<Option<[u8; 32]>, String> {
        Ok(*self.0.lock().map_err(|e| e.to_string())?)
    }
    fn save(&self, seed: &[u8; 32]) -> Result<(), String> {
        *self.0.lock().map_err(|e| e.to_string())? = Some(*seed);
        Ok(())
    }
}

/// The OS keychain (Secret Service on Linux, Credential Manager on Windows).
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
            .map(|entry| Self { entry })
            .map_err(|e| format!("the keychain is not available: {e}"))
    }
}

#[cfg(any(target_os = "linux", target_os = "windows"))]
impl SeedStore for KeychainStore {
    fn load(&self) -> Result<Option<[u8; 32]>, String> {
        match self.entry.get_secret() {
            Ok(bytes) => bytes
                .try_into()
                .map(Some)
                .map_err(|_| "the stored device identity is damaged".to_string()),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(format!("could not read the keychain: {e}")),
        }
    }
    fn save(&self, seed: &[u8; 32]) -> Result<(), String> {
        self.entry
            .set_secret(seed)
            .map_err(|e| format!("could not write the keychain: {e}"))
    }
}
