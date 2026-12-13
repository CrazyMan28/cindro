// Look B · Paper — Settings, part 2: Connections (accounts, tools, devices, this device, folders,
// phone calls, remote machines), Permissions (permissions, safety reviewer, safety & record),
// Vault, Usage and Updates. Uses the shell and helpers from look-settings.js (Sim.B.S).
(function () {
  "use strict";
  const Sim = window.Sim, B = Sim.B, esc = Sim.esc, S = B.S;
  const TRI3 = [["off", "Never"], ["ask", "Ask"], ["on", "Yes"]];
  const spin = (ctx) => ctx.icon("spinner", 14, { cls: "b-spin" });
  const statusTag = (text, tone, icon) => B.tag(text, tone, icon);

  // ------------------------------------------------------------------ Accounts
  const ACC_ICON = { google: "mail", github: "git", canvas: "book" };
  function accounts(ctx) {
    const s = ctx.state, bs = s.browserSignin, picker = s.ui.view.filePicker;
    const cards = s.accounts.map((a) => {
      const waiting = bs && bs.id === a.id && bs.state === "waiting";
      const st = waiting ? statusTag("Waiting for your browser…", "blue", "globe") : a.status === "connected" ? statusTag("Connected", "green", "check") : a.status === "expired" ? statusTag("Expired", "amber", "alert") : statusTag("Not connected", "line");
      const head = '<div class="b-acchead">' + B.ico(ctx, ACC_ICON[a.id] || "plug") + '<div class="b-grow"><div class="b-h3">' + esc(a.name) + " " + st + '</div><div class="b-small">' + esc(a.status === "connected" ? "As " + a.as : a.parts.join(", ")) + "</div></div>" +
        '<div class="b-acts">' + (a.status === "connected" ? B.btn("Reconnect", ctx.act("account.connect", { id: a.id }), { kind: "line", sm: true }) + B.ibtn("trash", "Remove " + a.name, ctx.act("account.remove", { id: a.id }), "b-ibtn-soft", 16) :
          B.btn(waiting ? "Open the browser again" : a.status === "expired" ? "Reconnect" : "Connect", ctx.act("account.connect", { id: a.id }), { kind: "ink", sm: true, icon: "external" })) + "</div></div>";
      if (a.status !== "connected") {
        const canvasTok = a.id === "canvas" ? (s.vault.items.find((v) => v.name === "Canvas token") ? B.proof(ctx, "Canvas token saved to the vault · …" + s.vault.items.find((v) => v.name === "Canvas token").tail) :
          '<div class="b-label" style="margin-top:12px">Or paste a Canvas token</div><form class="b-vault" ' + ctx.act("vault.add", { name: "Canvas token", kind: "key" }) + ">" + ctx.icon("lock", 16) + '<label class="b-sr" for="bs-canvas-tok">Canvas token</label><input id="bs-canvas-tok" name="secret" type="password" autocomplete="off" placeholder="Paste token">' + B.btn("Save", "", { kind: "ink", sm: true, type: "submit" }) + '</form><p class="b-small" style="margin-top:6px">Goes straight to Cindro\'s vault. Bots never see it.</p>') : "";
        return '<section class="b-card b-setcard b-setcard-pad" data-key="acc-' + esc(a.id) + '">' + head + canvasTok + "</section>";
      }
      const parts = '<div class="b-chips" style="margin:12px 0 4px">' + a.parts.map((p) => B.tag(p, "line")).join("") + "</div>";
      const grants = a.grants.map((g) => {
        const k = "grant:" + a.id + ":" + g.bot + ":" + g.part + ":";
        return '<div class="b-switch-row b-ctlrow" data-key="g-' + esc(a.id + g.bot + g.part) + '">' + B.disc(ctx, g.bot, 30, { noGlow: true }) + '<div class="b-row-main"><div class="b-row-t">' + esc(B.botName(ctx, g.bot)) + " · " + esc(g.part) + "</div></div>" +
          '<div class="b-row-r b-grants"><span class="b-tiny">Read</span>' + B.secure(ctx, k + "read", B.seg([["off", "Off"], ["on", "On"]], g.read, (v) => ctx.act("account.grant", { id: a.id, bot: g.bot, part: g.part, field: "read", value: v }), "Read " + g.part)) +
          '<span class="b-tiny">Write</span>' + B.secure(ctx, k + "write", B.seg([["off", "Off"], ["asks", "Asks first"], ["on", "On"]], g.write, (v) => ctx.act("account.grant", { id: a.id, bot: g.bot, part: g.part, field: "write", value: v }), "Write " + g.part)) + "</div></div>";
      }).join("");
      const addGrant = '<div class="b-switch-row">' + S.form(ctx, "account.grant", { id: a.id, field: "read", value: "on" }, S.select("bot", "Bot", S.botOpts(ctx), "scout", "", "ag-b-" + a.id) + S.select("part", "Part", a.parts, a.parts[0], "", "ag-p-" + a.id), "Let it read", { cls: "b-setform-2 b-grow", kind: "soft" }) + "</div>";
      let extra = "";
      if (a.id === "google") extra = S.sw("Watch for new mail", "Atlas sorts new mail as it arrives", a.mailWatch, ctx.act("account.mailWatch", {})) + S.sw("Save replies as drafts", "Nothing is sent until you look", a.saveDrafts, ctx.act("account.saveDrafts", {}));
      if (a.id === "github") extra = '<div class="b-switch-row"><div class="b-row-main"><div class="b-row-t">' + (a.app ? "GitHub app · " + esc(a.app.as) : "Signed in with a token") + '</div><div class="b-row-s">' + (a.app ? "Key file " + esc(a.app.file) : "An app gives bots their own name on pull requests") + "</div></div>" +
        (a.app ? "" : B.btn("Use a GitHub app", ctx.act("github.app", {}), { kind: "line", sm: true, icon: "key" })) + "</div>" +
        (picker && picker.kind === "pem" ? '<div class="b-picker" role="group" aria-label="Pick the app key file"><div class="b-label">Pick the .pem key file</div>' + picker.files.map((f) => B.rowBtn({ key: "pf-" + f, lead: B.ico(ctx, "file", true), t: '<span class="b-mono">' + esc(f) + "</span>", s: /\.pem$/.test(f) ? "Private key" : "Public key" }, ctx.act("github.pickFile", { name: f }))).join("") + "</div>" : "");
      return '<section class="b-card b-setcard b-setcard-pad" data-key="acc-' + esc(a.id) + '">' + head + parts + '<div class="b-label" style="margin-top:12px">What each bot may use</div><div class="b-rows">' + grants + addGrant + extra + "</div></section>";
    }).join("");
    return S.page(ctx, cards + S.note(ctx, "fingerprint", "Letting a bot write, or read something new, needs your " + (ctx.isAndroid ? "fingerprint." : "phone.")) + S.askset(ctx, "Or ask: “let Scout read my Drive”"), { headTitle: "Accounts", em: "and who may use them", lede: "Read is on, writing asks first, unless you say otherwise." });
  }

  // ------------------------------------------------------------------ Tools & add-ons
  function tools(ctx) {
    const s = ctx.state;
    const mine = s.tools.filter((t) => t.owner === "Cindro"), theirs = s.tools.filter((t) => t.owner !== "Cindro");
    const stateLine = (t) => t.status === "testing" ? spin(ctx) + " Testing…" : t.status === "failed" ? '<span class="b-t-red">' + esc(t.test || "The test failed") + "</span>" : t.status === "changed" ? '<span class="b-t-amber">' + esc(t.change || t.test || "Some tools changed") + "</span>" : t.status === "new" ? "New · not tested yet" : "Working · " + B.n(t.count, "tool");
    const row = (t) => '<div class="b-row" data-key="tc-' + esc(t.id) + '">' + B.ico(ctx, t.owner === "Cindro" ? "plug" : "code", true) + '<div class="b-row-main"><div class="b-row-t">' + esc(t.name) + (t.status === "changed" ? statusTag("Wants approval", "amber") : t.status === "failed" ? statusTag("Didn't work", "red") : "") + "</div>" +
      '<div class="b-row-s">' + stateLine(t) + " · by " + esc(t.by) + "</div></div>" +
      '<div class="b-row-r">' + (t.status === "changed" ? B.btn("Approve change", ctx.act("tool.approveChange", { id: t.id }), { kind: "ink", sm: true }) : "") + (t.status === "failed" ? B.btn("Try again", ctx.act("tool.test", { id: t.id }), { kind: "ink", sm: true }) : B.btn("Test", ctx.act("tool.test", { id: t.id }), { kind: "line", sm: true, disabled: t.status === "testing" })) +
      B.secure(ctx, "tool:" + t.id, B.switch(t.on, ctx.act("tool.toggle", { id: t.id }), (t.on ? "Turn off " : "Turn on ") + t.name)) + (t.by === "you" ? B.ibtn("trash", "Remove " + t.name, ctx.act("tool.remove", { id: t.id }), "b-ibtn-soft", 16) : "") + "</div></div>";
    const add = '<div class="b-switch-row">' + S.form(ctx, "tool.add", {}, S.input("name", "Name or address", { placeholder: "Name or address, like Notion" }), "Add and test", { cls: "b-inline-form b-grow" }) + "</div>";
    const addons = s.addons.map((a) => B.row({ key: "ad-" + a.id, lead: B.ico(ctx, "box", true), t: esc(a.name) + (a.installed ? statusTag("Installed", "green") : ""), s: esc(a.about),
      r: a.installed ? B.btn("Remove", ctx.act("addon.remove", { id: a.id }), { kind: "ghost", sm: true }) : B.secure(ctx, "addon:" + a.id, B.btn("Install", ctx.act("addon.install", { id: a.id }), { kind: "soft", sm: true, icon: "download" })) })).join("");
    const det = ctx.detailed ? S.box("Gateway", B.row({ lead: B.ico(ctx, "route", true), t: "Gateway running", s: "3 tokens · last used 2 min ago" }) + B.row({ lead: B.ico(ctx, "alert", true), t: "See a failed test", s: "What it looks like when a tool can't be reached", r: B.btn("Show", ctx.act("tool.fail", { id: "tc-ha" }), { kind: "line", sm: true }) })) : "";
    return S.page(ctx, S.box("Tool connections", mine.map(row).join("") + add, { count: mine.length }) + S.box("Brains' own tools", theirs.map(row).join(""), { count: theirs.length }) + S.box("Add-ons", addons, { count: s.addons.length }) + det +
      S.note(ctx, "info", "Older accounts and tokens are under More in Detailed mode."), { headTitle: "Tools", em: "and add-ons", lede: "Extra abilities for your bots. New or changed tools wait for your OK." });
  }

  // ------------------------------------------------------------------ Devices
  function deviceLine(ctx, d) {
    if (d.status !== "online") return '<span class="b-t-red">Offline</span> · missed ' + B.n(d.missed || 3, "check-in") + " · last seen " + esc(ctx.fmt.ago(d.lastSeen));
    if (d.thisDevice) return esc(d.note || "This device");
    if (d.battery != null) return "Online · " + d.battery + "% battery · " + esc(d.network || "") + (d.goingOffline ? " · " + B.n(d.missed || 0, "missed check-in") : "");
    return "Online" + (d.latency ? " · " + d.latency + " ms" : "") + " · " + esc(d.kind);
  }
  function laptop(ctx, d) {
    const coding = d.coding.map((a) => {
      const r = a.state === "ready" ? statusTag("Installed & signed in", "green", "check") : a.state === "signin" ? B.btn("Sign in", ctx.act("device.signin", { device: d.id, agent: a.name }), { kind: "ink", sm: true }) :
        a.state === "missing" ? B.btn("Install", ctx.act("device.install", { device: d.id, agent: a.name }), { kind: "soft", sm: true, icon: "download" }) : '<span class="b-small">' + spin(ctx) + " " + esc(a.text) + "</span>";
      return '<div class="b-agent" data-key="ag-' + esc(a.name) + '"><div class="b-row">' + B.ico(ctx, "terminal", true) + '<div class="b-row-main"><div class="b-row-t">' + esc(a.name) + '</div><div class="b-row-s">' + esc(a.text) + "</div></div>" + '<div class="b-row-r">' + r + "</div></div>" +
        (a.lines && a.lines.length && a.state !== "ready" ? B.bar((a.progress || 0) * 100, "", true) + B.term(a.lines, a.state === "installing", false, "inst-" + a.name) : "") + "</div>";
    }).join("");
    const lend = Object.keys(d.lend).map((k) => S.ctl({ files: "Files", desktop: "Its own desktop", coding: "Coding agents", realScreen: "Your real screen" }[k] || k, "", B.secure(ctx, "dlend:" + d.id + ":" + k, B.tri(d.lend[k], (v) => ctx.act("device.lend", { device: d.id, key: k, value: v }), k, { values: TRI3 })), { key: "dl-" + k })).join("");
    const sharing = S.box("Sharing", S.sw("Share this laptop", "Bots may use what you allow below", d.sharing, "", { ctl: B.secure(ctx, "sharing:" + d.id, B.switch(d.sharing, ctx.act("device.sharing", { device: d.id }), "Share " + d.name)) }) + lend +
      d.sharedFolders.map((f) => B.row({ key: "sf-" + f, lead: B.ico(ctx, "folder", true), t: '<span class="b-mono">' + esc(f) + "</span>", s: "Shared folder" })).join("") +
      '<div class="b-switch-row">' + S.form(ctx, "device.addFolder", { device: d.id }, S.input("path", "Folder to share", { placeholder: "~/Documents/work" }), "Share folder", { cls: "b-inline-form b-grow", kind: "soft" }) + "</div>");
    const back = ctx.isAndroid || ctx.compact ? "" : '<p style="margin:-8px 0 16px">' + B.link("← All devices", ctx.go("set-devices")) + "</p>";
    return S.page(ctx, back + S.box("Coding agents", coding, { count: d.coding.length }) + sharing +
      S.note(ctx, "pulse", "Shown as offline after 3 missed check-ins (about 90 seconds).") +
      '<div class="b-acts">' + B.btn("Remove " + d.name, ctx.act("device.remove", { id: d.id }), { kind: "danger", sm: true, icon: "trash" }) + "</div>",
    { title: d.name, headTitle: d.name, em: "· " + d.kind.toLowerCase(), lede: deviceLine(ctx, d) });
  }
  function devices(ctx) {
    const s = ctx.state;
    const pick = ctx.params && ctx.params.device && s.devices.find((d) => d.id === ctx.params.device);
    if (pick && pick.coding) return laptop(ctx, pick);
    const rows = s.devices.map((d) => {
      const inner = { key: "dv-" + d.id, lead: '<span class="b-devico' + (d.status === "online" ? "" : " off") + '">' + ctx.icon(d.icon || "desktop", 20) + "</span>", t: esc(d.name) + (d.thisDevice ? statusTag("This PC", "blue") : "") + (d.id === "pixel" && ctx.isAndroid ? statusTag("This phone", "blue") : ""), s: deviceLine(ctx, d) };
      const r = (d.coding ? B.btn("Open", ctx.go("set-devices", { device: d.id }), { kind: "line", sm: true }) : "") + (d.thisDevice ? "" : B.ibtn("trash", "Remove " + d.name, ctx.act("device.remove", { id: d.id }), "b-ibtn-soft", 16));
      return B.row(Object.assign(inner, { r }));
    }).join("");
    const add = '<div class="b-acts" style="padding:14px 0">' + B.btn("Add a phone", ctx.act("pair.start", { kind: "phone" }), { kind: "ink", sm: true, icon: "phone" }) + B.btn("Add a computer", ctx.act("pair.start", { kind: "computer" }), { kind: "soft", sm: true, icon: "laptop" }) + B.btn("Add a browser", ctx.act("pair.start", { kind: "browser" }), { kind: "soft", sm: true, icon: "globe" }) + "</div>";
    const phone = ctx.isAndroid ? S.box("This phone", B.row({ lead: B.ico(ctx, "unlink", true), t: "Unpair this phone", s: "Wipes message previews and stops approvals from here", r: B.btn("Unpair", ctx.act("device.unpairPhone", {}), { kind: "danger", sm: true }) })) : "";
    const det = ctx.detailed ? S.box("Try it", B.row({ lead: B.ico(ctx, "wifi-off", true), t: "Pretend the phone goes offline", s: "It turns grey after 3 missed check-ins", r: B.btn(s.devices.find((d) => d.id === "pixel" && d.goingOffline) ? "Bring it back" : "Start", ctx.act("device.phoneOffline", {}), { kind: "line", sm: true }) })) : "";
    return S.page(ctx, S.box("Your devices", rows + add, { count: s.devices.length }) + phone + det, { headTitle: "Devices", em: "your computers and phones", lede: "Bots can use a device only when it's online and you allowed it." });
  }

  // ------------------------------------------------------------------ This device
  function thisDevice(ctx) {
    const s = ctx.state, td = s.thisDevice;
    const about = B.btn("About this device", ctx.overlay("about-device"), { kind: "line", sm: true, icon: "info" });
    if (ctx.isAndroid) {
      const rows = td.phoneTools.map((t) => S.ctl(t.label, t.os === "granted" ? "Allowed in Android" : t.os === "needed" ? '<span class="b-t-amber">Android hasn\'t allowed it yet</span> ' + B.link("Allow", ctx.act("phoneTool.grant", { key: t.key })) : esc("Android " + t.os),
        B.tri(t.value, (v) => ctx.act("phoneTool.set", { key: t.key, value: v }), t.label, { values: TRI3 }), { key: "pt-" + t.key })).join("");
      return S.page(ctx, S.box("Phone tools", rows, { count: td.phoneTools.length }) + S.note(ctx, "fingerprint", "Turning a tool on asks for your fingerprint.") + '<div class="b-acts">' + about + "</div>", { title: "This phone", lede: "What bots may use on this Pixel 8." });
    }
    const lend = td.lend.map((r) => S.ctl(r.label, "", B.secure(ctx, "lend:" + r.key, B.tri(r.value, (v) => ctx.act("lend.set", { key: r.key, value: v }), r.label, { values: TRI3 })), { key: "ld-" + r.key })).join("");
    const sh = td.sharing, at = Math.max(0, sh.steps.indexOf({ "setting-up": "Setting up", waiting: "Waiting for you", ready: "Ready" }[sh.state] || "Ready"));
    const steps = '<ol class="b-steplist">' + sh.steps.map((x, i) => '<li class="' + (i < at || sh.state === "ready" ? "done" : i === at ? "current" : "") + '"><span class="st">' + ctx.icon(i < at || sh.state === "ready" ? "check-circle" : i === at ? "spinner" : "circle", 16, i === at && sh.state !== "ready" ? { cls: "b-spin" } : undefined) + "</span>" + esc(x) + "</li>").join("") + "</ol>";
    const sharing = S.box("Sharing setup", steps + '<p class="b-small" style="margin:10px 0">' + (sh.state === "ready" ? (sh.verified ? "Verified · " : "") + esc(sh.rotated || "") : sh.state === "waiting" ? "Approve the Windows prompt to finish." : "Making a safe account for bots on this PC…") + "</p>" +
      '<div class="b-acts" style="padding-bottom:16px">' + B.btn("Run setup again", ctx.act("sharing.rerun", {}), { kind: "line", sm: true, icon: "refresh", disabled: sh.state !== "ready" }) + "</div>", { raw: true });
    const ch = td.chrome;
    const chrome = S.box("Chrome", B.row({ lead: B.ico(ctx, "globe", true), t: ch.state === "connected" ? "Connected" : "Not connected lately", s: ch.state === "connected" ? "Last heard from " + esc(ctx.fmt.ago(ch.seenAt)) : "Chrome hasn't checked in for a while",
      r: ch.state === "connected" ? statusTag("Working", "green", "check") : B.btn("Open Chrome", ctx.act("chrome.open", {}), { kind: "ink", sm: true, icon: "external" }) }) +
      (ctx.detailed && ch.state === "connected" ? B.row({ lead: B.ico(ctx, "clock", true), t: "See it go stale", s: "What it looks like when Chrome stops answering", r: B.btn("Show", ctx.act("chrome.stale", {}), { kind: "line", sm: true }) }) : ""));
    return S.page(ctx, S.box("What bots may use here", lend) + S.note(ctx, "fingerprint", "Allowing more needs your phone. Allowing less never does.") + sharing + chrome + '<div class="b-acts">' + about + "</div>", { title: "This PC", headTitle: "This PC", em: "WORK-PC", lede: "What bots may use on this computer. Cindro Core runs here." });
  }

  // ------------------------------------------------------------------ Folders
  function folders(ctx) {
    const s = ctx.state;
    const card = (f) => {
      const b = ctx.sel.bot(f.bot), cf = f.conflict && s.inbox.conflicts.find((c) => c.id === f.conflict && c.state === "pending");
      const tag = f.state === "synced" ? statusTag("Synced " + ctx.fmt.ago(f.lastSync), "green", "check") : f.state === "syncing" ? statusTag("Syncing…", "blue", "refresh") : f.state === "conflict" ? statusTag("Needs you", "terra", "alert") : f.state === "offline" ? statusTag("Offline · waiting", "amber", "wifi-off") : statusTag("Stopped", "line");
      const ed = B.view(ctx, "folderEdit", null) === f.bot;
      return '<section class="b-card b-setcard b-setcard-pad" data-key="fd-' + esc(f.bot) + '"><div class="b-acchead">' + B.disc(ctx, b, 40, { noGlow: true }) + '<div class="b-grow"><div class="b-h3"><span class="b-mono">' + esc(f.path) + "</span></div>" +
        '<div class="b-small">' + esc(f.machines.join(" ↔ ")) + " ↔ Core · every " + esc(f.every) + (s.files[f.bot] ? " · " + B.n(s.files[f.bot].length, "file") : "") + "</div></div>" + tag + "</div>" +
        (f.state === "syncing" ? B.bar(Math.min(100, (ctx.now - (f.syncStart || ctx.now)) / 25), "", true) : "") +
        (cf ? '<div class="b-conflict"><p><b>' + esc(cf.file) + "</b> changed in two places. Which one should stay?</p><div class=\"b-acts\">" + B.btn("Keep both", ctx.act("conflict.resolve", { id: cf.id, choice: "keep-both" }), { kind: "ink", sm: true }) + B.btn("Keep this PC's", ctx.act("conflict.resolve", { id: cf.id, choice: "mine" }), { kind: "soft", sm: true }) + B.btn("Keep thinkpad's", ctx.act("conflict.resolve", { id: cf.id, choice: "theirs" }), { kind: "soft", sm: true }) + "</div></div>" : "") +
        (ed ? S.form(ctx, "folder.choose", { bot: f.bot }, S.input("path", "Folder", { value: f.path, attrs: "data-keep", id: "fp-" + f.bot }), "Use this folder", { cls: "b-inline-form" }) + B.link("Done", B.tab("folderEdit", null), true) :
          '<div class="b-acts" style="margin-top:12px">' + B.btn("Sync now", ctx.act("folder.sync", { bot: f.bot }), { kind: "soft", sm: true, icon: "refresh", disabled: f.state === "conflict" }) + B.btn("Change folder", B.tab("folderEdit", f.bot), { kind: "ghost", sm: true, icon: "folder" }) + (f.state === "stopped" ? "" : B.btn("Stop syncing", ctx.act("folder.stop", { bot: f.bot }), { kind: "ghost", sm: true, icon: "pause" })) +
            (ctx.isAndroid ? B.btn(B.view(ctx, "folderBrowse", null) === f.bot ? "Hide files" : "Browse files", B.tab("folderBrowse", B.view(ctx, "folderBrowse", null) === f.bot ? null : f.bot), { kind: "ghost", sm: true, icon: "file" }) : "") + "</div>") +
        (ctx.isAndroid && B.view(ctx, "folderBrowse", null) === f.bot ? '<div class="b-rows" style="margin-top:8px">' + (s.files[f.bot] || []).map((x) => B.row({ key: "ff-" + x.name, lead: B.ico(ctx, x.folder ? "folder" : "file", true), t: esc(x.name), s: x.folder ? "Folder" : esc(x.size || "") })).join("") + "</div>" : "") + "</section>";
    };
    const without = ctx.sel.bots().filter((b) => !s.folders.some((f) => f.bot === b.id));
    const add = without.length ? S.box("Give a bot a folder", '<div class="b-chips" style="padding:12px 0 16px">' + without.map((b) => B.chip(b.name, ctx.act("folder.choose", { bot: b.id }))).join("") + "</div>", { raw: true }) : "";
    const det = ctx.detailed ? '<div class="b-acts" style="margin-bottom:18px">' + B.btn("Pretend the laptop goes offline", ctx.act("folder.offline", {}), { kind: "line", sm: true, icon: "wifi-off" }) + "</div>" : "";
    return S.page(ctx, s.folders.map(card).join("") + add + S.note(ctx, "eye-off", "Skipped: hidden files, links, and files over 16 MB.") + det, { headTitle: "Folders", em: "kept in sync", lede: "Each bot has a folder that follows it between your machines." });
  }

  // ------------------------------------------------------------------ Phone calls
  function phoneCalls(ctx) {
    const s = ctx.state, pl = s.phoneLine;
    const mistral = s.vault.items.find((v) => /mistral/i.test(v.name));
    const vaultBox = (label, act, arg, done, id) => done ? B.proof(ctx, label + " saved · …" + done) : '<form class="b-vault" ' + ctx.act(act, arg) + ">" + ctx.icon("lock", 16) + '<label class="b-sr" for="' + id + '">' + esc(label) + '</label><input id="' + id + '" name="secret" type="password" autocomplete="off" placeholder="Paste ' + esc(label.toLowerCase()) + '">' + B.btn("Save", "", { kind: "ink", sm: true, type: "submit" }) + "</form>";
    if (!pl.setUp) {
      const steps = '<ol class="b-setupsteps">' +
        "<li><b>Phone line key</b>" + vaultBox("Phone line key", "phoneline.key", {}, pl.keyTail, "bs-pl-key") + "</li>" +
        "<li><b>Mistral key</b> for fast answers on calls" + vaultBox("Mistral key", "vault.add", { name: "Mistral key", kind: "key" }, mistral && mistral.tail, "bs-pl-mis") + "</li>" +
        "<li><b>Set up calling</b>" + (pl.verifying ? '<p class="b-small" role="status">' + spin(ctx) + " Checking the number with Twilio…</p>" : '<div class="b-acts" style="margin-top:8px">' + B.btn("Set up calling", ctx.act("phoneline.setup", {}), { kind: "ink", sm: true, icon: "call" }) + "</div>") + "</li></ol>";
      return S.page(ctx, (pl.error ? B.err(ctx, pl.error, B.btn("Verify it", ctx.act("phoneline.setup", {}), { kind: "ink", sm: true })) : "") + S.box("Get a phone number for your bots", steps, { raw: true, cls: "b-setcard-pad" }) + S.note(ctx, "lock", "Keys go straight to Cindro's vault. Bots never see them."), { headTitle: "Phone calls", em: "not set up yet", lede: "Your bots can make and answer real phone calls." });
    }
    const hero = '<section class="b-card b-setcard-pad b-modehero"><div class="b-kicker">Your bots\' number</div><p class="b-modebig b-tabnum">' + esc(pl.number) + '</p><p class="b-small">' + esc(pl.provider) + " · key …" + esc(pl.keyTail) + " · verified caller ID</p>" +
      (pl.verifying ? '<p class="b-small" role="status">' + spin(ctx) + " Verifying…</p>" : "") + "</section>";
    const err = pl.error ? B.err(ctx, pl.error, B.btn("Verify it", ctx.act("phoneline.setup", {}), { kind: "ink", sm: true })) : "";
    const ans = S.box("Answering", S.ctl("Who answers", "", '<div class="b-chips">' + ctx.sel.bots().filter((b) => ["echo", "cindro", "atlas"].includes(b.id)).map((b) => '<button type="button" class="b-chip b-chip-face" aria-pressed="' + (pl.answerer === b.id) + '" ' + ctx.act("phoneline.answerer", { bot: b.id }) + ">" + B.disc(ctx, b, 24, { noGlow: true }) + esc(b.name) + "</button>").join("") + "</div>") +
      S.sw("Screen unknown callers", "A bot asks who it is before your phone rings", pl.screening, ctx.act("phoneline.screening", {})) +
      S.sw("Text messages", "Let Echo read and send texts through your phone", s.sms.botMaySend, ctx.act("sms.allowBot", {})) +
      S.ctl("Extensions", "", '<span class="b-small">Echo · 1 &nbsp; Atlas · 2 &nbsp; Cindro · 0</span>'));
    const rules = S.box("What bots may do on calls", pl.rules.map((r, i) => S.ctl(r.text, "", B.tri(r.value, (v) => ctx.act("phoneline.rule", { i, value: v }), r.text, { values: [["off", "No"], ["asks", "Ask me"], ["on", "Yes"]] }), { key: "pr-" + i })).join("") +
      '<div class="b-switch-row"><div class="b-row-main"><div class="b-row-t">Try a rule</div><div class="b-row-s">' + esc(pl.testResult || "See what would happen for a real call") + "</div></div>" + B.btn("Try it", ctx.act("phoneline.testRule", {}), { kind: "line", sm: true, icon: "play" }) + "</div>");
    const puck = S.box("Relay puck", S.sw("Bluetooth relay puck", esc(pl.puck.state), pl.puck.on, ctx.act("phoneline.puck", {})));
    const an = ctx.isAndroid ? S.box("Android permissions", [["callPermission", "Make and answer calls"], ["smsPermission", "Send texts"], ["battery", "Keep running in the background"]].map((k) => {
      const v = pl.android[k[0]], ok = v === true || v === "Exempt";
      return S.ctl(k[1], ok ? "Allowed" : "Not allowed yet", ok ? statusTag("Allowed", "green", "check") : B.btn("Allow", ctx.act("phoneline.androidGrant", { key: k[0] }), { kind: "ink", sm: true }), { key: "ap-" + k[0] });
    }).join("")) : "";
    const det = ctx.detailed ? '<div class="b-acts" style="margin-bottom:18px">' + B.btn("Show a line error", ctx.act("phoneline.error", {}), { kind: "line", sm: true, icon: "alert" }) + "</div>" : "";
    return S.page(ctx, err + hero + ans + rules + S.note(ctx, "fingerprint", "Changing what bots may do on calls needs your " + (ctx.isAndroid ? "fingerprint." : "phone.")) + puck + an + det, { headTitle: "Phone calls", em: "your bots' line", lede: "Who answers, who bots may call, and when." });
  }

  // ------------------------------------------------------------------ Remote machines
  function remote(ctx) {
    const s = ctx.state, r = s.remote, px = r.proxmox;
    if (ctx.hidden("remote-machines")) return S.page(ctx, S.box(null, B.empty(ctx, "server", "Managed from your PC", "Remote machines are set up on the PC that runs Cindro Core. Your bots can still use them from here.", B.btn("Why?", ctx.overlay("about-device"), { kind: "soft", sm: true, icon: "info" })), { raw: true }), { lede: "" });
    const machines = r.machines.map((m) => B.row({ key: "rm-" + m.id, lead: '<span class="b-devico">' + ctx.icon("server", 20) + "</span>", t: esc(m.name) + statusTag(m.status === "online" ? "Online" : "Offline", m.status === "online" ? "green" : "amber"),
      s: esc(m.os) + " · tools: " + (m.tools === "Installing…" ? spin(ctx) + " Installing…" : esc(m.tools)) + (m.lastScreenshot ? " · screenshot " + esc(ctx.fmt.ago(m.lastScreenshot)) : ""),
      r: B.btn("Screenshot", ctx.act("remote.screenshot", { id: m.id }), { kind: "line", sm: true, icon: "camera" }) + B.btn("Run a command", ctx.act("settings.askCindro", { text: "Run this on " + m.name + ": " }), { kind: "soft", sm: true, icon: "terminal" }) +
        (m.tools !== "Installed" && m.tools !== "Installing…" ? B.btn("Install tools", ctx.act("remote.install", { id: m.id }), { kind: "soft", sm: true }) : "") + B.ibtn("trash", "Remove " + m.name, ctx.act("remote.remove", { id: m.id }), "b-ibtn-soft", 16) })).join("") ||
      B.empty(ctx, "server", "No remote machines", "Pair one with a code from the outpost agent.");
    const pair = '<div class="b-switch-row">' + S.form(ctx, "remote.pair", {}, S.input("code", "6-digit code", { placeholder: "6-digit code", mode: "numeric", max: 7 }), "Pair", { cls: "b-inline-form b-grow" }) + "</div>" + (r.pairError ? B.err(ctx, r.pairError) : "");
    const q = s.questions.find((x) => x.id === "q-vm104" && x.state === "pending");
    const vms = px.vms.map((v) => {
      const a = v.action, el = a ? (ctx.now - a.startedAt) / 1000 : 0;
      return '<div class="b-row" data-key="vm-' + esc(v.id) + '">' + B.ico(ctx, "box", true) + '<div class="b-row-main"><div class="b-row-t"><span class="b-mono">' + esc(v.id) + "</span> " + esc(v.name) + (v.disk >= 90 ? statusTag("Disk " + v.disk + "%", "red") : "") + "</div>" +
        '<div class="b-row-s">' + (a ? spin(ctx) + " " + esc(a.label) + " · still working · " + esc(ctx.fmt.dur(el)) + " (can take up to " + esc(a.max) + ")" : esc(v.state === "running" ? "Running" : v.state) + " · disk " + v.disk + "% full") + "</div>" + B.bar(a ? Math.min(99, el * 1000 / a.takes * 100) : v.disk, a ? "" : v.disk >= 90 ? "red" : "", true) + "</div>" +
        '<div class="b-row-r">' + B.btn("Restart", ctx.act("vm.restart", { vm: v.id }), { kind: "line", sm: true, icon: "refresh", disabled: !!a }) + "</div></div>";
    }).join("");
    const ask = q ? '<div class="b-conflict"><p><b>' + esc(q.source) + ":</b> " + esc(q.text) + '</p><div class="b-acts">' + q.options.map((o, i) => B.btn(o, ctx.act("vm.answer", { vm: "vm-104", option: o }), { kind: i ? "soft" : "ink", sm: true })).join("") + "</div></div>" : "";
    const sc = px.scout;
    const scout = '<div class="b-switch-row"><div class="b-row-main"><div class="b-row-t">Scout the server</div><div class="b-row-s">' + esc(sc.text) + "</div>" + (sc.state === "running" ? B.bar(sc.progress * 100, "", true) : "") + "</div>" + B.btn(sc.state === "running" ? "Scouting…" : "Run a scout", ctx.act("proxmox.scout", {}), { kind: "line", sm: true, disabled: sc.state === "running" }) + "</div>";
    const pxBox = S.box("Proxmox · " + px.host, '<p class="b-small" style="margin:6px 0 8px">' + esc(px.report) + "</p>" + ask + '<div class="b-rows">' + vms + scout + "</div>" +
      '<div class="b-label" style="margin-top:12px">Rules</div><ul class="b-bul" style="margin:6px 0 12px">' + px.rules.map((x) => "<li>" + esc(x.text) + (x.hits ? " · pinged you " + B.n(x.hits, "time") : "") + "</li>").join("") + "</ul>" +
      '<div class="b-label">VM profiles</div><div class="b-chips" style="margin:8px 0 18px">' + px.profiles.map((p) => B.tag(p, "line")).join("") + "</div>", { raw: true });
    return S.page(ctx, S.box("Machines", machines + pair, { count: r.machines.length }) + pxBox, { headTitle: "Remote machines", em: "and your server", lede: "Computers your bots can reach over your private network." });
  }

  // ------------------------------------------------------------------ Permissions
  const MODE_NOTE = { "Read-only": "Bots look but never change anything.", Ask: "Bots ask before every change.", "Auto-review": "A second brain checks risky steps. Bots ask when it's unsure.", "Run everything": "Bots do everything on their own. Only House rules still apply." };
  function permissions(ctx) {
    const s = ctx.state, p = s.permissions;
    const fix = p.overview.filter((o) => !o.ok);
    const over = S.box(fix.length ? B.word(fix.length) + (fix.length === 1 ? " thing" : " things") + " to fix" : "All good", p.overview.map((o) => B.row({ key: "ov-" + o.id, lead: '<span class="b-ck ' + (o.ok ? "ok" : "no") + '">' + ctx.icon(o.ok ? "check" : "alert", 15) + "</span>", t: esc(o.text), r: o.ok ? "" : B.btn(o.fix, ctx.act(o.act, {}), { kind: "ink", sm: true }) })).join("") +
      (!s.vault.recoveryPin ? '<div class="b-switch-row">' + S.form(ctx, "vault.recoveryPin", {}, S.input("pin", "Recovery PIN", { placeholder: "6-digit PIN", mode: "numeric", max: 6, type: "password" }), "Set PIN", { cls: "b-inline-form b-grow" }) + "</div>" : ""), { cls: "b-overview" });
    const modes = p.modes.map((m) => [m, m === "Auto-review" ? "Auto-review" : m]);
    const mode = S.box("How much bots may do", '<div style="padding:12px 0 4px">' + B.secure(ctx, "policy", B.seg(modes, p.mode, (v) => ctx.act("policy.mode", { mode: v }), "Permission mode", true)) + '</div><p class="b-small" style="margin:6px 0 14px">' + esc(MODE_NOTE[p.mode] || "") + "</p>" +
      '<div class="b-rows">' + ctx.sel.bots().map((b) => S.ctl(b.name, "", B.secure(ctx, "botmode:" + b.id, B.seg([["Read-only", "Read"], ["Ask", "Ask"], ["Auto-review", "Auto"], ["Run everything", "All"]], b.mode || p.mode, (v) => ctx.act("policy.botMode", { bot: b.id, mode: v }), b.name + " mode")), { key: "bm-" + b.id })).join("") + "</div>", { raw: true });
    const rules = S.box("Rules", p.rules.map((r) => S.sw(r.text, "", r.on, ctx.act("policy.ruleToggle", { id: r.id }), { key: "ru-" + r.id })).join("") +
      '<div class="b-switch-row">' + S.form(ctx, "policy.ruleAdd", {}, S.input("text", "New rule", { placeholder: "Like “Ask before deleting files”" }), "Add rule", { cls: "b-inline-form b-grow" }) + "</div>", { count: p.rules.length });
    const tr = p.tryResult;
    const tryBox = S.box("Try a rule", S.form(ctx, "policy.try", {}, S.input("text", "What a bot might do", { placeholder: "Like “Forge deletes a file in ~/code”" }), "Try it", { cls: "b-inline-form" }) +
      (tr ? '<div class="b-tryres"><p><b>' + esc(tr.text) + "</b></p><p>" + B.tag(tr.verdict, /never|block/i.test(tr.verdict) ? "red" : /ask/i.test(tr.verdict) ? "amber" : "green") + " " + esc(tr.why || "") + "</p></div>" : ""), { raw: true });
    const grants = S.box("Standing OKs", p.grants.length ? p.grants.map((g) => B.row({ key: "gr-" + g.id, lead: B.disc(ctx, g.bot, 32, { noGlow: true }), t: esc(B.botName(ctx, g.bot)) + " may " + esc(Sim.fmt.lowerFirst(g.text)), s: esc(g.scope), r: B.btn("Revoke", ctx.act("policy.grantRevoke", { id: g.id }), { kind: "line", sm: true }) })).join("") : B.empty(ctx, "check-circle", "No standing OKs", "Bots ask every time."), { count: p.grants.length });
    const prof = B.view(ctx, "permProfile", "Home");
    const profiles = S.box("Profiles", S.ctl("Use the profile", "A set of rules you can switch in one tap", B.seg([["Home", "Home"], ["Work", "Work"], ["Travel", "Travel"]], prof, (v) => B.tab("permProfile", v), "Profile")));
    const recent = S.box("Recent decisions", s.safety.recent.map((x, i) => B.row({ key: "rd-" + i, lead: B.ico(ctx, x.verdict === "Blocked" ? "x-circle" : x.verdict === "Fine" ? "check-circle" : "hand", true), t: esc(x.text), s: esc(x.verdict) })).join(""));
    const stages = S.box("Bot stages", ctx.sel.bots().map((b) => B.row({ key: "st-" + b.id, lead: B.disc(ctx, b, 30, { noGlow: true }), t: esc(b.name), r: B.tag(S.stageWord(b.stage), "line") })).join("") + '<div class="b-switch-row">' + B.link("Raise or lower a stage", ctx.go("set-bots")) + "</div>");
    return S.page(ctx, over + mode + rules + tryBox + grants + profiles + recent + stages, { headTitle: "Permissions", em: "problems first", lede: "How much bots may do alone. Allowing more needs your " + (ctx.isAndroid ? "fingerprint." : "phone.") });
  }

  // ------------------------------------------------------------------ Safety reviewer
  function safety(ctx) {
    const sf = ctx.state.safety, ev = sf.evaluation;
    const rev = S.box("The reviewer", '<p class="b-small" style="margin:8px 0">' + esc(sf.runsOn) + " · checked 214 actions this week</p>" +
      '<div class="b-chips" role="group" aria-label="Pick the reviewer">' + sf.options.map((o) => B.chip(o, ctx.act("safety.reviewer", { name: o }), sf.reviewer === o)).join("") + "</div>" +
      '<div class="b-rows" style="margin-top:8px">' +
      '<div class="b-switch-row"><div class="b-row-main"><div class="b-row-t">Test it</div><div class="b-row-s">' + (sf.testing ? spin(ctx) + " Asking the reviewer…" : esc(sf.testResult || "Asks it to judge a made-up risky step")) + "</div></div>" + B.btn("Test", ctx.act("safety.test", {}), { kind: "line", sm: true, disabled: sf.testing }) + "</div>" +
      '<div class="b-switch-row"><div class="b-row-main"><div class="b-row-t">Evaluate</div><div class="b-row-s">' + (ev.running ? "Running 50 cases… " + Math.round((ev.progress || 0) * 100) + "%" : esc(ev.score != null ? ev.score + " · just now" : ev.last)) + "</div>" + (ev.running ? B.bar((ev.progress || 0) * 100, "", true) : "") + "</div>" + B.btn("Run", ctx.act("safety.eval", {}), { kind: "line", sm: true, disabled: ev.running }) + "</div></div>", { raw: true });
    const verdicts = S.box("Recent verdicts", sf.recent.map((x, i) => B.row({ key: "v-" + i, lead: B.ico(ctx, x.verdict === "Blocked" ? "x-circle" : x.verdict === "Fine" ? "check-circle" : "hand", true), t: esc(x.text), r: B.tag(x.verdict, x.verdict === "Blocked" ? "red" : x.verdict === "Fine" ? "green" : "amber") })).join(""));
    const pr = sf.proposed;
    const house = S.box("House rules", '<ol class="b-house">' + sf.houseRules.map((r) => "<li>" + esc(r) + "</li>").join("") + "</ol>" +
      (pr ? '<div class="b-tryres"><p class="b-label">Proposed</p><p><b>“' + esc(pr.text) + "”</b></p><p class=\"b-small\">Preview: " + esc(pr.preview) + '</p><div class="b-acts">' + B.btn("Apply", ctx.act("safety.rulesApply", {}), { kind: "ink", sm: true, icon: "check" }) + "</div></div>" :
        S.form(ctx, "safety.rulesEdit", {}, S.input("text", "New house rule", { placeholder: "Like “Never share my address”" }), "Preview", { cls: "b-inline-form" })) +
      '<div class="b-label" style="margin-top:14px">History</div><ul class="b-vhist" style="margin-bottom:14px">' + sf.rulesHistory.map((h, i) => "<li><b>Version " + h.version + "</b> · " + esc(h.at) + " · " + esc(h.text) + (i === 0 ? " " + B.link("Roll back", ctx.act("safety.rulesRollback", {})) : "") + "</li>").join("") + "</ul>", { raw: true });
    const det = ctx.detailed ? S.box("Active intents", B.row({ lead: B.ico(ctx, "route", true), t: "Forge: fix the outbox order", s: "Allowed: edit files in ~/code/cindro, run tests" }) + B.row({ lead: B.ico(ctx, "route", true), t: "Atlas: plan the offsite", s: "Allowed: read calendar, draft emails" })) : "";
    return S.page(ctx, rev + verdicts + house + det, { headTitle: "Safety reviewer", em: "a second opinion", lede: "Another brain checks risky steps against your House rules." });
  }

  // ------------------------------------------------------------------ Safety & record
  function security(ctx) {
    const s = ctx.state, sc = s.security;
    const stop = '<section class="b-card b-setcard-pad b-modehero' + (s.stop.active ? " b-stopped" : "") + '"><div class="b-kicker">STOP</div><p class="b-modebig">' + (s.stop.active ? "Everything is <em>stopped</em>" : "Ready to <em>stop everything</em>") + "</p>" +
      '<p class="b-small">' + (s.stop.active ? "Stopped " + esc(ctx.fmt.ago(s.stop.at)) + ". Bots wait until you resume." : "Hold the button for a second. Every bot stops at once, on every device.") + '</p><div class="b-acts">' + (s.stop.active ? B.btn("Resume", ctx.act("stop.resume", {}), { kind: "ink", sm: true, icon: "play" }) : B.stopBtn(ctx, true)) + "</div></section>";
    const sw = S.box("Off switches", sc.offSwitches.map((o) => { const b = ctx.sel.bot(o.bot); return b ? S.sw(b.name, o.on ? "Off: can't do anything until you switch it back" : "Working normally", o.on, ctx.act("security.offSwitch", { bot: o.bot }), { key: "os-" + o.bot, tag: o.on ? B.tag("Off", "red") : "" }) : ""; }).join("") + S.note(ctx, "fingerprint", "Turning an Off switch on is instant. Turning it off needs your " + (ctx.isAndroid ? "fingerprint." : "phone.")));
    const rp = S.box("Restore points", sc.restorePoints.map((r) => B.row({ key: "rp-" + r.id, lead: B.ico(ctx, "history", true), t: esc(r.label), s: "Settings, rules and bots as they were", r: B.btn("Restore", ctx.act("security.restore", { id: r.id }), { kind: "line", sm: true, icon: "undo" }) })).join(""), { right: B.btn("Take one now", ctx.act("security.restorePoint", {}), { kind: "soft", sm: true, icon: "plus" }) });
    const sites = S.box("Websites", '<div class="b-label" style="margin-top:8px">Allowed</div><div class="b-chips" style="margin:6px 0 10px">' + sc.sites.allowed.map((x) => '<span class="b-chip b-chip-x">' + esc(x) + B.ibtn("x", "Block " + x, ctx.act("security.block", { site: x }), "", 14) + "</span>").join("") + "</div>" +
      '<div class="b-label">Blocked</div><div class="b-chips" style="margin:6px 0 10px">' + (sc.sites.blocked.length ? sc.sites.blocked.map((x) => '<span class="b-chip b-chip-x b-chip-bad">' + esc(x) + B.ibtn("undo", "Unblock " + x, ctx.act("security.unblock", { site: x }), "", 14) + "</span>").join("") : '<span class="b-small">Nothing blocked</span>') + "</div>" +
      S.form(ctx, "security.block", {}, S.input("site", "Site to block", { placeholder: "example.com" }), "Block", { cls: "b-inline-form" }), { raw: true });
    const inc = S.box("Incidents", sc.incidents.length ? sc.incidents.map((i) => B.row({ key: "in-" + i.id, lead: B.ico(ctx, "alert", true), t: esc(i.title), s: esc(i.state) + " · " + esc(ctx.fmt.ago(i.at)) })).join("") : B.empty(ctx, "shield-check", "No incidents", "Nothing risky happened."));
    const q = String(B.view(ctx, "recQ", "")).toLowerCase();
    const rec = sc.record.filter((r) => !q || r.text.toLowerCase().includes(q));
    const v = sc.verified;
    const record = S.box("Activity record", '<div class="b-search b-setsearch" style="margin:8px 0">' + ctx.icon("search", 18) + '<label class="b-sr" for="bs-recq">Search the record</label><input id="bs-recq" type="search" placeholder="Search the record…" value="' + esc(B.view(ctx, "recQ", "")) + '" ' + ctx.input("ui.tab", { key: "recQ" }) + "></div>" +
      '<div class="b-rows">' + (rec.length ? rec.map((r, i) => B.row({ key: "rec-" + i, lead: '<time class="b-serif-i b-rectime">' + esc(ctx.fmt.time(r.at)) + "</time>", t: esc(r.text) })).join("") : B.empty(ctx, "search", "Nothing matches", "")) + "</div>" +
      '<p class="b-small" style="margin:10px 0">' + (v.state === "verifying" ? spin(ctx) + " Checking every entry…" : "All " + Number(v.entries).toLocaleString("en-US") + " entries check out · " + esc(ctx.fmt.ago(v.at))) + (sc.exported ? " · exported " + esc(ctx.fmt.ago(sc.exported)) : "") + "</p>" +
      '<div class="b-acts" style="padding-bottom:16px">' + B.btn("Verify", ctx.act("security.verify", {}), { kind: "soft", sm: true, icon: "shield-check", disabled: v.state === "verifying" }) + B.btn("Export", ctx.act("security.export", {}), { kind: "line", sm: true, icon: "download" }) + "</div>", { raw: true });
    return S.page(ctx, stop + sw + rp + sites + inc + record, { headTitle: "Safety", em: "and the record", lede: "Off switches, going back in time, and a record nobody can quietly change." });
  }

  // ------------------------------------------------------------------ Vault
  function vault(ctx) {
    const s = ctx.state, vt = s.vault, adding = s.ui.view.vaultAdding, rep = B.view(ctx, "vaultReplace", null);
    const secretForm = (act, arg, id, extra, submit) => '<form class="b-vault" ' + ctx.act(act, arg) + ">" + ctx.icon("lock", 16) + '<label class="b-sr" for="' + id + '">Secret</label><input id="' + id + '" name="secret" type="password" autocomplete="off" placeholder="Paste the secret">' + (extra || "") + B.btn(submit || "Save", "", { kind: "ink", sm: true, type: "submit" }) + "</form>";
    const items = vt.items.map((v) => '<div class="b-row" data-key="vk-' + esc(v.id) + '">' + B.ico(ctx, v.kind === "password" ? "key" : "lock", true) + '<div class="b-row-main"><div class="b-row-t">' + esc(v.name) + ' <span class="b-mono b-tail">…' + esc(v.tail) + "</span></div>" +
      '<div class="b-row-s">' + (v.usedBy.length ? "Used by " + esc(v.usedBy.map((b) => B.botName(ctx, b)).join(", ")) : "Not used by a bot") + (v.at ? " · saved " + esc(ctx.fmt.ago(v.at)) : "") + "</div>" +
      (rep === v.id ? secretForm("vault.replace", { id: v.id }, "vr-" + v.id, "", "Replace") + B.link("Cancel", B.tab("vaultReplace", null), true) : "") + "</div>" +
      '<div class="b-row-r">' + (rep === v.id ? "" : B.btn("Replace", B.tab("vaultReplace", v.id), { kind: "line", sm: true })) + B.ibtn("trash", "Remove " + v.name, ctx.act("vault.remove", { id: v.id }), "b-ibtn-soft", 16) + "</div></div>").join("");
    const add = adding ? '<div class="b-vaultadd">' + secretForm("vault.add", {}, "bs-vadd", '<label class="b-sr" for="bs-vname">Name</label><input id="bs-vname" name="name" class="b-vname" placeholder="Name it" maxlength="30">' + '<label class="b-sr" for="bs-vkind">Kind</label><select id="bs-vkind" name="kind" class="b-vkind"><option value="key">Key</option><option value="password">Password</option></select>') +
      '<p class="b-small">Goes straight to Cindro\'s vault. Nobody sees it again, not even you: only the last 3 characters.</p>' + B.link("Cancel", ctx.act("vault.adding", { on: false }), true) + "</div>" : '<div class="b-switch-row">' + B.btn("Add a secret", ctx.act("vault.adding", { on: true }), { kind: "ink", sm: true, icon: "plus" }) + "</div>";
    const signins = S.box("Sign-ins", s.signIns.map((si) => {
      if (si.status === "signing-in") return '<div class="b-row" data-key="si-' + esc(si.id) + '">' + B.ico(ctx, "user", true) + '<div class="b-row-main"><div class="b-row-t">' + esc(si.name) + " (" + esc(si.plan) + ')</div><div class="b-row-s">Enter this code in your browser · ' + esc(ctx.fmt.left(si.expiresAt)) + ' left</div><div class="b-codebig b-mono">' + esc(si.code) + "</div></div>" +
        '<div class="b-row-r">' + B.btn("Copy and open", ctx.copy(si.code), { kind: "ink", sm: true, icon: "copy" }) + B.btn("I've signed in", ctx.act("signin.done", { id: si.id }), { kind: "soft", sm: true }) + "</div></div>";
      return B.row({ key: "si-" + si.id, lead: B.ico(ctx, "user", true), t: esc(si.name) + " (" + esc(si.plan) + ")" + (si.status === "signed-in" ? statusTag("Signed in", "green") : statusTag("Signed out", "line")), s: esc(si.health || "Bots using it switched to their fallback"),
        r: si.status === "signed-in" ? B.btn("Sign in again", ctx.act("signin.again", { id: si.id }), { kind: "line", sm: true }) + B.btn("Sign out", ctx.act("signin.out", { id: si.id }), { kind: "ghost", sm: true }) : B.btn("Sign in", ctx.act("signin.again", { id: si.id }), { kind: "ink", sm: true }) });
    }).join(""));
    const focusPin = ctx.params && ctx.params.focus === "pin";
    const pin = S.box("Recovery PIN", vt.recoveryPin ? B.row({ lead: B.ico(ctx, "check-circle", true), t: "Recovery PIN is set", s: "Use it when your phone isn't around" + (vt.pinSetAt ? " · set " + esc(ctx.fmt.ago(vt.pinSetAt)) : "") }) :
      '<div class="b-switch-row' + (focusPin ? " b-flash" : "") + '">' + S.form(ctx, "vault.recoveryPin", {}, S.input("pin", "Recovery PIN", { placeholder: "6 digits", mode: "numeric", max: 6, type: "password", attrs: focusPin ? "autofocus" : "" }), "Set PIN", { cls: "b-inline-form b-grow" }) + "</div>" + S.note(ctx, "info", "Approves changes when no phone is paired. Six digits."));
    const sync = S.box("Sync", S.sw("Vaultwarden sync", vt.vaultwarden.on ? esc(vt.vaultwarden.state || "Synced") : "Keep a copy in your own Vaultwarden", vt.vaultwarden.on, ctx.act("vault.vaultwarden", {})));
    const prof = S.box("Bot browser profiles", vt.profiles.map((p) => B.row({ key: "bp-" + p.id, lead: B.disc(ctx, p.bot, 32, { noGlow: true }), t: esc(p.name), s: "Signed in to " + B.n(p.sites, "site") + (p.bot === "scout" ? " · shared with Pilot" : "") })).join(""));
    const move = S.box("Moving to another PC", B.row({ lead: B.ico(ctx, "package", true), t: "Recovery kit", s: vt.lastExport ? "Last saved " + esc(ctx.fmt.ago(vt.lastExport)) : "Never saved", r: B.btn("Export", ctx.act("vault.exportKit", {}), { kind: "ink", sm: true, icon: "download" }) + B.btn("Restore", ctx.act("vault.restoreKit", {}), { kind: "line", sm: true, icon: "upload" }) }));
    return S.page(ctx, S.box("Secrets", items + add, { count: vt.items.length }) + signins + pin + sync + prof + move, { headTitle: "Vault", em: "never shown", lede: "Keys, passwords and sign-ins. You only ever see the last 3 characters." });
  }

  // ------------------------------------------------------------------ Usage
  function usage(ctx) {
    const u = ctx.state.usage;
    const brains = S.box("Brains", u.brains.map((x) => {
      const tone = x.used >= 100 ? "red" : x.used >= 80 ? "amber" : "";
      return '<div class="b-usage" data-key="u-' + esc(x.id) + '"><div class="b-usage-h"><b>' + esc(x.name) + "</b>" + B.tag(x.source === "reported" ? "Reported" : "Estimated", "line") + (x.used >= 100 ? B.tag("Limit reached · using fallback", "red") : x.used >= 80 ? B.tag("Near the limit", "amber") : "") + "</div>" +
        '<div class="b-usage-n"><span class="b-serif b-usage-big">' + Math.min(100, x.used) + "%</span> of " + esc(x.of) + (x.resetsAt ? " · resets <i class=\"b-serif-i\">" + esc(ctx.fmt.in(x.resetsAt)) + "</i>" : "") + "</div>" + B.bar(Math.min(100, x.used), tone) + "</div>";
    }).join("") + (ctx.detailed ? '<div class="b-acts" style="padding:4px 0 16px">' + B.btn("Pretend ChatGPT gets busy", ctx.act("usage.nearLimit", {}), { kind: "line", sm: true }) + "</div>" : ""), { raw: true });
    const by = S.box("By bot", '<div class="b-hbars" style="padding:12px 0 16px">' + u.byBot.map((x) => '<div class="b-hbar"><span>' + esc(B.botName(ctx, x.bot)) + "</span>" + B.bar(x.share, "", true) + "<span>" + x.share + "%</span></div>").join("") + "</div>", { raw: true });
    const limits = S.box("Limits", S.ctl("Monthly budget", "$" + u.budget.spent.toFixed(2) + " spent this month", B.seg([["10", "$10"], ["20", "$20"], ["50", "$50"]], String(u.budget.monthly), (v) => ctx.act("usage.budget", { amount: v }), "Monthly budget")) +
      S.ctl("When a brain is busy", esc(u.fallback), B.seg([["ChatGPT → Claude → local llama3.1", "ChatGPT first"], ["Claude → ChatGPT → local llama3.1", "Claude first"], ["Local llama3.1 only", "Local only"]], u.fallback, (v) => ctx.act("usage.fallback", { text: v }), "Fallback order")) +
      S.ctl("Tasks at once", "More at once finishes sooner but uses limits faster", B.seg([["1 task at once", "1"], ["3 tasks at once", "3"], ["5 tasks at once", "5"]], u.capacity, (v) => ctx.act("usage.capacity", { value: v }), "Tasks at once")));
    const bk = u.backups;
    const backups = S.box("Backups", B.row({ lead: B.ico(ctx, "cloud", true), t: "Last backup " + esc(ctx.fmt.ago(bk.last)), s: "To " + esc(bk.where) + " · restore test: " + (bk.checking ? spin(ctx) + " checking…" : esc(bk.restoreTest)), r: B.btn("Check now", ctx.act("usage.backupCheck", {}), { kind: "line", sm: true, disabled: bk.checking }) }));
    return S.page(ctx, brains + by + limits + backups, { headTitle: "Usage", em: "and limits", lede: "How much the brains are used, and what happens at a limit." });
  }

  // ------------------------------------------------------------------ Updates & about
  function updates(ctx) {
    const s = ctx.state, u = s.settings.updates, core = s.core || {};
    const hide = ctx.hidden("updates-apply");
    const stateText = { "up-to-date": "Up to date", checking: "Checking…", "update-ready": "Update ready", updating: "Updating…", "restart-needed": "Restart to finish", restarting: "Restarting…" }[u.state] || u.state;
    let act = "";
    if (hide && ["update-ready", "restart-needed"].includes(u.state)) act = S.note(ctx, "desktop", "Updates install on the PC that runs Cindro Core.");
    else if (u.state === "update-ready") act = B.btn("Update now", ctx.act("update.now", {}), { kind: "ink", sm: true, icon: "download" });
    else if (u.state === "restart-needed") act = B.btn("Restart", ctx.act("update.restart", {}), { kind: "ink", sm: true, icon: "refresh" });
    else if (u.state === "up-to-date") act = B.btn("Check for updates", ctx.act("update.check", {}), { kind: "line", sm: true, icon: "refresh" });
    const ver = '<section class="b-card b-setcard-pad b-modehero"><div class="b-kicker">Version</div><p class="b-modebig">' + esc(stateText) + (u.state === "update-ready" && u.ready ? " <em>· " + esc(u.ready.app) + "</em>" : "") + "</p>" +
      '<p class="b-small">Cindro app ' + esc(u.app) + " · Core " + esc(u.core) + " · " + esc(u.channel) + " channel · checked " + esc(ctx.fmt.ago(u.lastCheck)) + "</p>" +
      (u.state === "updating" ? B.bar((u.progress || 0) * 100) : u.state === "checking" || u.state === "restarting" ? '<p class="b-small" role="status">' + spin(ctx) + " One moment…</p>" : "") +
      (u.state === "update-ready" && u.ready ? '<ul class="b-bul" style="margin:10px 0">' + u.ready.notes.map((n) => "<li>" + esc(n) + "</li>").join("") + "</ul>" : "") + '<div class="b-acts">' + act + "</div></section>";
    const strip = S.box("Status", '<dl class="b-kv b-setkv"><dt>Brain</dt><dd>' + esc(core.brain || "ChatGPT") + "</dd><dt>Tool connections</dt><dd>" + B.n(s.tools.filter((t) => t.on).length, "on") + "</dd><dt>Core</dt><dd>" + esc((core.name || "cindro-core") + " on " + (core.host || "WORK-PC")) + "</dd><dt>Connection</dt><dd>" + esc(ctx.sel.connection().text) + "</dd></dl>", { raw: true, cls: "b-setcard-pad" });
    const about = S.box("About this device", B.row({ lead: B.ico(ctx, ctx.isAndroid ? "phone" : "desktop", true), t: ctx.isAndroid ? "Pixel 8 · paired phone" : "WORK-PC · Cindro Core runs here", s: "Why some settings only show on the PC", r: B.btn("About", ctx.overlay("about-device"), { kind: "line", sm: true, icon: "info" }) }));
    const t = u.selfTest;
    const diag = S.box("Diagnostics", B.row({ lead: B.ico(ctx, "pulse", true), t: "Self-test", s: !t ? "Checks the brain, tools, devices and the record" : t.state === "running" ? spin(ctx) + " " + t.done + " of " + t.total + " checks…" : esc(t.text), r: B.btn("Run", ctx.act("selftest.run", {}), { kind: "line", sm: true, disabled: t && t.state === "running" }) }) +
      B.row({ lead: B.ico(ctx, "copy", true), t: "Copy diagnostics", s: "Versions and status, no secrets", r: B.btn("Copy", ctx.copy("Cindro " + u.app + " / Core " + u.core + " / " + ctx.sel.connection().text) + " " + ctx.act("diag.copy", {}), { kind: "line", sm: true }) }) +
      B.row({ lead: B.ico(ctx, "camera", true), t: "Screenshot for support", s: "Saved to Downloads", r: B.btn("Take", ctx.act("diag.screenshot", {}), { kind: "line", sm: true }) }) +
      (ctx.detailed ? '<div style="padding:4px 0 14px">' + B.term(["ui: settings opened", "ws: connected (" + (s.conn.latency || 12) + " ms)", "core: " + (core.version || u.core) + " ok", "tools: " + s.tools.length + " loaded"], false, false, "uilog") + "</div>" : ""));
    return S.page(ctx, ver + strip + about + diag, { headTitle: "Updates", em: "and about", lede: "Cindro keeps itself up to date. You choose when to restart." });
  }

  Sim.extendLook("b", {
    screens: {
      "set-accounts": accounts, "set-tools": tools, "set-devices": devices, "set-this-device": thisDevice, "set-folders": folders, "set-phone-calls": phoneCalls, "set-remote-machines": remote,
      "set-permissions": permissions, "set-safety": safety, "set-security": security, "set-vault": vault, "set-usage": usage, "set-updates": updates,
    },
  });
})();
