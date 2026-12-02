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
// True while a side-panel turn is in flight, so the "Jarvis is controlling Chrome"
// banner + blue cursor can be RE-ASSERTED on every page load during the turn
// (navigations reload the content script and would otherwise lose the latch).
let drivingTurn = false;

// Re-assert the driving latch whenever a tab finishes loading mid-turn — keeps the
// banner + cursor up across the navigations a login/multi-step flow does.
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (drivingTurn && info.status === "complete") {
    chrome.tabs.sendMessage(tabId, { type: "__jarvis_driving", on: true }).catch(() => {});
  }
});

function setBadge(connected) {
  chrome.action.setBadgeText({ text: connected ? "ON" : "OFF" }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ color: connected ? "#16a34a" : "#dc2626" }).catch(() => {});
}
setBadge(false);

// Clicking the toolbar icon opens the Jarvis co-worker chat side panel.
// (The popup was replaced by the side panel; see manifest.json.)
if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
}

const attached = new Set();          // tabIds with debugger attached
const consoleBuffers = new Map();    // tabId -> [{ts, level, text}]
const CONSOLE_RING = 500;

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
  } else if (msg && msg.type === "cu-tabs") {
    // The side panel page lacks reliable tabs access, so it asks the service
    // worker for the user's tab context (active tab + all open tabs).
    Promise.all([
      chrome.tabs.query({}),
      chrome.tabs.query({ active: true, lastFocusedWindow: true }),
    ]).then(([all, activeArr]) => {
      const active = activeArr && activeArr[0];
      sendResponse({
        active: active ? { title: active.title || "", url: active.url || "", id: active.id } : null,
        tabs: (all || []).map((t) => ({
          title: t.title || "", url: t.url || "", id: t.id, active: !!t.active,
        })),
      });
    }).catch((e) => {
      sendResponse({ active: null, tabs: [], error: String(e && e.message || e) });
    });
    return true; // async sendResponse
  } else if (msg && msg.type === "jarvis-driving-query") {
    // A freshly-loaded content script asks whether a turn is currently driving, so
    // it can re-show the banner+cursor immediately after a navigation.
    sendResponse({ on: drivingTurn });
    return false;
  } else if (msg && msg.type === "jarvis-driving") {
    // Turn-level driving signal from the side panel. Remember it (so page loads
    // re-assert) and forward to the active tab's content script so the chip + blue
    // cursor stay up for the whole turn. Best-effort: tabs without a content script
    // (chrome:// etc.) reject — swallow.
    drivingTurn = !!msg.on;
    chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => {
      if (!tab || tab.id == null) { sendResponse({ ok: false, reason: "no active tab" }); return; }
      chrome.tabs.sendMessage(tab.id, { type: "__jarvis_driving", on: !!msg.on })
        .then(() => sendResponse({ ok: true }))
        .catch(() => sendResponse({ ok: false, reason: "no content script" }));
    }).catch((e) => {
      sendResponse({ ok: false, reason: String(e && e.message || e) });
    });
    return true; // async sendResponse
  }
  return true;
});
ensureConnected();

// ---------------------------------------------------------------- dispatch

async function onCommand(sock, raw) {
  let msg;
  try { msg = JSON.parse(raw); } catch (e) { return; }
  if (!msg.id || !msg.method) return;
  try {
    const handler = HANDLERS[msg.method];
    if (!handler) throw new Error(`unknown method ${msg.method}`);
    const result = await handler(msg.params || {});
    sock.send(JSON.stringify({ id: msg.id, result: result === undefined ? null : result }));
  } catch (e) {
    sock.send(JSON.stringify({ id: msg.id, error: { message: String(e && e.message || e) } }));
  }
}

// ---------------------------------------------------------------- helpers

async function targetTab(params) {
  if (params && params.tabId != null) {
    return await chrome.tabs.get(params.tabId);
  }
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab) throw new Error("no active tab");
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
  try {
    return await chrome.tabs.sendMessage(tab.id, payload);
  } catch (e) {
    // Content script not there (tab opened before install / discarded) — inject and retry.
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
    return await chrome.tabs.sendMessage(tab.id, payload);
  }
}

function waitForLoad(tabId, timeoutMs = 25000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; cleanup(); resolve(); } };
    const listener = (id, info) => { if (id === tabId && info.status === "complete") finish(); };
    const removed = (id) => { if (id === tabId) finish(); };
    const cleanup = () => {
      chrome.tabs.onUpdated.removeListener(listener);
      chrome.tabs.onRemoved.removeListener(removed);
      clearTimeout(timer);
    };
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.onRemoved.addListener(removed);
    const timer = setTimeout(finish, timeoutMs);
    // Already complete?
    chrome.tabs.get(tabId).then((t) => { if (t.status === "complete") finish(); }).catch(finish);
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
      await chrome.tabs.update(tab.id, { url });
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
      // Re-resolve + re-check the target's bounds right before the trusted CDP
      // click fires. clickPoint above already scrolled the page and may have
      // triggered layout/animation — without this re-check, a shift between
      // resolving the point and the debugger-dispatched mouse event would
      // silently redirect a real, trusted click to whatever now sits there.
      // Coordinate-based Input.dispatchMouseEvent stays the delivery mechanism
      // (required for sites that filter synthetic .click()); this only guards it.
      const check = await contentCall(tab, { type: "verifyPoint", ref: p.ref, selector: p.selector, x: pt.x, y: pt.y });
      if (check && check.error) throw new Error(check.error);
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

  // Toggle the in-page take-over UI (glow cursor + "Jarvis is using this tab"
  // chip) without performing an element action. The engine can call this when
  // a Chrome take-over starts (on:true) or is cancelled/ends (on:false) so the
  // chip shows for the whole take-over, not only on discrete actions.
  async "page.driving"(p) {
    const tab = await targetTab(p);
    return await contentCall(tab, { type: "driving", on: p.on !== false });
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
    // Prefer MAIN-world injection (no debugger banner); page CSP can block
    // eval there, in which case fall back to CDP Runtime.evaluate.
    try {
      const [res] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: "MAIN",
        func: (code) => {
          try { return { ok: true, value: window.eval(code) }; }
          catch (e) { return { ok: false, error: String(e) }; }
        },
        args: [p.js],
      });
      const r = res && res.result;
      if (r && r.ok) return { value: r.value === undefined ? null : r.value, method: "main-world" };
      if (r && !/EvalError|unsafe-eval|CSP|Content Security Policy/i.test(r.error || "")) {
        throw new Error(r.error);
      }
    } catch (e) {
      // fall through to CDP
    }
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
    return await cdp(tab.id, p.method, p.params);
  },
};

Object.assign(HANDLERS, VISUAL_HANDLERS);
