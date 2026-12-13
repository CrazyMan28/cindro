// Look C · Studio: first run. The setup chat (every card type), Connect (Windows), the phone pair scanner
// and the phone setup stepper. Wake and "core unreachable" live in look-home.js.
(function () {
  "use strict";
  const Sim = window.Sim, C = Sim.C, esc = Sim.esc, I = C.I;

  const cindro = (ctx) => ctx.sel.bot("cindro") || { id: "cindro", color: "#f4f4f5", body: "blob", name: "Cindro" };
  const rawFace = (ctx, color, body, state, size) => Sim.face(color, body, state || "idle", size, { shadow: 0 });
  const bigFace = (ctx, size, state) => { const b = cindro(ctx); return '<span class="cs-sface">' + rawFace(ctx, b.color, b.body, state, size) + "</span>"; };
  const err = (text, actions) => '<div class="cs-note cs-note-red cs-serr" role="alert">' + I("alert", 16) + "<span>" + esc(text) + (actions ? '<span class="cs-acts cs-m0">' + actions + "</span>" : "") + "</span></div>";
  const proofLine = (text) => '<p class="cs-proof">' + I("check-circle", 16) + esc(text) + "</p>";

  // ------------------------------------------------------------------ setup chat: card parts
  const S = (ctx) => ctx.state.setup;
  function btnFor(ctx, c, b) {
    const a = ctx.act("setup.pick", { card: c.id, v: b.v });
    const dis = b.disabled || c.status !== "open";
    if (b.kind === "chip") return C.chip(b.label, dis ? "" : a, null, { disabled: dis });
    if (b.kind === "fingerprint") return '<button type="button" class="cs-fpbtn"' + (dis ? ' aria-disabled="true"' : " " + a) + ">" + I("fingerprint", 24) + "<span>" + esc(b.label) + "</span></button>";
    const kind = b.kind === "primary" ? "white" : b.kind === "later" ? "ghost" : "dark";
    return C.btn(b.label, dis ? "" : a, { kind, sm: true, disabled: dis, icon: b.kind === "later" ? "clock" : null });
  }
  function acts(ctx, c, filter) {
    const bs = (c.buttons || []).filter(filter || (() => true));
    if (!bs.length || c.status === "done") return "";
    return '<div class="cs-acts">' + bs.map((b) => btnFor(ctx, c, b)).join("") + "</div>";
  }
  function checks(ctx, rows) {
    return '<ul class="cs-schecks">' + rows.map((r, i) => {
      const ok = r.state === "ok", no = r.state === "no";
      return '<li class="' + (ok ? "ok" : no ? "no" : "run") + '" data-key="ck-' + i + '"><span class="cs-sck">' + I(ok ? "check" : no ? "minus" : r.state === "ringing" ? "phone" : "spinner", 14) + "</span><span>" + esc(r.label) + "</span>" + (r.value ? "<em>" + esc(r.value) + "</em>" : "") + "</li>";
    }).join("") + "</ul>";
  }
  function toggleRow(ctx, c, it) {
    const demo = c.type === "perms" ? C.btn(it.demo ? "Showing…" : "Show me", c.status === "open" && !it.demo ? ctx.act("setup.toggle", { card: c.id, key: it.key, demo: true }) : "", { kind: "ghost", sm: true, icon: it.demo ? "spinner" : "play", disabled: c.status !== "open" || it.demo }) : "";
    return C.row({ key: "tg-" + it.key, title: esc(it.label), sub: it.demo && it.demoText ? esc(it.demoText) : "", right: demo + C.sw(it.on, c.status === "open" ? ctx.act("setup.toggle", { card: c.id, key: it.key }) : 'aria-disabled="true"', it.label) });
  }
  function head(ctx, icon, title, tone) { return '<div class="cs-sc-h"><span class="cs-sc-ic' + (tone ? " cs-sc-ic-" + tone : "") + '">' + I(icon, 20) + "</span><h3>" + esc(title) + "</h3></div>"; }

  const ICON = { detect: "search", "use-found": "check-circle", brain: "brain", "device-code": "key", "claude-signin": "key", "local-model": "desktop", vault: "lock", github: "code", laptop: "laptop", google: "mail", "test-call": "call", voice: "volume", perms: "shield", fingerprint: "fingerprint", phone: "phone", move: "refresh", bots: "bots", "first-task": "sparkle", task: "play", tray: "clock" };

  function scard(ctx, c) {
    const s = S(ctx), t = c.type;
    const focus = s.focus && s.focus.card === c.id;
    const done = c.status === "done", later = c.status === "later";
    const text = c.text ? '<p class="cs-sc-p">' + esc(c.text) + "</p>" : "";
    const pill = c.pill ? '<span class="cs-saved">' + I("check", 14) + esc(c.pill) + "</span>" : "";
    const titled = (title) => head(ctx, ICON[t] || "sparkle", title || c.title || "", t === "vault" ? "lock" : "");
    let inner = "", cls = "";
    if (t === "name") {
      const fid = (c.fieldId || "setup-name") + "-" + c.id;
      inner = done ? '<p class="cs-sc-big">' + esc(s.name || "No name. That's fine.") + "</p>" :
        '<form class="cs-inline cs-m0" ' + ctx.act("setup.pick", { card: c.id, v: "ok" }) + '><label class="cs-sr" for="' + esc(fid) + '">Your name</label><input class="cs-in cs-in-big" id="' + esc(fid) + '" name="name" autocomplete="given-name" placeholder="' + esc(c.placeholder || "Your name") + '" maxlength="40">' + C.btn("Continue", "", { kind: "white", type: "submit" }) + "</form>";
      cls = " cs-sc-name";
    } else if (t === "use-found") {
      inner = head(ctx, "check-circle", "Use what's already signed in?", "ok") + text + (c.rows && c.rows.length ? checks(ctx, c.rows) : "") + pill + acts(ctx, c);
    } else if (["detect", "local-model", "laptop", "test-call", "move", "github", "claude-signin"].includes(t)) {
      inner = (c.title ? titled() : "") + text + (c.rows && c.rows.length ? checks(ctx, c.rows) : "") + pill + (c.error ? err(c.error) : "") + acts(ctx, c);
    } else if (t === "proof") {
      inner = proofLine(c.title || "Works");
    } else if (t === "brain") {
      const COL = { claude: "#c2410c", gpt: "#0f766e", local: "#3d6fe0", key: "#7c3aed" };
      inner = titled() + text + '<div class="cs-brtiles">' + c.tiles.map((x, i) => '<button type="button" class="cs-brtile" style="' + C.tone(COL[x.v] || "#3d6fe0").style + ";--d:" + i + '" aria-pressed="' + (c.picked === x.v) + '"' + (c.status !== "open" ? ' aria-disabled="true"' : " " + ctx.act("setup.pick", { card: c.id, v: x.v })) + "><b>" + esc(x.title) + "</b><span>" + esc(x.sub) + "</span></button>").join("") + "</div>";
    } else if (t === "device-code") {
      const left = Math.max(0, (c.expiresAt - ctx.now) / 1000), expired = left <= 0 && c.state === "waiting";
      inner = titled() + text + (c.state === "signed-in" ? pill :
        '<div class="cs-dcode"><span class="cs-codebig" aria-label="Code ' + esc(String(c.code).split("").join(" ")) + '">' + esc(c.code) + "</span>" +
        (!expired ? C.ring(left / (c.total || 900), 64, 6, "Time left", "cs-ring-sm") : "") + '<span class="cs-small cs-muted">' + (expired ? "This code expired" : "Works for " + esc(ctx.fmt.left(c.expiresAt))) + "</span></div>" +
        (c.error ? err(c.error) : "") +
        (expired ? '<div class="cs-acts">' + C.btn("Get a new code", ctx.act("setup.pick", { card: c.id, v: "newcode" }), { kind: "white", sm: true, icon: "refresh" }) + "</div>" :
          '<div class="cs-acts">' + (c.buttons || []).map((b) => b.v === "open" && !b.disabled && c.status === "open" ? '<button type="button" class="cs-btn cs-btn-white cs-btn-sm" ' + ctx.copy(c.code) + " " + ctx.act("setup.pick", { card: c.id, v: "open" }) + ">" + I("copy", 15) + "<span>" + esc(b.label) + "</span></button>" : btnFor(ctx, c, b)).join("") + "</div>"));
    } else if (t === "vault") {
      const fid = (c.fieldId || "setup-secret") + "-" + c.id;
      cls = " cs-sc-vault";
      if (c.saved) inner = '<div class="cs-vsaved">' + I("lock", 17) + "<span>" + esc(c.saved.label) + " key saved in the vault · …" + esc(c.saved.tail) + "</span></div>";
      else if (c.caught) inner = '<div class="cs-vault-h"><span class="cs-lock">' + I("lock", 20) + "</span><div><b>" + esc(c.title || "A key") + '</b><span class="cs-mono" aria-label="Key ending in ' + esc(c.tail) + '">•••• •••• ' + esc(c.tail) + "</span></div></div>" + '<p class="cs-small">' + I("shield", 13) + " " + esc(c.hint) + "</p>" + acts(ctx, c);
      else inner = '<div class="cs-vault-h"><span class="cs-lock">' + I("lock", 20) + "</span><div><b>" + esc(c.title) + "</b><span>Only Cindro's vault sees this</span></div></div>" +
        '<form class="cs-vform" ' + ctx.act("setup.pick", { card: c.id, v: "save" }) + ">" +
        (c.providers ? '<label class="cs-small" for="' + esc(fid) + '-p">Which service</label><select id="' + esc(fid) + '-p" class="cs-in" name="provider">' + c.providers.map((p) => "<option" + (p === c.provider ? " selected" : "") + ">" + esc(p) + "</option>").join("") + "</select>" : "") +
        '<label class="cs-sr" for="' + esc(fid) + '">Key</label><div class="cs-vfield">' + I("key", 17) + '<input id="' + esc(fid) + '" name="secret" type="password" autocomplete="off" spellcheck="false" placeholder="Paste the key"' + (c.status !== "open" ? " disabled" : "") + ">" + C.btn("Save", "", { kind: "amber", sm: true, type: "submit", icon: "lock", disabled: c.status !== "open" }) + "</div>" +
        '<p class="cs-small">' + I("shield", 13) + " " + esc(c.hint) + "</p></form>" + acts(ctx, c, (b) => b.v !== "save");
    } else if (t === "uses") {
      inner = head(ctx, "sparkle", "What do you want me for?") + '<div class="cs-uchips" role="group" aria-label="What you want Cindro for">' + c.chips.map((x) => C.chip(x.label, c.status === "open" ? ctx.act("setup.toggle", { card: c.id, key: x.key }) : "", x.on, { disabled: c.status !== "open", cls: "cs-chip-lg" })).join("") + "</div>" + acts(ctx, c);
    } else if (t === "google" || t === "perms") {
      inner = titled() + text + '<div class="cs-srows">' + c.toggles.map((x) => toggleRow(ctx, c, x)).join("") + "</div>" + (c.error ? err(c.error) : "") + acts(ctx, c);
    } else if (t === "voice") {
      inner = titled() + '<p class="cs-small cs-muted">Tap a voice to hear it</p><div class="cs-uchips">' + c.voices.map((x) => '<button type="button" class="cs-chip cs-chip-lg" aria-pressed="' + !!x.on + '"' + (c.status !== "open" ? ' aria-disabled="true"' : " " + ctx.act("setup.toggle", { card: c.id, key: x.key })) + ">" + (c.playing === x.key ? I("volume", 15) : "") + esc(x.label) + "</button>").join("") + "</div>" +
        (c.playing ? '<div class="cs-swave" aria-label="Playing a sample">' + C.wave(22) + "</div>" : "") +
        '<div class="cs-setrow"><span>How much I say</span>' + C.seg(c.chatty.map((x) => [x.key, x.label]), (c.chatty.find((x) => x.on) || {}).key, (v) => c.status === "open" ? ctx.act("setup.toggle", { card: c.id, key: v }) : 'aria-disabled="true"', "How chatty", "cs-seg-sm") + "</div>" + acts(ctx, c);
    } else if (t === "phone") {
      inner = titled() + text + (c.qr && !c.mirror ? '<div class="cs-sqr"><div class="cs-qr" role="img" aria-label="Pairing QR code">' + C.qrArt() + '</div><div><p class="cs-small cs-muted">Or type this code in the app</p><p class="cs-codebig">' + esc(c.code) + '</p><p class="cs-small cs-muted">Works for ' + esc(ctx.fmt.left(c.expiresAt)) + "</p></div></div>" : "") +
        (c.mirror ? '<div class="cs-mirror"><div class="cs-miniphone" role="img" aria-label="Your phone shows the same chat"><i></i><b>Cindro</b><span>Same chat, on your phone</span>' + (c.fingerprintOk ? '<em class="ok">' + I("check", 13) + "Approved</em>" : "<em>" + I("fingerprint", 13) + "Touch to approve</em>") + "</div>" + acts(ctx, c) + "</div>" : acts(ctx, c));
    } else if (t === "fingerprint") {
      inner = titled() + text + (c.fingerprintOk ? '<span class="cs-saved">' + I("fingerprint", 14) + "Approved</span>" : acts(ctx, c));
    } else if (t === "bots") {
      inner = head(ctx, "bots", "Your bots") + '<div class="cs-pbots">' + c.bots.map((x, i) => '<div class="cs-pbot' + (x.on ? " on" : "") + '" data-key="pb-' + esc(x.key) + '" style="' + C.tone(x.color).style + ";--d:" + i + '">' + rawFace(ctx, x.color, x.body, "idle", 54) + "<b>" + esc(x.name) + "</b><span>" + esc(x.label) + "</span>" + C.sw(x.on, c.status === "open" ? ctx.act("setup.toggle", { card: c.id, key: x.key }) : 'aria-disabled="true"', "Make " + x.name, { sm: true }) + "</div>").join("") + "</div>" + acts(ctx, c);
    } else if (t === "born") {
      inner = '<div class="cs-born">' + c.bots.map((x, i) => '<figure data-key="born-' + esc(x.key) + '" style="--d:' + i + '"><span class="cs-born-glow" style="--c:' + esc(x.color) + '"></span>' + rawFace(ctx, x.color, x.body, "happy", 72) + "<figcaption>" + esc(x.name) + "</figcaption></figure>").join("") + (c.bots.length ? "" : '<p class="cs-muted">' + I("spinner", 14) + " Making them…</p>") + "</div>";
      cls = " cs-sc-born";
    } else if (t === "first-task") {
      inner = head(ctx, "sparkle", "Want to try one thing now?") + '<div class="cs-uchips">' + c.buttons.map((b) => btnFor(ctx, c, b)).join("") + "</div>";
    } else if (t === "task") {
      inner = '<div class="cs-sc-h">' + rawFace(ctx, c.color, c.body, c.status === "done" ? "happy" : "working", 40) + "<h3>" + esc(c.name) + " is on it</h3></div>" + checks(ctx, c.rows) +
        (c.status === "done" ? '<div class="cs-acts">' + C.btn("Open " + c.name + "'s chat", ctx.act("setup.end", { screen: "chat", params: { bot: c.bot } }), { kind: "white", sm: true }) + "</div>" : "");
    } else if (t === "summary") {
      cls = " cs-sc-sum";
      inner = '<h3 class="cs-sumh">' + esc(c.title) + "</h3>" + '<ul class="cs-schecks">' + c.rows.map((r, i) => '<li class="' + (r.state === "done" ? "ok" : "") + '" data-key="sm-' + i + '"><span class="cs-sck">' + I(r.state === "done" ? "check" : r.state === "partly" ? "hourglass" : "clock", 14) + "</span><span>" + esc(r.label) + "</span><em>" + esc(r.value || "") + "</em></li>").join("") + "</ul>" +
        (c.laterItems && c.laterItems.length ? '<p class="cs-small">Waiting in Finish setup: ' + esc(c.laterItems.join(", ")) + "</p>" : "") +
        '<div class="cs-acts">' + c.buttons.map((b) => b.kind === "chip" ? btnFor(ctx, c, Object.assign({}, b, { kind: b.v === "task" ? "primary" : "secondary" })) : btnFor(ctx, c, b)).join("") + "</div>";
    } else if (t === "tray") {
      inner = head(ctx, "clock", c.title || "Finish setup") + (c.buttons && c.buttons.length ? '<div class="cs-uchips">' + c.buttons.map((b) => btnFor(ctx, c, b)).join("") + "</div>" : '<p class="cs-muted">Nothing left. You did it all.</p>');
    } else {
      inner = (c.title ? titled() : "") + text + acts(ctx, c);
    }
    const proof = c.proof ? proofLine(c.proof) : "";
    const tag = later ? '<span class="cs-tag cs-sc-later">' + I("clock", 12) + "In Finish setup</span>" : "";
    return '<div class="cs-sc' + cls + (done ? " done" : "") + (later ? " later" : "") + (focus ? " focus" : "") + '" data-key="sc-' + esc(c.id) + '"' + (t === "vault" ? " " + ctx.feature("V6.vault-cards") : "") + ">" + tag + inner + proof + "</div>";
  }
  function line(ctx, it) {
    const k = ' data-key="sl-' + esc(it.id) + '"';
    if (it.kind === "me") return '<div class="cs-msg cs-me"' + k + '><div class="cs-mcol"><div class="cs-bub">' + esc(it.text) + "</div></div></div>";
    if (it.kind === "note") return '<div class="cs-snote' + (it.safe ? " safe" : "") + '"' + k + ">" + (it.safe ? I("lock", 14) : I("info", 14)) + "<span>" + esc(it.text) + "</span></div>";
    if (it.kind === "card") return '<div class="cs-scwrap"' + k + ">" + scard(ctx, it.card) + "</div>";
    const b = cindro(ctx);
    const face = '<span class="cs-mface">' + rawFace(ctx, b.color, b.body, it.typing ? "thinking" : "talking", 26) + "</span>";
    if (it.typing) return '<div class="cs-msg cs-it"' + k + ">" + face + '<div class="cs-mcol"><div class="cs-bub"><span class="cs-typing" aria-label="Cindro is typing"><i></i><i></i><i></i></span></div></div></div>';
    return '<div class="cs-msg cs-it"' + k + ">" + face + '<div class="cs-mcol"><div class="cs-bub">' + esc(it.text) + "</div></div></div>";
  }

  function setupChat(ctx) {
    const s = S(ctx);
    if (!s.active && !s.log.length) {
      return '<div class="cs-sstart" ' + C.feat(ctx) + ">" + '<div class="cs-sstart-glow" aria-hidden="true"></div>' + bigFace(ctx, ctx.isAndroid ? 130 : 160, "happy") +
        '<span class="cs-kicker">First run</span><h1>Set up Cindro</h1><p>A short chat. Cindro asks a few things and shows a card for each step. Anything can wait.</p>' +
        '<div class="cs-acts cs-center">' + C.btn("Start fresh", ctx.act("setup.start", { branch: "fresh" }), { kind: "white", lg: true, icon: "sparkle" }) + C.btn("This PC already has things", ctx.act("setup.start", { branch: "found" }), { kind: "dark", lg: true }) + "</div></div>";
    }
    const names = s.dotNames || ["Brain", "Accounts", "Devices", "Phone", "Bots"];
    const dots = '<div class="cs-pdots" role="group" aria-label="Setup progress">' + names.map((n, i) => {
      const v = s.dots[i] || 0;
      return '<button type="button" class="cs-pdot' + (v === 2 ? " full" : v === 1 ? " half" : "") + '" ' + ctx.act("setup.dot", { i }) + ' aria-label="' + esc(n + ": " + (v === 2 ? "done" : v === 1 ? "partly done" : "not yet")) + '"><i></i><span>' + esc(n) + "</span></button>";
    }).join("") + "</div>";
    const b = cindro(ctx);
    const happyNow = s.happyAt && Date.now() - s.happyAt < 2500;
    const head = '<header class="cs-shead"><span class="cs-shead-f cs-bob">' + rawFace(ctx, b.color, b.body, s.wait ? "approval" : happyNow ? "happy" : "idle", ctx.isAndroid ? 42 : 52) + '</span><div class="cs-shead-t"><b>Cindro</b><span class="cs-act ' + (s.wait ? "cs-t-amber" : "cs-t-live") + '">' + C.dot(s.wait ? "amber" : "live") + esc(s.activity || "Ready") + "</span></div>" + dots + "</header>";
    const later = s.later && s.later.length ? '<div class="cs-stray">' + C.btn("Finish setup · " + s.later.length, ctx.act("setup.tray"), { kind: "dark", sm: true, icon: "clock" }) + "</div>" : "";
    const tries = s.tries || Sim.SETUP_TRIES || [];
    const ended = s.phase === "done";
    const comp = ended ? '<div class="cs-compose"><div class="cs-sdone"><span>' + I("check-circle", 18) + "Setup is finished.</span>" + C.btn("Go to Home", ctx.go("home"), { kind: "white", sm: true }) + C.btn("Run it again", ctx.act("setup.start", { branch: "fresh" }), { kind: "ghost", sm: true }) + "</div></div>" :
      '<div class="cs-compose">' + (tries.length && s.phase !== "summary" ? '<div class="cs-tries"><span class="cs-small cs-muted">Try</span>' + tries.map((t) => C.chip(t.label, ctx.act("setup.send", { text: t.text }), null, { icon: t.label === "Paste a key" ? "key" : t.label === "Skip the rest" ? "arrow-right" : "help" })).join("") + "</div>" : "") +
      '<form class="cs-cform" ' + ctx.act("setup.send") + ' data-feature="V7"><label class="cs-sr" for="cs-setup-in">Message Cindro</label><textarea id="cs-setup-in" name="text" rows="1" data-enter ' + ctx.input("setup.input") + ' placeholder="' + (s.waitName ? "Type your name…" : "Ask anything, or paste a key…") + '">' + esc(s.draft || "") + "</textarea>" +
      '<button type="submit" class="cs-send">' + I("send", 17) + "<span>Send</span></button></form>" + '<p class="cs-chint">' + I("lock", 13) + "<span>Keys you paste here are caught and go to the vault. I never see them.</span></p></div>";
    const top = ctx.isWindows && s.phase === "wake" ? '<div class="cs-sskip">' + C.btn("Skip the wake-up", ctx.act("setup.skipWake"), { kind: "ghost", sm: true }) + "</div>" : "";
    return '<div class="cs-setup" ' + C.feat(ctx) + ">" + head + top + '<div class="cs-thread" data-autoscroll="setup"><div class="cs-thread-in">' + s.log.map((it) => line(ctx, it)).join("") + later + "</div></div>" + comp + "</div>";
  }

  // ------------------------------------------------------------------ connect (Windows)
  const LEND = [["files", "Files in Documents and Downloads", "folder"], ["desktop", "A desktop of their own", "desktop"], ["coding", "Claude Code and Codex", "code"], ["realScreen", "Your real screen", "eye"]];
  function connect(ctx) {
    const c = ctx.state.connect, s = ctx.state, st = c.state;
    const h = (kicker, title, sub) => '<span class="cs-kicker">' + esc(kicker) + "</span><h1>" + esc(title) + "</h1>" + (sub ? '<p class="cs-psub">' + esc(sub) + "</p>" : "");
    let body = "";
    if (st === "choose-mode") {
      body = h("Welcome", "Where does Cindro live?", "Cindro Core is the always-on part that runs your bots. Run it here, or use one you already have.") +
        '<div class="cs-cmodes">' +
        '<button type="button" class="cs-cmode" style="' + C.tone("#3d6fe0").style + '" ' + ctx.act("connect.mode", { mode: "standalone" }) + "><span class=\"cs-cmode-ic\">" + I("desktop", 30) + "</span><b>Run Cindro on this PC</b><span>Simplest. Your bots live here and work while this PC is on.</span>" + C.tag("Recommended", "") + "</button>" +
        '<button type="button" class="cs-cmode" style="' + C.tone("#7c3aed").style + '" ' + ctx.act("connect.mode", { mode: "client" }) + "><span class=\"cs-cmode-ic\">" + I("server", 30) + "</span><b>Connect to my Cindro Core</b><span>It already runs on another machine, like a home server. This PC becomes a window onto it.</span></button></div>" +
        (s.conn.client ? '<p class="cs-muted">Connected to ' + esc(s.conn.client.server) + ". " + C.link("Forget this server", ctx.act("connect.forget")) + "</p>" : "");
    } else if (st === "switching-mode") {
      body = '<div class="cs-cwait">' + bigFace(ctx, 110, "thinking") + "<h2>" + esc(c.switchText || "Restarting…") + '</h2><p class="cs-muted">This takes a few seconds.</p></div>';
    } else if (st === "searching") {
      body = h("Step 2 of 4", "Finding your server", "Looking on your Tailscale network…") + C.tile(checks(ctx, [{ label: "Asking Tailscale for your machines", state: "checking" }, { label: "Checking which ones run Cindro Core", state: "checking" }]), { key: "srch" });
    } else if (st === "tailscale-missing") {
      body = h("Step 2 of 4", "Tailscale is off", "Cindro reaches your server over Tailscale, a private network between your own devices.") +
        C.tile('<p>Open Tailscale and sign in, then come back. Nothing else to set up.</p><div class="cs-acts">' + C.btn("Open Tailscale", ctx.act("connect.openTailscale"), { kind: "white", icon: "external" }) + C.btn("Type the address instead", ctx.act("connect.address", { address: "homebox" }), { kind: "dark" }) + "</div>", { key: "ts", color: "#b45309" });
    } else if (st === "found") {
      const list = s.servers.slice().sort((a, b) => (b.reachable ? 1 : 0) - (a.reachable ? 1 : 0));
      body = h("Step 2 of 4", "Pick your server", "Machines on your Tailscale. The ones that answer are first.") +
        C.tile(list.map((x) => { const sub = x.reachable ? (x.core ? "Runs Cindro Core · " + x.ms + " ms" : "Answers, but Cindro Core isn't running there") : "Offline";
          return x.reachable && x.core ? C.row({ key: "sv-" + x.name, lead: '<span class="cs-icbox">' + I("server", 17) + "</span>", title: esc(x.name), sub: esc(sub), attrs: ctx.act("connect.pick", { server: x.name }), right: I("chevron-right", 18) }) :
            C.row({ key: "sv-" + x.name, lead: '<span class="cs-icbox">' + I(x.reachable ? "server" : "wifi-off", 17) + "</span>", title: esc(x.name), sub: esc(sub), right: C.tag(x.reachable ? "No Core" : "Offline", x.reachable ? "amber" : "") }); }).join(""), { key: "srv" }) +
        '<form class="cs-tile cs-inline" ' + ctx.act("connect.address") + '><label class="cs-sr" for="cs-caddr">Address</label><input id="cs-caddr" class="cs-in" name="address" placeholder="Type it instead: homebox or 100.84.12.7" autocomplete="off">' + C.btn("Next", "", { kind: "white", type: "submit" }) + "</form>";
    } else if (st === "enter-code" || st === "wrong-code" || st === "pairing") {
      const name = (c.server && c.server.name) || "your server";
      body = h("Step 3 of 4", "Pair with " + name, "On " + name + ", open Settings › Devices › Add a computer. It shows a 6-digit code.") +
        '<form class="cs-tile cs-cpair" ' + ctx.act("connect.code") + '><label for="cs-ccode">Pairing code</label><input id="cs-ccode" class="cs-in cs-codein" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="000 000"' + (st === "pairing" ? " disabled" : "") + ">" +
        (st === "wrong-code" ? err(c.error || "That code didn't work.") : "") +
        '<div class="cs-acts">' + (st === "pairing" ? C.btn("Pairing…", "", { kind: "white", icon: "spinner", disabled: true }) : C.btn("Pair", "", { kind: "white", type: "submit" })) + C.btn("Back", ctx.act("connect.find"), { kind: "ghost" }) + "</div>" +
        '<p class="cs-hint">Try 482 913. 000 000 shows the wrong-code state.</p></form>';
    } else if (st === "lend") {
      body = h("Step 4 of 4", "What may bots use here?", "About this computer only. Change it later in Settings › This device.") +
        C.tile(LEND.map((l) => C.row({ key: "ln-" + l[0], lead: '<span class="cs-icbox">' + I(l[2], 17) + "</span>", title: esc(l[1]), sub: l[0] === "realScreen" ? "Bots ask every time before they look" : "",
          right: C.tri(c.lend[l[0]], (v) => ctx.act("connect.lend", { key: l[0], value: v }), l[1], l[0] === "realScreen" ? [["off", "Never"], ["ask", "Ask"]] : [["off", "Never"], ["ask", "Ask"], ["on", "Yes"]]) })).join(""), { key: "lend" }) +
        '<div class="cs-acts">' + C.btn("Finish", ctx.act("connect.finish"), { kind: "white", lg: true }) + "</div>";
    } else if (st === "paired") {
      body = '<div class="cs-cwait">' + bigFace(ctx, 120, "happy") + "<h2>Streaming from " + esc((s.conn.client && s.conn.client.server) || "cindro-core") + '</h2><p class="cs-muted">' + esc(ctx.sel.connection().pill || "") + "</p>" + C.btn("Open Home", ctx.go("home"), { kind: "white", lg: true }) + "</div>";
    } else if (st === "identity-changed") {
      body = h("Careful", "This isn't the same server", "") + C.tile(err("This server is not the one you paired with. Its key changed. If you rebuilt it, pair again. If not, someone may be pretending to be it.") +
        '<div class="cs-acts">' + C.btn("Pair again", ctx.act("connect.pairAgain"), { kind: "white", sm: true }) + C.btn("Forget it", ctx.act("connect.forget"), { kind: "ghost", sm: true }) + "</div>", { key: "idc" });
    } else {
      body = h("Connect", "Connect", "") + C.btn("Start over", ctx.act("connect.forget"), { kind: "white" });
    }
    const stepNo = { "choose-mode": 1, searching: 2, "tailscale-missing": 2, found: 2, "enter-code": 3, "wrong-code": 3, pairing: 3, lend: 4 }[st];
    const prog = stepNo ? '<div class="cs-cprog" role="img" aria-label="Step ' + stepNo + ' of 4">' + [1, 2, 3, 4].map((i) => '<i class="' + (i <= stepNo ? "on" : "") + '"></i>').join("") + "</div>" : "";
    return '<div class="cs-connect" ' + C.feat(ctx) + ">" + '<div class="cs-sstart-glow" aria-hidden="true"></div><div class="cs-connect-in">' + prog + body + "</div></div>";
  }

  // ------------------------------------------------------------------ phone: pair scanner
  function scanner(ctx) {
    const sc = ctx.state.scanner, st = sc.state;
    let body = "";
    const stack = (html) => '<div class="cs-acts cs-stack">' + html + "</div>";
    if (st === "camera-permission" || st === "camera-denied") {
      body = '<div class="cs-pscr">' + bigFace(ctx, 120, "idle") + "<h1>Pair with your PC</h1><p class=\"cs-muted\">Cindro needs the camera once, to scan the code on your PC screen.</p>" +
        (st === "camera-denied" ? err("Camera is blocked. You can type the code instead.") : "") +
        stack(C.btn("Allow camera", ctx.act("scanner.allowCamera"), { kind: "white", lg: true, wide: true, icon: "camera" }) + C.btn("Type it instead", ctx.act("scanner.type"), { kind: "dark", wide: true }) + C.btn("Not now", ctx.act("scanner.denyCamera"), { kind: "ghost", wide: true })) + "</div>";
    } else if (st === "scanning" || st === "pairing") {
      body = '<div class="cs-scan" role="img" aria-label="Camera view"><div class="cs-scan-fr"><i></i><i></i><i></i><i></i></div>' + (st === "scanning" ? '<div class="cs-scan-ln"></div>' : '<div class="cs-scan-ok">' + I("spinner", 30) + "</div>") + "</div>" +
        '<h2 class="cs-center-t">' + (st === "pairing" ? "Pairing…" : "Point at the code on your PC") + '</h2><p class="cs-muted cs-center-t">On your PC: Settings › Devices › Add a phone.</p>' +
        stack(st === "scanning" ? C.btn("Pretend I scanned it", ctx.act("scanner.scan"), { kind: "white", wide: true, lg: true, icon: "qr" }) + C.btn("Type it instead", ctx.act("scanner.type"), { kind: "dark", wide: true }) : C.btn("Pairing…", "", { kind: "white", wide: true, icon: "spinner", disabled: true }));
    } else if (st === "typing") {
      body = '<h1 class="cs-ptitle">Type it instead</h1><p class="cs-muted">Your PC shows both under the QR code.</p>' +
        '<form class="cs-tile cs-pform" ' + ctx.act("scanner.submit") + '><label for="cs-shost">Address</label><input id="cs-shost" class="cs-in" name="host" autocomplete="off" placeholder="work-pc" value="' + esc(sc.host || "") + '">' +
        '<label for="cs-scode">6-digit code</label><input id="cs-scode" class="cs-in cs-codein" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="000 000">' + (sc.error ? err(sc.error) : "") +
        stack(C.btn("Pair", "", { kind: "white", type: "submit", wide: true, lg: true }) + C.btn("Scan instead", ctx.act("scanner.retry"), { kind: "ghost", wide: true })) + '<p class="cs-hint">000000 shows an expired code.</p></form>';
    } else if (st === "paired") {
      body = '<div class="cs-pscr">' + bigFace(ctx, 130, "happy") + '<h1>Paired with cindro-core</h1><p class="cs-muted">Check these words match your PC:</p><p class="cs-words">maple · river · lantern · seven</p>' + stack(C.btn("Continue", ctx.go("phone-setup"), { kind: "white", lg: true, wide: true })) + "</div>";
    } else {
      body = '<div class="cs-pscr"><span class="cs-bigic">' + I("alert", 34) + "</span><h1>" + (st === "expired-code" ? "That code expired" : "Your phone can't reach the PC") + '</h1><p class="cs-muted">' + (st === "expired-code" ? "Ask your PC for a new one: Settings › Devices › Add a phone." : "Turn on Tailscale on this phone, then try again.") + "</p>" +
        stack(C.btn("Try again", ctx.act("scanner.retry"), { kind: "white", wide: true }) + C.btn("Type it instead", ctx.act("scanner.type"), { kind: "dark", wide: true })) + "</div>";
    }
    const foot = st !== "paired" && st !== "expired-code" && st !== "wrong-network" ? '<p class="cs-center-t cs-small">' + C.link("Wrong network?", ctx.act("scanner.wrongNetwork")) + "</p>" : "";
    return '<div class="cs-pagefull" ' + C.feat(ctx) + ">" + body + foot + "</div>";
  }

  // ------------------------------------------------------------------ phone: setup stepper
  function phoneSetup(ctx) {
    const ps = ctx.state.phoneSetup;
    const tools = ctx.state.thisDevice.phoneTools.slice(0, 7);
    const ICONS = { notifications: "bell", battery: "battery", fingerprint: "fingerprint", pin: "key", tools: "sliders" };
    const list = '<ol class="cs-pstep">' + ps.steps.map((st, i) => {
      const cur = i === ps.step && !ps.done;
      const icon = st.state === "done" ? "check" : st.state === "later" ? "clock" : ICONS[st.key] || "circle";
      let extra = "";
      if (cur) {
        if (st.key === "pin") extra = '<form class="cs-pform" ' + ctx.act("phoneSetup.allow") + '><label for="cs-ppin">New PIN (6 digits)</label><input id="cs-ppin" class="cs-in cs-codein" name="pin" inputmode="numeric" maxlength="6" autocomplete="off" type="password"><p class="cs-hint">3 tries, then a 30-minute lock.</p>' +
          (ps.error === "pin-format" ? err("The PIN has 6 digits.") : "") + '<div class="cs-acts">' + C.btn("Set PIN", "", { kind: "white", type: "submit" }) + C.btn("Later", ctx.act("phoneSetup.later"), { kind: "ghost" }) + "</div></form>";
        else if (st.key === "tools") extra = '<div class="cs-srows">' + tools.map((t) => C.row({ key: "pt-" + t.key, title: esc(t.label), right: C.tri(t.value, (v) => ctx.act("phoneTool.set", { key: t.key, value: v }), t.label, [["off", "Off"], ["ask", "Ask"], ["on", "On"]]) })).join("") + "</div>" +
          '<div class="cs-acts">' + C.btn(st.button, ctx.act("phoneSetup.allow"), { kind: "white" }) + C.btn("Later", ctx.act("phoneSetup.later"), { kind: "ghost" }) + "</div>";
        else extra = (ps.error === "permission-denied" ? err("Android said no. You can allow it in Android settings, or do it later.") : "") +
          (ps.error === "fingerprint-not-enrolled" ? err("This phone has no fingerprint yet. Add one in Android settings first.", C.btn("I added one", ctx.act("phoneSetup.enrolled"), { kind: "white", sm: true })) : "") +
          '<div class="cs-acts">' + (st.key === "fingerprint" ? '<button type="button" class="cs-fpbtn" ' + ctx.act("phoneSetup.allow") + ">" + I("fingerprint", 24) + "<span>" + esc(st.button) + "</span></button>" : C.btn(st.button, ctx.act("phoneSetup.allow"), { kind: "white" })) +
          (st.key === "notifications" ? C.btn("Say no", ctx.act("phoneSetup.deny"), { kind: "ghost" }) : "") + C.btn("Later", ctx.act("phoneSetup.later"), { kind: "ghost" }) + "</div>" +
          (st.key === "fingerprint" ? '<p class="cs-small">' + C.link(ps.notEnrolled ? "Pretend a fingerprint is set up" : "Pretend no fingerprint is set up", ctx.act("phoneSetup.notEnrolled")) + "</p>" : "");
        return '<li class="cur" data-key="ps-' + esc(st.key) + '"><div class="cs-pstep-cur"><span class="cs-pstep-ic">' + I(icon, 22) + '</span><div><h3>' + esc(st.title) + '</h3><p>' + esc(st.text) + "</p>" + extra + "</div></div></li>";
      }
      return '<li class="' + esc(st.state) + '" data-key="ps-' + esc(st.key) + '"><button type="button" class="cs-pstep-row" ' + ctx.act("phoneSetup.go", { i }) + '><span class="cs-pstep-ic">' + I(icon, 18) + "</span><b>" + esc(st.title) + "</b>" + C.tag(st.state === "done" ? "Done" : st.state === "later" ? "Later" : "To do", st.state === "done" ? "ok" : "") + "</button></li>";
    }).join("") + "</ol>";
    const done = ps.steps.filter((x) => x.state === "done").length;
    return '<div class="cs-pagefull cs-psetup" ' + C.feat(ctx) + ">" + '<div class="cs-psetup-h"><div>' + '<span class="cs-kicker">' + done + " of " + ps.steps.length + ' done</span><h1 class="cs-ptitle">Get this phone ready</h1><p class="cs-muted">So bots can reach you and you can approve things with a touch.</p></div>' + C.ring(done / ps.steps.length, 64, 7, done + " of " + ps.steps.length + " done") + "</div>" +
      list + (ps.done ? proofLine("Approvals are set up. Your phone is ready.") : "") +
      '<div class="cs-acts cs-stack">' + C.btn(ps.done ? "Open Cindro" : "Finish for now", ctx.act("phoneSetup.finish"), { kind: ps.done ? "white" : "dark", wide: true, lg: ps.done }) + "</div>" +
      '<p class="cs-center-t cs-small cs-muted">Your PC\'s pair card ticks each step live.</p></div>';
  }

  Sim.extendLook("c", { screens: { "setup-chat": setupChat, connect, "phone-pair-scanner": scanner, "phone-setup": phoneSetup } });
})();
