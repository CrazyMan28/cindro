// Look A · Orbit: first run. The setup chat, Connect this PC (Windows), Pair your phone and Set up this phone (Android).
(function () {
  "use strict";
  const Sim = window.Sim, AO = Sim.AO, h = Sim.h, raw = Sim.raw, esc = Sim.esc, fmt = Sim.fmt, I = AO.I;

  // ------------------------------------------------------------------ setup chat
  const DOT_ICONS = ["brain", "user", "laptop", "phone", "users"];
  const pickA = (ctx, c, v) => ctx.act("setup.pick", { card: c.id, v });
  const dis = (c, b) => (c.status !== "open" || (b && b.disabled) ? " disabled" : "");

  function buttons(ctx, c, only) {
    const bs = (c.buttons || []).filter((b) => (only ? only(b) : b.kind !== "tile"));
    if (!bs.length) return "";
    return h`<div class="ao-btns">${bs.map((b) => {
      const at = pickA(ctx, c, b.v) + dis(c, b);
      if (b.kind === "chip") return raw('<button type="button" class="ao-chip"' + " " + at + ">" + esc(b.label) + "</button>");
      if (b.kind === "fingerprint") return raw('<button type="button" class="ao-btn ao-btn-primary" ' + at + ">" + I("fingerprint", 16) + "<span>" + esc(b.label) + "</span></button>");
      const kind = b.kind === "primary" ? "primary" : b.kind === "later" ? "quiet" : "";
      return raw('<button type="button" class="ao-btn' + (kind ? " ao-btn-" + kind : "") + '" ' + at + ">" + (b.disabled && /…$/.test(b.label) ? '<i class="ao-spin"></i>' : "") + "<span>" + esc(b.label) + "</span></button>");
    })}</div>`;
  }
  const rows = (list) => list && list.length ? h`<div class="ao-checkrows">${list.map((r) => h`<div class="${"ao-checkrow " + (r.state || "")}"><span class="s">${r.state === "ok" ? I("check", 13) : r.state === "no" ? I("minus", 13) : ""}</span><span class="ao-grow">${r.label}</span>${r.value ? h`<span class="v">${r.value}</span>` : ""}</div>`)}</div>` : "";
  const proof = (c) => c.proof ? h`<div class="ao-proof ao-up">${I("check-circle", 16)}<span>${c.proof}</span></div>` : "";
  const err = (c) => c.error ? h`<div class="ao-err">${I("alert", 16)}<span>${c.error}</span></div>` : "";
  const pill = (c) => c.pill ? h`<span class="ao-saved">${I("check", 14)}${c.pill}</span>` : "";
  function head(c, icon, title, extra) {
    const st = c.status === "done" ? AO.tag("Done", "green") : c.status === "later" ? AO.tag("Later", "amber") : "";
    return h`<div class="top"><span class="ao-row-ic">${I(icon, 18)}</span><h3 class="ao-h3">${title}</h3>${extra || ""}${st}</div>`;
  }

  function ring(ctx, c) {
    const left = Math.max(0, Math.round((c.expiresAt - ctx.now) / 1000)), frac = left / (c.total || 900);
    const r = 28, len = 2 * Math.PI * r;
    return h`<div class="ao-countring" role="timer" aria-label="${"Code ends in " + Math.floor(left / 60) + " minutes"}"><svg width="64" height="64" viewBox="0 0 64 64"><circle cx="32" cy="32" r="${r}" fill="none" stroke="rgba(255,255,255,.12)" stroke-width="4"></circle><circle cx="32" cy="32" r="${r}" fill="none" stroke="${frac < 0.2 ? "#f5b84a" : "#eef0ff"}" stroke-width="4" stroke-linecap="round" stroke-dasharray="${len.toFixed(1)}" stroke-dashoffset="${(len * (1 - frac)).toFixed(1)}"></circle></svg><span>${Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0")}</span></div>`;
  }

  function cardBody(ctx, c, s) {
    const open = c.status === "open";
    switch (c.type) {
      case "name":
        return h`${head(c, "user", "Your name")}${open ? h`<form class="ao-inline-form" ${pickA(ctx, c, "ok")}><label class="ao-sr" for="ao-sname">Your name</label><input class="ao-input" id="ao-sname" name="name" placeholder="${c.placeholder || "Your name"}" autocomplete="given-name" maxlength="40"><button type="submit" class="ao-btn ao-btn-primary">Continue</button></form>` : h`<p class="ao-p">${s.name ? "Call me " + s.name + "." : "No name for now."}</p>`}`;
      case "detect":
        return h`${head(c, "search", c.title)}${rows(c.rows)}`;
      case "use-found":
        return h`${head(c, "sparkle", "Use what's already here?")}<p class="ao-p">Codex, Claude Code, GitHub and Tailscale are ready on this PC.</p>${buttons(ctx, c)}`;
      case "proof":
        return h`${head(c, "play", c.title || "Quick test")}${c.proof ? "" : h`<p class="ao-small"><i class="ao-spin"></i> Testing…</p>`}${proof(c)}`;
      case "brain":
        return h`${head(c, "brain", c.title)}<p class="ao-p">${c.text}</p><div class="tiles">${(c.tiles || []).map((t) => raw('<button type="button" class="ao-tile' + (c.picked === t.v ? " picked" : "") + '" ' + pickA(ctx, c, t.v) + dis(c) + ">" + I({ claude: "sparkle", gpt: "chat", local: "desktop", key: "key" }[t.v] || "brain", 20) + "<strong>" + esc(t.title) + "</strong><span>" + esc(t.sub) + "</span></button>"))}</div>`;
      case "device-code":
        return h`${head(c, "chat", c.title)}<p class="ao-p">${c.text}</p>
          <div class="ao-devcode">${c.state === "signed-in" ? "" : ring(ctx, c)}<div><div class="code" aria-label="${"Code " + c.code}">${c.code}</div><p class="ao-small" style="margin-top:6px">${c.state === "copied" ? "Copied. Waiting for you in ChatGPT…" : c.state === "signed-in" ? "Signed in" : "Type this on the ChatGPT page"}</p></div></div>
          ${err(c)}${pill(c)}${open ? buttons(ctx, c) : ""}${proof(c)}`;
      case "claude-signin":
        return h`${head(c, "sparkle", c.title)}<p class="ao-p">${c.text}</p>${pill(c)}${open ? buttons(ctx, c) : ""}${proof(c)}`;
      case "local-model":
        return h`${head(c, "desktop", c.title)}${rows(c.rows)}${open ? buttons(ctx, c) : ""}${proof(c)}`;
      case "vault": {
        if (c.saved) return h`${head(c, "lock", c.title)}<span class="ao-saved">${I("lock", 14)}Saved to the vault · ${c.saved.label} …${c.saved.tail}</span>${proof(c)}`;
        if (!open) return h`${head(c, "lock", c.title)}<p class="ao-small">${c.status === "later" ? "In Finish setup." : "Thrown away. It was never sent."}</p>`;
        if (c.caught) return h`${head(c, "lock", c.title)}<p class="ao-p">I caught <b>${c.kind}</b> key ending in <b class="ao-mono">…${c.tail}</b> before it was sent.</p><p class="ao-small">${I("shield", 13)} ${c.hint}</p>${buttons(ctx, c)}`;
        const prov = c.providers ? h`<div class="ao-btns" role="radiogroup" aria-label="Which service">${c.providers.map((p) => raw('<label class="ao-chip ao-radio"><input type="radio" name="provider" value="' + esc(p) + '"' + (p === (c.fields && c.fields.provider || c.provider) ? " checked" : "") + "><span>" + esc(p) + "</span></label>"))}</div>` : "";
        return h`${head(c, "lock", c.title)}<form class="ao-stack" ${pickA(ctx, c, "save")}>${prov}<div class="ao-vaultfield">${I("lock", 16)}<label class="ao-sr" for="${"ao-sec-" + c.id}">${c.title}</label><input id="${"ao-sec-" + c.id}" name="secret" type="password" placeholder="Paste it here" autocomplete="off" spellcheck="false"><button type="submit" class="ao-btn ao-btn-primary ao-btn-sm">Save</button></div><p class="ao-small">${I("shield", 13)} ${c.hint}</p></form>${buttons(ctx, c, (b) => b.kind === "later")}`;
      }
      case "uses":
        return h`${head(c, "sparkle", "What do you want me for?")}<div class="ao-btns" role="group" aria-label="Pick as many as you like">${c.chips.map((x) => raw('<button type="button" class="ao-chip' + (x.on ? " on" : "") + '" aria-pressed="' + !!x.on + '" ' + ctx.act("setup.toggle", { card: c.id, key: x.key }) + dis(c) + ">" + (x.on ? I("check", 13) : "") + esc(x.label) + "</button>"))}</div>${open ? buttons(ctx, c) : ""}`;
      case "github":
        return h`${head(c, "git", c.title)}<p class="ao-p">${c.text}</p>${open ? buttons(ctx, c) : ""}${proof(c)}`;
      case "laptop":
        return h`${head(c, "laptop", c.title)}<p class="ao-p">${c.text}</p>${rows(c.rows)}${open ? buttons(ctx, c) : ""}${proof(c)}`;
      case "google":
        return h`${head(c, "mail", c.title)}<p class="ao-p">${c.text}</p><div>${c.toggles.map((t) => AO.opt(t.label, null, AO.sw(t.label, t.on, ctx.input("setup.toggle", { card: c.id, key: t.key }), !open), null, "g-" + t.key))}</div>${err(c)}${open ? buttons(ctx, c) : ""}${proof(c)}`;
      case "test-call":
        return h`${head(c, "call", c.title)}<p class="ao-p">${c.text}</p>${rows(c.rows)}${open ? buttons(ctx, c) : ""}${proof(c)}`;
      case "perms":
        return h`${head(c, "desktop", c.title)}<p class="ao-small">${c.text}</p><div>${c.toggles.map((t) => h`<div class="ao-opt" data-key="${"p-" + t.key}"><div class="ao-row-main"><strong>${t.label}</strong>${t.demo ? h`<span class="ao-demo">${I("play", 12)} ${t.demoText}</span>` : ""}</div><div class="ao-row-right" style="display:flex;gap:8px;align-items:center">${open ? AO.btn("Show me", ctx.act("setup.toggle", { card: c.id, key: t.key, demo: true }), "quiet", null, "ao-btn-sm") : ""}${AO.sw(t.label, t.on, ctx.input("setup.toggle", { card: c.id, key: t.key }), !open)}</div></div>`)}</div>${open ? buttons(ctx, c) : ""}`;
      case "voice":
        return h`${head(c, "volume", c.title)}<div class="ao-grid-3">${c.voices.map((v) => raw('<button type="button" class="ao-tile' + (v.on ? " picked" : "") + '" aria-pressed="' + !!v.on + '" ' + ctx.act("setup.toggle", { card: c.id, key: v.key }) + dis(c) + ">" + (c.playing === v.key ? '<span class="ao-meter" aria-label="Playing"><i></i><i></i><i></i><i></i><i></i></span>' : I("play", 18)) + "<strong>" + esc(v.label.split(" · ")[0]) + "</strong><span>" + esc(v.label.split(" · ")[1] || "") + "</span></button>"))}</div>
          <div class="ao-seg" role="group" aria-label="How much I talk">${c.chatty.map((x) => raw('<button type="button" aria-pressed="' + !!x.on + '" ' + ctx.act("setup.toggle", { card: c.id, key: x.key }) + dis(c) + ">" + esc(x.label) + "</button>"))}</div>${open ? buttons(ctx, c) : ""}`;
      case "phone":
        return h`${head(c, "phone", c.title)}<div style="display:flex;gap:18px;align-items:center;flex-wrap:wrap">${c.qr ? AO.qr(c.qr, 150) : h`<div class="ao-miniphone">${ctx.faceFor(ctx.sel.bot("cindro"), 44, { label: "" })}<span>Same chat, on your phone</span>${c.fingerprintOk ? h`<span style="color:var(--ao-green)">${I("check-circle", 18)} Approved</span>` : h`<span class="ao-fp-mini">${I("fingerprint", 26)}</span>`}</div>`}<div class="ao-grow" style="min-width:200px"><p class="ao-p">${c.text}</p>${c.qr ? h`<p class="ao-small" style="margin-top:8px">Or type <b class="ao-mono">${c.code}</b> in the app · ends in ${fmt.left(c.expiresAt)}</p>` : ""}</div></div>${open ? buttons(ctx, c) : ""}${proof(c)}`;
      case "fingerprint":
        return h`${head(c, "fingerprint", c.title)}<p class="ao-p">${c.text}</p>${open ? raw('<button type="button" class="ao-fp" ' + pickA(ctx, c, "fp") + ' aria-label="Touch the fingerprint sensor">' + I("fingerprint", 44) + "</button>") : c.fingerprintOk ? h`<span class="ao-saved">${I("fingerprint", 14)}Fingerprint works</span>` : ""}${open ? buttons(ctx, c, (b) => b.kind === "later") : ""}${proof(c)}`;
      case "move":
        return h`${head(c, "package", c.title)}<p class="ao-p">${c.text}</p>${rows(c.rows)}${open ? buttons(ctx, c) : ""}${proof(c)}`;
      case "bots":
        return h`${head(c, "users", "Your first bots")}<div class="ao-born">${c.bots.map((b) => raw('<button type="button" class="ao-botpick' + (b.on ? " on" : "") + '" aria-pressed="' + !!b.on + '" ' + ctx.act("setup.toggle", { card: c.id, key: b.key }) + dis(c) + ">" + ctx.face(b.color, b.body, b.on ? "idle" : "sleeping", 56, { label: "" }) + "<strong>" + esc(b.name) + "</strong><span>" + esc(b.label) + "</span></button>"))}</div>${open ? buttons(ctx, c) : ""}`;
      case "born":
        return h`<div class="ao-born" aria-live="polite">${c.bots.map((b) => h`<div data-key="${"born-" + b.key}"><span style="position:relative">${raw('<i class="burst"></i>')}${ctx.face(b.color, b.body, "happy", 70, { label: b.name })}</span><strong>${b.name}</strong><span class="ao-small">${b.label}</span></div>`)}</div>`;
      case "first-task":
        return h`${head(c, "bolt", "A first job")}${buttons(ctx, c)}`;
      case "task":
        return h`<div class="top">${ctx.face(c.color, c.body, c.status === "done" ? "happy" : "working", 34, { label: c.name })}<h3 class="ao-h3">${c.name}</h3>${c.status === "done" ? AO.tag("Done", "green") : AO.tag("Working", "blue")}</div>${rows(c.rows)}${proof(c)}`;
      case "summary":
        return h`<div class="ao-sum">${ctx.faceFor(ctx.sel.bot("cindro"), 64, { label: "" })}<h2 class="ao-h2">${c.title}</h2></div>
          <div class="ao-checkrows">${c.rows.map((r) => h`<div class="${"ao-checkrow " + (r.state === "done" ? "ok" : r.state === "partly" ? "checking-half" : "no")}"><span class="s">${r.state === "done" ? I("check", 13) : r.state === "partly" ? I("minus", 13) : I("clock", 12)}</span><span class="ao-grow">${r.label}</span><span class="v">${r.value}</span></div>`)}</div>
          ${c.laterItems && c.laterItems.length ? h`<p class="ao-small">In Finish setup: ${c.laterItems.join(", ")}</p>` : ""}${open ? buttons(ctx, c) : ""}`;
      case "tray":
        return h`${head(c, "list", "Finish setup")}<p class="ao-small">Pick one to do now.</p>${open ? buttons(ctx, c) : ""}`;
      default:
        return h`${head(c, "info", c.title || "Card")}${c.text ? h`<p class="ao-p">${c.text}</p>` : ""}${rows(c.rows)}${open ? buttons(ctx, c) : ""}${proof(c)}`;
    }
  }

  function setupChat(ctx) {
    const s = ctx.state, st = s.setup, exec = ctx.sel.bot("cindro"), phone = ctx.isAndroid;
    if (!st || !st.log) return AO.empty("sparkle", "Setup isn't running", "", AO.btn("Start setup", ctx.act("setup.start", { branch: "fresh" }), "primary"));
    const focus = st.focus && Date.now() - st.focus.at < 2600 ? st.focus.card : null;
    const names = st.dotNames || ["Brain", "Accounts", "Devices", "Phone", "Bots"];
    const dots = h`<div class="ao-pdots" role="list" aria-label="Setup progress">${names.map((n, i) => { const v = st.dots[i] || 0; return raw('<button type="button" role="listitem" class="ao-pdot' + (v === 2 ? " full" : v === 1 ? " half" : "") + '" ' + ctx.act("setup.dot", { i }) + ' aria-label="' + esc(n + ": " + (v === 2 ? "done" : v === 1 ? "partly done" : "not yet")) + '"><i></i>' + (phone ? "" : esc(n)) + "</button>"); })}
      ${st.later && st.later.length ? raw('<button type="button" class="ao-tray" ' + ctx.act("setup.tray") + ">" + I("list", 14) + "Finish setup · " + st.later.length + "</button>") : ""}</div>`;
    const headEl = h`<header class="ao-setup-head" data-key="setup-head">
      <div class="ao-setup-face${st.wait ? " wait" : ""}">${ctx.faceFor(exec, phone ? 70 : 96, { label: "Cindro" })}</div>
      <div class="act" role="status" aria-live="polite">${st.wait ? I("clock", 14) : raw('<span class="ao-livedot"></span>')}<span>${st.activity || "Ready"}</span></div>
      ${dots}</header>`;
    const items = st.log.map((it) => {
      if (it.kind === "bot") return h`<div class="ao-msg bot ao-up" data-key="${it.id}"><div class="bub ao-glass">${it.typing ? raw('<span class="ao-dots" aria-label="Cindro is typing"><i></i><i></i><i></i></span>') : it.text}</div></div>`;
      if (it.kind === "me") return h`<div class="ao-msg me ao-up" data-key="${it.id}"><div class="bub">${it.text}</div></div>`;
      if (it.kind === "note") return h`<p class="${"ao-snote" + (it.safe ? " safe" : "")}" data-key="${it.id}">${it.safe ? I("lock", 13) : ""}${it.text}</p>`;
      const c = it.card;
      return h`<section class="${"ao-scard ao-glass ao-up " + c.status + (st.pending === c.id ? " pending" : "") + (focus === c.id ? " focus" : "")}" data-key="${it.id}" aria-label="${c.title || c.type}">${cardBody(ctx, c, st)}</section>`;
    });
    const tries = st.phase !== "summary" && st.tries ? h`<div class="tries">${st.tries.map((t) => AO.chip(t.label, ctx.act("setup.send", { text: t.text })))}</div>` : "";
    const cmd = h`<div class="ao-setup-cmd" data-key="setup-cmd">${tries}<div class="ao-cmd ao-glass"><form ${ctx.act("setup.send")}><label class="ao-sr" for="ao-setup-in">Talk to Cindro</label><input id="ao-setup-in" name="text" autocomplete="off" value="${st.draft || ""}" placeholder="${phone ? "Talk to Cindro…" : "Talk to Cindro, ask anything, or paste a key"}" ${ctx.input("setup.input")}><button type="submit" class="ao-iconbtn" aria-label="Send">${I("arrow-up", 18)}</button></form></div></div>`;
    return h`<div class="ao-setup" ${AO.features(ctx)}>${headEl}<div class="ao-setlog" data-autoscroll="setup-log" role="log" aria-live="polite" aria-label="Setup chat">${items}</div>${cmd}</div>`;
  }

  // ------------------------------------------------------------------ Connect this PC (Windows)
  function connect(ctx) {
    const s = ctx.state, c = s.connect, cs = c.state;
    const step = /choose|switching/.test(cs) ? 0 : /searching|found|tailscale/.test(cs) ? 1 : /code|pairing|identity/.test(cs) ? 2 : 3;
    const stepper = h`<ol class="ao-cstep" aria-label="Steps">${["Choose", "Find your server", "Pair", "What bots may use"].map((t, i) => h`<li class="${i < step ? "done" : i === step ? "now" : ""}"><i>${i < step ? I("check", 12) : String(i + 1)}</i><span>${t}</span></li>`)}</ol>`;
    const srvName = (c.server && c.server.name) || "your server";
    const codeForm = h`<form class="ao-stack" style="align-items:center" ${ctx.act("connect.code")}><label for="ao-ccode" class="ao-small">The 6-digit code from ${srvName} (Settings › Devices › Add a computer)</label><input class="ao-codein" id="ao-ccode" name="code" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="••••••"><button type="submit" class="ao-btn ao-btn-primary">Pair</button></form>`;
    let body;
    if (cs === "choose-mode") body = h`<h1 class="ao-h1">How should this PC run Cindro?</h1><div class="ao-choose">
        <button type="button" class="ao-bigchoice ao-glass" ${ctx.act("connect.mode", { mode: "standalone" })}>${I("desktop", 28)}<strong>Run Cindro on this PC</strong><span>Cindro Core runs here. Best for your main computer.</span></button>
        <button type="button" class="ao-bigchoice ao-glass" ${ctx.act("connect.mode", { mode: "client" })}>${I("link", 28)}<strong>Connect to my Cindro Core</strong><span>Core already runs on another machine. This PC streams from it.</span></button></div>`;
    else if (cs === "switching-mode" || cs === "searching" || cs === "pairing") body = h`<div class="ao-orb" style="width:200px;height:200px">${ctx.faceFor(ctx.sel.bot("cindro"), 110, { label: "" })}</div><p class="ao-h3" role="status"><i class="ao-spin"></i> ${cs === "searching" ? "Looking for your server on Tailscale…" : cs === "pairing" ? "Pairing with " + srvName + "…" : c.switchText || "Restarting…"}</p>`;
    else if (cs === "found") {
      const list = s.servers.slice().sort((a, b) => (b.reachable ? 1 : 0) - (a.reachable ? 1 : 0));
      body = h`<h1 class="ao-h1">Find my server</h1><section class="ao-card ao-glass" style="width:min(560px,100%)"><div class="ao-list">${list.map((x) => AO.row({ icon: "server", title: x.name + (x.core ? " · Cindro Core" : ""), sub: x.reachable ? x.ip + " · " + x.ms + " ms" : "offline", right: x.reachable ? String(AO.btn("Use this", ctx.act("connect.pick", { server: x.name }), x.core ? "primary" : "", null, "ao-btn-sm")) : '<span class="ao-tag">Offline</span>', key: x.name }))}</div>
        <form class="ao-inline-form" style="margin-top:14px" ${ctx.act("connect.address")}><label class="ao-sr" for="ao-caddr">Type the address instead</label><input class="ao-input" id="ao-caddr" name="address" placeholder="Type it instead, like homebox" autocomplete="off"><button type="submit" class="ao-btn">Next</button></form></section>${AO.btn("Search again", ctx.act("connect.find"), "quiet", "refresh", "ao-btn-sm")}`;
    } else if (cs === "tailscale-missing") body = h`<h1 class="ao-h1">Tailscale isn't on</h1><section class="ao-card ao-glass amber" style="width:min(520px,100%)"><p class="ao-p">Your PC and your server talk over Tailscale, a private network just for your devices. It's missing or signed out on this PC.</p><div class="ao-btns" style="margin-top:12px">${AO.btn("Open Tailscale", ctx.act("connect.openTailscale"), "primary", "link")}${AO.btn("Search again", ctx.act("connect.find"), "", "refresh")}</div></section>`;
    else if (cs === "enter-code" || cs === "wrong-code") body = h`<h1 class="ao-h1">Pair with ${srvName}</h1><section class="ao-card ao-glass" style="width:min(480px,100%)">${cs === "wrong-code" && c.error ? h`<div class="ao-err" style="margin-bottom:12px">${I("alert", 16)}<span>${c.error}</span></div>` : ""}${codeForm}</section>`;
    else if (cs === "lend") body = h`<h1 class="ao-h1">What bots may use on this computer</h1><section class="ao-card ao-glass" style="width:min(620px,100%)">${[["files", "Files", "Documents and Downloads"], ["desktop", "Its desktop", "Open apps and click for you"], ["coding", "Claude Code", "Run coding tasks here"], ["realScreen", "The real screen", "Your own mouse and keyboard"]].map((x) => AO.opt(x[1], x[2], AO.seg(ctx, x[1], c.lend[x[0]], x[0] === "realScreen" ? [["off", "Never"], ["ask", "Ask"]] : [["off", "Never"], ["ask", "Ask"], ["on", "Yes"]], "connect.lend", (v) => ({ key: x[0], value: v })), null, "cl-" + x[0]))}<div class="ao-btns" style="margin-top:14px;justify-content:flex-end">${AO.btn("Finish", ctx.act("connect.finish"), "primary", "check")}</div></section>`;
    else if (cs === "paired") body = h`<div class="ao-orb" style="width:200px;height:200px">${ctx.faceFor(ctx.sel.bot("cindro"), 110, { label: "" })}</div><h1 class="ao-h1">Streaming from ${srvName}</h1><p class="ao-p">${(s.conn.client && s.conn.client.ms) || 23} ms · your bots are here now.</p><div class="ao-btns">${AO.btn("Forget this server", ctx.act("connect.forget"), "quiet", "x")}</div>`;
    else if (cs === "identity-changed") body = h`<section class="ao-card ao-glass red" style="width:min(520px,100%)"><div class="ao-card-head">${I("shield", 22)}<h2 class="ao-h3 ao-grow">This server is not the one you paired with</h2></div><p class="ao-p">Its fingerprint changed. If you didn't reinstall it, don't continue.</p><div class="ao-btns" style="margin-top:12px">${AO.btn("Pair again", ctx.act("connect.pairAgain"), "primary")}${AO.btn("Go back to this PC", ctx.act("connect.forget"), "quiet")}</div></section>`;
    else body = AO.empty("link", "Connect this PC", "", AO.btn("Start", ctx.act("connect.find"), "primary"));
    return h`<div class="ao-connect" ${AO.features(ctx)}><div class="ao-connect-top"><span class="ao-brand">${raw('<i class="dot"></i>')}cindro</span>${stepper}</div><div class="ao-connect-main" data-key="${"cn-" + cs}">${body}</div></div>`;
  }

  // ------------------------------------------------------------------ Android: Pair your phone
  function scanner(ctx) {
    const sc = ctx.state.scanner, st = sc.state;
    const typeForm = h`<form class="ao-stack" ${ctx.act("scanner.submit")}><div class="ao-field"><label for="ao-shost">Your PC's address</label><input class="ao-input" id="ao-shost" name="host" placeholder="work-pc" autocomplete="off" data-keep value="${sc.host || ""}"></div><div class="ao-field"><label for="ao-scode">6-digit code</label><input class="ao-codein" id="ao-scode" name="code" inputmode="numeric" maxlength="7" autocomplete="one-time-code" placeholder="••••••"></div>${sc.error ? AO.note(sc.error, "red", "alert") : ""}<button type="submit" class="ao-btn ao-btn-primary ao-btn-block">Pair</button></form>`;
    let body;
    if (st === "camera-permission") body = h`<div class="ao-ph-hero">${I("camera", 40)}</div><h1 class="ao-h2">Pair with your PC</h1><p class="ao-p">Open Cindro on your PC, go to Settings › Devices › Add a phone, and scan the code it shows. Cindro needs the camera for that.</p><div class="ao-stack" style="width:100%">${AO.btn("Allow camera", ctx.act("scanner.allowCamera"), "primary", "camera", "ao-btn-block")}${AO.btn("Type it instead", ctx.act("scanner.type"), "", "keyboard", "ao-btn-block")}${AO.btn("Not now", ctx.act("scanner.denyCamera"), "quiet", null, "ao-btn-block")}</div>`;
    else if (st === "camera-denied") body = h`<div class="ao-ph-hero">${I("camera", 40)}</div><h1 class="ao-h2">No camera</h1><p class="ao-p">That's fine. Type the code instead, or allow the camera in Android settings.</p><div class="ao-stack" style="width:100%">${AO.btn("Type it instead", ctx.act("scanner.type"), "primary", "keyboard", "ao-btn-block")}${AO.btn("Allow camera", ctx.act("scanner.allowCamera"), "", "camera", "ao-btn-block")}</div>`;
    else if (st === "scanning") body = h`<button type="button" class="ao-viewfinder" ${ctx.act("scanner.scan")} aria-label="Point at the code on your PC"><span class="c tl"></span><span class="c tr"></span><span class="c bl"></span><span class="c br"></span><span class="line"></span><span class="ghost">${AO.qr("jarvis://pair", 120)}</span></button><p class="ao-p" role="status">Point at the code on your PC</p><div class="ao-stack" style="width:100%">${AO.btn("Type it instead", ctx.act("scanner.type"), "", "keyboard", "ao-btn-block")}</div>`;
    else if (st === "typing") body = h`<h1 class="ao-h2">Type it instead</h1>${typeForm}${AO.btn("Use the camera", ctx.act("scanner.retry"), "quiet", "camera")}`;
    else if (st === "pairing") body = h`<div class="ao-orb" style="width:180px;height:180px">${ctx.faceFor(ctx.sel.bot("cindro"), 96, { label: "" })}</div><p class="ao-h3" role="status"><i class="ao-spin"></i> Pairing with your PC…</p>`;
    else if (st === "paired") body = h`<div class="ao-orb" style="width:180px;height:180px">${ctx.faceFor(ctx.sel.bot("cindro"), 96, { label: "" })}<i class="ao-ring-green"></i></div><h1 class="ao-h2">Paired with cindro-core</h1><p class="ao-small">Check these words match your PC:</p><p class="ao-words">maple · orbit · lantern · seven</p>`;
    else body = h`<div class="ao-ph-hero red">${I("alert", 40)}</div><h1 class="ao-h2">${st === "expired-code" ? "That code expired" : "Not on the same network"}</h1><p class="ao-p">${st === "expired-code" ? "Ask your PC for a new one: Settings › Devices › Add a phone." : "Your phone can't see your PC. Turn on Tailscale on both, then try again."}</p><div class="ao-stack" style="width:100%">${AO.btn("Try again", ctx.act("scanner.retry"), "primary", "refresh", "ao-btn-block")}${AO.btn("Type it instead", ctx.act("scanner.type"), "", "keyboard", "ao-btn-block")}</div>`;
    return h`<div class="ao-phflow" ${AO.features(ctx)}><div class="ao-phflow-top"><span class="ao-brand">${raw('<i class="dot"></i>')}cindro</span></div><div class="ao-phflow-main" data-key="${"sc-" + st}">${body}</div></div>`;
  }

  // ------------------------------------------------------------------ Android: Set up this phone
  function phoneSetup(ctx) {
    const s = ctx.state, ps = s.phoneSetup, cur = ps.steps[ps.step];
    const dots = h`<ol class="ao-cstep compact" aria-label="Steps">${ps.steps.map((x, i) => raw('<li class="' + (x.state === "done" ? "done" : x.state === "later" ? "later" : i === ps.step && !ps.done ? "now" : "") + '"><button type="button" ' + ctx.act("phoneSetup.go", { i }) + ' aria-label="' + esc("Step " + (i + 1) + ": " + x.title + (x.state === "done" ? ", done" : x.state === "later" ? ", later" : "")) + '"><i>' + (x.state === "done" ? I("check", 12) : String(i + 1)) + "</i></button></li>"))}</ol>`;
    let body;
    if (ps.done) {
      body = h`<div class="ao-orb" style="width:180px;height:180px">${ctx.faceFor(ctx.sel.bot("cindro"), 96, { label: "" })}<i class="ao-ring-green"></i></div><h1 class="ao-h2">This phone is ready</h1><div class="ao-checkrows" style="width:100%">${ps.steps.map((x) => h`<div class="${"ao-checkrow " + (x.state === "done" ? "ok" : "no")}"><span class="s">${x.state === "done" ? I("check", 13) : I("clock", 12)}</span><span class="ao-grow">${x.title}</span><span class="v">${x.state === "done" ? "Done" : "Later"}</span></div>`)}</div>${AO.btn("Open Cindro", ctx.act("phoneSetup.finish"), "primary", "arrow-right", "ao-btn-block")}`;
    } else {
      const k = cur.key, e = ps.error;
      let extra = "";
      if (k === "notifications") extra = h`<ul class="ao-willlist"><li>${I("bell", 13)}Approvals and alerts</li><li>${I("bell", 13)}Full-screen alerts for calls and STOP</li></ul>`;
      if (k === "awake") extra = h`<p class="ao-small">Android may stop apps to save battery. This keeps Cindro connected.</p>`;
      if (k === "fingerprint") extra = e === "fingerprint-not-enrolled" ? h`${AO.note("No fingerprint is set up on this phone yet. Add one in Android settings first.", "amber", "fingerprint")}${AO.btn("I added one", ctx.act("phoneSetup.enrolled"), "", "check", "ao-btn-block")}` : h`<div class="ao-fp" aria-hidden="true">${I("fingerprint", 44)}</div><p class="ao-small" style="text-align:center">One fingerprint, then your phone PIN once.</p>`;
      if (k === "tools") extra = h`<div style="width:100%">${s.thisDevice.phoneTools.map((x) => AO.opt(x.label, null, AO.seg(ctx, x.label, x.value, AO.OAO, "phoneTool.set", (v) => ({ key: x.key, value: v })), null, "pst-" + x.key))}</div>`;
      const main = k === "pin" ? h`<form class="ao-stack" style="width:100%" ${ctx.act("phoneSetup.allow")}><div class="ao-field"><label for="ao-pin1">New PIN</label><input class="ao-codein" id="ao-pin1" name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="••••••"></div><div class="ao-field"><label for="ao-pin2">Type it again</label><input class="ao-codein" id="ao-pin2" name="pin2" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="••••••"></div>${e === "pin-format" ? AO.note("The PIN needs 6 digits.", "red", "alert") : ""}<p class="ao-small">3 tries, then a 30-minute lock.</p><button type="submit" class="ao-btn ao-btn-primary ao-btn-block">${cur.button}</button></form>`
        : h`${e === "permission-denied" ? AO.note("Android said no. You can allow it in Android settings, or do it later.", "red", "alert") : ""}${k === "fingerprint" && e === "fingerprint-not-enrolled" ? "" : AO.btn(e === "permission-denied" ? "Try again" : cur.button, ctx.act("phoneSetup.allow"), "primary", k === "fingerprint" ? "fingerprint" : null, "ao-btn-block")}${/notifications|awake/.test(k) && e !== "permission-denied" ? AO.btn("Don't allow", ctx.act("phoneSetup.deny"), "quiet", null, "ao-btn-block") : ""}`;
      body = h`<p class="ao-cap">Step ${ps.step + 1} of ${ps.steps.length}</p><h1 class="ao-h2">${cur.title}</h1><p class="ao-p">${cur.text}</p>${extra}${main}${AO.btn("Later", ctx.act("phoneSetup.later"), "quiet", null, "ao-btn-block")}`;
    }
    return h`<div class="ao-phflow" ${AO.features(ctx)}><div class="ao-phflow-top"><span class="ao-brand">${raw('<i class="dot"></i>')}Set up this phone</span>${dots}</div><div class="ao-phflow-main" data-key="${"ps-" + ps.step + (ps.done ? "d" : "")}">${body}<p class="ao-small" style="margin-top:auto;text-align:center">Your PC's pair card ticks each step live.</p></div></div>`;
  }

  Sim.extendLook("a", { screens: { "setup-chat": setupChat, connect, "phone-pair-scanner": scanner, "phone-setup": phoneSetup } });
})();
