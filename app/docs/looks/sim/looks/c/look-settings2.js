// Look C · Studio: Settings, part 2 (Devices, This device, Folders, Phone & calls, Remote machines,
// Permissions, Safety, Security, Vault, Usage, Updates) and the custom page Cindro Core defines.
(function () {
  "use strict";
  const Sim = window.Sim, C = Sim.C, esc = Sim.esc, I = C.I;
  const swRow = (...a) => C.swRow(...a);
  const icb = (icon) => '<span class="cs-icbox">' + I(icon, 16) + "</span>";

  // ------------------------------------------------------------------ Devices
  function devices(ctx) {
    const s = ctx.state, open = C.view(ctx, "cDev", ctx.isAndroid ? null : "thinkpad");
    const card = (d) => {
      const st = d.status === "online" ? ["Online", "ok"] : d.status === "offline" ? ["Offline", "red"] : [C.cap(d.status), "amber"];
      const sub = [d.kind, d.latency ? d.latency + " ms" : "", d.battery ? d.battery + "%" : "", d.status !== "online" && d.lastSeen ? "last seen " + ctx.fmt.ago(d.lastSeen) : d.thisDevice ? "" : "seen now"].filter(Boolean).join(" · ");
      return '<button type="button" class="cs-devc' + (open === d.id ? " on" : "") + '" data-key="dv-' + esc(d.id) + '" aria-expanded="' + (open === d.id) + '" ' + ctx.act("ui.tab", { key: "cDev", value: open === d.id ? null : d.id }) + ">" + '<span class="cs-devc-ic">' + I(d.icon || "desktop", 26) + "</span><b>" + esc(d.name) + "</b><span>" + esc(d.note || sub) + "</span>" + C.tag(st[0], st[1]) + "</button>";
    };
    const d = open && s.devices.find((x) => x.id === open);
    let detail = "";
    if (d) {
      let body = C.kv([["Kind", esc(d.kind)], ["Status", esc(d.status === "online" ? "Online" : "Offline after 3 missed check-ins")], d.latency ? ["Speed", d.latency + " ms"] : null, d.battery ? ["Battery", d.battery + "%"] : null, d.approvals ? ["Approvals", esc(d.approvals)] : null]);
      if (d.coding) body += C.h5("Coding agents") + d.coding.map((a) => '<div class="cs-agent" data-key="ag-' + esc(a.name) + '">' + C.row({ lead: icb("terminal"), title: esc(a.name), sub: esc(a.text), right: a.state === "missing" ? C.btn("Install", ctx.act("device.install", { device: d.id, agent: a.name }), { kind: "white", sm: true }) : a.state === "signin" ? C.btn("Sign in", ctx.act("device.signin", { device: d.id, agent: a.name }), { kind: "white", sm: true }) : a.state === "installing" ? C.tag("Installing", "live", "spinner") : C.tag("Ready", "ok", "check") }) +
        (a.lines && a.lines.length ? '<div class="cs-term cs-well">' + a.lines.map((l, i) => '<div data-key="il-' + i + '">' + esc(l) + "</div>").join("") + "</div>" : "") + "</div>").join("");
      if (d.lend) body += C.h5("What bots may use on " + d.name) + Object.keys(d.lend).map((k) => C.row({ key: "dl-" + k, title: esc({ files: "Files", desktop: "Its desktop", coding: "Coding agents", realScreen: "Your real screen" }[k] || k), right: C.secure(ctx, "dlend:" + d.id + ":" + k, C.tri(d.lend[k], (v) => ctx.act("device.lend", { device: d.id, key: k, value: v }), k, [["off", "Never"], ["ask", "Ask"], ["on", "On"]])) })).join("");
      if (d.sharedFolders) body += swRow(ctx, "Sharing", "Shared: " + d.sharedFolders.join(", "), d.sharing, ctx.act("device.sharing", { device: d.id, on: !d.sharing }), "Sharing on " + d.name, "sh") + (ctx.pending("sharing:" + d.id) ? C.secure(ctx, "sharing:" + d.id, "") : "");
      body += '<div class="cs-acts">' + (d.id === "pixel" ? C.btn("Unpair this phone", ctx.act("device.unpairPhone"), { kind: "danger", sm: true }) + C.btn("Pretend it went offline", ctx.act("device.phoneOffline", { on: true }), { kind: "ghost", sm: true }) : d.thisDevice ? "" : C.btn("Remove " + d.name, ctx.act("device.remove", { id: d.id }), { kind: "ghost", sm: true, icon: "trash" })) + "</div>";
      detail = C.stile(d.name, body, { key: "dd-" + d.id, icon: d.icon, wide: true });
    }
    const add = '<div class="cs-acts cs-m0">' + C.btn("Add a phone", ctx.act("pair.start", { kind: "phone" }), { kind: "accent", sm: true, icon: "phone" }) + C.btn("Add a computer", ctx.act("pair.start", { kind: "computer" }), { kind: "dark", sm: true, icon: "laptop" }) + C.btn("Add a browser", ctx.act("pair.start", { kind: "browser" }), { kind: "dark", sm: true, icon: "globe" }) + "</div>";
    return C.setPage(ctx, { sub: C.n(s.devices.length, "device") + " on your Cindro" }, C.stile(null, '<div class="cs-devgrid">' + s.devices.map(card).join("") + "</div>" + add, { key: "devs", wide: true }) + detail);
  }

  // ------------------------------------------------------------------ This device
  function thisDevice(ctx) {
    const s = ctx.state, t = s.thisDevice;
    if (ctx.isAndroid) {
      const tools = C.stile("Phone tools bots may use", t.phoneTools.map((p) => C.row({ key: "pt-" + p.key, title: esc(p.label), sub: p.os === "granted" ? "Android allows it" : p.os === "denied" ? "Android blocks it" : "Android hasn't asked yet",
        right: (p.os === "denied" ? C.btn("Allow in Android", ctx.act("phoneTool.grant", { key: p.key }), { kind: "dark", sm: true }) : "") + C.tri(p.value, (v) => ctx.act("phoneTool.set", { key: p.key, value: v }), p.label, [["off", "Off"], ["ask", "Ask"], ["on", "On"]]) })).join(""), { key: "pt", icon: "phone", wide: true });
      return C.setPage(ctx, { sub: "This phone" }, tools);
    }
    const lend = C.stile("What bots may use here", t.lend.map((r) => C.row({ key: "ln-" + r.key, title: esc(r.label), right: C.secure(ctx, "lend:" + r.key, C.tri(r.value, (v) => ctx.act("lend.set", { key: r.key, value: v }), r.label, [["off", "Never"], ["ask", "Ask"], ["on", "On"]])) })).join("") + '<p class="cs-hint">' + I("fingerprint", 13) + " Giving more needs your fingerprint. Taking it away is instant.</p>", { key: "lend", icon: "shield", wide: true });
    const sh = t.sharing, stepIx = { "setting-up": 0, waiting: 1, ready: 2 }[sh.state];
    const sharing = C.stile("Sharing with your other devices", '<ol class="cs-steps3">' + sh.steps.map((x, i) => '<li class="' + (i < stepIx || sh.state === "ready" ? "done" : i === stepIx ? "now" : "") + '" data-key="ss-' + i + '">' + I(i < stepIx || sh.state === "ready" ? "check" : i === stepIx ? "spinner" : "circle", 14) + esc(x) + "</li>").join("") + "</ol>" +
      '<p class="cs-muted cs-small">' + (sh.verified ? I("shield-check", 13) + " Verified · " : "") + esc(sh.rotated) + "</p>" + '<div class="cs-acts">' + C.btn("Run setup again", ctx.act("sharing.rerun"), { kind: "dark", sm: true }) + "</div>", { key: "sh", icon: "share" });
    const ch = t.chrome;
    const chrome = C.stile("Chrome", C.row({ lead: icb("globe"), title: ch.state === "connected" ? "Connected" : "Not seen for a while", sub: "Seen " + esc(ctx.fmt.ago(ch.seenAt)), right: ch.state === "connected" ? C.tag("Live", "ok") : C.btn("Open Chrome", ctx.act("chrome.open"), { kind: "white", sm: true }) }), { key: "ch", icon: "globe" });
    return C.setPage(ctx, { sub: esc(s.core.host) + " · this PC" }, lend + sharing + chrome);
  }

  // ------------------------------------------------------------------ Folders
  function folders(ctx) {
    const s = ctx.state;
    const tiles = s.folders.map((f, i) => { const b = ctx.sel.bot(f.bot);
      const st = { synced: ["Synced", "ok"], syncing: ["Syncing…", "live"], conflict: ["Needs you", "amber"], offline: ["Offline", "red"], stopped: ["Stopped", ""] }[f.state] || [f.state, ""];
      return C.tile('<div class="cs-rt-h">' + C.face(ctx, b, 38) + '<div class="cs-nt-t"><span class="cs-kicker">' + esc(b.name) + '</span><h3 class="cs-mono">' + esc(f.path) + "</h3></div>" + C.tag(st[0], st[1]) + "</div>" +
        '<p class="cs-muted cs-small">' + esc((f.machines || []).join(" ↔ ")) + " · every " + esc(f.every || "30 s") + (f.lastSync ? " · last " + esc(ctx.fmt.ago(f.lastSync)) : "") + (f.files ? " · " + f.files + " files" : "") + "</p>" +
        (f.state === "conflict" ? '<div class="cs-acts">' + C.btn("Keep both", ctx.act("conflict.resolve", { id: f.conflict, choice: "keep-both" }), { kind: "solid", sm: true }) + C.btn("Pick one", ctx.go("inbox-needs-you"), { kind: "glass", sm: true }) + "</div>"
          : '<div class="cs-acts">' + C.btn("Sync now", ctx.act("folder.sync", { bot: f.bot }), { kind: "solid", sm: true, icon: "refresh" }) + (f.state === "stopped" ? "" : C.btn("Stop", ctx.act("folder.stop", { bot: f.bot }), { kind: "glass", sm: true })) + "</div>"), { key: "fo-" + f.bot, bot: b, style: "--d:" + i }); }).join("");
    const skip = C.stile("Never synced", '<ul class="cs-bul"><li>Hidden files</li><li>Links to other places</li><li>Files over 16 MB</li></ul>', { key: "skip", icon: "eye-off" });
    return C.setPage(ctx, { sub: "Bot folders kept the same everywhere", actions: C.btn("Pretend we're offline", ctx.act("folder.offline"), { kind: "ghost", sm: true }) }, tiles + skip + (ctx.isAndroid ? C.stile("On this phone", '<p class="cs-muted">Browse files you allowed bots to see.</p><div class="cs-acts">' + C.btn("Browse", ctx.go("bot-panel", { bot: "atlas", tab: "library" }), { kind: "dark", sm: true }) + "</div>", { key: "ph" }) : ""));
  }

  // ------------------------------------------------------------------ Phone & calls
  function phoneCalls(ctx) {
    const s = ctx.state, l = s.phoneLine, vk = s.vault.items;
    const has = (n) => vk.some((x) => new RegExp(n, "i").test(x.name));
    const check = C.stile("Setup", '<ol class="cs-chk3 cs-chk3-d">' + [["Phone line key", l.setUp ? "Saved …" + l.keyTail : "Not saved", l.setUp], ["Mistral key (for fast calls)", has("mistral") ? "Saved" : "Paste it below", has("mistral")], ["Calling set up", l.setUp ? esc(l.number) : "Not yet", l.setUp], ["Your caller ID is verified", "So people see your name", l.setUp]].map((x, i) => '<li data-key="pc-' + i + '"><span>' + (x[2] ? I("check", 16) : i + 1) + "</span><div><b>" + esc(x[0]) + "</b>" + x[1] + "</div></li>").join("") + "</ol>" +
      (has("mistral") ? "" : '<form class="cs-inline" ' + ctx.act("vault.add", { name: "Mistral key", kind: "key" }) + '><label class="cs-sr" for="cs-mis">Mistral key</label><input id="cs-mis" class="cs-in" name="secret" type="password" autocomplete="off" placeholder="Paste the Mistral key · goes to the vault">' + C.btn("Save", "", { kind: "white", sm: true, type: "submit", icon: "lock" }) + "</form>") +
      '<div class="cs-acts">' + (l.setUp ? C.btn("Pretend there's no line", ctx.act("call.noLine", { on: true }), { kind: "ghost", sm: true }) : C.btn("Set up calling", ctx.act("call.noLine", { on: false }), { kind: "accent", sm: true })) + "</div>", { key: "chk", icon: "call", bot: ctx.sel.bot("echo") });
    const ans = C.stile("Who answers", C.row({ lead: C.faceId(ctx, l.answerer, 34), title: esc(C.botName(ctx, l.answerer)) + " answers " + esc(l.number), sub: "Ext 100 is Cindro, 101 Forge, and so on" }) +
      swRow(ctx, "Screen unknown callers", "Asks who it is before ringing you", l.screening, ctx.act("phoneline.screening", { on: !l.screening }), "Screening", "scr") +
      swRow(ctx, "Echo may send texts", "", s.sms.botMaySend, ctx.act("sms.allowBot", { on: !s.sms.botMaySend }), "Texts", "sms"), { key: "ans", icon: "users" });
    const rules = C.stile("Rules", l.rules.map((r, i) => C.row({ key: "pr-" + i, title: esc(r.text), right: C.tri(r.value, (v) => ctx.act("phoneline.rule", { i, value: v }), r.text) })).join("") + '<p class="cs-hint">' + I("moon", 13) + " Never during quiet hours. At most 3 calls an hour.</p>", { key: "rules", icon: "shield" });
    const extra = C.stile(ctx.isAndroid ? "This phone" : "Bluetooth relay", ctx.isAndroid ? C.kv([["Calls", l.android.callPermission ? "Allowed" : "Not allowed"], ["Texts", l.android.smsPermission ? "Allowed" : "Not allowed"], ["Battery", esc(l.android.battery)]]) : C.row({ lead: icb("bluetooth"), title: "Relay puck", sub: esc(l.puck.state), right: C.sw(l.puck.on, ctx.act("phoneline.puck", { on: !l.puck.on }), "Relay puck") }), { key: "ex", icon: ctx.isAndroid ? "android" : "bluetooth" });
    return C.setPage(ctx, { sub: l.setUp ? esc(l.number) + " · " + esc(l.provider) : "Not set up yet" }, check + ans + rules + extra);
  }

  // ------------------------------------------------------------------ Remote machines
  function remote(ctx) {
    const s = ctx.state, r = s.remote, px = r.proxmox;
    if (ctx.isAndroid || ctx.hidden("remote-machines")) return C.setPage(ctx, { sub: "" }, C.stile(null, C.empty("computer", "Remote machines are managed from your PC", "Open Cindro on WORK-PC to add or change them.", ""), { key: "hid", wide: true }));
    const machines = C.stile("Machines", r.machines.map((m) => C.row({ key: "rm-" + m.id, lead: icb("server"), title: esc(m.name), sub: esc(m.os + " · " + m.status + " · tools " + m.tools + (m.lastScreenshot ? " · screenshot " + ctx.fmt.ago(m.lastScreenshot) : "")),
      right: C.btn("Screenshot", ctx.act("remote.screenshot", { id: m.id }), { kind: "dark", sm: true }) + (m.tools === "Installed" ? "" : C.btn("Install tools", ctx.act("remote.install", { id: m.id }), { kind: "dark", sm: true })) + C.ibtn("trash", "Remove", ctx.act("remote.remove", { id: m.id }), "cs-ib-sm") })).join("") +
      '<form class="cs-inline" ' + ctx.act("remote.pair") + '><label class="cs-sr" for="cs-rpair">Pairing code</label><input id="cs-rpair" class="cs-in cs-mono" name="code" inputmode="numeric" maxlength="7" placeholder="6-digit code from the machine">' + C.btn("Add machine", "", { kind: "white", sm: true, type: "submit", icon: "plus" }) + "</form>" + (r.pairError ? '<p class="cs-note cs-note-red">' + I("alert", 14) + esc(r.pairError) + "</p>" : ""), { key: "mach", icon: "server" });
    const vms = px.vms.map((v) => { const a = v.action; const secs = a ? (ctx.now - a.startedAt) / 1000 : 0;
      return '<div class="cs-vm" data-key="vm-' + esc(v.id) + '"><div class="cs-vm-h"><b>' + esc(v.id) + "</b><span>" + esc(v.name) + "</span>" + C.tag(v.state, v.state === "running" ? "ok" : "") + "</div>" + '<div class="cs-vm-d"><span>Disk</span>' + C.bar(v.disk / 100, v.disk > 90 ? "red" : v.disk > 75 ? "amber" : "") + "<b>" + v.disk + "%</b></div>" +
        (a ? '<p class="cs-still">' + I("spinner", 14) + esc(a.label) + " · Still working · " + esc(ctx.fmt.dur(secs)) + " (can take up to " + esc(a.max) + ")</p>" : '<div class="cs-acts cs-m0">' + C.btn("Restart", ctx.act("vm.restart", { vm: v.id }), { kind: "dark", sm: true }) + (v.disk > 90 ? C.btn("Grow the disk", ctx.act("vm.answer", { vm: v.id, option: "Grow it" }), { kind: "amber", sm: true }) + C.btn("Clean up", ctx.act("vm.answer", { vm: v.id, option: "Clean up" }), { kind: "dark", sm: true }) : "") + "</div>") + "</div>"; }).join("");
    const prox = C.stile("Proxmox · " + px.host, '<p class="cs-muted">' + esc(px.report) + "</p>" + '<div class="cs-vms">' + vms + "</div>" +
      C.h5("Scout the host") + '<p class="cs-small">' + esc(px.scout.text) + "</p>" + (px.scout.state === "running" ? C.bar(px.scout.progress || 0.1) : C.btn("Scout now", ctx.act("proxmox.scout"), { kind: "dark", sm: true, icon: "search" })) +
      C.h5("Ping me when") + px.rules.map((x, i) => C.row({ key: "pxr-" + i, title: esc(x.text), sub: esc(C.n(x.hits, "time") + " so far") })).join("") + C.h5("New VM sizes") + '<div class="cs-acts cs-m0">' + px.profiles.map((p) => C.tag(p, "")).join("") + "</div>", { key: "prox", icon: "homelab", wide: true });
    return C.setPage(ctx, { sub: "Servers your bots can reach" }, machines + prox);
  }

  // ------------------------------------------------------------------ Permissions
  function permissions(ctx) {
    const s = ctx.state, p = s.permissions, MODES = p.modes;
    const SHORT = { "Read-only": "Look", Ask: "Ask", "Auto-review": "Review", "Run everything": "All" };
    const MODE_TXT = { "Read-only": "Bots can look but not change anything", Ask: "Bots ask before every change", "Auto-review": "A reviewer checks; risky things ask you", "Run everything": "Bots just do it. Not for most people." };
    const todo = p.overview.filter((o) => !o.ok), fine = p.overview.filter((o) => o.ok);
    const fineRows = fine.map((o) => C.row({ key: "ov-" + o.id, lead: '<span class="cs-icbox">' + I("check", 16) + "</span>", title: esc(o.text) })).join("");
    const over = todo.length ? C.stile(C.n(todo.length, "thing") + " to fix", todo.map((o) => C.row({ key: "ov-" + o.id, lead: '<span class="cs-icbox cs-ic-warn">' + I("alert", 16) + "</span>", title: esc(o.text), right: C.btn(o.fix || "Fix it", o.act === "vault.recoveryPin" ? ctx.go("set-vault") : ctx.act(o.act, o.arg || {}), { kind: "amber", sm: true }) })).join("") + fineRows, { key: "ov", cls: "cs-nt-amber", wide: true }) : C.stile(null, '<p class="cs-note cs-note-ok">' + I("shield-check", 16) + "Nothing to fix. You're set.</p>" + fineRows, { key: "ov0", wide: true });
    const mode = C.stile("How much bots may do", '<div class="cs-choice cs-choice4">' + MODES.map((m) => '<button type="button" class="cs-choicei" aria-pressed="' + (m === p.mode) + '" ' + ctx.act("policy.mode", { mode: m }) + "><b>" + esc(m) + "</b><span>" + esc(MODE_TXT[m] || "") + "</span></button>").join("") + "</div>" + C.secure(ctx, "policy", ""), { key: "mode", icon: "shield", wide: true });
    const perBot = C.stile("Per bot", ctx.sel.bots().map((b) => C.row({ key: "pb-" + b.id, lead: C.face(ctx, b, 30), title: esc(b.name), sub: esc(b.stage), right: C.secure(ctx, "botmode:" + b.id, C.seg(MODES.map((m) => [m, SHORT[m] || m]), b.mode, (v) => ctx.act("policy.botMode", { bot: b.id, mode: v }), b.name + " may", "cs-seg-sm")) })).join(""), { key: "pb", icon: "bots" });
    const rules = C.stile("Rules in plain words", p.rules.map((r) => C.row({ key: "ru-" + r.id, title: esc(r.text), right: C.sw(r.on, ctx.act("policy.ruleToggle", { id: r.id }), r.text) })).join("") +
      '<form class="cs-inline" ' + ctx.act("policy.ruleAdd") + '><label class="cs-sr" for="cs-rule">New rule</label><input id="cs-rule" class="cs-in" name="text" placeholder="Ask before deleting files">' + C.btn("Add", "", { kind: "white", sm: true, type: "submit" }) + "</form>" +
      '<form class="cs-inline" ' + ctx.act("policy.try") + '><label class="cs-sr" for="cs-try">Try a rule</label><input id="cs-try" class="cs-in" name="text" placeholder="Try it: “Atlas deletes 50 emails”">' + C.btn("Try", "", { kind: "dark", sm: true, type: "submit", icon: "play" }) + "</form>" + (p.tryResult ? '<p class="cs-note">' + I("info", 14) + esc(p.tryResult) + "</p>" : ""), { key: "rules", icon: "list" });
    const grants = C.stile("Standing OKs", p.grants.length ? p.grants.map((g) => C.row({ key: "gr-" + g.id, lead: C.faceId(ctx, g.bot, 28), title: esc(C.botName(ctx, g.bot) + " may " + Sim.fmt.lowerFirst(g.text)), sub: esc(g.scope + " · since " + ctx.fmt.day(g.at)), right: C.btn("Take back", ctx.act("policy.grantRevoke", { id: g.id }), { kind: "ghost", sm: true }) })).join("") : '<p class="cs-muted">None yet.</p>', { key: "gr", icon: "check-circle" });
    return C.setPage(ctx, { sub: "What bots may do without asking" }, over + mode + perBot + rules + grants);
  }

  // ------------------------------------------------------------------ Safety
  function safety(ctx) {
    const sf = ctx.state.safety;
    const rev = C.stile("Reviewer", '<p class="cs-muted">' + esc(sf.runsOn) + "</p>" + C.seg(sf.options.map((o) => [o, o]), sf.reviewer, (v) => ctx.act("safety.reviewer", { name: v }), "Reviewer", "cs-seg-sm") +
      C.h5("Checked 214 actions this week") + sf.recent.map((r, i) => C.row({ key: "rv-" + i, title: esc(r.text), right: C.tag(r.verdict, r.verdict === "Fine" ? "ok" : "red") })).join("") +
      '<div class="cs-acts">' + C.btn(sf.testing ? "Testing…" : "Test it", ctx.act("safety.test"), { kind: "white", sm: true, icon: sf.testing ? "spinner" : "play", disabled: !!sf.testing }) + C.btn("Run the check (50 cases)", ctx.act("safety.eval"), { kind: "dark", sm: true }) + "</div>" +
      (sf.testResult ? '<p class="cs-note">' + I("info", 14) + esc(sf.testResult) + "</p>" : "") + '<p class="cs-hint">' + esc(sf.evaluation.score != null ? "Score " + sf.evaluation.score + "%" : sf.evaluation.last) + "</p>", { key: "rev", icon: "shield-check" });
    const rules = C.stile("House rules", '<ol class="cs-hrules">' + sf.houseRules.map((r, i) => '<li data-key="hr-' + i + '">' + esc(r) + "</li>").join("") + "</ol>" +
      (sf.proposed ? '<div class="cs-note cs-note-amber">' + I("edit", 14) + "<span><b>Proposed:</b> " + esc(sf.proposed.text) + "<br>" + esc(sf.proposed.preview) + "</span></div>" + '<div class="cs-acts">' + C.btn("Apply", ctx.act("safety.rulesApply"), { kind: "amber", sm: true }) + "</div>"
        : '<form class="cs-inline" ' + ctx.act("safety.rulesEdit") + '><label class="cs-sr" for="cs-hr">New house rule</label><input id="cs-hr" class="cs-in" name="text" placeholder="Never share my address with a website">' + C.btn("Propose", "", { kind: "white", sm: true, type: "submit" }) + "</form>") +
      C.h5("History") + sf.rulesHistory.map((h) => C.row({ key: "rh-" + h.version, title: "v" + h.version + " · " + esc(h.text), sub: esc(h.at) })).join("") + C.btn("Roll back", ctx.act("safety.rulesRollback"), { kind: "ghost", sm: true, icon: "undo" }), { key: "hr", icon: "book" });
    return C.setPage(ctx, { sub: "A second brain checks risky actions" }, rev + rules);
  }

  // ------------------------------------------------------------------ Security
  function security(ctx) {
    const s = ctx.state, sec = s.security;
    const offs = C.stile("Off switches", sec.offSwitches.map((o) => { const b = ctx.sel.bot(o.bot); return b ? C.row({ key: "os-" + o.bot, lead: C.face(ctx, b, 30), title: esc(b.name), sub: o.on ? "Off: can't do anything" : "Working normally", right: C.sw(o.on, ctx.act(o.on ? "security.offSwitchOff" : "security.offSwitch", { bot: o.bot, on: true }), "Off switch for " + b.name) }) : ""; }).join("") +
      '<p class="cs-note' + (s.stop.active ? " cs-note-red" : "") + '">' + I(s.stop.active ? "stop" : "info", 14) + (s.stop.active ? "STOP is on. Everything is paused." : "STOP is off. Hold the red button to stop every bot.") + "</p>", { key: "offs", icon: "toggle-off" });
    const rp = C.stile("Restore points", sec.restorePoints.map((r) => C.row({ key: "rp-" + r.id, lead: icb("history"), title: esc(r.label), right: C.btn("Restore", ctx.act("security.restore", { id: r.id }), { kind: "dark", sm: true }) })).join("") + '<div class="cs-acts">' + C.btn("Take one now", ctx.act("security.restorePoint"), { kind: "white", sm: true, icon: "plus" }) + "</div>", { key: "rp", icon: "history" });
    const sites = C.stile("Websites", C.h5("Allowed") + '<div class="cs-acts cs-m0">' + sec.sites.allowed.map((x) => C.chip(x, ctx.act("security.block", { site: x }), null, { icon: "check" })).join("") + "</div>" + C.h5("Blocked") + '<div class="cs-acts cs-m0">' + sec.sites.blocked.map((x) => C.chip(x, ctx.act("security.unblock", { site: x }), null, { icon: "x" })).join("") + '</div><p class="cs-hint">Tap a site to move it.</p>', { key: "sites", icon: "globe" });
    const inc = C.stile("Incidents", sec.incidents.length ? sec.incidents.map((x) => C.row({ key: "in-" + x.id, lead: '<span class="cs-icbox cs-ic-warn">' + I("alert", 16) + "</span>", title: esc(x.title), sub: esc(x.state + " · " + ctx.fmt.ago(x.at)) })).join("") : '<p class="cs-muted">Nothing happened.</p>', { key: "inc", icon: "alert" });
    const v = sec.verified;
    const rec = C.stile("Activity record", sec.record.map((x, i) => C.row({ key: "rc-" + i, title: esc(x.text), sub: esc(ctx.fmt.time(x.at)) })).join("") +
      (v.state === "verifying" ? '<p class="cs-note">' + I("spinner", 14) + "Checking every entry…</p>" : '<p class="cs-note cs-note-ok">' + I("shield-check", 14) + "All " + esc(v.entries.toLocaleString("en-US")) + " entries check out · " + esc(ctx.fmt.ago(v.at)) + "</p>") +
      '<div class="cs-acts">' + C.btn("Verify", ctx.act("security.verify"), { kind: "white", sm: true }) + C.btn(sec.exported ? "Exported" : "Export", ctx.act("security.export"), { kind: "dark", sm: true, icon: "download" }) + "</div>", { key: "rec", icon: "list", wide: true });
    return C.setPage(ctx, { sub: "Off switches, restore points and the record" }, offs + rp + sites + inc + rec);
  }

  // ------------------------------------------------------------------ Vault
  function vault(ctx) {
    const s = ctx.state, v = s.vault, adding = s.ui.view.vaultAdding;
    const items = C.stile("Keys", v.items.map((k) => C.row({ key: "vk-" + k.id, lead: '<span class="cs-lock cs-lock-sm">' + I("lock", 16) + "</span>", title: esc(k.name), sub: '<span class="cs-mono">••••' + esc(k.tail) + "</span> · used by " + esc((k.usedBy || []).map((b) => C.botName(ctx, b)).join(", ") || "nobody"), right: C.ibtn("refresh", "Replace", ctx.act("vault.replace", { id: k.id, secret: "sk-new-" + k.tail }), "cs-ib-sm") + C.ibtn("trash", "Remove", ctx.act("vault.remove", { id: k.id }), "cs-ib-sm") })).join("") +
      (adding ? '<form class="cs-vadd" ' + ctx.act("vault.add", { kind: "key" }) + '><label for="cs-vname">Name</label><input id="cs-vname" class="cs-in" name="name" placeholder="OpenAI key"><label for="cs-vsec">Secret</label><input id="cs-vsec" class="cs-in" name="secret" type="password" autocomplete="off" placeholder="Paste it here"><p class="cs-hint">' + I("lock", 13) + " Goes straight to Cindro's vault. Bots never see it.</p><div class=\"cs-acts cs-m0\">" + C.btn("Save", "", { kind: "white", sm: true, type: "submit", icon: "lock" }) + C.btn("Cancel", ctx.act("vault.adding", { on: false }), { kind: "ghost", sm: true }) + "</div></form>"
        : '<div class="cs-acts">' + C.btn("Add a key", ctx.act("vault.adding", { on: true }), { kind: "white", sm: true, icon: "plus" }) + "</div>"), { key: "keys", icon: "vault", wide: true, sub: "Keys are never shown again. Bots only hear “saved (…a3f)”." });
    const si = C.stile("Sign-ins", s.signIns.map((x) => C.row({ key: "si-" + x.id, lead: icb("user"), title: esc(x.name + " (" + x.plan + ")"), sub: esc(x.status === "signing-in" ? "Enter " + x.code + " on the sign-in page" : x.health || x.status),
      right: x.status === "signing-in" ? C.btn("I did it", ctx.act("signin.done", { id: x.id }), { kind: "white", sm: true }) : C.btn("Sign in again", ctx.act("signin.again", { id: x.id }), { kind: "ghost", sm: true }) })).join(""), { key: "si", icon: "key" });
    const pin = C.stile("Recovery PIN", v.recoveryPin ? '<p class="cs-note cs-note-ok">' + I("check", 14) + "Set. Use it if your phone is lost.</p>" : '<form class="cs-inline" ' + ctx.act("vault.recoveryPin") + '><label class="cs-sr" for="cs-rpin">New recovery PIN</label><input id="cs-rpin" class="cs-in cs-mono" name="pin" inputmode="numeric" maxlength="6" placeholder="6 digits">' + C.btn("Set PIN", "", { kind: "amber", sm: true, type: "submit" }) + '</form><p class="cs-hint">Approves things when your phone isn\'t around.</p>', { key: "pin", icon: "fingerprint" });
    const more = C.stile("More", swRow(ctx, "Vaultwarden sync", "Keep a copy in your own Vaultwarden", v.vaultwarden.on, ctx.act("vault.vaultwarden", { on: !v.vaultwarden.on }), "Vaultwarden", "vw") +
      C.h5("Bot browser profiles") + v.profiles.map((p) => C.row({ key: "bp-" + p.id, lead: C.faceId(ctx, p.bot, 26), title: esc(p.name), sub: C.n(p.sites, "site") + " signed in" })).join("") +
      C.h5("Moving to another PC") + '<div class="cs-acts cs-m0">' + C.btn("Export recovery kit", ctx.act("vault.exportKit", { ok: true }), { kind: "dark", sm: true, icon: "download" }) + C.btn("Restore", ctx.act("vault.restoreKit"), { kind: "ghost", sm: true }) + "</div>" + (v.lastExport ? '<p class="cs-hint">Last export ' + esc(ctx.fmt.ago(v.lastExport)) + "</p>" : ""), { key: "more", icon: "box" });
    return C.setPage(ctx, { sub: "Keys, sign-ins and your recovery PIN" }, items + si + pin + more);
  }

  // ------------------------------------------------------------------ Usage
  function usage(ctx) {
    const u = ctx.state.usage;
    const brains = u.brains.map((x, i) => C.stile(x.name, '<div class="cs-usage">' + C.ring(x.used / 100, 96, 10, x.used + "%") + "<div><b>" + x.used + "% of " + esc(x.of) + "</b><span>" + (x.resetsAt ? "Resets " + esc(ctx.fmt.in(x.resetsAt)) : "") + " · " + esc(x.source) + "</span>" + (x.used >= 100 ? C.tag("Limit reached · using the fallback", "red") : x.used >= 90 ? C.tag("Nearly full", "amber") : "") + "</div></div>", { key: "ub-" + x.id, color: x.used >= 90 ? "#d61f3a" : ["#3d6fe0", "#7c3aed", "#0f766e"][i % 3] })).join("");
    const byBot = C.stile("By bot", u.byBot.map((x) => '<div class="cs-ubar" data-key="ubb-' + esc(x.bot) + '">' + C.faceId(ctx, x.bot, 26) + "<span>" + esc(C.botName(ctx, x.bot)) + "</span>" + C.bar(x.share / 100) + "<b>" + x.share + "%</b></div>").join(""), { key: "bb", icon: "chart" });
    const budget = C.stile("Budget", '<div class="cs-budget"><b>$' + u.budget.spent.toFixed(2) + " of $" + u.budget.monthly + " this month</b>" + C.bar(u.budget.spent / u.budget.monthly) + "</div>" +
      '<div class="cs-setrow"><span>Monthly</span>' + C.seg([["10", "$10"], ["20", "$20"], ["50", "$50"]], String(u.budget.monthly), (v) => ctx.act("usage.budget", { amount: +v }), "Budget", "cs-seg-sm") + "</div>" + C.row({ title: "If one is full", sub: esc(u.fallback) }) +
      '<div class="cs-setrow"><span>At once</span>' + C.seg([["1 task at once", "1"], ["3 tasks at once", "3"], ["5 tasks at once", "5"]], u.capacity, (v) => ctx.act("usage.capacity", { value: v }), "Tasks at once", "cs-seg-sm") + "</div>" +
      '<div class="cs-acts">' + C.btn("Show me a full limit", ctx.act("usage.nearLimit"), { kind: "ghost", sm: true }) + "</div>", { key: "bud", icon: "sliders" });
    const bk = C.stile("Backups", C.kv([["Last backup", esc(ctx.fmt.ago(u.backups.last))], ["Restore test", esc(u.backups.restoreTest)], ["Kept on", esc(u.backups.where)]]) + '<div class="cs-acts">' + C.btn("Test a restore", ctx.act("usage.backupCheck"), { kind: "dark", sm: true }) + "</div>", { key: "bk", icon: "history" });
    return C.setPage(ctx, { sub: "How much your brains have used" }, brains + byBot + budget + bk);
  }

  // ------------------------------------------------------------------ Updates
  function updates(ctx) {
    const s = ctx.state, u = s.settings.updates;
    const st = { "up-to-date": ["Up to date", "ok"], checking: ["Checking…", "live"], "update-ready": ["Update ready", "amber"], updating: ["Updating…", "live"], "restart-needed": ["Restart to finish", "amber"], restarting: ["Restarting…", "live"] }[u.state] || [u.state, ""];
    const main = C.stile("Cindro", '<div class="cs-upd">' + '<span class="cs-logo"><i></i></span><div><b>App ' + esc(u.app) + " · Core " + esc(u.core) + "</b><span>" + esc(u.channel) + " · checked " + esc(ctx.fmt.ago(u.lastCheck)) + "</span></div>" + C.tag(st[0], st[1]) + "</div>" +
      (u.ready && u.state === "update-ready" ? '<p class="cs-small"><b>New in ' + esc(u.ready.app) + ":</b></p><ul class=\"cs-bul\">" + u.ready.notes.map((n, i) => '<li data-key="un-' + i + '">' + esc(n) + "</li>").join("") + "</ul>" : "") +
      (u.state === "updating" ? C.bar(u.progress || 0.05) : "") +
      '<div class="cs-acts">' + (u.state === "update-ready" ? C.btn("Update now", ctx.act("update.now"), { kind: "accent", sm: true, icon: "download" }) : u.state === "restart-needed" ? C.btn("Restart", ctx.act("update.restart"), { kind: "white", sm: true, icon: "refresh" }) : C.btn(u.state === "checking" ? "Checking…" : "Check for updates", ctx.act("update.check"), { kind: "white", sm: true, disabled: ["checking", "updating", "restarting"].includes(u.state) })) + "</div>", { key: "upd", icon: "download", color: "#3d6fe0" });
    const strip = C.stile("Status", C.kv([["Brain", "ChatGPT · working"], ["Tool connections", C.n(s.tools.filter((t) => t.on).length, "on")], ["Connection", esc(ctx.sel.connection().text)]]) + '<div class="cs-acts">' + C.btn("About this device", ctx.overlay("about-device"), { kind: "dark", sm: true }) + "</div>", { key: "st", icon: "pulse" });
    const diag = ctx.detailed ? C.stile("Diagnostics", (u.selfTest ? '<p class="cs-note' + (u.selfTest.state === "done" ? " cs-note-ok" : "") + '">' + I(u.selfTest.state === "done" ? "check" : "spinner", 14) + esc(u.selfTest.state === "done" ? u.selfTest.text : "Checking " + u.selfTest.done + " of " + u.selfTest.total + "…") + "</p>" : "") + '<div class="cs-acts cs-m0">' + C.btn("Self-test", ctx.act("selftest.run"), { kind: "dark", sm: true }) + C.btn("Screenshot", ctx.act("diag.screenshot"), { kind: "dark", sm: true }) + C.btn("Copy the log", ctx.act("diag.copy"), { kind: "ghost", sm: true, icon: "copy" }) + "</div>", { key: "diag", icon: "wand" }) : "";
    return C.setPage(ctx, { sub: "Versions and diagnostics" }, main + strip + diag);
  }

  // ------------------------------------------------------------------ Custom page from Cindro Core
  function custom(ctx) {
    const p = ctx.state.customPage;
    if (p && p.state === "loading") return C.page(ctx, { kicker: "From Cindro Core", title: p.title, back: ctx.isAndroid ? ["an-more"] : null }, '<div class="cs-cgrid">' + [0, 1, 2].map((i) => '<div class="cs-tile cs-skel" data-key="sk-' + i + '" aria-hidden="true"></div>').join("") + '</div><p class="cs-muted" role="status">' + I("spinner", 14) + " Loading from Cindro Core…</p>");
    if (!p || p.state === "empty" || !p.segments || !p.segments.length) return C.page(ctx, { kicker: "From Cindro Core", title: (p && p.title) || "Custom page", back: ctx.isAndroid ? ["an-more"] : null }, C.tile(C.empty("homelab", "Nothing here yet", "Cindro Core hasn't put anything on this page.", C.btn("Refresh", ctx.act("custom.refresh"), { kind: "white" })), { key: "ce" }));
    const segs = '<div class="cs-cgrid">' + p.segments.map((x, i) => C.tile('<span class="cs-kicker">' + esc(x.label) + '</span><p class="cs-lc-v">' + esc(x.value) + "</p>", { key: "cs-" + i, color: ["#0f766e", "#3d6fe0", "#7c3aed"][i % 3], style: "--d:" + i })).join("") + "</div>";
    const cmds = C.tile(C.h5("Commands") + '<div class="cs-acts">' + p.commands.map((c) => C.btn(c.running ? c.label + "…" : c.label, ctx.act("custom.run", { id: c.id }), { kind: "white", icon: c.running ? "spinner" : "play", disabled: c.running })).join("") + "</div>" +
      (p.log.length ? '<div class="cs-mt">' + p.log.slice(0, 4).map((l, i) => C.row({ key: "cl-" + i, title: esc(l.text), sub: esc(ctx.fmt.ago(l.at)) })).join("") + "</div>" : ""), { key: "cmd" });
    return C.page(ctx, { kicker: "From Cindro Core" + (p.by && p.by !== "Cindro Core" ? " · " + p.by : ""), title: p.title, sub: p.state === "changed" ? C.tag("Refreshed just now", "live", "refresh") : "Changed " + esc(ctx.fmt.ago(p.changedAt)), back: ctx.isAndroid ? ["an-more"] : null, actions: C.btn("Refresh", ctx.act("custom.refresh"), { kind: "dark", sm: true, icon: "refresh" }) + C.btn("Simulate a change", ctx.act("custom.change"), { kind: "ghost", sm: true }) }, segs + cmds);
  }

  Sim.extendLook("c", { screens: { "set-devices": devices, "set-this-device": thisDevice, "set-folders": folders, "set-phone-calls": phoneCalls, "set-remote-machines": remote, "set-permissions": permissions, "set-safety": safety, "set-security": security, "set-vault": vault, "set-usage": usage, "set-updates": updates, "custom-page": custom } });
})();
