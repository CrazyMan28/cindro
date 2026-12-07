// Loaded only by the copy of the bridge inside a daemon-provisioned desktop
// (Cindro — AI Browser) or a paired Windows Chrome profile (Cindro — Personal
// Browser). Each session keeps its own authenticated engine and policy
// attribution; all pairings here belong to the same trust domain.
const managedSockets = new Map();
let synchronizing = false;
// Close codes the paired provider sends with a reason (browser_bridge.py).
const CLOSE_REJECTED = 4401;
const CLOSE_VERSION = 4426;
const UPDATE_RELOAD_WINDOW_MS = 10 * 60 * 1000;

async function pairedProfile() {
  if (!pairedChrome) return null;
  const { profileId } = await chrome.storage.local.get("profileId");
  return /^[a-f0-9-]{36}$/.test(profileId || "") ? profileId : null;
}

function anyAccepted() {
  return [...managedSockets.values()].some(({ sock, accepted }) => accepted && sock.readyState === WebSocket.OPEN);
}

async function recordPairedClose(code, reason) {
  if (!pairedChrome) return;
  await chrome.storage.session.set({ pairedClose: { code, reason: String(reason || ""), at: Date.now() } }).catch(() => {});
}

// The provider stages new extension files on disk after a Cindro upgrade and
// refuses older code with 4426. Reloading an unpacked extension re-reads it
// from disk; try once per running version so a stale copy cannot loop.
async function reloadForUpdate() {
  const version = chrome.runtime.getManifest().version;
  const { updateReload } = await chrome.storage.local.get("updateReload");
  if (updateReload?.from === version && Date.now() - updateReload.at < UPDATE_RELOAD_WINDOW_MS) return false;
  await chrome.storage.local.set({ updateReload: { from: version, at: Date.now() } });
  chrome.runtime.reload();
  return true;
}

function openManagedSocket(port, token, profileId) {
  const sock = new WebSocket(`ws://127.0.0.1:${port}/ws/extension`, ["cindro-browser-v1", `token.${token}`]);
  const entry = { token, sock, accepted: false };
  managedSockets.set(port, entry);
  sock.onopen = () => {
    sock.send(JSON.stringify({
      event: "hello",
      params: {
        extVersion: chrome.runtime.getManifest().version, userAgent: navigator.userAgent,
        visual: CINDRO_VISUAL_VERSION, pageTools: 1, browserIdentity: BROWSER_IDENTITY,
        profileId, ...(profileId ? { pairedSecurity: 1 } : {}),
      },
    }));
  };
  sock.onmessage = (event) => {
    // The provider sends its first command only after accepting the hello.
    if (!entry.accepted) {
      entry.accepted = true;
      setBadge(true);
      if (pairedChrome) chrome.storage.session.remove("pairedClose").catch(() => {});
    }
    onCommand(sock, event.data);
  };
  sock.onclose = (event) => {
    if (profileId) HANDLERS["control.user"]({ held: true }).catch(() => {});
    else cancelSocketCommands(sock).catch(() => {});
    if (managedSockets.get(port)?.sock === sock) managedSockets.delete(port);
    setBadge(anyAccepted());
    if (pairedChrome && [CLOSE_REJECTED, CLOSE_VERSION].includes(event.code)) {
      recordPairedClose(event.code, event.reason);
      if (event.code === CLOSE_VERSION) reloadForUpdate().catch(() => {});
    }
  };
}

function closeManagedSockets() {
  for (const [port, { sock }] of managedSockets) {
    managedSockets.delete(port);
    sock.close();
  }
  setBadge(false);
}

async function readSessions() {
  const response = await fetch(chrome.runtime.getURL("sessions.json"), { cache: "no-store" });
  if (!response.ok) return null;
  const rows = await response.json();
  return Array.isArray(rows) ? rows : null;
}

async function refreshManagedSockets() {
  if (synchronizing) return;
  synchronizing = true;
  try {
    const profileId = await pairedProfile();
    if (!profileId && pairedChrome) {
      closeManagedSockets();
      return;
    }
    const rows = await readSessions();
    if (!rows) return;
    const expected = new Map(rows.filter(({ port, token }) =>
      Number.isInteger(port) && port > 0 && port < 65536 && /^[a-f0-9]+$/.test(token)
    ).map(({ port, token }) => [port, token]));
    for (const [port, { token, sock }] of managedSockets) {
      if (expected.get(port) === token) continue;
      managedSockets.delete(port);
      sock.close();
    }
    for (const [port, token] of expected) {
      if (!managedSockets.has(port)) openManagedSocket(port, token, profileId);
    }
  } catch (_) {
    // The daemon may be starting or ending the desktop; retry on the next tick.
  } finally {
    synchronizing = false;
  }
}

// Live state for the paired popup (paired.js).
async function pairedStatus() {
  const profileId = await pairedProfile();
  const { pairedClose } = await chrome.storage.session.get("pairedClose").catch(() => ({}));
  let staged = null;
  try {
    staged = await readSessions();
  } catch (_) {
    staged = null;
  }
  const stagedVersion = staged?.find(row => typeof row?.version === "string")?.version || "";
  const version = chrome.runtime.getManifest().version;
  let state;
  if (!profileId) state = "not_connected";
  else if (anyAccepted()) state = "connected";
  else if (pairedClose?.code === CLOSE_VERSION || (stagedVersion && stagedVersion !== version)) state = "update_needed";
  else if (pairedClose?.code === CLOSE_REJECTED && pairedClose.reason === "profile_mismatch" &&
           Date.now() - pairedClose.at < 15000) state = "rejected";
  else state = "waiting";
  return { state, profileId, version, stagedVersion, cindroRunning: Boolean(staged?.length) };
}

chrome.runtime.onStartup.addListener(refreshManagedSockets);
chrome.runtime.onInstalled.addListener(refreshManagedSockets);
if (pairedChrome) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.profileId) {
      chrome.storage.session.remove("pairedClose").catch(() => {});
      closeManagedSockets();
      refreshManagedSockets();
    }
  });
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || message?.type !== "paired-status") return false;
    pairedStatus().then(sendResponse, () => sendResponse({ state: "waiting" }));
    return true;
  });
}
chrome.alarms.create("managed-browser-reconnect", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "managed-browser-reconnect") refreshManagedSockets();
});
setInterval(refreshManagedSockets, 1500);
refreshManagedSockets();
