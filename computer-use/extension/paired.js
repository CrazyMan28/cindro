const button = document.querySelector("#pair");
const status = document.querySelector("#status");

async function refresh() {
  const { profileId } = await chrome.storage.local.get("profileId");
  button.disabled = Boolean(profileId);
  status.textContent = profileId ? "This profile is selected for Cindro lending." : "";
}

button.addEventListener("click", async () => {
  button.disabled = true;
  await chrome.storage.local.set({ profileId: crypto.randomUUID() });
  await refresh();
});
refresh();
