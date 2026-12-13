// Look B · Paper — first run: wake, connect (Windows), core-unreachable, the setup chat, phone scanner and phone setup.
(function () {
  "use strict";
  const Sim = window.Sim, B = Sim.B, esc = B.esc;

  function cindro(ctx) { return ctx.sel.bot("cindro") || { id: "cindro", color: "#f4f4f5", body: "blob", name: "Cindro" }; }
  function bigFace(ctx, size, state) {
    const b = cindro(ctx);
    return '<span class="b-disc" style="--c:' + esc(b.color) + ";width:" + size + "px;height:" + size + 'px">' + ctx.face(b.color, b.body, state || "idle", Math.round(size * 0.82), { shadow: 0 }) + "</span>";
  }
  function bar(ctx, title) {
    // a thin top bar for chromeless phone screens is drawn by the OS frame; on Windows the frame adds window buttons
    return title ? '<p class="b-kicker" style="text-align:center">' + esc(title) + "</p>" : "";
  }

  // ------------------------------------------------------------------ wake
  function wake(ctx) {
    const w = ctx.state.wake;
    const err = w.state === "error";
    const steps = '<ol class="b-wake-steps" aria-live="polite">' + w.steps.map((t, i) => {
      const done = i < w.step, cur = i === w.step && w.state === "playing";
      const bad = err && i === w.step;
      return '<li class="' + (done ? "done" : cur ? "cur" : "") + '" data-key="ws-' + i + '">' + (done ? ctx.icon("check", 15) : cur ? ctx.icon("spinner", 15) : bad ? ctx.icon("alert", 15) : '<span style="width:15px"></span>') + esc(t) + "</li>";
    }).join("") + "</ol>";
    const errBox = err ? '<div style="max-width:420px">' + B.err(ctx, w.error === "no-token" ? "Cindro couldn't sign in. The pairing key on this device is missing or old." : "Cindro Core didn't answer. It may be off, or this device is not on your Tailscale.",
      (w.error === "no-token" ? B.btn("Sign in again", ctx.act("wake.fix"), { kind: "ink", sm: true }) : B.btn("Try again", ctx.act("wake.retry"), { kind: "ink", sm: true }) + B.btn("Find my server", ctx.act("conn.findServer"), { kind: "soft", sm: true }))) + "</div>" : "";
    return '<div class="' + B.cls(ctx, "b-wake") + '"' + B.featAttr(ctx) + '><div class="b-wake-face">' + bigFace(ctx, ctx.isAndroid ? 150 : 190, err ? "sleeping" : w.state === "done" ? "happy" : "idle") + "</div>" +
      '<h1 class="b-serif" style="font-size:' + (ctx.isAndroid ? 40 : 54) + 'px;line-height:1">' + (err ? "Something's in the way" : w.state === "done" ? "Hello" : "Waking up") + "</h1>" + steps + errBox +
      '<div class="b-acts" style="justify-content:center">' + (w.state === "playing" ? B.btn("Skip", ctx.act("wake.skip"), { kind: "ghost", sm: true }) : "") +
      (w.state !== "playing" && !err ? B.btn("Play it again", ctx.act("wake.play", { next: w.next || "home" }), { kind: "soft", sm: true, icon: "refresh" }) + B.btn("Go on", ctx.go(w.next || "home"), { kind: "ink", sm: true }) : "") + "</div>" +
      '<p class="b-tiny">' + B.link("Turn the wake-up off", ctx.act("wake.off"), true) + "</p></div>";
  }

  // ------------------------------------------------------------------ connect (Windows: run here or connect to my Core)
  const LEND = [["files", "Files in Documents and Downloads", "folder"], ["desktop", "A desktop of their own", "desktop"], ["coding", "Claude Code and Codex", "code"], ["realScreen", "Your real screen", "eye"]];
  function connect(ctx) {
    const c = ctx.state.connect, s = ctx.state;
    let body = "";
    const st = c.state;
    if (st === "choose-mode") {
      body = B.head("Where does", "Cindro live?", "Cindro Core is the always-on part that runs your bots. Run it here, or use one you already have.") +
        '<div class="b-grid2" style="gap:16px;margin-top:8px">' +
        '<button type="button" class="b-card b-choice" ' + ctx.act("connect.mode", { mode: "standalone" }) + ">" + B.ico(ctx, "desktop") + "<b>Run Cindro on this PC</b><span class=\"b-small\">Simplest. Your bots live here and work while this PC is on.</span></button>" +
        '<button type="button" class="b-card b-choice" ' + ctx.act("connect.mode", { mode: "client" }) + ">" + B.ico(ctx, "server") + "<b>Connect to my Cindro Core</b><span class=\"b-small\">It already runs on another machine, like a home server. This PC becomes a window onto it.</span></button></div>" +
        (s.conn.client ? '<p class="b-small" style="margin-top:18px">Connected to ' + esc(s.conn.client.server) + ". " + B.link("Forget this server", ctx.act("connect.forget")) + "</p>" : "");
    } else if (st === "switching-mode") {
      body = '<div class="b-empty">' + ctx.icon("spinner", 30) + '<p class="b-serif">' + esc(c.switchText || "Restarting…") + '</p><p class="b-small">This takes a few seconds.</p></div>';
    } else if (st === "searching") {
      body = B.head("Finding", "your server", "Looking on your Tailscale network…") + '<div class="b-card b-card-pad"><ul class="b-checks">' + ["Asking Tailscale for your machines", "Checking which ones run Cindro Core"].map((t) => "<li>" + '<span class="b-ck">' + ctx.icon("spinner", 14) + "</span>" + esc(t) + "</li>").join("") + "</ul></div>";
    } else if (st === "tailscale-missing") {
      body = B.head("Tailscale", "is off", "Cindro reaches your server over Tailscale, a private network between your own devices.") +
        B.card('<p>Open Tailscale and sign in, then come back. Nothing else to set up.</p><div class="b-acts" style="margin-top:14px">' + B.btn("Open Tailscale", ctx.act("connect.openTailscale"), { kind: "ink", icon: "external" }) + B.btn("Type the address instead", ctx.act("connect.address", { address: "homebox" }), { kind: "soft" }) + "</div>");
    } else if (st === "found") {
      const list = s.servers.slice().sort((a, b) => (b.reachable ? 1 : 0) - (a.reachable ? 1 : 0));
      body = B.head("Pick", "your server", "Machines on your Tailscale. The ones that answer are first.") +
        '<div class="b-card"><div class="b-rows">' + list.map((x) => {
          const sub = x.reachable ? (x.core ? "Runs Cindro Core · " + x.ms + " ms" : "Answers, but Cindro Core isn't running there") : "Offline";
          return x.reachable && x.core ? B.rowBtn({ key: "sv-" + x.name, lead: B.ico(ctx, "server"), t: x.name, s: sub, r: ctx.icon("chevron-right", 18) }, ctx.act("connect.pick", { server: x.name })) :
            B.row({ key: "sv-" + x.name, lead: B.ico(ctx, x.reachable ? "server" : "wifi-off"), t: x.name, s: sub, r: B.tag(x.reachable ? "No Core" : "Offline", x.reachable ? "" : "line") });
        }).join("") + "</div></div>" +
        '<form class="b-card b-card-pad" style="margin-top:14px;display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap" ' + ctx.act("connect.address") + '><label class="b-field b-grow"><span>Type it instead</span><input class="b-input" name="address" placeholder="homebox or 100.84.12.7" autocomplete="off"></label>' + B.btn("Next", "", { kind: "ink", type: "submit" }) + "</form>";
    } else if (st === "enter-code" || st === "wrong-code" || st === "pairing") {
      const name = (c.server && c.server.name) || "your server";
      body = B.head("Pair with", name, "On " + name + ", open Settings › Devices › Add a computer. It shows a 6-digit code.") +
        '<form class="b-card b-card-pad" ' + ctx.act("connect.code") + ' style="display:flex;flex-direction:column;gap:14px;max-width:520px">' +
        '<label class="b-field"><span>Pairing code</span><input class="b-input b-codein" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="000 000"' + (st === "pairing" ? " disabled" : "") + "></label>" +
        (st === "wrong-code" ? B.err(ctx, c.error || "That code didn't work.") : "") +
        '<div class="b-acts">' + (st === "pairing" ? B.btn("Pairing…", "", { kind: "ink", icon: "spinner", disabled: true }) : B.btn("Pair", "", { kind: "ink", type: "submit" })) + B.btn("Back", ctx.act("connect.find"), { kind: "ghost" }) + "</div>" +
        '<p class="b-tiny">Try a real-looking code like 482 913. 000 000 shows the wrong-code state.</p></form>';
    } else if (st === "lend") {
      body = B.head("What may bots", "use here?", "These are about this computer only. You can change them later in Settings › This device.") +
        '<div class="b-card"><div class="b-rows">' + LEND.map((l) => B.row({ key: "ln-" + l[0], lead: B.ico(ctx, l[2]), t: l[1], s: l[0] === "realScreen" ? "Bots ask every time before they look" : "",
          r: B.tri(c.lend[l[0]], (v) => ctx.act("connect.lend", { key: l[0], value: v }), l[1], { values: l[0] === "realScreen" ? [["off", "Never"], ["ask", "Ask"]] : [["off", "Never"], ["ask", "Ask"], ["on", "Yes"]] }) })).join("") + "</div></div>" +
        '<div class="b-acts" style="margin-top:16px">' + B.btn("Finish", ctx.act("connect.finish"), { kind: "ink", lg: true }) + "</div>";
    } else if (st === "paired") {
      body = '<div class="b-empty">' + bigFace(ctx, 96, "happy") + '<p class="b-serif">Streaming from ' + esc((s.conn.client && s.conn.client.server) || "cindro-core") + '</p><p class="b-small">' + esc(ctx.sel.connection().pill) + "</p>" + B.btn("Open Home", ctx.go("home"), { kind: "ink" }) + "</div>";
    } else if (st === "identity-changed") {
      body = B.head("This isn't", "the same server", "") + '<div class="b-card b-card-pad">' + B.err(ctx, "This server is not the one you paired with. Its key changed. If you rebuilt it, pair again. If not, someone may be pretending to be it.",
        B.btn("Pair again", ctx.act("connect.pairAgain"), { kind: "ink", sm: true }) + B.btn("Forget it", ctx.act("connect.forget"), { kind: "ghost", sm: true })) + "</div>";
    }
    const stepNo = { "choose-mode": 1, searching: 2, "tailscale-missing": 2, found: 2, "enter-code": 3, "wrong-code": 3, pairing: 3, lend: 4 }[st];
    return '<div class="' + B.cls(ctx, "b-page b-narrow") + '"' + B.featAttr(ctx) + ' style="max-width:820px;margin:0 auto;padding-top:28px">' +
      (stepNo ? '<p class="b-kicker">Step ' + stepNo + " of 4</p>" : "") + body + "</div>";
  }

  // ------------------------------------------------------------------ core unreachable
  function coreUnreachable(ctx) {
    const c = ctx.sel.connection(), s = ctx.state;
    const where = s.conn.client ? s.conn.client.server : "cindro-core";
    const reason = c.noToken ? "This device isn't signed in to Cindro Core any more." : ctx.isAndroid ? "Your phone can't reach " + where + " on Tailscale." : s.conn.client ? "This PC can't reach " + where + " on Tailscale." : "Cindro Core on this PC isn't answering.";
    const counting = c.state === "reconnecting";
    return '<div class="' + B.cls(ctx, "b-wake") + '"' + B.featAttr(ctx) + ">" + '<div style="filter:grayscale(1);opacity:.65">' + bigFace(ctx, ctx.isAndroid ? 120 : 150, "sleeping") + "</div>" +
      '<h1 class="b-serif" style="font-size:' + (ctx.isAndroid ? 34 : 46) + 'px;line-height:1.05;max-width:560px">cindro-core isn\'t reachable</h1>' +
      '<p class="b-lede" style="max-width:460px">' + esc(reason) + "</p>" +
      '<p class="b-small" role="status">' + (c.state === "online" ? "Connected again." : c.state === "connecting" ? ctx.icon("spinner", 14) + " Trying now…" : counting ? "Trying again in " + c.retryIn + " s" : "Tried 3 times. Press Retry when you've checked.") + "</p>" +
      '<div class="b-acts" style="justify-content:center">' + (c.noToken ? B.btn("Sign in again", ctx.act("conn.noToken", { on: false }), { kind: "ink" }) : B.btn("Retry now", ctx.act("conn.retry"), { kind: "ink", icon: "refresh" })) +
      B.btn("Find my server", ctx.act("conn.findServer"), { kind: "soft", icon: "search" }) + B.btn("Check Tailscale", ctx.act("conn.openTailscale"), { kind: "soft", icon: "external" }) + "</div>" +
      '<p class="b-tiny" style="max-width:420px">You can still look around. Pages show what they last knew, marked with their age.</p>' +
      '<div class="b-acts" style="justify-content:center">' + B.btn("Peek at Home", ctx.go("home"), { kind: "ghost", sm: true }) + B.btn("Peek at Inbox", ctx.go("inbox-needs-you"), { kind: "ghost", sm: true }) + "</div></div>";
  }

  // ------------------------------------------------------------------ setup chat
  const S = (ctx) => ctx.state.setup;
  function btnFor(ctx, c, b, extra) {
    const a = ctx.act("setup.pick", Object.assign({ card: c.id, v: b.v }, extra || {}));
    const dis = b.disabled || c.status !== "open";
    if (b.kind === "chip") return B.chip(b.label, a, null, dis);
    if (b.kind === "fingerprint") return '<button type="button" class="b-fingerbtn"' + (dis ? " disabled" : "") + " " + a + ">" + ctx.icon("fingerprint", 22) + esc(b.label) + "</button>";
    const kind = b.kind === "primary" ? "ink" : b.kind === "later" ? "ghost" : "soft";
    return '<button type="' + (b.submit ? "submit" : "button") + '" class="b-btn b-btn-' + kind + ' b-btn-sm"' + (dis ? " disabled" : "") + " " + (b.submit ? "" : a) + "><span>" + esc(b.label) + "</span></button>";
  }
  function acts(ctx, c, filter) {
    const bs = (c.buttons || []).filter(filter || (() => true));
    if (!bs.length || c.status === "done") return "";
    return '<div class="b-acts">' + bs.map((b) => btnFor(ctx, c, b)).join("") + "</div>";
  }
  function checks(ctx, rows) {
    return '<ul class="b-checks">' + rows.map((r, i) => {
      const ok = r.state === "ok", no = r.state === "no";
      return '<li class="' + (ok ? "ok" : no ? "no" : "") + '" data-key="ck-' + i + '"><span class="b-ck">' + ctx.icon(ok ? "check" : no ? "minus" : r.state === "ringing" ? "phone" : "spinner", 13) + "</span><span>" + esc(r.label) + "</span>" + (r.value ? '<span class="b-tiny">' + esc(r.value) + "</span>" : "") + "</li>";
    }).join("") + "</ul>";
  }
  function sw(ctx, c, it, label) {
    return B.row({ key: "tg-" + it.key, t: label || it.label, s: it.demo ? it.demoText : "", r: (c.type === "perms" ? B.btn(it.demo ? "Showing…" : "Show me", ctx.act("setup.toggle", { card: c.id, key: it.key, demo: true }), { kind: "ghost", sm: true, icon: it.demo ? "spinner" : "play", disabled: c.status !== "open" || it.demo }) : "") +
      B.switch(it.on, c.status === "open" ? ctx.act("setup.toggle", { card: c.id, key: it.key }) : "disabled", it.label) });
  }
  function scard(ctx, c) {
    const s = S(ctx);
    const focus = s.focus && s.focus.card === c.id;
    const done = c.status === "done", later = c.status === "later";
    let inner = "";
    const title = c.title ? "<h3>" + esc(c.title) + "</h3>" : "";
    const text = c.text ? '<p class="b-small" style="font-size:15px">' + esc(c.text) + "</p>" : "";
    const pill = c.pill ? '<span class="b-saved">' + ctx.icon("check", 14) + esc(c.pill) + "</span>" : "";
    const t = c.type;
    if (t === "name") {
      const fid = c.fieldId || "setup-name";
      inner = done ? '<p class="b-serif" style="font-size:24px">' + esc(s.name || "No name, that's fine") + "</p>" :
        '<form style="display:flex;gap:10px;align-items:center;flex-wrap:wrap" ' + ctx.act("setup.pick", { card: c.id, v: "ok" }) + '><label class="b-sr" for="' + esc(fid) + '">Your name</label><input class="b-input b-grow" id="' + esc(fid) + '" name="name" autocomplete="given-name" placeholder="' + esc(c.placeholder || "Your name") + '" maxlength="40" style="min-width:180px">' + B.btn("Continue", "", { kind: "ink", type: "submit" }) + "</form>";
    } else if (t === "detect" || t === "local-model" || t === "laptop" || t === "test-call" || t === "move" || t === "github" || t === "claude-signin" || t === "use-found") {
      if (t === "use-found") inner = '<p class="b-serif" style="font-size:22px">Use what\'s already signed in?</p>';
      inner += title + text + (c.rows && c.rows.length ? checks(ctx, c.rows) : "") + pill + (c.error ? B.err(ctx, c.error) : "") + acts(ctx, c);
    } else if (t === "proof") {
      inner = title;
    } else if (t === "brain") {
      inner = title + text + '<div class="b-tiles">' + c.tiles.map((x) => '<button type="button" class="b-tile" aria-pressed="' + (c.picked === x.v) + '"' + (c.status !== "open" ? " disabled" : "") + " " + ctx.act("setup.pick", { card: c.id, v: x.v }) + "><b>" + esc(x.title) + "</b><span>" + esc(x.sub) + "</span></button>").join("") + "</div>";
    } else if (t === "device-code") {
      const left = Math.max(0, (c.expiresAt - ctx.now) / 1000), expired = left <= 0 && c.state === "waiting";
      inner = title + text + (c.state === "signed-in" ? pill :
        '<div style="display:flex;align-items:center;gap:16px;flex-wrap:wrap"><span class="b-codebig" aria-label="Code ' + esc(c.code.split("").join(" ")) + '">' + esc(c.code) + "</span>" +
        (B.plus(ctx) && !expired ? B.ring(Math.round(100 * left / (c.total || 900)), 40, "", "Time left") : "") + '<span class="b-tiny">' + (expired ? "This code expired" : "Works for " + esc(ctx.fmt.left(c.expiresAt))) + "</span></div>" +
        (c.error ? B.err(ctx, c.error) : "") +
        (expired ? '<div class="b-acts">' + B.btn("Get a new code", ctx.act("setup.pick", { card: c.id, v: "newcode" }), { kind: "ink", sm: true }) + "</div>" :
          '<div class="b-acts">' + (c.buttons || []).map((b) => b.v === "open" && !b.disabled ? '<button type="button" class="b-btn b-btn-ink b-btn-sm" ' + ctx.copy(c.code) + " " + ctx.act("setup.pick", { card: c.id, v: "open" }) + ">" + ctx.icon("copy", 15) + "<span>" + esc(b.label) + "</span></button>" : btnFor(ctx, c, b)).join("") + "</div>"));
    } else if (t === "vault") {
      const fid = (c.fieldId || "setup-secret") + "-" + c.id;
      if (c.saved) inner = title + '<span class="b-saved">' + ctx.icon("lock", 14) + esc(c.saved.label) + " key saved · …" + esc(c.saved.tail) + "</span>";
      else if (c.caught) inner = '<div class="b-tk-h">' + B.ico(ctx, "lock", true) + "<b>" + esc(c.title || "A key") + '</b></div><div class="b-vault"><span class="b-mono" aria-label="Key ending in ' + esc(c.tail) + '">•••• •••• ' + esc(c.tail) + '</span></div><p class="b-small">' + esc(c.hint) + "</p>" + acts(ctx, c);
      else inner = '<div class="b-tk-h">' + B.ico(ctx, "lock", true) + "<h3>" + esc(c.title) + "</h3></div>" +
        '<form style="display:flex;flex-direction:column;gap:10px" ' + ctx.act("setup.pick", { card: c.id, v: "save" }) + ">" +
        (c.providers ? '<label class="b-field"><span>Which service</span><select class="b-input" name="provider">' + c.providers.map((p) => "<option" + (p === c.provider ? " selected" : "") + ">" + esc(p) + "</option>").join("") + "</select></label>" : "") +
        '<label class="b-sr" for="' + esc(fid) + '">Key</label><div class="b-vault">' + ctx.icon("key", 17) + '<input id="' + esc(fid) + '" name="secret" type="password" autocomplete="off" spellcheck="false" placeholder="Paste the key">' + B.btn("Save", "", { kind: "ink", sm: true, type: "submit", icon: "lock" }) + "</div>" +
        '<p class="b-small">' + ctx.icon("shield", 13) + " " + esc(c.hint) + "</p></form>" + acts(ctx, c, (b) => b.v !== "save");
    } else if (t === "uses") {
      inner = '<div class="b-qchips" role="group" aria-label="What you want Cindro for">' + c.chips.map((x) => B.chip(x.label, c.status === "open" ? ctx.act("setup.toggle", { card: c.id, key: x.key }) : "", x.on, c.status !== "open")).join("") + "</div>" + acts(ctx, c);
    } else if (t === "google") {
      inner = title + text + '<div class="b-rows">' + c.toggles.map((x) => sw(ctx, c, x)).join("") + "</div>" + (c.error ? B.err(ctx, c.error) : "") + acts(ctx, c);
    } else if (t === "perms") {
      inner = title + text + '<div class="b-rows">' + c.toggles.map((x) => sw(ctx, c, x)).join("") + "</div>" + acts(ctx, c);
    } else if (t === "voice") {
      inner = title + '<p class="b-tiny">Tap a voice to hear it</p><div class="b-qchips">' + c.voices.map((x) => '<button type="button" class="b-chip" aria-pressed="' + !!x.on + '"' + (c.status !== "open" ? " disabled" : "") + " " + ctx.act("setup.toggle", { card: c.id, key: x.key }) + ">" + (c.playing === x.key ? ctx.icon("volume", 14) : "") + esc(x.label) + "</button>").join("") + "</div>" +
        (c.playing ? '<div class="b-wave" aria-label="Playing a sample">' + Array.from({ length: 18 }, (_, i) => '<i style="--i:' + i + '"></i>').join("") + "</div>" : "") +
        '<p class="b-tiny">How much I say</p>' + B.seg(c.chatty.map((x) => [x.key, x.label]), (c.chatty.find((x) => x.on) || {}).key, (v) => c.status === "open" ? ctx.act("setup.toggle", { card: c.id, key: v }) : "disabled", "How chatty") + acts(ctx, c);
    } else if (t === "phone") {
      inner = title + text + (c.qr ? '<div style="display:flex;gap:18px;align-items:center;flex-wrap:wrap">' + B.qr(c.qr) + '<div><p class="b-tiny">Or type this code in the app</p><p class="b-codebig">' + esc(c.code) + '</p><p class="b-tiny">Works for ' + esc(ctx.fmt.left(c.expiresAt)) + "</p></div></div>" : "") +
        (c.mirror ? '<div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap"><div class="b-miniphone" aria-label="Your phone shows the same chat"><div><b>Cindro</b><span>Same chat, on your phone</span>' + (c.fingerprintOk ? '<span style="color:var(--p-green-t)">Approved</span>' : "<span>Touch the sensor to approve</span>") + "</div></div>" + acts(ctx, c) + "</div>" : acts(ctx, c));
    } else if (t === "fingerprint") {
      inner = title + text + (c.fingerprintOk ? '<span class="b-saved">' + ctx.icon("fingerprint", 14) + "Approved</span>" : acts(ctx, c));
    } else if (t === "bots") {
      inner = '<div class="b-rows">' + c.bots.map((x) => B.row({ key: "pb-" + x.key, lead: B.rawDisc(ctx, x.color, x.body, "idle", 42), t: x.name, s: x.label, r: B.switch(x.on, c.status === "open" ? ctx.act("setup.toggle", { card: c.id, key: x.key }) : "disabled", "Make " + x.name) })).join("") + "</div>" + acts(ctx, c);
    } else if (t === "born") {
      inner = '<div class="b-born">' + c.bots.map((x) => '<figure data-key="born-' + esc(x.key) + '">' + B.rawDisc(ctx, x.color, x.body, "happy", 64) + "<figcaption>" + esc(x.name) + "</figcaption></figure>").join("") + (c.bots.length ? "" : '<p class="b-small">' + ctx.icon("spinner", 14) + " Making them…</p>") + "</div>";
    } else if (t === "first-task") {
      inner = '<div class="b-qchips">' + c.buttons.map((b) => btnFor(ctx, c, b)).join("") + "</div>";
    } else if (t === "task") {
      inner = '<div class="b-tk-h">' + B.rawDisc(ctx, c.color, c.body, c.status === "done" ? "happy" : "working", 36) + "<b>" + esc(c.name) + " is on it</b></div>" + checks(ctx, c.rows) +
        (c.status === "done" ? '<div class="b-acts">' + B.btn("Open " + c.name + "'s chat", ctx.act("setup.end", { screen: "chat", params: { bot: c.bot } }), { kind: "soft", sm: true }) + "</div>" : "");
    } else if (t === "summary") {
      inner = '<h3 style="font-size:32px">' + esc(c.title) + "</h3>" + '<ul class="b-checks">' + c.rows.map((r, i) => '<li class="' + (r.state === "done" ? "ok" : "") + '" data-key="sm-' + i + '"><span class="b-ck">' + ctx.icon(r.state === "done" ? "check" : r.state === "partly" ? "hourglass" : "clock", 13) + "</span><span>" + esc(r.label) + '</span><span class="b-tiny">' + esc(r.value) + "</span></li>").join("") + "</ul>" +
        (c.laterItems && c.laterItems.length ? '<p class="b-small">Waiting in Finish setup: ' + esc(c.laterItems.join(", ")) + "</p>" : "") +
        '<div class="b-acts">' + c.buttons.map((b) => b.kind === "chip" ? btnFor(ctx, c, Object.assign({}, b, { kind: b.v === "task" ? "primary" : "secondary" })) : btnFor(ctx, c, b)).join("") + "</div>";
    } else if (t === "tray") {
      inner = title + (c.buttons && c.buttons.length ? '<div class="b-qchips">' + c.buttons.map((b) => btnFor(ctx, c, b)).join("") + "</div>" : '<p class="b-small">Nothing left. You did it all.</p>');
    } else {
      inner = title + text + acts(ctx, c);
    }
    const proof = c.proof ? B.proof(ctx, c.proof) : "";
    const tag = later ? '<span class="b-tag b-tag-line" style="align-self:flex-start">' + ctx.icon("clock", 12) + "In Finish setup</span>" : "";
    return '<div class="b-card b-scard' + (done ? " done" : "") + (later ? " later" : "") + (focus ? " focus" : "") + '" data-key="sc-' + esc(c.id) + '"' + (c.type === "vault" ? " " + ctx.feature("V6.vault-cards") : "") + ">" + tag + inner + proof + "</div>";
  }
  function setupLine(ctx, it) {
    const k = ' data-key="sl-' + esc(it.id) + '"';
    if (it.kind === "me") return '<div class="b-m-me"' + k + '><div class="b-bub">' + esc(it.text) + "</div></div>";
    if (it.kind === "note") return '<div class="b-mnote' + (it.safe ? " safe" : "") + '"' + k + ">" + (it.safe ? ctx.icon("lock", 14) : "") + esc(it.text) + "</div>";
    if (it.kind === "card") return '<div class="b-in"' + k + ">" + scard(ctx, it.card) + "</div>";
    if (it.typing) return '<div class="b-m-bot"' + k + '><p class="b-said b-typing" aria-label="Cindro is typing"><i></i><i></i><i></i></p></div>';
    return '<div class="b-m-bot"' + k + '><p class="b-said">' + esc(it.text) + "</p></div>";
  }
  function setupChat(ctx) {
    const s = S(ctx);
    if (!s.active && !s.log.length) {
      return '<div class="' + B.cls(ctx, "b-wake") + '"' + B.featAttr(ctx) + ">" + bigFace(ctx, 130, "happy") + '<h1 class="b-serif" style="font-size:44px">Set up Cindro</h1><p class="b-lede" style="max-width:440px">A short chat. Cindro asks a few things and shows a card for each step. Anything can wait.</p>' +
        '<div class="b-acts" style="justify-content:center">' + B.btn("Start fresh", ctx.act("setup.start", { branch: "fresh" }), { kind: "ink", lg: true }) + B.btn("This PC already has things", ctx.act("setup.start", { branch: "found" }), { kind: "soft", lg: true }) + "</div></div>";
    }
    const names = s.dotNames || ["Brain", "Accounts", "Devices", "Phone", "Bots"];
    const dots = '<div class="b-pdots" role="group" aria-label="Setup progress">' + names.map((n, i) => {
      const v = s.dots[i] || 0;
      return '<button type="button" class="b-pdot" ' + ctx.act("setup.dot", { i }) + ' aria-label="' + esc(n + ": " + (v === 2 ? "done" : v === 1 ? "partly done" : "not yet")) + '"><i class="' + (v === 2 ? "full" : v === 1 ? "half" : "") + '"></i><span>' + esc(n) + "</span></button>";
    }).join("") + "</div>";
    const head = '<header class="b-setup-head">' + B.disc(ctx, cindro(ctx), ctx.isAndroid ? 40 : 52) + '<div class="b-grow" style="min-width:0"><span class="b-name">Cindro</span><span class="b-act' + (s.wait ? " b-t-amber" : " b-t-blue b-act-live") + '"><i class="b-dot"></i><span class="b-ellip">' + esc(s.activity || "Ready") + "</span></span></div>" + dots + "</header>";
    const later = s.later && s.later.length ? '<div class="b-setup-tray">' + B.btn("Finish setup · " + s.later.length, ctx.act("setup.tray"), { kind: "soft", sm: true, icon: "clock" }) + "</div>" : "";
    const log = s.log.map((it) => setupLine(ctx, it)).join("");
    const tries = (s.tries || Sim.SETUP_TRIES || []);
    const ended = s.phase === "done";
    const comp = ended ? '<div class="b-composer"><div class="b-card b-card-pad" style="max-width:760px;margin:0 auto;display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span class="b-grow">Setup is finished.</span>' + B.btn("Go to Home", ctx.go("home"), { kind: "ink", sm: true }) + B.btn("Run it again", ctx.act("setup.start", { branch: "fresh" }), { kind: "ghost", sm: true }) + "</div></div>" :
      '<div class="b-composer">' + (tries.length && s.phase !== "summary" ? '<div class="b-qchips" style="max-width:760px;margin:0 auto 8px"><span class="b-tiny" style="align-self:center">Try:</span>' + tries.map((t) => B.chip(t.label, ctx.act("setup.send", { text: t.text }))).join("") + "</div>" : "") +
      '<form class="b-card b-comp" ' + ctx.act("setup.send") + '><label class="b-sr" for="b-setup-in">Message Cindro</label><textarea id="b-setup-in" name="text" rows="1" data-enter ' + ctx.input("setup.input") + ' placeholder="' + (s.waitName ? "Type your name…" : "Ask anything, or paste a key…") + '">' + esc(s.draft || "") + '</textarea><div class="b-comp-row"><span class="b-tiny"><span class="b-hide-phone">' + ctx.icon("shield", 13) + " Keys you paste never reach the model</span></span><span class=\"b-grow\"></span>" +
      (ctx.isAndroid ? '<button type="submit" class="b-ibtn b-ibtn-ink" aria-label="Send">' + ctx.icon("arrow-up", 19) + "</button>" : B.btn("Send", "", { kind: "ink", type: "submit", sm: true, icon: "arrow-up" })) + "</div></form></div>";
    const top = ctx.isWindows ? '<div class="b-setup-skip">' + (s.phase === "wake" ? B.btn("Skip the wake-up", ctx.act("setup.skipWake"), { kind: "ghost", sm: true }) : "") + "</div>" : "";
    return '<div class="' + B.cls(ctx, "b-setup") + '"' + B.featAttr(ctx) + ">" + head + top + '<div class="b-thread" data-autoscroll="setup"><div class="b-thread-in">' + log + later + "</div></div>" + comp + "</div>";
  }

  // ------------------------------------------------------------------ phone: pair scanner
  function scanner(ctx) {
    const sc = ctx.state.scanner;
    const st = sc.state;
    let body = "";
    if (st === "camera-permission" || st === "camera-denied") {
      body = '<div class="b-empty" style="padding-top:30px">' + bigFace(ctx, 110, "idle") + '<p class="b-serif" style="font-size:30px">Pair with your PC</p><p class="b-small">Cindro needs the camera once, to scan the code on your PC screen.</p>' +
        (st === "camera-denied" ? B.err(ctx, "Camera is blocked. You can type the code instead.") : "") +
        '<div class="b-acts" style="justify-content:center;flex-direction:column;align-items:stretch;width:100%">' + B.btn("Allow camera", ctx.act("scanner.allowCamera"), { kind: "ink", lg: true, wide: true }) + B.btn("Not now", ctx.act("scanner.denyCamera"), { kind: "ghost", wide: true }) + B.btn("Type it instead", ctx.act("scanner.type"), { kind: "soft", wide: true }) + "</div></div>";
    } else if (st === "scanning" || st === "pairing") {
      body = '<div class="b-scanner" role="img" aria-label="Camera view"><div class="fr"><i></i><i></i><i></i><i></i></div>' + (st === "scanning" ? '<div class="ln"></div>' : "") + "</div>" +
        '<p class="b-serif" style="font-size:26px;text-align:center;margin-top:16px">' + (st === "pairing" ? "Pairing…" : "Point at the code on your PC") + "</p>" +
        '<p class="b-small" style="text-align:center">On your PC: Settings › Devices › Add a phone.</p>' +
        '<div class="b-acts" style="flex-direction:column;align-items:stretch;margin-top:14px">' + (st === "scanning" ? B.btn("Pretend I scanned it", ctx.act("scanner.scan"), { kind: "ink", wide: true, icon: "qr" }) + B.btn("Type it instead", ctx.act("scanner.type"), { kind: "soft", wide: true }) : B.btn("Pairing…", "", { kind: "ink", wide: true, icon: "spinner", disabled: true })) + "</div>";
    } else if (st === "typing") {
      body = '<p class="b-serif" style="font-size:30px;margin:10px 0 6px">Type it instead</p><p class="b-small">Your PC shows both under the QR code.</p>' +
        '<form style="display:flex;flex-direction:column;gap:14px;margin-top:16px" ' + ctx.act("scanner.submit") + '><label class="b-field"><span>Address</span><input class="b-input" name="host" autocomplete="off" placeholder="work-pc" value="' + esc(sc.host || "") + '"></label>' +
        '<label class="b-field"><span>6-digit code</span><input class="b-input b-codein" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="000 000"></label>' + (sc.error ? B.err(ctx, sc.error) : "") +
        B.btn("Pair", "", { kind: "ink", type: "submit", wide: true, lg: true }) + B.btn("Scan instead", ctx.act("scanner.retry"), { kind: "ghost", wide: true }) + '<p class="b-tiny">000000 shows an expired code.</p></form>';
    } else if (st === "paired") {
      body = '<div class="b-empty" style="padding-top:40px">' + bigFace(ctx, 120, "happy") + '<p class="b-serif" style="font-size:32px">Paired with cindro-core</p><p class="b-small">Check these words match your PC:</p><p class="b-serif b-it" style="font-size:22px">maple · river · lantern · seven</p>' + B.btn("Continue", ctx.go("phone-setup"), { kind: "ink", lg: true }) + "</div>";
    } else if (st === "expired-code" || st === "wrong-network") {
      body = '<div class="b-empty" style="padding-top:40px">' + ctx.icon("alert", 34) + '<p class="b-serif" style="font-size:28px">' + (st === "expired-code" ? "That code expired" : "Your phone can't reach the PC") + '</p><p class="b-small">' + (st === "expired-code" ? "Ask your PC for a new one: Settings › Devices › Add a phone." : "Turn on Tailscale on this phone, then try again.") + "</p>" +
        '<div class="b-acts" style="justify-content:center">' + B.btn("Try again", ctx.act("scanner.retry"), { kind: "ink" }) + B.btn("Type it instead", ctx.act("scanner.type"), { kind: "soft" }) + "</div></div>";
    }
    return '<div class="' + B.cls(ctx, "b-page") + '"' + B.featAttr(ctx) + ' style="padding-top:24px">' + body + (st !== "paired" && st !== "expired-code" && st !== "wrong-network" ? '<p class="b-tiny" style="text-align:center;margin-top:18px">' + B.link("Wrong network?", ctx.act("scanner.wrongNetwork"), true) + "</p>" : "") + "</div>";
  }

  // ------------------------------------------------------------------ phone: setup stepper
  function phoneSetup(ctx) {
    const ps = ctx.state.phoneSetup;
    const tools = ctx.state.thisDevice.phoneTools.slice(0, 7);
    const list = '<ol class="b-stepper">' + ps.steps.map((st, i) => {
      const cur = i === ps.step && !ps.done;
      const icon = st.state === "done" ? "check-circle" : st.state === "later" ? "clock" : ["bell", "battery", "fingerprint", "key", "sliders"][i] || "circle";
      let extra = "";
      if (cur) {
        if (st.key === "pin") extra = '<form style="display:flex;flex-direction:column;gap:10px;margin-top:12px" ' + ctx.act("phoneSetup.allow") + '><label class="b-field"><span>New PIN (6 digits)</span><input class="b-input b-codein" name="pin" inputmode="numeric" maxlength="6" autocomplete="off" type="password"></label><p class="b-tiny">3 tries, then a 30-minute lock.</p>' +
          (ps.error === "pin-format" ? B.err(ctx, "The PIN has 6 digits.") : "") + '<div class="b-acts">' + B.btn("Set PIN", "", { kind: "ink", type: "submit" }) + B.btn("Later", ctx.act("phoneSetup.later"), { kind: "ghost" }) + "</div></form>";
        else if (st.key === "tools") extra = '<div class="b-rows" style="margin-top:8px">' + tools.map((t) => B.row({ key: "pt-" + t.key, t: t.label, r: B.tri(t.value, (v) => ctx.act("phoneTool.set", { key: t.key, value: v }), t.label, { values: [["off", "Off"], ["ask", "Ask"], ["on", "On"]] }) })).join("") + "</div>" +
          '<div class="b-acts" style="margin-top:12px">' + B.btn(st.button, ctx.act("phoneSetup.allow"), { kind: "ink" }) + B.btn("Later", ctx.act("phoneSetup.later"), { kind: "ghost" }) + "</div>";
        else extra = (ps.error === "permission-denied" ? B.err(ctx, "Android said no. You can allow it in Android settings, or do it later.") : "") +
          (ps.error === "fingerprint-not-enrolled" ? B.err(ctx, "This phone has no fingerprint yet. Add one in Android settings first.", B.btn("I added one", ctx.act("phoneSetup.enrolled"), { kind: "ink", sm: true })) : "") +
          '<div class="b-acts" style="margin-top:12px">' + (st.key === "fingerprint" ? '<button type="button" class="b-fingerbtn" ' + ctx.act("phoneSetup.allow") + ">" + ctx.icon("fingerprint", 22) + esc(st.button) + "</button>" : B.btn(st.button, ctx.act("phoneSetup.allow"), { kind: "ink" })) +
          (st.key === "notifications" ? B.btn("Say no", ctx.act("phoneSetup.deny"), { kind: "ghost" }) : "") + B.btn("Later", ctx.act("phoneSetup.later"), { kind: "ghost" }) + "</div>" +
          (st.key === "fingerprint" ? '<p class="b-tiny" style="margin-top:8px">' + B.link(ps.notEnrolled ? "Pretend a fingerprint is set up" : "Pretend no fingerprint is set up", ctx.act("phoneSetup.notEnrolled"), true) + "</p>" : "");
      }
      return '<li class="' + (cur ? "cur" : "") + '" data-key="ps-' + esc(st.key) + '">' + (cur ? '<div style="display:flex;gap:12px;align-items:flex-start">' + B.ico(ctx, icon) + '<div class="b-grow"><p class="b-row-t">' + esc(st.title) + '</p><p class="b-small">' + esc(st.text) + "</p>" + extra + "</div></div>" :
        '<button type="button" class="b-row" style="padding:0;min-height:44px;width:100%" ' + ctx.act("phoneSetup.go", { i }) + ">" + B.ico(ctx, icon, true) + '<div class="b-row-main"><div class="b-row-t">' + esc(st.title) + "</div></div>" + B.tag(st.state === "done" ? "Done" : st.state === "later" ? "Later" : "To do", st.state === "done" ? "green" : "line") + "</button>") + "</li>";
    }).join("") + "</ol>";
    const done = ps.steps.filter((x) => x.state === "done").length;
    return '<div class="' + B.cls(ctx, "b-page") + '"' + B.featAttr(ctx) + ' style="padding-top:18px">' + '<p class="b-kicker">' + done + " of " + ps.steps.length + ' done</p><h1 class="b-serif" style="font-size:38px;line-height:1.05;margin:4px 0 6px">Get this phone <em>ready</em></h1><p class="b-small" style="margin-bottom:16px">So bots can reach you and you can approve things with a touch.</p>' +
      list + (ps.done ? '<div style="margin-top:18px">' + B.proof(ctx, "Approvals are set up. Your phone is ready.") + "</div>" : "") +
      '<div class="b-acts" style="margin-top:18px;flex-direction:column;align-items:stretch">' + B.btn(ps.done ? "Open Cindro" : "Finish for now", ctx.act("phoneSetup.finish"), { kind: ps.done ? "ink" : "soft", wide: true, lg: ps.done }) + "</div>" +
      '<p class="b-tiny" style="text-align:center;margin-top:12px">Your PC\'s pair card ticks each step live.</p></div>';
  }

  Sim.extendLook("b", {
    screens: { wake, connect, "core-unreachable": coreUnreachable, "setup-chat": setupChat, "phone-pair-scanner": scanner, "phone-setup": phoneSetup },
  });
})();
