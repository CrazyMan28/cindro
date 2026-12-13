// Look C · Studio: every overlay. Sheets and dialogs in the app, pieces on the Windows desktop
// (tray menu, toasts, summon bar, pop-out card, driving pill, consent), and Android system surfaces
// (shade, lock-screen approval, fingerprint, unlock, quick tile, share sheet, incoming call).
(function () {
  "use strict";
  const Sim = window.Sim, C = Sim.C, esc = Sim.esc, I = C.I;
  const lowerFirst = (t) => Sim.fmt.lowerFirst(t || "");
  const rawFace = (color, body, state, size) => Sim.face(color, body, state || "idle", size, { shadow: 0 });

  // ------------------------------------------------------------------ shared pieces
  // sheet: bottom sheet on the phone (or opts.bottom), centred dialog on Windows
  function sheet(ctx, id, inner, o) {
    o = o || {};
    const x = o.noClose ? "" : C.ibtn("x", "Close", ctx.close(id), "cs-ovx");
    const back = o.sticky ? "" : " data-backdrop";
    const fl = [o.feature, id === "hire-sheet" ? "C.team-proactive-modes-connectors" : ""].filter(Boolean).join(" ");
    const feat = fl ? " " + ctx.feature(fl) : "";
    if (ctx.isAndroid || ctx.compact || o.bottom) return '<div class="cs-ov"><div class="cs-scrim cs-scrim-b"' + back + '></div><div class="cs-ovsheet' + (o.cls ? " " + o.cls : "") + '"' + feat + '><i class="cs-grab" aria-hidden="true"></i>' + x + inner + "</div></div>";
    return '<div class="cs-ov cs-ov-c"><div class="cs-scrim"' + back + '></div><div class="cs-ovdlg' + (o.wide ? " cs-ovdlg-w" : "") + (o.cls ? " " + o.cls : "") + '"' + feat + ">" + x + inner + "</div></div>";
  }
  const kick = (t, tone) => '<span class="cs-kicker' + (tone ? " " + C.toneCls(tone) : "") + '">' + esc(t) + "</span>";
  const h2 = (t) => '<h2 class="cs-ovh">' + esc(t) + "</h2>";
  const sub = (t) => '<p class="cs-ovsub">' + t + "</p>";
  const foot = (inner) => '<div class="cs-ovfoot">' + inner + "</div>";
  const will = (items, ok) => '<ul class="cs-will' + (ok ? " ok" : "") + '">' + items.map((t) => "<li>" + I(ok ? "check" : "arrow-right", 15) + "<span>" + esc(t) + "</span></li>").join("") + "</ul>";
  const proof = (t) => '<p class="cs-proof">' + I("check-circle", 17) + esc(t) + "</p>";
  const err = (t, acts) => '<div class="cs-note cs-note-red" role="alert">' + I("alert", 16) + "<span>" + esc(t) + (acts ? '<span class="cs-acts cs-m0">' + acts + "</span>" : "") + "</span></div>";
  const spin = (t) => '<p class="cs-ovwait" role="status">' + I("spinner", 16) + esc(t) + "</p>";
  const pend = (icon, t) => '<span class="cs-pend cs-pend-big" role="status">' + I(icon, 17) + esc(t) + "</span>";
  const deskOv = (cls, inner) => '<div class="cs-deskov ' + cls + '">' + inner + "</div>";
  const countRing = (ctx, until, total, size) => { const left = Math.max(0, (until - ctx.now) / 1000); return C.ring(left / total, size || 60, 6, ctx.fmt.dur(left) + " left", "cs-ring-sm" + (left < 30 ? " cs-ring-amber" : "")).replace(/<b>\d+%<\/b>/, "<b>" + esc(ctx.fmt.dur(left)) + "</b>"); };
  const botFace = (ctx, id, size, state) => { const b = ctx.sel.bot(id) || ctx.sel.bot("cindro"); return b ? C.face(ctx, b, size, state ? { state } : null) : ""; };

  // ------------------------------------------------------------------ connection
  function connection(ctx) {
    const s = ctx.state, c = ctx.sel.connection(), d = c.details || {}, id = "connection-banner";
    if (ctx.params.kind === "identity" || c.identity) {
      const block = c.identity === "block";
      return sheet(ctx, id, kick("Connection", "red") + h2("Your server's key changed") +
        sub(block ? "Cindro stopped talking to cindro-core until you pair again, so nobody can pretend to be your server." : "Your phone still works. Check the new key words with your PC before you trust it.") +
        '<div class="cs-keyw"><div><span>Before</span><b>maple · river · lantern · seven</b></div><div class="new"><span>Now</span><b>cedar · harbor · violet · two</b></div></div>' +
        '<p class="cs-small cs-muted">If you just reinstalled Cindro Core, this is expected.</p>' +
        foot(C.btn("Pair again", ctx.act("conn.pairAgain") + " " + ctx.close(id), { kind: "white", icon: "key" }) + C.btn("Not now", ctx.close(id), { kind: "ghost" })), { feature: "X.connection-pill" });
    }
    const word = { online: "Online", connecting: "Connecting", reconnecting: "Reconnecting", unreachable: "Can't reach Core" }[c.state] || C.cap(c.state);
    const tone = c.state === "online" ? "ok" : c.state === "unreachable" ? "red" : "amber";
    let state = "";
    if (c.state === "reconnecting") state = err("Offline. Trying again in " + c.retryIn + " s. Showing what you had " + ctx.fmt.ago(s.conn.lastOnline) + ".", C.btn("Retry now", ctx.act("conn.retry"), { kind: "white", sm: true }));
    else if (c.state === "unreachable") state = err("cindro-core isn't answering after " + C.n(c.failures || 3, "try") + ".", C.btn("Find my server", ctx.act("conn.findServer") + " " + ctx.close(id), { kind: "white", sm: true }) + C.btn("Retry now", ctx.act("conn.retry"), { kind: "dark", sm: true }));
    else if (c.state === "connecting") state = spin("Connecting…");
    const extra = (c.outbox ? C.row({ lead: '<span class="cs-icbox">' + I("send", 16) + "</span>", title: C.n(c.outbox, "message") + " waiting to send", sub: "They go out as soon as you're back" }) : "") +
      (c.caughtUp ? C.row({ lead: '<span class="cs-icbox">' + I("check-circle", 16) + "</span>", title: "Caught up", sub: C.n(c.caughtUp.count, "new thing") + " arrived while you were away" }) : "");
    const demo = ctx.detailed ? C.h5("Try a state") + '<div class="cs-acts cs-m0">' + C.chip("Go offline", ctx.act("conn.offline", {}), !!s.sim.offline) + C.chip("Can't reach Core", ctx.act("conn.unreachable", {}), !!s.sim.unreachable) + C.chip("Key changed", ctx.act("conn.identity", {}), !!s.conn.identityChanged) + "</div>" : "";
    return sheet(ctx, id, '<div class="cs-ovhero"><span class="cs-bigdot ' + C.toneCls(tone) + '"><i></i></span><div>' + kick("Connection") + h2(word) + "</div></div>" + state +
      C.kv([["Server", "cindro-core " + esc(d.version || s.core.version) + " on " + esc(s.core.host)], ["Brain", esc(d.brain || s.core.brain)], ["Tool connections", C.n(d.tools != null ? d.tools : s.core.toolCount, "on")], ["App", "Cindro " + esc(d.app || s.core.appVersion)], ["Speed", esc(d.latency != null ? d.latency : s.conn.latency) + " ms"]]) + extra + demo +
      foot(C.btn("Done", ctx.close(id), { kind: "white" }) + C.btn("Updates & about", ctx.go("set-updates") + " " + ctx.close(id), { kind: "ghost" })), { feature: "X.connection-pill" });
  }

  // ------------------------------------------------------------------ error card
  function errorCard(ctx) {
    const code = ctx.params.code || "forbidden", e = (Sim.errors && Sim.errors[code]) || { title: "Something went wrong", text: "That didn't work.", fix: "Try again" };
    const gal = C.view(ctx, "cErrGal", false);
    return sheet(ctx, "error-card", '<div class="cs-ovhero" ' + ctx.feature("X3") + '><span class="cs-errbig">' + I("alert", 28) + "</span><div>" + kick("Didn't work", "red") + h2(e.title) + "</div></div>" + sub(esc(e.text)) +
      foot(C.btn(e.fix || "Try again", ctx.act("error.fix", { code }), { kind: "white" }) + C.btn("Dismiss", ctx.act("error.dismiss"), { kind: "ghost" })) +
      (ctx.detailed ? '<p class="cs-small cs-mono cs-muted">Technical: ' + esc(code) + "</p>" : "") +
      '<div class="cs-ovsep"></div>' + C.link(gal ? "Hide other errors" : "See other errors", ctx.act("ui.tab", { key: "cErrGal", value: !gal })) +
      (gal && Sim.errorOrder ? '<div class="cs-acts">' + Sim.errorOrder.map((k) => C.chip(Sim.errors[k].title, ctx.act("error.show", { code: k }), k === code)).join("") + "</div>" : ""));
  }

  // ------------------------------------------------------------------ approval sheet (amber, slide-to-allow on the phone)
  function approvalBody(ctx, a, closeId) {
    const b = ctx.sel.bot(a.bot), name = b ? b.name : "A bot";
    const done = ["approved", "denied", "withdrawn", "answered-elsewhere", "expired"].includes(a.state);
    const risk = { low: ["Low risk", "ok"], medium: ["Some risk", "amber"], high: ["High risk", "red"] }[a.risk] || ["Low risk", "ok"];
    const scopes = a.scopes && a.scopes.length > 1 && !done ? '<div class="cs-apscope">' + C.h5("How long") + C.seg(a.scopes.map((x) => [x, x]), a.scope, (v) => ctx.act("approval.scope", { id: a.id, scope: v }), "How long", "cs-seg-sm") + "</div>" : "";
    const denying = C.view(ctx, "cDenyOv", null) === a.id;
    const droid = ctx.isAndroid;
    let acts;
    if (a.state === "checking") acts = spin("Checking it with the safety reviewer…");
    else if (a.state === "pending" && denying) acts = '<form class="cs-denyf" ' + ctx.act("approval.deny", { id: a.id }) + '><label for="cs-ovdeny-' + esc(a.id) + '">Tell ' + esc(name) + ' what to change (optional)</label><textarea class="cs-in" id="cs-ovdeny-' + esc(a.id) + '" name="note" rows="2" placeholder="Like “send it tomorrow instead”"></textarea>' +
      foot(C.btn("Deny", "", { kind: "danger", type: "submit" }) + C.btn("Back", ctx.act("ui.tab", { key: "cDenyOv", value: null }), { kind: "ghost" })) + "</form>";
    else if (a.state === "pending" && droid) acts = '<button type="button" class="cs-slide" ' + ctx.hold("approval.approve", { id: a.id }, "allow") + ' aria-label="Hold to allow"><span class="cs-slide-t">Hold and slide to allow</span><span class="cs-knob">' + I("fingerprint", 24) + "</span></button>" +
      foot(C.btn("Deny…", ctx.act("ui.tab", { key: "cDenyOv", value: a.id }), { kind: "dark", wide: true }));
    else if (a.state === "pending") acts = foot(C.btn("Approve", ctx.act("approval.approve", { id: a.id }), { kind: "amber", icon: "check", lg: true }) + C.btn("Deny…", ctx.act("ui.tab", { key: "cDenyOv", value: a.id }), { kind: "dark", lg: true }) + C.link("Use recovery PIN", ctx.act("approval.usePin", { id: a.id })));
    else if (a.state === "waiting-phone") acts = foot(pend("phone", "Waiting for your phone…") + C.link("Use recovery PIN", ctx.act("approval.usePin", { id: a.id })));
    else if (a.state === "pin-entry") acts = a.lockedOut ? err(a.pinError || "Locked for 30 minutes. Use your phone.") :
      '<form class="cs-pinf" ' + ctx.act("approval.pin", { id: a.id }) + '><label for="cs-appin">Recovery PIN</label><div class="cs-pinrow"><input id="cs-appin" class="cs-in cs-codein" name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="••••••">' + C.btn("Approve", "", { kind: "amber", type: "submit" }) + "</div>" +
      (a.pinError ? '<p class="cs-t-red cs-small" role="alert">' + esc(a.pinError) + "</p>" : '<p class="cs-small cs-muted">3 tries, then a 30-minute lock. ' + (ctx.state.vault.recoveryPin ? "" : "You haven't set a PIN yet.") + "</p>") + "</form>" +
      (ctx.state.vault.recoveryPin ? "" : foot(C.btn("Set a recovery PIN", ctx.go("set-vault") + " " + ctx.close(closeId), { kind: "dark", sm: true })));
    else acts = '<div class="cs-rcpt' + (a.state === "approved" ? " ok" : "") + '" role="status">' + I(a.state === "approved" ? "check-circle" : "x-circle", 20) + "<span>" + esc(a.receipt || (a.state === "approved" ? "Approved" : "Closed")) + "</span></div>" + (a.applyError ? err(a.applyError) : "");
    // Over the lock screen nothing about the request shows until your fingerprint unlocks it.
    if (closeId === "an-lock-approval" && ctx.state.phone.locked && !done) {
      return '<div class="cs-aphead"><span class="cs-apface">' + (b ? C.face(ctx, b, 60) : "") + "</span><div>" + kick("Phone is locked") + '<h2 class="cs-ovh">' + esc(name) + " needs your OK</h2></div></div>" +
        '<p class="cs-muted">' + I("lock", 15) + " Details stay hidden until your fingerprint unlocks the phone.</p>" + acts;
    }
    return '<div class="cs-aphead"><span class="cs-apface">' + (b ? C.face(ctx, b, 60) : "") + "</span><div>" + kick(name + " needs your OK") + '<h2 class="cs-ovh">' + esc(name) + " wants to " + esc(lowerFirst(a.action)) + "</h2></div></div>" +
      (a.why ? '<p class="cs-apwhy">“' + esc(a.why) + "”</p>" : "") +
      (a.thisWill && a.thisWill.length ? C.h5("If you approve") + will(a.thisWill) : "") +
      '<div class="cs-acts cs-m0">' + C.tag(risk[0], risk[1]) + (a.rule ? C.tag(a.rule, "", "shield") : "") + (a.securityClass ? C.tag("Needs your fingerprint", "amber", "fingerprint") : "") + "</div>" +
      (ctx.detailed && a.command ? C.h5("What it will run") + C.code(a.command) : "") + scopes + acts;
  }
  function approvalSheet(ctx) {
    const a = ctx.state.approvals.find((x) => x.id === ctx.params.id);
    if (!a) return sheet(ctx, "approval-sheet", h2("Already handled") + sub("This request was answered or withdrawn.") + foot(C.btn("Close", ctx.close("approval-sheet"), { kind: "white" })));
    return sheet(ctx, "approval-sheet", approvalBody(ctx, a, "approval-sheet"), { cls: "cs-apsheet", feature: "X3" });
  }

  // ------------------------------------------------------------------ STOP
  function stopEverything(ctx) {
    const s = ctx.state, id = "stop-everything";
    if (s.stop.active) return sheet(ctx, id, '<div class="cs-stopdone">' + I("stop", 34) + "</div>" + kick("STOP", "red") + h2("Everything is stopped") +
      sub(s.stop.resuming ? "Waiting for your phone to say yes…" : "Every bot is paused. Resuming " + (ctx.isAndroid ? "asks for your fingerprint." : "is approved on your phone.")) +
      foot(s.stop.resuming ? pend("phone", "Waiting for your phone…") : C.btn("Resume", ctx.act("stop.resume"), { kind: "white", icon: "play", lg: true }) + C.btn("Keep it stopped", ctx.close(id), { kind: "ghost" })), { cls: "cs-stopsheet" });
    const running = s.jobs.filter((j) => ["running", "starting", "needs-ok", "needs-input"].includes(j.state)).length;
    const routines = s.routines.filter((r) => r.on).length, oks = ctx.sel.needsYou().filter((x) => x.kind === "approval").length;
    return sheet(ctx, id, kick("Emergency stop", "red") + h2("Stop everything?") + C.h5("This will") + will(["Stop " + C.n(running, "task"), "Pause " + C.n(routines, "routine"), "Deny " + C.n(oks, "pending OK"), "End any call and give back your screen"]) +
      '<div class="cs-bigstopw"><button type="button" class="cs-bigstop" ' + ctx.hold("stop.all", null, "stop everything") + ' aria-label="Hold to stop everything">' + I("stop", 34) + "<span>Hold</span></button>" +
      '<p class="cs-small cs-muted">Hold for a moment. Let go to cancel. Never asks for a fingerprint.</p></div>', { cls: "cs-stopsheet" });
  }

  // ------------------------------------------------------------------ lock gate (Windows)
  function lockGate(ctx) {
    const l = ctx.state.lock;
    let body;
    if (l.state === "waiting-for-phone") body = '<div class="cs-lockwait">' + countRing(ctx, l.expiresAt, 60, 76) + '<div><b>Check your phone</b><p class="cs-small cs-muted">Approve “Unlock Cindro on WORK-PC” with your fingerprint.</p>' + C.link("Get a new request", ctx.act("lock.newRequest")) + "</div></div>";
    else if (l.state === "denied") body = err("Your phone said no.", C.btn("Ask again", ctx.act("lock.newRequest"), { kind: "white", sm: true }));
    else if (l.state === "unlocked") body = proof("Unlocked by your phone");
    else body = C.btn("Unlock with your phone", ctx.act("lock.withPhone"), { kind: "white", icon: "phone", lg: true, wide: true });
    const pin = l.state === "unlocked" ? "" : '<form class="cs-pinf" ' + ctx.act("lock.pin") + '><label for="cs-lockpin">Or use your recovery PIN</label><div class="cs-pinrow"><input id="cs-lockpin" class="cs-in" name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="••••••">' + C.btn("Unlock", "", { kind: "dark", type: "submit" }) + "</div>" +
      (l.state === "wrong-pin" ? '<p class="cs-t-red cs-small" role="alert">Wrong PIN · ' + C.n(Math.max(0, 3 - l.tries), "try") + " left</p>" : "") + "</form>" +
      '<form class="cs-pinf" ' + ctx.act("lock.password") + '><label for="cs-lockpw">Or your Windows password</label><div class="cs-pinrow"><input id="cs-lockpw" class="cs-in" name="password" type="password" autocomplete="off" placeholder="Password">' + C.btn("Unlock", "", { kind: "dark", type: "submit" }) + '</div><p class="cs-small cs-muted">Goes straight to Windows. Never shown in a chat.</p></form>';
    return '<div class="cs-ov cs-ov-c cs-lockgate"><div class="cs-lockcard">' + rawFace("#f4f4f5", "blob", l.state === "unlocked" ? "happy" : "sleeping", 96) + '<h2 class="cs-ovh">Cindro is locked</h2><p class="cs-muted">Someone needs your OK to use Cindro on this PC.</p>' + body + pin + "</div></div>";
  }

  // ------------------------------------------------------------------ desktop pieces
  const CURSOR = [[520, 300], [610, 340], [700, 330], [640, 420], [560, 380]];
  function driving(ctx) {
    const d = ctx.state.driving, b = ctx.sel.bot(d.bot) || ctx.sel.bot("pilot");
    if (!d.active) return deskOv("cs-dk-top", '<div class="cs-drivepill off">' + I("check-circle", 17) + "<span>" + esc(b.name) + " stopped using your computer</span>" + C.ibtn("x", "Close", ctx.close("driving-overlay"), "cs-ib-sm") + "</div>");
    const i = Math.floor(ctx.now / 1400) % CURSOR.length, p = CURSOR[i];
    return deskOv("cs-dk-top cs-dk-drive", '<div class="cs-driveglow" style="--c:' + esc(b.color) + '" aria-hidden="true"></div><div class="cs-drivepill" role="status" ' + C.toneAttr(b) + " " + ctx.feature("N.takeover-driving-overlay", "N.driving-demo") + ">" + C.face(ctx, b, 30) + "<span><b>" + esc(b.name) + "</b> is using your computer · Esc to stop</span>" +
      C.btn("Stop", ctx.act("driving.stop"), { kind: "stop", sm: true, icon: "stop" }) + C.btn("Open chat", ctx.act("start.open") + " " + ctx.go("chat-coworker", { bot: b.id }), { kind: "glass", sm: true }) + "</div>" +
      '<div class="cs-botcursor" style="left:' + p[0] + "px;top:" + p[1] + "px;--c:" + esc(b.color) + '" aria-hidden="true">' + I("cursor", 28) + "<span>" + esc(b.name) + '</span><i class="cs-ripple" data-key="rp-' + i + '"></i></div>');
  }
  function consent(ctx) {
    const a = ctx.state.approvals.find((x) => x.id === (ctx.params.id || "a-screen")), b = ctx.sel.bot(a ? a.bot : "pilot");
    let acts;
    if (!a || a.state === "pending" || a.state === "checking") acts = foot(C.btn("Allow once", ctx.act("consent.allow", {}), { kind: "amber" }) + C.btn("Always for Notepad", ctx.act("consent.allow", { remember: true }), { kind: "dark" }) + C.btn("Deny", ctx.act("consent.deny"), { kind: "ghost" }));
    else acts = '<div class="cs-rcpt' + (a.state === "approved" ? " ok" : "") + '">' + I(a.state === "approved" ? "check-circle" : "x-circle", 18) + "<span>" + esc(a.state === "approved" ? "Allowed" : a.state === "expired" ? "Asked too long ago" : "Denied") + "</span></div>";
    return deskOv("cs-dk-center", '<div class="cs-consent" role="alertdialog" aria-label="Allow your real screen?"><div class="cs-aphead"><span class="cs-apface">' + C.face(ctx, b, 52) + "</span><div>" + kick("On this PC", "amber") + '<h2 class="cs-ovh">' + esc(b.name) + " wants to use your real screen</h2></div></div>" +
      '<p class="cs-muted">To type your shopping list in Notepad. You can stop it any time with Esc.</p>' + acts + "</div>");
  }
  function trayMenu(ctx) {
    const s = ctx.state, need = ctx.sel.needsYou().length;
    const top = ctx.sel.bots().map((b) => ({ b, a: ctx.sel.activity(b.id) })).find((x) => x.a.tone === "amber" || x.a.tone === "live") || { b: ctx.sel.bot("cindro"), a: ctx.sel.activity("cindro") };
    const item = (icon, label, attrs) => '<button type="button" role="menuitem" class="cs-mi" ' + attrs + ">" + I(icon, 17) + "<span>" + esc(label) + "</span></button>";
    const docked = s.win.mode === "docked";
    return deskOv("cs-dk-tray", '<div class="cs-traymenu" role="menu" aria-label="Cindro tray menu"><div class="cs-traytip" ' + C.toneAttr(top.b) + ">" + C.face(ctx, top.b, 34) + "<span><b>" + esc(top.b.name) + "</b>" + esc(top.a.text) + "</span>" + (need ? '<i class="cs-amberdot" aria-label="' + need + ' need you"></i>' : "") + "</div>" +
      item("app-window", "Open Cindro", ctx.act("start.open")) + item("message", "New chat", ctx.act("start.open") + " " + ctx.go("chat", { bot: "cindro" })) + item("mic", "Talk to Cindro", ctx.act("summon.listen") + " " + ctx.close("win-tray-menu")) +
      item(docked ? "window" : "dock-right", docked ? "Float the window" : "Dock to the side", ctx.act("win.dock", {}) + " " + ctx.close("win-tray-menu")) + item("lock", "Lock Cindro", ctx.act("lock.desktop", { on: true }) + " " + ctx.close("win-tray-menu")) +
      '<button type="button" role="menuitem" class="cs-mi cs-mi-stop" ' + ctx.hold("stop.all", null, "stop everything") + ">" + I("stop", 17) + "<span>Hold to STOP everything</span></button>" +
      item("x", "Quit to tray", ctx.act("win.close") + " " + ctx.close("win-tray-menu")) + "</div>");
  }
  function winToast(ctx) {
    const s = ctx.state;
    if (ctx.params.note) {
      const n = ctx.params.note, b = ctx.sel.bot(n.bot) || ctx.sel.bot("cindro"), acts = (n.actions || []).slice(0, 2);
      return deskOv("cs-dk-toast", '<div class="cs-wtoast" ' + C.toneAttr(b) + '><div class="cs-wtoast-h"><i class="cs-logo-mini" aria-hidden="true"></i>Cindro · ' + esc(n.channel || "Updates") + "<span class=\"cs-grow\"></span>" + C.ibtn("x", "Dismiss", ctx.close("win-toast"), "cs-ib-sm") + "</div>" +
        '<button type="button" class="cs-wtoast-m" ' + ctx.act("notification.open", { id: n.id }) + ">" + C.face(ctx, b, 44) + "<span><strong>" + esc(n.title) + "</strong><span>" + esc(n.text || "") + "</span></span></button>" +
        (acts.length ? '<div class="cs-acts cs-m0">' + acts.map((a, i) => C.btn(a.label, ctx.act(a.act, Object.assign({ id: n.id }, a.arg || {})), { kind: i ? "glass" : "white", sm: true })).join("") + "</div>" : "") + "</div>");
    }
    const notes = s.notifications.slice(0, 7);
    return deskOv("cs-dk-center-r", '<div class="cs-ncenter" role="dialog" aria-label="Notifications"><div class="cs-ncenter-h"><h2>Notifications</h2>' + C.tag(String(notes.length), "") + '<span class="cs-grow"></span>' + C.ibtn("x", "Close", ctx.close("win-toast"), "cs-ib-sm") + "</div>" +
      (notes.length ? notes.map((n) => '<div class="cs-cnote" data-key="cn-' + esc(n.id) + '"><button type="button" class="cs-cnote-m" ' + ctx.act("notification.open", { id: n.id }) + " " + ctx.close("win-toast") + ">" + botFace(ctx, n.bot, 36) + "<span><small>" + esc(n.channel) + " · " + esc(ctx.fmt.ago(n.at)) + "</small><strong>" + esc(n.title) + "</strong><span>" + esc(n.text || "") + "</span></span></button>" +
        C.ibtn("x", "Dismiss", ctx.act("notification.dismiss", { id: n.id }), "cs-ib-sm") + "</div>").join("") + '<div class="cs-acts">' + C.btn("Clear all", ctx.act("notification.clear"), { kind: "ghost", sm: true }) + "</div>" : C.empty("bell", "All quiet", "Nothing new from your bots.", "")) + "</div>");
  }
  // QA: the engine can start driving (consent to the real screen, the demo cursor) without opening
  // the driving-overlay. Draw the same pill and glow inside the window then, so it is never invisible.
  C.drivingAmbient = function (ctx) {
    const s = ctx.state;
    if (!ctx.isWindows || !s.driving.active || s.ui.overlays.some((o) => o.id === "driving-overlay")) return "";
    return '<div class="cs-drive-amb" data-key="cs-drive-amb">' + driving(ctx) + "</div>";
  };
  function summon(ctx) {
    const sm = ctx.state.summon, b = ctx.sel.bot(sm.bot) || ctx.sel.bot("cindro");
    const listening = sm.state === "listening", sent = sm.state === "sent";
    return deskOv("cs-dk-summon", '<div class="cs-summon' + (listening ? " listening" : "") + '" role="dialog" aria-label="Ask Cindro" ' + C.toneAttr(b) + " " + ctx.feature("N.global-hotkey") + ">" +
      '<form class="cs-summon-in" ' + ctx.act("summon.send", {}) + ">" + C.face(ctx, b, 44) + '<label class="cs-sr" for="cs-summon-in">Ask ' + esc(b.name) + '</label><input id="cs-summon-in" name="text" autocomplete="off" value="' + esc(sm.text) + '" placeholder="' + (listening ? "Listening…" : sent ? "Sent" : "Ask " + esc(b.name) + " anything…") + '" ' + ctx.input("summon.input") + ">" +
      (listening ? C.wave(8) : C.ibtn("mic", "Talk", ctx.act("summon.listen"), "cs-ib-glass")) + '<button type="submit" class="cs-send cs-send-round" aria-label="Send">' + I(sent ? "check" : "arrow-up", 18) + "</button></form>" +
      '<div class="cs-summon-f"><div class="cs-acts cs-m0">' + ctx.sel.bots().slice(0, 6).map((x) => '<button type="button" class="cs-chip cs-chip-face" aria-pressed="' + (x.id === b.id) + '" ' + ctx.act("summon.bot", { bot: x.id }) + ">" + C.face(ctx, x, 22) + esc(x.name) + "</button>").join("") + "</div>" +
      '<span class="cs-small"><kbd>' + esc(sm.shortcut) + "</kbd> " + C.link("Change", ctx.act("summon.shortcut")) + " · " + C.link("Esc to close", ctx.act("summon.close")) + "</span></div></div>");
  }
  function popout(ctx) {
    const c = ctx.sel.liveCard(ctx.params.id || "lc-bh") || ctx.state.liveCards[0];
    if (!c) return deskOv("cs-dk-pop", '<div class="cs-popout">' + C.empty("layers", "Card removed", "", "") + "</div>");
    const b = ctx.sel.bot(c.bot), stale = ctx.now - c.updatedAt > 30 * 60000;
    return deskOv("cs-dk-pop", '<div class="cs-popout" role="dialog" aria-label="' + esc(c.title) + '" ' + C.toneAttr(b) + '><div class="cs-popbar">' + I("pin", 14) + "<span>On top</span><span class=\"cs-grow\"></span>" +
      C.ibtn("message", "Open the chat", ctx.act("start.open") + " " + ctx.go("chat", { bot: c.bot }), "cs-ib-sm") + C.ibtn("x", "Close", ctx.act("liveCard.closePopout", { id: c.id }), "cs-ib-sm") + "</div>" +
      '<div class="cs-popbody">' + C.face(ctx, b, 40) + "<div><small>" + esc(c.title) + '</small><b class="cs-popval">' + esc(c.value) + "</b><small>" + esc(c.sub || "") + "</small></div></div>" +
      '<div class="cs-popfoot">' + (stale ? C.tag("Not updated for a while", "amber", "clock") : "Updated " + esc(ctx.fmt.ago(c.updatedAt))) + "</div></div>");
  }

  // ------------------------------------------------------------------ pairing and sign-in
  function pairSheet(ctx) {
    const pr = ctx.state.pair || { kind: ctx.params.kind || "phone", code: "482 913", expiresAt: ctx.now + 300000, state: "waiting", mirror: [] };
    const left = (pr.expiresAt - ctx.now) / 1000, expired = left <= 0 && pr.state !== "paired";
    const tabs = C.seg([["phone", "Phone", "phone"], ["computer", "Computer", "laptop"], ["browser", "Browser", "globe"]], pr.kind, (k) => ctx.act("pair.kind", { kind: k }), "What to pair");
    let body;
    if (pr.state === "paired") body = proof(pr.kind === "phone" ? "Pixel 8 joined. Finishing its setup…" : pr.kind === "computer" ? "studio-mac joined" : "Chrome is connected") +
      (pr.kind === "phone" ? '<ul class="cs-schecks">' + ["Notifications", "Stay connected", "Fingerprint approvals", "Recovery PIN", "What bots may use"].map((t, i) => '<li class="' + ((pr.mirror || []).includes(t) ? "ok" : "run") + '" data-key="pm-' + i + '"><span class="cs-sck">' + I((pr.mirror || []).includes(t) ? "check" : "spinner", 14) + "</span><span>" + esc(t) + "</span></li>").join("") + "</ul>" : "") +
      foot(C.btn("Done", ctx.act("pair.close"), { kind: "white" }));
    else if (pr.kind === "browser") body = '<ol class="cs-psteps"><li><b>Open the extensions page</b>' + C.btn("Copy the address", ctx.act("pair.openExtensions"), { kind: "dark", sm: true, icon: "copy" }) + "</li>" +
      "<li><b>Turn on Developer mode, then Load unpacked</b>" + C.btn("Open the extension folder", ctx.act("pair.openFolder"), { kind: "dark", sm: true, icon: "folder" }) + "</li>" +
      '<li><b>Paste this code in the extension</b><span class="cs-codebig">' + esc(pr.code) + "</span>" + '<button type="button" class="cs-btn cs-btn-white cs-btn-sm" ' + ctx.copy(pr.code) + " " + ctx.act("pair.copyCode") + ">" + I("copy", 15) + "<span>Copy code</span></button></li></ol>" +
      '<p class="cs-small">' + C.link("Pretend Chrome connected", ctx.act("pair.simulateJoin")) + "</p>";
    else body = '<div class="cs-pairgrid"><div class="cs-pairqr' + (expired ? " expired" : "") + '"><div class="cs-qr" role="img" aria-label="Pairing QR code">' + C.qrArt() + "</div>" + (expired ? '<div class="cs-qrover">' + C.btn("Get a new code", ctx.act("pair.newCode"), { kind: "white", sm: true }) + "</div>" : "") + "</div>" +
      "<div><p>" + (pr.kind === "phone" ? "Open Cindro on your phone and scan this. Or type the code." : "On the other computer, open Cindro and choose “Join a Core”. Type this code.") + "</p>" +
      '<div class="cs-codeline"><span class="cs-codebig">' + esc(pr.code) + "</span>" + countRing(ctx, pr.expiresAt, 300, 60) + "</div>" +
      '<div class="cs-acts">' + '<button type="button" class="cs-btn cs-btn-dark cs-btn-sm" ' + ctx.copy(pr.code) + " " + ctx.act("pair.copyCode") + ">" + I("copy", 15) + "<span>Copy code</span></button>" + C.btn("Get a new code", ctx.act("pair.newCode"), { kind: "ghost", sm: true, icon: "refresh" }) + "</div>" +
      '<p class="cs-small">' + C.link(pr.kind === "phone" ? "Pretend the phone scanned it" : "Pretend it joined", ctx.act("pair.simulateJoin")) + "</p></div></div>";
    return sheet(ctx, "pair-sheet", kick("Add a device") + h2("Pair a " + pr.kind) + tabs + '<div class="cs-ovbody">' + body + "</div>", { wide: true });
  }
  function browserSignin(ctx) {
    const bs = ctx.state.browserSignin || { service: "Google", state: "waiting", expiresAt: ctx.now + 300000 };
    const acc = ctx.state.accounts.find((a) => a.id === bs.id);
    const host = { Google: "accounts.google.com", GitHub: "github.com/login/oauth", Canvas: "canvas.instructure.com/login", Claude: "claude.ai/oauth", ChatGPT: "auth.openai.com" }[bs.service] || "sign-in.example";
    const parts = acc && acc.parts ? acc.parts : ["Your profile"];
    let page;
    if (bs.state === "waiting") page = '<div class="cs-fbpage"><b class="cs-fbh">Cindro wants to use your ' + esc(bs.service) + ' account</b><p class="cs-small">sam.k@gmail.com</p>' + will(parts.map((p) => p + " · read" + (p === "Gmail" ? ", writing asks first" : "")), true) +
      '<div class="cs-acts">' + C.btn("Allow", ctx.act("browser.approve"), { kind: "accent" }) + C.btn("Cancel", ctx.act("browser.cancel"), { kind: "line" }) + "</div></div>";
    else if (bs.state === "connected") page = '<div class="cs-fbpage">' + proof("Connected. You can close this tab.") + "</div>";
    else page = '<div class="cs-fbpage"><p class="cs-small">This tab was closed.</p></div>';
    const card = bs.state === "waiting" ? '<div class="cs-waitcard">' + botFace(ctx, "cindro", 36) + "<div><b>Waiting for " + esc(bs.service) + '…</b><span class="cs-small cs-muted">Finish in your browser · closes in ' + esc(ctx.fmt.left(bs.expiresAt)) + "</span></div>" + I("spinner", 18) + "</div>" :
      bs.state === "connected" ? proof("Connected · 3 events today") : err(bs.state === "cancelled" ? "You cancelled the sign-in." : "It took too long, so I stopped waiting.", C.btn("Try again", ctx.act("browser.retry"), { kind: "white", sm: true }));
    return sheet(ctx, "browser-signin", kick("Sign in") + h2(bs.service + " in your browser") +
      '<div class="cs-fakebrowser"><div class="cs-fbbar"><i></i><i></i><i></i><span class="cs-mono">' + I("lock", 12) + " " + esc(host) + "</span></div>" + page + "</div>" + card +
      foot(C.btn(bs.state === "connected" ? "Done" : "Close", ctx.close("browser-signin"), { kind: bs.state === "connected" ? "white" : "ghost" })), { wide: true });
  }

  // ------------------------------------------------------------------ slash menu, hire
  function slashMenu(ctx) {
    const bot = ctx.params.bot || "cindro", filter = ctx.params.filter || "";
    const groups = Sim.slashItems ? Sim.slashItems(filter) : [];
    const inner = '<div class="cs-slash" role="listbox" aria-label="Commands"><div class="cs-slash-h"><span class="cs-mono">/' + esc(filter) + "</span><span class=\"cs-grow\"></span>" + C.ibtn("x", "Close", ctx.close("slash-menu"), "cs-ib-sm") + "</div>" +
      (groups.length ? groups.map((g) => C.h5(g.name) + g.items.slice(0, 6).map((it) => '<button type="button" role="option" class="cs-slash-it" ' + ctx.act("chat.slashPick", { bot, item: it.item }) + ">" +
        (it.bot ? botFace(ctx, it.bot, 26) : '<span class="cs-icbox cs-icbox-sm">' + I(g.name === "Skills" ? "wand" : g.name === "Brains" ? "brain" : "terminal", 15) + "</span>") + '<span class="cs-mono">' + esc(it.label) + '</span><span class="cs-small cs-muted cs-ellip">' + esc(it.about || "") + "</span></button>").join("")).join("") :
        '<p class="cs-small cs-muted cs-pad">Nothing starts with /' + esc(filter) + ". Keep typing to send it as a message.</p>") + "</div>";
    return '<div class="cs-ov cs-slashpos' + (ctx.isAndroid || ctx.compact ? " cs-slashpos-p" : "") + '"><div class="cs-scrim cs-scrim-clear" data-backdrop></div>' + inner + "</div>";
  }
  function hireSheet(ctx) {
    const h = ctx.state.hire, id = "hire-sheet";
    if (!h) return sheet(ctx, id, h2("Hire a bot") + sub("Cindro suggests new bots when it sees work piling up.") + foot(C.btn("Suggest one", ctx.act("hire.open", {}), { kind: "white" })));
    const d = h.draft;
    if (h.state === "born") return sheet(ctx, id, '<div class="cs-bornbig"><div class="cs-burst" aria-hidden="true">' + [0, 1, 2, 3, 4, 5, 6, 7].map((k) => '<i style="--k:' + k + ";--c:" + esc(d.color) + '"></i>').join("") + "</div>" + rawFace(d.color, d.body, "happy", 120) + "</div>" +
      '<div class="cs-center-t">' + h2("Say hi to " + d.name) + sub(esc(d.name) + " will look after your " + esc(lowerFirst(d.role)) + ". It starts at Watch only.") + "</div>" +
      foot(C.btn("Open " + d.name + "'s chat", ctx.go("chat", { bot: h.bot }) + " " + ctx.close(id), { kind: "white", icon: "message", wide: true })), { cls: "cs-hireborn" });
    const ed = (f, v) => ctx.act("hire.edit", { field: f, value: v });
    const waiting = h.state === "waiting-for-fingerprint";
    return sheet(ctx, id, '<div class="cs-hiresh"><div class="cs-hire-prev" style="' + C.tone(d.color).style + '">' + rawFace(d.color, d.body, "idle", 104) + "<b>" + esc(d.name) + '</b><p class="cs-small">' + esc(h.why || "Cindro thinks this would help.") + "</p></div>" +
      '<div class="cs-hire-form">' + kick("A new bot") +
      C.field("cs-hire-name", "Name", '<input class="cs-in" id="cs-hire-name" maxlength="20" value="' + esc(d.name) + '" ' + ctx.input("hire.edit", { field: "name" }) + ">") +
      C.field("cs-hire-role", "Looks after", '<input class="cs-in" id="cs-hire-role" maxlength="40" value="' + esc(d.role) + '" ' + ctx.input("hire.edit", { field: "role" }) + ">") +
      C.h5("Body") + '<div class="cs-bodies" role="group" aria-label="Body">' + (Sim.face.bodies || []).slice(0, 8).map((x) => '<button type="button" aria-pressed="' + (d.body === x) + '" aria-label="' + esc(x) + '" ' + ed("body", x) + ">" + Sim.face(d.color, x, "idle", 34, { shadow: 0, still: true }) + "</button>").join("") + "</div>" +
      C.h5("Colour") + '<div class="cs-swatches" role="group" aria-label="Colour">' + (C.PALETTE || ["#a855f7", "#ff9f1c", "#3b82f6", "#ec4899", "#14b8a6", "#22c55e", "#ef4444"]).slice(0, 8).map((c) => '<button type="button" class="cs-swatch" style="--c:' + c + '" aria-label="Colour ' + c + '" aria-pressed="' + (d.color === c) + '" ' + ed("color", c) + "></button>").join("") + "</div>" +
      C.h5("Brain") + C.seg([["ChatGPT · GPT-5 mini", "GPT-5 mini"], ["Claude · Sonnet", "Sonnet"], ["Local · llama3.1", "Local"]], d.brain, (v) => ed("brain", v), "Brain", "cs-seg-sm") +
      C.h5("It may use") + will(["Gmail · read only", "Drive · its own folder", "Asks before paying anything"], true) +
      (waiting ? pend("fingerprint", "Waiting for your fingerprint…") : foot(C.btn("Hire " + d.name, ctx.act("hire.confirm"), { kind: "white", icon: ctx.isAndroid ? "fingerprint" : "check" }) + C.btn("Not now", ctx.act("hire.dismiss"), { kind: "ghost" }))) +
      "</div></div>", { wide: true });
  }

  // ------------------------------------------------------------------ mode, confirm, tour, about, file offer, screening
  function modeChip(ctx) {
    const s = ctx.state, m = ctx.sel.mode();
    const inner = kick("Mode") + '<p class="cs-modebig">' + I("flag", 22) + (m.name === "Free" ? "No mode · free" : esc(m.name) + (m.until ? " until " + esc(ctx.fmt.time(m.until)) : "")) + "</p>" +
      '<p class="cs-small cs-muted">' + esc(m.reason || "") + (m.next ? " · then " + esc(m.next) : "") + "</p>" +
      (m.name !== "Free" ? '<p class="cs-note">' + I("hourglass", 14) + C.n(s.modes.waited, "thing") + " waiting for you until it ends</p>" : "") +
      C.h5("Switch for an hour") + '<div class="cs-acts cs-m0">' + s.modes.list.map((x) => C.chip(x.name, ctx.act("mode.switch", { id: x.id, minutes: 60 }), m.name === x.name)).join("") + "</div>" +
      foot((m.override ? C.btn("Back to my schedule", ctx.act("mode.clearOverride"), { kind: "dark", sm: true }) : "") + (m.name !== "Free" ? C.btn("End now", ctx.act("mode.end"), { kind: "white", sm: true }) : "") + C.btn("Modes settings", ctx.go("set-modes") + " " + ctx.close("mode-chip"), { kind: "ghost", sm: true }));
    if (ctx.isAndroid || ctx.compact) return sheet(ctx, "mode-chip", inner);
    return '<div class="cs-ov cs-poppos"><div class="cs-scrim cs-scrim-clear" data-backdrop></div><div class="cs-pop" role="dialog" aria-label="Mode">' + inner + "</div></div>";
  }
  function confirmSheet(ctx) {
    const c = ctx.state.confirm, id = "confirm-sheet";
    if (!c) return sheet(ctx, id, h2("Done") + foot(C.btn("Close", ctx.close(id), { kind: "white" })));
    let acts;
    if (c.state === "working") acts = spin("Working on it…");
    else if (c.state === "done") acts = proof("Done");
    else if (c.state === "failed") acts = err(c.failText || "That didn't work. Nothing was changed.", C.btn("Close", ctx.act("confirm.no"), { kind: "dark", sm: true }));
    else acts = foot(C.btn(c.confirm, ctx.act("confirm.yes"), { kind: c.danger === false ? "white" : "danger" }) + C.btn("Cancel", ctx.act("confirm.no"), { kind: "ghost" }));
    return sheet(ctx, id, kick("Check first", c.danger === false ? "" : "amber") + h2(c.title) + (c.text ? sub(esc(c.text)) : "") + (c.thisWill && c.thisWill.length ? C.h5("This will") + will(c.thisWill) : "") + acts, { sticky: c.state === "working" });
  }
  function coachTour(ctx) {
    const t = ctx.state.tour, TOUR = Sim.TOUR || [{ title: "Welcome", text: "" }], step = t ? t.step : +(ctx.params.step || 0), st = TOUR[step] || TOUR[0];
    const dots = '<div class="cs-tdots" aria-hidden="true">' + TOUR.map((x, i) => '<i class="' + (i <= step ? "on" : "") + '"></i>').join("") + "</div>";
    return '<div class="cs-ov cs-tour cs-tour-' + esc(st.target || "home") + '"><div class="cs-scrim cs-scrim-tour"></div><div class="cs-tourcard" role="dialog" aria-label="Tour">' +
      '<span class="cs-tourface">' + botFace(ctx, "cindro", 44, "talking") + "</span>" + kick("Tour · " + (step + 1) + " of " + TOUR.length) + h2(st.title) + "<p>" + esc(st.text) + "</p>" +
      '<div class="cs-ovfoot">' + dots + '<span class="cs-grow"></span>' + C.btn("Skip", ctx.act("tour.skip"), { kind: "ghost", sm: true }) + C.btn(step >= TOUR.length - 1 ? "Finish" : "Next", ctx.act("tour.next"), { kind: "white", sm: true }) + "</div></div></div>";
  }
  function aboutDevice(ctx) {
    const remote = !!ctx.state.conn.client && ctx.isWindows;
    return sheet(ctx, "about-device", kick("About this device") + h2("Some things live on your PC") +
      sub("Some settings only work on the PC that runs Cindro Core: hooks, updates, unlock approvals, Remote machines and webhooks. That keeps them safe if a phone is lost.") +
      C.kv([["Paired as", ctx.isAndroid ? "Phone · Pixel 8" : remote ? "Remote PC · " + esc(ctx.state.conn.client.server) : "This PC · WORK-PC (Core runs here)"], ["Server words", "<b>maple · river · lantern · seven</b>"]]) +
      '<p class="cs-small cs-muted">Check the server words match on your PC. If they ever change, Cindro tells you.</p>' +
      foot(C.btn("Got it", ctx.close("about-device"), { kind: "white" }) + (ctx.isAndroid || remote ? C.btn("How to open it on the PC", ctx.act("ui.toast", { text: "On WORK-PC: open Cindro, then Settings" }), { kind: "ghost" }) : "")));
  }
  function fileOffer(ctx) {
    const f = ctx.state.fileOffer, id = "file-offer";
    if (!f) return sheet(ctx, id, h2("No file waiting") + foot(C.btn("Close", ctx.close(id), { kind: "white" })));
    const b = ctx.sel.bot(f.bot);
    let acts;
    if (f.state === "too-big") acts = err("It's too big for the phone (over 25 MB). It's saved on your PC instead.", C.btn("OK", ctx.act("file.offerAction", { v: "dismiss" }), { kind: "dark", sm: true }));
    else if (f.state === "offered") acts = foot(C.btn("Open", ctx.act("file.offerAction", { v: "open" }), { kind: "white", icon: "external" }) + C.btn("Save", ctx.act("file.offerAction", { v: "save" }), { kind: "dark", icon: "download" }) + C.btn("Share", ctx.act("file.offerAction", { v: "share" }), { kind: "dark", icon: "share" }) + C.btn("Not now", ctx.act("file.offerAction", { v: "dismiss" }), { kind: "ghost" }));
    else acts = proof({ saved: "Saved to Downloads", shared: "Shared", opened: "Opened" }[f.state] || "Done");
    return sheet(ctx, id, '<div class="cs-aphead"><span class="cs-apface">' + (b ? C.face(ctx, b, 52) : "") + "</span><div>" + kick((b ? b.name : "A bot") + " sent you a file") + h2(f.name) + "</div></div>" +
      '<div class="cs-filechip">' + I("file", 24) + "<span><b>" + esc(f.name) + '</b><span class="cs-small cs-muted">' + esc(f.size) + "</span></span></div>" + acts);
  }
  function screening(ctx) {
    const sc = ctx.state.screening, id = "call-screening";
    if (!sc) return sheet(ctx, id, h2("No call") + foot(C.btn("Close", ctx.close(id), { kind: "white" })));
    const b = ctx.sel.bot(sc.bot);
    const acts = sc.state === "screening" ? foot(C.btn("Take over", ctx.act("screen.takeOver"), { kind: "ok", icon: "call" }) + C.btn("End", ctx.act("screen.end"), { kind: "dark", icon: "call-end" }) + C.btn("Block", ctx.act("screen.block"), { kind: "danger", icon: "x-circle" })) :
      sc.state === "you-took-over" ? foot(pend("headphones", "You're on the call") + C.btn("Hang up", ctx.act("screen.end"), { kind: "danger", icon: "call-end" })) : proof("Call ended");
    return sheet(ctx, id, '<div class="cs-aphead"><span class="cs-apface">' + C.face(ctx, b, 56) + "</span><div>" + kick(sc.state === "ended" ? "Screened" : "Live · " + ctx.fmt.dur((ctx.now - sc.startedAt) / 1000), sc.state === "ended" ? "" : "live") + h2(b.name + " is screening " + sc.from.replace(/^Unknown /, "")) + "</div></div>" +
      (sc.state === "screening" ? C.wave(24) : "") + '<div class="cs-tscript" data-autoscroll="screen">' + sc.transcript.map((t, i) => '<p data-key="st-' + i + '"><b>' + esc(t.who) + "</b> " + esc(t.text) + "</p>").join("") + "</div>" + acts);
  }

  // ------------------------------------------------------------------ Android system surfaces
  function shade(ctx) {
    const s = ctx.state, groups = {};
    s.notifications.forEach((n) => { (groups[n.channel] = groups[n.channel] || []).push(n); });
    const tiles = [["Wi-Fi", "wifi", true, ""], ["Bluetooth", "bluetooth", true, ""], ["Torch", "flashlight", false, ""], ["Talk to Cindro", "mic", true, ctx.act("qs.tap")]];
    const note = (n) => { const r = C.redact(ctx, n); const has = (l) => (n.actions || []).slice(0, 2).some((a) => a.label === l);
      return '<div class="cs-snote2' + (n.ongoing ? " ongoing" : "") + '" data-key="sn-' + esc(n.id) + '"><button type="button" class="cs-cnote-m" ' + ctx.act("notification.open", { id: n.id }) + ">" + botFace(ctx, n.bot, 38) +
        "<span><small>Cindro · " + esc(ctx.fmt.ago(n.at)) + "</small><strong>" + esc(r.title) + "</strong><span>" + esc(r.text || "") + "</span></span></button>" +
        '<div class="cs-acts cs-m0">' + (n.actions || []).slice(0, 2).map((a, i) => C.btn(a.label, ctx.act(a.act, Object.assign({ id: n.id }, a.arg || {})), { kind: i ? "dark" : "white", sm: true })).join("") +
        (n.ongoing ? "" : (has("Later") ? "" : C.btn("Later", ctx.act("notification.later", { id: n.id }), { kind: "ghost", sm: true })) + (has("Not important") ? "" : C.btn("Not important", ctx.act("notification.notImportant", { id: n.id }), { kind: "ghost", sm: true }))) + "</div></div>"; };
    const connected = s.conn.state === "online";
    return '<div class="cs-shade" ' + ctx.feature("C.fcm-push", "C.bg-connection-service", "C.routed-notifications", "C.lockscreen-approval") + '><div class="cs-shade-top"><span class="cs-shade-time">' + esc(ctx.fmt.clock(s.clock.now)) + '</span><span class="cs-small cs-muted">' + esc(ctx.fmt.longDay ? ctx.fmt.longDay(s.clock.now) : "") + '</span><span class="cs-grow"></span>' + C.ibtn("chevron-up", "Close", ctx.act("shade.close"), "", 20) + "</div>" +
      '<div class="cs-qtiles">' + tiles.map((t) => '<button type="button" class="cs-qtile' + (t[2] ? " on" : "") + '" ' + (t[3] || 'aria-disabled="true"') + ">" + I(t[1], 20) + "<span>" + esc(t[0]) + "</span></button>").join("") + "</div>" +
      '<div class="cs-ongoing">' + botFace(ctx, "cindro", 34) + "<div><b>" + (connected ? "Cindro connected" : "Cindro can't reach your PC") + '</b><span class="cs-small cs-muted">' + esc(connected ? C.botName(ctx, "forge") + " · " + ctx.sel.activity("forge").text : "Showing what it last knew") + "</span></div>" + C.btn("Stop all", ctx.hold("stop.all", null, "stop everything"), { kind: "stop", sm: true, icon: "stop" }) + "</div>" +
      Object.keys(groups).map((g) => '<div class="cs-shade-g">' + C.h5(g) + groups[g].map(note).join("") + "</div>").join("") +
      (s.notifications.length ? '<div class="cs-acts">' + C.btn("Clear all", ctx.act("notification.clear"), { kind: "ghost", sm: true }) + "</div>" : '<p class="cs-small cs-muted cs-center-t cs-pad">No notifications</p>') + "</div>";
  }
  function lockApproval(ctx) {
    const a = ctx.state.approvals.find((x) => x.id === ctx.params.id) || ctx.state.approvals.find((x) => x.state === "pending");
    if (!a) return '<div class="cs-ov"><div class="cs-scrim cs-scrim-b" data-backdrop></div><div class="cs-ovsheet">' + h2("Nothing to approve") + foot(C.btn("Close", ctx.close("an-lock-approval"), { kind: "white" })) + "</div></div>";
    return '<div class="cs-ov"><div class="cs-scrim cs-scrim-b" data-backdrop></div><div class="cs-ovsheet cs-apsheet" ' + ctx.feature("C.lockscreen-approval", "C.signed-approvals") + '><i class="cs-grab" aria-hidden="true"></i>' + kick("On the lock screen", "amber") + approvalBody(ctx, a, "an-lock-approval") + "</div></div>";
  }
  function fingerprint(ctx) {
    const p = ctx.state.proof;
    if (!p) return '<div class="cs-ov"><div class="cs-scrim cs-scrim-b" data-backdrop></div><div class="cs-fp">' + proof("Done") + foot(C.btn("Close", ctx.close("an-fingerprint"), { kind: "white" })) + "</div></div>";
    const msg = { prompt: ["Touch the sensor", ""], recognised: ["Recognised", "ok"], failed: ["Not recognised · Try again", "bad"], "key-changed": ["Your fingerprint key changed", "bad"], "set-pin": ["Set a recovery PIN first", "bad"], "needs-pin": ["Use your recovery PIN", ""], "wrong-pin": ["Wrong PIN", "bad"], "locked-out": ["Locked for 30 minutes", "bad"] }[p.state] || ["Touch the sensor", ""];
    const extra = p.state === "key-changed" ? C.btn("Set up fingerprint again", ctx.act("proof.cancel") + " " + ctx.go("phone-setup"), { kind: "white", sm: true }) : p.state === "set-pin" ? C.btn("Set a recovery PIN", ctx.act("proof.cancel") + " " + ctx.go("set-vault"), { kind: "white", sm: true }) :
      p.state === "needs-pin" || p.state === "wrong-pin" ? '<form class="cs-pinf" ' + ctx.act("proof.pin") + '><label class="cs-sr" for="cs-fppin">Recovery PIN</label><div class="cs-pinrow"><input id="cs-fppin" class="cs-in cs-codein" name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="••••••">' + C.btn("OK", "", { kind: "white", type: "submit" }) + "</div></form>" : "";
    return '<div class="cs-ov"><div class="cs-scrim cs-scrim-b"></div><div class="cs-fp" role="dialog" aria-label="Confirm it\'s you" ' + ctx.feature("C.capability-tiers", "C.signed-approvals") + '>' + kick("Confirm it's you") + '<h2 class="cs-ovh">' + esc(p.reason) + "</h2>" +
      '<button type="button" class="cs-fpbig ' + msg[1] + '" ' + ctx.act("proof.touch") + ' aria-label="Touch the fingerprint sensor">' + I(msg[1] === "ok" ? "check" : "fingerprint", 48) + "</button>" +
      '<p class="cs-fpmsg ' + msg[1] + '" role="status">' + esc(msg[0]) + "</p>" + extra +
      '<div class="cs-ovfoot">' + C.btn("Use device PIN", ctx.act("proof.devicePin"), { kind: "ghost", sm: true }) + '<span class="cs-grow"></span>' + (ctx.detailed ? C.btn("Fail once", ctx.act("proof.fail"), { kind: "ghost", sm: true }) : "") + C.btn("Cancel", ctx.act("proof.cancel"), { kind: "ghost", sm: true }) + "</div></div></div>";
  }
  function unlockDesktop(ctx) {
    const l = ctx.state.lock;
    const body = l.state === "unlocked" ? proof("WORK-PC is unlocked") : l.state === "denied" ? err("You said no. WORK-PC stays locked.") :
      C.kv([["Where", "WORK-PC · Chicago"], ["Asked", "just now"]]) + '<div class="cs-codeline">' + countRing(ctx, l.expiresAt || ctx.now + 60000, 60, 60) + '<span class="cs-small cs-muted">Expires if you do nothing</span></div>' +
      foot(C.btn("Approve", ctx.act("unlock.approve"), { kind: "amber", icon: "fingerprint", lg: true }) + C.btn("Deny", ctx.act("unlock.deny"), { kind: "dark", lg: true }));
    return '<div class="cs-ov"><div class="cs-scrim cs-scrim-b" data-backdrop></div><div class="cs-ovsheet"><i class="cs-grab" aria-hidden="true"></i>' + C.ibtn("x", "Close", ctx.close("an-unlock-desktop"), "cs-ovx") + kick("Someone is at your PC", "amber") + h2("Unlock Cindro on WORK-PC?") + body + "</div></div>";
  }
  function qsTile(ctx) {
    const v = ctx.state.voiceSession, listening = v.state === "listening", st = ctx.params.state || "idle";
    return '<div class="cs-shade cs-qs"><div class="cs-qtiles">' + [["Wi-Fi", "wifi", true], ["Bluetooth", "bluetooth", true], ["Torch", "flashlight", false]].map((t) => '<span class="cs-qtile' + (t[2] ? " on" : "") + '">' + I(t[1], 20) + "<span>" + t[0] + "</span></span>").join("") +
      '<button type="button" class="cs-qtile on cs-qtile-c" ' + ctx.act("qs.tap") + ">" + I("mic", 20) + "<span>Cindro</span></button></div>" +
      (st === "listening" || listening || v.state === "speaking" || v.state === "no-mic" ? '<div class="cs-qslisten">' + botFace(ctx, "cindro", 72, listening ? "listening" : "talking") + '<p class="cs-qsword">' + (v.state === "no-mic" ? "No microphone" : listening ? "Listening…" : v.state === "speaking" ? "Speaking" : "Tap the tile to talk") + "</p>" +
        (listening ? C.wave(18) : "") + (v.captions && v.captions.length ? '<p class="cs-small cs-muted">' + esc(v.captions.join(" ")) + "</p>" : "") + (v.reply ? "<p>" + esc(v.reply) + "</p>" : "") +
        '<div class="cs-acts">' + (listening ? C.btn("Done talking", ctx.act("voice.holdEnd", {}), { kind: "white", sm: true }) : "") + C.btn("Open Cindro", ctx.act("qs.longPress"), { kind: "dark", sm: true }) + C.btn("Stop", ctx.act("voice.close"), { kind: "ghost", sm: true }) + "</div></div>" :
        '<p class="cs-small cs-muted cs-pad">Tap Cindro to talk. Long-press to open the app.</p><div class="cs-acts cs-pad">' + C.btn("Long-press", ctx.act("qs.longPress"), { kind: "dark", sm: true }) + "</div>") +
      '<div class="cs-acts cs-pad cs-end">' + C.ibtn("chevron-up", "Close", ctx.close("an-qs-tile"), "", 20) + "</div></div>";
  }
  function shareTarget(ctx) {
    const s = ctx.state, what = ctx.params.what || "Screenshot from Chrome", pick = C.view(ctx, "cShareBot", "scout");
    const off = s.conn.state !== "online";
    return '<div class="cs-ov"><div class="cs-scrim cs-scrim-b" data-backdrop></div><div class="cs-ovsheet"><i class="cs-grab" aria-hidden="true"></i>' + kick("Share") + h2("Send to a bot") +
      '<div class="cs-filechip">' + I("image", 24) + "<span><b>" + esc(what) + "</b></span></div>" +
      '<div class="cs-sharebots" role="group" aria-label="Pick a bot">' + ctx.sel.bots().map((b) => '<button type="button" class="cs-sharebot" aria-pressed="' + (pick === b.id) + '" ' + ctx.act("ui.tab", { key: "cShareBot", value: b.id }) + ">" + C.face(ctx, b, 48) + "<span>" + esc(b.name) + "</span></button>").join("") + "</div>" +
      "<form " + ctx.act("share.send", { bot: pick, what }) + '><label class="cs-small" for="cs-share-note">Add a note (optional)</label><input class="cs-in" id="cs-share-note" name="note" placeholder="Like “add this to the monitor list”">' +
      (off ? '<p class="cs-small cs-t-amber">You\'re offline. It sends when you\'re back.</p>' : "") + foot(C.btn("Send to " + C.botName(ctx, pick), "", { kind: "white", type: "submit", icon: "send" }) + C.btn("Cancel", ctx.close("an-share-target"), { kind: "ghost" })) + "</form></div></div>";
  }
  function incoming(ctx) {
    const inc = ctx.state.incoming, b = ctx.sel.bot(inc ? inc.bot : "echo");
    if (!inc) return '<div class="cs-callfull" ' + C.toneAttr(b) + ">" + C.face(ctx, b, 120) + '<h2 class="cs-ovh">Missed call</h2><p>' + esc(b.name) + " tried to call you.</p>" + foot(C.btn("Call back", ctx.act("call.bot", { bot: b.id }) + " " + ctx.close("an-incoming-call"), { kind: "white", icon: "call" }) + C.btn("Close", ctx.close("an-incoming-call"), { kind: "glass" })) + "</div>";
    return '<div class="cs-callfull" ' + C.toneAttr(b) + ">" + kick("Incoming call · " + ctx.fmt.dur((ctx.now - inc.at) / 1000)) + '<div class="cs-ringface">' + C.face(ctx, b, 132) + "</div>" +
      '<h2 class="cs-ovh">' + esc(inc.from) + " is calling</h2><p>" + esc(inc.why || "Dentist moved your cleaning") + "</p>" +
      '<div class="cs-callbtns"><button type="button" class="cs-cbig no" ' + ctx.act("call.decline") + ' aria-label="Decline">' + I("call-end", 30) + "</button>" +
      '<button type="button" class="cs-cbig yes" ' + ctx.act("call.accept") + ' aria-label="Accept">' + I("call", 30) + "</button></div>" +
      C.h5("Reply with a text") + '<div class="cs-acts cs-m0 cs-center">' + ["Can't talk now, text me", "Call you in 10", "On my way"].map((t) => C.chip(t, ctx.act("call.replyText", { text: t }))).join("") + "</div></div>";
  }

  Sim.extendLook("c", {
    overlays: {
      "connection-banner": connection, "error-card": errorCard, "approval-sheet": approvalSheet, "stop-everything": stopEverything, "lock-gate": lockGate,
      "driving-overlay": driving, "consent-prompt": consent, "win-tray-menu": trayMenu, "win-toast": winToast, "summon-bar": summon, "popout-card": popout,
      "pair-sheet": pairSheet, "browser-signin": browserSignin, "slash-menu": slashMenu, "hire-sheet": hireSheet, "mode-chip": modeChip, "confirm-sheet": confirmSheet,
      "coach-tour": coachTour, "about-device": aboutDevice, "file-offer": fileOffer, "call-screening": screening,
      "an-shade": shade, "an-lock-approval": lockApproval, "an-fingerprint": fingerprint, "an-unlock-desktop": unlockDesktop, "an-qs-tile": qsTile, "an-share-target": shareTarget, "an-incoming-call": incoming,
    },
  });
})();
