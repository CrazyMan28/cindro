// Look B · Paper — every overlay: sheets and dialogs in the app, pieces on the Windows desktop
// (tray menu, toasts, summon bar, pop-out card, driving pill, consent), and Android system
// surfaces (shade, lock-screen approval, fingerprint, unlock, quick tile, share sheet, incoming call).
(function () {
  "use strict";
  const Sim = window.Sim, B = Sim.B, esc = Sim.esc;
  const spin = (ctx) => ctx.icon("spinner", 15, { cls: "b-spin" });
  const ov = (ctx, cls, inner, attrs) => '<div class="b-ov ' + B.cls(ctx, cls) + '"' + B.featAttr(ctx) + (attrs ? " " + attrs : "") + ">" + inner + "</div>";
  const title = (t, em) => "<h2>" + esc(t) + (em ? " <em>" + esc(em) + "</em>" : "") + "</h2>";
  const sub = (t) => '<p class="b-ov-sub">' + t + "</p>";
  const foot = (inner) => '<div class="b-ov-foot">' + inner + "</div>";
  const willList = (items, ok) => '<ul class="b-thiswill' + (ok ? " ok" : "") + '">' + items.map((t) => "<li>" + Sim.icon(ok ? "check" : "arrow-right", 16) + "<span>" + esc(t) + "</span></li>").join("") + "</ul>";
  const lowerFirst = (t) => Sim.fmt.lowerFirst(t || "");
  // a countdown ring for codes and requests
  const countRing = (ctx, until, total, size) => { const left = Math.max(0, (until - ctx.now) / 1000); return B.ring(left / total * 100, size || 64, left < 30 ? "amber" : "", ctx.fmt.dur(left) + " left").replace(/<b>\d+<\/b>/, "<b>" + esc(ctx.fmt.dur(left)) + "</b>"); };

  // ------------------------------------------------------------------ connection details and banners
  function connection(ctx) {
    const s = ctx.state, c = ctx.sel.connection(), d = c.details, kind = ctx.params.kind || "status";
    if (kind === "identity" || c.identity) {
      const block = c.identity === "block";
      return B.sheet(ctx, '<div class="b-kicker">Connection</div>' + title("Your server's key", "changed") +
        sub(block ? "Cindro stopped talking to cindro-core until you pair again, so nobody can pretend to be your server." : "Your phone still works. Check the new key words with your PC before you trust it.") +
        '<div class="b-ov-body"><div class="b-keywords"><div><span class="b-label">Before</span><b>maple · river · lantern · seven</b></div><div><span class="b-label">Now</span><b>cedar · harbor · violet · two</b></div></div>' +
        '<p class="b-small">If you just reinstalled Cindro Core, this is expected.</p></div>' +
        foot(B.btn("Pair again", ctx.act("conn.pairAgain") + " " + ctx.close("connection-banner"), { kind: "ink", icon: "key" }) + B.btn("Not now", ctx.close("connection-banner"), { kind: "ghost" })), { feature: "X.connection-pill" });
    }
    const word = { online: "Online", connecting: "Connecting", reconnecting: "Reconnecting", unreachable: "Can't reach Core" }[c.state] || c.state;
    let state = "";
    if (c.state === "reconnecting") state = B.err(ctx, "Offline. Trying again in " + c.retryIn + " s. Showing what you had " + ctx.fmt.ago(s.conn.lastOnline) + ".", B.btn("Retry now", ctx.act("conn.retry"), { kind: "ink", sm: true }));
    else if (c.state === "unreachable") state = B.err(ctx, "cindro-core isn't answering after " + B.n(c.failures || 3, "try", "tries") + ".", B.btn("Find my server", ctx.act("conn.findServer") + " " + ctx.close("connection-banner"), { kind: "ink", sm: true }) + B.btn("Retry now", ctx.act("conn.retry"), { kind: "soft", sm: true }));
    else if (c.state === "connecting") state = '<p class="b-small" role="status">' + spin(ctx) + " Connecting…</p>";
    const extra = (c.outbox ? B.row({ lead: B.ico(ctx, "send", true), t: B.n(c.outbox, "message") + " waiting to send", s: "They go out as soon as you're back" }) : "") +
      (c.caughtUp ? B.row({ lead: B.ico(ctx, "check-circle", true), t: "Caught up", s: B.n(c.caughtUp.count, "new thing") + " arrived while you were away" }) : "");
    const demo = ctx.detailed ? '<div class="b-label" style="margin-top:6px">Try a state</div><div class="b-chips">' + B.chip("Go offline", ctx.act("conn.offline", {}), !!s.sim.offline) + B.chip("Can't reach Core", ctx.act("conn.unreachable", {}), !!s.sim.unreachable) + B.chip("Key changed", ctx.act("conn.identity", {}), s.conn.identityChanged) + "</div>" : "";
    return B.sheet(ctx, '<div class="b-kicker">Connection</div>' + title(word, c.state === "online" ? "· all good" : "") +
      '<div class="b-ov-body">' + state + '<dl class="b-kv"><dt>Server</dt><dd>cindro-core ' + esc(d.version) + " on " + esc(s.core.host) + "</dd><dt>Brain</dt><dd>" + esc(d.brain) + "</dd><dt>Tool connections</dt><dd>" + B.n(d.tools, "on") +
      "</dd><dt>App</dt><dd>Cindro " + esc(d.app) + "</dd><dt>Speed</dt><dd>" + esc(d.latency) + " ms</dd></dl>" + (extra ? '<div class="b-rows">' + extra + "</div>" : "") + demo + "</div>" +
      foot(B.btn("Done", ctx.close("connection-banner"), { kind: "ink" }) + B.btn("Updates & about", ctx.go("set-updates") + " " + ctx.close("connection-banner"), { kind: "ghost" })), { feature: "X.connection-pill" });
  }

  // ------------------------------------------------------------------ error card
  function errorCard(ctx) {
    const code = ctx.params.code || "forbidden", e = Sim.errors[code] || { title: "Something went wrong", text: "That didn't work.", fix: "Try again", act: "error.retry" };
    const gal = B.view(ctx, "errGallery", false);
    return B.sheet(ctx, '<div class="b-errhead">' + B.ico(ctx, "alert") + '<div class="b-kicker">Didn\'t work</div></div>' + title(e.title) + sub(esc(e.text)) +
      foot(B.btn(e.fix, ctx.act("error.fix", { code }), { kind: "ink" }) + B.btn("Dismiss", ctx.act("error.dismiss"), { kind: "ghost" })) +
      (ctx.detailed ? '<p class="b-small b-mono" style="margin-top:14px">Technical: ' + esc(code) + "</p>" : "") +
      '<div class="b-hr"></div>' + B.link(gal ? "Hide other errors" : "See other errors", B.tab("errGallery", !gal), true) +
      (gal ? '<div class="b-chips" style="margin-top:10px">' + Sim.errorOrder.map((k) => B.chip(Sim.errors[k].title, ctx.act("error.show", { code: k }), k === code)).join("") + "</div>" : ""), { id: "error-card" });
  }

  // ------------------------------------------------------------------ approval sheet
  function approvalBody(ctx, a, opts) {
    opts = opts || {};
    const b = ctx.sel.bot(a.bot), name = b ? b.name : "A bot";
    const done = ["approved", "denied", "withdrawn", "answered-elsewhere", "expired"].includes(a.state);
    const risk = { low: ["Low risk", "green"], medium: ["Some risk", "amber"], high: ["High risk", "red"] }[a.risk] || ["Low risk", "green"];
    const scopes = a.scopes && a.scopes.length > 1 && !done ? '<div class="b-label">How long</div>' + B.seg(a.scopes.map((x) => [x, x]), a.scope, (v) => ctx.act("approval.scope", { id: a.id, scope: v }), "How long") : "";
    const denying = B.view(ctx, "denyNote", null) === a.id;
    let acts;
    if (a.state === "checking") acts = '<p class="b-small" role="status">' + spin(ctx) + " Checking it with the safety reviewer…</p>";
    else if (a.state === "pending" && denying) acts = '<form class="b-denyform" ' + ctx.act("approval.deny", { id: a.id }) + '><label class="b-label" for="b-deny-' + esc(a.id) + '">Tell ' + esc(name) + ' what to change (optional)</label><textarea class="b-textarea" id="b-deny-' + esc(a.id) + '" name="note" rows="2" placeholder="Like “send it tomorrow instead”"></textarea><div class="b-ov-foot" style="margin-top:4px">' +
      B.btn("Deny", "", { kind: "danger", type: "submit" }) + B.btn("Back", B.tab("denyNote", null), { kind: "ghost" }) + "</div></form>";
    else if (a.state === "pending") acts = foot(B.btn(ctx.isAndroid ? "Approve" : "Approve", ctx.act("approval.approve", { id: a.id }), { kind: "ink", icon: ctx.isAndroid ? "fingerprint" : "check", lg: true }) + B.btn("Deny…", B.tab("denyNote", a.id), { kind: "soft", lg: true }) +
      (ctx.isWindows ? B.link("Use recovery PIN", ctx.act("approval.usePin", { id: a.id }), true) : ""));
    else if (a.state === "waiting-phone") acts = foot('<span class="b-pend b-pend-big" role="status">' + ctx.icon("phone", 16) + "Waiting for your phone…</span>" + B.link("Use recovery PIN", ctx.act("approval.usePin", { id: a.id }), true));
    else if (a.state === "pin-entry") acts = a.lockedOut ? B.err(ctx, a.pinError || "Locked for 30 minutes. Use your phone.") :
      '<form class="b-pinform" ' + ctx.act("approval.pin", { id: a.id }) + '><label class="b-label" for="b-appin">Recovery PIN</label><div class="b-pinrow"><input id="b-appin" name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="••••••">' + B.btn("Approve", "", { kind: "ink", type: "submit" }) + "</div>" +
      (a.pinError ? '<p class="b-t-red b-small" role="alert">' + esc(a.pinError) + "</p>" : '<p class="b-small">3 tries, then a 30-minute lock. ' + (ctx.state.vault.recoveryPin ? "" : "You haven't set a PIN yet.") + "</p>") + "</form>" +
      (ctx.state.vault.recoveryPin ? "" : foot(B.btn("Set a recovery PIN", ctx.go("set-vault", { focus: "pin" }) + " " + ctx.close("approval-sheet"), { kind: "soft", sm: true })));
    else acts = '<div class="b-receipt' + (a.state === "approved" ? " ok" : "") + '" role="status">' + ctx.icon(a.state === "approved" ? "check-circle" : "x-circle", 20) + "<span>" + esc(a.receipt || (a.state === "approved" ? "Approved" : "Closed")) + "</span></div>" + (a.applyError ? B.err(ctx, a.applyError) : "");
    return '<div class="b-aphead">' + B.disc(ctx, b, 56) + '<div class="b-grow"><div class="b-kicker">' + esc(name) + " needs your OK</div>" + '<h2 class="b-apt">' + esc(name) + " wants to " + esc(lowerFirst(a.action)) + "</h2></div></div>" +
      '<div class="b-ov-body">' + (a.why ? '<p class="b-quote">' + esc(a.why) + "</p>" : "") +
      (a.thisWill && a.thisWill.length ? '<div><div class="b-label">If you approve</div>' + willList(a.thisWill) + "</div>" : "") +
      '<div class="b-chips">' + B.tag(risk[0], risk[1]) + B.tag(a.rule, "line", "shield") + (a.securityClass ? B.tag("Needs your fingerprint", "terra", "fingerprint") : "") + "</div>" +
      (ctx.detailed && a.command ? '<div><div class="b-label">What it will run</div><pre class="b-code">' + esc(a.command) + "</pre></div>" : "") + scopes + acts + "</div>";
  }
  function approvalSheet(ctx) {
    const a = ctx.state.approvals.find((x) => x.id === ctx.params.id);
    if (!a) return B.sheet(ctx, title("Already handled") + sub("This request was answered or withdrawn.") + foot(B.btn("Close", ctx.close("approval-sheet"), { kind: "ink" })), { id: "approval-sheet" });
    return B.sheet(ctx, approvalBody(ctx, a), { id: "approval-sheet", cls: "b-apsheet" });
  }

  // ------------------------------------------------------------------ STOP
  function stopEverything(ctx) {
    const s = ctx.state;
    if (s.stop.active) return B.sheet(ctx, '<div class="b-kicker b-t-red">STOP</div>' + title("Everything is", "stopped") +
      sub(s.stop.resuming ? "Waiting for your phone to say yes…" : "Every bot is paused. Resuming " + (ctx.isAndroid ? "asks for your fingerprint." : "is approved on your phone.")) +
      foot(s.stop.resuming ? '<span class="b-pend b-pend-big" role="status">' + ctx.icon("phone", 16) + "Waiting for your phone…</span>" : B.btn("Resume", ctx.act("stop.resume"), { kind: "ink", icon: "play", lg: true }) + B.btn("Keep it stopped", ctx.close("stop-everything"), { kind: "ghost" })), { id: "stop-everything" });
    const running = s.jobs.filter((j) => ["running", "starting", "needs-ok", "needs-input"].includes(j.state)).length;
    const routines = s.routines.filter((r) => r.on).length, oks = ctx.sel.needsYou().filter((x) => x.kind === "approval").length;
    return B.sheet(ctx, '<div class="b-kicker">Emergency stop</div>' + title("Stop", "everything?") +
      '<div class="b-ov-body"><div class="b-label">This will</div>' + willList(["Stop " + B.n(running, "task"), "Pause " + B.n(routines, "routine"), "Deny " + B.n(oks, "pending OK"), "End any call and give back your screen"]) + "</div>" +
      '<div class="b-bigstop-wrap"><button type="button" class="b-bigstop b-hold" ' + ctx.hold("stop.all", null, "stop everything") + ' aria-label="Hold to stop everything">' + ctx.icon("stop", 30) + "<span>Hold</span></button>" +
      '<p class="b-small">Hold for a moment. Let go to cancel. Never asks for a fingerprint.</p></div>', { id: "stop-everything", cls: "b-stopsheet" });
  }

  // ------------------------------------------------------------------ lock gate (Windows)
  function lockGate(ctx) {
    const s = ctx.state, l = s.lock;
    let body;
    if (l.state === "waiting-for-phone") body = '<div class="b-lockwait">' + countRing(ctx, l.expiresAt, 60, 76) + '<div><p class="b-h3">Check your phone</p><p class="b-small">Approve “Unlock Cindro on WORK-PC” with your fingerprint.</p>' + B.link("Get a new request", ctx.act("lock.newRequest")) + "</div></div>";
    else if (l.state === "denied") body = B.err(ctx, "Your phone said no.", B.btn("Ask again", ctx.act("lock.newRequest"), { kind: "ink", sm: true }));
    else if (l.state === "unlocked") body = B.proof(ctx, "Unlocked by your phone");
    else body = B.btn("Unlock with your phone", ctx.act("lock.withPhone"), { kind: "ink", icon: "phone", lg: true });
    const pin = l.state === "unlocked" ? "" : '<form class="b-lockpin" ' + ctx.act("lock.pin") + '><label class="b-label" for="b-lockpin">Or use your recovery PIN</label><div class="b-pinrow"><input id="b-lockpin" name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="••••••">' + B.btn("Unlock", "", { kind: "soft", type: "submit" }) + "</div>" +
      (l.state === "wrong-pin" ? '<p class="b-t-red b-small" role="alert">Wrong PIN · ' + B.n(Math.max(0, 3 - l.tries), "try", "tries") + " left</p>" : "") + "</form>" +
      '<form class="b-lockpin" ' + ctx.act("lock.password") + '><label class="b-label" for="b-lockpw">Or your Windows password</label><div class="b-pinrow"><input id="b-lockpw" name="password" type="password" autocomplete="off" placeholder="Password">' + B.btn("Unlock", "", { kind: "soft", type: "submit" }) + '</div><p class="b-small">Goes straight to Windows. Never shown in a chat.</p></form>';
    return ov(ctx, "b-lockgate", '<div class="b-lockcard">' + B.rawDisc(ctx, "#f4f4f5", "blob", l.state === "unlocked" ? "happy" : "sleeping", 96) + '<h2 class="b-serif">Cindro is <em>locked</em></h2><p class="b-small">Someone needs your OK to use Cindro on this PC.</p>' + body + pin + "</div>");
  }

  // ------------------------------------------------------------------ desktop pieces
  // The engine can turn driving on (Demo cursor, allowing Pilot's real-screen ask) without opening
  // the driving-overlay. Draw the same pill and cursor inside the window then, so it is never invisible.
  B.drivingAmbient = function (ctx) {
    const s = ctx.state;
    if (!ctx.isWindows || !s.driving.active || s.ui.overlays.some((o) => o.id === "driving-overlay")) return "";
    return '<div class="b-drive-ambient" data-key="b-drive-ambient" ' + ctx.feature("N.takeover-driving-overlay", "N.driving-demo") + ">" + driving(ctx) + "</div>";
  };
  const CURSOR = [[520, 300], [610, 340], [700, 330], [640, 420], [560, 380]];
  function driving(ctx) {
    const s = ctx.state, d = s.driving, b = ctx.sel.bot(d.bot) || ctx.sel.bot("pilot");
    if (!d.active) return ov(ctx, "b-deskov b-drive-top", '<div class="b-drivepill2 off">' + ctx.icon("check-circle", 16) + "<span>" + esc(b.name) + " stopped using your computer</span>" + B.ibtn("x", "Close", ctx.close("driving-overlay"), "", 16) + "</div>");
    const i = Math.floor(ctx.now / 1400) % CURSOR.length, p = CURSOR[i];
    return ov(ctx, "b-deskov b-drive-top", '<div class="b-drivepill2" role="status">' + B.disc(ctx, b, 26, { noGlow: true }) + "<span><b>" + esc(b.name) + "</b> is using your computer · Esc to stop</span>" +
      B.btn("Stop", ctx.act("driving.stop"), { kind: "terra", sm: true, icon: "stop" }) + B.btn("Open chat", ctx.act("start.open") + " " + ctx.go("chat-coworker", { bot: b.id }), { kind: "ghost", sm: true }) + "</div>" +
      '<div class="b-botcursor" style="left:' + p[0] + "px;top:" + p[1] + "px;--c:" + esc(b.color) + '" aria-hidden="true">' + ctx.icon("cursor", 26) + '<i class="b-click" data-k="' + i + '"></i></div>');
  }
  function consent(ctx) {
    const a = ctx.state.approvals.find((x) => x.id === (ctx.params.id || "a-screen")), b = ctx.sel.bot(a ? a.bot : "pilot");
    let acts;
    if (!a || a.state === "pending" || a.state === "checking") acts = foot(B.btn("Allow once", ctx.act("consent.allow", {}), { kind: "ink" }) + B.btn("Always for Notepad", ctx.act("consent.allow", { remember: true }), { kind: "soft" }) + B.btn("Deny", ctx.act("consent.deny"), { kind: "ghost" }));
    else acts = '<div class="b-receipt' + (a.state === "approved" ? " ok" : "") + '">' + ctx.icon(a.state === "approved" ? "check-circle" : "x-circle", 18) + "<span>" + esc(a.state === "approved" ? "Allowed" : a.state === "expired" ? "Asked too long ago" : "Denied") + "</span></div>";
    return ov(ctx, "b-deskov b-consentpos", '<div class="b-card b-consent2" role="alertdialog" aria-label="Allow your real screen?">' + '<div class="b-aphead">' + B.disc(ctx, b, 48) + '<div class="b-grow"><div class="b-kicker">On this PC</div><h2 class="b-apt">' + esc(b.name) + " wants to use your real screen</h2></div></div>" +
      '<p class="b-small" style="margin-top:8px">To type your shopping list in Notepad. You can stop it any time with Esc.</p>' + acts + "</div>");
  }
  function trayMenu(ctx) {
    const s = ctx.state, need = ctx.sel.needsYou().length;
    const top = ctx.sel.bots().map((b) => ({ b, a: ctx.sel.activity(b.id) })).find((x) => x.a.tone === "amber" || x.a.tone === "live") || { b: ctx.sel.bot("cindro"), a: ctx.sel.activity("cindro") };
    const item = (icon, label, attrs) => '<button type="button" role="menuitem" class="b-menuitem" ' + attrs + ">" + ctx.icon(icon, 17) + "<span>" + esc(label) + "</span></button>";
    return ov(ctx, "b-deskov b-traypos", '<div class="b-traymenu" role="menu" aria-label="Cindro tray menu"><div class="b-traytip">' + B.disc(ctx, top.b, 30, { noGlow: true }) + "<span>" + esc(top.b.name + " · " + top.a.text) + "</span>" + (need ? '<i class="b-amberdot" aria-label="' + need + ' need you"></i>' : "") + "</div>" +
      item("app-window", "Open Cindro", ctx.act("start.open")) + item("message", "New chat", ctx.act("start.open") + " " + ctx.go("chat", { bot: "cindro" })) + item("mic", "Talk to Cindro", ctx.act("summon.listen") + " " + ctx.close("win-tray-menu")) +
      item(s.win.mode === "docked" ? "window" : "dock-right", s.win.mode === "docked" ? "Float the window" : "Dock to the side", ctx.act("win.dock", {}) + " " + ctx.close("win-tray-menu")) + item("lock", "Lock Cindro", ctx.act("lock.desktop", { on: true }) + " " + ctx.close("win-tray-menu")) +
      '<button type="button" role="menuitem" class="b-menuitem b-menustop b-hold" ' + ctx.hold("stop.all", null, "stop everything") + ">" + ctx.icon("stop", 17) + "<span>Hold to STOP everything</span></button>" +
      item("x", "Quit to tray", ctx.act("win.close") + " " + ctx.close("win-tray-menu")) + "</div>");
  }
  function winToast(ctx) {
    const s = ctx.state;
    if (ctx.params.note) {
      const n = ctx.params.note, acts = (n.actions || []).slice(0, 2);
      return ov(ctx, "b-deskov b-toastpos", '<div class="b-card b-osnote">' + '<div class="b-osnote-h">' + ctx.icon("sparkle", 13) + "Cindro<span class=\"b-grow\"></span>" + B.ibtn("x", "Dismiss", ctx.close("win-toast"), "", 15) + "</div>" +
        '<button type="button" class="b-hu-main" ' + ctx.act("notification.open", { id: n.id }) + ">" + B.disc(ctx, n.bot, 40, { still: true }) + '<span class="b-grow"><strong>' + esc(n.title) + "</strong><span>" + esc(n.text || "") + "</span></span></button>" +
        (acts.length ? '<div class="b-hu-acts">' + acts.map((a, i) => B.btn(a.label, ctx.act(a.act, Object.assign({ id: n.id }, a.arg || {})), { kind: i ? "soft" : "ink", sm: true })).join("") + "</div>" : "") + "</div>");
    }
    const notes = s.notifications.slice(0, 7);
    return ov(ctx, "b-deskov b-centerpos", '<div class="b-card b-notecenter" role="dialog" aria-label="Notifications"><div class="b-sec-head">' + B.kicker("Notifications", notes.length) + B.ibtn("x", "Close", ctx.close("win-toast"), "", 16) + "</div>" +
      (notes.length ? notes.map((n) => '<div class="b-cnote" data-key="cn-' + esc(n.id) + '"><button type="button" class="b-hu-main" ' + ctx.act("notification.open", { id: n.id }) + " " + ctx.close("win-toast") + ">" + B.disc(ctx, n.bot, 34, { still: true }) + '<span class="b-grow"><small>' + esc(n.channel) + " · " + esc(ctx.fmt.ago(n.at)) + "</small><strong>" + esc(n.title) + "</strong><span>" + esc(n.text || "") + "</span></span></button>" +
        B.ibtn("x", "Dismiss", ctx.act("notification.dismiss", { id: n.id }), "", 15) + "</div>").join("") + '<div class="b-acts-end">' + B.btn("Clear all", ctx.act("notification.clear"), { kind: "ghost", sm: true }) + "</div>" : B.empty(ctx, "bell-off", "All quiet", "Nothing new from your bots.")) + "</div>");
  }
  function summon(ctx) {
    const s = ctx.state, sm = s.summon, b = ctx.sel.bot(sm.bot) || ctx.sel.bot("cindro");
    const listening = sm.state === "listening", sent = sm.state === "sent";
    const recent = ctx.sel.bots().slice(0, 6);
    return ov(ctx, "b-deskov b-summonpos", '<div class="b-summon2' + (listening ? " listening" : "") + '" role="dialog" aria-label="Ask Cindro">' +
      '<form class="b-summon2-in" ' + ctx.act("summon.send", {}) + ">" + B.disc(ctx, b, 40) + '<label class="b-sr" for="b-summon-in">Ask ' + esc(b.name) + '</label><input id="b-summon-in" name="text" autocomplete="off" autofocus value="' + esc(sm.text) + '" placeholder="' + (listening ? "Listening…" : sent ? "Sent" : "Ask " + esc(b.name) + " anything…") + '" ' + ctx.input("summon.input") + ">" +
      (listening ? '<span class="b-wave" aria-hidden="true">' + [0, 1, 2, 3, 4, 5].map((k) => '<i style="--k:' + k + '"></i>').join("") + "</span>" : B.ibtn("mic", "Hold to talk", ctx.act("summon.listen"), "b-ibtn-soft")) +
      B.ibtn(sent ? "check" : "arrow-up", "Send", 'type="submit"', "b-ibtn-ink") + "</form>" +
      '<div class="b-summon2-foot"><div class="b-chips">' + recent.map((x) => '<button type="button" class="b-chip b-chip-face" aria-pressed="' + (x.id === b.id) + '" ' + ctx.act("summon.bot", { bot: x.id }) + ">" + B.disc(ctx, x, 22, { noGlow: true }) + esc(x.name) + "</button>").join("") + "</div>" +
      '<span class="b-small"><kbd class="b-kbd">' + esc(sm.shortcut) + "</kbd> " + B.link("Change", ctx.act("summon.shortcut"), true) + " · " + B.link("Esc to close", ctx.act("summon.close"), true) + "</span></div></div>");
  }
  function popout(ctx) {
    const c = ctx.sel.liveCard(ctx.params.id || "lc-bh") || ctx.state.liveCards[0];
    if (!c) return ov(ctx, "b-deskov b-popoutpos", '<div class="b-card b-popout2">' + B.empty(ctx, "layers", "Card removed", "") + "</div>");
    const stale = ctx.now - c.updatedAt > 30 * 60000;
    return ov(ctx, "b-deskov b-popoutpos", '<div class="b-card b-popout2" role="dialog" aria-label="' + esc(c.title) + '"><div class="b-popbar">' + ctx.icon("pin", 14) + "<span>On top</span><span class=\"b-grow\"></span>" +
      B.ibtn("message", "Open the chat", ctx.act("start.open") + " " + ctx.go("chat", { bot: c.bot }), "", 15) + B.ibtn("x", "Close", ctx.act("liveCard.closePopout", { id: c.id }), "", 15) + "</div>" +
      '<div class="b-popbody">' + B.disc(ctx, c.bot, 36, { noGlow: true }) + '<div class="b-grow"><div class="b-small">' + esc(c.title) + '</div><div class="b-serif b-popval">' + esc(c.value) + "</div>" +
      '<div class="b-small">' + esc(c.sub || "") + "</div></div></div>" + '<div class="b-popfoot">' + (stale ? B.tag("Not updated for a while", "amber", "clock") : '<span class="b-small">Updated ' + esc(ctx.fmt.ago(c.updatedAt)) + "</span>") + "</div></div>");
  }

  // ------------------------------------------------------------------ pairing and sign-in
  function pairSheet(ctx) {
    const s = ctx.state, pr = s.pair || { kind: ctx.params.kind || "phone", code: "482 913", expiresAt: ctx.now + 300000, state: "waiting", mirror: [] };
    const left = (pr.expiresAt - ctx.now) / 1000, expired = left <= 0 && pr.state !== "paired";
    const tabs = '<div class="b-utabs" role="tablist" aria-label="What to pair">' + [["phone", "Phone"], ["computer", "Computer"], ["browser", "Browser"]].map((k) => '<button type="button" role="tab" aria-selected="' + (pr.kind === k[0]) + '" ' + ctx.act("pair.kind", { kind: k[0] }) + ">" + k[1] + "</button>").join("") + "</div>";
    let body;
    if (pr.state === "paired") body = '<div class="b-ov-body">' + B.proof(ctx, pr.kind === "phone" ? "Pixel 8 joined. Finishing its setup…" : pr.kind === "computer" ? "studio-mac joined" : "Chrome is connected") +
      (pr.kind === "phone" ? '<ul class="b-checks">' + ["Notifications", "Stay connected", "Fingerprint approvals", "Recovery PIN", "What bots may use"].map((t) => '<li class="' + (pr.mirror.includes(t) ? "ok" : "no") + '"><span class="b-ck">' + ctx.icon(pr.mirror.includes(t) ? "check" : "dot", 13) + "</span>" + esc(t) + "</li>").join("") + "</ul>" : "") +
      foot(B.btn("Done", ctx.act("pair.close"), { kind: "ink" })) + "</div>";
    else if (pr.kind === "browser") body = '<div class="b-ov-body"><ol class="b-setupsteps"><li><b>Open the extensions page</b>' + B.btn("Copy the address", ctx.act("pair.openExtensions"), { kind: "soft", sm: true, icon: "copy" }) + "</li>" +
      "<li><b>Turn on Developer mode, then Load unpacked</b>" + B.btn("Open the extension folder", ctx.act("pair.openFolder"), { kind: "soft", sm: true, icon: "folder" }) + "</li>" +
      '<li><b>Paste this code in the extension</b><div class="b-codebig b-mono">' + esc(pr.code) + "</div>" + B.btn("Copy code", ctx.copy(pr.code) + " " + ctx.act("pair.copyCode"), { kind: "ink", sm: true, icon: "copy" }) + "</li></ol>" +
      '<p class="b-small">' + B.link("Pretend Chrome connected", ctx.act("pair.simulateJoin"), true) + "</p>" + "</div>";
    else body = '<div class="b-pairgrid"><div class="b-pairqr' + (expired ? " expired" : "") + '">' + (B.qr ? B.qr(pr.code) : "") + (expired ? '<div class="b-qrover">' + B.btn("Get a new code", ctx.act("pair.newCode"), { kind: "ink", sm: true }) + "</div>" : "") + "</div>" +
      '<div class="b-ov-body" style="margin-top:0"><p>' + (pr.kind === "phone" ? "Open Cindro on your phone and scan this. Or type the code." : "On the other computer, open Cindro and choose “Join a Core”. Type this code.") + "</p>" +
      '<div class="b-codeline"><span class="b-codebig b-mono">' + esc(pr.code) + "</span>" + countRing(ctx, pr.expiresAt, 300, 56) + "</div>" +
      '<div class="b-acts">' + B.btn("Copy code", ctx.copy(pr.code) + " " + ctx.act("pair.copyCode"), { kind: "soft", sm: true, icon: "copy" }) + B.btn("Get a new code", ctx.act("pair.newCode"), { kind: "ghost", sm: true, icon: "refresh" }) + "</div>" +
      '<p class="b-small">' + B.link(pr.kind === "phone" ? "Pretend the phone scanned it" : "Pretend it joined", ctx.act("pair.simulateJoin"), true) + "</p></div></div>";
    return B.sheet(ctx, '<div class="b-kicker">Add a device</div>' + title("Pair a", pr.kind) + tabs + body, { id: "pair-sheet", wide: true });
  }
  function browserSignin(ctx) {
    const bs = ctx.state.browserSignin || { service: "Google", state: "waiting", expiresAt: ctx.now + 300000 };
    const acc = ctx.state.accounts.find((a) => a.id === bs.id);
    const host = { Google: "accounts.google.com", GitHub: "github.com/login/oauth", Canvas: "canvas.instructure.com/login", Claude: "claude.ai/oauth", ChatGPT: "auth.openai.com" }[bs.service] || "sign-in.example";
    const parts = acc ? acc.parts : ["Your profile"];
    let page;
    if (bs.state === "waiting") page = '<div class="b-bpage2"><p class="b-serif b-bp-h">Cindro wants to use your ' + esc(bs.service) + " account</p><p class=\"b-small\">sam.k@gmail.com</p>" +
      '<ul class="b-thiswill ok" style="margin:12px 0">' + parts.map((p) => "<li>" + Sim.icon("check", 16) + "<span>" + esc(p) + " · read" + (p === "Gmail" ? ", writing asks first" : "") + "</span></li>").join("") + "</ul>" +
      '<div class="b-acts">' + B.btn("Allow", ctx.act("browser.approve"), { kind: "ink" }) + B.btn("Cancel", ctx.act("browser.cancel"), { kind: "ghost" }) + "</div></div>";
    else if (bs.state === "connected") page = '<div class="b-bpage2">' + B.proof(ctx, "Connected. You can close this tab.") + "</div>";
    else page = '<div class="b-bpage2"><p class="b-small">This tab was closed.</p></div>';
    const card = bs.state === "waiting" ? '<div class="b-waitcard">' + B.disc(ctx, "cindro", 36, { noGlow: true }) + '<div class="b-grow"><b>Waiting for ' + esc(bs.service) + "…</b><div class=\"b-small\">Finish in your browser · closes in " + esc(ctx.fmt.left(bs.expiresAt)) + "</div></div>" + spin(ctx) + "</div>" :
      bs.state === "connected" ? B.proof(ctx, "Connected · 3 events today") :
        B.err(ctx, bs.state === "cancelled" ? "You cancelled the sign-in." : "It took too long, so I stopped waiting.", B.btn("Try again", ctx.act("browser.retry"), { kind: "ink", sm: true }));
    return B.sheet(ctx, '<div class="b-kicker">Sign in</div>' + title(bs.service, "in your browser") +
      '<div class="b-fakebrowser"><div class="b-fb-bar"><i></i><i></i><i></i><span class="b-mono">' + ctx.icon("lock", 12) + " " + esc(host) + "</span></div>" + page + "</div>" + '<div style="margin-top:14px">' + card + "</div>" +
      foot(B.btn(bs.state === "connected" ? "Done" : "Close", ctx.close("browser-signin"), { kind: bs.state === "connected" ? "ink" : "ghost" })), { id: "browser-signin", wide: true });
  }

  // ------------------------------------------------------------------ chat helpers: slash menu, hire
  function slashMenu(ctx) {
    const bot = ctx.params.bot || "cindro", filter = ctx.params.filter || "";
    const groups = Sim.slashItems(filter);
    const inner = '<div class="b-slash" role="listbox" aria-label="Commands">' + '<div class="b-slash-h"><span class="b-mono">/' + esc(filter) + "</span><span class=\"b-grow\"></span>" + B.ibtn("x", "Close", ctx.close("slash-menu"), "", 15) + "</div>" +
      (groups.length ? groups.map((g) => '<div class="b-label">' + esc(g.name) + "</div>" + g.items.slice(0, 6).map((it) => '<button type="button" role="option" class="b-slash-it" ' + ctx.act("chat.slashPick", { bot, item: it.item }) + ">" +
        (it.bot ? B.disc(ctx, it.bot, 24, { noGlow: true }) : '<span class="b-slash-ic">' + ctx.icon(g.name === "Skills" ? "wand" : g.name === "Brains" ? "brain" : "terminal", 15) + "</span>") + '<span class="b-mono">' + esc(it.label) + "</span><span class=\"b-small b-ellip\">" + esc(it.about || "") + "</span></button>").join("")).join("") :
        '<p class="b-small" style="padding:12px">Nothing starts with /' + esc(filter) + ". Keep typing to send it as a message.</p>") + "</div>";
    return ov(ctx, ctx.isAndroid ? "b-slashpos b-slashpos-phone" : "b-slashpos", inner);
  }
  const BODIES = ["blob", "star", "flower", "drop", "circle", "cloud", "clover"];
  const COLORS = ["#a855f7", "#ff9f1c", "#3b82f6", "#ec4899", "#14b8a6", "#22c55e", "#ef4444"];
  function hireSheet(ctx) {
    const h = ctx.state.hire;
    if (!h) return B.sheet(ctx, title("Hire a bot") + sub("Cindro suggests new bots when it sees work piling up.") + foot(B.btn("Suggest one", ctx.act("hire.open", {}), { kind: "ink" })), { id: "hire-sheet" });
    const d = h.draft;
    if (h.state === "born") {
      return B.sheet(ctx, '<div class="b-born2"><div class="b-burst2" aria-hidden="true">' + [0, 1, 2, 3, 4, 5, 6, 7].map((k) => '<i style="--k:' + k + ";--c:" + esc(d.color) + '"></i>').join("") + "</div>" + B.rawDisc(ctx, d.color, d.body, "happy", 120) + "</div>" +
        title("Say hi to", d.name) + sub(esc(d.name) + " will look after your " + esc(lowerFirst(d.role)) + ". It starts at Watch only.") +
        foot(B.btn("Open " + d.name + "'s chat", ctx.go("chat", { bot: h.bot }) + " " + ctx.close("hire-sheet"), { kind: "ink", icon: "message" })), { id: "hire-sheet", noClose: false });
    }
    const ed = (f, v) => ctx.act("hire.edit", { field: f, value: v });
    const waiting = h.state === "waiting-for-fingerprint";
    return B.sheet(ctx, '<div class="b-hire"><div class="b-hire-prev">' + B.rawDisc(ctx, d.color, d.body, "idle", 104) + '<p class="b-small">' + esc(h.why || "Cindro thinks this would help.") + "</p></div>" +
      '<div class="b-hire-form"><div class="b-kicker">A new bot</div>' +
      '<div class="b-field"><label for="b-hire-name">Name</label><input class="b-input" id="b-hire-name" maxlength="20" value="' + esc(d.name) + '" ' + ctx.input("hire.edit", { field: "name" }) + "></div>" +
      '<div class="b-field"><label for="b-hire-role">Looks after</label><input class="b-input" id="b-hire-role" maxlength="40" value="' + esc(d.role) + '" ' + ctx.input("hire.edit", { field: "role" }) + "></div>" +
      '<div class="b-field"><span class="b-label">Body</span><div class="b-bodies" role="group" aria-label="Body">' + BODIES.map((x) => '<button type="button" aria-pressed="' + (d.body === x) + '" aria-label="' + esc(x) + '" ' + ed("body", x) + ">" + ctx.face(d.color, x, "idle", 34, { shadow: 0, still: true }) + "</button>").join("") + "</div></div>" +
      '<div class="b-field"><span class="b-label">Colour</span><div class="b-swatches" role="group" aria-label="Colour">' + COLORS.map((c) => '<button type="button" class="b-swatch" style="--c:' + c + '" aria-label="Colour ' + c + '" aria-pressed="' + (d.color === c) + '" ' + ed("color", c) + "></button>").join("") + "</div></div>" +
      '<div class="b-field"><span class="b-label">Brain</span>' + B.seg([["ChatGPT · GPT-5 mini", "GPT-5 mini"], ["Claude · Sonnet", "Sonnet"], ["Local · llama3.1", "Local"]], d.brain, (v) => ed("brain", v), "Brain") + "</div>" +
      '<div><span class="b-label">It may use</span>' + willList(["Gmail · read only", "Drive · its own folder", "Asks before paying anything"], true) + "</div>" +
      (waiting ? '<span class="b-pend b-pend-big" role="status">' + ctx.icon("fingerprint", 16) + "Waiting for your fingerprint…</span>" : foot(B.btn("Hire " + d.name, ctx.act("hire.confirm"), { kind: "ink", icon: ctx.isAndroid ? "fingerprint" : "check" }) + B.btn("Not now", ctx.act("hire.dismiss"), { kind: "ghost" }))) +
      "</div></div>", { id: "hire-sheet", wide: true });
  }

  // ------------------------------------------------------------------ mode, confirm, tour, about, file offer, screening
  function modeChip(ctx) {
    const s = ctx.state, m = ctx.sel.mode();
    const inner = '<div class="b-kicker">Mode</div><p class="b-modebig">' + (m.name === "Free" ? "No mode, <em>free</em>" : esc(m.name) + (m.until ? " <em>until " + esc(ctx.fmt.time(m.until)) + "</em>" : "")) + "</p>" +
      '<p class="b-small">' + esc(m.reason || "") + (m.next ? " · then " + esc(m.next) : "") + "</p>" +
      (m.name !== "Free" ? '<p class="b-note" style="margin-top:10px">' + ctx.icon("hourglass", 14) + " " + B.n(s.modes.waited, "thing") + " waiting for you until it ends</p>" : "") +
      '<div class="b-label" style="margin-top:14px">Switch for an hour</div><div class="b-chips">' + s.modes.list.map((x) => B.chip(x.name, ctx.act("mode.switch", { id: x.id, minutes: 60 }), m.name === x.name)).join("") + "</div>" +
      foot((m.override ? B.btn("Back to my schedule", ctx.act("mode.clearOverride"), { kind: "soft", sm: true }) : "") + (m.name !== "Free" ? B.btn("End now", ctx.act("mode.end"), { kind: "ink", sm: true }) : "") + B.btn("Modes settings", ctx.go("set-modes") + " " + ctx.close("mode-chip"), { kind: "ghost", sm: true }));
    if (ctx.isAndroid || ctx.compact) return B.sheet(ctx, inner, { id: "mode-chip" });
    return ov(ctx, "b-poppos", '<div class="b-scrim b-scrim-clear" data-backdrop></div><div class="b-card b-pop" role="dialog" aria-label="Mode">' + inner + "</div>");
  }
  function confirmSheet(ctx) {
    const c = ctx.state.confirm;
    if (!c) return B.sheet(ctx, title("Done") + foot(B.btn("Close", ctx.close("confirm-sheet"), { kind: "ink" })), { id: "confirm-sheet" });
    let acts;
    if (c.state === "working") acts = '<p class="b-small" role="status">' + spin(ctx) + " Working on it…</p>";
    else if (c.state === "done") acts = B.proof(ctx, "Done");
    else if (c.state === "failed") acts = B.err(ctx, c.failText || "That didn't work. Nothing was changed.", B.btn("Close", ctx.act("confirm.no"), { kind: "soft", sm: true }));
    else acts = foot(B.btn(c.confirm, ctx.act("confirm.yes"), { kind: c.danger === false ? "ink" : "danger" }) + B.btn("Cancel", ctx.act("confirm.no"), { kind: "ghost" }));
    return B.sheet(ctx, '<div class="b-kicker">Check first</div>' + title(c.title) + (c.text ? sub(esc(c.text)) : "") + (c.thisWill.length ? '<div class="b-ov-body"><div class="b-label">This will</div>' + willList(c.thisWill) + "</div>" : "") + acts, { id: "confirm-sheet", sticky: c.state === "working" });
  }
  function coachTour(ctx) {
    const t = ctx.state.tour, step = t ? t.step : ctx.params.step || 0, st = Sim.TOUR[step] || Sim.TOUR[0];
    const dots = '<div class="b-tdots" aria-hidden="true">' + Sim.TOUR.map((x, i) => '<i class="b-tdot' + (i <= step ? " on" : "") + '"></i>').join("") + "</div>";
    return ov(ctx, "b-tour" + (st.target === "stop" ? " b-tour-stop" : ""), '<div class="b-scrim b-scrim-tour"></div><div class="b-card b-tourcard" role="dialog" aria-label="Tour">' +
      '<div class="b-kicker">Tour · ' + (step + 1) + " of " + Sim.TOUR.length + "</div>" + '<h2 class="b-serif">' + esc(st.title) + "</h2><p>" + esc(st.text) + "</p>" +
      '<div class="b-ov-foot">' + dots + '<span class="b-grow"></span>' + B.btn("Skip", ctx.act("tour.skip"), { kind: "ghost", sm: true }) + B.btn(step >= Sim.TOUR.length - 1 ? "Finish" : "Next", ctx.act("tour.next"), { kind: "ink", sm: true }) + "</div></div>");
  }
  function aboutDevice(ctx) {
    const remote = !!ctx.state.conn.client && ctx.isWindows;
    return B.sheet(ctx, '<div class="b-kicker">About this device</div>' + title(ctx.isAndroid ? "Some things live on" : "Some things live on", "your PC") +
      sub("Some settings only work on the PC that runs Cindro Core: hooks, updates, unlock approvals, Remote machines and webhooks. That keeps them safe if a phone is lost.") +
      '<div class="b-ov-body"><dl class="b-kv"><dt>Paired as</dt><dd>' + (ctx.isAndroid ? "Phone · Pixel 8" : remote ? "Remote PC · " + esc(ctx.state.conn.client.server) : "This PC · WORK-PC (Core runs here)") + "</dd><dt>Server words</dt><dd><b>maple · river · lantern · seven</b></dd></dl>" +
      '<p class="b-small">Check the server words match on your PC. If they ever change, Cindro tells you.</p></div>' +
      foot(B.btn("Got it", ctx.close("about-device"), { kind: "ink" }) + (ctx.isAndroid || remote ? B.btn("How to open it on the PC", ctx.act("ui.toast", { text: "On WORK-PC: open Cindro, then Settings" }), { kind: "ghost" }) : "")), { id: "about-device" });
  }
  function fileOffer(ctx) {
    const f = ctx.state.fileOffer;
    if (!f) return B.sheet(ctx, title("No file waiting") + foot(B.btn("Close", ctx.close("file-offer"), { kind: "ink" })), { id: "file-offer" });
    const b = ctx.sel.bot(f.bot);
    let acts;
    if (f.state === "too-big") acts = B.err(ctx, "It's too big for the phone (over 25 MB). It's saved on your PC instead.", B.btn("OK", ctx.act("file.offerAction", { v: "dismiss" }), { kind: "soft", sm: true }));
    else if (f.state === "offered") acts = foot(B.btn("Open", ctx.act("file.offerAction", { v: "open" }), { kind: "ink", icon: "external" }) + B.btn("Save", ctx.act("file.offerAction", { v: "save" }), { kind: "soft", icon: "download" }) + B.btn("Share", ctx.act("file.offerAction", { v: "share" }), { kind: "soft", icon: "share" }) + B.btn("Not now", ctx.act("file.offerAction", { v: "dismiss" }), { kind: "ghost" }));
    else acts = B.proof(ctx, { saved: "Saved to Downloads", shared: "Shared", opened: "Opened" }[f.state] || "Done");
    return B.sheet(ctx, '<div class="b-aphead">' + B.disc(ctx, b, 48) + '<div class="b-grow"><div class="b-kicker">' + esc(b ? b.name : "A bot") + " sent you a file</div><h2 class=\"b-apt\">" + esc(f.name) + "</h2></div></div>" +
      '<div class="b-filechip">' + ctx.icon("file", 22) + "<span><b>" + esc(f.name) + "</b><br><span class=\"b-small\">" + esc(f.size) + "</span></span></div>" + acts, { id: "file-offer" });
  }
  function screening(ctx) {
    const sc = ctx.state.screening;
    if (!sc) return B.sheet(ctx, title("No call") + foot(B.btn("Close", ctx.close("call-screening"), { kind: "ink" })), { id: "call-screening" });
    const b = ctx.sel.bot(sc.bot);
    const acts = sc.state === "screening" ? foot(B.btn("Take over", ctx.act("screen.takeOver"), { kind: "ink", icon: "call" }) + B.btn("End", ctx.act("screen.end"), { kind: "soft", icon: "call-end" }) + B.btn("Block", ctx.act("screen.block"), { kind: "danger", icon: "x-circle" })) :
      sc.state === "you-took-over" ? foot('<span class="b-pend b-pend-big">' + ctx.icon("headphones", 16) + "You're on the call</span>" + B.btn("Hang up", ctx.act("screen.end"), { kind: "danger", icon: "call-end" })) : B.proof(ctx, "Call ended");
    return B.sheet(ctx, '<div class="b-aphead">' + B.disc(ctx, b, 52) + '<div class="b-grow"><div class="b-kicker">' + (sc.state === "ended" ? "Screened" : "Live · " + esc(ctx.fmt.dur((ctx.now - sc.startedAt) / 1000))) + '</div><h2 class="b-apt">' + esc(b.name) + " is screening " + esc(sc.from.replace(/^Unknown /, "")) + "</h2></div></div>" +
      '<div class="b-transcriptbox" data-autoscroll="screen">' + sc.transcript.map((t, i) => '<p data-key="st-' + i + '"><b>' + esc(t.who) + "</b> " + esc(t.text) + "</p>").join("") + "</div>" + acts, { id: "call-screening" });
  }

  // ------------------------------------------------------------------ Android system surfaces
  function shade(ctx) {
    const s = ctx.state, groups = {};
    s.notifications.forEach((n) => { (groups[n.channel] = groups[n.channel] || []).push(n); });
    const tiles = [["Wi-Fi", "wifi", true, ""], ["Bluetooth", "bluetooth", true, ""], ["Torch", "flashlight", false, ""], ["Talk to Cindro", "mic", true, ctx.act("qs.tap")]];
    const note = (n) => { const locked = s.phone.locked && (n.channel === "Needs you" || n.approval); const has = (l) => (n.actions || []).slice(0, 2).some((a) => a.label === l);
      return '<div class="b-snote' + (n.ongoing ? " ongoing" : "") + '" data-key="sn-' + esc(n.id) + '"><button type="button" class="b-hu-main" ' + ctx.act("notification.open", { id: n.id }) + ">" + B.disc(ctx, n.bot, 38, { still: true }) +
        '<span class="b-grow"><small>Cindro · ' + esc(ctx.fmt.ago(n.at)) + "</small><strong>" + esc(locked ? B.botName(ctx, n.bot) + " needs your OK" : n.title) + "</strong><span>" + esc(locked ? "Unlock to see what it is" : n.text || "") + "</span></span></button>" +
        '<div class="b-hu-acts">' + (n.actions || []).slice(0, 2).map((a, i) => B.btn(a.label, ctx.act(a.act, Object.assign({ id: n.id }, a.arg || {})), { kind: i ? "soft" : "ink", sm: true })).join("") +
        (n.ongoing ? "" : (has("Later") ? "" : B.btn("Later", ctx.act("notification.later", { id: n.id }), { kind: "ghost", sm: true })) + (has("Not important") ? "" : B.btn("Not important", ctx.act("notification.notImportant", { id: n.id }), { kind: "ghost", sm: true }))) + "</div></div>"; };
    return ov(ctx, "b-shade", '<div class="b-shade-in"><div class="b-shade-top"><span class="b-serif b-shade-time">' + esc(ctx.fmt.clock(s.clock.now)) + '</span><span class="b-small">' + esc(ctx.fmt.longDay(s.clock.now)) + "</span><span class=\"b-grow\"></span>" + B.ibtn("chevron-up", "Close", ctx.act("shade.close"), "", 20) + "</div>" +
      '<div class="b-qtiles">' + tiles.map((t) => '<button type="button" class="b-qtile' + (t[2] ? " on" : "") + '" ' + (t[3] || 'aria-disabled="true"') + ">" + ctx.icon(t[1], 20) + "<span>" + esc(t[0]) + "</span></button>").join("") + "</div>" +
      '<div class="b-ongoing">' + B.disc(ctx, "cindro", 32, { still: true }) + '<div class="b-grow"><b>Cindro connected</b><div class="b-small">' + esc(B.botName(ctx, "forge") + " · " + ctx.sel.activity("forge").text) + "</div></div>" + B.btn("Stop all", ctx.hold("stop.all", null, "stop everything"), { kind: "stop", sm: true, hold: true, icon: "stop" }) + "</div>" +
      Object.keys(groups).map((g) => '<div class="b-shade-group"><h3 class="b-kicker">' + esc(g) + "</h3>" + groups[g].map(note).join("") + "</div>").join("") +
      (s.notifications.length ? '<div class="b-acts-end">' + B.btn("Clear all", ctx.act("notification.clear"), { kind: "ghost", sm: true }) + "</div>" : '<p class="b-small" style="text-align:center;padding:20px">No notifications</p>') + "</div>");
  }
  function lockApproval(ctx) {
    const a = ctx.state.approvals.find((x) => x.id === ctx.params.id) || ctx.state.approvals.find((x) => x.state === "pending");
    if (!a) return ov(ctx, "b-syssheet", '<div class="b-sheet">' + title("Nothing to approve") + foot(B.btn("Close", ctx.close("an-lock-approval"), { kind: "ink" })) + "</div>");
    return ov(ctx, "b-syssheet", '<div class="b-scrim b-scrim-bottom" data-backdrop><div class="b-sheet b-apsheet"><div class="b-kicker">' + ctx.icon("lock", 12) + " On the lock screen</div>" + approvalBody(ctx, a) + "</div></div>");
  }
  function fingerprint(ctx) {
    const p = ctx.state.proof;
    if (!p) return ov(ctx, "b-syssheet", '<div class="b-fp">' + B.proof(ctx, "Done") + "</div>");
    const msg = { prompt: ["Touch the sensor", ""], recognised: ["Recognised", "ok"], failed: ["Not recognised · Try again", "bad"], "key-changed": ["Your fingerprint key changed", "bad"], "set-pin": ["Set a recovery PIN first", "bad"], "needs-pin": ["Use your recovery PIN", ""], "wrong-pin": ["Wrong PIN", "bad"], "locked-out": ["Locked for 30 minutes", "bad"] }[p.state] || ["Touch the sensor", ""];
    const extra = p.state === "key-changed" ? B.btn("Set up fingerprint again", ctx.act("proof.cancel") + " " + ctx.go("phone-setup"), { kind: "ink", sm: true }) : p.state === "set-pin" ? B.btn("Set a recovery PIN", ctx.act("proof.cancel") + " " + ctx.go("set-vault", { focus: "pin" }), { kind: "ink", sm: true }) : "";
    return ov(ctx, "b-syssheet", '<div class="b-scrim b-scrim-bottom"><div class="b-fp" role="dialog" aria-label="Confirm it\'s you"><p class="b-kicker">Confirm it\'s you</p><h2 class="b-serif">' + esc(p.reason) + "</h2>" +
      '<button type="button" class="b-fpbtn ' + msg[1] + '" ' + ctx.act("proof.touch") + ' aria-label="Touch the fingerprint sensor">' + ctx.icon(msg[1] === "ok" ? "check" : "fingerprint", 44) + "</button>" +
      '<p class="b-fpmsg ' + msg[1] + '" role="status">' + esc(msg[0]) + "</p>" + extra +
      '<div class="b-ov-foot">' + B.btn("Use device PIN", ctx.act("proof.devicePin"), { kind: "ghost", sm: true }) + '<span class="b-grow"></span>' + (ctx.detailed ? B.btn("Fail once", ctx.act("proof.fail"), { kind: "ghost", sm: true }) : "") + B.btn("Cancel", ctx.act("proof.cancel"), { kind: "ghost", sm: true }) + "</div></div></div>");
  }
  function unlockDesktop(ctx) {
    const l = ctx.state.lock;
    const body = l.state === "unlocked" ? B.proof(ctx, "WORK-PC is unlocked") : l.state === "denied" ? B.err(ctx, "You said no. WORK-PC stays locked.") :
      '<dl class="b-kv"><dt>Where</dt><dd>WORK-PC · Chicago</dd><dt>Asked</dt><dd>just now</dd></dl><div class="b-codeline">' + countRing(ctx, l.expiresAt || ctx.now + 60000, 60, 56) + '<span class="b-small">Expires if you do nothing</span></div>' +
      foot(B.btn("Approve", ctx.act("unlock.approve"), { kind: "ink", icon: "fingerprint", lg: true }) + B.btn("Deny", ctx.act("unlock.deny"), { kind: "soft", lg: true }));
    return ov(ctx, "b-syssheet", '<div class="b-scrim b-scrim-bottom" data-backdrop><div class="b-sheet">' + B.ibtn("x", "Close", ctx.close("an-unlock-desktop"), "b-x") + '<div class="b-kicker">Someone is at your PC</div>' + title("Unlock Cindro on", "WORK-PC?") + '<div class="b-ov-body">' + body + "</div></div></div>");
  }
  function qsTile(ctx) {
    const v = ctx.state.voiceSession, listening = v.state === "listening", st = ctx.params.state || "idle";
    return ov(ctx, "b-shade b-qs", '<div class="b-shade-in"><div class="b-qtiles">' + [["Wi-Fi", "wifi", true], ["Bluetooth", "bluetooth", true], ["Torch", "flashlight", false]].map((t) => '<span class="b-qtile' + (t[2] ? " on" : "") + '">' + ctx.icon(t[1], 20) + "<span>" + t[0] + "</span></span>").join("") +
      '<button type="button" class="b-qtile on b-qtile-c" ' + ctx.act("qs.tap") + ">" + ctx.icon("mic", 20) + "<span>Cindro</span></button></div>" +
      (st === "listening" || listening ? '<div class="b-qslisten">' + B.disc(ctx, "cindro", 64) + '<p class="b-serif b-qsword">' + (v.state === "no-mic" ? "No microphone" : listening ? "Listening…" : v.state === "speaking" ? "Speaking" : "Tap the tile to talk") + "</p>" +
        (v.captions && v.captions.length ? '<p class="b-small">' + esc(v.captions.join(" ")) + "</p>" : "") + (v.reply ? '<p>' + esc(v.reply) + "</p>" : "") +
        '<div class="b-acts">' + (listening ? B.btn("Done talking", ctx.act("voice.holdEnd", {}), { kind: "ink", sm: true }) : "") + B.btn("Open Cindro", ctx.act("qs.longPress"), { kind: "soft", sm: true }) + B.btn("Stop", ctx.act("voice.close"), { kind: "ghost", sm: true }) + "</div></div>" :
        '<p class="b-small" style="padding:14px">Tap Cindro to talk. Long-press to open the app.</p>' + '<div class="b-acts" style="padding:0 14px 14px">' + B.btn("Long-press", ctx.act("qs.longPress"), { kind: "soft", sm: true }) + "</div>") +
      '<div class="b-acts-end" style="padding:0 10px 10px">' + B.ibtn("chevron-up", "Close", ctx.close("an-qs-tile"), "", 20) + "</div></div>");
  }
  function shareTarget(ctx) {
    const s = ctx.state, what = ctx.params.what || "Screenshot from Chrome", pick = B.view(ctx, "shareBot", "scout");
    const off = s.conn.state !== "online";
    return ov(ctx, "b-syssheet", '<div class="b-scrim b-scrim-bottom" data-backdrop><div class="b-sheet"><div class="b-kicker">Share</div>' + title("Send to a", "bot") +
      '<div class="b-filechip">' + ctx.icon("image", 22) + "<span><b>" + esc(what) + "</b></span></div>" +
      '<div class="b-sharebots" role="group" aria-label="Pick a bot">' + ctx.sel.bots().map((b) => '<button type="button" class="b-sharebot" aria-pressed="' + (pick === b.id) + '" ' + B.tab("shareBot", b.id) + ">" + B.disc(ctx, b, 48, { noGlow: true }) + "<span>" + esc(b.name) + "</span></button>").join("") + "</div>" +
      '<form ' + ctx.act("share.send", { bot: pick, what }) + '><label class="b-label" for="b-share-note">Add a note (optional)</label><input class="b-input" id="b-share-note" name="note" placeholder="Like “add this to the monitor list”">' +
      (off ? '<p class="b-small b-t-amber" style="margin-top:8px">You\'re offline. It sends when you\'re back.</p>' : "") + foot(B.btn("Send to " + B.botName(ctx, pick), "", { kind: "ink", type: "submit", icon: "send" }) + B.btn("Cancel", ctx.close("an-share-target"), { kind: "ghost" })) + "</form></div></div>");
  }
  function incoming(ctx) {
    const inc = ctx.state.incoming, b = ctx.sel.bot(inc ? inc.bot : "echo");
    if (!inc) return ov(ctx, "b-callfull", '<div class="b-callfull-in">' + B.disc(ctx, b, 120, { noGlow: true }) + '<h2 class="b-serif">Missed call</h2><p>' + esc(b.name) + " tried to call you.</p>" + foot(B.btn("Call back", ctx.act("call.bot", { bot: b.id }) + " " + ctx.close("an-incoming-call"), { kind: "ink", icon: "call" }) + B.btn("Close", ctx.close("an-incoming-call"), { kind: "ghost" })) + "</div>");
    return ov(ctx, "b-callfull", '<div class="b-callfull-in"><p class="b-kicker">Incoming call · ' + esc(ctx.fmt.dur((ctx.now - inc.at) / 1000)) + "</p>" + '<div class="b-ringface">' + B.disc(ctx, b, 132) + "</div>" +
      '<h2 class="b-serif">' + esc(inc.from) + " is calling</h2><p>Dentist moved your cleaning</p>" +
      '<div class="b-callbtns"><button type="button" class="b-cbig b-cbig-no" ' + ctx.act("call.decline") + ' aria-label="Decline">' + ctx.icon("call-end", 28) + "</button>" +
      '<button type="button" class="b-cbig b-cbig-yes" ' + ctx.act("call.accept") + ' aria-label="Accept">' + ctx.icon("call", 28) + "</button></div>" +
      '<div class="b-label" style="text-align:center">Reply with a text</div><div class="b-chips" style="justify-content:center">' + ["Can't talk now, text me", "Call you in 10", "On my way"].map((t) => B.chip(t, ctx.act("call.replyText", { text: t }))).join("") + "</div></div>");
  }

  Sim.extendLook("b", {
    overlays: {
      "connection-banner": connection, "error-card": errorCard, "approval-sheet": approvalSheet, "stop-everything": stopEverything, "lock-gate": lockGate,
      "driving-overlay": driving, "consent-prompt": consent, "win-tray-menu": trayMenu, "win-toast": winToast, "summon-bar": summon, "popout-card": popout,
      "pair-sheet": pairSheet, "browser-signin": browserSignin, "slash-menu": slashMenu, "hire-sheet": hireSheet, "mode-chip": modeChip, "confirm-sheet": confirmSheet,
      "coach-tour": coachTour, "about-device": aboutDevice, "file-offer": fileOffer, "call-screening": screening,
      "an-shade": shade, "an-lock-approval": lockApproval, "an-fingerprint": fingerprint, "an-unlock-desktop": unlockDesktop, "an-qs-tile": qsTile, "an-share-target": shareTarget, "an-incoming-call": incoming,
    },
  });
})();
