// Look B · Paper. Cream paper (or warm dark paper), Instrument Serif headlines, Inter body, ink pill
// buttons, a team strip of bot "people", a ticket stack for things that need you, and editorial
// chats. One renderer, three entry pages: b-light (theme light), b-dark (theme dark) and b-plus
// (theme auto, plus: live work on job cards and a soft glow on a face only when that bot needs you).
// This file registers the look, holds the shared helpers (Sim.B) and draws the frames and OS pieces.
// The screens and overlays live in the look-*.js part files.
(function () {
  "use strict";
  const Sim = window.Sim;
  const esc = Sim.esc;
  const B = (Sim.B = {});

  // ------------------------------------------------------------------ tiny helpers
  B.esc = esc;
  B.attr = (o) => Sim.attrJSON(o);
  B.plus = (ctx) => !!(ctx && ctx.config && ctx.config.plus);
  B.cls = (ctx, base) => base + (B.plus(ctx) ? " b-plus" : "") + (ctx && ctx.compact ? " b-compact" : "") + (ctx && ctx.isAndroid ? " b-phone" : "");
  // root of a frame: adds the text size and accent from Settings · You
  B.root = (ctx, base) => { const v = (ctx.state.ui && ctx.state.ui.view) || {}; const acc = /^#[0-9a-f]{6}$/i.test(v.accent || "") ? v.accent : "";
    return 'class="' + B.cls(ctx, base) + (v.textSize === "large" ? " b-bigtext" : "") + '"' + (acc ? ' style="--p-focus:' + acc + '"' : ""); };
  B.view = (ctx, key, def) => { const v = ctx.state.ui.view || {}; return v[key] != null ? v[key] : def; };
  B.tab = (key, value) => Sim.attrs.act("ui.tab", { key, value });
  B.botName = (ctx, id) => { const b = ctx.sel.bot(id); return b ? b.name : "Cindro"; };
  B.tone = (t) => "b-t-" + ({ amber: "amber", live: "live", ok: "ok", red: "red" }[t] || "muted");
  B.offline = (ctx) => ctx.state.conn.state !== "online";
  B.stale = (ctx) => B.offline(ctx) ? '<span class="b-stale">' + ctx.icon("clock", 12) + "From " + esc(ctx.fmt.ago(ctx.state.conn.lastOnline)) + "</span>" : "";
  B.n = (n, one, many) => Sim.fmt.plural(n, one, many);
  B.words = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
  B.word = (n) => B.words[n] || String(n);

  // ------------------------------------------------------------------ buttons and controls
  // opts: kind ink|soft|line|ghost|terra|stop|danger, icon, sm, lg, wide, cls, disabled, type, label (aria), hold
  B.btn = function (label, attrs, opts) {
    opts = opts || {};
    const k = opts.kind || "soft";
    const c = "b-btn b-btn-" + k + (opts.sm ? " b-btn-sm" : "") + (opts.lg ? " b-btn-lg" : "") + (opts.wide ? " b-btn-wide" : "") + (opts.hold ? " b-hold" : "") + (opts.cls ? " " + opts.cls : "");
    return '<button type="' + (opts.type || "button") + '" class="' + c + '" ' + (attrs || "") + (opts.disabled ? ' aria-disabled="true"' : "") + (opts.label ? ' aria-label="' + esc(opts.label) + '"' : "") + ">" +
      (opts.icon ? Sim.icon(opts.icon, opts.sm ? 15 : 17) : "") + "<span>" + esc(label) + "</span>" + (opts.after || "") + "</button>";
  };
  B.ibtn = function (icon, label, attrs, cls, size) {
    return '<button type="button" class="b-ibtn' + (cls ? " " + cls : "") + '" aria-label="' + esc(label) + '" title="' + esc(label) + '" ' + (attrs || "") + ">" + Sim.icon(icon, size || 19) + "</button>";
  };
  B.link = (label, attrs, muted) => '<button type="button" class="b-link' + (muted ? " b-link-muted" : "") + '" ' + (attrs || "") + ">" + esc(label) + "</button>";
  B.tag = (text, tone, icon) => '<span class="b-tag' + (tone ? " b-tag-" + tone : "") + '">' + (icon ? Sim.icon(icon, 13) : "") + esc(text) + "</span>";
  B.switch = (on, attrs, label) => '<button type="button" role="switch" class="b-switch" aria-checked="' + !!on + '" aria-label="' + esc(label) + '" ' + (attrs || "") + "></button>";
  // segmented: items [[value, label]], cur, attrFor(value)
  B.seg = (items, cur, attrFor, label, big) => '<div class="b-seg' + (big ? " b-seg-big" : "") + '" role="group" aria-label="' + esc(label || "Choose") + '">' + items.map((it) =>
    '<button type="button" aria-pressed="' + (String(it[0]) === String(cur)) + '" ' + attrFor(it[0]) + ">" + esc(it[1]) + "</button>").join("") + "</div>";
  // Off / Ask / On style grants. values: on|asks|off (or ask)
  B.tri = (cur, attrFor, label, opts) => {
    const vals = (opts && opts.values) || [["off", "Off"], ["asks", "Ask"], ["on", "On"]];
    const norm = cur === "ask" ? (vals.some((v) => v[0] === "ask") ? "ask" : "asks") : cur;
    return B.seg(vals, norm, attrFor, label);
  };
  B.chip = (label, attrs, pressed, disabled) => '<button type="button" class="b-chip"' + (pressed != null ? ' aria-pressed="' + !!pressed + '"' : "") + (disabled ? " disabled" : "") + " " + (attrs || "") + ">" + esc(label) + "</button>";

  // X5 secure change drawn in place. html = the normal control.
  B.secure = function (ctx, key, html) {
    const p = ctx.pending(key);
    if (!p) return html;
    if (p.state === "waiting") return '<span class="b-pend" role="status">' + ctx.icon("fingerprint", 15) + (ctx.isWindows ? "Waiting for your phone…" : "Waiting for your fingerprint…") +
      B.link("Cancel", ctx.act("secure.cancel", { key }), true) + "</span>";
    if (p.state === "needs-pin") return '<span class="b-pend">' + ctx.icon("key", 15) + "Set a recovery PIN first" + B.link("Set one", ctx.go("set-permissions")) + B.link("Cancel", ctx.act("secure.cancel", { key }), true) + "</span>";
    const fid = "pin-" + key.replace(/[^a-z0-9]/gi, "-");
    return '<span class="b-pend"><form ' + ctx.act("secure.pin", { key }) + '><label class="b-sr" for="' + fid + '">Recovery PIN</label><input id="' + fid + '" name="pin" inputmode="numeric" autocomplete="off" maxlength="6" placeholder="PIN">' +
      B.btn("OK", "", { kind: "ink", sm: true, type: "submit" }) + "</form>" + B.link("Cancel", ctx.act("secure.cancel", { key }), true) + "</span>";
  };

  // ------------------------------------------------------------------ faces
  B.needs = (ctx, botId) => ctx.sel.needsYou(botId).length > 0;
  // A tinted disc with the bot's face. Glow only in B+ and only when the bot needs you.
  B.disc = function (ctx, bot, size, opts) {
    opts = opts || {};
    if (typeof bot === "string") bot = ctx.sel.bot(bot);
    const z = size || 44;
    if (!bot) return '<span class="b-disc" style="--c:#c4562b;width:' + z + "px;height:" + z + 'px">' + ctx.face("#f4f4f5", "blob", "idle", Math.round(z * 0.8), { shadow: 0 }) + "</span>";
    const glow = B.plus(ctx) && !opts.noGlow && B.needs(ctx, bot.id);
    return '<span class="b-disc' + (glow ? " b-glow" : "") + (opts.ring && B.needs(ctx, bot.id) ? " b-disc-ring" : "") + '" style="--c:' + esc(bot.color) + ";width:" + z + "px;height:" + z + 'px">' +
      ctx.faceFor(bot, Math.round(z * 0.82), { shadow: 0, still: opts.still }) + "</span>";
  };
  B.rawDisc = (ctx, color, body, state, size) => '<span class="b-disc" style="--c:' + esc(color) + ";width:" + size + "px;height:" + size + 'px">' + ctx.face(color, body, state || "idle", Math.round(size * 0.82), { shadow: 0 }) + "</span>";
  B.actLine = function (ctx, botId, cls) {
    const a = ctx.sel.activity(botId);
    return '<span class="b-act ' + B.tone(a.tone) + (a.tone === "live" ? " b-act-live" : "") + (cls ? " " + cls : "") + '"><i class="b-dot"></i><span class="b-ellip">' + esc(a.text) + "</span></span>";
  };

  // ------------------------------------------------------------------ text blocks
  B.kicker = (text, count, extra) => '<h2 class="b-kicker">' + esc(text) + (count != null ? ' <span class="b-count">· ' + esc(count) + "</span>" : "") + (extra || "") + "</h2>";
  B.secHead = (text, right, count) => '<div class="b-sec-head">' + B.kicker(text, count) + (right || "") + "</div>";
  // big serif headline. title may contain an <em> part passed separately.
  B.head = (title, em, lede, right) => '<header class="b-head"><div class="b-head-row"><h1>' + esc(title) + (em ? " <em>" + esc(em) + "</em>" : "") + "</h1>" + (right || "") + "</div>" + (lede ? '<p class="b-lede">' + lede + "</p>" : "") + "</header>";
  B.empty = (ctx, icon, title, text, acts) => '<div class="b-empty">' + ctx.icon(icon, 30) + '<p class="b-serif">' + esc(title) + "</p>" + (text ? "<p>" + esc(text) + "</p>" : "") + (acts ? '<div class="b-acts">' + acts + "</div>" : "") + "</div>";
  B.err = (ctx, text, acts) => '<div class="b-err" role="alert">' + ctx.icon("alert", 17) + "<div>" + esc(text) + (acts ? '<div class="b-acts" style="margin-top:8px">' + acts + "</div>" : "") + "</div></div>";
  B.proof = (ctx, text) => '<div class="b-proof">' + ctx.icon("check-circle", 17) + "<span>" + esc(text) + "</span></div>";
  B.row = (o) => '<div class="b-row"' + (o.key ? ' data-key="' + esc(o.key) + '"' : "") + ">" + (o.lead || "") + '<div class="b-row-main"><div class="b-row-t">' + o.t + "</div>" + (o.s ? '<div class="b-row-s">' + o.s + "</div>" : "") + "</div>" + (o.r ? '<div class="b-row-r">' + o.r + "</div>" : "") + "</div>";
  B.rowBtn = (o, attrs) => '<button type="button" class="b-row"' + (o.key ? ' data-key="' + esc(o.key) + '"' : "") + " " + attrs + ">" + (o.lead || "") + '<span class="b-row-main"><span class="b-row-t">' + o.t + "</span>" + (o.s ? '<span class="b-row-s" style="display:block">' + o.s + "</span>" : "") + "</span>" + (o.r ? '<span class="b-row-r">' + o.r + "</span>" : "") + "</button>";
  B.ico = (ctx, name, sm) => '<span class="b-ico' + (sm ? " b-ico-sm" : "") + '">' + ctx.icon(name, sm ? 16 : 19) + "</span>";
  B.card = (inner, cls, attrs) => '<section class="b-card ' + (cls || "b-card-pad") + '" ' + (attrs || "") + ">" + inner + "</section>";

  // ------------------------------------------------------------------ progress
  B.bar = (pct, tone, thin) => '<div class="b-bar' + (tone ? " " + tone : "") + (thin ? " b-bar-thin" : "") + '" role="progressbar" aria-valuenow="' + Math.round(pct) + '" aria-valuemin="0" aria-valuemax="100"><i style="width:' + Math.max(2, Math.min(100, pct)) + '%"></i></div>';
  B.ring = function (pct, size, tone, label) {
    const z = size || 52, r = z / 2 - 4, c = 2 * Math.PI * r, off = c * (1 - Math.max(0, Math.min(100, pct)) / 100);
    return '<span class="b-ring' + (tone ? " " + tone : "") + '" style="width:' + z + "px;height:" + z + 'px" role="img" aria-label="' + esc(label || Math.round(pct) + "% done") + '"><svg width="' + z + '" height="' + z + '" aria-hidden="true"><circle class="trk" cx="' + z / 2 + '" cy="' + z / 2 + '" r="' + r + '" fill="none" stroke-width="5"/><circle class="arc" cx="' + z / 2 + '" cy="' + z / 2 + '" r="' + r + '" fill="none" stroke-width="5" stroke-linecap="round" stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + off.toFixed(1) + '"/></svg><b>' + Math.round(pct) + "</b></span>";
  };
  // a small live terminal: lines [{t, c}] or strings
  B.term = function (lines, caret, big, key) {
    return '<div class="b-term' + (big ? " b-term-big" : "") + '"' + (key ? ' data-autoscroll="' + esc(key) + '"' : "") + ">" + lines.map((l, i) => {
      const t = typeof l === "string" ? l : l.t, c = typeof l === "string" ? (/^PASS|^Done|^ok/i.test(l) ? "ok" : /^FAIL|error/i.test(l) ? "bad" : /^\$/.test(l) ? "" : "dim") : l.c || "";
      return '<div class="l ' + c + '" data-key="tl-' + i + "-" + esc(String(t).slice(0, 18)) + '">' + esc(t) + "</div>";
    }).join("") + (caret ? '<div class="l"><span class="b-cur"></span></div>' : "") + "</div>";
  };
  // progress of a job 0..100
  B.jobPct = function (ctx, j) {
    if (j.state === "done") return 100;
    if (j.progress != null) return Math.round(j.progress * 100);
    const st = j.steps || [];
    if (!st.length) return 0;
    return Math.round((st.filter((x) => x.state === "done").length + 0.5) / st.length * 100);
  };
  B.jobTone = (j) => ["needs-ok", "needs-input"].includes(j.state) ? "amber" : ["done"].includes(j.state) ? "ok" : "";
  B.jobWord = function (ctx, j) {
    const st = ctx.sel.currentStep(j);
    return {
      starting: "Starting", running: st ? st.text : "Working", "needs-ok": "Needs your OK", "needs-input": "Asked you something", "on-call": "On a call",
      queued: "Waiting its turn", held: "On hold", paused: "Paused", stopping: "Stopping", stopped: "Stopped", done: "Done", failed: "Didn't work", "laptop-offline": "Laptop offline",
    }[j.state] || j.state;
  };
  // the live part of a running job card. Plus: ring + tiny terminal (coding) or page flip / waves. Plain: a bar.
  B.jobLive = function (ctx, j, opts) {
    opts = opts || {};
    const pct = B.jobPct(ctx, j), tone = B.jobTone(j);
    if (!B.plus(ctx)) {
      const steps = (j.steps || []);
      return B.bar(pct, tone) + (steps.length && !opts.noSteps ? '<div class="b-steps">' + steps.slice(0, 4).map((s) => '<span class="' + (s.state === "current" ? "cur" : "") + '">' + esc(s.text) + "</span>").join("") + "</div>" : "");
    }
    let live = "";
    const tick = Math.floor(ctx.state.clock.ticks || 0);
    if (j.kind === "coding" && (j.tail || j.log)) {
      const src = (j.log && j.log.length ? j.log : j.tail) || [];
      const n = 3, start = Math.max(0, (tick % Math.max(1, src.length - n + 1)));
      live = B.term(src.slice(start, start + n), j.state === "running");
    } else if (j.kind === "call" || j.state === "on-call") {
      live = '<div class="b-wave" aria-hidden="true">' + [0, 1, 2, 3, 4, 5, 6].map((k) => '<i style="--k:' + k + '"></i>').join("") + "</div>";
    } else if (j.state === "running" || j.state === "needs-input" || j.state === "needs-ok") {
      live = "";
    }
    return '<div class="b-work-r" style="margin-top:12px">' + (j.state === "on-call" ? live : '<div class="b-grow">' + (ctx.sel.currentStep(j) ? '<div class="b-small">' + esc(ctx.sel.currentStep(j).text) + " · " + esc(ctx.fmt.dur(ctx.sel.stepSeconds(j))) + "</div>" : "") +
      (j.kind !== "coding" && j.kind !== "call" ? '<div class="b-pages" aria-hidden="true" style="margin:8px 0 0">' + [0, 1, 2, 3].map((k) => '<i style="--k:' + k + '"></i>').join("") + "</div>" : "") + "</div>" + B.ring(pct, 52, tone)) + "</div>" +
      (j.kind === "coding" ? live : "");
  };

  // ------------------------------------------------------------------ tabs, sheets, page wrappers
  // underline tabs stored in ui.view[key]
  B.utabs = (ctx, key, items, cur, label) => '<div class="b-utabs" role="tablist" aria-label="' + esc(label || "Sections") + '">' + items.map((it) =>
    '<button type="button" role="tab" aria-selected="' + (it[0] === cur) + '" ' + B.tab(key, it[0]) + ">" + esc(it[1]) + (it[2] ? ' <span class="b-badge">' + esc(it[2]) + "</span>" : "") + "</button>").join("") + "</div>";
  // pill tabs that navigate
  B.navTabs = (ctx, items, label) => '<nav class="b-tabs" aria-label="' + esc(label || "Views") + '">' + items.map((it) =>
    '<a href="#' + esc(it.id) + '" ' + ctx.go(it.id, it.params) + (it.active ? ' aria-current="page"' : "") + ">" + (it.icon ? ctx.icon(it.icon, 16) : "") + esc(it.label) + (it.badge ? ' <span class="b-badge">' + it.badge + "</span>" : "") + "</a>").join("") + "</nav>";
  // A dialog on Windows, a bottom sheet on the phone. Draws its own scrim (click closes unless sticky).
  B.sheet = function (ctx, inner, opts) {
    opts = opts || {};
    const x = opts.noClose ? "" : B.ibtn("x", "Close", ctx.close(opts.id || ctx.screen), "b-x");
    const back = opts.sticky ? "" : " data-backdrop";
    if (ctx.isAndroid || opts.bottom) return '<div class="b-ov ' + B.cls(ctx, "") + '"><div class="b-scrim b-scrim-bottom"' + back + '><div class="b-sheet' + (opts.cls ? " " + opts.cls : "") + '"' + (opts.feature ? " " + ctx.feature(opts.feature) : "") + ">" + x + inner + "</div></div></div>";
    return '<div class="b-ov ' + B.cls(ctx, "") + '"><div class="b-scrim"' + back + '><div class="b-dialog' + (opts.wide ? " b-dialog-wide" : "") + (opts.cls ? " " + opts.cls : "") + '"' + (opts.feature ? " " + ctx.feature(opts.feature) : "") + ">" + x + inner + "</div></div></div>";
  };
  B.featAttr = (ctx) => (ctx.info && ctx.info.features && ctx.info.features.length ? " " + ctx.feature.apply(null, ctx.info.features) : "");
  B.page = (ctx, inner, cls) => '<div class="b-page' + (cls ? " " + cls : "") + '"' + B.featAttr(ctx) + ">" + inner + "</div>";
  // phone screen top: back + serif title + right side
  B.ptop = (ctx, title, opts) => {
    opts = opts || {};
    return '<div class="b-ptop">' + (opts.noBack ? "" : B.ibtn("chevron-left", "Back", opts.back || ctx.act("nav.back"))) + '<h1 class="b-ptitle b-grow b-ellip">' + esc(title) + "</h1>" + (opts.right || "") + "</div>";
  };

  // ------------------------------------------------------------------ frames
  const NAV_WORDS = { home: "Home", bots: "Bots", "inbox-needs-you": "Inbox", lens: "Search", "set-you": "Settings", "an-more": "More" };
  function navLinks(ctx) {
    return ctx.nav.map((n) => '<a href="#' + esc(n.id) + '" ' + ctx.go(n.id) + (n.active ? ' aria-current="page"' : "") + ">" + esc(NAV_WORDS[n.id] || n.label) +
      (n.badge ? '<span class="b-badge" aria-label="' + n.badge + ' need you">' + n.badge + "</span>" : "") + "</a>").join("");
  }
  B.connPill = function (ctx) {
    const c = ctx.sel.connection();
    const word = c.state === "online" ? (ctx.state.conn.client ? "Connected to " + ctx.state.conn.client.server : "Online") : c.state === "unreachable" ? "Can't reach Core" : c.state === "connecting" ? "Connecting" : "Offline";
    const k = c.state === "online" ? "b-pill-ok" : "b-pill-warn";
    return '<button type="button" class="b-pill ' + k + '" ' + ctx.overlay("connection-banner", { kind: "status" }) + ' aria-label="Connection: ' + esc(c.text) + '" ' + ctx.feature("X.connection-pill") + '><i class="b-dot"></i>' + esc(word) + "</button>";
  };
  B.devDots = (ctx) => '<span class="b-devdots" aria-label="Your devices">' + ctx.sel.devicesDots().map((d) => '<span class="b-devdot' + (d.status === "online" ? "" : " off") + '" title="' + esc(d.name + " · " + (d.status === "online" ? "online" : "offline")) + '">' + ctx.icon(d.icon || "desktop", 16) + "</span>").join("") + "</span>";
  B.modePill = (ctx) => { const m = ctx.sel.mode(); return '<button type="button" class="b-pill" ' + ctx.overlay("mode-chip") + ' aria-label="Mode: ' + esc(m.text) + '">' + ctx.icon("moon", 15) + esc(m.name === "Free" ? "Free" : m.name + (m.until ? " until " + ctx.fmt.time(m.until) : "")) + "</button>"; };
  B.stopBtn = (ctx, sm) => B.btn(ctx.state.stop.active ? "Stopped" : "STOP", ctx.hold("stop.all", null, "stop everything"), { kind: "stop", icon: "stop", hold: true, sm: sm, label: "Hold to stop everything", cls: "b-stopbtn" });

  function windowsFrame(ctx, body) {
    const s = ctx.state;
    if (ctx.chromeless) return '<div ' + B.root(ctx, "b-root b-win") + '><div class="b-chromeless-bar">' + ctx.windowButtons() + '</div><div class="b-chromeless-banners">' + ctx.banners() + '</div><main class="b-main">' + body + "</main>" + (B.drivingAmbient ? B.drivingAmbient(ctx) : "") + "</div>";
    const docked = ctx.compact;
    const top = '<header class="b-top">' +
      '<a href="#home" class="b-word" ' + ctx.go("home") + ' aria-label="Cindro home">cindro</a>' +
      (docked ? "" : '<nav class="b-nav" aria-label="Main">' + navLinks(ctx) + "</nav>") +
      '<div class="b-topr">' + (docked ? "" : B.modePill(ctx) + B.devDots(ctx)) + B.connPill(ctx) + B.stopBtn(ctx, docked) + "</div>" + ctx.windowButtons() + "</header>";
    return '<div ' + B.root(ctx, "b-root b-win") + '>' + top + ctx.banners() + '<main class="b-main" id="b-main">' + body + "</main>" +
      (docked ? '<nav class="b-bnav" aria-label="Main">' + navLinks(ctx) + "</nav>" : "") + (B.drivingAmbient ? B.drivingAmbient(ctx) : "") + "</div>";
  }
  const PHONE_NO_NAV = /^(chat|chat-plan|chat-coding|chat-coworker|stage-.*|call|voice|war-room|bot-studio|custom-page)$/;
  function androidFrame(ctx, body) {
    const showNav = !ctx.chromeless && !PHONE_NO_NAV.test(ctx.screen);
    return '<div ' + B.root(ctx, "b-root b-phone") + '>' + ctx.banners() + '<main class="b-main" id="b-main">' + body + "</main>" +
      (showNav ? '<nav class="b-bnav" aria-label="Main">' + navLinks(ctx) + "</nav>" : "") + "</div>";
  }

  // ------------------------------------------------------------------ OS pieces
  function redact(ctx, n) { return ctx.state.phone.locked && (n.channel === "Needs you" || n.approval) ? { title: B.botName(ctx, n.bot) + " needs your OK", text: "Unlock to see what it is" } : n; }
  function noteFace(ctx, n, z) { const b = ctx.sel.bot(n.bot); return b ? B.disc(ctx, b, z, { still: true }) : B.rawDisc(ctx, "#f4f4f5", "blob", "idle", z); }
  const system = {
    lockScreen(ctx) {
      const s = ctx.state, d = new Date(s.clock.now);
      const notes = s.notifications.filter((n) => !n.read || n.ongoing).slice(0, 4);
      return '<div class="b-sys ' + B.cls(ctx, "") + '"><div class="b-lock">' +
        '<div class="t">' + esc(ctx.fmt.clock(s.clock.now)) + '</div><div class="d">' + esc(ctx.fmt.longDay(s.clock.now)) + "</div>" +
        '<div class="b-lock-notes">' + notes.map((n) => { const r = redact(ctx, n);
          return '<button type="button" class="b-lock-note" data-key="ln-' + esc(n.id) + '" ' + ctx.act("notification.open", { id: n.id }) + ">" + noteFace(ctx, n, 36) + '<span class="b-grow"><strong>' + esc(r.title) + "</strong><span>" + esc(r.text || "") + "</span></span></button>"; }).join("") + "</div>" +
        '<button type="button" class="b-lock-unlock" ' + ctx.act("phone.unlock") + ">" + ctx.icon("fingerprint", 34) + "<span>Touch to unlock</span></button></div></div>";
    },
    headsUp(ctx) {
      const n = ctx.params.note, r = redact(ctx, n), locked = ctx.state.phone.locked;
      const acts = (n.actions || []).slice(0, 2);
      return '<div class="b-sys ' + B.cls(ctx, "") + '"><div class="b-hu">' +
        '<button type="button" class="b-hu-main" ' + ctx.act("notification.open", { id: n.id }) + ">" + noteFace(ctx, n, 40) + '<span class="b-grow"><small>Cindro · ' + esc(n.channel) + "</small><strong>" + esc(r.title) + "</strong><span>" + esc(r.text || "") + "</span></span></button>" +
        (locked || !acts.length ? "" : '<div class="b-hu-acts">' + acts.map((a, i) => B.btn(a.label, ctx.act(a.act, Object.assign({ id: n.id }, a.arg || {})) + " data-dismiss-note", { kind: i ? "soft" : "ink", sm: true })).join("") + "</div>") +
        "</div></div>";
    },
    osToast(ctx) {
      const n = ctx.params.note;
      const acts = (n.actions || []).slice(0, 2);
      return '<div class="b-ov ' + B.cls(ctx, "") + '"><div class="b-card b-osnote" style="position:relative">' +
        '<div style="display:flex;align-items:center;gap:6px;font:600 12px var(--sans);color:var(--p-muted);margin-bottom:8px">' + ctx.icon("sparkle", 13) + "Cindro<span class=\"b-grow\"></span>" + B.ibtn("x", "Dismiss", ctx.act("ui.dismissOsToast"), "", 15) + "</div>" +
        '<button type="button" class="b-hu-main" ' + ctx.act("notification.open", { id: n.id }) + ">" + noteFace(ctx, n, 40) + '<span class="b-grow"><strong>' + esc(n.title) + "</strong><span>" + esc(n.text || "") + "</span></span></button>" +
        (acts.length ? '<div class="b-hu-acts">' + acts.map((a, i) => B.btn(a.label, ctx.act(a.act, Object.assign({ id: n.id }, a.arg || {})) + " data-dismiss-note", { kind: i ? "soft" : "ink", sm: true })).join("") + "</div>" : "") +
        "</div></div>";
    },
  };

  Sim.registerLook({
    id: "b",
    name: "Paper",
    dir: "b",
    theme: "auto",
    fonts: ["https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Inter:wght@400;500;600;700&display=swap"],
    parts: ["look-home.js", "look-chat.js", "look-stage.js", "look-inbox.js", "look-bots.js", "look-phone.js", "look-setup.js", "look-settings.js", "look-settings2.js", "look-overlays.js"],
    frame: { windows: windowsFrame, android: androidFrame },
    system,
    screens: {},
    overlays: {},
  });
})();
