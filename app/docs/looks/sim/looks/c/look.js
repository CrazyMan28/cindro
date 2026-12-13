// Look C · Studio. Charcoal base, a bento grid of big rounded tiles, every bot owns a tile in its own
// vivid colour gradient, Space Grotesk display + Inter body + JetBrains Mono terminals, chunky
// buttons and a glowing red STOP. Dark only (one palette in both viewer themes).
// This file registers the look, holds the shared helpers (Sim.C) and draws the frames and the OS
// pieces. Screens and overlays live in the look-*.js part files (loaded by the shell from `parts`).
(function () {
  "use strict";
  const Sim = window.Sim;
  const esc = Sim.esc;
  const C = (Sim.C = {});

  // ------------------------------------------------------------------ tiny helpers
  C.esc = esc;
  C.I = (n, z, o) => Sim.icon(n, z || 18, o);
  C.attr = (o) => Sim.attrJSON(o);
  C.view = (ctx, key, def) => { const v = ctx.state.ui.view || {}; return v[key] != null ? v[key] : def; };
  C.tab = (key, value) => Sim.attrs.act("ui.tab", { key, value });
  C.bot = (ctx, id) => ctx.sel.bot(id);
  C.botName = (ctx, id) => { const b = ctx.sel.bot(id); return b ? b.name : "Cindro"; };
  C.n = (n, one, many) => Sim.fmt.plural(n, one, many);
  C.offline = (ctx) => ctx.state.conn.state !== "online";
  C.stale = (ctx) => (C.offline(ctx) ? '<span class="cs-stale">' + C.I("clock", 13) + "From " + esc(ctx.fmt.ago(ctx.state.conn.lastOnline)) + "</span>" : "");
  C.toneCls = (t) => "cs-t-" + ({ amber: "amber", live: "live", ok: "ok", red: "red" }[t] || "muted");
  C.cap = (s) => (s ? String(s)[0].toUpperCase() + String(s).slice(1) : "");
  C.feat = (ctx) => (ctx.info && ctx.info.features && ctx.info.features.length ? ctx.feature.apply(null, ctx.info.features) : "");

  // ------------------------------------------------------------------ colour: every bot's tile gradient with readable ink
  const hex2rgb = (h) => { h = String(h || "#888").replace("#", ""); if (h.length === 3) h = h.split("").map((c) => c + c).join(""); const n = parseInt(h, 16) || 0; return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const rgb2hex = (c) => "#" + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
  const mix = (c, t, k) => c.map((v, i) => v + (t[i] - v) * k);
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const contrast = (a, b) => { const x = lum(a) + 0.05, y = lum(b) + 0.05; return x > y ? x / y : y / x; };
  C.contrast = (a, b) => contrast(hex2rgb(a), hex2rgb(b));
  const TONES = {};
  C.tone = function (color) {
    color = color || "#6aa8ff";
    if (TONES[color]) return TONES[color];
    const c = hex2rgb(color), W = [255, 255, 255], K = [0, 0, 0], D = [20, 16, 8];
    let t;
    if (lum(c) > 0.28 && !(lum(c) > 0.85)) {
      const a = mix(c, W, 0.1); let k = 0.16, b = mix(c, K, k);
      while (contrast(D, b) < 7.5 && k > 0) { k -= 0.02; b = mix(c, K, Math.max(0, k)); }
      t = { a: rgb2hex(a), b: rgb2hex(b), ink: "#141008", muted: "rgba(20,16,8,.88)", glass: "rgba(0,0,0,.14)", glassInk: "#141008", line: "rgba(0,0,0,.16)", solid: "#141008", solidInk: "#ffffff", dark: false };
    } else if (lum(c) <= 0.28) {
      let a = mix(c, K, 0.08); let n = 0;
      while (contrast(W, a) < 7 && n < 12) { a = mix(a, K, 0.08); n++; }
      const b = mix(a, K, 0.38);
      t = { a: rgb2hex(a), b: rgb2hex(b), ink: "#ffffff", muted: "rgba(255,255,255,.84)", glass: "rgba(0,0,0,.24)", glassInk: "#ffffff", line: "rgba(255,255,255,.18)", solid: "#ffffff", solidInk: "#111318", dark: true };
    }
    if (!t) t = { a: "#2a2c37", b: "#15161c", ink: "#f3f4f8", muted: "#b9bbc8", glass: "rgba(255,255,255,.08)", glassInk: "#f3f4f8", line: "rgba(255,255,255,.12)", solid: "#ffffff", solidInk: "#111318", dark: true, exec: true };
    t.color = color;
    t.style = "--t1:" + t.a + ";--t2:" + t.b + ";--ink:" + t.ink + ";--ink2:" + t.muted + ";--glass:" + t.glass + ";--glass-ink:" + t.glassInk + ";--tline:" + t.line + ";--solid:" + t.solid + ";--solid-ink:" + t.solidInk + ";--bot:" + color;
    TONES[color] = t;
    return t;
  };
  // The shared banner stack, marked so "Show me" can point at it (offline, key changed, caught up).
  C.banners = (ctx) => String(ctx.banners()).replace('<div class="sim-banners"', '<div ' + ctx.feature("X4", "X6", "C.reconnect-auth", "N.offline-outbox") + ' class="sim-banners"');
  C.botTone = (b) => C.tone(b && !b.executive ? b.color : "#f4f4f5");
  C.toneAttr = (b) => 'style="' + C.botTone(b).style + '"';

  // ------------------------------------------------------------------ controls
  // kind: white | glass | dark | line | accent | amber | stop | ghost | danger | solid ; opts: icon, sm, lg, wide, cls, disabled, label, type, after
  C.btn = function (label, attrs, o) {
    o = o || {};
    const c = "cs-btn cs-btn-" + (o.kind || "dark") + (o.sm ? " cs-btn-sm" : "") + (o.lg ? " cs-btn-lg" : "") + (o.wide ? " cs-btn-wide" : "") + (o.cls ? " " + o.cls : "");
    return '<button type="' + (o.type || "button") + '" class="' + c + '" ' + (attrs || "") + (o.disabled ? ' aria-disabled="true"' : "") + (o.label ? ' aria-label="' + esc(o.label) + '"' : "") + ">" +
      (o.icon ? C.I(o.icon, o.sm ? 15 : 17) : "") + "<span>" + esc(label) + "</span>" + (o.after || "") + "</button>";
  };
  C.ibtn = (icon, label, attrs, cls, size) => '<button type="button" class="cs-ibtn' + (cls ? " " + cls : "") + '" aria-label="' + esc(label) + '" title="' + esc(label) + '" ' + (attrs || "") + ">" + C.I(icon, size || 18) + "</button>";
  C.link = (label, attrs, cls) => '<button type="button" class="cs-link' + (cls ? " " + cls : "") + '" ' + (attrs || "") + ">" + esc(label) + "</button>";
  C.chip = (label, attrs, pressed, o) => { o = o || {}; return '<button type="button" class="cs-chip' + (o.cls ? " " + o.cls : "") + '"' + (pressed != null ? ' aria-pressed="' + !!pressed + '"' : "") + (o.disabled ? ' aria-disabled="true"' : "") + " " + (attrs || "") + ">" + (o.icon ? C.I(o.icon, 14) : "") + esc(label) + "</button>"; };
  C.tag = (text, tone, icon) => '<span class="cs-tag' + (tone ? " cs-tag-" + tone : "") + '">' + (icon ? C.I(icon, 13) : "") + esc(text) + "</span>";
  C.sw = (on, attrs, label, o) => '<button type="button" role="switch" class="cs-sw' + (o && o.sm ? " cs-sw-sm" : "") + '" aria-checked="' + !!on + '" aria-label="' + esc(label) + '" ' + (attrs || "") + "><i></i></button>";
  C.seg = (items, cur, attrFor, label, cls) => '<div class="cs-seg' + (cls ? " " + cls : "") + '" role="group" aria-label="' + esc(label || "Choose") + '">' + items.map((it) =>
    '<button type="button" aria-pressed="' + (String(it[0]) === String(cur)) + '" ' + attrFor(it[0]) + ">" + (it[2] ? C.I(it[2], 15) : "") + esc(it[1]) + "</button>").join("") + "</div>";
  C.tri = (cur, attrFor, label, values) => {
    const vals = values || [["off", "Off"], ["asks", "Ask"], ["on", "On"]];
    const norm = cur === "ask" && vals.some((v) => v[0] === "asks") ? "asks" : cur === "asks" && vals.some((v) => v[0] === "ask") ? "ask" : cur;
    return C.seg(vals, norm, attrFor, label, "cs-seg-sm");
  };
  C.h5 = (text, extra) => '<h5 class="cs-h5">' + esc(text) + (extra || "") + "</h5>";
  C.dot = (tone) => '<i class="cs-dot ' + C.toneCls(tone) + '" aria-hidden="true"></i>';
  // progress ring: pct 0..1
  C.ring = function (pct, size, stroke, label, cls) {
    size = size || 96; stroke = stroke || 10; const r = (size - stroke) / 2, len = 2 * Math.PI * r, p = Math.max(0, Math.min(1, pct || 0));
    return '<span class="cs-ring' + (cls ? " " + cls : "") + '" style="width:' + size + "px;height:" + size + 'px" role="img" aria-label="' + esc(label || Math.round(p * 100) + "% done") + '"><svg width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + " " + size + '" aria-hidden="true"><circle cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" stroke-width="' + stroke + '" class="cs-ring-bg" fill="none"/><circle cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" stroke-width="' + stroke + '" class="cs-ring-fg" fill="none" stroke-linecap="round" stroke-dasharray="' + len.toFixed(1) + '" stroke-dashoffset="' + (len * (1 - p)).toFixed(1) + '"/></svg><b>' + Math.round(p * 100) + "%</b></span>";
  };
  C.bar = (pct, tone) => '<span class="cs-bar' + (tone ? " cs-bar-" + tone : "") + '" role="img" aria-label="' + Math.round(pct * 100) + '%"><i style="width:' + Math.max(2, Math.min(100, Math.round(pct * 100))) + '%"></i></span>';
  C.face = (ctx, b, size, opts) => (b ? ctx.faceFor(b, size, Object.assign({ shadow: 0 }, opts || {})) : "");
  C.faceId = (ctx, id, size, opts) => C.face(ctx, ctx.sel.bot(id) || ctx.sel.bot("cindro"), size, opts);
  C.act = (ctx, id) => { const a = ctx.sel.activity(id); return '<span class="cs-act ' + C.toneCls(a.tone) + '">' + C.dot(a.tone) + esc(a.text) + "</span>"; };

  // X5: draw a secure toggle in its three waiting states
  C.secure = function (ctx, key, html) {
    const p = ctx.pending(key);
    if (!p) return html;
    if (p.state === "waiting") return '<span class="cs-pend" role="status">' + C.I("fingerprint", 16) + "Waiting for your fingerprint…" + C.link("Cancel", ctx.act("secure.cancel", { key })) + "</span>";
    if (p.state === "needs-pin") return '<span class="cs-pend cs-pend-pin">' + C.I("lock", 16) + "Set a recovery PIN to approve this " + C.btn("Set a recovery PIN", ctx.go("set-vault"), { kind: "amber", sm: true }) + C.link("Cancel", ctx.act("secure.cancel", { key })) + "</span>";
    const id = "cs-pin-" + key.replace(/[^a-z0-9]/gi, "-");
    return '<form class="cs-pend cs-pend-pin" ' + ctx.act("secure.pin", { key }) + '><label for="' + id + '">Recovery PIN</label><input id="' + id + '" name="pin" inputmode="numeric" autocomplete="off" maxlength="6" placeholder="6 digits">' + C.btn("Approve", "", { kind: "amber", sm: true, type: "submit" }) + C.link("Cancel", ctx.act("secure.cancel", { key })) + "</form>";
  };

  // ------------------------------------------------------------------ layout blocks
  // tile: o { cls, style, key, color (bot colour gradient), bot, label, attrs, feature, span }
  C.tile = function (body, o) {
    o = o || {};
    const t = o.bot ? C.botTone(o.bot) : o.color ? C.tone(o.color) : null;
    return '<section class="cs-tile' + (t ? " cs-tile-c" + (t.dark ? " cs-ink-light" : " cs-ink-dark") : "") + (o.cls ? " " + o.cls : "") + '"' + (o.key ? ' data-key="' + esc(o.key) + '"' : "") +
      (t || o.style ? ' style="' + (t ? t.style + ";" : "") + (o.style || "") + '"' : "") + (o.label ? ' aria-label="' + esc(o.label) + '"' : "") + (o.attrs ? " " + o.attrs : "") + ">" + body + "</section>";
  };
  // a plain row in a list: o { lead, title, sub, right, attrs (click → whole row is a button), key, cls, tone }
  C.row = function (o) {
    const inner = (o.lead ? '<span class="cs-row-lead">' + o.lead + "</span>" : "") + '<span class="cs-row-main"><span class="cs-row-title">' + o.title + "</span>" + (o.sub ? '<span class="cs-row-sub">' + o.sub + "</span>" : "") + "</span>";
    if (o.attrs) return '<div class="cs-row cs-row-click' + (o.cls ? " " + o.cls : "") + '"' + (o.key ? ' data-key="' + esc(o.key) + '"' : "") + '><button type="button" class="cs-row-hit" ' + o.attrs + ">" + inner + "</button>" + (o.right ? '<span class="cs-row-right">' + o.right + "</span>" : "") + "</div>";
    return '<div class="cs-row' + (o.cls ? " " + o.cls : "") + '"' + (o.key ? ' data-key="' + esc(o.key) + '"' : "") + ">" + inner + (o.right ? '<span class="cs-row-right">' + o.right + "</span>" : "") + "</div>";
  };
  C.empty = (icon, title, text, action) => '<div class="cs-empty">' + '<span class="cs-empty-ic">' + C.I(icon, 28) + "</span><strong>" + esc(title) + "</strong>" + (text ? "<p>" + esc(text) + "</p>" : "") + (action || "") + "</div>";
  C.field = (id, label, input, hint) => '<div class="cs-field"><label for="' + id + '">' + esc(label) + "</label>" + input + (hint ? '<span class="cs-hint">' + esc(hint) + "</span>" : "") + "</div>";
  C.kv = (pairs) => '<dl class="cs-kv">' + pairs.filter(Boolean).map((p) => "<div><dt>" + esc(p[0]) + "</dt><dd>" + p[1] + "</dd></div>").join("") + "</dl>";
  C.code = (text) => '<pre class="cs-code">' + esc(text) + "</pre>";
  C.back = (ctx, to, params, label) => '<a href="#' + esc(to) + '" class="cs-back" aria-label="' + esc(label || "Back") + '" ' + ctx.go(to, params) + ">" + C.I("chevron-left", 22) + "</a>";
  C.backAct = (ctx, label) => '<button type="button" class="cs-back" aria-label="' + esc(label || "Back") + '" ' + ctx.act("nav.back") + ">" + C.I("chevron-left", 22) + "</button>";

  // page: a screen with a big display header. o { kicker, title, sub, actions, back: [screen, params], wide, cls, key }
  C.page = function (ctx, o, body) {
    const head = '<header class="cs-phead">' + (o.back ? (o.back === "nav" ? C.backAct(ctx) : C.back(ctx, o.back[0], o.back[1])) : "") +
      '<div class="cs-phead-t">' + (o.kicker ? '<span class="cs-kicker">' + esc(o.kicker) + "</span>" : "") + "<h1>" + esc(o.title) + "</h1>" + (o.sub ? '<p class="cs-psub">' + o.sub + "</p>" : "") + "</div>" +
      (o.actions ? '<div class="cs-phead-a">' + o.actions + "</div>" : "") + "</header>";
    return '<div class="cs-page' + (o.cls ? " " + o.cls : "") + '" ' + C.feat(ctx) + ">" + head + '<div class="cs-pbody">' + body + "</div></div>";
  };

  // ------------------------------------------------------------------ settings shell (used by look-settings*.js)
  const SET_ICON = { You: "user", Bots: "bots", Connections: "plug", Permissions: "shield", Vault: "vault", "Usage & updates": "chart" };
  C.setName = (ctx, id) => { const s = ctx.inventory.screens.find((x) => x.id === id); return s ? s.name.replace(/^Settings · /, "") : id; };
  C.setPage = function (ctx, o, body) {
    const sec = ctx.settingsSections, cur = ctx.screen;
    const sectionOf = Object.keys(sec).find((k) => sec[k].includes(cur)) || "You";
    const lvl = C.seg([["simple", "Simple"], ["detailed", "Detailed"]], ctx.sel.level(), (v) => ctx.act("ui.level", { level: v }), "How much detail");
    const head = '<header class="cs-phead">' + (ctx.isAndroid ? C.back(ctx, "an-more") : "") + '<div class="cs-phead-t"><span class="cs-kicker">Settings · ' + esc(sectionOf) + "</span><h1>" + esc(o.title || C.setName(ctx, cur)) + "</h1>" + (o.sub ? '<p class="cs-psub">' + o.sub + "</p>" : "") + "</div>" +
      '<div class="cs-phead-a">' + (o.actions || "") + (ctx.isAndroid ? "" : lvl) + "</div></header>";
    const main = '<div class="cs-setmain">' + head + '<div class="cs-setgrid' + (o.one ? " cs-setgrid-1" : "") + '">' + body + "</div>" +
      (o.ask === false ? "" : '<p class="cs-askc">' + C.I("sparkle", 15) + "Rather say it? " + C.link("Ask Cindro instead", ctx.act("settings.askCindro", { text: "In " + C.setName(ctx, cur) + ", can you " })) + "</p>") + "</div>";
    if (ctx.isAndroid || ctx.compact) return '<div class="cs-set cs-set-phone" ' + C.feat(ctx) + ">" + main + "</div>";
    const rail = '<nav class="cs-setrail" aria-label="Settings">' + Object.keys(sec).map((k) =>
      '<div class="cs-setsec"><span class="cs-setsec-h">' + C.I(SET_ICON[k] || "gear", 15) + esc(k) + "</span>" + sec[k].filter((id) => !(id === "set-remote-machines" && ctx.hidden("remote-machines"))).map((id) =>
        '<a href="#' + id + '" class="cs-setlink' + (id === cur ? " on" : "") + '" ' + ctx.go(id) + (id === cur ? ' aria-current="page"' : "") + ">" + esc(C.setName(ctx, id)) + "</a>").join("") + "</div>").join("") +
      (ctx.state.customPage ? '<div class="cs-setsec"><span class="cs-setsec-h">' + C.I("homelab", 15) + "From Cindro Core</span><a href=\"#custom-page\" class=\"cs-setlink" + (cur === "custom-page" ? " on" : "") + '" ' + ctx.go("custom-page") + ">" + esc(ctx.state.customPage.title) + "</a></div>" : "") + "</nav>";
    return '<div class="cs-set" ' + C.feat(ctx) + ">" + rail + main + "</div>";
  };
  // a settings tile: title + optional sub + body
  C.stile = (title, body, o) => { o = o || {}; return C.tile((title ? '<div class="cs-stile-h">' + (o.icon ? '<span class="cs-stile-ic">' + C.I(o.icon, 18) + "</span>" : "") + "<div><h2>" + esc(title) + "</h2>" + (o.sub ? '<p class="cs-stile-sub">' + o.sub + "</p>" : "") + "</div>" + (o.right ? '<span class="cs-stile-r">' + o.right + "</span>" : "") + "</div>" : "") + body, { cls: "cs-stile" + (o.wide ? " cs-span2" : "") + (o.cls ? " " + o.cls : ""), key: o.key, color: o.color, bot: o.bot, attrs: o.attrs }); };

  // ------------------------------------------------------------------ frames
  const TABS = [
    { id: "home", label: "Home", icon: "home", on: (s) => s === "home" || s === "dock" },
    { id: "now", label: "Work", icon: "now", on: (s) => s === "now" || /^stage-/.test(s) },
    { id: "inbox-needs-you", label: "Inbox", icon: "inbox", on: (s) => /^inbox-/.test(s), badge: true },
    { id: "bots", label: "Bots", icon: "bots", on: (s) => s === "bots" || /^bot-/.test(s) || /^chat/.test(s) },
    { id: "call", label: "Phone", icon: "phone", on: (s) => ["call", "war-room", "voice", "an-sms"].includes(s) },
  ];
  C.TABS = TABS;
  function logo() { return '<span class="cs-logo" aria-label="Cindro"><i aria-hidden="true"></i><span>cindro</span></span>'; }
  function connPill(ctx) {
    const c = ctx.sel.connection();
    const tone = c.state === "online" ? "ok" : c.state === "unreachable" ? "red" : "amber";
    return '<button type="button" class="cs-conn cs-conn-' + tone + '" ' + ctx.overlay("connection-banner", { kind: "status" }) + ' data-feature="X1 X4 X6">' + C.dot(tone === "ok" ? "ok" : tone === "red" ? "red" : "amber") + "<span>" + esc(c.text) + "</span></button>";
  }
  function devDots(ctx) {
    return '<span class="cs-devs" aria-label="Your devices">' + ctx.sel.devicesDots().map((d) => '<span class="cs-dev cs-dev-' + esc(d.status) + '" title="' + esc(d.name + " · " + d.status) + '">' + C.I(d.icon === "server" ? "server" : d.icon, 15) + '<i aria-hidden="true"></i><span class="cs-sr">' + esc(d.name + ", " + d.status) + "</span></span>").join("") + "</span>";
  }
  function modeChip(ctx) {
    const m = ctx.sel.mode();
    return '<button type="button" class="cs-mode" ' + ctx.overlay("mode-chip") + ' data-feature="A.modes">' + C.I(m.name === "Free" ? "sun" : m.name === "Sleep" ? "moon" : "flag", 15) + "<span>" + esc(m.text) + "</span></button>";
  }
  C.stopBtn = (ctx, compact) => {
    const st = ctx.state.stop.active;
    const tour = ctx.state.tour && Sim.TOUR[ctx.state.tour.step] && Sim.TOUR[ctx.state.tour.step].target === "stop";
    if (st) return '<button type="button" class="cs-stop cs-stop-on' + (compact ? " cs-stop-sm" : "") + '" ' + ctx.act("stop.resume") + ' data-feature="X7">' + C.I("play", 16) + "<span>" + (ctx.state.stop.resuming ? "Resuming…" : "Resume") + "</span></button>";
    return '<button type="button" class="cs-stop' + (compact ? " cs-stop-sm" : "") + (tour ? " cs-tour-target" : "") + '" ' + ctx.hold("stop.all", null, "stop everything") + ' aria-label="STOP everything (hold)" data-feature="X7 P.stop-everything">' + '<i class="cs-stop-sq" aria-hidden="true"></i><span>STOP</span></button>';
  };
  function tabsHTML(ctx) {
    const n = ctx.sel.needsCount();
    return '<nav class="cs-tabs" aria-label="Main">' + TABS.map((t) => { const on = t.on(ctx.screen);
      return '<a href="#' + t.id + '" class="cs-tabi' + (on ? " on" : "") + '" ' + ctx.go(t.id) + (on ? ' aria-current="page"' : "") + ">" + esc(t.label) + (t.badge && n ? '<em aria-label="' + n + ' need you">' + n + "</em>" : "") + "</a>"; }).join("") + "</nav>";
  }
  function winFull(ctx, body) {
    const setOn = /^set-/.test(ctx.screen) || ctx.screen === "custom-page";
    const title = '<div class="cs-title">' + logo() + connPill(ctx) + devDots(ctx) + '<span class="cs-grow"></span>' + ctx.windowButtons() + "</div>";
    if (ctx.chromeless) return '<div class="cs-app cs-win cs-chromeless">' + title + C.banners(ctx) + '<main class="cs-main">' + body + "</main></div>";
    const bar = '<div class="cs-appbar">' + tabsHTML(ctx) + '<span class="cs-grow"></span>' + modeChip(ctx) +
      C.ibtn("search", "Search (Ctrl K)", ctx.go("lens"), "cs-bar-ib" + (ctx.screen === "lens" ? " on" : "")) +
      C.ibtn("mic", "Talk to Cindro", ctx.act("voice.open", { bot: "cindro" }), "cs-bar-ib" + (ctx.screen === "voice" ? " on" : "")) +
      '<a href="#set-you" class="cs-settab' + (setOn ? " on" : "") + '" ' + ctx.go("set-you") + (setOn ? ' aria-current="page"' : "") + ">" + C.I("gear", 17) + "<span>Settings</span></a>" + C.stopBtn(ctx) + "</div>";
    return '<div class="cs-app cs-win">' + title + bar + C.banners(ctx) + '<main class="cs-main">' + body + "</main>" + (C.drivingAmbient ? C.drivingAmbient(ctx) : "") + "</div>";
  }
  function bottomNav(ctx, items) {
    const n = ctx.sel.needsCount();
    return '<nav class="cs-bnav" aria-label="Main">' + items.map((t) =>
      '<a href="#' + t.id + '" class="cs-bnavi' + (t.active ? " on" : "") + '" ' + ctx.go(t.id) + (t.active ? ' aria-current="page"' : "") + ">" + '<span class="cs-bnav-ic">' + C.I(t.icon, 21) + (t.badge && n ? '<em aria-label="' + n + ' need you">' + n + "</em>" : "") + "</span><span>" + esc(t.label) + "</span></a>").join("") + "</nav>";
  }
  function winCompact(ctx, body) {
    const title = '<div class="cs-title cs-title-c">' + logo() + '<span class="cs-grow"></span>' + (ctx.chromeless ? "" : C.stopBtn(ctx, true)) + ctx.windowButtons() + "</div>";
    const nav = ctx.nav.map((n) => Object.assign({}, n, { badge: n.id === "inbox-needs-you" }));
    return '<div class="cs-app cs-win cs-docked">' + title + (ctx.chromeless ? "" : '<div class="cs-cstrip">' + connPill(ctx) + modeChip(ctx) + "</div>") + C.banners(ctx) + '<main class="cs-main">' + body + "</main>" + (ctx.chromeless ? "" : bottomNav(ctx, nav)) + (C.drivingAmbient ? C.drivingAmbient(ctx) : "") + "</div>";
  }
  const NO_NAV_PHONE = /^(chat|chat-plan|chat-coding|chat-coworker|stage-.*|call|voice|war-room|bot-studio|custom-page)$/;
  function phone(ctx, body) {
    const showNav = !ctx.chromeless && !NO_NAV_PHONE.test(ctx.screen);
    const nav = ctx.nav.map((n) => Object.assign({}, n, { badge: n.id === "inbox-needs-you", active: n.active || (n.id === "an-more" && (/^set-/.test(ctx.screen) || ["lens", "now", "an-sms", "custom-page"].includes(ctx.screen))) }));
    return '<div class="cs-app cs-phone' + (showNav ? "" : " cs-nonav") + '">' + C.banners(ctx) + '<main class="cs-main">' + body + "</main>" + (showNav ? bottomNav(ctx, nav) : "") + "</div>";
  }

  // ------------------------------------------------------------------ OS pieces in Studio style
  const redact = (ctx, n) => (ctx.state.phone.locked && (n.channel === "Needs you" || n.approval) ? { title: C.botName(ctx, n.bot) + " needs your OK", text: "Unlock to see what it is" } : n);
  C.redact = redact;
  C.noteActs = (ctx, n) => (n.actions || []).slice(0, 3).map((a, i) => C.btn(a.label, ctx.act(a.act, a.arg || {}) + " data-dismiss-note", { kind: i === 0 ? "white" : "glass", sm: true })).join("");
  const system = {
    osToast(ctx) {
      const n = ctx.params.note, b = ctx.sel.bot(n.bot);
      return '<div class="cs-ostoast" ' + C.toneAttr(b) + " " + ctx.feature("N.desktop-notifications", "N.scheduled-reminders", "P.notifications") + '><div class="cs-ostoast-top">' + '<i class="cs-logo-mini" aria-hidden="true"></i>Cindro · ' + esc(n.channel || "Updates") + '<button type="button" class="cs-ostoast-x" aria-label="Dismiss" ' + ctx.act("ui.dismissOsToast") + ">" + C.I("x", 14) + "</button></div>" +
        '<div class="cs-ostoast-main" role="button" tabindex="0" ' + ctx.act("notification.open", { id: n.id }) + ">" + C.face(ctx, b, 44) + "<div><strong>" + esc(n.title) + "</strong><p>" + esc(n.text || "") + "</p></div></div>" +
        ((n.actions || []).length ? '<div class="cs-ostoast-acts">' + C.noteActs(ctx, n) + "</div>" : "") + "</div>";
    },
    headsUp(ctx) {
      const n = ctx.params.note, r = redact(ctx, n), b = ctx.sel.bot(n.bot);
      const amber = n.channel === "Needs you" || n.approval;
      return '<div class="cs-headsup' + (amber ? " cs-headsup-amber" : "") + '" ' + ctx.feature("C.fcm-push", "P.notifications", "C.lockscreen-approval") + '><button type="button" class="cs-headsup-main" ' + ctx.act("notification.open", { id: n.id }) + ">" + C.face(ctx, b, 38) + '<span><span class="cs-headsup-app">Cindro · ' + esc(n.channel || "") + "</span><strong>" + esc(r.title) + "</strong><span>" + esc(r.text || "") + "</span></span></button>" +
        (ctx.state.phone.locked || !(n.actions || []).length ? "" : '<div class="cs-headsup-acts">' + C.noteActs(ctx, n) + "</div>") + "</div>";
    },
    lockScreen(ctx) {
      const s = ctx.state, d = new Date(s.clock.now);
      const notes = s.notifications.filter((n) => !n.read || n.ongoing).slice(0, 4);
      return '<div class="cs-lks"><div class="cs-lks-time">' + esc(ctx.fmt.clock(s.clock.now)) + '</div><div class="cs-lks-date">' + esc(d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })) + "</div>" +
        '<div class="cs-lks-notes">' + notes.map((n) => { const r = redact(ctx, n); return '<button type="button" class="cs-lks-note" data-key="ln-' + esc(n.id) + '" ' + ctx.act("notification.open", { id: n.id }) + ">" + C.faceId(ctx, n.bot, 32) + "<span><strong>" + esc(r.title) + "</strong><span>" + esc(r.text || "") + "</span></span></button>"; }).join("") + "</div>" +
        '<button type="button" class="cs-lks-unlock" ' + ctx.act("phone.unlock") + ">" + C.I("fingerprint", 30) + "<span>Touch to unlock</span></button></div>";
    },
  };

  // ------------------------------------------------------------------ register
  Sim.registerLook({
    id: "c", name: "Studio", theme: "dark",
    fonts: ["https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;600;700&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap"],
    parts: ["look-home.js", "look-chat.js", "look-bots.js", "look-stage.js", "look-inbox.js", "look-phone.js", "look-settings.js", "look-settings2.js", "look-setup.js", "look-overlays.js", "look-os.js"],
    frame: {
      windows(ctx, body) { return ctx.compact || ctx.screen === "dock" ? winCompact(ctx, body) : winFull(ctx, body); },
      android: phone,
    },
    system,
  });
})();
