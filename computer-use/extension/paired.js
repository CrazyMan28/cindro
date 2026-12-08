const pair = document.querySelector("#pair");
const unpair = document.querySelector("#unpair");
const dot = document.querySelector("#dot");
const headline = document.querySelector("#headline");
const detail = document.querySelector("#detail");

const STATES = {
  not_connected: ["", "Not connected",
    "Connect this Chrome profile so Cindro can ask to use it. Nothing is shared until you approve it on this computer."],
  waiting: ["wait", "Waiting for Cindro",
    "Open Cindro on this computer and turn on Chrome sharing. This page updates automatically."],
  connected: ["ok", "Connected",
    "Cindro can ask to use this profile. Every session still needs your approval on this computer."],
  rejected: ["bad", "Rejected",
    "Another Chrome profile is connected to Cindro. Click Reset profile in Cindro's Chrome card, then try again."],
  update_needed: ["bad", "Update needed",
    "Cindro was updated. Reload this extension at chrome://extensions if it does not reconnect in a few seconds."],
};

async function refresh() {
  let status;
  try {
    status = await chrome.runtime.sendMessage({ type: "paired-status" });
  } catch (_) {
    status = null;
  }
  const { profileId } = await chrome.storage.local.get("profileId");
  const state = STATES[status?.state] ? status.state : (profileId ? "waiting" : "not_connected");
  const [tone, title, text] = STATES[state];
  dot.className = tone;
  const label = profileId ? ` as profile ${profileId.slice(0, 8)}` : "";
  headline.textContent = state === "connected" ? `${title}${label}` : title;
  detail.textContent = text;
  pair.hidden = Boolean(profileId);
  unpair.hidden = !profileId;
}

pair.addEventListener("click", async () => {
  pair.disabled = true;
  await chrome.storage.local.set({ profileId: crypto.randomUUID() });
  pair.disabled = false;
  await refresh();
});

unpair.addEventListener("click", async () => {
  unpair.disabled = true;
  await chrome.storage.local.remove("profileId");
  unpair.disabled = false;
  await refresh();
});

refresh();
setInterval(refresh, 1000);
