// Loaded only by the copy of the bridge inside a daemon-provisioned desktop.
// Each session keeps its own authenticated engine and policy attribution; all
// pairings here belong to the same bot desktop and trust domain.
const managedSockets = new Map();
let synchronizing = false;

async function pairedProfile() {
  if (chrome.runtime.getManifest().name !== "Cindro Paired Chrome") return null;
  const { profileId } = await chrome.storage.local.get("profileId");
  return /^[a-f0-9-]{36}$/.test(profileId || "") ? profileId : null;
}

function openManagedSocket(port, token, profileId) {
  const sock = new WebSocket(`ws://127.0.0.1:${port}/ws/extension`, ["cindro-browser-v1", `token.${token}`]);
  managedSockets.set(port, { token, sock });
  sock.onopen = () => {
    setBadge(true);
    sock.send(JSON.stringify({
      event: "hello",
      params: {
        extVersion: chrome.runtime.getManifest().version, userAgent: navigator.userAgent,
        visual: CINDRO_VISUAL_VERSION, pageTools: 1, profileId, ...(profileId ? { pairedSecurity: 1 } : {}),
      },
    }));
  };
  sock.onmessage = (event) => onCommand(sock, event.data);
  sock.onclose = () => {
    if (profileId) HANDLERS["control.user"]({ held: true }).catch(() => {});
    else cancelSocketCommands(sock).catch(() => {});
    if (managedSockets.get(port)?.sock === sock) managedSockets.delete(port);
    setBadge([...managedSockets.values()].some(({ sock }) => sock.readyState === WebSocket.OPEN));
  };
}

async function refreshManagedSockets() {
  if (synchronizing) return;
  synchronizing = true;
  try {
    const profileId = await pairedProfile();
    if (!profileId && chrome.runtime.getManifest().name === "Cindro Paired Chrome") return;
    const url = chrome.runtime.getURL("sessions.json");
    const response = await fetch(url, { cache: "no-store" });
    if (!response.ok) return;
    const rows = await response.json();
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

chrome.runtime.onStartup.addListener(refreshManagedSockets);
chrome.runtime.onInstalled.addListener(refreshManagedSockets);
if (chrome.runtime.getManifest().name === "Cindro Paired Chrome") {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.profileId) refreshManagedSockets();
  });
}
chrome.alarms.create("managed-browser-reconnect", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "managed-browser-reconnect") refreshManagedSockets();
});
setInterval(refreshManagedSockets, 1500);
refreshManagedSockets();
