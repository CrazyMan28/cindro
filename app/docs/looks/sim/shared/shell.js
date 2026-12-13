// The prototype chrome around the device: toolbar, Screens menu, All features panel, Simulate menu,
// device frames (Windows desktop or Android phone), scale-to-fit, hash routing, the render loop
// (a small DOM morph so focus, caret, scroll and face animations survive every tick) and event
// delegation. Looks plug in with Sim.registerLook(...). See CONTRACT.md.
(function () {
  "use strict";
  const Sim = window.Sim;
  const esc = Sim.esc, raw = Sim.raw;
  const inv = () => Sim.inventory;
  const parse = (v) => { if (!v) return {}; try { const o = JSON.parse(v); return o && typeof o === "object" ? o : {}; } catch (e) { return {}; } };

  // ------------------------------------------------------------------ looks
  Sim.looks = Sim.looks || {};
  Sim.registerLook = function (look) {
    if (!look || !look.id) throw new Error("registerLook needs an id");
    const prev = Sim.looks[look.id];
    const L = Object.assign({ name: look.id, fonts: [], theme: "auto", css: "", screens: {}, overlays: {}, frame: null, system: {}, parts: [] }, prev || {}, look);
    L.screens = Object.assign({}, prev && prev.screens, look.screens);
    L.overlays = Object.assign({}, prev && prev.overlays, look.overlays);
    L.system = Object.assign({}, prev && prev.system, look.system);
    Sim.looks[look.id] = L;
    if (look.css) injectCSS("look-css-" + look.id, look.css);
    (look.fonts || []).forEach(addFont);
    schedule();
    return L;
  };
  // Part files add screens/overlays to a look that is already registered.
  Sim.extendLook = function (id, part) {
    const L = Sim.looks[id]; if (!L) { Sim.registerLook(Object.assign({ id }, part)); return; }
    Object.assign(L.screens, part.screens || {}); Object.assign(L.overlays, part.overlays || {}); Object.assign(L.system, part.system || {});
    if (part.frame) L.frame = Object.assign({}, L.frame || {}, part.frame);
    if (part.css) injectCSS("look-css-" + id + "-" + Object.keys(L.screens).length, part.css);
    schedule();
  };
  function injectCSS(id, css) {
    let el = document.getElementById(id);
    if (!el) { el = document.createElement("style"); el.id = id; document.head.appendChild(el); }
    el.textContent = css;
  }
  function addFont(url) {
    if (typeof url !== "string" || !/^https:\/\/fonts\.googleapis\.com\//.test(url)) { console.warn("Sim: fonts only from fonts.googleapis.com", url); return; }
    if (document.querySelector('link[href="' + url.replace(/"/g, "") + '"]')) return;
    const l = document.createElement("link"); l.rel = "stylesheet"; l.href = url; document.head.appendChild(l);
  }
  function loadScript(src) {
    return new Promise((res) => {
      const sc = document.createElement("script"); sc.src = src;
      sc.onload = () => res(true); sc.onerror = () => { console.warn("Sim: could not load", src); res(false); };
      document.head.appendChild(sc);
    });
  }
  Sim.loadParts = function (dir, files) { return (files || []).reduce((p, f) => p.then(() => loadScript("looks/" + dir + "/" + f)), Promise.resolve()); };

  let look = null, lookMissing = null;
  Sim.currentLook = () => look;

  // ------------------------------------------------------------------ theme and motion
  Sim.applyTheme = function () {
    const cfg = Sim.config || {};
    const pref = cfg.theme || (look && look.theme) || "auto";
    let t;
    if (pref === "dark" || pref === "light") t = pref;
    else {
      const st = Sim.state && Sim.state.settings.theme;
      const v = document.documentElement.getAttribute("data-theme");
      if (st === "dark" || st === "light") t = st;
      else if (v === "dark" || v === "light") t = v;
      else t = window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }
    Sim.theme = t;
    if (document.documentElement.getAttribute("data-look-theme") !== t) document.documentElement.setAttribute("data-look-theme", t);
    schedule();
  };
  Sim.applyMotion = function () {
    const st = Sim.state ? Sim.state.settings.reducedMotion : "system";
    const sys = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
    const on = st === "on" || st === true || (st === "system" && sys);
    document.documentElement.setAttribute("data-reduced-motion", on ? "on" : "off");
    schedule();
  };

  // ------------------------------------------------------------------ DOM morph
  const KEEP_CLASSES = ["sim-holding", "simx-hl"];
  const keyOf = (n) => (n.nodeType === 1 ? n.getAttribute("data-key") || n.id || null : null);
  function morphInto(el, html) {
    const tpl = document.createElement(el.tagName === "svg" ? "div" : el.tagName);
    tpl.innerHTML = html;
    morphChildren(el, tpl);
  }
  function morphChildren(a, b) {
    const bKids = Array.prototype.slice.call(b.childNodes);
    const keyed = new Map();
    Array.prototype.forEach.call(a.childNodes, (n) => { const k = keyOf(n); if (k) keyed.set(k, n); });
    let i = 0;
    for (const bn of bKids) {
      const cur = a.childNodes[i];
      const k = keyOf(bn);
      let match = null;
      if (k) { const m = keyed.get(k); if (m && m.nodeName === bn.nodeName) { match = m; keyed.delete(k); } }
      else if (cur && !keyOf(cur) && cur.nodeType === bn.nodeType && cur.nodeName === bn.nodeName) match = cur;
      if (match) { if (match !== cur) a.insertBefore(match, cur || null); patch(match, bn); }
      else a.insertBefore(bn, cur || null);
      i++;
    }
    while (a.childNodes.length > i) a.removeChild(a.lastChild);
  }
  function patch(el, nb) {
    if (el.nodeType === 3 || el.nodeType === 8) { if (el.nodeValue !== nb.nodeValue) el.nodeValue = nb.nodeValue; return; }
    if (el.nodeType !== 1) return;
    const tag = el.nodeName;
    // attributes
    const oldA = el.attributes, newA = nb.attributes;
    for (let j = oldA.length - 1; j >= 0; j--) {
      const n = oldA[j].name;
      if (!nb.hasAttribute(n)) {
        if ((n === "open" && tag === "DETAILS") || n === "data-last" || n === "data-was") continue;
        if (n === "class") { const keep = KEEP_CLASSES.filter((c) => el.classList.contains(c)); el.setAttribute("class", keep.join(" ")); if (!keep.length) el.removeAttribute("class"); continue; }
        el.removeAttribute(n);
      }
    }
    for (let j = 0; j < newA.length; j++) {
      const n = newA[j].name; let v = newA[j].value;
      if (n === "open" && tag === "DETAILS") { if (!el.hasAttribute("data-was")) { el.setAttribute("open", ""); } continue; }
      if (n === "class") { const keep = KEEP_CLASSES.filter((c) => el.classList.contains(c) && !(" " + v + " ").includes(" " + c + " ")); if (keep.length) v = v + " " + keep.join(" "); }
      if (el.getAttribute(n) !== v) el.setAttribute(n, v);
    }
    if (tag === "DETAILS") el.setAttribute("data-was", "");
    // form values: never touch the field you are typing in
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
      const focused = document.activeElement === el;
      if (tag === "INPUT" && (el.type === "checkbox" || el.type === "radio")) { const c = nb.hasAttribute("checked"); if (el.checked !== c) el.checked = c; }
      else if (!focused) {
        const v = tag === "TEXTAREA" ? nb.textContent : tag === "SELECT" ? selectedOf(nb) : nb.getAttribute("value");
        if (v != null && el.value !== v && el.getAttribute("data-last") !== v) el.value = v;
        if (v != null) el.setAttribute("data-last", v);
      }
      if (tag === "TEXTAREA") return;
      if (tag === "SELECT") { morphChildren(el, nb); const v = selectedOf(nb); if (v != null && !focused) el.value = v; return; }
      return;
    }
    if (el.hasAttribute("data-morph-skip")) return;
    morphChildren(el, nb);
  }
  function selectedOf(sel) { const o = sel.querySelector("option[selected]") || sel.querySelector("option"); return o ? (o.getAttribute("value") != null ? o.getAttribute("value") : o.textContent) : null; }
  Sim.morph = morphInto;

  // ------------------------------------------------------------------ attribute helpers for looks
  const A = {
    go: (screen, params) => raw('data-go="' + esc(screen) + '"' + (params ? ' data-params="' + Sim.attrJSON(params) + '"' : "")),
    act: (name, arg) => raw('data-act="' + esc(name) + '"' + (arg ? ' data-arg="' + Sim.attrJSON(arg) + '"' : "")),
    overlay: (id, params) => raw('data-overlay="' + esc(id) + '"' + (params ? ' data-params="' + Sim.attrJSON(params) + '"' : "")),
    close: (id) => raw('data-close="' + esc(id || "") + '"'),
    hold: (name, arg, label) => raw('data-hold="' + esc(name) + '"' + (arg ? ' data-arg="' + Sim.attrJSON(arg) + '"' : "") + (label ? ' data-hold-label="' + esc(label) + '"' : "")),
    input: (name, arg) => raw('data-input-act="' + esc(name) + '"' + (arg ? ' data-arg="' + Sim.attrJSON(arg) + '"' : "")),
    copy: (text) => raw('data-copy="' + esc(text) + '"'),
    feature: (...ids) => raw('data-feature="' + esc(ids.join(" ")) + '"'),
  };
  Sim.attrs = A;

  // ------------------------------------------------------------------ banners and toasts (shared mechanisms)
  const I = (n, z) => Sim.icon(n, z || 18);
  function btn(label, attrs, kind) { return '<button type="button" class="sim-bbtn' + (kind ? " sim-bbtn-" + kind : "") + '" ' + attrs + ">" + esc(label) + "</button>"; }
  function bannerHTML() {
    const s = Sim.state, c = Sim.sel.connection(), out = [];
    const b = (key, tone, icon, text, acts) => out.push('<div class="sim-banner sim-banner-' + tone + '" data-key="bn-' + key + '" role="' + (tone === "red" ? "alert" : "status") + '">' + I(icon) + '<span class="sim-banner-text">' + text + '</span><span class="sim-banner-acts">' + (acts || "") + "</span></div>");
    if (s.stop.active) b("stop", "red", "stop", s.stop.resuming ? "Resuming… approve on your phone" : "Everything is stopped" + (Sim.helpers.platform(s) === "windows" ? " · Resume on your phone" : ""), s.stop.resuming ? "" : btn("Resume", A.act("stop.resume"), "light"));
    if (c.state === "reconnecting" || c.state === "connecting") {
      const t = c.state === "connecting" ? "Connecting…" : "Offline · Reconnecting in " + c.retryIn + " s";
      const extra = (c.outbox ? " · " + Sim.fmt.plural(c.outbox, "message") + " waiting to send" : "") + " · Showing what you had " + esc(Sim.fmt.ago(s.conn.lastOnline));
      b("offline", "red", "wifi-off", esc(t) + extra, c.state === "connecting" ? "" : btn("Retry now", A.act("conn.retry"), "light"));
    }
    if (c.identity === "block") b("identity", "red", "key", "Your server's key changed. Pair again to keep going.", btn("Pair again", A.act("conn.pairAgain"), "light") + btn("Check", A.act("conn.checkKey"), "ghost"));
    if (c.identity === "soft") b("identity", "amber", "key", "Your server's key changed", btn("Check", A.act("conn.checkKey"), "ghost"));
    if (c.noToken) b("token", "amber", "lock", "Signed out of Cindro Core", btn("Sign in again", A.act("conn.noToken", { on: false }), "ghost"));
    if (c.caughtUp) b("caught", "ok", "check", "Caught up · " + c.caughtUp.count + " new", "");
    return out.length ? '<div class="sim-banners" data-key="sim-banners">' + out.join("") + "</div>" : '<div class="sim-banners sim-banners-empty" data-key="sim-banners"></div>';
  }
  function toastsHTML() {
    const ts = Sim.state.ui.toasts;
    return '<div class="sim-toasts" aria-live="polite" data-key="sim-toasts">' + ts.map((t) =>
      '<div class="sim-toast sim-toast-' + esc(t.kind) + '" data-key="' + esc(t.id) + '" role="status">' + I(t.kind === "ok" ? "check-circle" : t.kind === "error" ? "x-circle" : t.kind === "warn" ? "alert" : "info") +
      '<span class="sim-toast-text">' + esc(t.text) + "</span>" + (t.action ? btn(t.action.label, A.act(t.action.act, t.action.arg || {}), "ghost") : "") +
      '<button type="button" class="sim-toast-x" aria-label="Dismiss" ' + A.act("ui.dismissToast", { id: t.id }) + ">" + I("x", 16) + "</button></div>").join("") + "</div>";
  }

  // ------------------------------------------------------------------ ctx
  const CHROMELESS = new Set(["wake", "connect", "setup-chat", "phone-pair-scanner", "phone-setup", "core-unreachable", "an-home-screen", "win-desktop"]);
  const X9_EXEMPT = new Set(["wake", "connect", "core-unreachable", "win-desktop", "an-home-screen"]);
  const NAV_META = { home: ["Home", "home"], bots: ["Bots", "bots"], "inbox-needs-you": ["Inbox", "inbox"], lens: ["Search", "search"], "set-you": ["Settings", "settings"], "an-more": ["More", "grid"] };
  const DESK_OV = new Set(["win-tray-menu", "win-toast", "summon-bar", "popout-card", "driving-overlay", "consent-prompt"]);
  let renderFlags = { banners: false, toasts: false };
  function makeCtx(screen, params, extra) {
    const s = Sim.state, platform = s.meta.platform;
    const ctx = Object.assign({
      platform, isWindows: platform === "windows", isAndroid: platform === "android",
      state: s, data: s, sel: Sim.sel, screen, params: params || {}, config: Sim.config || {}, theme: Sim.theme, look,
      info: inv().screens.find((x) => x.id === screen) || inv().overlays.find((x) => x.id === screen) || null,
      inventory: inv(), chromeless: CHROMELESS.has(screen), compact: Sim.sel.isCompact(), detailed: Sim.sel.detailed(),
      face: Sim.face, faceFor: Sim.faceFor, icon: Sim.icon, esc: Sim.esc, h: Sim.h, raw: Sim.raw, fmt: Sim.fmt, now: Sim.now(),
      go: A.go, act: A.act, overlay: A.overlay, close: A.close, hold: A.hold, input: A.input, copy: A.copy, feature: A.feature,
      pending: Sim.sel.pending, hidden: Sim.sel.hidden,
      nav: (inv().nav[platform] || []).map((id) => ({ id, label: (NAV_META[id] || [id])[0], icon: (NAV_META[id] || [0, "circle"])[1],
        active: id === screen || (id === "inbox-needs-you" && /^inbox-/.test(screen)) || (id === "set-you" && /^set-/.test(screen)) || (id === "bots" && /^bot-/.test(screen)),
        badge: id === "inbox-needs-you" ? Sim.sel.needsCount() : 0 })),
      settingsSections: inv().nav.settingsSections, stageTabs: inv().nav.stageTabs, inboxSegments: inv().nav.inboxSegments,
      banners: () => { renderFlags.banners = true; return raw(bannerHTML()); },
      toasts: () => { renderFlags.toasts = true; return raw(toastsHTML()); },
      windowButtons: () => raw('<span class="sim-winbtns">' +
        '<button type="button" class="sim-winbtn" aria-label="Dock to the side" ' + A.act("win.dock") + ">" + I("dock-right", 16) + "</button>" +
        '<button type="button" class="sim-winbtn" aria-label="Minimize" ' + A.act("win.minimize") + ">" + I("window-min", 16) + "</button>" +
        '<button type="button" class="sim-winbtn" aria-label="Maximize" ' + A.act("win.maximize") + ">" + I(s.win.mode === "maximized" ? "window-restore" : "window-max", 16) + "</button>" +
        '<button type="button" class="sim-winbtn sim-winbtn-close" aria-label="Close to the tray" ' + A.act("win.close") + ">" + I("x", 16) + "</button></span>"),
      renderScreen: (id, p) => raw(screenBody(id, p || Sim.screenParams(id))),
    }, extra || {});
    return ctx;
  }
  Sim.makeCtx = makeCtx;

  function generic(id, kind) {
    const it = inv().screens.find((x) => x.id === id) || inv().overlays.find((x) => x.id === id);
    const dbg = Sim.looks._debug;
    const fn = dbg && (kind === "overlay" ? dbg.overlays[id] || dbg.overlays["*"] : dbg.screens[id] || dbg.screens["*"]);
    const note = look && look.id !== "_debug" ? '<p class="sim-generic-note">' + I("info", 16) + "Not drawn in " + esc(look.name) + " yet. This is the plain stand-in.</p>" : "";
    if (fn && look !== dbg) { try { return note + String(fn(makeCtx(id, kind === "overlay" ? currentOvParams(id) : Sim.state.ui.params))); } catch (e) { console.error(e); } }
    return '<div class="sim-generic">' + note + "<h2>" + esc(it ? it.name : id) + "</h2><p>" + esc(it ? it.purpose : "") + "</p>" +
      (it ? "<ul>" + it.shows.map((x) => "<li>" + esc(x) + "</li>").join("") + "</ul>" : "") +
      (kind === "overlay" ? '<button type="button" class="sim-bbtn" ' + A.close(id) + ">Close</button>" : "") + "</div>";
  }
  function currentOvParams(id) { const o = Sim.state.ui.overlays.find((x) => x.id === id); return o ? o.params : {}; }

  function safeRender(fn, ctx, label) {
    try { const out = fn(ctx); return out == null ? "" : String(out); }
    catch (e) { console.error("Sim: " + label + " failed to draw", e); return '<div class="sim-generic sim-generic-error"><h2>Couldn\'t draw ' + esc(label) + "</h2><p>" + esc(e && e.message) + "</p></div>"; }
  }
  function screenBody(id, params) {
    const fn = look && look.screens[id];
    const ctx = makeCtx(id, params);
    return fn ? safeRender(fn, ctx, id) : generic(id, "screen");
  }

  // ------------------------------------------------------------------ device rendering
  const W = { w: 1440, h: 900, task: 48 }, P = { w: 390, h: 844, bezel: 12 };
  function effectiveScreen(s) {
    let id = s.ui.screen;
    if (s.conn.state === "unreachable" && !X9_EXEMPT.has(id)) id = "core-unreachable";
    return id;
  }
  function overlaysFor(layer) {
    const s = Sim.state, plat = s.meta.platform;
    return s.ui.overlays.filter((o) => {
      const ov = inv().overlays.find((x) => x.id === o.id);
      if (ov && !ov.platforms.includes(plat)) return false;
      const isSys = /^an-/.test(o.id), isDesk = DESK_OV.has(o.id);
      return layer === "system" ? isSys : layer === "desk" ? isDesk : !isSys && !isDesk;
    });
  }
  function overlayHTML(o, top) {
    const fn = (look && look.overlays[o.id]) || SYS[o.id];
    const ctx = makeCtx(o.id, o.params);
    const body = fn ? safeRender(fn, ctx, o.id) : generic(o.id, "overlay");
    const ov = inv().overlays.find((x) => x.id === o.id);
    return '<div class="sim-ov sim-ov-' + esc(o.id) + (top ? " sim-ov-top" : "") + '" data-key="ov-' + esc(o.id) + '" data-ov="' + esc(o.id) + '" role="dialog" aria-modal="' + (top ? "true" : "false") + '" aria-label="' + esc(ov ? ov.name : o.id) + '">' + body + "</div>";
  }
  function layer(name, list) {
    const all = Sim.state.ui.overlays, topId = all.length ? all[all.length - 1].id : null;
    return '<div class="sim-layer sim-layer-' + name + '" data-key="layer-' + name + '">' + list.map((o) => overlayHTML(o, o.id === topId)).join("") + "</div>";
  }
  function appContent(s) {
    const id = effectiveScreen(s), params = id === s.ui.screen ? s.ui.params : { from: s.ui.screen };
    renderFlags = { banners: false, toasts: false };
    const body = '<div class="sim-screen" data-key="screen-' + esc(id) + "-" + esc(params.bot || params.id || "") + '" data-screen="' + esc(id) + '">' + screenBody(id, params) + "</div>";
    const ctx = makeCtx(id, params);
    const fr = look && look.frame && look.frame[s.meta.platform];
    let html = fr ? safeRender((c) => fr(c, raw(body)), ctx, "frame") : defaultFrame(ctx, body);
    if (!renderFlags.banners && id !== "core-unreachable") html = '<div class="sim-banner-float">' + bannerHTML() + "</div>" + html;
    html += layer("app", overlaysFor("app"));
    if (!renderFlags.toasts) html += toastsHTML();
    return html;
  }
  function defaultFrame(ctx, body) {
    if (ctx.isWindows) return '<div class="sim-dframe"><div class="sim-dtitle"><span class="sim-dtitle-name">' + Sim.face("#7c5cff", "circle", Sim.faceState("cindro"), 18) + " Cindro</span>" + ctx.windowButtons() + '</div><div class="sim-dbody">' + body + "</div></div>";
    return '<div class="sim-dframe sim-dframe-phone">' + body + "</div>";
  }

  function windowsHTML(s) {
    const id = s.ui.screen, mode = id === "dock" ? "docked" : s.win.mode;
    const showWin = s.win.state === "shown" && id !== "win-desktop";
    const deskFn = look && look.screens["win-desktop"];
    const desk = id === "win-desktop" && deskFn ? safeRender(deskFn, makeCtx("win-desktop", s.ui.params), "win-desktop") : defaultDesktop(s);
    let h = '<div class="simx-win" data-key="dev-win" style="width:' + W.w + "px;height:" + W.h + 'px">';
    h += '<div class="simx-wall" data-key="wall"' + (id === "win-desktop" ? ' data-screen="win-desktop"' : "") + ">" + desk + "</div>";
    if (showWin) h += '<div class="simx-window simx-window-' + mode + (s.win.focused ? "" : " simx-window-blur") + '" data-key="appwin" data-look="' + esc(look ? look.id : "") + '">' + appContent(s) + "</div>";
    h += layer("desk", overlaysFor("desk"));
    if (s.ui.osToast) h += osToastHTML(s);
    h += taskbarHTML(s) + "</div>";
    return h;
  }
  function androidHTML(s) {
    const id = s.ui.screen;
    let inner;
    if (s.phone.locked) inner = sysRender("lockScreen", s) ;
    else if (!s.phone.appOpen || id === "an-home-screen") inner = look && look.screens["an-home-screen"] ? '<div class="sim-screen" data-key="screen-launcher" data-screen="an-home-screen">' + safeRender(look.screens["an-home-screen"], makeCtx("an-home-screen", s.ui.params), "an-home-screen") + "</div>" : '<div class="sim-screen" data-key="screen-launcher" data-screen="an-home-screen">' + SYSDEF.launcher(makeCtx("an-home-screen", {})) + "</div>";
    else inner = appContent(s);
    let h = '<div class="simx-phone" data-key="dev-phone"><div class="simx-phone-screen" style="width:' + P.w + "px;height:" + P.h + 'px" data-look="' + esc(look ? look.id : "") + '">';
    h += statusBarHTML(s);
    h += '<div class="simx-app' + (s.phone.locked ? " simx-app-locked" : "") + '" data-key="phone-app">' + inner + "</div>";
    h += layer("system", overlaysFor("system"));
    if (s.phone.headsUp && !Sim.hasOverlay("an-shade")) h += headsUpHTML(s);
    h += '<div class="simx-gesture" data-key="gesture"><button type="button" class="simx-gback" aria-label="Back" ' + A.act("nav.back") + ">" + I("chevron-left", 18) + '</button><button type="button" class="simx-gpill" aria-label="Go to the home screen" ' + A.act("app.close") + '><span></span></button><span class="simx-gspace"></span></div>';
    h += "</div></div>";
    return h;
  }
  function sysRender(name, s) {
    const fn = look && look.system[name];
    const ctx = makeCtx(s.ui.screen, s.ui.params);
    return fn ? safeRender(fn, ctx, name) : SYSDEF[name](ctx);
  }

  // ------------------------------------------------------------------ OS pieces (defaults; a look may replace any of them)
  const fmt = Sim.fmt;
  const botFace = (id, z) => { const b = Sim.sel.bot(id); return b ? Sim.faceFor(b, z) : Sim.face("#7c5cff", "circle", "idle", z); };
  function noteActions(n) { return (n.actions || []).slice(0, 3).map((a) => btn(a.label, A.act(a.act, a.arg || {}) + " " + "data-dismiss-note", "ghost")).join(""); }
  function osToastHTML(s) {
    const n = s.notifications.find((x) => x.id === s.ui.osToast.id); if (!n) return "";
    const fn = look && (look.system.osToast || look.overlays["win-toast"]);
    const ctx = makeCtx("win-toast", { mode: "toast", id: n.id, note: n });
    const body = fn ? safeRender(fn, ctx, "win-toast") : SYSDEF.osToast(ctx);
    return '<div class="simx-ostoast" data-key="ostoast-' + esc(n.id) + '" role="status">' + body + "</div>";
  }
  function headsUpHTML(s) {
    const n = s.notifications.find((x) => x.id === s.phone.headsUp); if (!n) return "";
    const ctx = makeCtx("an-shade", { mode: "heads-up", id: n.id, note: n });
    const fn = look && look.system.headsUp;
    return '<div class="simx-headsup" data-key="hu-' + esc(n.id) + '" role="status">' + (fn ? safeRender(fn, ctx, "heads-up") : SYSDEF.headsUp(ctx)) + "</div>";
  }
  function redact(n) { return Sim.state.phone.locked && (n.channel === "Needs you" || n.approval) ? { title: (Sim.sel.bot(n.bot) || { name: "Cindro" }).name + " needs your OK", text: "Unlock to see what it is" } : n; }
  const SYSDEF = {
    osToast(ctx) {
      const n = ctx.params.note, b = Sim.sel.bot(n.bot);
      return '<div class="simx-wnote"><div class="simx-wnote-app">' + Sim.icon("sparkle", 14) + ' Cindro<button type="button" class="simx-wnote-x" aria-label="Dismiss" ' + A.act("ui.dismissOsToast") + ">" + I("x", 14) + '</button></div><div class="simx-wnote-main" ' + A.act("notification.open", { id: n.id }) + ' role="button" tabindex="0">' + (b ? Sim.faceFor(b, 36) : "") + "<div><strong>" + esc(n.title) + "</strong><p>" + esc(n.text || "") + '</p></div></div><div class="simx-wnote-acts">' + noteActions(n) + "</div></div>";
    },
    headsUp(ctx) {
      const n = ctx.params.note, r = redact(n);
      return '<div class="simx-anote"><button type="button" class="simx-anote-main" ' + A.act("notification.open", { id: n.id }) + ">" + botFace(n.bot, 32) + '<span><span class="simx-anote-app">Cindro · ' + esc(n.channel) + "</span><strong>" + esc(r.title) + "</strong><span>" + esc(r.text || "") + "</span></span></button>" + (ctx.state.phone.locked ? "" : '<div class="simx-anote-acts">' + noteActions(n) + "</div>") + "</div>";
    },
    lockScreen(ctx) {
      const s = ctx.state, d = new Date(s.clock.now);
      const notes = s.notifications.filter((n) => !n.read || n.ongoing).slice(0, 4);
      return '<div class="simx-lock"><div class="simx-lock-time">' + esc(fmt.clock24 ? fmt.clock24(s.clock.now) : fmt.clock(s.clock.now)) + '</div><div class="simx-lock-date">' + esc(d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })) + "</div>" +
        '<div class="simx-lock-notes">' + notes.map((n) => { const r = redact(n); return '<button type="button" class="simx-lock-note" ' + A.act("notification.open", { id: n.id }) + ">" + botFace(n.bot, 28) + "<span><strong>" + esc(r.title) + "</strong><span>" + esc(r.text || "") + "</span></span></button>"; }).join("") + "</div>" +
        '<button type="button" class="simx-lock-unlock" ' + A.act("phone.unlock") + ">" + I("fingerprint", 28) + "<span>Touch to unlock</span></button></div>";
    },
    launcher(ctx) {
      const s = ctx.state;
      const cards = s.liveCards.filter((c) => c.onPhone || c.onHome).slice(0, 2);
      const f = Sim.faceState("cindro"), act = Sim.sel.activity("cindro");
      const apps = [["Cindro", "sparkle", A.act("app.open")], ["Phone", "call", ""], ["Messages", "message", ""], ["Chrome", "globe", ""], ["Camera", "camera", ""], ["Settings", "settings", ""]];
      return '<div class="simx-launch"><div class="simx-launch-time">' + esc(fmt.clock(s.clock.now)) + "</div>" +
        '<button type="button" class="simx-widget simx-widget-face" ' + A.act("app.open", { screen: "chat", params: { bot: "cindro" } }) + ' data-feature="C.bot-face-widget">' + Sim.face("#7c5cff", "circle", f, 64) + "<span><strong>Cindro</strong><span>" + esc(act.text) + "</span></span></button>" +
        (s.phone.previewsWiped ? '<div class="simx-widget simx-widget-wiped">' + I("eye-off") + "<span>Previews were wiped when this phone was unpaired</span></div>" :
          cards.map((c) => '<button type="button" class="simx-widget" data-feature="C.live-widgets-home C.launcher-preview-widget" ' + A.act("app.open", { screen: "stage-canvas", params: { bot: c.bot || "cindro" } }) + "><strong>" + esc(c.title) + "</strong><span>" + esc(c.summary || c.text || "") + '</span><span class="simx-widget-age">Updated ' + esc(fmt.ago(c.updatedAt || s.clock.now)) + "</span></button>").join("")) +
        '<div class="simx-launch-apps">' + apps.map((a) => a[2] ? '<button type="button" class="simx-app-icon" ' + a[2] + ' data-feature="C.deep-links"><span>' + I(a[1], 26) + "</span>" + esc(a[0]) + "</button>" : '<span class="simx-app-icon simx-app-icon-off"><span>' + I(a[1], 26) + "</span>" + esc(a[0]) + "</span>").join("") + "</div></div>";
    },
  };
  // Default renderers for OS-level overlays a look may skip.
  const SYS = {
    "an-shade"(ctx) {
      const s = ctx.state, groups = {};
      s.notifications.forEach((n) => { (groups[n.channel] = groups[n.channel] || []).push(n); });
      const tiles = [["Wi-Fi", "wifi", true], ["Bluetooth", "bluetooth", true], ["Torch", "flashlight", false], ["Cindro", "sparkle", true]];
      return '<div class="simx-shade" data-feature="C.fcm-push C.bg-connection-service C.routed-notifications"><div class="simx-shade-head"><span>' + esc(fmt.clock(s.clock.now)) + '</span><button type="button" class="simx-shade-close" aria-label="Close" ' + A.act("shade.close") + ">" + I("chevron-up") + "</button></div>" +
        '<div class="simx-tiles">' + tiles.map((t) => t[0] === "Cindro" ? '<button type="button" class="simx-tile on" ' + A.act("qs.tap") + ">" + I(t[1]) + "<span>Talk to Cindro</span></button>" : '<span class="simx-tile' + (t[2] ? " on" : "") + '">' + I(t[1]) + "<span>" + t[0] + "</span></span>").join("") + "</div>" +
        Object.keys(groups).map((g) => '<div class="simx-shade-group"><h3>' + esc(g) + "</h3>" + groups[g].map((n) => { const r = redact(n);
          return '<div class="simx-shade-note' + (n.ongoing ? " ongoing" : "") + '" data-key="sn-' + esc(n.id) + '"><button type="button" class="simx-shade-main" ' + A.act("notification.open", { id: n.id }) + ">" + botFace(n.bot, 28) + "<span><strong>" + esc(r.title) + "</strong><span>" + esc(r.text || "") + '</span><span class="simx-shade-age">' + esc(fmt.ago(n.at)) + '</span></span></button><div class="simx-anote-acts">' + noteActions(n) +
            (n.ongoing ? "" : btn("Later", A.act("notification.later", { id: n.id }), "ghost") + btn("Not important", A.act("notification.notImportant", { id: n.id }), "ghost")) + "</div></div>"; }).join("") + "</div>").join("") +
        (s.notifications.length ? '<div class="simx-shade-foot">' + btn("Clear all", A.act("notification.clear"), "ghost") + "</div>" : '<p class="simx-shade-empty">No notifications</p>') + "</div>";
    },
    "win-tray-menu"(ctx) {
      const s = ctx.state, a = Sim.sel.activity("cindro");
      const top = Sim.sel.bots().map((b) => Sim.sel.activity(b.id)).find((x) => x.tone === "amber" || x.tone === "live") || a;
      return '<div class="simx-traymenu" role="menu" data-feature="N.tray-icon"><p class="simx-tray-line">' + esc(top.text) + "</p>" +
        '<button type="button" role="menuitem" ' + A.act("start.open") + ">" + I("app-window") + "Open Cindro</button>" +
        '<button type="button" role="menuitem" ' + A.act("summon.open") + ">" + I("keyboard") + "Summon (" + esc(s.summon.shortcut) + ")</button>" +
        '<button type="button" role="menuitem" ' + A.act("lock.desktop", { on: true }) + ">" + I("lock") + "Lock Cindro</button>" +
        '<button type="button" role="menuitem" class="simx-tray-stop" ' + A.hold("stop.all", null, "stop everything") + ">" + I("stop") + "Hold to STOP everything</button>" +
        '<button type="button" role="menuitem" ' + A.close("win-tray-menu") + ">" + I("x") + "Close menu</button></div>";
    },
    "win-toast"(ctx) {
      const s = ctx.state;
      if (ctx.params.mode === "toast") return SYSDEF.osToast(ctx);
      return '<div class="simx-center"><h3>Notifications</h3>' + s.notifications.slice(0, 6).map((n) => '<button type="button" class="simx-center-note" ' + A.act("notification.open", { id: n.id }) + ">" + botFace(n.bot, 28) + "<span><strong>" + esc(n.title) + "</strong><span>" + esc(n.text || "") + "</span></span></button>").join("") + btn("Close", A.close("win-toast"), "ghost") + "</div>";
    },
  };
  Sim.osDefaults = { system: SYSDEF, overlays: SYS };

  function defaultDesktop(s) {
    const icons = [["Recycle Bin", "trash"], ["Notepad", "note"], ["Chrome", "globe"]];
    return '<div class="simx-desk-icons">' + icons.map((i) => '<span class="simx-desk-icon">' + I(i[1], 28) + "<span>" + i[0] + "</span></span>").join("") + "</div>" +
      (s.driving.active || s.ui.screen === "win-desktop" ? '<div class="simx-notepad"><div class="simx-notepad-bar">Untitled - Notepad</div><pre>' + esc(["Shopping list", "- milk", "- coffee beans", "- batteries (AA)"].slice(0, 1 + Math.min(3, s.driving.step || 3)).join("\n")) + "</pre></div>" : "");
  }
  function taskbarHTML(s) {
    const a = Sim.sel.bots().map((b) => Sim.sel.activity(b.id)).find((x) => x.tone === "amber" || x.tone === "live") || Sim.sel.activity("cindro");
    const unread = Sim.sel.unreadNotifications ? Sim.sel.unreadNotifications() : 0;
    return '<div class="simx-taskbar" data-key="taskbar"><span class="simx-tb-mid">' +
      '<button type="button" class="simx-tb-btn" aria-label="Start" ' + A.act("start.open") + ' data-feature="N.single-instance-windows N.single-instance-linux">' + I("windows", 22) + "</button>" +
      '<button type="button" class="simx-tb-btn' + (s.win.state === "shown" ? " on" : "") + '" aria-label="Cindro window" ' + A.act("win.show") + ">" + Sim.face("#7c5cff", "circle", Sim.faceState("cindro"), 24, { still: true }) + "</button>" +
      '<span class="simx-tb-btn simx-tb-off">' + I("globe", 22) + '</span><span class="simx-tb-btn simx-tb-off">' + I("folder", 22) + "</span></span>" +
      '<span class="simx-tb-right"><button type="button" class="simx-tb-tray" title="' + esc(a.text) + '" aria-label="Cindro in the tray: ' + esc(a.text) + '" ' + A.act("tray.open") + ' data-feature="N.tray-icon">' + Sim.face("#7c5cff", "circle", Sim.faceState("cindro"), 18, { still: true }) + "</button>" +
      I("wifi", 16) + I("volume", 16) + '<button type="button" class="simx-tb-clock" aria-label="Notifications" ' + A.overlay("win-toast", { mode: "center" }) + "><span>" + esc(fmt.clock(s.clock.now)) + "</span><span>" + esc(new Date(s.clock.now).toLocaleDateString("en-US", { month: "numeric", day: "numeric", year: "numeric" })) + "</span>" + (unread ? '<span class="simx-tb-dot" aria-label="' + unread + ' new"></span>' : "") + "</button></span></div>";
  }
  function statusBarHTML(s) {
    const ongoing = s.notifications.some((n) => n.ongoing);
    return '<button type="button" class="simx-status" data-key="statusbar" aria-label="Pull down notifications" ' + A.act("shade.open") + "><span>" + esc(fmt.clock(s.clock.now)) + (ongoing ? " " + Sim.icon("sparkle", 12) : "") + '</span><span class="simx-status-icons">' + I("signal", 14) + I("wifi", 14) + I(s.phone.battery < 20 ? "battery-low" : "battery", 16) + "<span>" + s.phone.battery + "%</span></span></button>";
  }

  // ------------------------------------------------------------------ toolbar, menus and panels (outside the device)
  const UI = { menu: null, qScreens: "", qFeatures: "", tab: "features", featGroup: "all" };
  const GROUPS = { X: "Everywhere (X1-X10)", A: "Core features", C: "Phone and Android", N: "Desktop (Windows, Linux)", P: "Product", M: "Added later" };
  const platWord = (f) => Sim.featurePlatforms(f).map((p) => (p === "windows" ? "Windows" : "Android")).join(" · ");
  function sxBtn(label, sx, opts) {
    opts = opts || {};
    return '<button type="button" class="simx-btn' + (opts.cls ? " " + opts.cls : "") + '" data-sx="' + esc(sx) + '"' + (opts.pressed != null ? ' aria-pressed="' + !!opts.pressed + '"' : "") + (opts.expanded != null ? ' aria-expanded="' + !!opts.expanded + '"' : "") + (opts.label ? ' aria-label="' + esc(opts.label) + '"' : "") + (opts.title ? ' title="' + esc(opts.title) + '"' : "") + ">" + (opts.icon ? Sim.icon(opts.icon, 16) : "") + '<span class="simx-btn-t">' + esc(label) + "</span>" + (opts.count != null ? '<span class="simx-count">' + esc(opts.count) + "</span>" : "") + "</button>";
  }
  function barHTML() {
    const s = Sim.state, plat = s.meta.platform;
    const title = (Sim.config && Sim.config.title) || document.title || "Cindro";
    return '<div class="simx-brand"><strong>' + esc(title) + '</strong><span class="simx-note">' + Sim.icon("info", 14) + "Simulation · sample data, nothing is real</span>" + (lookMissing ? '<span class="simx-warn">' + esc(lookMissing) + "</span>" : "") + "</div>" +
      '<div class="simx-tools">' +
      '<div class="simx-seg" role="group" aria-label="Platform">' + sxBtn("Windows", "plat:windows", { pressed: plat === "windows", icon: "windows" }) + sxBtn("Android", "plat:android", { pressed: plat === "android", icon: "android" }) + "</div>" +
      sxBtn("Screens", "menu:screens", { expanded: UI.menu === "screens", icon: "list", count: inv().screens.length }) +
      sxBtn("All features", "menu:features", { expanded: UI.menu === "features", icon: "check-circle", count: inv().features.length }) +
      sxBtn("Simulate", "menu:simulate", { expanded: UI.menu === "simulate", icon: "sliders" }) +
      sxBtn("Play first run", "firstrun", { icon: "play", cls: "simx-wide" }) +
      sxBtn("Offline", "toggle:offline", { pressed: s.sim.offline, icon: "wifi-off", cls: "simx-wide" }) +
      sxBtn("Core not reachable", "toggle:unreachable", { pressed: s.sim.unreachable, icon: "server", cls: "simx-wide", title: "Cindro Core can't be reached (X9)" }) +
      sxBtn("Reset", "reset", { icon: "refresh", cls: "simx-wide" }) + "</div>";
  }
  function screensMenu() {
    const s = Sim.state, q = UI.qScreens.trim().toLowerCase(), plat = s.meta.platform;
    const hit = (x) => !q || x.name.toLowerCase().includes(q) || x.id.includes(q) || (x.purpose || "").toLowerCase().includes(q);
    const groups = {};
    inv().screens.filter(hit).forEach((x) => { (groups[x.group] = groups[x.group] || []).push(x); });
    const ovs = inv().overlays.filter(hit);
    const tag = (x) => x.platforms.length === 1 ? '<span class="simx-tag">' + (x.platforms[0] === "windows" ? "Windows only" : "Android only") + "</span>" : "";
    return '<div class="simx-pop simx-pop-screens" role="dialog" aria-label="Screens"><div class="simx-pop-head"><label class="simx-search">' + Sim.icon("search", 16) + '<span class="simx-sr">Search screens</span><input type="search" data-sx-input="qScreens" value="' + esc(UI.qScreens) + '" placeholder="Search ' + inv().screens.length + " screens and " + inv().overlays.length + ' pop-ups" autocomplete="off"></label>' + sxBtn("Close", "menu:close", { icon: "x", label: "Close screens menu", cls: "simx-icon-only" }) + "</div>" +
      '<div class="simx-pop-body">' + Object.keys(groups).map((g) => '<h3 class="simx-h">' + esc(g) + "</h3>" + groups[g].map((x) =>
        '<button type="button" class="simx-item' + (x.id === s.ui.screen ? " current" : "") + (x.platforms.includes(plat) ? "" : " other") + '" data-sx="screen:' + esc(x.id) + '"' + (x.id === s.ui.screen ? ' aria-current="page"' : "") + "><span>" + esc(x.name) + "</span>" + tag(x) + "</button>").join("")).join("") +
      (ovs.length ? '<h3 class="simx-h">Pop-ups and sheets</h3>' + ovs.map((x) => '<button type="button" class="simx-item' + (Sim.hasOverlay(x.id) ? " current" : "") + '" data-sx="overlay:' + esc(x.id) + '"><span>' + esc(x.name) + "</span>" + tag(x) + "</button>").join("") : "") +
      (!Object.keys(groups).length && !ovs.length ? '<p class="simx-empty">Nothing matches "' + esc(UI.qScreens) + '"</p>' : "") + "</div></div>";
  }
  function featuresPanel() {
    const q = UI.qFeatures.trim().toLowerCase();
    const feats = inv().features;
    const shown = feats.filter((f) => (UI.featGroup === "all" || f.id.split(/[.\d]/)[0] === UI.featGroup) && (!q || f.id.toLowerCase().includes(q) || f.title.toLowerCase().includes(q) || ((f.where && f.where.how) || "").toLowerCase().includes(q)));
    const withDemo = feats.filter((f) => !!Sim.demoFor(f.id)).length;
    const nameOf = (id) => { const x = inv().screens.find((y) => y.id === id) || inv().overlays.find((y) => y.id === id); return x ? x.name : id; };
    const head = '<div class="simx-pop-head"><div class="simx-tabs" role="tablist">' +
      '<button type="button" role="tab" class="simx-tab" aria-selected="' + (UI.tab === "features") + '" data-sx="tab:features">Features</button>' +
      '<button type="button" role="tab" class="simx-tab" aria-selected="' + (UI.tab === "flows") + '" data-sx="tab:flows">Flows</button></div>' + sxBtn("Close", "menu:close", { icon: "x", label: "Close features panel", cls: "simx-icon-only" }) + "</div>";
    if (UI.tab === "flows") {
      return '<div class="simx-pop simx-pop-features" role="dialog" aria-label="Flows">' + head + '<div class="simx-pop-body"><p class="simx-coverage">' + inv().flows.length + " flows. Start one, then press Go on any step.</p>" + inv().flows.map((fl) =>
        '<section class="simx-flow"><h3 class="simx-h">' + esc(fl.name) + ' <span class="simx-tag">' + esc(fl.platforms.map((p) => (p === "windows" ? "Windows" : "Android")).join(" · ")) + "</span></h3>" + sxBtn("Start", "flow:" + fl.id + ":0", { icon: "play", cls: "simx-mini" }) +
        "<ol>" + fl.steps.map((st, i) => { const t = Sim.flowStepScreen(st); return "<li><span>" + esc(st.replace(/^[a-z0-9-]+:\s*/, "")) + "</span>" + (t || i === 0 ? sxBtn(t ? "Go: " + nameOf(t.id) : "Go", "flow:" + fl.id + ":" + i, { cls: "simx-mini" }) : "") + "</li>"; }).join("") + "</ol></section>").join("") + "</div></div>";
    }
    const groupBtns = '<div class="simx-chips" role="group" aria-label="Filter by group">' + [["all", "All"]].concat(Object.keys(GROUPS).map((k) => [k, k])).map((g) => '<button type="button" class="simx-chip" aria-pressed="' + (UI.featGroup === g[0]) + '" data-sx="fgroup:' + g[0] + '"' + (g[0] !== "all" ? ' title="' + esc(GROUPS[g[0]]) + '"' : "") + ">" + esc(g[1]) + "</button>").join("") + "</div>";
    let lastG = null;
    const rows = shown.map((f) => {
      const g = f.id.split(/[.\d]/)[0];
      const hd = g !== lastG ? '<h3 class="simx-h">' + esc(GROUPS[g] || g) + "</h3>" : ""; lastG = g;
      return hd + '<div class="simx-feat" data-key="f-' + esc(f.id) + '"><div class="simx-feat-main"><span class="simx-fid">' + esc(f.id) + "</span><strong>" + esc(f.title) + '</strong><span class="simx-fwhere">' + esc(nameOf(f.where && f.where.screen)) + " · " + esc(platWord(f)) + '</span><span class="simx-fhow">' + esc((f.where && f.where.how) || "") + "</span></div>" + sxBtn("Show me", "show:" + f.id, { cls: "simx-mini simx-primary", label: "Show me " + f.title }) + "</div>";
    }).join("");
    return '<div class="simx-pop simx-pop-features" role="dialog" aria-label="All features">' + head + '<div class="simx-pop-sub"><label class="simx-search">' + Sim.icon("search", 16) + '<span class="simx-sr">Search features</span><input type="search" data-sx-input="qFeatures" value="' + esc(UI.qFeatures) + '" placeholder="Search features" autocomplete="off"></label>' + groupBtns +
      '<p class="simx-coverage">' + feats.length + " features · " + withDemo + " can be shown" + (shown.length !== feats.length ? " · showing " + shown.length : "") + '</p></div><div class="simx-pop-body">' + rows + (shown.length ? "" : '<p class="simx-empty">No features match.</p>') + "</div></div>";
  }
  // Simulate menu: [label, action, arg, platform?, toggleKey?]
  const SIM_MENU = [
    ["Connection", [["Offline", "conn.offline", null, null, (s) => s.sim.offline], ["Core not reachable", "conn.unreachable", null, null, (s) => s.sim.unreachable], ["Server key changed", "conn.identity", null, null, (s) => s.conn.identityChanged], ["No token", "conn.noToken", null, null, (s) => s.conn.noToken], ["Tailscale not running", "connect.tailscaleMissing", null, "windows", (s) => s.sim.tailscaleMissing]]],
    ["Things happen", [["New approval", "approval.new"], ["Bot calls you", "call.incoming", { bot: "echo" }], ["Unknown caller", "call.screen"], ["Forge sends a file", "file.offer"], ["Sunday reminder", "sim.reminder"], ["Laptop not ready", "sim.laptopNotReady"], ["Laptop goes offline", "device.laptopOffline"], ["Phone stops checking in", "device.phoneOffline", null, null, (s) => { const d = s.devices.find((x) => x.id === "pixel"); return !!(d && d.goingOffline); }], ["Red alert", "warroom.start"], ["Pilot asks for your screen", "coworker.askRealScreen", null, "windows"]]],
    ["Windows", [["Win+Space", "summon.open", null, "windows"], ["Lock Cindro", "lock.desktop", null, "windows", (s) => s.lock.desktop], ["Demo cursor", "driving.demo", null, "windows"], ["Paste an image", "chat.pasteImage", null, "windows"], ["Click away (unfocus)", "win.focus", { on: false }, "windows"], ["Close to the tray", "win.close", null, "windows"], ["Tray menu", "tray.open", null, "windows"]]],
    ["Phone", [["Lock phone", "phone.lock", null, "android", (s) => s.phone.locked], ["Close the app", "app.close", null, "android"], ["Pull down the shade", "shade.open", null, "android"], ["Say \"Hey Cindro\"", "voice.sayHey", null, "android"], ["Share to Cindro", "share.open", null, "android"], ["Unpair this phone", "device.unpairPhone", null, "android"], ["No fingerprint set up", "phoneSetup.notEnrolled", null, "android", (s) => s.phoneSetup.notEnrolled], ["Pair this phone (first run)", "setup.startPhone", null, "android"]]],
    ["Devices", [["No microphone", "voice.noMic", null, null, (s) => s.sim.noMic]]],
  ];
  function simulateMenu() {
    const s = Sim.state;
    const item = (it, gi, ii) => { const on = it[4] ? it[4](s) : null; return '<button type="button" class="simx-item" data-sx="sim:' + gi + ":" + ii + '"' + (on != null ? ' aria-pressed="' + !!on + '"' : "") + "><span>" + esc(it[0]) + "</span>" + (on != null ? '<span class="simx-switch' + (on ? " on" : "") + '" aria-hidden="true"></span>' : it[3] ? '<span class="simx-tag">' + (it[3] === "windows" ? "Windows" : "Android") + "</span>" : "") + "</button>"; };
    return '<div class="simx-pop simx-pop-sim" role="dialog" aria-label="Simulate"><div class="simx-pop-head"><strong>Simulate</strong>' + sxBtn("Close", "menu:close", { icon: "x", label: "Close simulate menu", cls: "simx-icon-only" }) + '</div><div class="simx-pop-body simx-cols">' +
      '<section><h3 class="simx-h">First run</h3>' + '<button type="button" class="simx-item" data-sx="firstrun"><span>Play first run (fresh PC)</span></button><button type="button" class="simx-item" data-sx="firstrun-found"><span>Play first run (things already installed)</span></button><button type="button" class="simx-item" data-sx="wake"><span>Restart the app (wake only)</span></button><button type="button" class="simx-item" data-sx="tour"><span>Show me around</span></button></section>' +
      SIM_MENU.map((g, gi) => '<section><h3 class="simx-h">' + esc(g[0]) + "</h3>" + g[1].map((it, ii) => item(it, gi, ii)).join("") + "</section>").join("") +
      '<section><h3 class="simx-h">Plain-words errors</h3>' + Sim.errorOrder.map((c) => '<button type="button" class="simx-item" data-sx="err:' + esc(c) + '"><span>' + esc(Sim.errors[c].title) + "</span></button>").join("") + "</section>" +
      '<section><h3 class="simx-h">Speed</h3><div class="simx-seg">' + [1, 5, 20].map((x) => sxBtn(x + "×", "speed:" + x, { pressed: Sim.speed === x })).join("") + '</div><button type="button" class="simx-item" data-sx="reset"><span>Reset everything</span></button></section></div></div>';
  }
  function panelsHTML() {
    if (UI.menu === "screens") return screensMenu();
    if (UI.menu === "features") return featuresPanel();
    if (UI.menu === "simulate") return simulateMenu();
    return "";
  }

  function handleSx(el) {
    const v = el.getAttribute("data-sx"), [k, a, b] = v.split(":");
    const s = Sim.state;
    const closeMenu = () => { UI.menu = null; };
    switch (k) {
      case "plat": Sim.act("platform.set", { platform: a }); break;
      case "menu": UI.menu = a === "close" || UI.menu === a ? null : a; if (UI.menu) focusMenuSoon(); break;
      case "tab": UI.tab = a; break;
      case "fgroup": UI.featGroup = a; break;
      case "screen": closeMenu(); Sim.goScreen(a); break;
      case "overlay": closeMenu(); Sim.showOverlay(a); break;
      case "show": closeMenu(); Sim.showMe(v.slice(5)); break;
      case "flow": closeMenu(); Sim.flowStep(a, +b); break;
      case "firstrun": closeMenu(); Sim.act("setup.start", { branch: "fresh" }); break;
      case "firstrun-found": closeMenu(); Sim.act("setup.start", { branch: "found" }); break;
      case "wake": closeMenu(); Sim.act("wake.play", { next: s.ui.screen === "wake" ? "home" : s.ui.screen }); break;
      case "tour": closeMenu(); Sim.act("tour.start"); break;
      case "toggle": Sim.act(a === "offline" ? "conn.offline" : "conn.unreachable"); break;
      case "reset": closeMenu(); Sim.act("sim.speed", { x: 1 }); Sim.reset(); Sim.toast("Reset to the start of the day", { kind: "info" }); break;
      case "speed": Sim.act("sim.speed", { x: +a }); break;
      case "err": closeMenu(); Sim.act("error.show", { code: a }); break;
      case "sim": {
        const it = SIM_MENU[+a][1][+b]; if (!it) break;
        closeMenu();
        if (it[3] && it[3] !== s.meta.platform) Sim.act("platform.set", { platform: it[3] });
        if (s.sim.unreachable && it[1] !== "conn.unreachable") Sim.act("conn.unreachable", { on: false });
        Sim.act(it[1], it[2] || {});
        break;
      }
    }
    lastBarSig = ""; schedule();
  }
  function focusMenuSoon() { setTimeout(() => { const i = document.querySelector("#simx-panels input, #simx-panels button"); if (i) i.focus({ preventScroll: true }); }, 30); }

  // ------------------------------------------------------------------ render loop
  let root, bar, stage, fit, device, panels, scheduled = false, lastBarSig = "", lastPanelSig = "", lastTop = null, lastHash = null, lastPlat = null;
  function schedule() {
    if (scheduled || !device) return;
    scheduled = true;
    const go = () => { if (!scheduled) return; scheduled = false; render(); };
    if (window.requestAnimationFrame) requestAnimationFrame(go);
    setTimeout(go, 60);
  }
  Sim.render = () => { scheduled = false; render(); };
  function render() {
    const s = Sim.state; if (!s || !device) return;
    // autoscroll bookkeeping
    const scrolls = [];
    device.querySelectorAll("[data-autoscroll]").forEach((el) => scrolls.push([keyPath(el), el.scrollHeight - el.scrollTop - el.clientHeight < 48]));
    const html = s.meta.platform === "windows" ? windowsHTML(s) : androidHTML(s);
    device.className = "simx-device simx-device-" + s.meta.platform;
    if (look && device.getAttribute("data-look") !== look.id) device.setAttribute("data-look", look.id);
    morphInto(device, html);
    const was = new Map(scrolls);
    device.querySelectorAll("[data-autoscroll]").forEach((el) => { const k = keyPath(el); if (!was.has(k) || was.get(k)) el.scrollTop = el.scrollHeight; });
    // feature highlight
    const hl = s.ui.highlight;
    device.querySelectorAll(".simx-hl").forEach((el) => el.classList.remove("simx-hl"));
    if (hl && hl.until > Date.now()) device.querySelectorAll("[data-feature]").forEach((el) => { if ((" " + el.getAttribute("data-feature") + " ").includes(" " + hl.feature + " ")) el.classList.add("simx-hl"); });
    // toolbar + panels only when something they show changed
    const sig = JSON.stringify([s.meta.platform, s.sim.offline, s.sim.unreachable, UI.menu, lookMissing]);
    if (sig !== lastBarSig) { morphInto(bar, barHTML()); lastBarSig = sig; }
    const psig = JSON.stringify([UI, s.meta.platform, s.ui.screen, s.ui.overlays.map((o) => o.id), Sim.speed, UI.menu === "simulate" ? [s.sim, s.lock.desktop, s.phone.locked, s.conn.identityChanged, s.conn.noToken, s.phoneSetup.notEnrolled] : 0]);
    if (psig !== lastPanelSig) { morphInto(panels, panelsHTML()); lastPanelSig = psig; panels.hidden = !UI.menu; root.classList.toggle("simx-menu-open", !!UI.menu); }
    // focus the newest dialog
    const all = s.ui.overlays, top = all.length ? all[all.length - 1].id : null;
    if (top !== lastTop) {
      lastTop = top;
      if (top) { const w = device.querySelector('[data-ov="' + top + '"]'); const f = w && (w.querySelector("[autofocus]") || w.querySelector("input:not([type=hidden]),textarea,button,[href],select")); if (f && !UI.menu) try { f.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
    }
    // hash
    if (s.ui.screen !== lastHash) {
      lastHash = s.ui.screen;
      try { history.replaceState(null, "", "#" + s.ui.screen); } catch (e) { try { location.hash = s.ui.screen; } catch (e2) { /* sandboxed */ } }
    }
    if (s.meta.platform !== lastPlat) { lastPlat = s.meta.platform; fitNow(); }
  }
  function keyPath(el) { const k = el.getAttribute("data-key") || el.id || el.getAttribute("data-autoscroll") || ""; const sc = el.closest(".sim-screen"); return (sc ? sc.getAttribute("data-key") : "") + "/" + k; }

  // ------------------------------------------------------------------ scale to fit
  function fitNow() {
    if (!stage || !Sim.state) return;
    const android = Sim.state.meta.platform === "android";
    const dw = android ? P.w + P.bezel * 2 : W.w, dh = android ? P.h + P.bezel * 2 : W.h;
    const r = stage.getBoundingClientRect();
    const aw = Math.max(100, r.width - 16), ah = Math.max(100, r.height - 16);
    const k = Math.min(aw / dw, ah / dh, 1);
    fit.style.width = Math.floor(dw * k) + "px"; fit.style.height = Math.floor(dh * k) + "px";
    device.style.width = dw + "px"; device.style.height = dh + "px";
    device.style.transform = "scale(" + k + ")";
    Sim.scale = k;
  }

  // ------------------------------------------------------------------ events
  let hold = null;
  function cancelHold() { if (!hold) return; clearTimeout(hold.t); hold.el.classList.remove("sim-holding"); hold = null; }
  function startHold(el) {
    cancelHold();
    el.classList.add("sim-holding");
    hold = { el, fired: false, t: setTimeout(() => { const h = hold; if (!h) return; h.fired = true; el.classList.remove("sim-holding"); hold = null; lastHoldFired = Date.now(); Sim.act(el.getAttribute("data-hold"), parse(el.getAttribute("data-arg"))); }, 600) };
  }
  let lastHoldFired = 0;
  function inDevice(t) { return !!(t && t.closest && t.closest("#simx-device")); }
  function doCopy(text) {
    let ok = false;
    try { if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text).catch(() => {}); ok = true; } } catch (e) { ok = false; }
    Sim.toast(ok ? "Copied" : "Copy isn't allowed here", { kind: ok ? "ok" : "warn", ms: 1600 });
  }
  function onClick(e) {
    const t = e.target;
    const sx = t.closest && t.closest("[data-sx]");
    if (sx) { e.preventDefault(); handleSx(sx); return; }
    if (UI.menu && !t.closest(".simx-pop") && !t.closest(".simx-bar")) { UI.menu = null; lastBarSig = ""; schedule(); }
    if (!inDevice(t)) return;
    const holdEl = t.closest("[data-hold]");
    if (holdEl) { e.preventDefault(); if (Date.now() - lastHoldFired > 400) Sim.toast("Keep holding to " + (holdEl.getAttribute("data-hold-label") || "confirm"), { kind: "info", ms: 1800 }); return; }
    const cp = t.closest("[data-copy]"); if (cp) doCopy(cp.getAttribute("data-copy"));
    const el = t.closest("[data-go],[data-act],[data-overlay],[data-close],[data-backdrop]");
    if (!el || el.tagName === "FORM") return;
    if (el.hasAttribute("data-dismiss-note")) { Sim.state.ui.osToast = null; Sim.state.phone.headsUp = null; }
    if (el.tagName === "A" || el.form) e.preventDefault();
    if (el.hasAttribute("aria-disabled") && el.getAttribute("aria-disabled") === "true") return;
    if (el.hasAttribute("data-act")) Sim.act(el.getAttribute("data-act"), parse(el.getAttribute("data-arg")));
    if (el.hasAttribute("data-go")) {
      const to = el.getAttribute("data-go"), params = parse(el.getAttribute("data-params"));
      if (inv().overlays.some((x) => x.id === to)) Sim.openOverlay(to, params);
      else Sim.act("nav.go", { screen: to, params });
    }
    if (el.hasAttribute("data-overlay")) Sim.openOverlay(el.getAttribute("data-overlay"), parse(el.getAttribute("data-params")));
    if (el.hasAttribute("data-close")) Sim.act("overlay.close", { id: el.getAttribute("data-close") || undefined });
    if (el.hasAttribute("data-backdrop") && e.target === el) closeTop();
  }
  const STICKY = new Set(["lock-gate", "driving-overlay", "an-incoming-call"]);
  function closeTop() {
    const all = Sim.state.ui.overlays; if (!all.length) return false;
    const top = all[all.length - 1];
    if (STICKY.has(top.id)) return false;
    if (top.id === "an-fingerprint" && Sim.state.proof) { Sim.act("proof.cancel"); return true; }
    if (top.id === "confirm-sheet") { Sim.act("confirm.no"); return true; }
    Sim.act("overlay.close", { id: top.id });
    return true;
  }
  function onSubmit(e) {
    const f = e.target;
    if (!inDevice(f)) { e.preventDefault(); return; }
    e.preventDefault();
    const name = f.getAttribute("data-act"); if (!name) return;
    const arg = parse(f.getAttribute("data-arg"));
    const fd = new FormData(f);
    fd.forEach((v, k) => { if (typeof v === "string") arg[k] = v; });
    f.querySelectorAll("input[type=checkbox][name]").forEach((c) => { arg[c.name] = c.checked; });
    f.querySelectorAll('input:not([type]),input[type=text],input[type=search],input[type=password],input[type=email],input[type=tel],input[type=number],input[type=url],textarea').forEach((i) => { if (!i.hasAttribute("data-keep")) { i.value = ""; i.removeAttribute("data-last"); } });
    Sim.act(name, arg);
  }
  function onInput(e) {
    const t = e.target;
    if (t.hasAttribute && t.hasAttribute("data-sx-input")) { UI[t.getAttribute("data-sx-input")] = t.value; schedule(); return; }
    if (!inDevice(t) || !t.hasAttribute("data-input-act")) return;
    const isToggle = t.type === "checkbox" || t.type === "radio" || t.tagName === "SELECT";
    if ((e.type === "input") === isToggle) return;
    const arg = Object.assign(parse(t.getAttribute("data-arg")), { value: t.type === "checkbox" ? t.checked : t.value });
    if (t.type === "checkbox") arg.on = t.checked;
    t.setAttribute("data-last", String(t.value));
    Sim.act(t.getAttribute("data-input-act"), arg);
  }
  function onKey(e) {
    const s = Sim.state; if (!s) return;
    if ((e.ctrlKey || e.metaKey) && (e.key === "k" || e.key === "K")) { e.preventDefault(); UI.menu = null; Sim.goScreen("lens"); return; }
    if (e.key === "Escape") {
      if (UI.menu) { UI.menu = null; lastBarSig = ""; schedule(); return; }
      if (closeTop()) { e.preventDefault(); return; }
      if (s.driving.active) { Sim.act("driving.stop"); return; }
      if (/^stage-/.test(s.ui.screen)) { Sim.act("nav.back"); return; }
      return;
    }
    const t = e.target;
    if ((e.key === " " || e.key === "Enter") && t.hasAttribute && t.hasAttribute("data-hold") && inDevice(t)) { e.preventDefault(); if (!e.repeat) startHold(t); return; }
    if (e.key === "Enter" && !e.shiftKey && t.tagName === "TEXTAREA" && t.hasAttribute("data-enter") && t.form) { e.preventDefault(); if (t.form.requestSubmit) t.form.requestSubmit(); else t.form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true })); return; }
    if ((e.key === "Enter" || e.key === " ") && t.getAttribute && t.getAttribute("role") === "button" && inDevice(t) && t.tagName !== "BUTTON") { e.preventDefault(); t.click(); }
  }
  function onKeyUp(e) { if ((e.key === " " || e.key === "Enter") && hold) cancelHold(); }
  function onDown(e) { const h = e.target.closest && e.target.closest("[data-hold]"); if (h && inDevice(h)) { e.preventDefault(); startHold(h); } }
  function onMove(e) { if (hold && !hold.el.contains(e.target)) cancelHold(); }
  function onPaste(e) {
    const t = e.target; if (!inDevice(t)) return;
    const items = (e.clipboardData && e.clipboardData.items) || [];
    for (const it of items) if (it.type && it.type.indexOf("image") === 0) { e.preventDefault(); Sim.act("chat.pasteImage", { bot: Sim.currentBot(Sim.state) }); return; }
  }

  // ------------------------------------------------------------------ boot
  const VALID_HASH = /^[a-z0-9-]+$/;
  function hashScreen() { const h = (location.hash || "").slice(1); return VALID_HASH.test(h) && inv().screens.some((x) => x.id === h) ? h : null; }
  Sim.boot = function (config) {
    Sim.config = Object.assign({ look: "_debug" }, Sim.config || {}, config || {});
    const start = () => {
      root = document.getElementById("sim-root");
      if (!root) { root = document.createElement("div"); root.id = "sim-root"; document.body.appendChild(root); }
      root.className = "simx-root";
      root.innerHTML = '<header class="simx-bar" id="simx-bar"></header><div class="simx-panels" id="simx-panels" hidden></div><main class="simx-stage" id="simx-stage" aria-label="Simulated device"><div class="simx-fit" id="simx-fit"><div class="simx-device" id="simx-device"></div></div></main>';
      bar = document.getElementById("simx-bar"); panels = document.getElementById("simx-panels"); stage = document.getElementById("simx-stage"); fit = document.getElementById("simx-fit"); device = document.getElementById("simx-device");
      Sim.start();
      const want = Sim.config.look;
      look = Sim.looks[want] || null;
      if (!look) { look = Sim.looks._debug || null; lookMissing = "Look " + String(want).toUpperCase() + " isn't built yet: showing the plain stand-in"; }
      const parts = look && look.parts && look.parts.length ? Sim.loadParts(look.dir || look.id, look.parts) : Promise.resolve();
      parts.then(() => {
        Sim.applyTheme(); Sim.applyMotion();
        const h = hashScreen();
        if (h && h !== "home") Sim.goScreen(h);
        Sim.subscribe(schedule);
        render(); fitNow();
        if (window.ResizeObserver) new ResizeObserver(fitNow).observe(stage);
        window.addEventListener("resize", fitNow);
        Sim.ready = true;
        document.documentElement.setAttribute("data-sim-ready", "1");
      });
      document.addEventListener("click", onClick);
      document.addEventListener("submit", onSubmit);
      document.addEventListener("input", onInput);
      document.addEventListener("change", onInput);
      document.addEventListener("keydown", onKey);
      document.addEventListener("keyup", onKeyUp);
      document.addEventListener("pointerdown", onDown);
      document.addEventListener("pointermove", onMove);
      document.addEventListener("pointerup", cancelHold);
      document.addEventListener("pointercancel", cancelHold);
      document.addEventListener("paste", onPaste);
      window.addEventListener("hashchange", () => { const id = hashScreen(); if (id && id !== lastHash) { lastHash = id; Sim.goScreen(id); } });
      if (window.matchMedia) {
        try { matchMedia("(prefers-color-scheme: dark)").addEventListener("change", Sim.applyTheme); matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change", Sim.applyMotion); } catch (e) { /* old browser */ }
      }
      new MutationObserver(() => Sim.applyTheme()).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
  };
})();
