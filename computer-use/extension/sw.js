// Service worker: WebSocket client to the computer-use MCP server + command dispatch.
//
// Protocol: server sends {id, method, params}; we reply {id, result} or
// {id, error: {message}}. We send {event: "hello", params} after connecting.
// The server pings every 20s with a real JSON message, which also keeps this
// MV3 service worker alive (Chrome 116+ extends SW lifetime on WS activity).

// Graphical/VM control (page.inspect, input.sequence, ...): see visual.js.
importScripts("visual.js");
importScripts("page_tools.js");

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
// Staged copies are told apart by manifest name (see chrome_device_provider.py
// and managed_browser.py): the user's paired Chrome profile, Core's AI browser,
// or the unmanaged bridge configured through Options.
const PERSONAL_BROWSER_NAME = "Cindro — Personal Browser";
const AI_BROWSER_NAME = "Cindro — AI Browser";
const pairedChrome = chrome.runtime.getManifest().name === PERSONAL_BROWSER_NAME;
const aiBrowser = chrome.runtime.getManifest().name === AI_BROWSER_NAME;
const BROWSER_IDENTITY = pairedChrome ? "personal_chrome" : aiBrowser ? "ai_browser" : "chrome";
let userControl = pairedChrome;
// Set by the provider for each consent lease: "sites" (listed origins),
// "full" (any web origin) or "read" (observation only). Reset on every pause.
let pairedAccess = "sites";
const PAIRED_FULL_CDP = new Set([
  "Page.captureScreenshot", "Page.getLayoutMetrics", "Page.reload", "Page.getFrameTree",
  "Runtime.evaluate", "Runtime.callFunctionOn", "Runtime.getProperties", "Runtime.releaseObject",
  "Runtime.enable", "Runtime.disable", "DOM.enable", "DOM.getDocument", "DOM.querySelector", "DOM.querySelectorAll",
  "DOM.describeNode", "DOM.getBoxModel", "DOM.getOuterHTML", "DOM.resolveNode",
  "Input.dispatchMouseEvent", "Input.dispatchKeyEvent", "Input.insertText",
  "Accessibility.getFullAXTree", "Accessibility.getPartialAXTree", "Log.enable",
  "Network.enable", "Network.disable", "Network.getResponseBody",
]);
const PAIRED_READ_CDP = new Set(["Page.getLayoutMetrics", "Page.getFrameTree"]);
const PAIRED_READ_BLOCKED = new Set(["page.click", "page.type", "page.select", "page.upload", "input.sequence",
  "downloads.start", "dialogs.respond", "page.eval"]);
const navigationRules = new Map();
const navigationEpochs = new Map();
let nextNavigationRule = 1;
const documentRequests = ["main_frame", "sub_frame"];
// A restarted worker must pause before accepting a new lending session.
const navigationReady = pairedChrome
  ? chrome.declarativeNetRequest.getSessionRules().then(rules =>
      rules.length ? chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: rules.map(rule => rule.id) }) : undefined)
  : Promise.resolve();

async function guardTabOrigin(tabId, origin) {
  if (!pairedChrome) return;
  if (!origin || webOrigin(origin) !== origin) throw new Error("A browser document requires an authorized origin");
  await navigationReady;
  // Full and read-only access lend every web origin: no per-tab navigation fence.
  if (pairedAccess !== "sites") return;
  const previous = navigationRules.get(tabId);
  if (previous?.origin === origin) return;
  if (!previous && navigationRules.size >= 128) throw new Error("The paired browser has reached its scoped tab limit");
  const ids = previous?.ids || [nextNavigationRule++, nextNavigationRule++];
  const condition = { tabIds: [tabId], resourceTypes: documentRequests };
  const escaped = [...origin].map(char => "^$.*+?()[]{}|\\".includes(char) ? "\\" + char : char).join("");
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: previous?.ids || [],
    addRules: [
      { id: ids[0], priority: 1, action: { type: "block" }, condition },
      { id: ids[1], priority: 2, action: { type: "allow" },
        condition: { ...condition, regexFilter: "^" + escaped + "(/|$)", isUrlFilterCaseSensitive: true } },
    ],
  });
  navigationRules.set(tabId, { origin, ids });
}

async function addPairedTabUrl(tabId, url) {
  if (!pairedChrome || !url || url === "about:blank") return;
  await guardTabOrigin(tabId, webOrigin(url));
  await chrome.tabs.update(tabId, { url });
}

function checkPairedNavigation(tab, url) {
  if (pairedChrome && pairedAccess !== "sites" && !webOrigin(tab.url) && !/^about:blank$/.test(tab.url || ""))
    throw new Error("Chrome left the web during this navigation");
  if (pairedChrome && pairedAccess === "sites" && webOrigin(tab.url) !== webOrigin(url))
    throw new Error("Chrome did not commit the authorized origin");
  return tabInfo(tab);
}

async function clearPairedNavigation() {
  if (!pairedChrome) return;
  await navigationReady;
  const rules = await chrome.declarativeNetRequest.getSessionRules();
  if (rules.length)
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: rules.map(rule => rule.id) });
  navigationRules.clear();
}

async function checkSensitiveSurface(tab, params) {
  const frames = await chrome.webNavigation.getAllFrames({ tabId: tab.id });
  if (!frames?.length) throw new Error("Chrome could not verify the visible browser document");
  const anyOrigin = pairedAccess !== "sites";
  for (const frame of frames) {
    if (frame.documentLifecycle !== "active") continue;
    // Full/read access may observe cross-origin frames, but every web frame
    // still passes the credential-field pause below.
    if (anyOrigin && frame.frameId !== 0 && !webOrigin(frame.url)) continue;
    if ((anyOrigin ? !webOrigin(frame.url) : webOrigin(frame.url) !== params.expectedOrigin) || !frame.documentId)
      throw new Error("The observation contains a frame outside the authorized origin");
    const result = await chrome.tabs.sendMessage(tab.id, { type: "sensitiveSurface" }, { documentId: frame.documentId });
    if (result?.sensitive !== false)
      throw new Error("Browser observations pause while a credential field is visible");
  }
}
const protectedObservations = new Set(["page.screenshot", "page.inspect", "page.accessibility", "cdp.send", "page.eval"]);
const connectionWork = new WeakMap();
const commandConnections = new Set();

function connectionState(sock) {
  if (!connectionWork.has(sock)) connectionWork.set(sock, { active: new Map(), inputs: new Map(), downloads: new Set() });
  commandConnections.add(sock);
  return connectionWork.get(sock);
}

function targetRequest(tool, args, point = null) {
  const elementTools = new Set(["browser_click", "browser_type", "browser_select", "browser_scroll", "browser_upload",
    "page.click", "page.type", "page.select", "page.scroll", "page.upload"]);
  const visualTools = /^(browser_(?:click_xy|move_xy|drag_xy|scroll_xy|mouse_|key_press|type_trusted)|input\.sequence|mouse_(?:click|drag|down|up|move|hover)|scroll_smooth|key_(?:press|down|up)|type_text|click_text)/;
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
  if (/^(?:browser_dialog_|dialogs\.)/.test(tool)) {
    target = await dialogTarget(tab, tool, args);
  } else if (/^(?:https?):/.test(tab.url || "")) {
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
  if (!held.keys.size && !held.buttons.size) connection.inputs.delete(tabId);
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
    connection.inputs.delete(tabId);
  }
}

async function cancelSocketCommands(sock, commandId = null) {
  const connection = connectionState(sock);
  const commands = [...connection.active.values()].filter(command => commandId == null || command.id === commandId);
  for (const command of commands) {
    command.canceled = true;
    command.aborter.abort();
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
  if (commandId == null) {
    for (const id of connection.downloads) {
      const [download] = await chrome.downloads.search({ id });
      if (download?.state === "in_progress") {
        await chrome.downloads.cancel(id).catch(() => {});
        const [current] = await chrome.downloads.search({ id });
        if (current?.state === "in_progress")
          return { quiescent: false, canceled: commands.length };
      }
    }
    connection.downloads.clear();
  }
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
          visual: CINDRO_VISUAL_VERSION, pageTools: 1, browserIdentity: BROWSER_IDENTITY,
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

if (pairedChrome || aiBrowser) {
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
  const state = { id: msg.id, method: msg.method, canceled: false, sleepers: new Set(), aborter: new AbortController(),
    downloads: connection.downloads,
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
    if (userControl && (params.expectedTabId != null || (pairedChrome && msg.method !== "ping")))
      throw new Error("user_control: Human input is active; bot browser commands are paused");
    if (pairedChrome && pairedAccess === "read" && PAIRED_READ_BLOCKED.has(msg.method))
      throw new Error("Chrome is shared read-only; page input is unavailable");
    if (params.expectedTabId != null || params.tabId != null ||
        msg.method.startsWith("page.") || msg.method.startsWith("input.") || msg.method.startsWith("console."))
      state.tabId = (await targetTab(params)).id;
    const guardDocument = pairedChrome && params.expectedDocumentId &&
      !["tabs.document", "page.context", "tabs.close"].includes(msg.method);
    const changesDocument = ["nav.goto", "tabs.close", "nav.reload"].includes(msg.method);
    const checkObservation = pairedChrome && protectedObservations.has(msg.method);
    const epoch = navigationEpochs.get(state.tabId);
    if (guardDocument && !changesDocument) {
      await guardTabOrigin(state.tabId, params.expectedOrigin);
      await targetTab(params);
    }
    if (checkObservation) await checkSensitiveSurface(await targetTab(params), params);
    state.validate = async () => {
      const pairedInput = pairedChrome && msg.method === "input.sequence";
      if (!params.expectedTargetFingerprint && !pairedInput) return;
      const tab = await targetTab(params);
      const description = await targetDescription(tab, msg.method, params, params.pointer || null);
      if (params.expectedTargetFingerprint && description.target_fingerprint !== params.expectedTargetFingerprint)
        throw new Error("The target control changed after Core authorized it; request a fresh action decision");
      if (pairedChrome) {
        for (const target of [description.target, description.target.destination].filter(Boolean)) {
          const destination = target.href || (target.submit_control ? target.form_action : "");
          if (target.sensitive || target.tag === "iframe" || target.download ||
              (destination && (pairedAccess === "sites" ? webOrigin(destination) !== params.expectedOrigin
                                                        : !webOrigin(destination))))
            throw new Error("This control uses a protected field, frame, download or foreign origin");
        }
      }
      state.target = description.target;
    };
    await state.validate();
    if (state.canceled) throw new Error("Computer operation canceled");
    const result = await handler(params);
    if (state.canceled) throw new Error("Computer operation canceled; earlier events may already have been applied");
    if (params.expectedDocumentId && !changesDocument) {
      const tab = await targetTab(params);
      if (checkObservation) await checkSensitiveSurface(tab, params);
      if (pairedChrome && navigationEpochs.get(state.tabId) !== epoch)
        throw new Error("A Chrome document changed during this operation; inspect the tab again");
    }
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
  if (pairedChrome && tab.incognito) throw new Error("Incognito tabs are excluded from lending");
  if (params?.expectedTabId != null) {
    if (tab.id !== params.expectedTabId || webOrigin(tab.url) !== params.expectedOrigin)
      throw new Error("Browser context changed after Core authorized the action; request a fresh policy decision");
  }
  if (params?.expectedDocumentId) {
    const frame = await chrome.webNavigation.getFrame({ tabId: tab.id, frameId: 0 });
    if (tab.windowId !== params.expectedWindowId || !frame || frame.documentId !== params.expectedDocumentId ||
        frame.documentLifecycle !== "active" || frame.url !== tab.url)
      throw new Error("The Chrome window or document changed after authorization");
    tab.cindroDocumentId = frame.documentId;
  }
  if (params?.expectedSingleOrigin) {
    const frames = await chrome.webNavigation.getAllFrames({ tabId: tab.id });
    if (!frames || frames.some(frame => frame.documentLifecycle === "active" && webOrigin(frame.url) !== params.expectedOrigin))
      throw new Error("This capture contains a document outside the authorized origin");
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
  const documentId = tab.cindroDocumentId;
  const destination = documentId ? { documentId } : undefined;
  try {
    result = documentId ? await chrome.tabs.sendMessage(tab.id, payload, destination) :
      await chrome.tabs.sendMessage(tab.id, payload);
  } catch (e) {
    if (!String(e?.message || e).includes("Receiving end does not exist")) throw e;
    // Content script not there (tab opened before install / discarded) — inject and retry.
    const target = documentId ? { tabId: tab.id, documentIds: [documentId] } : { tabId: tab.id };
    await chrome.scripting.executeScript({ target, files: ["content.js"] });
    result = documentId ? await chrome.tabs.sendMessage(tab.id, payload, destination) :
      await chrome.tabs.sendMessage(tab.id, payload);
  }
  if (!result || typeof result !== "object") throw new Error("The page returned no action result");
  if (result.error) throw new Error(String(result.error));
  return result;
}

async function elementCall(tab, p, payload) {
  const target = p.__command?.target;
  return await contentCall(tab, { ...payload, expectedTarget: target });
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
  pageToolEvent(tabId, method, params);
  if (pairedChrome && ["Runtime.consoleAPICalled", "Log.entryAdded"].includes(method)) {
    const level = method === "Log.entryAdded" ? params.entry?.level : params.type;
    if (["log", "debug", "info", "warning", "warn", "error", "verbose"].includes(level))
      pushConsole(tabId, { level });
    return;
  }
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
  if (source.tabId != null) {
    attached.delete(source.tabId);
    resetPageTools(source.tabId);
  }
});

if (pairedChrome) {
  const documentChanged = details => {
    navigationEpochs.set(details.tabId, (navigationEpochs.get(details.tabId) || 0) + 1);
    consoleBuffers.delete(details.tabId);
  };
  chrome.webNavigation.onBeforeNavigate.addListener(documentChanged);
  chrome.webNavigation.onCommitted.addListener(documentChanged);
}

chrome.tabs.onRemoved.addListener((tabId) => {
  if (attached.has(tabId)) {
    chrome.debugger.detach({ tabId }).catch(() => {});
    attached.delete(tabId);
  }
  consoleBuffers.delete(tabId);
  navigationEpochs.delete(tabId);
  const rule = navigationRules.get(tabId);
  if (rule) {
    chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: rule.ids })
      .then(() => navigationRules.delete(tabId)).catch(() => {});
  }
  for (const sock of commandConnections) connectionWork.get(sock)?.inputs.delete(tabId);
  resetPageTools(tabId);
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
    pairedAccess = !p.held && ["sites", "full", "read"].includes(p.access) ? p.access : "sites";
    consoleBuffers.clear();
    if (userControl) openDialogs.clear();
    if (userControl) {
      const stopped = await Promise.all([...commandConnections].map(sock => cancelSocketCommands(sock)));
      if (stopped.some(result => !result.quiescent))
        throw new Error("Browser input could not be confirmed stopped; keep the desktop paused");
      if (pairedChrome) {
        await Promise.all([...attached].map(tabId => chrome.debugger.detach({ tabId }).catch(() => {})));
        attached.clear();
        consoleBuffers.clear();
        await clearPairedNavigation();
      }
    }
    return { user_control: userControl, quiescent: true };
  },
  async ping() {
    lastPingTs = Date.now();
    return { ok: true, ts: lastPingTs, attachedTabs: [...attached], visual: CINDRO_VISUAL_VERSION };
  },

  async "tabs.list"() {
    const tabs = await chrome.tabs.query({});
    return tabs.filter(tab => !pairedChrome || !tab.incognito).map(tabInfo);
  },

  async "tabs.document"(p) {
    const tab = await targetTab(p);
    const frame = await chrome.webNavigation.getFrame({ tabId: tab.id, frameId: 0 });
    if (!frame || !frame.documentId || frame.url !== tab.url || frame.documentLifecycle !== "active")
      throw new Error("Chrome does not have a stable active document for this tab");
    return { ...tabInfo(tab), documentId: frame.documentId };
  },

  async "tabs.create"(p) {
    const windowId = p.expectedTabId != null || pairedChrome ? (await targetTab(p)).windowId : undefined;
    const tab = await chrome.tabs.create({ url: pairedChrome ? "about:blank" : p.url || "about:blank", active: p.active !== false,
      ...(windowId == null ? {} : { windowId }) });
    await addPairedTabUrl(tab.id, p.url);
    await waitForLoad(tab.id);
    return checkPairedNavigation(await chrome.tabs.get(tab.id), p.url);
  },

  async "tabs.activate"(p) {
    if (pairedChrome) await targetTab(p);
    const tab = await chrome.tabs.update(p.tabId, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
    return tabInfo(tab);
  },

  async "tabs.close"(p) {
    if (pairedChrome) await targetTab(p);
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
    await guardTabOrigin(tab.id, p.expectedOrigin);
    await targetTab(p);
    await chrome.tabs.reload(tab.id, { bypassCache: p.bypassCache === true });
    await waitForLoad(tab.id);
    return checkPairedNavigation(await chrome.tabs.get(tab.id), tab.url);
  },

  async "nav.goto"(p) {
    const tab = await targetTab(p);
    const historyNavigation = p.url === "back" || p.url === "forward";
    const url = historyNavigation ? tab.url : /^[a-z][a-z0-9+.-]*:/i.test(p.url) ? p.url : `https://${p.url}`;
    await guardTabOrigin(tab.id, webOrigin(url));
    await targetTab(p);
    if (historyNavigation) {
      let entry;
      try {
        entry = await historyEntry(tab, p.url, p.expectedTabId != null);
      } catch (error) {
        if (p.expectedTabId != null) throw error;
        // DevTools and internal pages may prevent debugger attachment in standalone use.
        if (p.url === "back") await chrome.tabs.goBack(tab.id);
        else await chrome.tabs.goForward(tab.id);
      }
      if (entry) {
        await confirmPageTarget(p, tab.id);
        await cdp(tab.id, "Page.navigateToHistoryEntry", { entryId: entry.id });
      }
    } else {
      const navigation = await cdp(tab.id, "Page.navigate", { url });
      if (navigation.errorText) throw new Error(`Navigation failed: ${navigation.errorText}`);
    }
    await waitForLoad(tab.id);
    return checkPairedNavigation(await chrome.tabs.get(tab.id), url);
  },

  async "page.snapshot"(p) {
    const tab = await targetTab(p);
    return await contentCall(tab, { type: "snapshot", maxNodes: p.maxNodes || 600, structured: p.structured === true });
  },

  async "page.click"(p) {
    const tab = await targetTab(p);
    if (p.trusted) {
      await ensureAttached(tab.id);
      const pt = await elementCall(tab, p, { type: "clickPoint", ref: p.ref, selector: p.selector });
      await confirmPageTarget(p, tab.id);
      await elementCall(tab, p, { type: "verifyPoint", ref: p.ref, selector: p.selector, x: pt.x, y: pt.y });
      const base = { x: pt.x, y: pt.y, button: "left", clickCount: 1 };
      const pressed = { type: "mousePressed", ...base };
      const released = { type: "mouseReleased", ...base };
      try {
        await chrome.debugger.sendCommand({ tabId: tab.id }, "Input.dispatchMouseEvent", pressed);
        p.__command?.record(tab.id, { method: "Input.dispatchMouseEvent", params: pressed });
      } finally {
        await chrome.debugger.sendCommand({ tabId: tab.id }, "Input.dispatchMouseEvent", released);
        p.__command?.record(tab.id, { method: "Input.dispatchMouseEvent", params: released });
      }
      return { clicked: true, trusted: true, point: pt, note: "debugger attached (Chrome shows an automation banner)" };
    }
    const result = await elementCall(tab, p, { type: "click", ref: p.ref, selector: p.selector });
    if (p.native) {
      if (result?.error) throw new Error(result.error);
      return { id: tab.id };
    }
    return result;
  },

  async "page.type"(p) {
    const tab = await targetTab(p);
    return await elementCall(tab, p, {
      type: "type", ref: p.ref, selector: p.selector,
      text: p.text, clear: p.clear !== false, submit: !!p.submit,
    });
  },

  async "page.select"(p) {
    const tab = await targetTab(p);
    return await elementCall(tab, p, { type: "select", ref: p.ref, selector: p.selector, value: p.value });
  },

  async "page.scroll"(p) {
    const tab = await targetTab(p);
    return await elementCall(tab, p, { type: "scroll", direction: p.direction, amount: p.amount, ref: p.ref });
  },

  async "page.screenshot"(p) {
    const tab = await targetTab(p);
    const res = await cdp(tab.id, "Page.captureScreenshot",
      p.fullPage ? { format: "png", captureBeyondViewport: true } : { format: "png" });
    await confirmPageTarget(p, tab.id);
    return { dataUrl: `data:image/png;base64,${res.data}`, tabId: tab.id, method: "cdp" };
  },

  async "page.eval"(p) {
    const tab = await targetTab(p);
    checkScriptable(tab);
    if (pairedChrome) {
      if (!tab.cindroDocumentId)
        throw new Error("Bind the document before evaluating an approved read-only expression");
      // Full browser access uses the same page evaluation as the AI browser below.
      if (pairedAccess !== "full")
        return await contentCall(tab, { type: "readExpression", expression: p.js });
    }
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
    if (aiBrowser && !new Set([
      "Page.captureScreenshot", "Page.getLayoutMetrics", "Page.reload", "Page.getFrameTree",
      "Runtime.evaluate", "Runtime.callFunctionOn", "Runtime.getProperties", "Runtime.releaseObject",
      "Runtime.enable", "DOM.getDocument", "DOM.querySelector", "DOM.querySelectorAll",
      "DOM.describeNode", "DOM.getBoxModel", "DOM.getOuterHTML", "DOM.resolveNode",
      "Input.dispatchMouseEvent", "Input.dispatchKeyEvent", "Input.insertText",
      "Accessibility.getFullAXTree", "Accessibility.getPartialAXTree", "Log.enable",
    ]).has(p.method)) throw new Error("This CDP method is unavailable in the AI browser");
    if (pairedChrome && !(pairedAccess === "full" ? PAIRED_FULL_CDP : PAIRED_READ_CDP).has(p.method))
      throw new Error("This CDP method is unavailable at the personal browser's access level");
    return await cdp(tab.id, p.method, p.params);
  },

  async "downloads.start"(p) {
    const url = new URL(p.url);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
      throw new Error("Downloads require an HTTP or HTTPS URL");
    const source = pairedChrome ? await pairedDownload(url, p) : url.href;
    if (p.__command.canceled) throw new Error("Download was canceled before Chrome saved it");
    const id = await chrome.downloads.download({ url: source, ...(p.filename ? { filename: p.filename } : {}),
      saveAs: false, conflictAction: "uniquify" });
    if (pairedChrome) {
      p.__command.downloads.add(id);
      if (p.__command.canceled) {
        await chrome.downloads.cancel(id).catch(() => {});
        throw new Error("Download was interrupted and may have saved a file");
      }
    }
    const [item] = await chrome.downloads.search({ id });
    if (!item) throw new Error("The browser did not record the requested download");
    return downloadInfo(item, pairedChrome);
  },

  async "downloads.list"(p) {
    if (pairedChrome && !p.__command.downloads.has(p.id))
      throw new Error("This download was not started by the current Chrome lease");
    const items = await chrome.downloads.search(p.id == null ? { limit: 100, orderBy: ["-startTime"] } : { id: p.id });
    return items.map(item => downloadInfo(item, pairedChrome));
  },

  async "page.upload"(p) {
    const tab = await targetTab(p);
    checkScriptable(tab);
    if (typeof p.selector !== "string" || !p.selector || !Array.isArray(p.files) || !p.files.length)
      throw new Error("Choose desktop files and an input[type=file] selector");
    if (pairedChrome) {
      if (!tab.cindroDocumentId || !p.__command.target || p.__command.canceled)
        throw new Error("The file control must be bound before upload");
      return await elementCall(tab, p, { type: "upload", selector: p.selector, files: p.files, origin: p.expectedOrigin });
    }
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

async function pairedDownload(url, p) {
  if (!p.expectedDocumentId || webOrigin(url.href) !== p.expectedOrigin ||
      !/^Cindro\/[a-zA-Z0-9][a-zA-Z0-9_. -]{0,95}$/.test(p.filename || ""))
    throw new Error("Choose a same-origin URL and a file name in the Cindro downloads folder");
  if (p.__command.downloads.size >= 64) throw new Error("The Chrome lease download limit was reached");
  const signal = p.__command.aborter.signal;
  const response = await fetch(url.href, { credentials: "omit", redirect: "error", cache: "no-store",
    referrerPolicy: "no-referrer", signal });
  if (!response.ok || !response.body || webOrigin(response.url) !== p.expectedOrigin)
    throw new Error("The authorized download did not return a file");
  const reader = response.body.getReader();
  const bytes = new Uint8Array(4 * 1024 * 1024);
  let offset = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (offset + value.byteLength > bytes.byteLength) throw new Error("The download exceeds 4 MiB");
      bytes.set(value, offset);
      offset += value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  await targetTab(p);
  let binary = "";
  for (let start = 0; start < offset; start += 16384)
    binary += String.fromCharCode(...bytes.subarray(start, Math.min(start + 16384, offset)));
  return `data:application/octet-stream;base64,${btoa(binary)}`;
}

function downloadInfo(item, restricted = false) {
  if (restricted) {
    const localName = /(?:^|[\\/])Cindro[\\/]([^\\/]+)$/.exec(item.filename || "")?.[1];
    return { id: item.id, state: item.state, ...(localName ? { filename: localName } : {}), bytes_received: item.bytesReceived, total_bytes: item.totalBytes,
      exists: item.exists, danger: item.danger };
  }
  return { id: item.id, url: item.finalUrl || item.url, filename: item.filename, state: item.state,
    bytes_received: item.bytesReceived, total_bytes: item.totalBytes, error: item.error || null,
    exists: item.exists, danger: item.danger };
}

Object.assign(HANDLERS, VISUAL_HANDLERS);
Object.assign(HANDLERS, PAGE_TOOL_HANDLERS);
