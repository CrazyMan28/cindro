// Look A · Orbit: Settings, part 2. Connections, Permissions, Vault, Usage & updates, and the custom page.
(function () {
  "use strict";
  const Sim = window.Sim, AO = Sim.AO, h = Sim.h, raw = Sim.raw, esc = Sim.esc, fmt = Sim.fmt, I = AO.I;
  const OAO = AO.OAO;
  const bn = (ctx, id) => (ctx.sel.bot(id) || { name: id }).name;

  // ------------------------------------------------------------------ Accounts
  function accounts(ctx) {
    const s = ctx.state;
    const card = (a) => {
      const conn = a.status === "connected", exp = a.status === "expired";
      return h`<section class="${"ao-card ao-glass" + (exp ? " amber" : "")}" data-key="${a.id}" ${ctx.feature("A.accounts")}><div class="ao-card-head"><span class="ao-row-ic">${I(a.id === "github" ? "git" : a.id === "google" ? "mail" : "book", 18)}</span><div class="ao-grow"><h3 class="ao-h3">${a.name}</h3><p class="ao-small">${conn ? "Connected as " + a.as : exp ? "Needs you to sign in again" : "Not connected"} · ${a.parts.join(", ")}</p></div>${conn ? AO.tag("Connected", "green") : exp ? AO.tag("Expired", "amber") : ""}</div>
        ${conn && a.grants.length ? h`<div class="ao-list">${a.grants.map((g) => h`<div class="ao-opt" data-key="${a.id + g.bot + g.part}">${AO.botFace(ctx, g.bot, 26)}<div class="ao-row-main"><strong>${bn(ctx, g.bot)} · ${g.part}</strong><span>Read ${g.read === "on" ? "on" : "off"} · write ${g.write === "asks" ? "asks first" : g.write}</span></div><div class="ao-row-right" style="display:flex;gap:6px;flex-wrap:wrap">
          ${AO.secure(ctx, "grant:" + a.id + ":" + g.bot + ":" + g.part + ":read", AO.seg(ctx, "Read", g.read, [["off", "No read"], ["on", "Read"]], "account.grant", (v) => ({ id: a.id, bot: g.bot, part: g.part, field: "read", value: v })))}
          ${AO.secure(ctx, "grant:" + a.id + ":" + g.bot + ":" + g.part + ":write", AO.seg(ctx, "Write", g.write, [["off", "No write"], ["asks", "Asks"], ["on", "Write"]], "account.grant", (v) => ({ id: a.id, bot: g.bot, part: g.part, field: "write", value: v })))}</div></div>`)}</div>` : ""}
        ${a.id === "google" && conn ? h`${AO.opt("Watch my mail", "Bots notice important email.", AO.sw("Watch my mail", a.mailWatch, ctx.input("account.mailWatch")), "eye")}${AO.opt("Save drafts", "Replies wait as drafts until you OK them.", AO.sw("Save drafts", a.saveDrafts, ctx.input("account.saveDrafts")), "edit")}` : ""}
        ${a.id === "github" && conn ? AO.opt("GitHub app key", a.app ? "Using " + a.app : "Optional: use an app instead of your token.", AO.btn("Pick a key file", ctx.act("github.app"), "", "key", "ao-btn-sm"), "key") : ""}
        ${a.id === "canvas" && !conn ? h`<form class="ao-inline-form" ${ctx.act("canvas.token")}><label class="ao-sr" for="ao-cvt">Canvas token</label><input class="ao-input" id="ao-cvt" name="token" type="password" placeholder="Paste a Canvas token: it goes straight to the vault" autocomplete="off"><button type="submit" class="ao-btn ao-btn-primary">${I("lock", 14)}Save</button></form>` : ""}
        <div class="ao-btns" style="margin-top:10px">${conn ? AO.btn("Remove", ctx.act("account.remove", { id: a.id }), "quiet", "trash", "ao-btn-sm") : AO.btn(exp ? "Sign in again" : "Connect", ctx.act("account.connect", { id: a.id }), "primary", "link", "ao-btn-sm")}</div></section>`;
    };
    const fp = s.ui.view.filePicker;
    return AO.setPage(ctx, h`${fp ? h`<div class="ao-card ao-glass blue"><h3 class="ao-h3">Pick the GitHub app key</h3><div class="ao-list">${fp.files.map((f) => AO.row({ icon: "file", title: f, attrs: ctx.act("github.pick", { file: f }) }))}</div></div>` : ""}${s.accounts.map(card)}`);
  }

  // ------------------------------------------------------------------ Tools
  function tools(ctx) {
    const s = ctx.state, mine = s.tools.filter((t) => t.owner === "Cindro"), theirs = s.tools.filter((t) => t.owner !== "Cindro");
    const row = (t) => h`<div class="ao-opt" data-key="${t.id}"><span class="ao-row-ic">${I(t.status === "testing" ? "spinner" : t.status === "changed" ? "alert" : t.status === "failed" ? "x-circle" : "plug", 18)}</span><div class="ao-row-main"><strong>${t.name}</strong><span>${t.status === "testing" ? "Testing…" : t.test || (t.count + " tools · by " + t.by)}${t.status === "changed" && t.change ? " · " + t.change : ""}</span></div>
      <div class="ao-row-right" style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">${t.status === "changed" ? AO.btn("Approve change", ctx.act("tool.approveChange", { id: t.id }), "amber", null, "ao-btn-sm") : ""}${AO.btn("Test", ctx.act("tool.test", { id: t.id }), "quiet", null, "ao-btn-sm")}${AO.secure(ctx, "tool:" + t.id, AO.sw((t.on ? "Turn off " : "Turn on ") + t.name, t.on, ctx.input("tool.toggle", { id: t.id })))}</div></div>`;
    const body = h`${AO.sec("Tool connections", h`${mine.map(row)}<form class="ao-inline-form" style="margin-top:10px" ${ctx.act("tool.add")}><label class="ao-sr" for="ao-tadd">Add a Tool connection</label><input class="ao-input" id="ao-tadd" name="name" placeholder="Add one, like Notion" autocomplete="off"><button type="submit" class="ao-btn">${I("plus", 14)}Add</button></form>`, "plug")}
      ${AO.sec("Brains' own tools", h`${theirs.map(row)}`, "brain")}
      ${AO.sec("Add-ons", h`<div class="ao-grid-2">${s.addons.map((a) => h`<div class="ao-card ao-glass" style="padding:14px" data-key="${a.id}"><strong>${a.name}</strong><p class="ao-small">${a.about}</p><div class="ao-btns" style="margin-top:8px">${a.installed ? h`${AO.tag("Installed", "green")}${AO.btn("Remove", ctx.act("addon.remove", { id: a.id }), "quiet", null, "ao-btn-sm")}` : AO.secure(ctx, "addon:" + a.id, AO.btn("Install", ctx.act("addon.install", { id: a.id }), "primary", "download", "ao-btn-sm"))}</div></div>`)}</div>`, "puzzle")}
      ${ctx.detailed ? AO.sec("Gateway", h`<div class="ao-kv"><span>Status</span><b>Running · 48 tools</b><span>Tokens</span><b>3 active</b></div>`, "server") : ""}`;
    return AO.setPage(ctx, body);
  }

  // ------------------------------------------------------------------ Devices
  function devices(ctx) {
    const s = ctx.state, open = s.ui.view.devOpen && s.devices.find((d) => d.id === s.ui.view.devOpen);
    if (open && open.coding) {
      const d = open;
      const body = h`${AO.btn("All devices", ctx.act("ui.tab", { key: "devOpen", value: "" }), "quiet", "arrow-left", "ao-btn-sm")}
        <section class="ao-card ao-glass"><div class="ao-card-head"><span class="ao-row-ic">${I(d.icon, 20)}</span><div class="ao-grow"><h3 class="ao-h3">${d.name}</h3><p class="ao-small">${d.kind} · ${d.status === "online" ? "online · " + d.latency + " ms" : "offline: missed 3 check-ins"}</p></div>${AO.tag(d.status === "online" ? "Online" : "Offline", d.status === "online" ? "green" : "")}</div></section>
        ${AO.sec("Coding helpers", h`${d.coding.map((a) => h`<div data-key="${"ca-" + a.name}">${AO.opt(a.name, a.text, a.state === "missing" ? AO.btn("Install", ctx.act("device.install", { device: d.id, agent: a.name }), "primary", "download", "ao-btn-sm") : a.state === "signin" ? AO.btn("Sign in", ctx.act("device.signin", { device: d.id, agent: a.name }), "", "user", "ao-btn-sm") : a.state === "ready" ? AO.tag("Ready", "green") : AO.tag(a.text, "blue"), "terminal")}${a.lines && a.lines.length ? h`<div class="ao-term" style="margin:0 0 10px">${a.lines.map((l) => h`<div class="${/^Done/.test(l) ? "ok" : ""}">${l}</div>`)}</div>` : ""}</div>`)}`, "terminal")}
        ${AO.sec("What bots may use on " + d.name, h`${Object.keys(d.lend).map((k) => AO.opt({ files: "Files", desktop: "Its desktop", coding: "Coding helpers", realScreen: "The real screen" }[k] || k, null, AO.secure(ctx, "dlend:" + d.id + ":" + k, AO.seg(ctx, k, d.lend[k], OAO, "device.lend", (v) => ({ device: d.id, key: k, value: v }))), null, "dl-" + k))}
          ${AO.opt("Sharing", d.sharing ? "On · shared: " + d.sharedFolders.join(", ") : "Off", AO.secure(ctx, "sharing:" + d.id, AO.sw("Sharing", d.sharing, ctx.input("device.sharing", { device: d.id }))), "share")}
          <div class="ao-btns">${AO.btn("Share another folder", ctx.act("device.addFolder", { device: d.id, path: "~/Documents/work" }), "", "folder", "ao-btn-sm")}</div>`, "sliders")}
        <div class="ao-btns">${AO.btn("Remove " + d.name, ctx.act("device.remove", { id: d.id }), "danger", "trash")}</div>`;
      return AO.setPage(ctx, body, { title: d.name });
    }
    const body = h`<div class="ao-stack">${s.devices.map((d) => h`<section class="ao-card ao-glass" data-key="${d.id}"><div class="ao-card-head"><span class="ao-row-ic">${I(d.icon, 20)}</span><div class="ao-grow"><h3 class="ao-h3">${d.name}${d.thisDevice ? raw(' <span class="ao-tag blue">This PC</span>') : ""}</h3><p class="ao-small">${d.note || d.kind}${d.latency ? " · " + d.latency + " ms" : ""}${d.battery ? " · battery " + d.battery + "%" : ""} · ${d.status === "online" ? "seen just now" : "offline"}</p></div>${AO.tag(d.status === "online" ? "Online" : "Offline", d.status === "online" ? "green" : "")}</div>
        <div class="ao-btns">${d.coding ? AO.btn("Open", ctx.act("ui.tab", { key: "devOpen", value: d.id }), "primary", null, "ao-btn-sm") : ""}${d.id === "pixel" && ctx.isAndroid ? AO.btn("Unpair this phone", ctx.act("device.unpairPhone"), "danger", null, "ao-btn-sm") : ""}${!d.thisDevice ? AO.btn("Remove", ctx.act("device.remove", { id: d.id }), "quiet", "trash", "ao-btn-sm") : ""}</div></section>`)}</div>
      ${AO.sec("Add a device", h`<div class="ao-btns">${AO.btn("Add a phone", ctx.act("pair.start", { kind: "phone" }), "primary", "phone")}${AO.btn("Add a computer", ctx.act("pair.start", { kind: "computer" }), "", "laptop")}${ctx.hidden("extension-pair") ? "" : AO.btn("Add a browser", ctx.act("pair.start", { kind: "browser" }), "", "globe")}</div>`, "plus")}`;
    return AO.setPage(ctx, body);
  }

  // ------------------------------------------------------------------ This device
  function thisDevice(ctx) {
    const t = ctx.state.thisDevice;
    let body;
    if (ctx.isAndroid) {
      body = h`${AO.note("What bots may use on this phone. Turning one on needs your fingerprint.", "", "fingerprint")}
        ${AO.sec("Phone tools", h`${t.phoneTools.map((x) => AO.opt(x.label, x.os === "needed" ? "Android permission needed" : x.os === "granted" ? "Android allows it" : "Android asks each time", h`${x.os === "needed" ? AO.btn("Allow in Android", ctx.act("phoneTool.grant", { key: x.key }), "", null, "ao-btn-sm") : ""}${AO.seg(ctx, x.label, x.value, OAO, "phoneTool.set", (v) => ({ key: x.key, value: v }))}`, null, "pt-" + x.key))}`, "phone")}`;
    } else {
      const sh = t.sharing, steps = sh.steps, at = sh.state === "setting-up" ? 0 : sh.state === "waiting" ? 1 : 2;
      body = h`${AO.sec("What bots may use on this PC", h`${t.lend.map((x) => AO.opt(x.label, x.key === "realScreen" ? "Your real mouse and keyboard. Always asks." : null, AO.secure(ctx, "lend:" + x.key, AO.seg(ctx, x.label, x.value, OAO, "lend.set", (v) => ({ key: x.key, value: v }))), null, "ld-" + x.key))}`, "sliders")}
        ${AO.sec("Sharing", h`<div class="ao-steprow">${steps.map((x, i) => h`<span class="${i < at ? "done" : i === at ? (sh.state === "ready" ? "done" : "now") : ""}">${i < at || sh.state === "ready" ? I("check", 12) : ""}${x}</span>`)}</div><p class="ao-small" style="margin-top:8px">${sh.verified ? "Verified · " + sh.rotated : "Not verified yet"}</p><div class="ao-btns" style="margin-top:10px">${AO.btn("Run setup again", ctx.act("sharing.rerun"), "", "refresh", "ao-btn-sm")}</div>`, "share")}
        ${AO.sec("Chrome", AO.opt("Cindro in Chrome", t.chrome.state === "connected" ? "Connected " + fmt.ago(t.chrome.seenAt) : "Not seen for a while", AO.btn("Open Chrome", ctx.act("chrome.open"), "", "globe", "ao-btn-sm"), "globe"), "globe")}`;
    }
    return AO.setPage(ctx, body);
  }

  // ------------------------------------------------------------------ Folders
  function folders(ctx) {
    const s = ctx.state;
    const body = h`${AO.note("Each bot has a folder that stays the same on your PC and laptop. Skipped: hidden files, links, files over 16 MB.", "", "folder")}
      ${s.folders.map((f) => h`<section class="${"ao-card ao-glass" + (f.state === "conflict" ? " amber" : "")}" data-key="${"fo-" + f.bot}"><div class="ao-card-head">${AO.botFace(ctx, f.bot, 30)}<div class="ao-grow"><h3 class="ao-h3 ao-mono" style="font-size:14px">${f.path}</h3><p class="ao-small">${f.machines.join(" ↔ ")} · ${f.state === "syncing" ? "Syncing…" : f.state === "conflict" ? "A file changed in two places" : f.state === "offline" ? "Waiting for the laptop" : "Synced " + fmt.ago(f.lastSync)}</p></div>${AO.tag(f.state === "synced" ? "Synced" : f.state === "conflict" ? "Conflict" : f.state === "syncing" ? "Syncing" : "Offline", f.state === "synced" ? "green" : f.state === "conflict" ? "amber" : "blue")}</div>
        <div class="ao-btns">${f.state === "conflict" ? AO.a(ctx, "inbox-needs-you", null, "<span>Fix the conflict</span>", "ao-btn ao-btn-amber ao-btn-sm") : AO.btn("Sync now", ctx.act("folder.sync", { bot: f.bot }), "", "refresh", "ao-btn-sm")}${AO.btn("Stop syncing", ctx.act("folder.stop", { bot: f.bot }), "quiet", null, "ao-btn-sm")}</div></section>`)}
      ${AO.sec("Add a folder", h`<div class="ao-btns">${ctx.sel.bots().filter((b) => !s.folders.some((f) => f.bot === b.id)).map((b) => AO.btn("Give " + b.name + " a folder", ctx.act("folder.choose", { bot: b.id }), "", "folder", "ao-btn-sm"))}</div>`, "plus")}`;
    return AO.setPage(ctx, body);
  }

  // ------------------------------------------------------------------ Phone calls
  function phoneCalls(ctx) {
    const p = ctx.state.phoneLine;
    const setup = h`<div class="ao-checkrows">${[["Phone line key", !!p.keyTail, "…" + (p.keyTail || "")], ["Voice for calls (Mistral)", true, "…71d"], ["Calling is set up", p.setUp && !p.error, p.number], ["Caller ID verified", p.setUp, ""]].map((x) => h`<div class="${"ao-checkrow " + (x[1] ? "ok" : "no")}"><span class="s">${x[1] ? I("check", 13) : I("x", 13)}</span><span class="ao-grow">${x[0]}</span><span class="v">${x[1] ? x[2] : ""}</span></div>`)}</div>
      ${p.error ? AO.note(p.error, "red", "alert") : ""}
      ${!p.setUp ? h`<form class="ao-inline-form" style="margin-top:10px" ${ctx.act("phoneline.key")}><label class="ao-sr" for="ao-plk">Phone line key</label><input class="ao-input" id="ao-plk" name="secret" type="password" placeholder="Paste the phone line key: it goes straight to the vault" autocomplete="off"><button type="submit" class="ao-btn">${I("lock", 14)}Save</button></form><div class="ao-btns" style="margin-top:10px">${AO.btn(p.verifying ? "Setting up…" : "Set up calling", ctx.act("phoneline.setup"), "primary", p.verifying ? "spinner" : "call")}</div>` : ""}`;
    const body = h`${AO.sec(p.setUp ? "Your bots' number: " + p.number : "Set up a phone line", setup, "call")}
      ${AO.sec("Answering", h`${AO.opt("Who answers", "Calls to " + p.number, h`<div class="ao-btns">${ctx.sel.bots().slice(0, 4).map((b) => AO.chip(b.name, ctx.act("phoneline.answerer", { bot: b.id }), p.answerer === b.id))}</div>`, "call-in")}
        ${AO.opt("Screen unknown callers", "Echo asks who it is and why, then tells you.", AO.sw("Screen unknown callers", p.screening, ctx.input("phoneline.screening")), "shield")}`, "call-in")}
      ${AO.sec("What bots may do on calls", h`${p.rules.map((r, i) => AO.opt(r.text, null, AO.seg(ctx, r.text, r.value, [["off", "Off"], ["asks", "Asks"], ["on", "On"]], "phoneline.rule", (v) => ({ i, value: v })), null, "pr-" + i))}<div class="ao-btns" style="margin-top:8px">${AO.btn("Test a rule", ctx.act("phoneline.testRule"), "", "play", "ao-btn-sm")}</div>`, "shield")}
      ${AO.sec("Relay puck", AO.opt("Bluetooth relay", p.puck.state, AO.sw("Bluetooth relay", p.puck.on, ctx.input("phoneline.puck")), "bluetooth"), "bluetooth")}
      ${ctx.isAndroid ? AO.sec("This phone", h`${[["callPermission", "Calls"], ["smsPermission", "Texts"]].map((x) => AO.opt(x[1], p.android[x[0]] ? "Allowed" : "Not allowed", p.android[x[0]] ? AO.tag("Allowed", "green") : AO.btn("Allow", ctx.act("phoneline.androidGrant", { key: x[0] }), "primary", null, "ao-btn-sm")))}${AO.opt("Battery", p.android.battery, AO.tag(p.android.battery, "green"))}`, "phone") : ""}`;
    return AO.setPage(ctx, body);
  }

  // ------------------------------------------------------------------ Remote machines
  function remote(ctx) {
    const r = ctx.state.remote, px = r.proxmox;
    if (ctx.hidden("remote-machines") || ctx.isAndroid) return AO.setPage(ctx, AO.empty("server", "Remote machines are managed from your PC", "Open Cindro on WORK-PC to pair or change them."));
    const act = (v) => v.action ? h`<span class="ao-small">${I("spinner", 12)} ${v.action.label} · ${fmt.dur((ctx.now - v.action.startedAt) / 1000)} (can take up to ${v.action.max})</span>` : "";
    const body = h`${AO.sec("Machines", h`${r.machines.map((m) => h`<div class="ao-opt" data-key="${m.id}"><span class="ao-row-ic">${I("server", 18)}</span><div class="ao-row-main"><strong>${m.name}</strong><span>${m.os} · ${m.status} · tools: ${m.tools}${m.lastScreenshot ? " · screenshot " + fmt.ago(m.lastScreenshot) : ""}</span></div><div class="ao-row-right" style="display:flex;gap:6px;flex-wrap:wrap">${AO.btn("Screenshot", ctx.act("remote.screenshot", { id: m.id }), "", "camera", "ao-btn-sm")}${AO.btn("Install tools", ctx.act("remote.install", { id: m.id }), "quiet", null, "ao-btn-sm")}${AO.btn("Remove", ctx.act("remote.remove", { id: m.id }), "quiet", "trash", "ao-btn-sm")}</div></div>`)}
        <form class="ao-inline-form" style="margin-top:10px" ${ctx.act("remote.pair")}><label class="ao-sr" for="ao-rpc">Pairing code</label><input class="ao-input" id="ao-rpc" name="code" inputmode="numeric" maxlength="7" placeholder="6-digit code from the machine" autocomplete="off"><button type="submit" class="ao-btn ao-btn-primary">Pair</button></form>${r.pairError ? AO.note(r.pairError, "red", "alert") : ""}`, "server")}
      ${ctx.hidden("proxmox") ? "" : AO.sec("Proxmox · " + px.host, h`<p class="ao-p">${px.report}</p>
        <div class="ao-list" style="margin-top:10px">${px.vms.map((v) => h`<div class="ao-opt" data-key="${v.id}"><span class="ao-row-ic">${I("box", 18)}</span><div class="ao-row-main"><strong>${v.id} · ${v.name}</strong><span>${v.state} · disk ${v.disk}%</span>${AO.bar(v.disk / 100, v.disk > 90 ? "amber" : "")}${act(v)}</div><div class="ao-row-right">${AO.btn("Restart", ctx.act("vm.restart", { vm: v.id }), "", "refresh", "ao-btn-sm")}</div></div>`)}</div>
        ${ctx.sel.question("q-vm104") && ctx.sel.question("q-vm104").state === "pending" ? h`<div class="ao-note amber" style="margin-top:10px">${I("help", 16)}<span class="ao-grow">${ctx.sel.question("q-vm104").text}</span></div><div class="ao-btns" style="margin-top:8px">${ctx.sel.question("q-vm104").options.map((o) => AO.chip(o, ctx.act("vm.answer", { vm: "vm-104", option: o })))}</div>` : ""}
        <div class="ao-btns" style="margin-top:12px">${AO.btn(px.scout.state === "running" ? "Scouting… " + Math.round((px.scout.progress || 0) * 100) + "%" : "Run a scout", ctx.act("proxmox.scout"), "", "search", "ao-btn-sm")}<span class="ao-small">${px.scout.text}</span></div>
        ${ctx.detailed ? h`<div class="ao-sec">${AO.cap("Rules")}</div><div class="ao-list">${px.rules.map((x) => AO.row({ icon: "bell", title: x.text, sub: x.hits + " times" }))}</div>` : ""}`, "homelab")}`;
    return AO.setPage(ctx, body);
  }

  // ------------------------------------------------------------------ Permissions
  function permissions(ctx) {
    const p = ctx.state.permissions, needPin = !ctx.state.vault.recoveryPin;
    const over = p.overview.filter((o) => !(o.id === "ov-pin" && !needPin));
    const fix = over.filter((o) => !o.ok);
    const body = h`
      <section class="${"ao-card ao-glass" + (fix.length ? " amber" : "")}"><div class="ao-card-head"><span class="ao-row-ic">${I(fix.length ? "alert" : "shield-check", 18)}</span><h3 class="ao-h3 ao-grow">${fix.length ? fix.length + (fix.length === 1 ? " thing to fix" : " things to fix") : "All good"}</h3></div>
        <div class="ao-list">${over.map((o) => o.ok ? AO.row({ icon: "check-circle", title: o.text, key: o.id }) : o.id === "ov-pin" ? h`<div class="ao-opt" data-key="${o.id}"><span class="ao-row-ic">${I("key", 18)}</span><div class="ao-row-main"><strong>${o.text}</strong><span>Used when your phone isn't around.</span></div><form class="ao-inline-form" ${ctx.act("vault.recoveryPin")}><label class="ao-sr" for="ao-prpin">New recovery PIN</label><input class="ao-input" id="ao-prpin" name="pin" inputmode="numeric" maxlength="6" placeholder="6 digits" autocomplete="off" style="width:120px"><button type="submit" class="ao-btn ao-btn-amber ao-btn-sm">${o.fix}</button></form></div>` : AO.row({ icon: "alert", title: o.text, right: String(AO.btn(o.fix, ctx.act(o.act), "amber", null, "ao-btn-sm")), key: o.id }))}</div></section>
      ${AO.sec("How bots ask", h`${AO.secure(ctx, "policy", AO.seg(ctx, "Permissions mode", p.mode, p.modes.map((m) => [m, m]), "policy.mode", (m) => ({ mode: m })))}<p class="ao-small" style="margin-top:10px">${{ "Read-only": "Bots can look but not change anything.", Ask: "Bots ask before every change.", "Auto-review": "A reviewer checks each step; risky ones still ask you.", "Run everything": "Bots act without asking. Your house rules still apply." }[p.mode]}</p>`, "shield")}
      ${AO.sec("Rules", h`${p.rules.map((r) => AO.opt(r.text, null, AO.sw(r.text, r.on, ctx.input("policy.ruleToggle", { id: r.id })), "list", r.id))}<form class="ao-inline-form" style="margin-top:10px" ${ctx.act("policy.ruleAdd")}><label class="ao-sr" for="ao-rule">New rule</label><input class="ao-input" id="ao-rule" name="text" placeholder="Like: Ask before deleting files" autocomplete="off"><button type="submit" class="ao-btn">${I("plus", 14)}Add</button></form>`, "list")}
      ${AO.sec("Standing OKs", h`<div class="ao-list">${p.grants.length ? p.grants.map((g) => AO.row({ face: String(AO.botFace(ctx, g.bot, 26)), title: bn(ctx, g.bot) + " may " + fmt.lowerFirst(g.text), sub: g.scope + " · since " + fmt.ago(g.at), right: String(AO.btn("Revoke", ctx.act("policy.grantRevoke", { id: g.id }), "quiet", null, "ao-btn-sm")), key: g.id })) : h`<p class="ao-small">None.</p>`}</div>`, "shield-check")}
      ${AO.sec("Try a rule", h`<form class="ao-inline-form" ${ctx.act("policy.try")}><label class="ao-sr" for="ao-try">What would happen if…</label><input class="ao-input" id="ao-try" name="text" placeholder="Forge deletes a file in ~/code" autocomplete="off"><button type="submit" class="ao-btn">${I("play", 14)}Try</button></form>${p.tryResult ? AO.note(p.tryResult.text + " → " + p.tryResult.verdict + ". " + p.tryResult.why, "", "info") : ""}`, "play")}`;
    return AO.setPage(ctx, body);
  }

  // ------------------------------------------------------------------ Safety
  function safety(ctx) {
    const sf = ctx.state.safety, ev = sf.evaluation;
    const body = h`${AO.sec("The reviewer", h`<p class="ao-p">${sf.runsOn}</p><div class="ao-btns" style="margin-top:10px">${sf.options.map((o) => AO.chip(o, ctx.act("safety.reviewer", { name: o }), sf.reviewer === o))}</div>
        <div class="ao-btns" style="margin-top:12px">${AO.btn(sf.testing ? "Testing…" : "Test it", ctx.act("safety.test"), "primary", sf.testing ? "spinner" : "play", "ao-btn-sm")}${AO.btn(ev.running ? "Checking " + Math.round((ev.progress || 0) * 100) + "%" : "Run a full check", ctx.act("safety.eval"), "", "chart", "ao-btn-sm")}<span class="ao-small">${ev.score ? "Scored " + ev.score : ev.last}</span></div>${sf.testResult ? AO.note(sf.testResult, "green", "check-circle") : ""}`, "shield")}
      ${AO.sec("Recent calls it made", h`<div class="ao-list">${sf.recent.map((r) => AO.row({ icon: r.verdict === "Blocked" ? "x-circle" : r.verdict === "Fine" ? "check-circle" : "help", title: r.text, right: '<span class="ao-tag ' + (r.verdict === "Blocked" ? "red" : r.verdict === "Fine" ? "green" : "amber") + '">' + esc(r.verdict) + "</span>" }))}</div>`, "history")}
      ${AO.sec("House rules", h`<ol style="margin:0;padding-left:20px;line-height:1.8">${sf.houseRules.map((r) => h`<li>${r}</li>`)}</ol>
        ${sf.proposed ? h`<div class="ao-note amber" style="margin-top:10px">${I("edit", 16)}<span class="ao-grow">New: “${sf.proposed.text}”. Preview: ${sf.proposed.preview}</span></div><div class="ao-btns" style="margin-top:8px">${AO.btn("Apply", ctx.act("safety.rulesApply"), "primary", "check", "ao-btn-sm")}</div>` : h`<form class="ao-inline-form" style="margin-top:10px" ${ctx.act("safety.rulesEdit")}><label class="ao-sr" for="ao-hr">Propose a house rule</label><input class="ao-input" id="ao-hr" name="text" placeholder="Never share my address with a website" autocomplete="off"><button type="submit" class="ao-btn">Propose</button></form>`}
        <div class="ao-list" style="margin-top:10px">${sf.rulesHistory.map((x) => AO.row({ icon: "history", title: "Version " + x.version + " · " + x.at, sub: x.text }))}</div><div class="ao-btns">${AO.btn("Roll back", ctx.act("safety.rulesRollback"), "quiet", "undo", "ao-btn-sm")}</div>`, "book")}`;
    return AO.setPage(ctx, body);
  }

  // ------------------------------------------------------------------ Security
  function security(ctx) {
    const s = ctx.state, sec = s.security, v = sec.verified;
    const body = h`${s.stop.active ? h`<section class="ao-card ao-glass red"><div class="ao-card-head">${I("stop", 20)}<h3 class="ao-h3 ao-grow">Everything is stopped</h3>${AO.btn("Resume", ctx.act("stop.resume"), "primary", "fingerprint", "ao-btn-sm")}</div></section>` : ""}
      ${AO.sec("Off switches", h`${sec.offSwitches.map((o) => { const b = ctx.sel.bot(o.bot); return b ? AO.opt(b.name, o.on ? "Off: it won't do anything" : "Working", AO.sw(b.name + " Off switch", o.on, ctx.input("security.offSwitch", { bot: o.bot })), null, "os-" + o.bot) : ""; })}<p class="ao-small">Turning a switch back off needs your fingerprint.</p>`, "pause")}
      ${AO.sec("Restore points", h`<div class="ao-list">${sec.restorePoints.map((r) => AO.row({ icon: "history", title: r.label, right: String(AO.btn("Restore", ctx.act("security.restore", { id: r.id }), "", null, "ao-btn-sm")), key: r.id }))}</div><div class="ao-btns" style="margin-top:8px">${AO.btn("Save one now", ctx.act("security.restorePoint"), "primary", "plus", "ao-btn-sm")}</div>`, "history")}
      ${AO.sec("Websites", h`<div class="ao-btns">${sec.sites.allowed.map((x) => AO.tag(x, "green"))}${sec.sites.blocked.map((x) => AO.chip(x + " · blocked ✕", ctx.act("security.unblock", { site: x })))}</div><form class="ao-inline-form" style="margin-top:10px" ${ctx.act("security.block")}><label class="ao-sr" for="ao-blk">Block a site</label><input class="ao-input" id="ao-blk" name="site" placeholder="Block a site, like example.com" autocomplete="off"><button type="submit" class="ao-btn">Block</button></form>`, "globe")}
      ${AO.sec("Incidents", h`<div class="ao-list">${sec.incidents.map((i) => AO.row({ icon: "alert", title: i.title, sub: i.state + " · " + fmt.ago(i.at) }))}</div>`, "alert")}
      ${AO.sec("Activity record", h`<div class="ao-list">${sec.record.map((r, i) => AO.row({ icon: "dot", title: r.text, sub: fmt.ago(r.at), key: "rc" + i }))}</div><div class="ao-btns" style="margin-top:10px">${AO.btn(v.state === "verifying" ? "Checking…" : "Check it", ctx.act("security.verify"), "", v.state === "verifying" ? "spinner" : "shield-check", "ao-btn-sm")}${AO.btn("Export", ctx.act("security.export"), "quiet", "download", "ao-btn-sm")}<span class="ao-small">${v.state === "ok" ? "All " + v.entries.toLocaleString("en-GB") + " entries check out · " + fmt.ago(v.at) : ""}</span></div>`, "receipt")}`;
    return AO.setPage(ctx, body);
  }

  // ------------------------------------------------------------------ Vault
  function vault(ctx) {
    const s = ctx.state, v = s.vault, adding = s.ui.view.vaultAdding;
    const body = h`${AO.note("Secrets go straight to the vault. Bots only ever hear the last three characters.", "green", "lock")}
      ${AO.sec("Secrets", h`<div class="ao-list">${v.items.map((x) => AO.row({ icon: x.kind === "password" ? "key" : "lock", title: x.name + " · …" + x.tail, sub: (x.usedBy.length ? "Used by " + x.usedBy.map((b) => bn(ctx, b)).join(", ") : "Not used yet") + " · " + fmt.ago(x.at), right: String(AO.btn("Remove", ctx.act("vault.remove", { id: x.id }), "quiet", "trash", "ao-btn-sm")), key: x.id }))}</div>
        ${adding ? h`<form class="ao-stack" style="margin-top:12px" ${ctx.act("vault.add", { kind: "key" })}><div class="ao-field"><label for="ao-vn">Name</label><input class="ao-input" id="ao-vn" name="name" placeholder="Like: Anthropic key" autocomplete="off"></div><div class="ao-field"><label for="ao-vs">Secret</label><input class="ao-input" id="ao-vs" name="secret" type="password" placeholder="Paste it here" autocomplete="off"></div><div class="ao-btns"><button type="submit" class="ao-btn ao-btn-primary">${I("lock", 14)}Save to vault</button>${AO.btn("Cancel", ctx.act("vault.adding", { on: false }), "quiet")}</div></form>` : h`<div class="ao-btns" style="margin-top:10px">${AO.btn("Add a secret", ctx.act("vault.adding", { on: true }), "primary", "plus", "ao-btn-sm")}</div>`}`, "key")}
      ${AO.sec("Sign-ins", h`${s.signIns.map((si) => h`<div data-key="${si.id}">${AO.opt(si.name + " (" + si.plan + ")", si.status === "signed-in" ? si.health : si.status === "signing-in" ? "Enter this code on the sign-in page: " + si.code : "Signed out", si.status === "signed-in" ? AO.btn("Sign out", ctx.act("signin.out", { id: si.id }), "quiet", null, "ao-btn-sm") : si.status === "signing-in" ? AO.btn("I've signed in", ctx.act("signin.done", { id: si.id }), "primary", null, "ao-btn-sm") : AO.btn("Sign in", ctx.act("signin.again", { id: si.id }), "primary", null, "ao-btn-sm"), "user")}</div>`)}`, "user")}
      ${AO.sec("Recovery", h`${v.recoveryPin ? AO.opt("Recovery PIN", "Set. Used when your phone isn't around.", AO.tag("Set", "green"), "key") : h`<form class="ao-inline-form" ${ctx.act("vault.recoveryPin")}><label class="ao-sr" for="ao-vpin">Recovery PIN</label><input class="ao-input" id="ao-vpin" name="pin" inputmode="numeric" maxlength="6" placeholder="Set a 6-digit recovery PIN" autocomplete="off"><button type="submit" class="ao-btn ao-btn-primary">Set PIN</button></form>`}
        ${AO.opt("Moving to another PC", v.lastExport ? "Recovery kit saved " + fmt.ago(v.lastExport) : "Save a recovery kit to bring everything with you.", h`<div class="ao-btns">${AO.btn("Save kit", ctx.act("vault.exportKit", {}), "", "download", "ao-btn-sm")}${AO.btn("Restore", ctx.act("vault.restoreKit"), "quiet", "upload", "ao-btn-sm")}</div>`, "package")}
        ${AO.opt("Vaultwarden sync", "Keep a copy in your own Vaultwarden.", AO.sw("Vaultwarden sync", v.vaultwarden.on, ctx.input("vault.vaultwarden")), "refresh")}`, "shield")}
      ${AO.sec("Bot browser profiles", h`<div class="ao-list">${v.profiles.map((p) => AO.row({ face: String(AO.botFace(ctx, p.bot, 26)), title: p.name, sub: p.sites + " sites signed in" }))}</div>`, "globe")}`;
    return AO.setPage(ctx, body);
  }

  // ------------------------------------------------------------------ Usage
  function usage(ctx) {
    const u = ctx.state.usage;
    const body = h`<div class="ao-grid">${u.brains.map((b) => h`<section class="${"ao-card ao-glass" + (b.used >= 90 ? " amber" : "")}" data-key="${b.id}"><p class="ao-cap">${b.name}</p><p style="font:300 38px var(--ao-disp);margin:6px 0">${b.used}%</p>${AO.bar(b.used / 100, b.used >= 90 ? "amber" : "")}<p class="ao-small" style="margin-top:8px">of ${b.of}${b.resetsAt ? " · resets " + fmt.in(b.resetsAt) : ""} · ${b.source}</p>${b.used >= 100 ? AO.note("Limit reached. Bots use the fallback until it resets.", "amber", "alert") : ""}</section>`)}</div>
      ${AO.sec("By bot", h`<div class="ao-hbars">${u.byBot.map((x) => h`<div><span>${bn(ctx, x.bot)}</span><i style="${"width:" + x.share * 2 + "%;background:" + (ctx.sel.bot(x.bot) || {}).color}"></i><b>${x.share}%</b></div>`)}</div>`, "chart")}
      ${AO.sec("Budget and fallbacks", h`${AO.opt("Monthly budget", "$" + u.budget.spent.toFixed(2) + " of $" + u.budget.monthly + " spent", h`<div class="ao-btns">${[10, 20, 50].map((x) => AO.chip("$" + x, ctx.act("usage.budget", { amount: x }), u.budget.monthly === x))}</div>`, "receipt")}
        ${AO.opt("If a brain runs out", u.fallback, AO.btn("Reset", ctx.act("usage.fallback", {}), "quiet", null, "ao-btn-sm"), "route")}
        ${AO.opt("How many tasks at once", u.capacity, h`<div class="ao-btns">${["1 task at once", "3 tasks at once", "5 tasks at once"].map((x) => AO.chip(x.split(" ")[0], ctx.act("usage.capacity", { value: x }), u.capacity === x))}</div>`, "layers")}`, "sliders")}
      ${AO.sec("Backups", h`${AO.opt("Last backup", fmt.ago(u.backups.last) + " · " + u.backups.where, AO.tag("OK", "green"), "cloud")}${AO.opt("Restore test", u.backups.restoreTest, AO.btn(u.backups.checking ? "Checking…" : "Check now", ctx.act("usage.backupCheck"), "", u.backups.checking ? "spinner" : "refresh", "ao-btn-sm"), "check-circle")}`, "cloud")}`;
    return AO.setPage(ctx, body);
  }

  // ------------------------------------------------------------------ Updates
  function updates(ctx) {
    const u = ctx.state.settings.updates, c = ctx.sel.connection();
    const st = u.state;
    const main = st === "update-ready" ? h`<p class="ao-h3">Update ready: app ${u.ready.app} · Core ${u.ready.core}</p><ul class="ao-willlist">${(u.ready.notes || []).map((n) => h`<li>${I("sparkle", 13)}${n}</li>`)}</ul><div class="ao-btns" style="margin-top:10px">${ctx.hidden("updates-apply") ? h`<span class="ao-small">Updates are applied on the PC that runs Core.</span>` : AO.btn("Update now", ctx.act("update.now"), "primary", "download")}</div>`
      : st === "updating" ? h`<p class="ao-h3">Updating…</p>${AO.bar(u.progress || 0)}`
      : st === "restart-needed" ? h`<p class="ao-h3">Updated. Restart to finish.</p><div class="ao-btns" style="margin-top:10px">${AO.btn("Restart now", ctx.act("update.restart"), "primary", "refresh")}</div>`
      : st === "restarting" ? h`<p class="ao-h3">Restarting… <span class="ao-dots"><i></i><i></i><i></i></span></p>`
      : st === "checking" ? h`<p class="ao-h3">Checking… <span class="ao-dots"><i></i><i></i><i></i></span></p>`
      : h`<p class="ao-h3">${I("check-circle", 18)} Up to date</p><p class="ao-small">Checked ${fmt.ago(u.lastCheck)} · ${u.channel} channel</p><div class="ao-btns" style="margin-top:10px">${AO.btn("Check now", ctx.act("update.check"), "", "refresh")}</div>`;
    const t = u.selfTest;
    const body = h`<section class="ao-card ao-glass"><div class="ao-grid-2" style="grid-template-columns:1fr 1fr"><div class="ao-stat"><span class="ao-small">Cindro app</span><span class="v">${u.app}</span></div><div class="ao-stat"><span class="ao-small">Cindro Core</span><span class="v">${u.core}</span></div></div><div style="margin-top:14px">${main}</div></section>
      ${AO.sec("Status", h`<div class="ao-kv"><span>Brain</span><b>${c.details.brain}</b><span>Tool connections</span><b>${c.details.tools}</b><span>Core</span><b>${c.details.version}</b><span>Speed</span><b>${c.details.latency} ms</b></div>`, "pulse")}
      ${AO.sec("Self-test", h`${t ? h`${AO.bar(t.done / t.total, t.state === "done" ? "green" : "")}<p class="ao-small" style="margin-top:8px">${t.state === "done" ? t.text : "Running " + t.done + " of " + t.total + " checks…"}</p>` : h`<p class="ao-small">14 quick checks: brain, tools, phone, folders, vault.</p>`}<div class="ao-btns" style="margin-top:10px">${AO.btn("Run self-test", ctx.act("selftest.run"), "primary", "play", "ao-btn-sm")}${ctx.detailed ? h`${AO.btn("Copy diagnostics", ctx.act("diag.copy"), "", "copy", "ao-btn-sm")}${AO.btn("Screenshot", ctx.act("diag.screenshot"), "quiet", "camera", "ao-btn-sm")}` : ""}</div>`, "check-circle")}
      ${AO.sec("About this device", h`${AO.row({ icon: ctx.isAndroid ? "phone" : "desktop", title: ctx.isAndroid ? "Pixel 8" : "WORK-PC", sub: ctx.isAndroid ? "Connected to cindro-core on WORK-PC" : "Cindro Core runs here", attrs: ctx.overlay("about-device") })}`, "info")}`;
    return AO.setPage(ctx, body);
  }

  // ------------------------------------------------------------------ Custom page (made by Core)
  function custom(ctx) {
    const cp = ctx.state.customPage;
    const body = cp.state === "empty" ? AO.empty("layers", "This page is empty", "Core hasn't put anything on it yet.") : cp.state === "loading" ? h`<div class="ao-stack">${[1, 2, 3].map(() => h`<div class="ao-shimmer" style="height:70px;border-radius:18px"></div>`)}</div>` : h`<div class="ao-stack">
      ${cp.state === "changed" ? AO.note("Updated just now: Core changed this page.", "green", "refresh") : ""}
      <div class="ao-grid-3">${cp.segments.map((x) => h`<section class="ao-card ao-glass ao-rise"><p class="ao-cap">${x.label}</p><p style="font:300 26px var(--ao-disp);margin:8px 0 0">${x.value}</p></section>`)}</div>
      ${AO.sec("Commands", h`<div class="ao-btns">${cp.commands.map((c) => AO.btn(c.running ? c.label + "…" : c.label, ctx.act("custom.run", { id: c.id }), "", c.running ? "spinner" : "play"))}</div>`, "bolt")}
      ${cp.log.length ? AO.sec("Log", h`<div class="ao-list">${cp.log.map((l, i) => AO.row({ icon: "check", title: l.text, sub: fmt.ago(l.at), key: "lg" + i }))}</div>`, "history") : ""}</div>`;
    return AO.layer(ctx, { title: cp.title, sub: "Made by " + cp.by + (cp.changedAt ? " · updated " + fmt.ago(cp.changedAt) : ""), icon: "homelab", actions: AO.btn("Refresh", ctx.act("custom.refresh"), "quiet", "refresh", "ao-btn-sm"), body });
  }

  Sim.extendLook("a", { screens: { "set-accounts": accounts, "set-tools": tools, "set-devices": devices, "set-this-device": thisDevice, "set-folders": folders, "set-phone-calls": phoneCalls, "set-remote-machines": remote, "set-permissions": permissions, "set-safety": safety, "set-security": security, "set-vault": vault, "set-usage": usage, "set-updates": updates, "custom-page": custom } });
})();
