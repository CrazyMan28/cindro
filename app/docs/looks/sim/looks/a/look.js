// Look A · Orbit. Core: shared helpers (Sim.AO), the frame for Windows and Android, and the Home
// group (home, now, an-more, dock, lens, wake, core-unreachable, win-desktop, an-home-screen).
// Other screens live in look-*.js part files that call Sim.extendLook("a", ...).
// No sidebar: the executive sits in the centre with the team in orbit; one floating command bar
// (Ctrl K) does everything; work opens as full-screen glass layers; Esc / back closes them.
(function () {
  "use strict";
  const Sim = window.Sim;
  const h = Sim.h, raw = Sim.raw, esc = Sim.esc, fmt = Sim.fmt;
  const AO = (Sim.AO = {});

  // ------------------------------------------------------------------ small building blocks
  const I = (AO.I = (n, z, o) => Sim.icon(n, z || 18, o));
  AO.h = h; AO.raw = raw; AO.esc = esc;
  // A button. attrs is SafeHTML from ctx.act / ctx.go / ctx.overlay / ctx.close / ctx.hold.
  AO.btn = (label, attrs, kind, icon, cls) => raw('<button type="button" class="ao-btn' + (kind ? " ao-btn-" + kind : "") + (cls ? " " + cls : "") + '" ' + (attrs || "") + ">" + (icon ? I(icon, 16) : "") + (label != null && label !== "" ? "<span>" + esc(label) + "</span>" : "") + "</button>");
  AO.ibtn = (icon, label, attrs, cls) => raw('<button type="button" class="ao-iconbtn' + (cls ? " " + cls : "") + '" aria-label="' + esc(label) + '" title="' + esc(label) + '" ' + (attrs || "") + ">" + I(icon, 18) + "</button>");
  AO.chip = (label, attrs, on, extra) => raw('<button type="button" class="ao-chip' + (on ? " on" : "") + '" aria-pressed="' + (on ? "true" : "false") + '" ' + (attrs || "") + ">" + esc(label) + (extra || "") + "</button>");
  // A link that navigates (real <a href="#screen">)
  AO.a = (ctx, screen, params, inner, cls, extra) => raw('<a href="#' + esc(screen) + '" class="' + (cls || "") + '" ' + ctx.go(screen, params) + (extra ? " " + extra : "") + ">" + inner + "</a>");
  AO.tag = (text, tone) => raw('<span class="ao-tag' + (tone ? " " + tone : "") + '">' + esc(text) + "</span>");
  AO.cap = (text, tone, dot) => raw('<p class="ao-cap' + (tone ? " " + tone : "") + '">' + (dot ? '<i class="dot"></i>' : "") + esc(text) + "</p>");
  AO.toneCls = (t) => ({ amber: "ao-tone-amber", live: "ao-tone-live", ok: "ao-tone-ok", red: "ao-tone-red" }[t] || "ao-tone-muted");
  AO.ago = (ts) => fmt.ago(ts);
  AO.uid = (() => { let n = 0; return (p) => (p || "ao") + "-" + (++n); })();

  // Ring around a face for its truthful state: amber pulse (needs you), blue spin (working) ...
  AO.ring = (state) => raw({ approval: '<i class="ao-ring-amber"></i>', blocked: '<i class="ao-ring-amber"></i>', alert: '<i class="ao-ring-red"></i>', working: '<i class="ao-ring-blue"></i>', using_tool: '<i class="ao-ring-blue"></i>', thinking: '<i class="ao-ring-violet"></i>', talking: '<i class="ao-ring-green"></i>', listening: '<i class="ao-ring-green"></i>' }[state] || "");
  // A bot's face in a glass bubble with its ring.
  AO.bub = (ctx, b, size, inner, cls) => {
    const st = Sim.faceState(b.id), pad = Math.round(size * 0.12);
    return h`<span class="ao-bub glassy${st === "sleeping" || st === "offline" ? " dim" : ""}${cls ? " " + cls : ""}" style="width:${size + pad * 2}px;height:${size + pad * 2}px">${ctx.faceFor(b, size)}${AO.ring(st)}${inner || ""}</span>`;
  };
  AO.faceRing = (ctx, b, size) => h`<span class="ao-headface">${ctx.faceFor(b, size)}${AO.ring(Sim.faceState(b.id))}</span>`;
  AO.botFace = (ctx, id, size) => { const b = ctx.sel.bot(id); return b ? ctx.faceFor(b, size) : ctx.face("#a98bff", "circle", "idle", size); };

  // Off / Ask / On segmented control. opts: { options: [[value,label]], act, arg(value) }
  AO.seg = (ctx, label, value, options, actName, argFn) => h`<div class="ao-seg" role="group" aria-label="${label}">${options.map((o) => raw('<button type="button" class="' + (o[0] === "ask" ? "ask" : "") + '" aria-pressed="' + (o[0] === value) + '" ' + ctx.act(actName, argFn(o[0])) + ">" + esc(o[1]) + "</button>"))}</div>`;
  AO.OAO = [["off", "Off"], ["ask", "Ask"], ["on", "On"]];
  // A real checkbox switch. inputAttrs from ctx.input(...)
  AO.sw = (label, on, inputAttrs, disabled) => raw('<label class="ao-switch"><span class="ao-sr">' + esc(label) + '</span><input type="checkbox"' + (on ? " checked" : "") + (disabled ? " disabled" : "") + " " + (inputAttrs || "") + "><span></span></label>");
  // One option row: text on the left, a control on the right.
  AO.opt = (title, sub, control, icon, key) => h`<div class="ao-opt"${key ? raw(' data-key="' + esc(key) + '"') : ""}>${icon ? raw('<span class="ao-row-ic">' + I(icon, 18) + "</span>") : ""}<div class="ao-row-main"><strong>${title}</strong>${sub ? h`<span>${sub}</span>` : ""}</div><div class="ao-row-right">${control || ""}</div></div>`;
  // A list row; tag "a"/"button"/"div"
  AO.row = (o) => {
    const lead = o.face ? raw('<span class="ao-row-ic" style="background:none">' + o.face + "</span>") : o.icon ? raw('<span class="ao-row-ic">' + I(o.icon, 18) + "</span>") : "";
    const body = h`${lead}<span class="ao-row-main"><strong>${o.title}</strong>${o.sub ? h`<span>${o.sub}</span>` : ""}</span>${o.right ? raw('<span class="ao-row-right">' + o.right + "</span>") : ""}`;
    const key = o.key ? ' data-key="' + esc(o.key) + '"' : "";
    if (o.go) return raw('<a href="#' + esc(o.go) + '" class="ao-row" ' + o.goAttrs + key + ">" + body + "</a>");
    if (o.attrs) return raw('<button type="button" class="ao-row" ' + o.attrs + key + ">" + body + "</button>");
    return raw('<div class="ao-row"' + key + ">" + body + "</div>");
  };
  AO.card = (title, body, opts) => {
    opts = opts || {};
    return h`<section class="ao-card ao-glass${opts.cls ? " " + opts.cls : ""}"${opts.key ? raw(' data-key="' + esc(opts.key) + '"') : ""}${opts.feature ? raw(" " + opts.feature) : ""}>${title || opts.right || opts.icon ? h`<div class="ao-card-head">${opts.icon ? raw('<span class="ao-row-ic">' + I(opts.icon, 18) + "</span>") : ""}<h3 class="ao-h3">${title || ""}</h3>${opts.right || ""}</div>` : ""}${body}</section>`;
  };
  AO.empty = (icon, title, text, action) => h`<div class="ao-empty"><span class="ic">${I(icon, 28)}</span><h3>${title}</h3>${text ? h`<p>${text}</p>` : ""}${action || ""}</div>`;
  AO.note = (text, tone, icon) => h`<div class="ao-note${tone ? " " + tone : ""}">${I(icon || "info", 16)}<span>${text}</span></div>`;
  AO.cached = (ctx) => ctx.state.conn.state !== "online" ? h`<span class="ao-cached">${I("clock", 12)}From ${fmt.ago(ctx.state.conn.lastOnline)}</span>` : "";
  AO.bar = (frac, tone) => h`<div class="ao-bar${tone ? " " + tone : ""}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(frac * 100)}"><i style="width:${Math.max(2, Math.min(100, frac * 100)).toFixed(1)}%"></i></div>`;
  AO.steps = (ctx, j) => h`<ol class="ao-steps">${(j.steps || []).map((st) => h`<li class="${st.state}"><span class="st">${st.state === "done" ? I("check", 12) : ""}</span><span>${st.text}</span><span class="t">${st.state === "done" && st.took != null ? fmt.dur(st.took) : st.state === "current" ? fmt.dur(ctx.sel.stepSeconds(j)) : ""}</span></li>`)}</ol>`;
  // X5: draw a secure control in its three states.
  AO.secure = (ctx, key, control) => {
    const p = ctx.pending(key);
    if (!p) return control;
    if (p.state === "waiting") return h`<span class="ao-pend" role="status"><span class="ao-dots"><i></i><i></i><i></i></span>Waiting for your fingerprint…<button type="button" class="ao-btn ao-btn-quiet ao-btn-sm" ${ctx.act("secure.cancel", { key })}>Cancel</button></span>`;
    if (p.state === "needs-pin") return h`<span class="ao-pend">${I("key", 14)}<form ${ctx.act("vault.recoveryPin")}><label class="ao-sr" for="${"pin-" + key}">New recovery PIN, 6 digits</label><input class="ao-input" id="${"pin-" + key}" name="pin" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="Set a recovery PIN"><button type="submit" class="ao-btn ao-btn-sm ao-btn-amber">Set</button></form></span>`;
    return h`<span class="ao-pend">${I("lock", 14)}<form ${ctx.act("secure.pin", { key })}><label class="ao-sr" for="${"spin-" + key}">Recovery PIN</label><input class="ao-input" id="${"spin-" + key}" name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="Recovery PIN"><button type="submit" class="ao-btn ao-btn-sm ao-btn-amber">OK</button></form><button type="button" class="ao-btn ao-btn-quiet ao-btn-sm" ${ctx.act("secure.cancel", { key })}>Cancel</button></span>`;
  };
  // A small pop-up menu: a button that toggles a list of choices. The open flag is keyed with the
  // current value, so picking a new value closes it (a look can't run two actions per click).
  AO.menu = (ctx, key, label, current, options, icon) => {
    const k = key + ":" + current, open = !!ctx.state.ui.view[k];
    return h`<span class="ao-menu"><button type="button" class="ao-btn ao-btn-sm" aria-haspopup="true" aria-expanded="${open ? "true" : "false"}" ${ctx.act("ui.toggle", { key: k })}>${icon ? I(icon, 14) : ""}<span class="ao-sr">${label}: </span><span>${current}</span>${I(open ? "chevron-up" : "chevron-down", 14)}</button>${open ? h`<span class="ao-menu-list ao-glass-strong" role="menu" aria-label="${label}">${options.map((o) => raw('<button type="button" role="menuitemradio" aria-checked="' + (o.on ? "true" : "false") + '" class="ao-menuitem" ' + ctx.act(o.act, o.arg) + ">" + (o.face || "") + "<span>" + esc(o.label) + "</span>" + (o.on ? I("check", 14) : "") + "</button>"))}</span>` : ""}</span>`;
  };
  AO.features = (ctx) => (ctx.info && ctx.info.features && ctx.info.features.length ? ctx.feature(...ctx.info.features) : "");

  // A full-screen glass layer that zooms out of what you touched.
  // o: { title, sub, face (SafeHTML), icon, back (default true), actions, tabs, body, foot, cls, full, bodyKey }
  AO.layer = (ctx, o) => {
    const head = h`<header class="ao-layer-head">${o.back === false ? "" : raw('<button type="button" class="ao-back" aria-label="Back" ' + ctx.act("nav.back") + ">" + I("arrow-left", 18) + "</button>")}${o.face || (o.icon ? raw('<span class="ao-row-ic">' + I(o.icon, 20) + "</span>") : "")}<div class="ao-grow"><h1 class="ao-ell">${o.title}</h1>${o.sub ? h`<div class="sub">${o.sub}</div>` : ""}</div>${o.actions || ""}</header>`;
    const dockless = ctx.isAndroid && !AO.showDock(ctx) ? " nodock" : "";
    return h`<div class="ao-layer ao-glass-strong ao-zoom${o.full ? " full" : ""}${dockless}${o.cls ? " " + o.cls : ""}" ${AO.features(ctx)}>${head}${o.tabs || ""}<div class="ao-layer-body"${o.bodyKey ? raw(' data-autoscroll="' + esc(o.bodyKey) + '"') : ""}>${o.body}</div>${o.foot ? h`<div class="ao-layer-foot">${o.foot}</div>` : ""}</div>`;
  };
  AO.tabs = (ctx, items, cls) => h`<nav class="ao-layer-tabs${cls ? " " + cls : ""}" aria-label="Sections">${items.map((t) => raw('<a href="#' + esc(t.go) + '" class="ao-chip' + (t.on ? " on" : "") + '" ' + (t.attrs || ctx.go(t.go, t.params)) + (t.on ? ' aria-current="page"' : "") + ">" + (t.icon ? I(t.icon, 15) : "") + esc(t.label) + (t.n ? '<span class="n">' + t.n + "</span>" : "") + "</a>"))}</nav>`;

  // ------------------------------------------------------------------ frame
  const COLORS = ["#5b5bff", "#3b82f6", "#a855f7", "#ff9f1c"];
  function aurora(ctx) {
    const b = ctx.params && ctx.params.bot && ctx.sel.bot(ctx.params.bot);
    const c = b && b.id !== "cindro" ? [b.color, "#3b82f6", "#a855f7", b.color] : COLORS;
    const unreach = ctx.state.conn.state === "unreachable";
    const W = ctx.isAndroid || ctx.compact;
    const spots = W ? [[-60, 60, 360], [160, 480, 300], [220, 40, 240], [-40, 560, 220]] : [[380, 40, 620], [80, 400, 440], [900, 380, 400], [980, 20, 300]];
    return h`<div class="ao-aurora" aria-hidden="true" data-key="aurora">${spots.map((s, i) => raw('<i style="left:' + s[0] + "px;top:" + s[1] + "px;width:" + s[2] + "px;height:" + s[2] + "px;background:" + (unreach ? "#3a3a4a" : c[i]) + '"></i>'))}</div><div class="ao-stars" aria-hidden="true"></div>`;
  }
  // Which screens get the floating command bar (Windows) or the dock (Android)
  const NO_CMD = /^(chat|chat-plan|chat-coding|chat-coworker|lens|voice|call|bot-studio|setup-chat|wake|connect|core-unreachable|phone-pair-scanner|phone-setup)$|^stage-/;
  const DOCK_TOP = /^(home|now|bots|inbox-needs-you|inbox-updates|inbox-messages|an-more|an-sms|lens|custom-page|war-room|dock)$|^set-/;
  AO.showCmd = (ctx) => !ctx.chromeless && !NO_CMD.test(ctx.screen);
  AO.showDock = (ctx) => !ctx.chromeless && DOCK_TOP.test(ctx.screen);
  AO.target = (ctx) => { const t = ctx.state.ui.view.aoTarget; const b = t && ctx.sel.bot(t); return b && !b.archived ? b : ctx.sel.bot("cindro"); };

  function cmdBar(ctx, docked) {
    const b = AO.target(ctx), c = ctx.sel.chat(b.id) || { draft: "" };
    const bots = ctx.sel.bots(), ix = bots.findIndex((x) => x.id === b.id), nxt = bots[(ix + 1) % bots.length];
    const draft = c.draft && c.draft.indexOf("/") === 0 ? c.draft : c.draft || "";
    return h`<div class="ao-cmd ao-glass${docked ? "" : " ao-rise"}" style="--d:6" data-key="ao-cmd" ${ctx.feature("P.command-bar", "X7")}>
      <button type="button" class="ao-target" aria-label="${"Talking to " + b.name + ". Switch to " + nxt.name}" title="${"Switch to " + nxt.name}" ${ctx.act("ui.tab", { key: "aoTarget", value: nxt.id })}>${ctx.faceFor(b, 28, { label: "" })}</button>
      <form ${ctx.act("chat.send", { bot: b.id })} role="search"><label class="ao-sr" for="ao-cmd-in">${"Ask " + b.name}</label><input id="ao-cmd-in" name="text" autocomplete="off" value="${draft}" placeholder="${docked ? "Ask " + b.name + "…" : "Ask " + b.name + " anything, or type / for actions"}" ${ctx.input("chat.input", { bot: b.id })}></form>
      ${docked ? "" : raw('<button type="button" class="ao-kbd" aria-label="Search everything (Ctrl K)" ' + ctx.go("lens") + ">Ctrl K</button>")}
      ${raw('<a href="#voice" class="ao-mic" aria-label="Talk to ' + esc(b.name) + '" ' + ctx.go("voice", { bot: b.id }) + ">" + I("mic", 18) + "</a>")}
    </div>`;
  }
  // The question you asked from the room floats up with the answer.
  function cmdEcho(ctx) {
    const b = AO.target(ctx), c = ctx.sel.chat(b.id); if (!c) return "";
    let mi = -1; for (let i = c.messages.length - 1; i >= 0; i--) if (c.messages[i].from === "me") { mi = i; break; }
    if (mi < 0) return "";
    const me = c.messages[mi]; if (!me.at || ctx.now - me.at > 150000) return "";
    const rep = c.messages.slice(mi + 1).filter((m) => m.from === "bot" && !m.kind && m.text).pop();
    const busy = b.rt.thinking || b.rt.streaming;
    return h`<div class="ao-cmd-echo ao-glass ao-up" data-key="${"echo-" + me.id}" role="status">${ctx.faceFor(b, 30)}<div class="ao-grow"><p class="me">You: ${me.text}${me.state === "waiting" ? " · Waiting to send" : ""}</p><p>${rep ? rep.text : busy ? raw('<span class="ao-dots ao-mut"><i></i><i></i><i></i></span>') : ""}${rep && rep.streaming ? raw('<span class="ao-cursor"></span>') : ""}</p></div>${AO.a(ctx, "chat", { bot: b.id }, "<span>Open chat</span>" + I("arrow-right", 14), "ao-btn ao-btn-sm")}</div>`;
  }
  function devDots(ctx) {
    return h`<span class="ao-devdots" role="img" aria-label="${ctx.sel.devicesDots().map((d) => d.name + " " + d.status).join(", ")}">${ctx.sel.devicesDots().map((d) => raw('<span class="' + (d.status === "online" ? "" : "offline") + '" title="' + esc(d.name + " · " + d.status) + '">' + I(d.icon, 15) + "</span>"))}</span>`;
  }
  function connDot(c) { return c.state === "online" ? (c.identity || c.noToken ? "warn" : "") : c.state === "unreachable" ? "off" : "warn"; }
  function switcher(ctx) {
    const cur = ctx.params && ctx.params.bot;
    return h`<nav class="ao-switcher ao-glass" aria-label="Your bots" ${ctx.feature("P.bots-orbit")}>${ctx.sel.bots().map((b) => {
      const st = Sim.faceState(b.id);
      return raw('<a href="#chat" ' + ctx.go("chat", { bot: b.id }) + ' title="' + esc(b.name + " · " + ctx.sel.activity(b.id).text) + '" aria-label="' + esc("Chat with " + b.name) + '"' + (/^chat/.test(ctx.screen) && cur === b.id ? ' aria-current="page"' : "") + ">" + ctx.faceFor(b, 26, { label: "" }) + (st === "approval" || st === "blocked" ? '<i class="ao-mini-ring"></i>' : st === "working" ? '<i class="ao-mini-ring blue"></i>' : "") + "</a>");
    })}</nav>`;
  }
  function topBar(ctx) {
    const c = ctx.sel.connection(), m = ctx.sel.mode(), n = ctx.sel.needsCount(), compact = ctx.compact || ctx.isAndroid;
    const navBtn = (id, icon, label, badge) => raw('<a href="#' + id + '" class="ao-iconbtn" aria-label="' + esc(label + (badge ? ", " + badge + " waiting" : "")) + '" title="' + esc(label) + '" ' + ctx.go(id) + (ctx.nav.find((x) => x.id === id && x.active) ? ' aria-current="page"' : "") + ">" + I(icon, 18) + (badge ? '<span class="ao-badge">' + badge + "</span>" : "") + "</a>");
    const stop = raw('<button type="button" class="ao-stop" ' + ctx.hold("stop.all", null, "stop everything") + ' aria-label="Hold to stop everything" ' + ctx.feature("X2", "P.stop-everything") + ">" + I("stop", 14) + (compact ? "" : "<span>Stop all</span>") + "</button>");
    if (compact) {
      return h`<header class="ao-top" data-key="ao-top">${AO.a(ctx, "home", null, raw('<i class="' + connDot(c) + '"></i>cindro'), "ao-brand")}<span class="ao-grow"></span>
        <button type="button" class="ao-pill" ${ctx.overlay("connection-banner", { kind: "status" })} aria-label="${"Connection: " + c.text}"><i class="${"dot " + connDot(c)}"></i><span>${c.state === "online" ? "Online" : c.text}</span></button>
        <button type="button" class="ao-pill" ${ctx.overlay("mode-chip")} aria-label="${"Mode: " + m.text}" ${ctx.feature("P.modes")}>${I("moon", 14)}<span>${m.name}</span></button>
        ${stop}${ctx.isWindows ? ctx.windowButtons() : ""}</header>`;
    }
    return h`<header class="ao-top" data-key="ao-top">${AO.a(ctx, "home", null, raw('<i class="' + connDot(c) + '"></i>cindro'), "ao-brand", 'aria-label="Home"')}${switcher(ctx)}<span class="ao-grow"></span>
      <button type="button" class="ao-pill" ${ctx.overlay("connection-banner", { kind: "status" })} ${ctx.feature("X4", "N.connection-pill")}><i class="${"dot " + connDot(c)}"></i><span>${c.state === "online" && !c.identity && !c.noToken ? "Online" : c.pill || c.text}</span></button>
      ${devDots(ctx)}
      <button type="button" class="ao-pill" title="${m.text}" ${ctx.overlay("mode-chip")} ${ctx.feature("P.modes")}>${I("moon", 14)}<span>${m.name}</span></button>
      ${navBtn("inbox-needs-you", "inbox", "Inbox", n)}${navBtn("bots", "users", "Bots")}${navBtn("lens", "search", "Search")}${navBtn("set-you", "settings", "Settings")}
      ${stop}${ctx.windowButtons()}</header>`;
  }
  function dockTabs(ctx) {
    return h`<nav class="ao-tabs ao-glass" aria-label="Main">${ctx.nav.map((n) => raw('<a href="#' + esc(n.id) + '" ' + ctx.go(n.id) + (n.active ? ' aria-current="page"' : "") + ">" + I(n.icon, 18) + "<span>" + esc(n.label) + "</span>" + (n.badge ? '<span class="ao-badge">' + n.badge + "</span>" : "") + "</a>"))}</nav>`;
  }
  // Windows: approvals made on the phone show here while you wait (state.proof).
  function proofCard(ctx) {
    const p = ctx.state.proof; if (!p || !ctx.isWindows) return "";
    const st = p.state;
    const body = st === "waiting-phone" || st === "prompt"
      ? h`<p class="ao-p">Check your phone and touch the fingerprint sensor.</p><form class="ao-inline-form" style="margin-top:12px" ${ctx.act("proof.pin")}><label class="ao-sr" for="ao-pf-alt">Or use your recovery PIN</label><input class="ao-input" id="ao-pf-alt" name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="Or your recovery PIN"><button type="submit" class="ao-btn">Use PIN</button></form>${AO.btn("Cancel", ctx.act("proof.cancel"), "quiet")}`
      : st === "set-pin" ? h`<p class="ao-p">No phone is paired, so set a recovery PIN first. Six digits.</p><form class="ao-inline-form" style="margin-top:10px" ${ctx.act("vault.recoveryPin")}><label class="ao-sr" for="ao-pf-new">New recovery PIN</label><input class="ao-input" id="ao-pf-new" name="pin" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="6 digits"><button type="submit" class="ao-btn ao-btn-primary">Set PIN</button></form>${AO.btn("Cancel", ctx.act("proof.cancel"), "quiet")}`
      : st === "locked-out" ? h`<p class="ao-p ao-red">Locked for 30 minutes after 3 wrong PINs. Your phone can still approve.</p>${AO.btn("Cancel", ctx.act("proof.cancel"), "quiet")}`
      : h`${st === "wrong-pin" ? h`<p class="ao-p ao-red">Wrong PIN. ${3 - (p.tries || 0)} tries left before a 30-minute lock.</p>` : h`<p class="ao-p">Enter your recovery PIN.</p>`}<form class="ao-inline-form" style="margin-top:10px" ${ctx.act("proof.pin")}><label class="ao-sr" for="ao-pf-pin">Recovery PIN</label><input class="ao-input" id="ao-pf-pin" name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="Recovery PIN"><button type="submit" class="ao-btn ao-btn-primary">Approve</button></form>${AO.btn("Cancel", ctx.act("proof.cancel"), "quiet")}`;
    return h`<div class="ao-float ao-glass-strong ao-card amber ao-up" style="right:26px;top:70px;width:340px;z-index:7" role="status" data-key="ao-proof">${AO.cap(st === "waiting-phone" || st === "prompt" ? "Waiting for your phone" : "Approve this", "amber", true)}<p class="ao-h3" style="margin:10px 0 6px">${p.reason}</p>${body}</div>`;
  }

  function frame(ctx, body) {
    const s = ctx.state, phone = ctx.isAndroid || ctx.compact;
    const cls = "ao-root" + (phone ? " ao-phone" : "") + (ctx.isWindows && ctx.compact ? " ao-compact-win" : "") + (ctx.chromeless ? " ao-chromeless" : "") + (s.stop.active ? " ao-stopped" : "");
    const top = ctx.chromeless ? (ctx.isWindows ? h`<div class="ao-top" data-key="ao-top" style="justify-content:flex-end">${ctx.windowButtons()}</div>` : "") : topBar(ctx);
    let bottom = "";
    if (phone && AO.showDock(ctx)) bottom = h`<div class="ao-dock" data-key="ao-dock">${ctx.screen === "lens" ? "" : cmdBar(ctx, true)}${dockTabs(ctx)}</div>`;
    else if (!phone && AO.showCmd(ctx)) bottom = cmdBar(ctx, false);
    const echo = ctx.screen === "home" || ctx.screen === "dock" ? cmdEcho(ctx) : "";
    return h`<div class="${cls}" data-key="ao-root">${aurora(ctx)}${top}<div class="ao-banners" data-key="ao-banners">${ctx.banners()}</div><main class="ao-main" data-key="ao-main">${body}</main>${echo}${bottom}${proofCard(ctx)}${AO.drivingAmbient ? AO.drivingAmbient(ctx) : ""}</div>`;
  }

  // ------------------------------------------------------------------ Home: the orbit room
  const ARC = [[-420, 0], [-210, 44], [0, 62], [210, 44], [420, 0]];
  function orbitBot(ctx, b, i, n, phone) {
    const a = ctx.sel.activity(b.id), pos = ARC[Math.round(i * (ARC.length - 1) / Math.max(1, n - 1))] || [0, 0];
    const style = phone ? "" : "left:calc(50% + " + (n === 1 ? 0 : pos[0]) + "px);top:" + pos[1] + "px;";
    const tone = { amber: "amber", live: "live", ok: "ok" }[a.tone] || "";
    return h`<div class="ao-obot ao-rise" style="${style}--d:${i + 1}" data-key="${"ob-" + b.id}">
      ${raw('<a href="#chat" class="ao-face-btn" ' + ctx.go("chat", { bot: b.id }) + ' aria-label="' + esc("Chat with " + b.name + ": " + a.text) + '">')}${AO.bub(ctx, b, phone ? 58 : 76, b.pinned ? raw('<span class="ao-pin" aria-hidden="true">' + I("pin", 12) + "</span>") : "", "ao-bob")}${raw("</a>")}
      <span class="nm">${b.name}</span><span class="${"ln " + tone}">${a.text}</span>
      ${phone ? "" : h`<span class="chat ao-btns">${AO.a(ctx, "bot-panel", { bot: b.id }, "<span>Open</span>", "ao-btn ao-btn-sm")}${AO.btn(b.pinned ? "Unpin" : "Pin", ctx.act("bot.pin", { bot: b.id, on: !b.pinned }), "quiet", null, "ao-btn-sm")}</span>`}
    </div>`;
  }
  function needsCard(ctx, phone) {
    const n = ctx.sel.needsYou();
    if (!n.length) return h`<section class="ao-float ao-needs ao-glass ao-card ao-rise" style="--d:5" data-key="needs" ${ctx.feature("P.inbox-needs-you")}>${AO.cap("Needs you", "green", true)}<p class="t">All clear</p><p class="w">Nothing is waiting for you. Your bots will ask here first.</p></section>`;
    const x = n[0], b = x.bot ? ctx.sel.bot(x.bot) : null;
    let title = x.title, text = "", btns = "";
    if (x.kind === "approval") {
      const ap = x.ref; title = (b ? b.name : "A bot") + " wants to " + fmt.lowerFirst(ap.action);
      text = ap.ifApprove || ap.why;
      btns = ap.state === "waiting-phone" ? h`<span class="ao-pend"><span class="ao-dots"><i></i><i></i><i></i></span>Waiting for your phone</span>` : h`${AO.btn("Review", ctx.act("approval.open", { id: ap.id }), "primary")}${AO.btn("Not now", ctx.act("approval.deny", { id: ap.id, note: "Not now" }), "ghost")}`;
    } else if (x.kind === "question") {
      text = x.ref.why || ""; title = (b ? b.name + " asks: " : x.ref.source ? x.ref.source + " asks: " : "") + x.title;
      btns = h`${x.ref.options.slice(0, 3).map((o) => AO.chip(o, ctx.act("question.answer", { id: x.id, answer: o })))}`;
    } else if (x.kind === "prompt") {
      text = "On " + (x.ref.device || "your laptop") + " in " + (x.ref.repo || "a folder"); btns = h`${AO.btn("Allow", ctx.act("job.allow", { id: x.id }), "primary")}${AO.btn("Deny", ctx.act("job.deny", { id: x.id }), "ghost")}`;
    } else if (x.kind === "conflict") {
      text = "Pick which copy to keep."; btns = h`${AO.chip("Keep both", ctx.act("conflict.resolve", { id: x.id, choice: "both" }))}${AO.chip("Keep laptop", ctx.act("conflict.resolve", { id: x.id, choice: "laptop" }))}`;
    }
    return h`<section class="ao-float ao-needs ao-glass ao-card amber ao-rise" style="--d:5" data-key="needs" ${ctx.feature("P.inbox-needs-you", "X1")}>
      <div style="display:flex;align-items:center;gap:8px">${AO.cap("Needs you · " + n.length, "amber", true)}<span class="ao-grow"></span>${AO.cached(ctx)}${b ? ctx.faceFor(b, 28) : ""}</div>
      <p class="t">${title}</p>${text ? h`<p class="w">${text}</p>` : ""}<div class="ao-btns" style="margin-top:14px">${btns}</div>
      ${n.length > 1 ? h`<div class="more">${raw('<a href="#inbox-needs-you" class="ao-chip" ' + ctx.go("inbox-needs-you") + ">" + n.slice(1, 4).map((y) => String(y.bot ? AO.botFace(ctx, y.bot, 18) : I("server", 14))).join("") + "<span>" + esc(n.length - 1 + " more waiting") + "</span>" + I("arrow-right", 14) + "</a>")}</div>` : ""}
    </section>`;
  }
  function nowCard(ctx) {
    const live = ctx.sel.liveJobs(), j = live.find((x) => x.state === "running") || live[0], up = ctx.sel.comingUp(1)[0];
    const body = j ? h`<div class="r">${AO.botFace(ctx, j.bot, 36)}<div class="ao-grow"><div class="t ao-ell">${ctx.sel.bot(j.bot).name} · ${j.title}</div><div class="m">${ctx.sel.activity(j.bot).text}</div></div></div><div style="margin-top:12px">${AO.bar(j.progress || 0.3)}</div>`
      : h`<div class="r">${I("check-circle", 22)}<div><div class="t">Nothing running</div><div class="m">Your bots are resting.</div></div></div>`;
    return h`<section class="ao-float ao-nowcard ao-glass ao-rise" style="--d:6" data-key="nowcard" ${ctx.feature("P.now-rail")}>
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">${AO.cap("Now · " + live.length + " live", "blue", true)}<span class="ao-grow"></span>${AO.cached(ctx)}${AO.a(ctx, "now", null, esc("See all"), "ao-btn ao-btn-quiet ao-btn-sm")}</div>
      ${j ? raw('<a href="#chat" ' + ctx.go("chat", { bot: j.bot }) + ' style="color:inherit;text-decoration:none;display:block" aria-label="' + esc("Open " + ctx.sel.bot(j.bot).name + "'s chat") + '">' + body + "</a>") : body}
      ${up ? h`<div class="ao-next"><span>Coming up</span><span>${up.title} · ${fmt.in(up.at)}</span></div>` : ""}
    </section>`;
  }
  function briefCard(ctx) {
    const u = ctx.state.inbox.updates.find((x) => x.kind === "brief");
    if (!u) return "";
    return h`<section class="ao-float ao-brief ao-glass ao-rise" style="--d:4" data-key="brief" ${ctx.feature("P.morning-brief")}>
      <div style="display:flex;align-items:center;gap:8px">${AO.cap(u.title, null)}<span class="ao-grow"></span>${AO.cached(ctx)}<span class="ao-small">${fmt.time(u.at)}</span></div>
      <ul>${u.items.map((t) => h`<li>${t}</li>`)}</ul>
      <div class="ao-btns">${AO.btn(ctx.state.voiceSession.state === "speaking" ? "Playing…" : "Play", ctx.act("brief.play"), "primary", "play", "ao-btn-sm")}${AO.a(ctx, "inbox-updates", null, "<span>Open</span>", "ao-btn ao-btn-sm")}</div>
    </section>`;
  }
  function sats(ctx) {
    const cards = ctx.sel.homeCards().slice(0, ctx.isAndroid || ctx.compact ? 4 : 2);
    const ic = { package: "package", ci: "git", weather: "snow", todo: "list" };
    return h`<div class="ao-sats" data-key="sats" ${ctx.feature("P.live-cards")}>${cards.map((c, i) => raw('<a href="#stage-canvas" class="ao-sat ao-glass ao-rise" style="--d:' + (7 + i) + '" ' + ctx.go("stage-canvas", { bot: c.bot || "cindro" }) + ' data-key="sat-' + esc(c.id) + '"><span class="ao-row-ic">' + I(ic[c.kind] || "sparkle", 17) + '</span><span class="ao-grow"><span class="v">' + esc(c.value) + '</span><span class="s" style="display:block">' + esc(c.title + " · " + c.sub) + "</span></span></a>"))}</div>`;
  }
  function dayGrid(ctx, phone) {
    const s = ctx.state, det = ctx.detailed, handled = ctx.sel.handled().slice(0, 4);
    const handledCard = AO.card("Handled", h`<div class="ao-list">${handled.length ? handled.map((j) => AO.row({ face: String(AO.botFace(ctx, j.bot, 30)), title: j.title, sub: (j.state === "failed" ? "Didn't work: " + (j.error || "") : j.result || "Done") + " · " + fmt.ago(j.endedAt || ctx.now), right: j.state === "failed" ? String(AO.btn("Retry", ctx.act("job.retry", { id: j.id }), "ghost", null, "ao-btn-sm")) : "", key: "hd-" + j.id })) : AO.empty("check-circle", "Nothing yet", "Finished work lands here.")}</div>`, { icon: "check-circle", right: AO.cached(ctx), feature: ctx.feature("P.handled") });
    const apps = s.apps.map((a) => a.state === "none" ? raw('<button type="button" class="ao-app ghost" ' + ctx.act("app.askChange", { bot: a.bot, text: "Build me a small app" }) + ">" + AO.botFace(ctx, a.bot, 30) + "<strong>" + esc(ctx.sel.bot(a.bot).name) + "</strong><span class=\"ao-small\">Hasn't built its app yet · Ask</span></button>")
      : raw('<a href="#stage-app" class="ao-app" ' + ctx.go("stage-app", { bot: a.bot }) + ">" + AO.botFace(ctx, a.bot, 30) + "<strong>" + esc(a.name) + '</strong><span class="ao-small">' + esc(ctx.sel.bot(a.bot).name + "'s app · " + a.rows.length + " rows") + "</span></a>"));
    const appsCard = AO.card("Apps", h`<div class="ao-apps">${apps}</div>`, { icon: "app-window", feature: ctx.feature("P.bot-apps") });
    const devCard = AO.card("Devices", h`<div class="ao-list">${s.devices.map((d) => AO.row({ icon: d.icon, title: d.name, sub: d.note || (d.kind + (d.status === "online" ? (d.latency ? " · " + d.latency + " ms" : d.battery ? " · " + d.battery + "%" : " · online") : " · offline")), right: '<span class="ao-tag ' + (d.status === "online" ? "green" : "") + '">' + (d.status === "online" ? "Online" : "Offline") + "</span>", key: "dv-" + d.id }))}</div>`, { icon: "desktop", right: AO.a(ctx, "set-devices", null, "<span>Manage</span>", "ao-btn ao-btn-quiet ao-btn-sm"), feature: ctx.feature("P.devices-card") });
    const saved = ctx.sel.homeCards();
    const savedCard = AO.card("Saved cards", h`<div class="ao-list">${saved.map((c, i) => AO.row({ icon: { package: "package", ci: "git", weather: "snow", todo: "list" }[c.kind] || "sparkle", title: c.title + " · " + c.value, sub: c.sub + " · updated " + fmt.ago(c.updatedAt), right: String(AO.ibtn("arrow-up", "Move " + c.title + " up", ctx.act("liveCard.move", { id: c.id, dir: "up" }) + (i === 0 ? ' aria-disabled="true"' : ""))) + String(AO.ibtn("arrow-down", "Move " + c.title + " down", ctx.act("liveCard.move", { id: c.id, dir: "down" }) + (i === saved.length - 1 ? ' aria-disabled="true"' : ""))), key: "sv-" + c.id }))}</div>`, { icon: "layers", feature: ctx.feature("P.live-cards") });
    const st = s.systemStats;
    const stats = det ? AO.card("Activity by bot", h`<div class="ao-chart">${s.usage.byBot.map((u) => { const b = ctx.sel.bot(u.bot); return h`<div><i style="${"height:" + u.share * 2 + "%;background:" + b.color + ";opacity:.85"}"></i><span>${b.name}</span></div>`; })}</div><div class="ao-grid-3" style="grid-template-columns:repeat(4,1fr);margin-top:14px">${[["CPU", st.cpu + "%"], ["Memory", st.ram + "%"], ["Network", st.net + " MB/s"], ["Graphics", st.gpu + "%"]].map((x) => h`<div class="ao-stat"><span class="ao-small">${x[0]}</span><span class="v">${x[1]}</span></div>`)}</div>`, { icon: "chart" }) : "";
    return h`<div class="ao-day" data-key="day"><div class="ao-sec" style="display:flex;align-items:center;gap:10px"><h2 class="ao-h2 ao-grow">Your day</h2>${AO.seg(ctx, "Detail level", ctx.state.settings.level, [["simple", "Simple"], ["detailed", "Detailed"]], "ui.level", (v) => ({ level: v }))}</div>
      <div class="ao-grid">${handledCard}${appsCard}${devCard}${savedCard}${stats}</div></div>`;
  }
  function homeScreen(ctx) {
    const s = ctx.state, phone = ctx.isAndroid || ctx.compact;
    const bots = ctx.sel.bots().filter((b) => !b.executive), exec = ctx.sel.bot("cindro");
    const n = ctx.sel.needsCount(), live = ctx.sel.liveJobs().filter((j) => j.state === "running");
    const g = ctx.sel.greeting(), parts = g.split(", ");
    const sub = s.stop.active ? "Everything is paused until you resume."
      : (n ? n + (n === 1 ? " thing needs" : " things need") + " you" : "Nothing needs you") + (live.length ? " · " + ctx.sel.bot(live[0].bot).name + " is " + fmt.lowerFirst(ctx.sel.activity(live[0].bot).text.split(" · ")[0]) : "");
    const center = h`<div class="ao-room-center"><div class="ao-exec ao-rise" style="--d:0">${raw('<a href="#chat" class="ao-face-btn ao-bob" ' + ctx.go("chat", { bot: "cindro" }) + ' aria-label="Chat with Cindro" ' + ctx.feature("P.executive-face") + ">")}${ctx.faceFor(exec, phone ? 96 : 128)}${raw("</a>")}</div>
      <h1 class="ao-h1 ao-hello ao-rise" style="--d:1">${parts[0]}, ${parts[1] || ""}.<br><b>Here's your team.</b></h1>
      <p class="ao-hello-sub ao-rise" style="--d:2">${fmt.longDay(ctx.now)} · ${fmt.time(ctx.now)} · ${n && !s.stop.active ? raw('<a href="#inbox-needs-you" ' + ctx.go("inbox-needs-you") + ">" + esc(sub) + "</a>") : sub}</p></div>`;
    const orbit = bots.length ? bots.map((b, i) => orbitBot(ctx, b, i, bots.length, phone))
      : [h`<div class="ao-obot ao-rise" style="${phone ? "" : "left:50%;top:40px"}">${raw('<button type="button" class="ao-face-btn" ' + ctx.act("hire.open", {}) + ' aria-label="Hire your first bot">')}<span class="ao-bub glassy" style="width:96px;height:96px;border-style:dashed">${I("plus", 30)}</span>${raw("</button>")}<span class="nm">Hire your first bot</span><span class="ln">Cindro will suggest one</span></div>`];
    if (phone) {
      return h`<div class="ao-home" data-key="home-phone" ${AO.features(ctx)}><div class="ao-room">${center}<div class="ao-arc" role="list" aria-label="Your bots" data-key="arc">${orbit}</div></div>
        ${needsCard(ctx, true)}${nowCard(ctx)}${sats(ctx)}${briefCard(ctx)}${dayGrid(ctx, true)}</div>`;
    }
    return h`<div class="ao-home" data-key="home-win" ${AO.features(ctx)}><div class="ao-room" style="height:max(730px,100%)">${briefCard(ctx)}${needsCard(ctx, false)}${center}
      <div class="ao-orbit" style="top:282px" role="list" aria-label="Your bots" data-key="orbit"><div class="ao-orbit-path"></div>${orbit}</div>
      ${nowCard(ctx)}${sats(ctx)}<p class="ao-scrollcue" style="bottom:92px">${I("chevron-down", 14)}Scroll for your day</p></div>${dayGrid(ctx, false)}</div>`;
  }

  // ------------------------------------------------------------------ Now
  function nowScreen(ctx) {
    const s = ctx.state, live = ctx.sel.liveJobs(), q = ctx.sel.queue(), up = ctx.sel.comingUp(3), hd = ctx.sel.handled();
    const bots = ctx.sel.bots();
    const liveRow = (j) => {
      const b = ctx.sel.bot(j.bot), a = ctx.sel.activity(j.bot);
      const timer = j.state === "on-call" && s.call ? fmt.dur((ctx.now - s.call.startedAt) / 1000) : fmt.dur(ctx.sel.jobSeconds(j));
      const label = j.state === "needs-ok" ? "Needs your OK" : j.state === "needs-input" ? "Asked you" : j.state === "on-call" ? "On a call" : j.state === "starting" ? "Starting" : j.state === "stopping" ? "Stopping…" : j.state === "laptop-offline" ? "Laptop offline" : (ctx.sel.currentStep(j) || { text: "Working" }).text;
      return h`<div class="ao-card ao-glass${j.state === "needs-ok" || j.state === "needs-input" ? " amber" : ""}" data-key="${"lv-" + j.id}" style="padding:14px 16px;${ctx.params.job === j.id ? "border-color:#eef0ff" : ""}">
        <div style="display:flex;gap:12px;align-items:center">${AO.bub(ctx, b, 34)}<div class="ao-grow"><strong class="ao-ell" style="display:block">${b.name} · ${j.title}</strong><span class="${AO.toneCls(a.tone) + " ao-small"}">${label} · ${timer}</span></div></div>
        ${j.progress != null && j.state === "running" ? h`<div style="margin-top:12px">${AO.bar(j.progress)}</div>` : ""}
        <div class="ao-btns" style="margin-top:12px">${AO.a(ctx, j.kind === "coding" ? "stage-code" : "chat", j.kind === "coding" ? { bot: j.bot, job: j.id } : { bot: j.bot }, "<span>Open</span>", "ao-btn ao-btn-sm")}${j.state === "needs-ok" && j.approval ? AO.btn("Review", ctx.act("approval.open", { id: j.approval }), "amber", null, "ao-btn-sm") : ""}${["running", "needs-ok", "needs-input", "on-call", "starting"].includes(j.state) ? AO.btn("Stop", ctx.act("job.stop", { id: j.id }), "danger", "stop", "ao-btn-sm") : ""}</div></div>`;
    };
    const ghost = live.find((j) => j.state === "starting");
    const qRow = (j, i) => h`<div class="ao-row ao-qrow" data-key="${"q-" + j.id}">${AO.botFace(ctx, j.bot, 30)}<span class="ao-row-main"><strong>${j.title}</strong><span>${j.state === "held" ? "Held" : "Waiting"} · ${ctx.sel.bot(j.bot).name}${j.device ? " on " + j.device : ""} · priority ${i + 1}</span></span><span class="ao-row-right">
      ${AO.ibtn("arrow-up", "Move up", ctx.act("job.priority", { id: j.id, dir: "up" }) + (i === 0 ? ' aria-disabled="true"' : ""))}${j.state === "held" ? AO.btn("Resume", ctx.act("job.resume", { id: j.id }), "ghost", null, "ao-btn-sm") : AO.btn("Hold", ctx.act("job.hold", { id: j.id }), "ghost", null, "ao-btn-sm")}
      ${AO.menu(ctx, "ra-" + j.id, "Give to another bot", ctx.sel.bot(j.bot).name, bots.map((b) => ({ label: b.name, act: "job.reassign", arg: { id: j.id, bot: b.id }, on: b.id === j.bot, face: String(ctx.faceFor(b, 18, { label: "" })) })), "users")}
      ${AO.btn("Start now", ctx.act("job.run", { id: j.id }), "quiet", null, "ao-btn-sm")}</span></div>`;
    const addForm = h`<form class="ao-inline-form" style="margin-top:12px" ${ctx.act("job.add", { bot: "cindro" })}><label class="ao-sr" for="ao-qadd">Add a task to the Queue</label><input class="ao-input" id="ao-qadd" name="title" placeholder="Add a task to the Queue" autocomplete="off"><button type="submit" class="ao-btn ao-btn-primary">${I("plus", 16)}Add</button></form>`;
    const offline = s.conn.state !== "online";
    const nowCol = h`<div class="ao-stack">${AO.cap("Now · " + live.length, "blue", true)}${offline ? AO.note("Showing what you had " + fmt.ago(s.conn.lastOnline) + ". Changes wait until you're back online.", "amber", "wifi-off") : ""}${live.length ? live.filter((j) => j !== ghost).map(liveRow) : AO.empty("moon", "All quiet", "Nothing is running right now. Ask any bot for something and it shows up here.")}${ghost ? h`<div class="ao-card ao-glass" style="padding:14px 16px;opacity:.7;border-style:dashed" data-key="ghost">${AO.botFace(ctx, ghost.bot, 28)} <strong>${ghost.title}</strong> <span class="ao-small">Starting · ${fmt.dur(ctx.sel.jobSeconds(ghost))}</span></div>` : ""}</div>`;
    const upCol = AO.card("Coming up", h`<div class="ao-list">${up.length ? up.map((x) => AO.row({ face: x.bot ? String(AO.botFace(ctx, x.bot, 28)) : null, icon: x.bot ? null : "moon", title: x.title, sub: fmt.time(x.at), right: '<span class="ao-tag blue">' + esc(fmt.in(x.at)) + "</span>", key: "up-" + x.id })) : AO.empty("calendar", "Nothing scheduled", "")}</div>`, { icon: "clock" });
    const qCol = AO.card("Queue", h`<div class="ao-list">${q.length ? q.map(qRow) : AO.empty("list", "The Queue is empty", "Tasks wait here when a bot is busy.")}</div>${addForm}`, { icon: "list", right: AO.tag(q.length + " waiting") });
    const hdCol = AO.card("Handled", h`<div class="ao-list">${hd.map((j) => AO.row({ face: String(AO.botFace(ctx, j.bot, 28)), title: j.title, sub: (j.state === "failed" ? "Didn't work · " + (j.fix || "") : j.state === "stopped" ? "Stopped" : j.result || "Done") + " · " + fmt.ago(j.endedAt || ctx.now), right: j.state === "failed" ? String(AO.btn("Retry", ctx.act("job.retry", { id: j.id }), "ghost", null, "ao-btn-sm")) : '<span class="ao-tag green">Done</span>', key: "hd-" + j.id }))}</div>`, { icon: "check-circle" });
    const body = ctx.isAndroid || ctx.compact ? h`<div class="ao-stack">${nowCol}${upCol}${qCol}${hdCol}</div>` : h`<div class="ao-grid-2" style="grid-template-columns:1.15fr 1fr">${nowCol}<div class="ao-stack">${upCol}${qCol}${hdCol}</div></div>`;
    return AO.layer(ctx, { title: "Now", sub: live.length + " live · " + q.length + " in the Queue", icon: "activity", body });
  }

  // ------------------------------------------------------------------ More (Android)
  function moreScreen(ctx) {
    const s = ctx.state, pix = s.devices.find((d) => d.id === "pixel"), c = ctx.sel.connection();
    const stopTile = s.stop.active
      ? h`<button type="button" class="ao-card ao-glass red" style="width:100%;text-align:left;display:flex;gap:14px;align-items:center;cursor:pointer" ${ctx.act("stop.resume")}>${I("fingerprint", 30)}<span class="ao-grow"><strong class="ao-h3" style="display:block">Everything is stopped</strong><span class="ao-small">Resume with your fingerprint</span></span></button>`
      : h`<button type="button" class="ao-card ao-stop" style="width:100%;min-height:96px;border-radius:24px;justify-content:flex-start;gap:16px;padding:0 22px" ${ctx.hold("stop.all", null, "stop everything")} ${ctx.feature("X2", "P.stop-everything")}>${I("stop", 30)}<span style="text-align:left"><strong style="display:block;font:600 19px var(--ao-disp);color:#fff">STOP everything</strong><span class="ao-small" style="color:#ffd1d6">Hold for a moment. Stops every bot at once.</span></span></button>`;
    const secs = Object.keys(ctx.settingsSections);
    const ic = { You: "user", Bots: "users", Connections: "plug", Permissions: "shield", Vault: "key", "Usage & updates": "chart" };
    const body = h`<div class="ao-stack">${stopTile}
      <div class="ao-grid-2" style="grid-template-columns:1fr 1fr">${AO.a(ctx, "lens", null, I("search", 22) + "<strong>Search</strong>", "ao-app")}${AO.a(ctx, "voice", { bot: "cindro" }, I("mic", 22) + "<strong>Voice</strong>", "ao-app")}${AO.a(ctx, "now", null, I("activity", 22) + "<strong>Now</strong>", "ao-app")}${AO.a(ctx, "an-sms", null, I("message", 22) + "<strong>Texts</strong>", "ao-app")}</div>
      ${AO.card("Settings", h`<div class="ao-list">${secs.map((k) => AO.row({ icon: ic[k] || "settings", title: k, sub: ctx.settingsSections[k].map((id) => (ctx.inventory.screens.find((x) => x.id === id) || { name: id }).name.replace("Settings · ", "")).join(", "), go: ctx.settingsSections[k][0], goAttrs: ctx.go(ctx.settingsSections[k][0]), right: I("chevron-right", 16) }))}</div>`, { icon: "settings" })}
      ${AO.card("This phone", h`<div class="ao-list">${AO.row({ icon: c.state === "online" ? "wifi" : "wifi-off", title: c.state === "online" ? "Connected to cindro-core" : c.text, sub: c.state === "online" ? "Over Tailscale · " + c.details.latency + " ms" : "Showing what you had " + fmt.ago(s.conn.lastOnline), attrs: ctx.overlay("connection-banner", { kind: "status" }) })}${AO.row({ icon: "battery", title: "Battery " + (pix ? pix.battery : 81) + "%", sub: "Cindro may run in the background" })}${AO.row({ icon: "sliders", title: "What bots may use here", sub: "Torch, timers, location and more", go: "set-this-device", goAttrs: ctx.go("set-this-device"), right: I("chevron-right", 16) })}${AO.row({ icon: "info", title: "About this device", sub: "Why some settings only live on your PC", attrs: ctx.overlay("about-device") })}</div>`, { icon: "phone" })}</div>`;
    return AO.layer(ctx, { title: "More", back: false, icon: "grid", body });
  }

  // ------------------------------------------------------------------ Search / command palette (Ctrl K)
  function lensScreen(ctx) {
    const s = ctx.state, q = s.ui.view.search != null ? s.ui.view.search : ctx.params.q || "";
    const r = ctx.sel.search(q), phone = ctx.isAndroid || ctx.compact;
    const input = h`<form ${ctx.act("search.query")} role="search" style="display:flex;gap:10px;align-items:center;flex:1"><span class="ao-mut">${I("search", 22)}</span><label class="ao-sr" for="ao-lens">Search everything</label><input id="ao-lens" name="q" type="search" autocomplete="off" value="${q}" placeholder="Search chats, memories, tasks, settings…" style="flex:1;border:0;background:transparent;color:inherit;font:300 ${phone ? "19" : "26"}px var(--ao-disp);outline:none;min-width:0" ${ctx.input("search.query")}></form>`;
    let body;
    if (!r.query) {
      body = h`<div class="ao-stack">
        <div>${AO.cap("Jump to a bot")}<div class="ao-btns" style="margin-top:10px">${ctx.sel.bots().map((b) => AO.a(ctx, "chat", { bot: b.id }, String(ctx.faceFor(b, 22, { label: "" })) + "<span>" + esc(b.name) + "</span>", "ao-chip"))}</div></div>
        <div>${AO.cap("Recent")}<div class="ao-btns" style="margin-top:10px">${s.searchRecent.map((t) => AO.chip(t, ctx.act("search.query", { value: t, q: t })))}</div></div>
        ${AO.card("Do something", h`<div class="ao-list">${[["Start a red alert", "warroom", "war-room"], ["Talk out loud", "mic", "voice"], ["See what's running", "activity", "now"], ["Hire a bot", "plus", null], ["Settings", "settings", "set-you"]].map((x) => x[2] ? AO.row({ icon: x[1], title: x[0], go: x[2], goAttrs: ctx.go(x[2]), right: I("arrow-right", 14) }) : AO.row({ icon: x[1], title: x[0], attrs: ctx.act("hire.open", {}), right: I("arrow-right", 14) }))}${s.commands.slice(0, 4).map((c) => AO.row({ icon: "wand", title: c.name, sub: c.about, attrs: ctx.act("chat.slashPick", { bot: "cindro", item: c.name }) }))}</div>`, { icon: "bolt" })}</div>`;
    } else if (!r.groups.length) {
      body = AO.empty("search", "Nothing found for “" + q + "”", "Cindro can look further: your email, files and the web.", h`${raw('<button type="button" class="ao-btn ao-btn-primary" ' + ctx.act("chat.send", { bot: "cindro", text: q }) + " " + ctx.go("chat", { bot: "cindro" }) + ">" + I("sparkle", 16) + "<span>Ask Cindro</span></button>")}`);
    } else {
      body = h`<div class="ao-stack">${r.groups.map((g) => AO.card(g.name, h`<div class="ao-list">${g.items.map((x) => x.go ? AO.row({ face: x.bot ? String(AO.botFace(ctx, x.bot, 26)) : null, icon: x.bot ? null : "arrow-right", title: x.title, go: x.go, goAttrs: ctx.go(x.go, x.params || {}) }) : AO.row({ icon: "wand", title: x.title, attrs: ctx.act(x.act, x.arg) }))}</div>`, { right: AO.tag(g.items.length + "") }))}
        ${raw('<button type="button" class="ao-row ao-glass" style="border-radius:18px;padding:12px 14px" ' + ctx.act("chat.send", { bot: "cindro", text: q }) + " " + ctx.go("chat", { bot: "cindro" }) + ">" + I("sparkle", 18) + '<span class="ao-row-main"><strong>Ask Cindro about “' + esc(q) + '”</strong><span>Looks further than this search</span></span></button>')}
        <p class="ao-small">Searched: ${r.sources.join(", ").toLowerCase()}. Not yet: files, email.</p></div>`;
    }
    return h`<div class="ao-layer ao-glass-strong ao-zoom full" style="${phone ? "bottom:132px" : ""}" ${AO.features(ctx)}><header class="ao-layer-head">${raw('<button type="button" class="ao-back" aria-label="Back" ' + ctx.act("nav.back") + ">" + I("arrow-left", 18) + "</button>")}${input}${phone ? "" : raw('<span class="ao-kbd">Esc</span>')}</header><div class="ao-layer-body">${body}</div></div>`;
  }

  // ------------------------------------------------------------------ Wake (boot)
  function wakeScreen(ctx) {
    const w = ctx.state.wake, err = w.error, exec = ctx.sel.bot("cindro");
    const pts = [[-140, -90], [150, -70], [-110, 120], [130, 110], [0, -160], [-180, 20], [180, 10], [40, 170]];
    const steps = w.steps.map((t, i) => { const st = i < w.step ? "ok" : i === w.step && w.state === "playing" ? "checking" : err && i === w.step ? "no" : "no"; return h`<div class="${"ao-checkrow " + st}"><span class="s">${st === "ok" ? I("check", 13) : err && i === w.step ? I("x", 13) : ""}</span><span>${t}</span></div>`; });
    return h`<div class="ao-wake" ${AO.features(ctx)}><div class="glow"></div>
      <div class="face">${ctx.face(exec.color, exec.body, err ? "offline" : w.state === "done" ? "happy" : w.step === 0 ? "sleeping" : "idle", ctx.isAndroid ? 130 : 170, { personality: "calm", label: "Cindro is waking up" })}<div class="ao-particles" aria-hidden="true">${pts.map((p) => raw('<i style="--x:' + p[0] + "px;--y:" + p[1] + 'px"></i>'))}</div></div>
      <h1 class="ao-h1" style="position:relative">${err ? "Something's in the way" : w.state === "done" ? "Hello" : "Waking up"}</h1>
      <div class="ao-wake-steps" role="status" aria-live="polite">${steps}</div>
      ${err ? h`<div class="ao-note red" style="max-width:420px">${I("alert", 16)}<span>${err === "no-token" ? "Cindro Core needs you to sign in again." : "This PC can't reach Cindro Core."}</span></div><div class="ao-btns">${AO.btn(err === "no-token" ? "Sign in again" : "Fix it", ctx.act("wake.fix"), "primary")}${AO.btn("Try again", ctx.act("wake.retry"), "ghost")}${err === "server-unreachable" ? AO.btn("Find my server", ctx.act("conn.findServer"), "quiet") : ""}</div>`
        : h`<div class="ao-btns">${AO.btn("Skip", ctx.act("wake.skip"), "ghost")}${raw('<button type="button" class="ao-btn ao-btn-quiet" ' + ctx.act("wake.off") + ">Turn the wake off</button>")}</div>`}
    </div>`;
  }

  // ------------------------------------------------------------------ Core unreachable (X9)
  function unreachableScreen(ctx) {
    const s = ctx.state, c = ctx.sel.connection(), exec = ctx.sel.bot("cindro"), phone = ctx.isAndroid || ctx.compact;
    const retry = c.state === "reconnecting" ? "Trying again in " + c.retryIn + " s" : "Tried " + Math.max(3, c.failures) + " times";
    const where = s.conn.client ? s.conn.client.server : "WORK-PC";
    return h`<div class="ao-wake" style="justify-content:flex-start;padding-top:${phone ? 40 : 48}px;padding-bottom:28px;overflow:auto" ${AO.features(ctx)}>
      <div class="face" style="opacity:.8">${ctx.face(exec.color, exec.body, "offline", phone ? 100 : 130, { label: "Cindro is offline" })}</div>
      <h1 class="ao-h1" style="font-size:${phone ? 28 : 40}px">cindro-core isn't reachable</h1>
      <p class="ao-p" style="font-size:15px;max-width:440px">${ctx.isAndroid ? "Your phone can't reach " + where + " on Tailscale." : "This PC can't reach " + where + " on Tailscale."} ${retry}.</p>
      <div class="ao-btns" style="justify-content:center">${AO.btn("Retry now", ctx.act("conn.retry"), "primary", "refresh")}${AO.btn("Find my server", ctx.act("conn.findServer"), "ghost", "search")}${AO.btn("Check Tailscale", ctx.act("conn.openTailscale"), "ghost", "external")}</div>
      <section class="ao-card ao-glass" style="width:min(520px,100%);text-align:left;margin-top:10px">${AO.cap("What you had · from " + fmt.ago(s.conn.lastOnline))}<div class="ao-list" style="margin-top:8px">${ctx.sel.bots().slice(0, 4).map((b) => AO.row({ face: String(ctx.face(b.color, b.body, "offline", 28, { label: "" })), title: b.name, sub: b.role, right: '<span class="ao-cached">' + I("clock", 12) + "Saved copy</span>" }))}${AO.row({ icon: "inbox", title: ctx.sel.needsCount() + " things needed you", sub: "Approvals wait until Core is back" })}</div></section>
      <p class="ao-small">Nothing is faked here: this is the last copy your ${ctx.isAndroid ? "phone" : "PC"} saved.</p></div>`;
  }

  // ------------------------------------------------------------------ Dock (Windows, compact on the right)
  function dockScreen(ctx) {
    return h`<div style="position:absolute;inset:0"><div style="position:absolute;left:0;right:0;top:56px;bottom:0">${ctx.renderScreen("home")}</div><div class="ao-glass" style="position:absolute;left:10px;right:10px;top:4px;z-index:6;border-radius:18px;padding:6px;display:flex;gap:6px;align-items:center" ${AO.features(ctx)}><span class="ao-small" style="padding-left:8px">Window</span><span class="ao-grow"></span>${AO.chip("Float", ctx.act("win.dock", { mode: "float" }), ctx.state.win.mode === "float")}${AO.chip("Dock right", ctx.act("win.dock", { mode: "docked" }), true)}${AO.chip("Hide", ctx.act("win.close"))}</div></div>`;
  }

  // ------------------------------------------------------------------ Windows desktop + Android launcher
  function winDesktop(ctx) {
    const s = ctx.state, a = ctx.sel.bots().map((b) => ctx.sel.activity(b.id)).find((x) => x.tone === "amber" || x.tone === "live") || ctx.sel.activity("cindro");
    const lines = ["Shopping list", "- milk", "- coffee beans", "- batteries (AA)"].slice(0, 1 + Math.min(3, s.driving.step || 3));
    return h`<div class="ao-root" style="position:absolute;inset:0;background:transparent" ${AO.features(ctx)}>
      <div class="simx-desk-icons">${[["Recycle Bin", "trash"], ["Notepad", "note"], ["Chrome", "globe"]].map((x) => raw('<span class="simx-desk-icon">' + I(x[1], 28) + "<span>" + x[0] + "</span></span>"))}</div>
      <div class="simx-notepad" style="left:300px;top:110px"><div class="simx-notepad-bar">Untitled - Notepad</div><pre>${lines.join("\n")}</pre></div>
      <section class="ao-glass" style="position:absolute;right:40px;top:60px;width:360px;border-radius:26px;padding:20px">
        <div style="display:flex;gap:14px;align-items:center">${AO.faceRing(ctx, ctx.sel.bot("cindro"), 56)}<div><p class="ao-h3">Cindro is in your tray</p><p class="ao-small">${a.text}</p></div></div>
        <p class="ao-p" style="margin-top:12px">Press ${raw('<span class="ao-kbd">' + esc(s.summon.shortcut) + "</span>")} anywhere to ask something, or open the window.</p>
        <div class="ao-btns" style="margin-top:14px">${AO.btn("Open Cindro", ctx.act("win.show"), "primary")}${AO.btn("Summon bar", ctx.act("summon.open", {}), "ghost", "keyboard")}${AO.btn("Tray menu", ctx.act("tray.open"), "quiet")}</div>
      </section></div>`;
  }
  function launcher(ctx) {
    const s = ctx.state, exec = ctx.sel.bot("cindro"), act = ctx.sel.activity("cindro");
    const unreach = s.conn.state === "unreachable", cards = s.liveCards.filter((c) => c.onHome).slice(0, 2);
    const ic = { package: "package", ci: "git", weather: "snow", todo: "list" };
    const apps = [["Phone", "call"], ["Messages", "message"], ["Chrome", "globe"], ["Camera", "camera"], ["Settings", "settings"], ["Photos", "image"], ["Clock", "clock"]];
    return h`<div class="ao-root" style="position:absolute;inset:0" ${AO.features(ctx)}>${aurora(ctx)}<div class="ao-launch">
      <p class="time">${fmt.clock(ctx.now)}</p><p class="ao-small" style="text-align:center;margin:0 0 10px">${fmt.longDay(ctx.now)}</p>
      <button type="button" class="ao-widget ao-glass" ${ctx.act("app.open", { screen: "chat", params: { bot: "cindro" } })} ${ctx.feature("C.bot-face-widget")}>${ctx.face(exec.color, exec.body, unreach ? "offline" : Sim.faceState("cindro"), 58)}<span class="ao-grow"><strong class="ao-h3" style="display:block">Cindro</strong><span class="ao-small">${unreach ? "Offline · can't reach your PC" : s.phone.locked ? "Unlock to refresh" : act.text}</span></span>${ctx.sel.needsCount() && !unreach ? raw('<span class="ao-tag amber">' + ctx.sel.needsCount() + " need you</span>") : ""}</button>
      ${s.phone.previewsWiped ? h`<div class="ao-widget ao-glass">${I("eye-off", 22)}<span class="ao-small">Previews were wiped when this phone was unpaired.</span></div>`
        : h`<div class="ao-grid-2" style="grid-template-columns:1fr 1fr;gap:10px">${cards.map((c) => raw('<button type="button" class="ao-widget ao-glass" style="flex-direction:column;align-items:flex-start;gap:4px" ' + ctx.act("app.open", { screen: "stage-canvas", params: { bot: c.bot } }) + " " + ctx.feature("C.live-widgets-home", "C.launcher-preview-widget") + ">" + I(ic[c.kind] || "sparkle", 18) + '<strong style="font:600 18px var(--ao-disp)">' + esc(c.value) + '</strong><span class="ao-small">' + esc(c.title) + '</span><span class="ao-small" style="font-size:11px">' + (unreach ? "From " + esc(fmt.ago(s.conn.lastOnline)) : "Updated " + esc(fmt.ago(c.updatedAt))) + "</span></button>"))}</div>`}
      <div style="display:flex;gap:8px">${AO.btn("Resize the weather widget", ctx.act("widget.size", { id: "lc-weather" }), "ghost", "expand", "ao-btn-sm")}${AO.btn("Add widget", ctx.act("widget.add", { id: "lc-ci", size: "small" }), "ghost", "plus", "ao-btn-sm")}</div>
      <div class="ao-appgrid">${raw('<button type="button" class="ao-appicon cindro" ' + ctx.act("app.open") + ' aria-label="Open Cindro" ' + ctx.feature("C.deep-links") + "><span>" + ctx.face(exec.color, exec.body, "idle", 38, { label: "", still: true }) + "</span>Cindro</button>")}${apps.map((x) => raw('<span class="ao-appicon"><span>' + I(x[1], 24) + "</span>" + x[0] + "</span>"))}</div>
    </div></div>`;
  }

  Sim.registerLook({
    id: "a", name: "Orbit", theme: "dark",
    fonts: ["https://fonts.googleapis.com/css2?family=Sora:wght@300;400;600&family=Inter:wght@400;500;600;700&display=swap"],
    frame: { windows: frame, android: frame },
    screens: { home: homeScreen, now: nowScreen, "an-more": moreScreen, lens: lensScreen, wake: wakeScreen, "core-unreachable": unreachableScreen, dock: dockScreen, "win-desktop": winDesktop, "an-home-screen": launcher },
    overlays: {},
  });
})();
