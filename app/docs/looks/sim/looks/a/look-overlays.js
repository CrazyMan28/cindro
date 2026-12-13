// Look A · Orbit: every overlay (28) and the OS pieces (Android lock screen and heads-up, Windows toast).
(function () {
  "use strict";
  const Sim = window.Sim, AO = Sim.AO, h = Sim.h, raw = Sim.raw, esc = Sim.esc, fmt = Sim.fmt, I = AO.I;
  const bot = (ctx, id) => ctx.sel.bot(id) || ctx.sel.bot("cindro");

  // A glass sheet: centred on Windows, from the bottom on the phone.
  function sheet(ctx, id, o) {
    const phone = ctx.isAndroid || ctx.compact;
    const x = o.noClose ? "" : raw('<button type="button" class="ao-x" aria-label="Close" ' + ctx.close(id) + ">" + I("x", 18) + "</button>");
    return h`<div class="${"ao-ov" + (phone ? " ao-phone" : "")}"><div class="${"ao-scrim" + (phone ? " bottom" : "") + (o.clear ? " clear" : "")}" ${o.sticky ? "" : raw("data-backdrop")}>
      <section class="${"ao-sheet ao-glass-strong " + (o.cls || "")}" role="document" aria-label="${o.label || o.title || id}">${o.title || o.face || o.icon ? h`<div class="ao-sheet-head">${o.face || (o.icon ? raw('<span class="ao-row-ic">' + I(o.icon, 20) + "</span>") : "")}<div class="ao-grow"><h2>${o.title || ""}</h2>${o.sub ? h`<p>${o.sub}</p>` : ""}</div>${x}</div>` : ""}${o.body}</section></div></div>`;
  }
  const cb = (cls, label, attrs, icon) => raw('<button type="button" class="ao-callbtn ' + cls + '" ' + attrs + ">" + I(icon, 24) + "<span>" + esc(label) + "</span></button>");
  const btns = (...b) => h`<div class="ao-btns" style="margin-top:14px">${b}</div>`;

  // ------------------------------------------------------------------ connection
  function connBanner(ctx) {
    const c = ctx.sel.connection(), kind = ctx.params.kind || "status";
    if (kind === "identity" || c.identity) {
      const block = ctx.isWindows;
      return sheet(ctx, "connection-banner", { icon: "shield", title: "Your server's key changed", cls: block ? "red" : "amber", sub: block ? "Cindro stopped talking to it until you check." : "Check it's still your server.",
        body: h`<p class="ao-p">This can happen after a reinstall. If you didn't change anything, don't continue. Compare these words with the ones on your server:</p><p class="ao-words">maple · orbit · lantern · seven</p>${btns(AO.btn("Pair again", ctx.act("conn.pairAgain"), "primary", "link"), AO.btn("Check", ctx.act("conn.checkKey"), "", "shield"), AO.btn("Close", ctx.close("connection-banner"), "quiet"))}` });
    }
    const dot = c.state === "online" ? "" : c.state === "unreachable" ? "off" : "warn";
    const body = h`<div class="ao-statushero"><span class="${"ao-bigdot " + dot}"></span><div><p class="ao-h3">${c.state === "online" ? c.pill : c.text}</p><p class="ao-small">${c.state === "online" ? "Everything is connected." : c.state === "unreachable" ? "Tried 3 times. It may be off or on another network." : "Showing what you had " + fmt.ago(ctx.state.conn.lastOnline || ctx.now) + "."}</p></div></div>
      ${c.caughtUp ? AO.note("Caught up · " + c.caughtUp.count + " new", "green", "check-circle") : ""}
      ${c.outbox ? AO.note(c.outbox + (c.outbox === 1 ? " message is" : " messages are") + " waiting to send. They go out in order when you're back.", "amber", "clock") : ""}
      <div class="ao-kv" style="margin-top:12px"><span>Brain</span><b>${c.details.brain}</b><span>Tool connections</span><b>${c.details.tools} on</b><span>Cindro Core</span><b>${c.details.version}</b><span>App</span><b>${c.details.app}</b>${c.details.latency ? h`<span>Speed</span><b>${c.details.latency} ms</b>` : ""}</div>
      ${btns(c.state === "online" ? "" : AO.btn(c.state === "reconnecting" ? "Retry now · " + c.retryIn + " s" : "Retry now", ctx.act("conn.retry"), "primary", "refresh"), c.state === "unreachable" ? AO.btn("Find my server", ctx.act("conn.findServer"), "", "search") : "", AO.a(ctx, "set-updates", null, "<span>Status and self-test</span>", "ao-btn ao-btn-quiet"))}`;
    return sheet(ctx, "connection-banner", { icon: "pulse", title: "Connection", body, cls: "narrow" });
  }

  function errorCard(ctx) {
    const code = ctx.params.code || "forbidden", e = Sim.errors[code] || Sim.errors.forbidden;
    return sheet(ctx, "error-card", { icon: "alert", title: e.title, cls: "narrow", body: h`<p class="ao-p">${e.text}</p>${ctx.detailed ? h`<p class="ao-small ao-mono" style="margin-top:10px">Code: ${code}</p>` : ""}${btns(AO.btn(e.fix, ctx.act("error.fix", { code }), "primary"), AO.btn("Dismiss", ctx.act("error.dismiss"), "quiet"))}` });
  }

  // ------------------------------------------------------------------ approvals and safety
  function approvalSheet(ctx) {
    const a = ctx.sel.approval(ctx.params.id);
    if (!a) return sheet(ctx, "approval-sheet", { icon: "check-circle", title: "Nothing to approve", body: h`<p class="ao-p">It was answered somewhere else.</p>` });
    const b = bot(ctx, a.bot);
    return sheet(ctx, "approval-sheet", { label: b.name + " needs your OK", body: AO.approvalCard(ctx, a), cls: "ao-apsheet" });
  }

  function stopSheet(ctx) {
    const s = ctx.state, st = s.stop;
    if (st.active) return sheet(ctx, "stop-everything", { icon: "stop", title: "Everything is stopped", cls: "red narrow", body: h`<p class="ao-p">Every bot is paused. Nothing runs until you resume.</p>${st.resuming ? h`<p class="ao-p" role="status"><span class="ao-dots"><i></i><i></i><i></i></span> Waiting for your phone…</p>` : btns(AO.btn(ctx.isAndroid ? "Resume with fingerprint" : "Resume on my phone", ctx.act("stop.resume"), "primary", "fingerprint"))}` });
    const prev = ctx.sel.stopPreview();
    return sheet(ctx, "stop-everything", { icon: "stop", title: "Stop everything?", cls: "narrow", body: h`<p class="ao-small">This will:</p><ul class="ao-willlist">${prev.map((t) => h`<li>${I("pause", 13)}${t}</li>`)}</ul>
      <div style="margin:22px 0 6px">${raw('<button type="button" class="ao-holdring" ' + ctx.hold("stop.all", null, "stop everything") + ' aria-label="Hold to stop everything"><span>' + I("stop", 30) + "STOP<small>Hold for a moment</small></span></button>")}</div><p class="ao-small" style="text-align:center">Let go to cancel. Resuming needs your phone.</p>` });
  }

  function lockGate(ctx) {
    const l = ctx.state.lock, ex = ctx.sel.bot("cindro");
    const ringFrac = l.expiresAt ? Math.max(0, (l.expiresAt - ctx.now) / 60000) : 0;
    let body;
    if (l.state === "waiting-for-phone") body = h`<p class="ao-p" role="status">Check your phone and approve “Unlock Cindro on WORK-PC”.</p><div class="ao-meterbar"><i style="${"width:" + Math.round(ringFrac * 100) + "%"}"></i></div><p class="ao-small">Ends in ${fmt.left(l.expiresAt)}</p>${btns(AO.btn("Send a new request", ctx.act("lock.newRequest"), "", "refresh"))}`;
    else if (l.state === "unlocked") body = h`<p class="ao-h3 ao-green">${I("check-circle", 18)} Unlocked</p>`;
    else body = h`${l.state === "wrong-pin" ? AO.note("Wrong PIN. " + Math.max(0, 3 - l.tries) + " tries left.", "red", "alert") : l.state === "denied" ? AO.note("Your phone said no.", "red", "x-circle") : ""}
      ${btns(AO.btn("Unlock with your phone", ctx.act("lock.withPhone"), "primary", "phone"))}
      <form class="ao-inline-form" style="margin-top:12px" ${ctx.act("lock.pin")}><label class="ao-sr" for="ao-lockpin">Recovery PIN</label><input class="ao-input" id="ao-lockpin" name="pin" type="password" inputmode="numeric" maxlength="6" placeholder="Or your recovery PIN" autocomplete="off"><button type="submit" class="ao-btn">Unlock</button></form>`;
    return h`<div class="ao-ov"><div class="ao-scrim" style="background:rgba(3,3,8,.86)"><section class="ao-sheet ao-glass-strong narrow" style="text-align:center" aria-label="Cindro is locked"><div style="display:flex;justify-content:center;margin-bottom:10px">${ctx.face(ex.color, ex.body, "sleeping", 88, { label: "Cindro, asleep" })}</div><h2 class="ao-h2">Cindro is locked</h2><p class="ao-small">Your chats and bots are hidden on this PC until you unlock.</p>${body}</section></div></div>`;
  }

  // QA: the engine can set driving.active (consent "a-screen", driving.demo) without opening the
  // driving-overlay; draw the same live layer inside the window so it is never invisible.
  AO.drivingAmbient = function (ctx) {
    const s = ctx.state;
    if (!ctx.isWindows || !s.driving.active || s.ui.overlays.some((o) => o.id === "driving-overlay")) return "";
    return h`<div class="ao-drive-ambient" data-key="ao-drive-ambient" ${ctx.feature("N.takeover-driving-overlay", "N.driving-demo")}>${driving(ctx)}</div>`;
  };

  function driving(ctx) {
    const d = ctx.state.driving, b = bot(ctx, d.bot), cur = ctx.state.computer.cursor || { x: 50, y: 50 };
    if (!d.active) return h`<div class="ao-ov" style="pointer-events:none"><div class="ao-driving-pill" style="pointer-events:auto;border-color:var(--ao-line2)" role="status">${ctx.faceFor(b, 22, { label: "" })}<span>${b.name} stopped using your computer</span>${AO.btn("OK", ctx.close("driving-overlay"), "", null, "ao-btn-sm")}</div></div>`;
    const x = d.demo ? 30 + ((ctx.now / 900) % 6) * 9 : cur.x, y = d.demo ? 40 + Math.sin(ctx.now / 1300) * 14 : cur.y;
    return h`<div class="ao-ov" style="pointer-events:none"><div class="ao-drive-edge"></div><div class="ao-driving-pill" style="pointer-events:auto" role="status">${ctx.faceFor(b, 22, { label: "" })}<span><b>${b.name}</b> is using your computer · Esc to stop</span>${AO.btn("Stop", ctx.act("driving.stop"), "danger", null, "ao-btn-sm")}${AO.a(ctx, "chat", { bot: b.id }, "<span>Chat</span>", "ao-btn ao-btn-sm")}</div><span class="ao-cursor-bot" style="${"left:" + x.toFixed(1) + "%;top:" + y.toFixed(1) + "%;--c:" + b.color}" aria-hidden="true">${I("cursor", 20)}</span></div>`;
  }

  function consent(ctx) {
    const a = ctx.sel.approval(ctx.params.id || "a-screen"), b = bot(ctx, a ? a.bot : "pilot");
    const done = a && a.state !== "pending";
    return h`<div class="ao-ov" style="pointer-events:none"><section class="ao-consent ao-glass-strong" style="pointer-events:auto" role="alertdialog" aria-label="${b.name + " wants your screen"}"><div class="ao-sheet-head">${AO.faceRing(ctx, b, 40)}<div class="ao-grow"><h2>${b.name} wants to use your real screen</h2><p>${a ? a.action : "Type in Notepad"}</p></div></div>
      ${done ? h`<p class="ao-small">${a.receipt || "Answered"}</p>` : h`<p class="ao-small">You'll see a glowing cursor. Press Esc any time to stop it.</p><div class="ao-btns" style="margin-top:12px">${AO.btn("Allow once", ctx.act("consent.allow", { remember: false }), "primary")}${AO.btn("Always for Notepad", ctx.act("consent.allow", { remember: true }), "")}${AO.btn("Deny", ctx.act("consent.deny"), "quiet")}</div>`}</section></div>`;
  }

  // ------------------------------------------------------------------ Windows desktop layer
  function trayMenu(ctx) {
    const act = ctx.sel.activity ? ctx.sel.activity("cindro") : { text: "" }, needs = ctx.sel.needsYou().length;
    const item = (icon, label, attrs, cls) => raw('<button type="button" role="menuitem" class="ao-menuitem' + (cls ? " " + cls : "") + '" ' + attrs + ">" + I(icon, 16) + "<span>" + esc(label) + "</span></button>");
    return h`<div class="ao-ov"><div class="ao-scrim clear" data-backdrop style="pointer-events:auto"><div class="ao-traymenu ao-glass-strong" role="menu" aria-label="Cindro tray menu">
      <div class="ao-tray-top">${ctx.faceFor(ctx.sel.bot("cindro"), 28, { label: "" })}<span class="ao-grow ao-small">${act.text || "All quiet"}</span>${needs ? AO.tag(needs + " need you", "amber") : ""}</div>
      ${item("sparkle", "Open Cindro", ctx.act("win.show") + " " + ctx.close("win-tray-menu"))}${item("plus", "New chat", ctx.go("chat", { bot: "cindro" }) + " " + ctx.act("win.show"))}${item("mic", "Voice", ctx.act("voice.open", { bot: "cindro" }))}${item("dock-right", ctx.state.win.mode === "docked" ? "Float" : "Dock", ctx.act("win.dock", { mode: ctx.state.win.mode === "docked" ? "float" : "docked" }))}
      <div class="ao-sep"></div>${raw('<button type="button" role="menuitem" class="ao-menuitem red" ' + ctx.hold("stop.all", null, "stop everything") + ">" + I("stop", 16) + "<span>Hold to STOP everything</span></button>")}${item("x", "Close menu", ctx.close("win-tray-menu"))}${item("x-circle", "Quit Cindro", ctx.act("win.close"))}</div></div></div>`;
  }

  function noteCard(ctx, n, compact) {
    const b = bot(ctx, n.bot);
    return h`<div class="ao-wintoast ao-glass-strong" data-key="${"n-" + n.id}"><div class="ao-wt-app">${I("sparkle", 13)}<span class="ao-grow">Cindro · ${n.channel}</span><span>${fmt.ago(n.at)}</span>${compact ? raw('<button type="button" class="ao-x sm" aria-label="Dismiss" ' + ctx.act("ui.dismissOsToast") + ">" + I("x", 14) + "</button>") : ""}</div>
      <button type="button" class="ao-note-os" ${ctx.act("notification.open", { id: n.id })}>${ctx.faceFor(b, 36, { label: "" })}<span><strong>${n.title}</strong><span>${n.text || ""}</span></span></button>
      ${(n.actions || []).length ? h`<div class="ao-btns" style="margin-top:8px">${n.actions.slice(0, 3).map((a, i) => raw('<button type="button" class="ao-btn ao-btn-sm' + (i === 0 ? " ao-btn-primary" : "") + '" data-dismiss-note ' + ctx.act(a.act, a.arg || {}) + "><span>" + esc(a.label) + "</span></button>"))}</div>` : ""}</div>`;
  }
  function winToast(ctx) {
    const p = ctx.params;
    if (p.mode === "toast" && p.note) return noteCard(ctx, p.note, true);
    const list = ctx.state.notifications;
    return h`<div class="ao-ov"><div class="ao-scrim clear" data-backdrop style="pointer-events:auto"><div class="ao-center ao-glass-strong" role="dialog" aria-label="Notifications"><div class="ao-sheet-head"><div class="ao-grow"><h2>Notifications</h2></div>${list.length ? AO.btn("Clear all", ctx.act("notification.clear"), "quiet", null, "ao-btn-sm") : ""}${raw('<button type="button" class="ao-x" aria-label="Close" ' + ctx.close("win-toast") + ">" + I("x", 18) + "</button>")}</div>
      <div class="ao-stack">${list.length ? list.map((n) => noteCard(ctx, n)) : AO.empty("bell", "No notifications", "")}</div></div></div></div>`;
  }

  function summon(ctx) {
    const sm = ctx.state.summon, b = bot(ctx, sm.bot), recent = ctx.sel.bots().slice(0, 5);
    const listening = sm.state === "listening";
    return h`<div class="ao-ov"><div class="ao-scrim" data-backdrop style="background:rgba(3,3,8,.3)"><section class="ao-summon ao-glass-strong" aria-label="Ask Cindro">
      <form class="ao-summon-row" ${ctx.act("summon.send")}>${ctx.faceFor(b, 36, { label: "" })}<label class="ao-sr" for="ao-summon-in">${"Ask " + b.name}</label><input id="ao-summon-in" name="text" autocomplete="off" autofocus value="${sm.text}" placeholder="${listening ? "Listening…" : "Ask " + b.name + " anything"}" ${ctx.input("summon.input")}>${raw('<button type="button" class="ao-iconbtn' + (listening ? " on" : "") + '" aria-label="Talk" ' + ctx.act("summon.listen") + ">" + I("mic", 18) + "</button>")}</form>
      ${sm.state === "sent" ? AO.note("Sent to " + b.name + ". The answer is in its chat.", "green", "check") : ""}
      <div class="ao-btns" style="margin-top:10px" role="group" aria-label="Send to">${recent.map((x) => raw('<button type="button" class="ao-chip' + (x.id === b.id ? " on" : "") + '" aria-pressed="' + (x.id === b.id) + '" ' + ctx.act("summon.bot", { bot: x.id }) + ">" + ctx.faceFor(x, 18, { label: "" }) + esc(x.name) + "</button>"))}</div>
      <div class="ao-summon-foot"><span class="ao-kbd">${sm.shortcut}</span><span class="ao-small">Esc to close</span><button type="button" class="ao-linkbtn" ${ctx.act("summon.shortcut")}>Change shortcut</button></div></section></div></div>`;
  }

  function popout(ctx) {
    const c = ctx.sel.liveCard(ctx.params.id || "lc-bh") || ctx.state.liveCards[0], b = bot(ctx, c.bot);
    const stale = c.stale || ctx.now - c.updatedAt > 30 * 60000;
    return h`<div class="ao-ov" style="pointer-events:none"><section class="ao-popout ao-glass-strong" style="pointer-events:auto" aria-label="${c.title}"><div class="ao-wt-app">${ctx.faceFor(b, 18, { label: "" })}<span class="ao-grow">${c.title}</span>${I("pin", 13)}${raw('<button type="button" class="ao-x sm" aria-label="Close" ' + ctx.act("liveCard.closePopout", { id: c.id }) + ">" + I("x", 14) + "</button>")}</div>
      <p style="font:300 30px var(--ao-disp);margin:8px 0 2px">${c.value}</p><p class="ao-small">${c.sub}</p><p class="ao-small" style="margin-top:6px">${stale ? I("clock", 12) : raw('<span class="ao-livedot"></span>')} ${stale ? "Last update " + fmt.ago(c.updatedAt) : "Live · " + fmt.ago(c.updatedAt)}</p>
      <div class="ao-btns" style="margin-top:10px">${AO.a(ctx, "chat", { bot: b.id }, "<span>Open chat</span>", "ao-btn ao-btn-sm")}</div></section></div>`;
  }

  function pairSheet(ctx) {
    const p = ctx.state.pair;
    if (!p) return sheet(ctx, "pair-sheet", { icon: "link", title: "Pair a device", body: btns(AO.btn("Phone", ctx.act("pair.start", { kind: "phone" }), "primary", "phone"), AO.btn("Computer", ctx.act("pair.start", { kind: "computer" }), "", "laptop"), AO.btn("Browser", ctx.act("pair.start", { kind: "browser" }), "", "globe")) });
    const tabs = h`<div class="ao-seg" role="tablist" aria-label="What to pair">${[["phone", "Phone"], ["computer", "Computer"], ["browser", "Browser"]].map((k) => raw('<button type="button" role="tab" aria-selected="' + (p.kind === k[0]) + '" aria-pressed="' + (p.kind === k[0]) + '" ' + ctx.act("pair.kind", { kind: k[0] }) + ">" + esc(k[1]) + "</button>"))}</div>`;
    const left = Math.max(0, Math.round((p.expiresAt - ctx.now) / 1000)), expired = p.state === "expired" || left === 0;
    let body;
    if (p.state === "paired") body = h`<div class="ao-statushero"><span class="ao-bigdot"></span><div><p class="ao-h3">${p.kind === "phone" ? "Pixel 8 is paired" : p.kind === "computer" ? "studio-mac is paired" : "Chrome is connected"}</p><p class="ao-small">${p.kind === "phone" ? "Your phone is setting itself up:" : "It shows up in Devices now."}</p></div></div>${p.kind === "phone" ? h`<div class="ao-checkrows" style="margin-top:10px">${["Notifications", "Stay connected", "Fingerprint approvals", "Recovery PIN", "What bots may use"].map((t) => { const ok = p.mirror.includes(t); return h`<div class="${"ao-checkrow " + (ok ? "ok" : "checking")}"><span class="s">${ok ? I("check", 13) : ""}</span><span class="ao-grow">${t}</span></div>`; })}</div>` : ""}${btns(AO.btn("Done", ctx.act("pair.close"), "primary"))}`;
    else if (p.kind === "browser") body = h`<ol class="ao-steps-list"><li><b>Open the extensions page</b> in Chrome and turn on Developer mode. ${AO.btn("Copy the address", ctx.act("pair.openExtensions"), "", "copy", "ao-btn-sm")}</li><li><b>Load the extension folder</b>. ${AO.btn("Open the folder", ctx.act("pair.openFolder"), "", "folder", "ao-btn-sm")}</li><li><b>Paste this code</b> in the extension: <span class="ao-mono ao-h3">${p.code}</span> ${raw('<button type="button" class="ao-btn ao-btn-sm" ' + ctx.copy(p.code) + " " + ctx.act("pair.copyCode") + ">" + I("copy", 14) + "<span>Copy</span></button>")}</li></ol>${btns(AO.btn("Pretend Chrome joined", ctx.act("pair.simulateJoin"), "quiet"))}`;
    else body = h`<div class="ao-pairbox">${expired ? h`<div class="ao-qr ao-qr-dim" aria-label="Expired code">${AO.empty("clock", "Expired", "")}</div>` : AO.qr("jarvis://pair?code=" + p.code, ctx.isAndroid ? 180 : 240)}<div class="ao-stack"><p class="ao-p">${p.kind === "phone" ? "Open the Cindro app on your phone and scan this." : "On the other computer, open Cindro › Connect to my Cindro Core and type this code."}</p><p class="ao-mono" style="font:600 30px ui-monospace,monospace;letter-spacing:4px">${p.code}</p><p class="ao-small">${expired ? "This code expired." : "Good for " + Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0")}</p>
      <div class="ao-btns">${expired ? AO.btn("Get a new code", ctx.act("pair.newCode"), "primary", "refresh") : raw('<button type="button" class="ao-btn" ' + ctx.copy(String(p.code).replace(/\s/g, "")) + " " + ctx.act("pair.copyCode") + ">" + I("copy", 14) + "<span>Copy code</span></button>")}${AO.btn("Pretend it joined", ctx.act("pair.simulateJoin"), "quiet")}</div></div></div>`;
    return sheet(ctx, "pair-sheet", { icon: "link", title: "Pair a device", cls: "wide", body: h`${tabs}<div style="margin-top:16px">${body}</div>` });
  }

  function browserSignin(ctx) {
    const b = ctx.state.browserSignin || { service: "Google", state: "waiting", expiresAt: ctx.now + 300000 };
    const st = b.state;
    const fake = h`<div class="ao-fakebrowser"><div class="bar"><i></i><i></i><i></i><span>${I("lock", 12)} accounts.${b.service.toLowerCase().replace(/[^a-z]/g, "")}.com</span></div><div class="page"><p class="ao-h3">${b.service}</p><p class="ao-p">Cindro wants to:</p><ul class="ao-willlist"><li>${I("check", 13)}Read your mail and calendar</li><li>${I("check", 13)}Make drafts and events (asks you first)</li></ul>${st === "waiting" ? h`<div class="ao-btns" style="margin-top:12px">${AO.btn("Allow", ctx.act("browser.approve"), "primary")}${AO.btn("Cancel", ctx.act("browser.cancel"), "quiet")}</div>` : ""}</div></div>`;
    const status = st === "connected" ? AO.note("Connected · 3 events today", "green", "check-circle") : st === "cancelled" ? AO.note("You cancelled in the browser. Nothing was shared.", "amber", "x-circle") : st === "timed-out" ? AO.note(b.service + " didn't answer in 5 minutes.", "red", "clock") : h`<p class="ao-small" role="status"><span class="ao-dots"><i></i><i></i><i></i></span> Waiting for ${b.service}… closes in ${fmt.left(b.expiresAt)}</p>`;
    return sheet(ctx, "browser-signin", { icon: "globe", title: "Sign in to " + b.service, sub: "This happens in your browser. Cindro never sees your password.", cls: "wide", body: h`${fake}<div style="margin-top:12px">${status}</div>${st === "cancelled" || st === "timed-out" ? btns(AO.btn("Try again", ctx.act("browser.retry"), "primary", "refresh"), AO.btn("Close", ctx.close("browser-signin"), "quiet")) : ""}` });
  }

  function slashMenu(ctx) {
    const f = ctx.params.filter || "", b = ctx.params.bot || ctx.params.botId || "cindro", groups = Sim.slashItems(f);
    return h`<div class="${"ao-ov" + (ctx.isAndroid || ctx.compact ? " ao-phone" : "")}"><div class="ao-scrim clear" data-backdrop style="pointer-events:auto"><div class="ao-slash ao-glass-strong" role="listbox" aria-label="Commands">${groups.length ? groups.map((g) => h`<h4>${g.name}</h4>${g.items.map((it) => raw('<button type="button" role="option" class="ao-menuitem" ' + ctx.act("chat.slashPick", { bot: b, item: it.item }) + ">" + (it.bot ? ctx.faceFor(ctx.sel.bot(it.bot), 20, { label: "" }) : I(g.name === "Skills" ? "book" : g.name === "Brains" ? "brain" : "code", 16)) + "<span><b>" + esc(it.label) + '</b> <span class="ao-small">' + esc(it.about || "") + "</span></span></button>"))}`) : AO.empty("search", "No match", "Try another word.")}</div></div></div>`;
  }

  function hireSheet(ctx) {
    const hi = ctx.state.hire;
    if (!hi) return sheet(ctx, "hire-sheet", { icon: "users", title: "Make a bot", body: btns(AO.btn("See a proposal", ctx.act("hire.open", {}), "primary")) });
    const d = hi.draft;
    if (hi.state === "born") return sheet(ctx, "hire-sheet", { label: d.name + " is born", body: h`<div class="ao-born"><div><span style="position:relative">${raw('<i class="burst"></i>')}${ctx.face(d.color, d.body, "happy", 110, { label: d.name })}</span><p class="ao-h2" style="margin:8px 0 0">${d.name} is here</p><p class="ao-small">${d.role}</p></div></div>` });
    const ed = (field, value) => ctx.act("hire.edit", { field, value });
    const waiting = hi.state === "waiting-for-fingerprint";
    const body = h`<div class="ao-hire"><div class="ao-hire-face">${ctx.face(d.color, d.body, "idle", 110, { personality: d.personality, label: d.name })}</div><div class="ao-stack ao-grow">
      ${hi.why ? h`<p class="ao-small">${hi.why}</p>` : ""}
      <div class="ao-field"><label for="ao-hname">Name</label><input class="ao-input" id="ao-hname" value="${d.name}" ${ctx.input("hire.edit", { field: "name" })} autocomplete="off"></div>
      <div class="ao-field"><label for="ao-hrole">What it does</label><input class="ao-input" id="ao-hrole" value="${d.role}" ${ctx.input("hire.edit", { field: "role" })} autocomplete="off"></div>
      <div class="ao-field"><span class="lbl">Colour</span><div class="ao-swatches">${["#a855f7", "#3b82f6", "#22c55e", "#ff9f1c", "#f472b6", "#2dd4bf"].map((c) => raw('<button type="button" class="ao-swatch" style="background:' + c + '" aria-label="Colour ' + c + '" aria-pressed="' + (d.color === c) + '" ' + ed("color", c) + "></button>"))}</div></div>
      <div class="ao-field"><span class="lbl">Body</span><div class="ao-btns">${["circle", "star", "drop", "flower", "cloud", "clover"].map((x) => AO.chip(x.replace(/^./, (c) => c.toUpperCase()), ed("body", x), d.body === x))}</div></div>
      <div class="ao-kv"><span>Brain</span><b>${d.brain}</b><span>May use</span><b>Its own folder and chat. Asks before anything else.</b></div></div></div>
      ${btns(AO.btn(waiting ? "Waiting for your fingerprint…" : "Hire " + d.name, ctx.act("hire.confirm"), "primary", ctx.isAndroid ? "fingerprint" : "sparkle"), AO.btn("Not now", ctx.act("hire.dismiss"), "quiet"))}`;
    return sheet(ctx, "hire-sheet", { icon: "sparkle", title: "Meet " + d.name, sub: "A bot for " + fmt.lowerFirst(d.role), cls: "wide", body });
  }

  function modeChip(ctx) {
    const m = ctx.sel.mode(), modes = (ctx.state.modes.list || []).filter((x) => x.name !== m.name);
    const backlog = m.name !== "Free" ? ctx.state.modes.waited : 0;
    return sheet(ctx, "mode-chip", { icon: "moon", title: m.text, sub: m.reason, cls: "narrow", body: h`${backlog ? AO.note(backlog + " things are waiting for you until this ends", "amber", "inbox") : ""}<p class="ao-cap" style="margin-top:6px">Switch now</p><div class="ao-btns" style="margin-top:8px">${modes.slice(0, 5).map((x) => AO.chip(x.name, ctx.act("mode.switch", { id: x.id, name: x.name, minutes: 60 })))}</div>
      ${btns(m.name !== "Free" ? AO.btn(m.override ? "Back to the schedule" : "End now", ctx.act(m.override ? "mode.clearOverride" : "mode.end"), "primary") : "", AO.a(ctx, "set-modes", null, "<span>Modes settings</span>", "ao-btn ao-btn-quiet"))}` });
  }

  function confirmSheet(ctx) {
    const c = ctx.state.confirm;
    if (!c) return sheet(ctx, "confirm-sheet", { icon: "check", title: "Done", body: "" });
    const st = c.state || "open";
    return sheet(ctx, "confirm-sheet", { icon: c.danger ? "alert" : "help", title: c.title, cls: "narrow" + (c.danger ? " red" : ""), body: h`<p class="ao-small">This will:</p><ul class="ao-willlist">${(c.thisWill || []).map((t) => h`<li>${I("dot", 13)}${t}</li>`)}</ul>
      ${st === "failed" ? AO.note("That didn't work. Nothing changed.", "red", "alert") : st === "done" ? AO.note("Done", "green", "check") : ""}
      ${st === "working" ? h`<p class="ao-p" role="status"><i class="ao-spin"></i> Working…</p>` : st === "done" ? "" : btns(AO.btn(c.confirm || "Confirm", ctx.act("confirm.yes"), c.danger ? "danger" : "primary"), AO.btn("Cancel", ctx.act("confirm.no"), "quiet"))}` });
  }

  function coachTour(ctx) {
    const t = ctx.state.tour, step = t ? t.step : ctx.params.step || 0, st = Sim.TOUR[step] || Sim.TOUR[0];
    const phone = ctx.isAndroid || ctx.compact;
    const pos = st.target === "stop" ? (phone ? "--sx:88%;--sy:6%" : "--sx:84%;--sy:7%") : step === 2 ? "--sx:50%;--sy:40%" : step === 1 ? "--sx:50%;--sy:35%" : "--sx:50%;--sy:42%";
    const box = st.target === "stop" ? (phone ? "right:12px;top:90px" : "right:40px;top:110px") : phone ? "left:12px;right:12px;bottom:110px;width:auto" : "left:50%;bottom:120px;transform:translateX(-50%)";
    return h`<div class="ao-ov"><div class="ao-spot" style="${pos};pointer-events:auto"></div><section class="ao-tour ao-glass-strong ao-up" style="${box};pointer-events:auto" aria-label="Tour"><div class="ao-stepdots" aria-label="${"Stop " + (step + 1) + " of " + Sim.TOUR.length}">${Sim.TOUR.map((x, i) => raw('<i class="' + (i === step ? "on" : "") + '"></i>'))}</div><h2 class="ao-h3" style="margin:10px 0 4px">${st.title}</h2><p class="ao-p">${st.text}</p><div class="ao-btns" style="margin-top:12px">${AO.btn(step === Sim.TOUR.length - 1 ? "Done" : "Next", ctx.act("tour.next"), "primary")}${AO.btn("Skip", ctx.act("tour.skip"), "quiet")}</div></section></div>`;
  }

  function aboutDevice(ctx) {
    const client = ctx.state.conn.client;
    const names = { hooks: "Hooks", "updates-apply": "Installing updates", "unlock-approvals": "Unlock approvals", "remote-machines": "Remote machines", proxmox: "Proxmox", "webhook-token": "Webhooks", "file-push": "Sending files to devices", "extension-pair": "Pairing Chrome", "stop-resume-desktop": "Resuming from the desktop" };
    return sheet(ctx, "about-device", { icon: ctx.isAndroid ? "phone" : "laptop", title: "Why some things are hidden here", cls: "narrow", body: h`<p class="ao-p">Some settings only work on the PC that runs Cindro Core, to keep them safe:</p><div class="ao-btns" style="margin-top:10px">${Sim.HOST_ONLY.map((k) => AO.tag(names[k] || k))}</div>
      <div class="ao-kv" style="margin-top:14px"><span>This device</span><b>${ctx.isAndroid ? "Phone · Pixel 8" : client ? "This PC · streaming from " + client.server : "WORK-PC · runs Cindro Core"}</b><span>Server words</span><b>maple · orbit · lantern · seven</b></div>${btns(AO.btn("OK", ctx.close("about-device"), "primary"))}` });
  }

  function fileOffer(ctx) {
    const f = ctx.state.fileOffer;
    if (!f) return sheet(ctx, "file-offer", { icon: "file", title: "No file", body: "" });
    const b = bot(ctx, f.bot);
    return sheet(ctx, "file-offer", { face: AO.faceRing(ctx, b, 40), title: b.name + " sent you a file", sub: f.name + " · " + f.size, cls: "narrow", body: f.state === "too-big" ? h`${AO.note("It's too big to send to this device. It's waiting in " + b.name + "'s files on your PC.", "amber", "alert")}${btns(AO.btn("OK", ctx.act("file.offerAction", { v: "dismiss" }), "primary"))}`
      : f.state !== "offered" ? AO.note({ saved: "Saved to Downloads", shared: "Shared", opened: "Opened" }[f.state] || "Done", "green", "check") : h`<div class="ao-filechip">${I("file", 22)}<span class="ao-grow"><b>${f.name}</b><span class="ao-small">${f.size}</span></span></div>${btns(AO.btn("Open", ctx.act("file.offerAction", { v: "open" }), "primary"), AO.btn("Save", ctx.act("file.offerAction", { v: "save" }), "", "download"), AO.btn("Share", ctx.act("file.offerAction", { v: "share" }), "", "share"), AO.btn("Dismiss", ctx.act("file.offerAction", { v: "dismiss" }), "quiet"))}` });
  }

  function screening(ctx) {
    const sc = ctx.state.screening;
    if (!sc) return sheet(ctx, "call-screening", { icon: "call", title: "No call", body: "" });
    const b = bot(ctx, sc.bot);
    return sheet(ctx, "call-screening", { face: AO.faceRing(ctx, b, 40), title: sc.state === "ended" ? "Call ended" : b.name + " is screening a call", sub: sc.from + (sc.state === "screening" ? " · " + fmt.dur((ctx.now - sc.startedAt) / 1000) : ""), body: h`<div class="ao-transcript" role="log" aria-live="polite" data-autoscroll="screening">${sc.transcript.map((t) => h`<p class="${t.who === "Note" ? "note" : t.who === "Caller" ? "them" : "us"}"><b>${t.who === "Note" ? "" : t.who + ": "}</b>${t.text}</p>`)}</div>
      ${sc.state === "ended" ? "" : h`<div class="ao-callgrp">${sc.state === "screening" ? cb("green", "Take over", ctx.act("screen.takeOver"), "call") : ""}${cb("red", "End", ctx.act("screen.end"), "call-end")}${cb("glass", "Block", ctx.act("screen.block"), "x-circle")}</div>`}` });
  }

  // ------------------------------------------------------------------ Android system layer
  function shade(ctx) {
    const ns = ctx.state.notifications, ch = ["Ongoing", "Needs you", "Urgent", "Updates", "Briefs"];
    const groups = ch.map((c) => [c, ns.filter((n) => n.channel === c || (c === "Ongoing" && n.ongoing))]).filter((g) => g[1].length);
    const seen = new Set();
    const vs = ctx.state.voiceSession;
    return h`<div class="ao-ov ao-phone"><div class="ao-shade" style="pointer-events:auto" role="dialog" aria-label="Notifications">
      <div class="ao-qstiles">${raw('<button type="button" class="ao-qstile' + (vs.state === "listening" ? " on" : "") + '" ' + ctx.act("qs.tap") + ">" + I("sparkle", 20) + "<span>Cindro</span></button>")}${[["wifi", "Wi-Fi"], ["bluetooth", "Bluetooth"], ["moon", "Do not disturb"]].map((x, i) => raw('<span class="ao-qstile' + (i < 2 ? " on" : "") + '">' + I(x[0], 20) + "<span>" + x[1] + "</span></span>"))}</div>
      ${groups.length ? groups.map((g) => { const list = g[1].filter((n) => !seen.has(n.id)); list.forEach((n) => seen.add(n.id)); return list.length ? h`<p class="ao-cap" style="margin:12px 6px 6px">${g[0]}</p><div class="ao-stack" style="gap:8px">${list.map((n) => noteCard(ctx, n))}</div>` : ""; }) : AO.empty("bell", "No notifications", "")}
      <div class="ao-btns" style="justify-content:center;margin-top:14px">${ns.length ? AO.btn("Clear all", ctx.act("notification.clear"), "quiet") : ""}${AO.btn("Close", ctx.close("an-shade"), "")}</div></div></div>`;
  }

  function lockApproval(ctx) {
    const a = ctx.sel.approval(ctx.params.id || "a-email"), b = bot(ctx, a ? a.bot : "atlas");
    const locked = ctx.state.phone.locked;
    const done = a && ["approved", "denied"].includes(a.state);
    return h`<div class="ao-ov ao-phone"><div class="ao-scrim bottom" style="background:rgba(3,3,8,.7)"><section class="ao-sheet ao-glass-strong" aria-label="${b.name + " needs your OK"}"><div class="ao-sheet-head">${AO.faceRing(ctx, b, 40)}<div class="ao-grow"><h2>${b.name} needs your OK</h2><p>${locked && !done ? "Touch the sensor to see and approve" : a ? a.action : ""}</p></div></div>
      ${done ? AO.note(a.receipt || (a.state === "approved" ? "Approved" : "Denied"), a.state === "approved" ? "green" : "", a.state === "approved" ? "check-circle" : "x-circle") : h`${!locked && a ? h`<ul class="ao-willlist">${(a.thisWill || []).map((t) => h`<li>${I("check", 13)}${t}</li>`)}</ul>` : ""}${raw('<button type="button" class="ao-fp" aria-label="Approve with fingerprint" ' + ctx.act("approval.approve", { id: a ? a.id : "a-email", scope: "Once" }) + ">" + I("fingerprint", 44) + "</button>")}<div class="ao-btns" style="justify-content:center">${AO.btn("Deny", ctx.act("approval.deny", { id: a ? a.id : "a-email" }), "ghost")}${AO.btn("Close", ctx.close("an-lock-approval"), "quiet")}</div>`}</section></div></div>`;
  }

  function fingerprint(ctx) {
    const p = ctx.state.proof || { reason: ctx.params.reason || "Approve this", state: "prompt" };
    const st = p.state;
    return h`<div class="ao-ov ao-phone"><div class="ao-scrim bottom" style="background:rgba(3,3,8,.6)"><section class="ao-sheet ao-glass-strong ao-fpsheet" role="alertdialog" aria-label="Confirm it's you"><h2 class="ao-h3" style="text-align:center;margin:0">Confirm it's you</h2><p class="ao-p" style="text-align:center">${p.reason}</p>
      ${st === "key-changed" ? h`${AO.note("Your fingerprint key changed (a new fingerprint was added). Set up approvals again.", "amber", "fingerprint")}${AO.a(ctx, "phone-setup", null, "<span>Set up again</span>", "ao-btn ao-btn-primary ao-btn-block")}` : h`${raw('<button type="button" class="ao-fp' + (st === "failed" ? " bad" : "") + '" aria-label="Touch the fingerprint sensor" ' + ctx.act("proof.touch") + ">" + I(st === "recognised" ? "check" : "fingerprint", 44) + "</button>")}<p class="${"ao-small" + (st === "failed" ? " ao-red" : st === "recognised" ? " ao-green" : "")}" style="text-align:center" role="status">${st === "failed" ? "Not recognised · Try again" : st === "recognised" ? "Recognised" : "Touch the fingerprint sensor"}</p>`}
      <div class="ao-btns" style="justify-content:center;margin-top:10px">${AO.btn("Use device PIN", ctx.act("proof.devicePin"), "quiet")}${AO.btn("Cancel", ctx.act("proof.cancel"), "quiet")}</div>${ctx.detailed ? h`<div class="ao-btns" style="justify-content:center">${AO.btn("Try a wrong finger", ctx.act("proof.fail"), "quiet", null, "ao-btn-sm")}${AO.btn("Key changed", ctx.act("proof.keyChanged"), "quiet", null, "ao-btn-sm")}</div>` : ""}</section></div></div>`;
  }

  function unlockDesktop(ctx) {
    const l = ctx.state.lock;
    const st = !l.desktop ? "done" : l.state === "unlocked" ? "approved" : l.expiresAt && l.expiresAt < ctx.now ? "expired" : "asking";
    return h`<div class="ao-ov ao-phone"><div class="ao-scrim bottom"><section class="ao-sheet ao-glass-strong" aria-label="Unlock Cindro on WORK-PC"><div class="ao-sheet-head"><span class="ao-row-ic">${I("desktop", 20)}</span><div class="ao-grow"><h2>Unlock Cindro on WORK-PC?</h2><p>Someone is at your PC and asked to unlock it.</p></div></div>
      <div class="ao-kv"><span>Where</span><b>WORK-PC · at home</b><span>When</span><b>Just now</b>${l.expiresAt ? h`<span>Ends in</span><b>${fmt.left(l.expiresAt)}</b>` : ""}</div>
      ${st === "asking" ? btns(AO.btn("Approve", ctx.act("unlock.approve"), "primary", "fingerprint"), AO.btn("Deny", ctx.act("unlock.deny"), "ghost")) : AO.note(st === "approved" ? "Unlocked" : st === "expired" ? "This request expired" : "WORK-PC is unlocked", st === "expired" ? "amber" : "green", "check-circle")}</section></div></div>`;
  }

  function qsTile(ctx) {
    const vs = ctx.state.voiceSession, listening = (ctx.params.state || "") === "listening" || vs.state === "listening";
    return h`<div class="ao-ov ao-phone"><div class="ao-shade" style="pointer-events:auto;padding-top:30px" role="dialog" aria-label="Quick settings"><div class="ao-qstiles">${raw('<button type="button" class="ao-qstile' + (listening ? " on" : "") + '" ' + ctx.act("qs.tap") + ">" + I("sparkle", 22) + "<span>Cindro</span></button>")}${[["wifi", "Wi-Fi"], ["bluetooth", "Bluetooth"], ["flashlight", "Torch"], ["moon", "Do not disturb"], ["location", "Location"], ["signal", "Mobile data"], ["battery", "Saver"]].map((x, i) => raw('<span class="ao-qstile' + (i < 2 ? " on" : "") + '">' + I(x[0], 20) + "<span>" + x[1] + "</span></span>"))}</div>
      ${listening ? h`<div class="ao-card ao-glass" style="text-align:center">${vs.state === "no-mic" ? AO.note("No microphone. Allow it in Android settings.", "amber", "mic") : h`<div class="ao-orb listening" style="width:150px;height:150px;margin:0 auto">${ctx.faceFor(ctx.sel.bot("cindro"), 80, { label: "Cindro is listening" })}</div><p class="ao-p" role="status">Listening… say what you need</p>`}<div class="ao-btns" style="justify-content:center;margin-top:10px">${AO.btn("Open Cindro", ctx.act("qs.longPress"), "")}${AO.btn("Stop", ctx.close("an-qs-tile"), "quiet")}</div></div>` : h`<p class="ao-small" style="text-align:center">Tap Cindro to talk. Long-press to open the app.</p><div class="ao-btns" style="justify-content:center;margin-top:8px">${AO.btn("Long-press", ctx.act("qs.longPress"), "quiet", null, "ao-btn-sm")}</div>`}
      <div class="ao-btns" style="justify-content:center;margin-top:14px">${AO.btn("Close", ctx.close("an-qs-tile"), "")}</div></div></div>`;
  }

  function shareTarget(ctx) {
    const what = ctx.params.what || "Screenshot from Chrome", pick = ctx.state.ui.view.shareBot || "scout";
    const offline = ctx.state.conn.state !== "online";
    return h`<div class="ao-ov ao-phone"><div class="ao-scrim bottom" data-backdrop><section class="ao-sheet ao-glass-strong" aria-label="Share to Cindro"><div class="ao-sheet-head"><span class="ao-row-ic">${I("share", 20)}</span><div class="ao-grow"><h2>Share to a bot</h2><p>${what}</p></div>${raw('<button type="button" class="ao-x" aria-label="Close" ' + ctx.close("an-share-target") + ">" + I("x", 18) + "</button>")}</div>
      <div class="ao-sharebots" role="group" aria-label="Send to">${ctx.sel.bots().slice(0, 8).map((b) => raw('<button type="button" class="ao-botpick' + (b.id === pick ? " on" : "") + '" aria-pressed="' + (b.id === pick) + '" ' + ctx.act("ui.tab", { key: "shareBot", value: b.id }) + ">" + ctx.faceFor(b, 44, { label: "" }) + "<strong>" + esc(b.name) + "</strong></button>"))}</div>
      <form class="ao-stack" style="margin-top:12px" ${ctx.act("share.send", { bot: pick, what })}><label class="ao-sr" for="ao-sharenote">Add a note</label><input class="ao-input" id="ao-sharenote" name="note" placeholder="Add a note (optional)" autocomplete="off">${offline ? AO.note("You're offline. It sends when you're back.", "amber", "clock") : ""}<button type="submit" class="ao-btn ao-btn-primary ao-btn-block">${I("send", 16)}Send to ${(ctx.sel.bot(pick) || { name: "bot" }).name}</button></form></section></div></div>`;
  }

  function incomingCall(ctx) {
    const inc = ctx.state.incoming || { bot: "echo", from: "Echo", state: "ringing" }, b = bot(ctx, inc.bot);
    return h`<div class="ao-ov ao-phone"><div class="ao-call-full" style="pointer-events:auto" role="alertdialog" aria-label="${inc.from + " is calling"}"><p class="ao-cap">Cindro call</p><div style="position:relative;margin:30px 0 10px">${ctx.face(b.color, b.body, "talking", 150, { label: b.name })}<i class="ao-ring-green" style="inset:-14px"></i></div><h2 class="ao-h1" style="font-size:30px">${inc.from} is calling</h2><p class="ao-p">${inc.why || (inc.bot === "echo" ? "Dentist moved your cleaning" : "It's about a task")}</p>
      <div class="ao-callgrp" style="margin-top:auto;margin-bottom:30px">${cb("red", "Decline", ctx.act("call.decline"), "call-end")}${cb("glass", "Text back", ctx.act("call.replyText", { text: "Can't talk now, text me" }), "message")}${cb("green", "Accept", ctx.act("call.accept"), "call")}</div></div></div>`;
  }

  // ------------------------------------------------------------------ system pieces
  // A notification that repeats what an open full-screen piece already shows is not drawn on top of it.
  const DUP = { call: ["an-incoming-call", "call-screening"], consent: ["consent-prompt"], unlock: ["an-unlock-desktop"] };
  function dupOfOverlay(ctx, n) {
    if (!n) return false;
    const open = ctx.state.ui.overlays.map((o) => o.id);
    if ((DUP[n.kind] || []).some((id) => open.includes(id))) return true;
    return !!n.approval && ctx.state.ui.overlays.some((o) => (o.id === "approval-sheet" || o.id === "an-lock-approval") && o.params && o.params.id === n.approval);
  }
  const system = {
    lockScreen(ctx) {
      const s = ctx.state, d = new Date(s.clock.now);
      const notes = s.notifications.filter((n) => !n.read || n.ongoing).slice(0, 4);
      const red = (n) => (n.channel === "Needs you" || n.approval) ? { title: bot(ctx, n.bot).name + " needs your OK", text: "Unlock to see what it is" } : n;
      return h`<div class="ao-root ao-phone" style="height:100%"><div class="ao-aurora">${raw('<i style="background:#a98bff;width:300px;height:300px;left:-80px;top:80px"></i><i style="background:#3b82f6;width:260px;height:260px;right:-90px;top:360px"></i>')}</div><div class="ao-lockscreen"><div class="time">${fmt.clock(s.clock.now)}</div><div class="date">${d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</div>
        <div class="ao-notes">${notes.map((n) => { const r = red(n); return raw('<button type="button" class="ao-note-os ao-glass" ' + ctx.act("notification.open", { id: n.id }) + ">" + ctx.faceFor(bot(ctx, n.bot), 30, { label: "" }) + "<span><strong>" + esc(r.title) + "</strong><span>" + esc(r.text || "") + "</span></span></button>"); })}</div>
        <button type="button" class="ao-fp" style="margin-top:auto" aria-label="Touch to unlock" ${ctx.act("phone.unlock")}>${I("fingerprint", 40)}</button><p class="ao-small">Touch to unlock</p></div></div>`;
    },
    headsUp(ctx) {
      const n = ctx.params.note, locked = ctx.state.phone.locked;
      if (dupOfOverlay(ctx, n)) return "";
      const r = locked && (n.channel === "Needs you" || n.approval) ? { title: bot(ctx, n.bot).name + " needs your OK", text: "Unlock to see what it is" } : n;
      return h`<div class="ao-headsup ao-glass-strong"><button type="button" class="ao-note-os" data-dismiss-note ${ctx.act("notification.open", { id: n.id })}>${ctx.faceFor(bot(ctx, n.bot), 34, { label: "" })}<span><span class="ao-small">Cindro · ${n.channel}</span><strong>${r.title}</strong><span>${r.text || ""}</span></span></button>${!locked && (n.actions || []).length ? h`<div class="ao-btns">${n.actions.slice(0, 2).map((a) => raw('<button type="button" class="ao-btn ao-btn-sm" data-dismiss-note ' + ctx.act(a.act, a.arg || {}) + "><span>" + esc(a.label) + "</span></button>"))}</div>` : ""}</div>`;
    },
    osToast(ctx) { return dupOfOverlay(ctx, ctx.params.note) ? "" : noteCard(ctx, ctx.params.note, true); },
  };

  Sim.extendLook("a", {
    overlays: {
      "connection-banner": connBanner, "error-card": errorCard, "approval-sheet": approvalSheet, "stop-everything": stopSheet, "lock-gate": lockGate,
      "driving-overlay": driving, "consent-prompt": consent, "win-tray-menu": trayMenu, "win-toast": winToast, "summon-bar": summon, "popout-card": popout,
      "pair-sheet": pairSheet, "browser-signin": browserSignin, "slash-menu": slashMenu, "hire-sheet": hireSheet, "mode-chip": modeChip, "confirm-sheet": confirmSheet,
      "coach-tour": coachTour, "about-device": aboutDevice, "file-offer": fileOffer, "call-screening": screening, "an-shade": shade, "an-lock-approval": lockApproval,
      "an-fingerprint": fingerprint, "an-unlock-desktop": unlockDesktop, "an-qs-tile": qsTile, "an-share-target": shareTarget, "an-incoming-call": incomingCall,
    },
    system,
  });
})();
