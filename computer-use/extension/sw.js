// Service worker: WebSocket client to the computer-use MCP server + command dispatch.
//
// Protocol: server sends {id, method, params}; we reply {id, result} or
// {id, error: {message}}. We send {event: "hello", params} after connecting.
// The server pings every 20s with a real JSON message, which also keeps this
// MV3 service worker alive (Chrome 116+ extends SW lifetime on WS activity).

// Graphical/VM control (page.inspect, input.sequence, ...): see visual.js.
importScripts("visual.js");

let ws = null;
let reconnectDelay = 1000;
let connecting = false;
let lastPingTs = null;
let lastCloseCode = null;

function setBadge(connected) {
  chrome.action.setBadgeText({ text: connected ? "ON" : "OFF" }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ color: connected ? "#16a34a" : "#dc2626" }).catch(() => {});
}
setBadge(false);

const attached = new Set();          // tabIds with debugger attached
const consoleBuffers = new Map();    // tabId -> [{ts, level, text}]
const CONSOLE_RING = 500;
let userControl = false;
const connectionWork = new WeakMap();
const commandConnections = new Set();

function connectionState(sock) {
  if (!connectionWork.has(sock)) connectionWork.set(sock, { active: new Map(), inputs: new Map() });
  commandConnections.add(sock);
  return connectionWork.get(sock);
}

function targetRequest(tool, args, point = null) {
  const elementTools = new Set(["browser_click", "browser_type", "browser_select", "browser_scroll", "browser_upload",
    "page.click", "page.type", "page.select", "page.scroll", "page.upload"]);
  const visualTools = /^(browser_(?:click_xy|move_xy|drag_xy|scroll_xy|mouse_|key_press|type_trusted)|input\.sequence|mouse_click|mouse_drag|key_press|type_text)/;
  if (elementTools.has(tool)) return { ref: args.ref, selector: args.selector };
  if (point || visualTools.test(tool)) return { point: point || args.pointer || null };
  return { selection: "document" };
}

async function targetDescription(tab, tool, args, point = null, nativeWindow = null, endPoint = null) {
  if (tool === "input.sequence") {
    const mouse = (args.events || []).filter(event => event.method === "Input.dispatchMouseEvent");
    const pressed = mouse.find(event => event.params?.type === "mousePressed")?.params;
    const released = [...mouse].reverse().find(event => event.params?.type === "mouseReleased")?.params;
    if (pressed) {
      point = { x: pressed.x, y: pressed.y };
      if (released && (released.x !== pressed.x || released.y !== pressed.y)) endPoint = { x: released.x, y: released.y };
    }
  }
  let target;
  if (/^(?:https?):/.test(tab.url || "")) {
    target = await contentCall(tab, { type: "context", ...targetRequest(tool, args, point), native_window: nativeWindow });
    if (endPoint) target.destination = await contentCall(tab, { type: "context", point: endPoint, native_window: nativeWindow });
  } else {
    target = { kind: "document", unknown: true, tag: "", type: "", role: "", label: "",
      document_id: `internal:${tab.url || ""}`, target_id: "" };
  }
  if (nativeWindow) target.native_window = nativeWindow;
  const bytes = new TextEncoder().encode(JSON.stringify(target));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return { target, target_fingerprint: [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("") };
}

function recordSocketInput(connection, tabId, event) {
  if (!connection.inputs.has(tabId)) connection.inputs.set(tabId, { keys: new Map(), buttons: new Map(), x: 0, y: 0 });
  const held = connection.inputs.get(tabId), p = event.params || {};
  if (event.method === "Input.dispatchKeyEvent") {
    const key = p.code || p.key || p.windowsVirtualKeyCode;
    if (["keyDown", "rawKeyDown"].includes(p.type)) held.keys.set(key, p);
    if (p.type === "keyUp") held.keys.delete(key);
  } else if (event.method === "Input.dispatchMouseEvent") {
    if (typeof p.x === "number") held.x = p.x;
    if (typeof p.y === "number") held.y = p.y;
    if (p.type === "mousePressed") held.buttons.set(p.button, p);
    if (p.type === "mouseReleased") held.buttons.delete(p.button);
  }
}

async function releaseSocketInputs(connection) {
  for (const [tabId, held] of connection.inputs) {
    if (!held.keys.size && !held.buttons.size) continue;
    await cancelNativeDrag(tabId);
    for (const key of held.keys.values())
      await chrome.debugger.sendCommand({ tabId }, "Input.dispatchKeyEvent", { ...key, type: "keyUp", text: "", unmodifiedText: "" });
    for (const button of held.buttons.keys())
      await chrome.debugger.sendCommand({ tabId }, "Input.dispatchMouseEvent",
        { type: "mouseReleased", button, x: held.x, y: held.y, clickCount: 1 });
    held.keys.clear(); held.buttons.clear();
  }
}

async function cancelSocketCommands(sock, commandId = null) {
  const connection = connectionState(sock);
  const commands = [...connection.active.values()].filter(command => commandId == null || command.id === commandId);
  for (const command of commands) {
    command.canceled = true;
    for (const reject of command.sleepers) reject(new Error("Computer operation canceled before the next input event"));
    command.sleepers.clear();
    if (command.tabId != null && ["page.eval", "page.upload", "cdp.send"].includes(command.method))
      chrome.debugger.sendCommand({ tabId: command.tabId }, "Runtime.terminateExecution").catch(() => {});
  }
  let timer;
  const settled = await Promise.race([
    Promise.all(commands.map(command => command.done)).then(() => true),
    new Promise(resolve => { timer = setTimeout(() => resolve(false), 2500); }),
  ]);
  clearTimeout(timer);
  if (!settled) return { quiescent: false, canceled: commands.length };
  try { await releaseSocketInputs(connection); }
  catch (_) { return { quiescent: false, canceled: commands.length }; }
  if (sock.readyState === 3) commandConnections.delete(sock);
  return { quiescent: true, canceled: commands.length };
}

// ---------------------------------------------------------------- connection

async function getConfig() {
  const cfg = await chrome.storage.local.get({ port: 8794, token: "" });
  return cfg;
}

async function ensureConnected() {
  if (connecting || (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING))) {
    return;
  }
  // Startup, alarms and Options can all request a connection. Claim the
  // attempt before the async config read, and track the socket during its handshake.
  connecting = true;
  try {
    const { port, token } = await getConfig();
    if (!token) {
      console.warn("computer-use: no token configured — open the extension Options page");
      return;
    }
    const sock = new WebSocket(`ws://127.0.0.1:${port}/ws/extension?token=${encodeURIComponent(token)}`);
    ws = sock;
    sock.onopen = () => {
      if (ws !== sock) return;
      reconnectDelay = 1000;
      lastCloseCode = null;
      setBadge(true);
      console.log("computer-use: connected");
      sock.send(JSON.stringify({
        event: "hello",
        params: {
          extVersion: chrome.runtime.getManifest().version, userAgent: navigator.userAgent,
          visual: CINDRO_VISUAL_VERSION,
        },
      }));
    };
    sock.onmessage = (ev) => onCommand(sock, ev.data);
    sock.onclose = (ev) => {
      cancelSocketCommands(sock).catch(() => {});
      if (ws !== sock) return;
      ws = null;
      lastCloseCode = ev.code;
      setBadge(false);
      // 4401 = bad token: retry slowly, the user needs to fix Options.
      scheduleReconnect(ev.code === 4401 ? 30000 : undefined);
    };
    sock.onerror = () => { /* onclose follows */ };
  } finally {
    connecting = false;
  }
}

function scheduleReconnect(delayOverride) {
  const delay = delayOverride ?? Math.min(reconnectDelay, 30000);
  reconnectDelay = Math.min(reconnectDelay * 2, 30000);
  setTimeout(ensureConnected, delay);
}

if (chrome.runtime.getManifest().name === "Cindro Desktop Browser") {
  importScripts("managed.js");
} else {
  chrome.alarms.create("cu-reconnect", { periodInMinutes: 0.5 });
  chrome.alarms.onAlarm.addListener((a) => { if (a.name === "cu-reconnect") ensureConnected(); });
  chrome.runtime.onStartup.addListener(ensureConnected);
  chrome.runtime.onInstalled.addListener(ensureConnected);
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === "cu-reconnect") {
      if (ws) try { ws.close(); } catch (e) {}
      ws = null;
      setBadge(false);
      reconnectDelay = 1000;
      ensureConnected();
      sendResponse({ ok: true });
    } else if (msg && msg.type === "cu-status") {
      getConfig().then((cfg) => {
        sendResponse({
          connected: !!(ws && ws.readyState === WebSocket.OPEN),
          port: cfg.port,
          tokenSet: !!cfg.token,
          lastPing: lastPingTs,
          lastCloseCode,
          attachedTabs: [...attached],
          extVersion: chrome.runtime.getManifest().version,
        });
      });
      return true; // async sendResponse
    }
    return true;
  });
  ensureConnected();
}

// ---------------------------------------------------------------- dispatch

async function onCommand(sock, raw) {
  let msg;
  try { msg = JSON.parse(raw); } catch (e) { return; }
  if (!msg.id || !msg.method) return;
  const respond = response => { try { sock.send(JSON.stringify(response)); } catch (_) {} };
  if (msg.method === "control.cancel") {
    const result = await cancelSocketCommands(sock, msg.params?.command_id || null);
    respond({ id: msg.id, result });
    return;
  }
  if (msg.method === "control.user") {
    // Do not register this control barrier among the operations it must await.
    try { respond({ id: msg.id, result: await HANDLERS["control.user"](msg.params || {}) }); }
    catch (error) { respond({ id: msg.id, error: { message: String(error?.message || error) } }); }
    return;
  }
  const connection = connectionState(sock);
  let finish;
  const state = { id: msg.id, method: msg.method, canceled: false, sleepers: new Set(),
    done: new Promise(resolve => { finish = resolve; }),
    record: (tabId, event) => recordSocketInput(connection, tabId, event),
    release: () => releaseSocketInputs(connection) };
  state.sleep = milliseconds => new Promise((resolve, reject) => {
    if (state.canceled) { reject(new Error("Computer operation canceled")); return; }
    let timer;
    const interrupted = error => { clearTimeout(timer); state.sleepers.delete(interrupted); reject(error); };
    state.sleepers.add(interrupted);
    timer = setTimeout(() => { state.sleepers.delete(interrupted); resolve(); }, milliseconds);
  });
  connection.active.set(msg.id, state);
  try {
    const handler = HANDLERS[msg.method];
    if (!handler) throw new Error(`unknown method ${msg.method}`);
    const params = { ...(msg.params || {}), __command: state };
    if (userControl && params.expectedTabId != null)
      throw new Error("user_control: Human input is active; bot browser commands are paused");
    if (params.expectedTabId != null || params.tabId != null ||
        msg.method.startsWith("page.") || msg.method.startsWith("input.") || msg.method.startsWith("console."))
      state.tabId = (await targetTab(params)).id;
    state.validate = async () => {
      if (!params.expectedTargetFingerprint) return;
      const tab = await targetTab(params);
      const description = await targetDescription(tab, msg.method, params, params.pointer || null);
      if (description.target_fingerprint !== params.expectedTargetFingerprint)
        throw new Error("The target control changed after Core authorized it; request a fresh action decision");
    };
    await state.validate();
    if (state.canceled) throw new Error("Computer operation canceled");
    const result = await handler(params);
    if (state.canceled) throw new Error("Computer operation canceled; earlier events may already have been applied");
    respond({ id: msg.id, result: result === undefined ? null : result });
  } catch (e) {
    respond({ id: msg.id, error: { message: String(e && e.message || e) } });
  } finally {
    connection.active.delete(msg.id);
    finish();
  }
}

// ---------------------------------------------------------------- helpers

async function targetTab(params) {
  let tab;
  if (params && params.tabId != null) {
    tab = await chrome.tabs.get(params.tabId);
  } else if (params?.expectedTabId != null) {
    tab = await chrome.tabs.get(params.expectedTabId);
  } else {
    [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  }
  if (!tab) throw new Error("no active tab");
  if (params?.expectedTabId != null) {
    let origin = "";
    try { const parsed = new URL(tab.url); if (["http:", "https:"].includes(parsed.protocol)) origin = parsed.origin; } catch (_) {}
    if (tab.id !== params.expectedTabId || origin !== params.expectedOrigin)
      throw new Error("Browser context changed after Core authorized the action; request a fresh policy decision");
  }
  return tab;
}

function checkScriptable(tab) {
  const url = tab.url || "";
  if (/^(chrome|chrome-extension|devtools|edge|about):/.test(url) || url.startsWith("https://chromewebstore.google.com")) {
    throw new Error(`cannot script ${url} (browser-internal page) — use tabs/nav tools or a normal site`);
  }
}

async function contentCall(tab, payload) {
  checkScriptable(tab);
  let result;
  try {
    result = await chrome.tabs.sendMessage(tab.id, payload);
  } catch (e) {
    // Content script not there (tab opened before install / discarded) — inject and retry.
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
    result = await chrome.tabs.sendMessage(tab.id, payload);
  }
  if (!result || typeof result !== "object") throw new Error("The page returned no action result");
  if (result.error) throw new Error(String(result.error));
  return result;
}

function waitForLoad(tabId, timeoutMs = 25000) {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (error) => { if (!done) { done = true; cleanup(); error ? reject(error) : resolve(); } };
    const listener = (id, info, tab) => {
      if (id !== tabId || info.status !== "complete") return;
      finish(tab?.url?.startsWith("chrome-error://") ? new Error("The browser failed to load the page") : null);
    };
    const removed = (id) => { if (id === tabId) finish(new Error("The tab closed while loading")); };
    const cleanup = () => {
      chrome.tabs.onUpdated.removeListener(listener);
      chrome.tabs.onRemoved.removeListener(removed);
      clearTimeout(timer);
    };
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.onRemoved.addListener(removed);
    const timer = setTimeout(() => finish(new Error("The page did not finish loading before the timeout")), timeoutMs);
    // Already complete?
    chrome.tabs.get(tabId).then((t) => {
      if (t.status === "complete") finish(t.url?.startsWith("chrome-error://") ? new Error("The browser failed to load the page") : null);
    }).catch(finish);
  });
}

function tabInfo(t) {
  return { id: t.id, windowId: t.windowId, title: t.title, url: t.url, active: t.active, status: t.status, index: t.index };
}

// ---------------------------------------------------------------- CDP

async function ensureAttached(tabId) {
  if (attached.has(tabId)) return;
  try {
    await chrome.debugger.attach({ tabId }, "1.3");
  } catch (e) {
    const m = String(e && e.message || e);
    if (m.includes("Another debugger")) {
      throw new Error("debugger already attached to this tab (close DevTools on it and retry)");
    }
    if (!m.includes("already attached")) throw e;
  }
  attached.add(tabId);
  consoleBuffers.set(tabId, consoleBuffers.get(tabId) || []);
  await chrome.debugger.sendCommand({ tabId }, "Runtime.enable").catch(() => {});
  await chrome.debugger.sendCommand({ tabId }, "Log.enable").catch(() => {});
}

function pushConsole(tabId, entry) {
  const buf = consoleBuffers.get(tabId) || [];
  buf.push(entry);
  if (buf.length > CONSOLE_RING) buf.splice(0, buf.length - CONSOLE_RING);
  consoleBuffers.set(tabId, buf);
}

chrome.debugger.onEvent.addListener((source, method, params) => {
  if (userControl) return; // manual authentication must not become model logs
  const tabId = source.tabId;
  if (tabId == null) return;
  if (method === "Runtime.consoleAPICalled") {
    const text = (params.args || []).map((a) => {
      if (a.value !== undefined) return String(a.value);
      if (a.description) return a.description;
      return a.type;
    }).join(" ");
    pushConsole(tabId, { ts: params.timestamp, level: params.type, text });
  } else if (method === "Log.entryAdded") {
    const e = params.entry || {};
    pushConsole(tabId, { ts: e.timestamp, level: e.level, text: `[${e.source}] ${e.text}` });
  }
});

chrome.debugger.onDetach.addListener((source) => {
  if (source.tabId != null) attached.delete(source.tabId);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (attached.has(tabId)) {
    chrome.debugger.detach({ tabId }).catch(() => {});
    attached.delete(tabId);
  }
  consoleBuffers.delete(tabId);
});

async function cdp(tabId, method, params) {
  await ensureAttached(tabId);
  return await chrome.debugger.sendCommand({ tabId }, method, params || {});
}

// ---------------------------------------------------------------- handlers

const HANDLERS = {
  async "control.user"(p) {
    if (typeof p.held !== "boolean") throw new Error("Invalid desktop control state");
    userControl = p.held;
    consoleBuffers.clear();
    if (userControl) {
      const stopped = await Promise.all([...commandConnections].map(sock => cancelSocketCommands(sock)));
      if (stopped.some(result => !result.quiescent))
        throw new Error("Browser input could not be confirmed stopped; keep the desktop paused");
    }
    return { user_control: userControl, quiescent: true };
  },
  async ping() {
    lastPingTs = Date.now();
    return { ok: true, ts: lastPingTs, attachedTabs: [...attached], visual: CINDRO_VISUAL_VERSION };
  },

  async "tabs.list"() {
    const tabs = await chrome.tabs.query({});
    return tabs.map(tabInfo);
  },

  async "tabs.create"(p) {
    const tab = await chrome.tabs.create({ url: p.url || "about:blank", active: p.active !== false });
    await waitForLoad(tab.id);
    return tabInfo(await chrome.tabs.get(tab.id));
  },

  async "tabs.activate"(p) {
    const tab = await chrome.tabs.update(p.tabId, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
    return tabInfo(tab);
  },

  async "tabs.close"(p) {
    await chrome.tabs.remove(p.tabId);
    return { closed: p.tabId };
  },

  async "nav.status"(p) {
    const tab = await targetTab(p);
    const status = { ...tabInfo(tab), can_back: false, can_forward: false };
    try {
      const history = await cdp(tab.id, "Page.getNavigationHistory");
      status.can_back = history.currentIndex > 0;
      status.can_forward = history.currentIndex + 1 < history.entries.length;
    } catch (_) {
      // Chrome's internal tabs may not accept a debugger attachment.
    }
    return status;
  },

  async "page.context"(p) {
    const tab = await targetTab(p);
    return { ...tabInfo(tab), ...await targetDescription(tab, p.tool || "", p.arguments || {}, p.point || null, p.native_window || null, p.end_point || null) };
  },

  async "nav.reload"(p) {
    const tab = await targetTab(p);
    await chrome.tabs.reload(tab.id);
    await waitForLoad(tab.id);
    return tabInfo(await chrome.tabs.get(tab.id));
  },

  async "nav.goto"(p) {
    const tab = await targetTab(p);
    if (p.url === "back" || p.url === "forward") {
      let history;
      try {
        history = await cdp(tab.id, "Page.getNavigationHistory");
      } catch (_) {
        // DevTools and internal pages may prevent debugger attachment.
        if (p.url === "back") await chrome.tabs.goBack(tab.id);
        else await chrome.tabs.goForward(tab.id);
      }
      if (history) {
        const index = history.currentIndex + (p.url === "back" ? -1 : 1);
        const entry = history.entries[index];
        if (!entry) return tabInfo(tab);
        await cdp(tab.id, "Page.navigateToHistoryEntry", { entryId: entry.id });
      }
    } else {
      const url = /^[a-z][a-z0-9+.-]*:/i.test(p.url) ? p.url : `https://${p.url}`;
      const navigation = await cdp(tab.id, "Page.navigate", { url });
      if (navigation.errorText) throw new Error(`Navigation failed: ${navigation.errorText}`);
    }
    await waitForLoad(tab.id);
    return tabInfo(await chrome.tabs.get(tab.id));
  },

  async "page.snapshot"(p) {
    const tab = await targetTab(p);
    return await contentCall(tab, { type: "snapshot", maxNodes: p.maxNodes || 600, structured: p.structured === true });
  },

  async "page.click"(p) {
    const tab = await targetTab(p);
    if (p.trusted) {
      const pt = await contentCall(tab, { type: "clickPoint", ref: p.ref, selector: p.selector });
      if (pt && pt.error) throw new Error(pt.error);
      const base = { x: pt.x, y: pt.y, button: "left", clickCount: 1 };
      await cdp(tab.id, "Input.dispatchMouseEvent", { type: "mousePressed", ...base });
      await cdp(tab.id, "Input.dispatchMouseEvent", { type: "mouseReleased", ...base });
      return { clicked: true, trusted: true, point: pt, note: "debugger attached (Chrome shows an automation banner)" };
    }
    const result = await contentCall(tab, { type: "click", ref: p.ref, selector: p.selector });
    if (p.native) {
      if (result?.error) throw new Error(result.error);
      return { id: tab.id };
    }
    return result;
  },

  async "page.type"(p) {
    const tab = await targetTab(p);
    return await contentCall(tab, {
      type: "type", ref: p.ref, selector: p.selector,
      text: p.text, clear: p.clear !== false, submit: !!p.submit,
    });
  },

  async "page.select"(p) {
    const tab = await targetTab(p);
    return await contentCall(tab, { type: "select", ref: p.ref, selector: p.selector, value: p.value });
  },

  async "page.scroll"(p) {
    const tab = await targetTab(p);
    return await contentCall(tab, { type: "scroll", direction: p.direction, amount: p.amount, ref: p.ref });
  },

  async "page.screenshot"(p) {
    const tab = await targetTab(p);
    if (!p.fullPage && tab.active) {
      const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
      return { dataUrl, tabId: tab.id, method: "captureVisibleTab" };
    }
    const res = await cdp(tab.id, "Page.captureScreenshot",
      p.fullPage ? { format: "png", captureBeyondViewport: true } : { format: "png" });
    return { dataUrl: `data:image/png;base64,${res.data}`, tabId: tab.id, method: "cdp" };
  },

  async "page.eval"(p) {
    const tab = await targetTab(p);
    checkScriptable(tab);
    // One evaluation only: a failed script may already have changed the page.
    // CDP also awaits promises and reports JavaScript exceptions truthfully.
    const out = await cdp(tab.id, "Runtime.evaluate", { expression: p.js, returnByValue: true, awaitPromise: true });
    if (out.exceptionDetails) {
      throw new Error(out.exceptionDetails.exception?.description || out.exceptionDetails.text);
    }
    return { value: out.result ? out.result.value : null, method: "cdp" };
  },

  async "console.read"(p) {
    const tab = await targetTab(p);
    await ensureAttached(tab.id);
    const buf = consoleBuffers.get(tab.id) || [];
    const limit = p.limit || 50;
    return { tabId: tab.id, entries: buf.slice(-limit), note: buf.length ? undefined : "buffer empty — console capture starts when the debugger attaches; reload the page to capture from load" };
  },

  async "cdp.send"(p) {
    const tab = await targetTab(p);
    if (chrome.runtime.getManifest().name === "Cindro Desktop Browser" && !new Set([
      "Page.captureScreenshot", "Page.getLayoutMetrics", "Page.getNavigationHistory",
      "Page.navigateToHistoryEntry", "Page.navigate", "Page.reload", "Page.getFrameTree",
      "Runtime.evaluate", "Runtime.callFunctionOn", "Runtime.getProperties", "Runtime.releaseObject",
      "Runtime.enable", "DOM.getDocument", "DOM.querySelector", "DOM.querySelectorAll",
      "DOM.describeNode", "DOM.getBoxModel", "DOM.getOuterHTML", "DOM.resolveNode",
      "Input.dispatchMouseEvent", "Input.dispatchKeyEvent", "Input.insertText",
      "Accessibility.getFullAXTree", "Accessibility.getPartialAXTree", "Log.enable",
    ]).has(p.method)) throw new Error("This CDP method is unavailable in a personal browser");
    return await cdp(tab.id, p.method, p.params);
  },

  async "downloads.start"(p) {
    const url = new URL(p.url);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
      throw new Error("Downloads require an HTTP or HTTPS URL");
    const id = await chrome.downloads.download({ url: url.href, ...(p.filename ? { filename: p.filename } : {}),
      saveAs: false, conflictAction: "uniquify" });
    const [item] = await chrome.downloads.search({ id });
    if (!item) throw new Error("The browser did not record the requested download");
    return downloadInfo(item);
  },

  async "downloads.list"(p) {
    const items = await chrome.downloads.search(p.id == null ? { limit: 100, orderBy: ["-startTime"] } : { id: p.id });
    return items.map(downloadInfo);
  },

  async "page.upload"(p) {
    const tab = await targetTab(p);
    checkScriptable(tab);
    if (typeof p.selector !== "string" || !p.selector || !Array.isArray(p.files) || !p.files.length)
      throw new Error("Choose desktop files and an input[type=file] selector");
    const [selection] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (selector, files) => {
        const input = document.querySelector(selector);
        if (!input || input.tagName !== "INPUT" || input.type !== "file")
          throw new Error("The selected element is not an input[type=file]");
        if (files.length > 1 && !input.multiple) throw new Error("The file input accepts one file");
        const transfer = new DataTransfer();
        for (const file of files) {
          if (typeof file.name !== "string" || /[/\\]/.test(file.name) || typeof file.base64 !== "string")
            throw new Error("Invalid desktop upload snapshot");
          const bytes = Uint8Array.from(atob(file.base64), char => char.charCodeAt(0));
          transfer.items.add(new File([bytes], file.name, { type: file.type || "application/octet-stream" }));
        }
        input.files = transfer.files;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
        return { selected: input.files.length };
      },
      args: [p.selector, p.files],
    });
    if (selection?.result?.selected !== p.files.length) throw new Error("The browser did not select every authorized file");
    return { selected: p.files.length, tabId: tab.id, submission: "site-controlled" };
  },
};

function downloadInfo(item) {
  return { id: item.id, url: item.finalUrl || item.url, filename: item.filename, state: item.state,
    bytes_received: item.bytesReceived, total_bytes: item.totalBytes, error: item.error || null,
    exists: item.exists, danger: item.danger };
}

Object.assign(HANDLERS, VISUAL_HANDLERS);
