// Cindro simulation engine: state, actions, timers, the ticker, face states and selectors.
// Plain script (no modules). Load order: inventory.js, data.js, engine.js, engine-*.js, face.js,
// icons.js, demos.js, shell.js, then the look's scripts. See CONTRACT.md.
(function () {
  "use strict";
  const Sim = (window.Sim = window.Sim || {});

  // ------------------------------------------------------------------ safe HTML helpers
  class SafeHTML extends String {}
  Sim.SafeHTML = SafeHTML;
  const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  Sim.esc = (v) => (v instanceof SafeHTML ? String(v) : String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ESC[c]));
  Sim.raw = (s) => new SafeHTML(s == null ? "" : String(s));
  // Tagged template: interpolations are escaped unless they are SafeHTML (face(), icon(), h``, raw()).
  // Arrays are joined (each item handled the same way). null/undefined/false render nothing.
  Sim.h = function (strings, ...vals) {
    let out = strings[0];
    for (let i = 0; i < vals.length; i++) out += one(vals[i]) + strings[i + 1];
    return new SafeHTML(out);
    function one(v) {
      if (v == null || v === false) return "";
      if (Array.isArray(v)) return v.map(one).join("");
      return Sim.esc(v);
    }
  };
  // JSON for a data-* attribute value (always escaped, safe inside single or double quotes).
  Sim.attrJSON = (o) => Sim.esc(JSON.stringify(o == null ? {} : o));

  // ------------------------------------------------------------------ registry
  const handlers = Object.create(null);
  const listeners = new Set();
  Sim.speed = 1;
  Sim.on = function (name, fn) { handlers[name] = fn; };
  Sim.actions = () => Object.keys(handlers).sort();
  Sim.subscribe = function (fn) { listeners.add(fn); return () => listeners.delete(fn); };

  let pending = false;
  Sim.changed = function () {
    if (pending) return;
    pending = true;
    Promise.resolve().then(() => {
      pending = false;
      listeners.forEach((fn) => { try { fn(Sim.state); } catch (e) { console.error(e); } });
    });
  };

  Sim.act = function (name, payload) {
    const fn = handlers[name];
    payload = payload || {};
    if (!fn) {
      console.warn("Sim: no action named", name);
      Sim.toast("That isn't part of this simulation yet.", { kind: "info" });
      Sim.changed();
      return undefined;
    }
    let r;
    try { r = fn(Sim.state, payload); } catch (e) { console.error("Sim action failed:", name, e); }
    Sim.changed();
    return r;
  };

  // ------------------------------------------------------------------ time
  let epoch = 0; // bumps on reset; stale timers are ignored
  Sim.now = () => (Sim.state ? Sim.state.clock.now : Sim.NOW0);
  // Run fn after `ms` of simulated time (scaled by Sim.speed). Cancelled by reset.
  Sim.later = function (ms, fn) {
    const e = epoch;
    return setTimeout(() => { if (e !== epoch) return; try { fn(); } catch (err) { console.error(err); } Sim.changed(); }, Math.max(0, ms / Sim.speed));
  };
  Sim.sleep = function (ms) {
    const e = epoch;
    return new Promise((ok, no) => setTimeout(() => (e === epoch ? ok() : no("stop")), Math.max(0, ms / Sim.speed)));
  };
  window.addEventListener("unhandledrejection", (ev) => { if (ev.reason === "stop") ev.preventDefault(); });

  let uidN = 0;
  Sim.uid = (p) => (p || "x") + "-" + Date.now().toString(36).slice(-4) + (++uidN).toString(36);

  // ------------------------------------------------------------------ formatting
  const pad = (n) => String(n).padStart(2, "0");
  Sim.fmt = {
    time(ts) { const d = new Date(ts); let h = d.getHours(); const ap = h >= 12 ? "pm" : "am"; h = h % 12 || 12; return h + ":" + pad(d.getMinutes()) + " " + ap; },
    clock(ts) { const d = new Date(ts); let h = d.getHours() % 12 || 12; return h + ":" + pad(d.getMinutes()); },
    clock24(ts) { const d = new Date(ts); return pad(d.getHours()) + ":" + pad(d.getMinutes()); },
    day(ts) { const d = new Date(ts); return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()] + " " + d.getDate() + " " + ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()]; },
    longDay(ts) { const d = new Date(ts); return ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][d.getDay()] + " " + d.getDate() + " " + ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][d.getMonth()]; },
    // "1:12" or "1:02:05"
    dur(sec) { sec = Math.max(0, Math.floor(sec)); const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60; return h ? h + ":" + pad(m) + ":" + pad(s) : m + ":" + pad(s); },
    // "just now", "2 min ago", "3 h ago", "Yesterday", "Fri 11 Dec"
    ago(ts) {
      const d = (Sim.now() - ts) / 1000;
      if (d < 45) return "just now";
      if (Math.round(d / 60) < 60) return Math.round(d / 60) + " min ago";
      if (d < 86400) return Math.round(d / 3600) + " h ago";
      if (d < 172800) return "Yesterday";
      return Sim.fmt.day(ts);
    },
    // "in 2 h 18 m", "in 45 s", "in 6 d"
    in(ts) {
      const d = Math.max(0, (ts - Sim.now()) / 1000);
      if (d < 60) return "in " + Math.ceil(d) + " s";
      const mins = Math.round(d / 60);
      if (mins < 60) return "in " + mins + " m";
      if (d < 86400) { const h = Math.floor(mins / 60), m = mins % 60; return "in " + h + " h" + (m ? " " + m + " m" : ""); }
      return "in " + Math.round(d / 86400) + " d";
    },
    // seconds left as "14:59"
    left(ts) { return Sim.fmt.dur(Math.max(0, (ts - Sim.now()) / 1000)); },
    pct(x) { return Math.round(x * 100) + "%"; },
    plural(n, one, many) { return n + " " + (n === 1 ? one : many || one + "s"); },
    lowerFirst(s) { return s ? s[0].toLowerCase() + s.slice(1) : s; },
  };

  // ------------------------------------------------------------------ state
  function platformDefault() {
    try { const p = localStorage.getItem("cindro-sim-platform"); if (p === "android" || p === "windows") return p; } catch (e) { /* storage off */ }
    return "windows";
  }

  function initialState() {
    const w = Sim.makeWorld(Sim.NOW0);
    w.bots.forEach((b) => { b.rt = { thinking: false, streaming: false, tool: false, alert: false, happyUntil: 0, surprisedUntil: 0, trick: null, trickAt: 0 }; });
    return Object.assign(w, {
      clock: { now: Sim.NOW0, start: Sim.NOW0, ticks: 0 },
      meta: { platform: platformDefault(), simulation: true },
      conn: { state: "online", retryAt: 0, failures: 0, latency: 12, identityChanged: false, noToken: false, caughtUp: null, lastOnline: Sim.NOW0, client: null, statusOpen: false },
      ui: { screen: "home", params: {}, history: [], overlays: [], toasts: [], osToast: null, view: {}, highlight: null, hint: null, popouts: [] },
      win: { state: "shown", mode: "float", focused: true },
      phone: { locked: false, appOpen: true, unpaired: false, previewsWiped: false, headsUp: null, battery: 81 },
      stop: { active: false, at: 0, resuming: false, paused: [] },
      lock: { desktop: false, state: "locked", tries: 0, expiresAt: 0, lockedUntil: 0 },
      proof: null, confirm: null,
      driving: { active: false, bot: "pilot", demo: false, until: 0, step: 0 },
      voiceSession: { state: "idle", bot: "cindro", handsFree: false, captions: [], level: 0, reply: "", queue: [], reading: null },
      summon: { state: "closed", text: "", bot: "cindro", shortcut: "Win+Space" },
      pair: null, browserSignin: null, screening: null, incoming: null, fileOffer: null, studio: null, hire: null, tour: null,
      wake: { state: "done", step: 3, steps: ["Finding Cindro Core on this PC", "Signing in", "Loading your bots"], error: null, next: "home" },
      setup: { active: false, done: true, log: [], dots: [0, 0, 0, 0, 0], later: [], activity: "", wait: false, name: "Sam", uses: [], branch: "fresh" },
      scanner: { state: "camera-permission", host: "", code: "" },
      phoneSetup: { step: 0, steps: [
        { key: "notifications", title: "Notifications", text: "So bots can reach you, even on the lock screen.", state: "todo", button: "Allow notifications" },
        { key: "awake", title: "Stay connected", text: "Let Cindro run in the background so calls and approvals arrive.", state: "todo", button: "Allow in background" },
        { key: "fingerprint", title: "Fingerprint approvals", text: "Big actions ask for your fingerprint. Nothing sensitive happens without it.", state: "todo", button: "Turn on fingerprint" },
        { key: "pin", title: "Recovery PIN", text: "A backup if your phone is lost. Six digits.", state: "todo", button: "Set a PIN" },
        { key: "tools", title: "What bots may use here", text: "Each starts at Ask. You can change them any time.", state: "todo", button: "Looks good" },
      ], error: null, done: false },
      connect: { state: "choose-mode", mode: null, server: null, code: "", error: null, lend: { files: "ask", desktop: "off", coding: "ask", realScreen: "off" } },
      sim: { offline: false, unreachable: false, noMic: false, appClosed: false, laptopNotReady: false, tailscaleMissing: false, seed: 7, nextEventAt: Sim.NOW0 + 75000, eventIx: 0, demoCursor: false },
    });
  }

  Sim.reset = function () {
    epoch++;
    const keepPlatform = Sim.state ? Sim.state.meta.platform : platformDefault();
    Sim.state = initialState();
    Sim.state.meta.platform = keepPlatform;
    Sim.changed();
  };

  // ------------------------------------------------------------------ small helpers used by every engine file
  const H = (Sim.helpers = {});
  H.bot = (s, id) => s.bots.find((b) => b.id === id);
  H.job = (s, id) => s.jobs.find((j) => j.id === id);
  H.approval = (s, id) => s.approvals.find((a) => a.id === id);
  H.question = (s, id) => s.questions.find((q) => q.id === id);
  H.chat = (s, bot) => s.chats[bot] || (s.chats[bot] = { bot, mode: "chat", model: "", folder: "", earlier: 0, draft: "", attachments: [], outbox: [], messages: [] });
  H.msg = (s, bot, m) => { const c = H.chat(s, bot); const msg = Object.assign({ id: Sim.uid("m"), at: s.clock.now, state: "sent" }, m); c.messages.push(msg); return msg; };
  H.offSwitch = (s, bot) => !!(s.security.offSwitches.find((o) => o.bot === bot && o.on));
  H.phonePaired = (s) => !s.phone.unpaired && s.devices.some((d) => d.id === "pixel");
  H.platform = (s) => s.meta.platform;
  H.online = (s) => s.conn.state === "online";
  H.record = (s, text) => s.security.record.unshift({ at: s.clock.now, text });
  H.surprise = (s, bot) => { const b = H.bot(s, bot); if (b) b.rt.surprisedUntil = s.clock.now + 1000; };
  H.happy = (s, bot, ms) => { const b = H.bot(s, bot); if (b) b.rt.happyUntil = s.clock.now + (ms || 30000); };
  H.scopeWord = (scope) => ({ Once: "once", "For this task": "for this task", "Always for this": "always" }[scope] || "once");

  // ------------------------------------------------------------------ toasts and OS notifications
  // In-app toast: { id, text, kind: info|ok|warn|error, action?: {label, act, arg} }
  Sim.toast = function (text, opts) {
    const s = Sim.state; if (!s) return;
    const t = Object.assign({ id: Sim.uid("t"), text, kind: "info", at: s.clock.now }, opts || {});
    s.ui.toasts.push(t);
    if (s.ui.toasts.length > 3) s.ui.toasts.shift();
    setTimeout(() => { const i = s.ui.toasts.indexOf(t); if (i >= 0) { s.ui.toasts.splice(i, 1); Sim.changed(); } }, t.ms || 3800);
    Sim.changed();
    return t;
  };
  // OS notification (Windows toast / Android shade + heads-up). Duplicates by `key` never show twice.
  Sim.notify = function (n) {
    const s = Sim.state;
    if (n.key && s.notifications.some((x) => x.key === n.key)) return null;
    const note = Object.assign({ id: Sim.uid("nt"), at: s.clock.now, channel: "Updates", actions: [] }, n);
    s.notifications.unshift(note);
    const loud = ["approval", "consent", "reminder", "call", "urgent", "unlock"].includes(note.kind);
    if (H.platform(s) === "windows") {
      const away = s.win.state !== "shown" || !s.win.focused;
      if (loud || away) { s.ui.osToast = { id: note.id, until: Date.now() + 5500 }; setTimeout(() => { if (s.ui.osToast && s.ui.osToast.id === note.id) { s.ui.osToast = null; Sim.changed(); } }, 5600); }
    } else {
      const away = s.phone.locked || !s.phone.appOpen;
      if (loud || away || note.channel === "Needs you" || note.channel === "Urgent") {
        s.phone.headsUp = note.id;
        setTimeout(() => { if (s.phone.headsUp === note.id) { s.phone.headsUp = null; Sim.changed(); } }, 5000);
      }
    }
    Sim.changed();
    return note;
  };

  // ------------------------------------------------------------------ overlays
  Sim.openOverlay = function (id, params) {
    const s = Sim.state;
    s.ui.overlays = s.ui.overlays.filter((o) => o.id !== id);
    s.ui.overlays.push({ id, params: params || {} });
    Sim.changed();
  };
  Sim.closeOverlay = function (id) {
    const s = Sim.state;
    if (id) s.ui.overlays = s.ui.overlays.filter((o) => o.id !== id);
    else s.ui.overlays.pop();
    Sim.changed();
  };
  Sim.hasOverlay = (id) => Sim.state.ui.overlays.some((o) => o.id === id);

  // ------------------------------------------------------------------ proof (fingerprint / phone approval) and confirm
  // Sim.requireProof({ reason, then: {act, arg}, cancel?: {act, arg} })
  //  Android: opens the an-fingerprint overlay; proof.touch runs `then`.
  //  Windows: state.proof.state = "waiting-phone"; the simulated phone approves after ~2.6 s
  //           (or proof.phoneApprove); with no phone paired: "needs-pin" / "set-pin".
  Sim.requireProof = function (opts) {
    const s = Sim.state;
    s.proof = { reason: opts.reason || "Approve this", then: opts.then || null, cancel: opts.cancel || null, state: "prompt", at: s.clock.now, id: Sim.uid("pf") };
    if (H.platform(s) === "android") { Sim.openOverlay("an-fingerprint", { reason: s.proof.reason }); return; }
    if (!H.phonePaired(s)) { s.proof.state = s.vault.recoveryPin ? "needs-pin" : "set-pin"; Sim.toast(s.vault.recoveryPin ? "No phone paired. Use your recovery PIN." : "No phone paired. Set a recovery PIN first.", { kind: "warn" }); return; }
    s.proof.state = "waiting-phone";
    const pid = s.proof.id;
    Sim.later(2600, () => { if (s.proof && s.proof.id === pid && s.proof.state === "waiting-phone") Sim.act("proof.phoneApprove"); });
  };
  function runThen(t) { if (t && t.act) Sim.act(t.act, t.arg || {}); }
  Sim.on("proof.touch", (s) => {
    if (!s.proof) return;
    s.proof.state = "recognised";
    const t = s.proof.then, pid = s.proof.id;
    Sim.later(450, () => { if (s.proof && s.proof.id === pid) { s.proof = null; Sim.closeOverlay("an-fingerprint"); runThen(t); } });
  });
  Sim.on("proof.fail", (s) => { if (s.proof) s.proof.state = "failed"; });
  Sim.on("proof.keyChanged", (s) => { if (s.proof) s.proof.state = "key-changed"; });
  Sim.on("proof.devicePin", (s) => Sim.act("proof.touch"));
  Sim.on("proof.phoneApprove", (s) => {
    if (!s.proof) return;
    const t = s.proof.then; s.proof = null;
    Sim.toast("Approved on your phone", { kind: "ok" });
    runThen(t);
  });
  Sim.on("proof.pin", (s, p) => {
    if (!s.proof) return;
    if (!s.vault.recoveryPin) { s.proof.state = "set-pin"; return; }
    if (s.lock.lockedUntil > s.clock.now) { s.proof.state = "locked-out"; return; }
    if (String(p.pin || "") === "0000") {
      s.proof.tries = (s.proof.tries || 0) + 1;
      s.proof.state = s.proof.tries >= 3 ? "locked-out" : "wrong-pin";
      if (s.proof.tries >= 3) s.lock.lockedUntil = s.clock.now + 30 * 60000;
      return;
    }
    const t = s.proof.then; s.proof = null; Sim.toast("Approved with your recovery PIN", { kind: "ok" }); runThen(t);
  });
  Sim.on("proof.cancel", (s) => { const c = s.proof && s.proof.cancel; s.proof = null; Sim.closeOverlay("an-fingerprint"); runThen(c); });
  Sim.on("proof.request", (s, p) => Sim.requireProof({ reason: p.reason || "Approve on your phone", then: p.then || null, cancel: p.cancel || null }));

  // Sim.confirm({ title, thisWill: [..], confirm: "Remove", danger, then: {act, arg} }) opens confirm-sheet.
  Sim.confirm = function (o) {
    const s = Sim.state;
    s.confirm = Object.assign({ id: Sim.uid("cf"), state: "open", confirm: "Confirm", thisWill: [] }, o);
    Sim.openOverlay("confirm-sheet", { id: s.confirm.id });
  };
  Sim.on("confirm.open", (s, p) => Sim.confirm(p));
  Sim.on("confirm.yes", (s) => {
    if (!s.confirm || s.confirm.state !== "open") return;
    s.confirm.state = "working";
    const c = s.confirm;
    Sim.later(700, () => { c.state = c.fail ? "failed" : "done"; if (!c.fail) runThen(c.then); Sim.later(900, () => { if (s.confirm === c) { s.confirm = null; Sim.closeOverlay("confirm-sheet"); } }); });
  });
  Sim.on("confirm.no", (s) => { s.confirm = null; Sim.closeOverlay("confirm-sheet"); });

  // ------------------------------------------------------------------ X5: three-state secure settings
  // Sim.secureChange(key, value, label): Android asks for a fingerprint first; Windows shows
  // "Waiting for your fingerprint…" until the phone approves; with no phone: "Set a recovery PIN".
  const appliers = (Sim.secureAppliers = {});
  Sim.secureApplier = (key, fn) => { appliers[key] = fn; };
  Sim.secureChange = function (key, value, label) {
    const s = Sim.state;
    const pend = s.permissions.pending;
    if (H.platform(s) === "android") {
      pend[key] = { value, state: "waiting", since: s.clock.now, label };
      Sim.requireProof({ reason: label || "Approve this change", then: { act: "secure.apply", arg: { key } }, cancel: { act: "secure.cancel", arg: { key } } });
      return;
    }
    if (!H.phonePaired(s)) { pend[key] = { value, state: s.vault.recoveryPin ? "pin" : "needs-pin", since: s.clock.now, label }; return; }
    pend[key] = { value, state: "waiting", since: s.clock.now, label };
    Sim.later(2800, () => { if (pend[key] && pend[key].state === "waiting") Sim.act("secure.apply", { key, by: "your phone" }); });
  };
  Sim.on("secure.apply", (s, p) => {
    const pend = s.permissions.pending[p.key]; if (!pend) return;
    delete s.permissions.pending[p.key];
    const fn = appliers[p.key.split(":")[0]];
    if (fn) fn(s, pend.value, p.key);
    H.record(s, "You approved: " + (pend.label || p.key) + (p.by ? " (" + p.by + ")" : ""));
    Sim.toast("Applied" + (p.by ? " · approved on " + p.by : ""), { kind: "ok" });
  });
  Sim.on("secure.cancel", (s, p) => { delete s.permissions.pending[p.key]; });
  Sim.on("secure.pin", (s, p) => {
    const pend = s.permissions.pending[p.key]; if (!pend) return;
    if (!s.vault.recoveryPin) { pend.state = "needs-pin"; return; }
    if (String(p.pin) === "0000") { pend.state = "pin"; pend.wrong = (pend.wrong || 0) + 1; Sim.toast("Wrong recovery PIN", { kind: "error" }); return; }
    Sim.act("secure.apply", { key: p.key, by: "recovery PIN" });
  });

  // ------------------------------------------------------------------ navigation and UI actions
  Sim.on("nav.go", (s, p) => {
    const to = p.screen || p.id; if (!to) return;
    if (s.ui.screen !== to || JSON.stringify(s.ui.params) !== JSON.stringify(p.params || {})) {
      s.ui.history.push({ screen: s.ui.screen, params: s.ui.params });
      if (s.ui.history.length > 40) s.ui.history.shift();
    }
    s.ui.screen = to; s.ui.params = p.params || {};
    if (!p.keepOverlays) s.ui.overlays = s.ui.overlays.filter((o) => STICKY.has(o.id));
    if (Sim.onNavigate) Sim.onNavigate(to);
  });
  const STICKY = new Set(["lock-gate", "driving-overlay", "an-incoming-call"]);
  Sim.on("nav.back", (s) => {
    if (s.ui.overlays.length && !STICKY.has(s.ui.overlays[s.ui.overlays.length - 1].id)) { s.ui.overlays.pop(); return; }
    const prev = s.ui.history.pop();
    if (prev) { s.ui.screen = prev.screen; s.ui.params = prev.params; if (Sim.onNavigate) Sim.onNavigate(prev.screen); }
    else if (H.platform(s) === "android" && s.ui.screen === "home") Sim.act("app.close");
    else { s.ui.screen = "home"; s.ui.params = {}; }
  });
  Sim.on("overlay.open", (s, p) => Sim.openOverlay(p.id, p.params));
  Sim.on("overlay.close", (s, p) => Sim.closeOverlay(p.id));
  Sim.on("ui.level", (s, p) => { s.settings.level = p.level || (s.settings.level === "simple" ? "detailed" : "simple"); });
  Sim.on("ui.tab", (s, p) => { s.ui.view[p.key] = p.value; });
  Sim.on("ui.toggle", (s, p) => { s.ui.view[p.key] = !s.ui.view[p.key]; });
  Sim.on("ui.toast", (s, p) => Sim.toast(p.text, p));
  Sim.on("ui.dismissToast", (s, p) => { s.ui.toasts = s.ui.toasts.filter((t) => t.id !== p.id); });
  Sim.on("ui.dismissOsToast", (s) => { s.ui.osToast = null; s.phone.headsUp = null; });
  Sim.on("platform.set", (s, p) => {
    if (p.platform !== "windows" && p.platform !== "android") return;
    s.meta.platform = p.platform;
    try { localStorage.setItem("cindro-sim-platform", p.platform); } catch (e) { /* storage off */ }
    // screens that only exist on one platform move to their nearest neighbour
    const inv = Sim.inventory;
    const sc = inv && (inv.screens.find((x) => x.id === s.ui.screen));
    if (sc && !sc.platforms.includes(p.platform)) { s.ui.screen = Sim.platformFallback(s.ui.screen, p.platform); s.ui.params = {}; }
    s.ui.overlays = s.ui.overlays.filter((o) => { const ov = inv && inv.overlays.find((x) => x.id === o.id); return !ov || ov.platforms.includes(p.platform); });
    s.ui.osToast = null; s.phone.headsUp = null;
  });
  Sim.platformFallback = function (id, platform) {
    const map = platform === "android"
      ? { connect: "home", "win-desktop": "home", dock: "home" }
      : { "an-more": "set-you", "an-sms": "inbox-messages", "an-home-screen": "win-desktop", "phone-pair-scanner": "set-devices", "phone-setup": "set-devices" };
    return map[id] || "home";
  };
  Sim.on("sim.speed", (s, p) => { Sim.speed = Math.max(0.25, Math.min(50, +p.x || 1)); });
  Sim.on("sim.reset", () => { Sim.reset(); });

  // ------------------------------------------------------------------ connection: offline, unreachable, identity, no token
  const BACKOFF = [4, 8, 16];
  Sim.on("conn.offline", (s, p) => {
    const on = p.on != null ? !!p.on : !s.sim.offline;
    s.sim.offline = on;
    if (on) { s.conn.state = "reconnecting"; s.conn.failures = 0; s.conn.retryAt = s.clock.now + BACKOFF[0] * 1000; s.conn.lastOnline = s.clock.now; }
    else reconnect(s);
  });
  Sim.on("conn.unreachable", (s, p) => {
    const on = p.on != null ? !!p.on : !s.sim.unreachable;
    s.sim.unreachable = on;
    if (on) { if (s.conn.state === "online") s.conn.lastOnline = s.clock.now; s.conn.state = "unreachable"; }
    else if (!s.sim.offline) reconnect(s); else { s.conn.state = "reconnecting"; s.conn.failures = 0; s.conn.retryAt = s.clock.now + 4000; }
  });
  Sim.on("conn.retry", (s) => {
    if (!s.sim.offline && !s.sim.unreachable) { reconnect(s); return; }
    s.conn.state = "connecting";
    Sim.later(900, () => { if (s.sim.offline || s.sim.unreachable) { failOnce(s); } });
  });
  Sim.on("conn.findServer", (s) => { Sim.act("nav.go", { screen: "connect", params: { find: true } }); if (H.platform(s) === "windows") Sim.act("connect.find"); });
  Sim.on("conn.openTailscale", () => Sim.toast("Opened Tailscale. Turn it on, then press Retry now.", { kind: "info" }));
  Sim.on("conn.status", (s) => { s.conn.statusOpen = !s.conn.statusOpen; });
  Sim.on("conn.identity", (s, p) => { s.conn.identityChanged = p.on != null ? !!p.on : !s.conn.identityChanged; });
  Sim.on("conn.pairAgain", (s) => { s.conn.identityChanged = false; Sim.toast("Paired again. The new key is saved.", { kind: "ok" }); H.record(s, "You paired again after the server's key changed"); });
  Sim.on("conn.checkKey", (s) => Sim.openOverlay("connection-banner", { kind: "identity" }));
  Sim.on("conn.noToken", (s, p) => { s.conn.noToken = p.on != null ? !!p.on : !s.conn.noToken; });
  function failOnce(s) {
    s.conn.failures++;
    if (s.conn.failures >= 3) { s.conn.state = "unreachable"; s.conn.retryAt = 0; return; }
    s.conn.state = "reconnecting";
    s.conn.retryAt = s.clock.now + BACKOFF[Math.min(s.conn.failures, BACKOFF.length - 1)] * 1000;
  }
  function reconnect(s) {
    if (s.sim.unreachable) return;
    s.conn.state = "connecting";
    Sim.later(700, () => {
      if (s.sim.offline || s.sim.unreachable) return;
      const wasAway = s.clock.now - s.conn.lastOnline >= 900 || s.conn.failures > 0;
      s.conn.state = "online"; s.conn.failures = 0; s.conn.retryAt = 0;
      if (Sim.flushOutbox) Sim.flushOutbox(s);
      if (wasAway && Sim.catchUp) Sim.catchUp(s);
    });
  }
  Sim.reconnect = reconnect;

  // ------------------------------------------------------------------ the ticker
  const tickHooks = [];
  Sim.onTick = (fn) => tickHooks.push(fn);
  let tickTimer = null;
  Sim.tick = function () {
    const s = Sim.state; if (!s) return;
    const dt = 1000 * Sim.speed;
    s.clock.now += dt; s.clock.ticks++;
    // reconnect backoff
    if (s.conn.state === "reconnecting" && s.conn.retryAt && s.clock.now >= s.conn.retryAt) {
      if (s.sim.offline || s.sim.unreachable) failOnce(s); else reconnect(s);
    }
    for (const fn of tickHooks) { try { fn(s, dt); } catch (e) { console.error(e); } }
    Sim.changed();
  };
  Sim.start = function () {
    if (!Sim.state) Sim.state = initialState();
    if (!tickTimer) tickTimer = setInterval(Sim.tick, 1000);
    Sim.changed();
  };
  Sim.stopTicker = function () { clearInterval(tickTimer); tickTimer = null; };

  // seeded random (stable demos)
  Sim.rand = function () { const s = Sim.state.sim; s.seed = (s.seed * 1103515245 + 12345) & 0x7fffffff; return (s.seed >> 8) / 8388608; };

  // ------------------------------------------------------------------ face state: truthfulStates ladder (face-spec.json)
  Sim.faceLabels = { idle: "Idle", listening: "Listening", thinking: "Thinking", talking: "Talking", working: "Working", happy: "Done", surprised: "Surprised",
    blocked: "Needs you", alert: "Urgent", sleeping: "Paused", offline: "Offline", approval: "Waiting for approval", using_tool: "Using a tool" };
  Sim.faceState = function (botId, s) {
    s = s || Sim.state;
    const b = H.bot(s, botId); if (!b) return "offline";
    const now = s.clock.now;
    if (b.archived || b.unavailable || s.conn.state === "unreachable" || s.conn.state === "reconnecting") return "offline";
    if (b.rt.alert) return "alert";
    if (s.approvals.some((a) => a.bot === b.id && (a.state === "pending" || a.state === "waiting-phone" || a.state === "pin-entry"))) return "approval";
    if (s.jobs.some((j) => j.bot === b.id && j.prompt && !j.prompt.answered && j.state === "needs-ok")) return "approval";
    if (s.questions.some((q) => q.bot === b.id && q.state === "pending" && q.blocking)) return "blocked";
    if (s.stop.active || b.paused || H.offSwitch(s, b.id)) return "sleeping";
    const v = s.voiceSession;
    if (v.state === "listening" && v.bot === b.id) return "listening";
    if (b.rt.streaming || (s.call && s.call.state === "live" && s.call.bot === b.id && !s.call.takenOver) || (v.state === "speaking" && v.bot === b.id)) return "talking";
    if (b.rt.tool) return "using_tool";
    if (s.jobs.some((j) => j.bot === b.id && (j.state === "running" || j.state === "starting"))) return "working";
    if (b.rt.thinking || (v.state === "thinking" && v.bot === b.id)) return "thinking";
    if (b.rt.happyUntil > now) return "happy";
    if (b.rt.surprisedUntil > now) return "surprised";
    return "idle";
  };

  // ------------------------------------------------------------------ selectors (read-only helpers for looks)
  const sel = (Sim.sel = {});
  sel.bot = (id) => H.bot(Sim.state, id);
  sel.bots = (opts) => Sim.state.bots.filter((b) => (opts && opts.all) || !b.archived);
  sel.archived = () => Sim.state.bots.filter((b) => b.archived);
  sel.pinned = () => Sim.state.bots.filter((b) => b.pinned && !b.archived);
  sel.face = (id) => Sim.faceState(id);
  sel.faceLabel = (state) => Sim.faceLabels[state] || state;
  sel.job = (id) => H.job(Sim.state, id);
  sel.approval = (id) => H.approval(Sim.state, id);
  sel.question = (id) => H.question(Sim.state, id);
  sel.chat = (bot) => H.chat(Sim.state, bot);
  sel.jobSeconds = (j) => j.startedAt ? Math.max(0, ((j.endedAt || Sim.now()) - j.startedAt) / 1000) : 0;
  sel.currentStep = (j) => (j.steps || []).find((x) => x.state === "current") || null;
  sel.stepSeconds = (j) => { const c = sel.currentStep(j); return c && c.startedAt ? Math.max(0, (Sim.now() - c.startedAt) / 1000) : sel.jobSeconds(j); };
  sel.jobsFor = (bot) => Sim.state.jobs.filter((j) => j.bot === bot);
  sel.liveJobs = () => Sim.state.jobs.filter((j) => ["starting", "running", "needs-ok", "needs-input", "on-call", "stopping", "laptop-offline", "paused"].includes(j.state));
  sel.queue = () => Sim.state.jobs.filter((j) => j.state === "queued" || j.state === "held").sort((a, b) => (a.priority || 9) - (b.priority || 9));
  sel.handled = () => Sim.state.jobs.filter((j) => ["done", "stopped", "failed"].includes(j.state)).sort((a, b) => (b.endedAt || 0) - (a.endedAt || 0));
  // Things waiting on the user, newest first.
  sel.needsYou = function (bot) {
    const s = Sim.state, out = [];
    s.approvals.forEach((a) => { if (["pending", "waiting-phone", "pin-entry", "checking"].includes(a.state)) out.push({ kind: "approval", id: a.id, bot: a.bot, title: a.action, at: a.createdAt || s.clock.now, ref: a }); });
    s.jobs.forEach((j) => { if (j.prompt && !j.prompt.answered && j.state === "needs-ok") out.push({ kind: "prompt", id: j.id, bot: j.bot, title: j.agent + " wants to " + j.prompt.text, at: j.prompt.at || s.clock.now, ref: j }); });
    s.questions.forEach((q) => { if (q.state === "pending") out.push({ kind: "question", id: q.id, bot: q.bot || null, source: q.source || null, title: q.text, at: q.askedAt, ref: q }); });
    s.inbox.conflicts.forEach((c) => { if (c.state === "pending") out.push({ kind: "conflict", id: c.id, bot: c.bot, title: c.text, at: c.at, ref: c }); });
    return out.filter((x) => !bot || x.bot === bot).sort((a, b) => b.at - a.at);
  };
  sel.needsCount = () => sel.needsYou().length;
  sel.inboxCounts = function () {
    const s = Sim.state;
    return {
      needs: sel.needsCount(),
      updates: s.inbox.updates.filter((u) => !u.done && !u.later && u.at > s.inbox.seenUpdatesAt).length,
      messages: s.inbox.threads.filter((t) => t.unread).length,
    };
  };
  // ActivityLine ladder: needs-OK > call > coding step > step > Starting > Thinking > Done (DESIGN §8.3)
  sel.activity = function (botId) {
    const s = Sim.state, b = H.bot(s, botId), now = s.clock.now;
    if (!b) return { text: "", tone: "muted" };
    const face = Sim.faceState(botId);
    if (b.archived) return { text: "Archived", tone: "muted", face };
    if (face === "offline") return { text: "Offline", tone: "muted", face };
    if (s.stop.active) return { text: "Paused · STOP is on", tone: "red", face };
    const ap = s.approvals.find((a) => a.bot === botId && ["pending", "waiting-phone", "pin-entry"].includes(a.state));
    if (ap) return { text: "Needs your OK: " + Sim.fmt.lowerFirst(ap.action), tone: "amber", face, ref: ap.id };
    const pj = s.jobs.find((j) => j.bot === botId && j.prompt && !j.prompt.answered && j.state === "needs-ok");
    if (pj) return { text: "Needs your OK: " + pj.agent + " wants to " + pj.prompt.text, tone: "amber", face, ref: pj.id };
    const q = s.questions.find((x) => x.bot === botId && x.state === "pending" && x.blocking);
    if (q) return { text: "Asked you: " + q.text, tone: "amber", face, ref: q.id };
    if (b.paused || H.offSwitch(s, botId)) return { text: "Paused · " + (H.offSwitch(s, botId) ? "Off switch on" : b.pausedWhy || "paused"), tone: "muted", face };
    if (s.call && s.call.state === "live" && s.call.bot === botId) return { text: "On a call with " + s.call.with + " · " + Sim.fmt.dur((now - s.call.startedAt) / 1000), tone: "live", face };
    if (s.voiceSession.state === "listening" && s.voiceSession.bot === botId) return { text: "Listening", tone: "live", face };
    if (b.rt.streaming) return { text: "Replying", tone: "live", face };
    const run = s.jobs.find((j) => j.bot === botId && j.state === "running");
    if (run) {
      const st = sel.currentStep(run);
      const quiet = run.lastEventAt ? (now - run.lastEventAt) / 1000 : 0;
      if (quiet > 30) return { text: "Still working · " + Sim.fmt.dur(sel.jobSeconds(run)), tone: "live", face, ref: run.id };
      return { text: (st ? st.text : run.title) + " · " + Sim.fmt.dur(sel.stepSeconds(run)), tone: "live", face, ref: run.id };
    }
    const lap = s.jobs.find((j) => j.bot === botId && j.state === "laptop-offline");
    if (lap) return { text: "Laptop offline: waiting for it to come back", tone: "muted", face, ref: lap.id };
    const st = s.jobs.find((j) => j.bot === botId && j.state === "starting");
    if (st) return { text: "Starting · " + Sim.fmt.dur(sel.jobSeconds(st)), tone: "live", face, ref: st.id };
    if (b.rt.thinking) return { text: "Thinking", tone: "live", face };
    if (b.rt.happyUntil > now) { const d = sel.handled().find((j) => j.bot === botId); return { text: "Done" + (d ? ": " + d.title : ""), tone: "ok", face }; }
    if (face === "using_tool") return { text: "Using a tool", tone: "live", face };
    return { text: "Ready", tone: "muted", face };
  };
  sel.comingUp = function (n) {
    const s = Sim.state, items = [];
    s.routines.filter((r) => r.on).forEach((r) => items.push({ kind: r.kind, id: r.id, title: r.name, bot: r.bot, at: r.nextAt }));
    if (s.modes.active && s.modes.until) items.push({ kind: "mode", id: "mode-end", title: s.modes.active + " ends → " + s.modes.next, at: s.modes.until });
    return items.filter((x) => x.at > s.clock.now).sort((a, b) => a.at - b.at).slice(0, n || 3);
  };
  sel.mode = function () {
    const m = Sim.state.modes;
    if (m.override) return { name: m.override.name, text: m.override.name + " until " + Sim.fmt.time(m.override.until), override: true, until: m.override.until, reason: "You turned it on" };
    if (!m.active || m.active === "Free") return { name: "Free", text: "Free", reason: "No mode is on" };
    return { name: m.active, text: m.active + " until " + Sim.fmt.time(m.until) + " → " + m.next, until: m.until, next: m.next, reason: m.reason };
  };
  sel.connection = function () {
    const s = Sim.state, c = s.conn;
    const outbox = Object.values(s.chats).reduce((n, ch) => n + ch.messages.filter((m) => m.state === "waiting").length, 0);
    const pill = s.conn.client ? "Streaming from cindro-core · " + c.client.ms + " ms" : "Online · cindro-core " + s.core.version.split(".").slice(0, 2).join(".");
    const text = { online: pill, connecting: "Connecting…", reconnecting: "Reconnecting in " + Math.max(0, Math.ceil((c.retryAt - s.clock.now) / 1000)) + " s", unreachable: "cindro-core isn't reachable" }[c.state];
    return { state: c.state, text, pill, retryIn: Math.max(0, Math.ceil((c.retryAt - s.clock.now) / 1000)), failures: c.failures, outbox,
      caughtUp: c.caughtUp && c.caughtUp.until > Date.now() ? c.caughtUp : null,
      identity: c.identityChanged ? (H.platform(s) === "android" ? "soft" : "block") : null, noToken: c.noToken,
      details: { brain: s.core.brain, tools: s.tools.filter((t) => t.on).length, version: s.core.version, app: s.core.appVersion, latency: c.client ? c.client.ms : c.latency } };
  };
  sel.devicesDots = () => Sim.state.devices.filter((d) => !(d.id === "pixel" && Sim.state.phone.unpaired)).map((d) => ({ id: d.id, name: d.name, icon: d.icon, status: d.status }));
  // X5: { state: null | "waiting" | "needs-pin" | "pin", value }
  sel.pending = (key) => Sim.state.permissions.pending[key] || null;
  // X8: rows that only exist on the PC that runs Core. Hidden (never greyed) on a phone or a client PC.
  Sim.HOST_ONLY = ["hooks", "updates-apply", "unlock-approvals", "remote-machines", "proxmox", "webhook-token", "file-push", "extension-pair", "stop-resume-desktop"];
  sel.hidden = (key) => Sim.HOST_ONLY.includes(key) && (H.platform(Sim.state) === "android" || !!Sim.state.conn.client);
  sel.isCompact = () => H.platform(Sim.state) === "android" || Sim.state.win.mode === "docked";
  sel.level = () => Sim.state.settings.level;
  sel.detailed = () => Sim.state.settings.level === "detailed";
  sel.stopPreview = function () {
    const s = Sim.state, out = [];
    s.jobs.filter((j) => ["running", "starting", "needs-ok", "needs-input"].includes(j.state)).forEach((j) => out.push("Stop " + H.bot(s, j.bot).name + "'s task: " + Sim.fmt.lowerFirst(j.title)));
    if (s.call && s.call.state === "live") out.push("Hang up " + H.bot(s, s.call.bot).name + "'s call with " + s.call.with);
    out.push("Pause all " + sel.bots().length + " bots and " + s.routines.filter((r) => r.on).length + " routines until you resume");
    return out;
  };
  sel.toasts = () => Sim.state.ui.toasts;
  sel.notifications = () => Sim.state.notifications;
  sel.botApp = (bot) => Sim.state.apps.find((a) => a.bot === bot) || { bot, state: "none" };
  sel.liveCard = (id) => Sim.state.liveCards.find((c) => c.id === id);
  sel.homeCards = () => Sim.state.liveCards.filter((c) => c.onHome).sort((a, b) => a.order - b.order);
  sel.greeting = function () { const h = new Date(Sim.now()).getHours(); return (h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening") + ", " + Sim.state.user.name; };
  // Global search (Ctrl K): grouped results for a query.
  sel.search = function (q) {
    const s = Sim.state; q = String(q || "").trim().toLowerCase();
    if (!q) return { query: "", groups: [], sources: [] };
    const hit = (t) => String(t || "").toLowerCase().includes(q);
    const groups = [];
    const add = (name, items) => { if (items.length) groups.push({ name, items: items.slice(0, 5) }); };
    const chatHits = [];
    Object.values(s.chats).forEach((c) => c.messages.forEach((m) => { if (m.text && hit(m.text)) chatHits.push({ title: H.bot(s, c.bot).name + ": " + m.text.slice(0, 80), go: "chat", params: { bot: c.bot }, bot: c.bot, at: m.at }); }));
    add("Chats", chatHits);
    add("Bots", s.bots.filter((b) => hit(b.name) || hit(b.role)).map((b) => ({ title: b.name + " · " + b.role, go: "bot-panel", params: { bot: b.id }, bot: b.id })));
    add("Memories", s.memories.filter((m) => hit(m.text)).map((m) => ({ title: m.text, go: "set-memory", params: { id: m.id } })));
    add("Skills", s.skills.filter((k) => hit(k.name) || hit(k.about)).map((k) => ({ title: k.name + " · " + k.about, go: "set-skills", params: { id: k.id } })));
    add("Tasks", s.jobs.filter((j) => hit(j.title)).map((j) => ({ title: j.title, go: "now", params: { job: j.id }, bot: j.bot })));
    add("Notes", s.notes.filter((n) => hit(n.title) || hit(n.text)).map((n) => ({ title: n.title + " · " + n.text.slice(0, 60), go: "bot-panel", params: { bot: n.bot, tab: "library" } })));
    const setHits = (Sim.inventory ? Sim.inventory.screens : []).filter((x) => x.group === "Settings" && (hit(x.name) || hit(x.purpose))).map((x) => ({ title: x.name, go: x.id }));
    add("Settings", setHits);
    add("Commands", s.commands.filter((c) => hit(c.name) || hit(c.about)).map((c) => ({ title: c.name + " · " + c.about, act: "chat.slashPick", arg: { bot: "cindro", item: c.name } })));
    return { query: q, groups, sources: ["Chats", "Bots", "Memories", "Skills", "Tasks", "Notes", "Settings", "Commands"] };
  };
  sel.errors = () => Sim.errorOrder.map((code) => Object.assign({ code }, Sim.errors[code]));
  sel.phoneTime = () => Sim.fmt.clock(Sim.now());
  sel.unreadNotifications = () => Sim.state.notifications.filter((n) => !n.read && !n.ongoing).length;
})();
