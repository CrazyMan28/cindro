//! L03: a card's pop-out window (N.widget-popout). The page asks for a card by its chat and card
//! ids; Rust checks the ids, cleans the title and opens (or focuses) a small frameless window
//! that stays on top, pointing only at the app's own `/popout/<chat>/<card>` page. The window's
//! capability (`capabilities/popout.json`) grants just what a card needs: the link, and close.

use tauri::{AppHandle, Runtime};

/// The longest chat and card ids a pop-out takes (Core's ids are far shorter).
const MAX_SID: usize = 64;
const MAX_CARD: usize = 96;
/// The longest window title, in characters.
const MAX_TITLE: usize = 100;

/// Where a card's pop-out window points, and what it is called.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PopoutTarget {
    /// The window's label: `popout-` and a hash of the ids, the same for the same card.
    pub label: String,
    /// The app page, relative: `popout/<chat>/<card>`, the card id's colons encoded.
    pub path: String,
    /// The window title: no control characters, at most 100 characters, "Cindro" if empty.
    pub title: String,
}

fn id_ok(id: &str, max: usize, colon: bool) -> bool {
    !id.is_empty()
        && id.len() <= max
        && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || (colon && c == ':'))
}

/// FNV-1a, 64 bit: a stable label without a hashing crate.
fn fnv(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf2_9ce4_8422_2325_u64, |h, b| (h ^ u64::from(*b)).wrapping_mul(0x0000_0100_0000_01b3))
}

/// Checks the ids and builds the window's label, page and title.
pub fn popout_target(session_id: &str, card_id: &str, title: &str) -> Result<PopoutTarget, String> {
    if !id_ok(session_id, MAX_SID, false) {
        return Err("bad chat id".into());
    }
    if !id_ok(card_id, MAX_CARD, true) {
        return Err("bad card id".into());
    }
    let mut key = Vec::with_capacity(session_id.len() + card_id.len() + 1);
    key.extend_from_slice(session_id.as_bytes());
    key.push(0);
    key.extend_from_slice(card_id.as_bytes());
    let label = format!("popout-{:016x}", fnv(&key));
    let path = format!("popout/{session_id}/{}", card_id.replace(':', "%3A"));
    let spaced: String = title.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    let words: Vec<&str> = spaced.split_whitespace().collect();
    let mut clean: String = words.join(" ").chars().take(MAX_TITLE).collect();
    clean = clean.trim_end().to_string();
    if clean.is_empty() {
        clean = "Cindro".into();
    }
    Ok(PopoutTarget { label, path, title: clean })
}

/// Opens the card's window, or brings it forward if it's open. Desktop only.
#[tauri::command]
pub fn popout_open<R: Runtime>(app: AppHandle<R>, session_id: String, card_id: String, title: String) -> Result<(), String> {
    let target = popout_target(&session_id, &card_id, &title)?;
    open(&app, &target)
}

#[cfg(desktop)]
fn open<R: Runtime>(app: &AppHandle<R>, t: &PopoutTarget) -> Result<(), String> {
    use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
    if let Some(w) = app.get_webview_window(&t.label) {
        let _ = w.unminimize();
        return w.set_focus().map_err(|e| e.to_string());
    }
    WebviewWindowBuilder::new(app, &t.label, WebviewUrl::App(t.path.clone().into()))
        .title(&t.title)
        .inner_size(380.0, 460.0)
        .min_inner_size(240.0, 160.0)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(false)
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[cfg(not(desktop))]
fn open<R: Runtime>(_app: &AppHandle<R>, _t: &PopoutTarget) -> Result<(), String> {
    Err("pop-out windows are desktop only".into())
}
