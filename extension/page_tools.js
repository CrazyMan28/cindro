// Shared browser operations used by the standalone bridge and side panel.
const openDialogs = new Map();
const dialogObservers = new Set();
const dialogSetup = new Map();

function webOrigin(url) {
  try {
    const parsed = new URL(url);
    return ["http:", "https:"].includes(parsed.protocol) ? parsed.origin : "";
  } catch (_) {
    return "";
  }
}

function waitForLoad(tabId, timeoutMs = 25000) {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (error) => { if (!done) { done = true; cleanup(); error ? reject(error) : resolve(); } };
    const complete = tab => finish(tab?.url?.startsWith("chrome-error://") ? new Error("The browser failed to load the page") : null);
    const listener = (id, info, tab) => { if (id === tabId && info.status === "complete") complete(tab); };
    const removed = (id) => { if (id === tabId) finish(new Error("The tab closed while loading")); };
    const cleanup = () => {
      chrome.tabs.onUpdated.removeListener(listener);
      chrome.tabs.onRemoved.removeListener(removed);
      clearTimeout(timer);
    };
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.onRemoved.addListener(removed);
    const timer = setTimeout(() => finish(new Error("The page did not finish loading before the timeout")), timeoutMs);
    chrome.tabs.get(tabId).then(tab => { if (tab.status === "complete") complete(tab); }).catch(finish);
  });
}

function pageToolEvent(tabId, method, params) {
  if (method === "Page.javascriptDialogOpening") {
    openDialogs.set(tabId, {
      id: crypto.randomUUID(), url: params.url, type: params.type,
      message: String(params.message || "").slice(0, 1000),
    });
  } else if (method === "Page.javascriptDialogClosed") {
    openDialogs.delete(tabId);
  }
}

function resetPageTools(tabId) {
  openDialogs.delete(tabId);
  dialogObservers.delete(tabId);
  dialogSetup.delete(tabId);
}

function currentDialog(tab, scoped) {
  const dialog = openDialogs.get(tab.id);
  // A cross-origin frame can raise a dialog without changing the tab URL.
  if (dialog && scoped && webOrigin(dialog.url) !== webOrigin(tab.url))
    throw new Error("The dialog did not originate from the authorized tab origin");
  return dialog;
}

async function observeDialogs(tabId) {
  if (dialogObservers.has(tabId)) return;
  if (!dialogSetup.has(tabId)) {
    const setup = cdp(tabId, "Page.enable").then(() => {
      if (dialogSetup.get(tabId) !== setup) throw new Error("Dialog observer disconnected during setup");
      dialogObservers.add(tabId);
    }).finally(() => {
      if (dialogSetup.get(tabId) === setup) dialogSetup.delete(tabId);
    });
    dialogSetup.set(tabId, setup);
  }
  await dialogSetup.get(tabId);
}

async function dialogTarget(tab, tool, args) {
  const dialog = currentDialog(tab, true);
  if ((tool === "browser_dialog_respond" || tool === "dialogs.respond") &&
      (!dialog || dialog.id !== (args.dialog_id || args.dialogId)))
    throw new Error("The requested dialog has closed or changed; check the tab again");
  return { kind: "dialog", tag: "dialog", type: dialog?.type || "", label: "",
    document_id: String(tab.id), target_id: dialog?.id || "", unknown: !dialog };
}

async function confirmPageTarget(p, tabId) {
  if (p.__command?.canceled) throw new Error("Computer operation canceled");
  const tab = await targetTab(p);
  if (tab.id !== tabId) throw new Error("The selected tab changed; inspect the desired tab again");
  if (p.__command?.validate) await p.__command.validate();
  if (p.__command?.canceled) throw new Error("Computer operation canceled");
}

async function historyEntry(tab, direction, scoped) {
  const history = await cdp(tab.id, "Page.getNavigationHistory");
  const index = history.currentIndex + (direction === "back" ? -1 : 1);
  const entry = history.entries[index];
  if (entry && scoped && (!webOrigin(tab.url) || webOrigin(entry.url) !== webOrigin(tab.url)))
    throw new Error("The adjacent history entry has a different origin; navigate to its exact authorized URL instead");
  return entry;
}

function windowInfo(window) {
  return { id: window.id, focused: window.focused, state: window.state, type: window.type,
    bounds: { left: window.left, top: window.top, width: window.width, height: window.height },
    tab_ids: (window.tabs || []).map(tab => tab.id) };
}

function ordinaryBrowserWindow(window) {
  return !window.incognito && window.type === "normal";
}

function samplePageState(state, selector, origin) {
  if (location.origin !== origin) throw new Error("The inspected document changed origin");
  const ready_state = document.readyState;
  const nodes = document.querySelectorAll(selector);
  // A selector that matches more elements would make a polling query expensive.
  if (nodes.length > 500) throw new Error("The selector matches too many elements; use a more specific selector");
  const visible = [...nodes].some(node => {
    const bounds = node.getBoundingClientRect();
    return bounds.width > 0 && bounds.height > 0 && node.checkVisibility({ opacityProperty: true,
      visibilityProperty: true, contentVisibilityAuto: true });
  });
  return { matched: state === "visible" ? visible : !visible, ready_state };
}

const PAGE_TOOL_HANDLERS = {
  async "windows.list"() {
    const windows = await chrome.windows.getAll({ populate: true, windowTypes: ["normal"] });
    return windows.filter(ordinaryBrowserWindow).map(windowInfo);
  },

  async "windows.create"(p) {
    const url = new URL(p.url || "about:blank");
    if (!(url.href === "about:blank" || (webOrigin(url.href) && !url.username && !url.password)))
      throw new Error("New windows require an HTTP(S) URL or about:blank");
    const paired = typeof pairedChrome !== "undefined" && pairedChrome;
    const window = await chrome.windows.create({ url: paired ? "about:blank" : url.href, focused: p.focused !== false, incognito: false,
      type: "normal" });
    const tab = window.tabs?.[0];
    if (tab?.id == null) throw new Error("The new browser window has no tab");
    if (paired) await addPairedTabUrl(tab.id, url.href);
    await waitForLoad(tab.id);
    if (paired) checkPairedNavigation(await chrome.tabs.get(tab.id), url.href);
    return { ...windowInfo(await chrome.windows.get(window.id, { populate: true })), tab_id: tab.id };
  },

  async "nav.history"(p) {
    const tab = await targetTab(p);
    const history = await cdp(tab.id, "Page.getNavigationHistory");
    await confirmPageTarget(p, tab.id);
    const candidates = [];
    const origin = webOrigin(tab.url);
    for (const [index, entry] of history.entries.entries()) {
      if (p.expectedTabId != null && (!origin || webOrigin(entry.url) !== origin)) continue;
      candidates.push({ distance: index - history.currentIndex, url: entry.url.length <= 4096 ? entry.url : null,
        title: String(entry.title || "").slice(0, 300),
        transition: entry.transitionType });
    }
    candidates.sort((a, b) => Math.abs(a.distance) - Math.abs(b.distance));
    const entries = candidates.slice(0, p.limit).sort((a, b) => a.distance - b.distance);
    return { tabId: tab.id, entries, can_back: candidates.some(entry => entry.distance === -1),
      can_forward: candidates.some(entry => entry.distance === 1), truncated: entries.length < candidates.length };
  },

  async "page.wait"(p) {
    const tab = await targetTab(p);
    const params = { ...p, tabId: tab.id };
    const origin = webOrigin(tab.url);
    if (p.state !== "loaded" && !origin) throw new Error("Selector waits require an HTTP(S) document");
    const end = Date.now() + p.timeoutMs;
    for (;;) {
      await confirmPageTarget(params, tab.id);
      const current = await targetTab(params);
      if (webOrigin(current.url) !== origin) throw new Error("The inspected tab changed origin");
      let sample = { matched: current.status === "complete", ready_state: current.status };
      if (p.state !== "loaded") {
        const target = current.cindroDocumentId ? { tabId: tab.id, documentIds: [current.cindroDocumentId] } :
          { tabId: tab.id, frameIds: [0] };
        const [frame] = await chrome.scripting.executeScript({ target,
          func: samplePageState, args: [p.state, p.selector ?? null, origin] });
        if (!frame?.result) throw new Error("The browser did not return document readiness");
        sample = frame.result;
        await confirmPageTarget(params, tab.id);
      }
      const remaining = end - Date.now();
      if (sample.matched || remaining <= 0)
        return { tabId: tab.id, ...sample, timed_out: !sample.matched };
      if (p.__command?.sleep) await p.__command.sleep(Math.min(150, remaining));
      else await new Promise(resolve => setTimeout(resolve, Math.min(150, remaining)));
    }
  },

  async "page.accessibility"(p) {
    const tab = await targetTab(p);
    checkScriptable(tab);
    const { frameTree } = await cdp(tab.id, "Page.getFrameTree");
    const { nodes } = await cdp(tab.id, "Accessibility.getFullAXTree", { frameId: frameTree.frame.id, depth: p.depth });
    await confirmPageTarget(p, tab.id);
    const visible = nodes.filter(node => !node.ignored);
    const safeProperties = new Set(["checked", "disabled", "expanded", "focusable", "focused", "level", "modal",
      "multiselectable", "pressed", "readonly", "required", "selected"]);
    const included = visible.slice(0, p.maxNodes);
    const ids = new Set(included.map(node => node.nodeId));
    return { tabId: tab.id, truncated: visible.length > included.length, nodes: included.map(node => ({
      id: node.nodeId, parent_id: ids.has(node.parentId) ? node.parentId : null, role: node.role?.value || "",
      name: String(node.name?.value || "").slice(0, 300),
      states: Object.fromEntries((node.properties || []).filter(property => safeProperties.has(property.name))
        .map(property => [property.name, property.value?.value])),
    })) };
  },

  async "dialogs.status"(p) {
    const tab = await targetTab(p);
    await observeDialogs(tab.id);
    // Observation can see a dialog that opened while the observer was attaching.
    const current = await targetTab({ ...p, tabId: tab.id });
    const dialog = currentDialog(current, p.expectedTabId != null);
    return { tabId: tab.id, observed: true, dialog: dialog ? { id: dialog.id, type: dialog.type, message: dialog.message } : null };
  },

  async "dialogs.respond"(p) {
    const tab = await targetTab(p);
    await confirmPageTarget(p, tab.id);
    const dialog = currentDialog(tab, p.expectedTabId != null);
    if (!dialog || dialog.id !== p.dialogId) throw new Error("The requested dialog has closed or changed; check the tab again");
    if (p.promptText != null && (dialog.type !== "prompt" || !p.accept))
      throw new Error("Prompt text is allowed only when accepting a prompt");
    // The observer already attached this debugger. Avoid an intervening attach
    // or other asynchronous lookup between the identity check and dispatch.
    await chrome.debugger.sendCommand({ tabId: tab.id }, "Page.handleJavaScriptDialog", {
      accept: p.accept, ...(p.promptText == null ? {} : { promptText: p.promptText }),
    });
    if (openDialogs.get(tab.id)?.id === dialog.id) openDialogs.delete(tab.id);
    return { tabId: tab.id, dialog_id: dialog.id, accepted: p.accept };
  },
};
