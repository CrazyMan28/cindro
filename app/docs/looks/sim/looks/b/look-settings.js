// Look B · Paper — Settings, part 1: the settings shell (left index on Windows, stacked on the phone)
// and the You, Modes, Voice, Bots, Brains, Memory, Skills, Routines and Chief of staff screens.
(function () {
  "use strict";
  const Sim = window.Sim, B = Sim.B, esc = Sim.esc;
  const S = (B.S = {});

  // ------------------------------------------------------------------ shell
  S.META = {
    "set-you": ["You", "user"], "set-modes": ["Modes", "moon"], "set-voice": ["Voice", "mic"],
    "set-bots": ["Bots", "users"], "set-bot-brains": ["Brains", "brain"], "set-memory": ["Memory", "memory"], "set-skills": ["Skills", "wand"], "set-routines": ["Routines", "clock"], "set-chief": ["Chief of staff", "sparkle"],
    "set-accounts": ["Accounts", "mail"], "set-tools": ["Tools & add-ons", "puzzle"], "set-devices": ["Devices", "laptop"], "set-this-device": ["This device", "desktop"], "set-folders": ["Folders", "folder"], "set-phone-calls": ["Phone calls", "call"], "set-remote-machines": ["Remote machines", "server"],
    "set-permissions": ["Permissions", "shield"], "set-safety": ["Safety reviewer", "shield-check"], "set-security": ["Safety & record", "lock"],
    "set-vault": ["Vault", "key"], "set-usage": ["Usage", "chart"], "set-updates": ["Updates & about", "refresh"],
  };
  const GROUP_NOTE = { You: "Look, modes, voice", Bots: "Team, brains, memory", Connections: "Accounts, devices, calls", Permissions: "What bots may do", Vault: "Keys and sign-ins", "Usage & updates": "Limits, version" };
  S.groups = (ctx) => Object.keys(ctx.settingsSections).map((g) => ({ name: g, ids: ctx.settingsSections[g] }));
  S.groupOf = (ctx, id) => S.groups(ctx).find((g) => g.ids.includes(id));
  function setnav(ctx) {
    return '<nav class="b-setnav" aria-label="Settings">' + S.groups(ctx).map((g) => "<h3>" + esc(g.name) + "</h3>" + g.ids.map((id) => {
      const m = S.META[id] || [id, "dot"];
      return '<a href="#' + esc(id) + '" ' + ctx.go(id) + (ctx.screen === id ? ' aria-current="page"' : "") + ">" + ctx.icon(id === "set-this-device" && ctx.isAndroid ? "phone" : m[1], 17) + esc(m[0]) + "</a>";
    }).join("")).join("") + "</nav>";
  }
  S.index = (ctx) => '<nav class="b-sec-index" aria-label="Settings sections">' + S.groups(ctx).map((g) =>
    '<a href="#' + esc(g.ids[0]) + '" ' + ctx.go(g.ids[0]) + (g.ids.includes(ctx.screen) ? ' aria-current="page"' : "") + "><b>" + esc(g.name) + "</b><span>" + esc(GROUP_NOTE[g.name] || "") + "</span></a>").join("") + "</nav>";
  function siblings(ctx) {
    const g = S.groupOf(ctx, ctx.screen); if (!g || g.ids.length < 2) return "";
    return '<div class="b-scrollx b-setsibs" role="group" aria-label="' + esc(g.name) + ' settings">' + g.ids.map((id) =>
      '<a href="#' + esc(id) + '" class="b-chip" ' + ctx.go(id) + (id === ctx.screen ? ' aria-current="page"' : "") + ">" + esc(S.META[id][0]) + "</a>").join("") + "</div>";
  }
  // S.page(ctx, inner, {title, em, lede, right, index})
  S.page = function (ctx, inner, o) {
    o = o || {};
    const title = o.title || (S.META[ctx.screen] || ["Settings"])[0];
    const stale = B.stale(ctx);
    if (ctx.isAndroid || ctx.compact) {
      return B.page(ctx, B.ptop(ctx, title, { right: o.right || "" }) + (o.index ? S.index(ctx) : siblings(ctx)) + (o.lede ? '<p class="b-lede b-setlede">' + o.lede + "</p>" : "") + (stale ? '<p style="margin:0 0 12px">' + stale + "</p>" : "") + inner, "b-setpage");
    }
    return '<div class="b-set"' + B.featAttr(ctx) + ">" + setnav(ctx) + '<div class="b-setbody"><div class="b-page">' +
      B.head(o.headTitle || title, o.em || "", (o.lede || "") + (stale ? " " + stale : ""), o.right || "") + inner + "</div></div></div>";
  };
  // a card with a small heading
  S.box = (title, inner, o) => {
    o = o || {};
    return '<section class="b-card b-setcard' + (o.cls ? " " + o.cls : "") + '"' + (o.key ? ' data-key="' + esc(o.key) + '"' : "") + (o.feature || "") + ">" +
      (title ? '<div class="b-sec-head">' + B.kicker(title, o.count) + (o.right || "") + "</div>" : "") + (o.raw ? inner : '<div class="b-rows">' + inner + "</div>") + "</section>";
  };
  S.sw = (t, sub, on, attrs, o) => '<div class="b-switch-row"' + (o && o.key ? ' data-key="' + esc(o.key) + '"' : "") + '><div class="b-row-main"><div class="b-row-t">' + esc(t) + (o && o.tag ? " " + o.tag : "") + "</div>" + (sub ? '<div class="b-row-s">' + sub + "</div>" : "") + "</div>" + ((o && o.ctl) || B.switch(on, attrs, t)) + "</div>";
  S.ctl = (t, sub, ctl, o) => '<div class="b-switch-row b-ctlrow"' + (o && o.key ? ' data-key="' + esc(o.key) + '"' : "") + '><div class="b-row-main"><div class="b-row-t">' + esc(t) + "</div>" + (sub ? '<div class="b-row-s">' + sub + "</div>" : "") + '</div><div class="b-row-r">' + ctl + "</div></div>";
  S.form = (ctx, act, arg, fields, submit, o) => '<form class="b-setform' + (o && o.cls ? " " + o.cls : "") + '" ' + ctx.act(act, arg || {}) + ">" + fields + B.btn(submit || "Add", "", { kind: (o && o.kind) || "ink", sm: true, type: "submit" }) + "</form>";
  let fid = 0;
  S.input = (name, label, o) => { o = o || {}; const id = "bs-" + (o.id || name + "-" + (++fid % 1000)); return '<label class="b-sr" for="' + id + '">' + esc(label) + '</label><input class="b-input" id="' + id + '" name="' + esc(name) + '" placeholder="' + esc(o.placeholder || label) + '"' + (o.value != null ? ' value="' + esc(o.value) + '"' : "") + (o.type ? ' type="' + o.type + '"' : "") + (o.mode ? ' inputmode="' + o.mode + '"' : "") + (o.max ? ' maxlength="' + o.max + '"' : "") + ' autocomplete="off"' + (o.attrs ? " " + o.attrs : "") + ">"; };
  S.select = (name, label, opts, cur, attrs, idk) => { const id = "bs-" + (idk || name); return '<label class="b-sr" for="' + id + '">' + esc(label) + '</label><select class="b-select" id="' + id + '" name="' + esc(name) + '" ' + (attrs || "") + ">" + opts.map((o) => { const v = Array.isArray(o) ? o[0] : o, l = Array.isArray(o) ? o[1] : o; return '<option value="' + esc(v) + '"' + (String(v) === String(cur) ? " selected" : "") + ">" + esc(l) + "</option>"; }).join("") + "</select>"; };
  S.botOpts = (ctx, withShared) => (withShared ? [["shared", "Every bot"]] : []).concat(ctx.sel.bots().map((b) => [b.id, b.name]));
  S.askset = (ctx, text) => '<form class="b-askset" ' + ctx.act("settings.askCindro", {}) + ">" + B.disc(ctx, "cindro", 34, { noGlow: true }) + '<label class="b-sr" for="bs-ask-' + esc(ctx.screen) + '">Ask Cindro to change this</label><input class="b-input b-grow" id="bs-ask-' + esc(ctx.screen) + '" name="text" placeholder="' + esc(text || "Or just ask Cindro to change it…") + '">' + B.btn("Ask", "", { kind: "ink", sm: true, type: "submit" }) + "</form>";
  S.note = (ctx, icon, text) => '<p class="b-setnote">' + ctx.icon(icon, 15) + "<span>" + text + "</span></p>";
  S.os = (ctx) => (ctx.isAndroid ? "Android" : "Windows");

  // ------------------------------------------------------------------ You
  function you(ctx) {
    const s = ctx.state, st = s.settings;
    const set = (k) => (v) => ctx.act("settings.set", { key: k, value: v });
    const accents = [["", "Ink"]].concat(ctx.sel.bots().filter((b) => !b.executive).map((b) => [b.color, b.name]));
    const acc = B.view(ctx, "accent", "");
    const look = S.box("Look",
      S.ctl("Theme", "Light paper, dark paper, or follow " + S.os(ctx), B.seg([["system", "Follow " + S.os(ctx)], ["light", "Light"], ["dark", "Dark"]], st.theme, set("theme"), "Theme")) +
      S.ctl("Text size", "Makes every screen a bit bigger", B.seg([["normal", "Normal"], ["large", "Large"]], B.view(ctx, "textSize", "normal"), (v) => B.tab("textSize", v), "Text size")) +
      S.ctl("Accent", "The colour of focus rings, from your bots", '<div class="b-swatches" role="group" aria-label="Accent">' + accents.map((a) => '<button type="button" class="b-swatch" style="--c:' + esc(a[0] || "var(--p-ink)") + '" aria-label="' + esc(a[1]) + '" aria-pressed="' + (a[0] === acc) + '" ' + B.tab("accent", a[0]) + "></button>").join("") + "</div>"));
    const over = [["home", "Home"], ["bots", "Bots"], ["stage-code", "Stage"]];
    const level = S.box("How much to show",
      S.ctl("Simple or Detailed", "Detailed adds logs, extra rows and the fine print", B.seg([["simple", "Simple"], ["detailed", "Detailed"]], st.level, (v) => ctx.act("ui.level", { level: v }), "Level")) +
      (ctx.detailed ? over.map((o) => S.ctl(o[1] + " screen", "Overrides the setting above for this screen", B.seg([["default", "Same"], ["simple", "Simple"], ["detailed", "Detailed"]], B.view(ctx, "lvl-" + o[0], "default"), (v) => B.tab("lvl-" + o[0], v), o[1] + " level"))).join("") : ""));
    const motion = S.box("Motion and start-up",
      S.ctl("Motion", "Faces, rings and page turns", B.seg([["system", "Follow " + S.os(ctx)], ["on", "Reduce"], ["off", "Full"]], st.reducedMotion, set("reducedMotion"), "Motion")) +
      S.sw("Wake up at start", "Cindro's face wakes and says hello when you open it", st.wake, ctx.act("settings.toggle", { key: "wake" })) +
      (ctx.isWindows ? S.sw("Start with Windows", "Opens quietly in the tray when you sign in", st.startWithWindows, ctx.act("settings.toggle", { key: "startWithWindows" })) : ""));
    const notes = S.box("Notifications",
      S.sw("Notifications", "Synced to all your devices" + (st.notifications ? "" : " · only Urgent still gets through"), st.notifications, ctx.act("settings.toggle", { key: "notifications" })) +
      S.sw("Sounds", "A soft click when a bot needs you", st.sounds, ctx.act("settings.toggle", { key: "sounds" })) +
      S.sw("Summary on Home", "The serif line at the top of Home", st.homeSummary, ctx.act("settings.toggle", { key: "homeSummary" })) +
      (ctx.detailed ? '<div class="b-switch-row"><div class="b-row-main"><div class="b-row-s">See what happens when a change can\'t be saved.</div></div>' + B.btn("Try a failed save", ctx.act("settings.saveFail", { key: "notifications" }), { kind: "line", sm: true }) + "</div>" : ""));
    const name = B.view(ctx, "userName", s.user.name);
    const editing = B.view(ctx, "editName", false);
    const me = S.box("About you",
      (editing ? '<div class="b-switch-row">' + S.form(ctx, "ui.tab", { key: "userName" }, S.input("value", "Your name", { value: name, max: 40 }), "Save", { cls: "b-grow" }) + B.link("Done", B.tab("editName", false), true) + "</div>"
        : S.ctl("Your name", "Bots call you this", '<span class="b-strong">' + esc(name) + "</span>" + B.link("Change", B.tab("editName", true)))) +
      S.ctl("Time zone", "Routines and quiet hours use it", '<span class="b-strong">Central time (Chicago)</span>') +
      S.ctl("Language", "", '<span class="b-strong">' + esc(st.language) + "</span>"));
    return S.page(ctx, look + level + motion + notes + me + S.askset(ctx, "Or ask: “make it darker after 8 pm”"), { title: ctx.isAndroid || ctx.compact ? "Settings" : "You", headTitle: "Settings,", em: "your way", lede: "Everything here also works by asking Cindro.", index: true });
  }

  // ------------------------------------------------------------------ Modes
  function modes(ctx) {
    const m = ctx.state.modes, cur = ctx.sel.mode();
    const mins = +B.view(ctx, "modeMins", 60);
    const now = '<section class="b-card b-setcard-pad b-modehero">' +
      '<div class="b-kicker">Right now</div><p class="b-modebig">' + (cur.name === "Free" ? "No mode, <em>free</em>" : esc(cur.name) + (cur.until ? " <em>until " + esc(ctx.fmt.time(cur.until)) + "</em>" : "")) + "</p>" +
      '<p class="b-small">' + esc(cur.reason || "") + (cur.next ? " · then " + esc(cur.next) : "") + "</p>" +
      '<div class="b-acts">' + (cur.override ? B.tag("You switched it", "amber", "hand") + B.btn("Back to my schedule", ctx.act("mode.clearOverride"), { kind: "ink", sm: true }) : "") + (cur.name !== "Free" ? B.btn("End it now", ctx.act("mode.end"), { kind: "soft", sm: true }) : "") + "</div></section>";
    const sw = S.box("Switch now",
      S.ctl("For how long", "", B.seg([[30, "30 min"], [60, "1 h"], [120, "2 h"]], mins, (v) => B.tab("modeMins", v), "For how long")) +
      '<div class="b-chips" style="padding:10px 0 14px">' + m.list.map((x) => B.chip(x.name + " for " + (mins < 60 ? mins + " min" : mins / 60 + " h"), ctx.act("mode.switch", { id: x.id, minutes: mins }), cur.name === x.name)).join("") + "</div>", { raw: true });
    const editId = B.view(ctx, "modeEdit", null);
    const list = m.list.map((x) => {
      const on = cur.name === x.name;
      return '<div class="b-moderow" data-key="mode-' + esc(x.id) + '"><div class="b-row-main"><div class="b-row-t"><span class="b-serif b-modename">' + esc(x.name) + "</span>" + (on ? B.tag("On now", "green") : "") + '</div><div class="b-row-s">' + ctx.icon("clock", 13) + " " + esc(x.when) + "</div>" +
        '<ul class="b-bul">' + x.rules.map((r) => "<li>" + esc(r) + "</li>").join("") + "</ul>" +
        (editId === x.id ? '<div class="b-modeedit">' + S.form(ctx, "mode.edit", { id: x.id }, S.input("when", "When it starts", { value: x.when, attrs: "data-keep", id: "mw-" + x.id }) + S.input("rule", "Add a rule", { placeholder: "Add a rule, like “No calls”", id: "mr-" + x.id }), "Save") + B.link("Done", B.tab("modeEdit", null), true) + "</div>" : "") +
        '</div><div class="b-row-r">' + (editId === x.id ? "" : B.btn("Edit", B.tab("modeEdit", x.id), { kind: "line", sm: true, icon: "edit" })) + "</div></div>";
    }).join("");
    const add = S.box("Add a mode", S.form(ctx, "mode.add", {}, S.input("name", "Name", { placeholder: "Name, like Gym" }) + S.input("when", "When", { placeholder: "When, like Mon and Thu 6 pm" }), "Add mode", { cls: "b-setform-2" }), { raw: true });
    const sig = S.box("Phone signals", S.sw("Use phone signals", "Driving and Do Not Disturb on your Pixel switch modes for you", m.phoneSignals, ctx.act("mode.phoneSignals", {})));
    return S.page(ctx, now + sw + S.box("Your modes", list, { count: m.list.length }) + add + sig + S.askset(ctx, "Or ask: “Sleep mode should start at 10:30”"), { headTitle: "Modes", em: "change how bots behave", lede: "Who may interrupt, quiet hours, and which bots pause." });
  }

  // ------------------------------------------------------------------ Voice
  function voice(ctx) {
    const s = ctx.state, v = s.voice, now = ctx.now;
    const def = B.view(ctx, "voiceDefault", v.default);
    const play = String(B.view(ctx, "voicePlay", "")).split("@");
    const playing = (id) => play[0] === id && now - (+play[1] || 0) < 3500;
    const cloneAt = +B.view(ctx, "cloneAt", 0), cloneDone = B.view(ctx, "cloneDone", false);
    const t = cloneAt ? (now - cloneAt) / 1000 : -1;
    const lib = v.library.concat(cloneDone || (cloneAt && t >= 26) ? [{ id: "v-new", name: "Sam's voice 2", tone: "you", kind: "clone" }] : []).filter((x) => !B.view(ctx, "voiceGone-" + x.id, false));
    const nameOf = (x) => B.view(ctx, "voiceName-" + x.id, x.name);
    const ren = B.view(ctx, "voiceRen", null);
    const wave = (on) => '<span class="b-wave b-wave-sm' + (on ? "" : " still") + '" aria-hidden="true">' + [0, 1, 2, 3, 4].map((k) => '<i style="--k:' + k + '"></i>').join("") + "</span>";
    const rows = lib.map((x) => {
      const isDef = nameOf(x) === def || x.name === def;
      return '<div class="b-row" data-key="voice-' + esc(x.id) + '">' + B.ico(ctx, x.kind === "clone" ? "user" : "volume", true) + '<div class="b-row-main">' +
        (ren === x.id ? S.form(ctx, "ui.tab", { key: "voiceName-" + x.id }, S.input("value", "New name", { value: nameOf(x), max: 30, id: "vr-" + x.id }), "Save", { cls: "b-inline-form" }) :
          '<div class="b-row-t">' + esc(nameOf(x)) + (isDef ? B.tag("Default", "green") : "") + "</div>" + '<div class="b-row-s">' + esc(x.kind === "clone" ? "Your clone" : x.tone) + (x.kind === "clone" ? " · only you can use it" : "") + "</div>") +
        '</div><div class="b-row-r">' + (playing(x.id) ? wave(true) : "") + B.btn(playing(x.id) ? "Playing" : "Preview", B.tab("voicePlay", x.id + "@" + now), { kind: "line", sm: true, icon: "play" }) +
        (isDef ? "" : B.btn("Make default", B.tab("voiceDefault", nameOf(x)), { kind: "soft", sm: true })) +
        (x.kind === "clone" ? (ren === x.id ? B.link("Done", B.tab("voiceRen", null), true) : B.ibtn("edit", "Rename " + nameOf(x), B.tab("voiceRen", x.id), "b-ibtn-soft", 16) + B.ibtn("trash", "Delete " + nameOf(x), B.tab("voiceGone-" + x.id, true), "b-ibtn-soft", 16)) : "") + "</div></div>";
    }).join("");
    // record a clone: 20 s reading, 6 s processing, then done (derived from the clock)
    let rec;
    if (s.sim.noMic) rec = B.err(ctx, "No microphone found. Plug one in, or pick a recording instead.", B.btn("Try the mic again", ctx.act("voice.noMic", { on: false }), { kind: "ink", sm: true }) + B.btn("Pick a file", B.tab("cloneAt", now - 20000), { kind: "soft", sm: true, icon: "folder" }));
    else if (cloneAt && t < 20) {
      const lvl = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((k) => '<i style="height:' + (6 + Math.abs(Math.sin(now / 300 + k)) * 20).toFixed(0) + 'px"></i>').join("");
      rec = '<div class="b-clone"><div class="b-kicker">Recording · ' + esc(ctx.fmt.dur(20 - t)) + " left</div>" + B.bar(t / 20 * 100, "", true) +
        '<p class="b-quote">“The quick brown fox jumps over the lazy dog. I’d like a table for two at seven, please. Cindro, what’s on my calendar tomorrow?”</p>' +
        '<div class="b-meter" role="img" aria-label="Microphone level">' + lvl + "</div>" +
        '<div class="b-acts">' + B.btn("Stop early", B.tab("cloneAt", now - 20000), { kind: "ink", sm: true, icon: "stop" }) + B.btn("Cancel", B.tab("cloneAt", 0), { kind: "ghost", sm: true }) + "</div></div>";
    } else if (cloneAt && t < 26) rec = '<div class="b-clone"><div class="b-kicker">Making your voice</div>' + B.bar((t - 20) / 6 * 100, "", true) + '<p class="b-small">This takes a few seconds. It stays on your Core.</p></div>';
    else if (cloneAt) rec = B.proof(ctx, "Your new voice is ready: “Sam's voice 2”.") + '<div class="b-acts" style="margin-top:10px">' + B.btn("Record another", B.tab("cloneAt", now), { kind: "soft", sm: true, icon: "mic" }) + "</div>";
    else rec = '<p class="b-small">Read a short passage for about 20 seconds. Your clone stays on your Core and only you can use it.</p><div class="b-acts" style="margin-top:10px">' + B.btn("Record a clone", B.tab("cloneAt", now), { kind: "ink", sm: true, icon: "mic" }) + B.btn("Pick a file", B.tab("cloneAt", now - 20000), { kind: "soft", sm: true, icon: "folder" }) + (ctx.detailed ? B.btn("Pretend no mic", ctx.act("voice.noMic", { on: true }), { kind: "ghost", sm: true }) : "") + "</div>";
    const names = lib.map((x) => nameOf(x));
    const per = ctx.sel.bots().map((b) => S.ctl(b.name, "", '<span class="b-inline">' + B.disc(ctx, b, 28, { noGlow: true }) + S.select("value", b.name + "'s voice", names, B.view(ctx, "botVoice-" + b.id, b.voice), ctx.input("ui.tab", { key: "botVoice-" + b.id }), "bv-" + b.id) + "</span>", { key: "bv-" + b.id })).join("");
    const calls = v.callVoices.map((c, i) => S.ctl(c.line, "Voice and speed on calls", S.select("value", "Call voice", names, B.view(ctx, "callVoice-" + i, c.voice), ctx.input("ui.tab", { key: "callVoice-" + i }), "cv-" + i) +
      B.seg([["0.9", "Slower"], ["1", "Normal"], ["1.2", "Faster"]], String(B.view(ctx, "callSpeed-" + i, c.speed)), (x) => B.tab("callSpeed-" + i, x), "Speed"), { key: "cv-" + i })).join("");
    const out = S.box("Speaking",
      S.sw("Speak replies", "Read answers out loud when you talk to Cindro", B.view(ctx, "speakReplies", true), B.tab("speakReplies", !B.view(ctx, "speakReplies", true))) +
      S.ctl("How chatty", "", B.seg([["Short", "Short"], ["Balanced", "Balanced"], ["Chatty", "Chatty"]], B.view(ctx, "chatty", v.chattiness), (x) => B.tab("chatty", x), "How chatty")) +
      S.ctl("Plays on", "", '<span class="b-strong b-ellip">' + esc(v.output) + "</span>" + B.link("Change", ctx.act("voice.output", {}))) +
      (ctx.isAndroid ? S.sw("“Hey Cindro”", "Listens for the wake word while the screen is on", v.wakeWord, ctx.act("voice.wakeWord", {})) : ""));
    return S.page(ctx, S.box("Voice library", rows, { count: lib.length }) + S.box("Record a clone", rec, { raw: true, cls: "b-setcard-pad" }) + out + S.box("Each bot's voice", per) + S.box("Call voices", calls) + S.askset(ctx), { headTitle: "Voices", em: "for every bot", lede: "Default is " + esc(def) + ". Bots can sound different from each other." });
  }

  // ------------------------------------------------------------------ Bots
  const STAGE_WORD = { Watch: "Watch only", Assist: "Supervised", Trusted: "Trusted" };
  S.stageWord = (st) => STAGE_WORD[st] || st;
  function bots(ctx) {
    const s = ctx.state, perm = s.permissions;
    const live = ctx.sel.bots(), arch = s.bots.filter((b) => b.archived);
    const rows = live.map((b) => {
      const i = ["Watch", "Assist", "Trusted"].indexOf(b.stage);
      const stageCtl = b.executive ? B.tag("Always Trusted", "line") : B.secure(ctx, "stage:" + b.id, '<span class="b-stagectl">' +
        B.ibtn("chevron-down", "Lower " + b.name + "'s stage", ctx.act("bot.stage", { bot: b.id, dir: "down" }), "b-ibtn-soft", 16) + '<span class="b-stageword">' + esc(S.stageWord(b.stage)) + "</span>" +
        B.ibtn("chevron-up", "Raise " + b.name + "'s stage", ctx.act("bot.stage", { bot: b.id, dir: "up" }) + (i >= 2 ? " disabled" : ""), "b-ibtn-soft", 16) + "</span>");
      return '<div class="b-row" data-key="sb-' + esc(b.id) + '">' + B.disc(ctx, b, 42) + '<div class="b-row-main"><div class="b-row-t">' + esc(b.name) + "</div>" +
        '<div class="b-row-s">' + esc(b.role || "") + " · Permissions: " + esc(b.mode || perm.mode) + "</div></div>" +
        '<div class="b-row-r">' + stageCtl + B.btn("Open", ctx.go("bot-panel", { bot: b.id }), { kind: "line", sm: true }) + (b.executive ? "" : B.ibtn("box", "Archive " + b.name, ctx.act("bot.archive", { bot: b.id }), "b-ibtn-soft", 16)) + "</div></div>";
    }).join("");
    const how = S.box("How bots work", S.ctl("Team style", B.view(ctx, "teamStyle", "talker") === "talker" ? "Each bot chats with you and hands long work to helpers, so it never goes quiet" : "One bot does one thing at a time, start to finish", B.seg([["talker", "Talker + helpers"], ["classic", "Classic"]], B.view(ctx, "teamStyle", "talker"), (v) => B.tab("teamStyle", v), "Team style")));
    const opts = live.map((b) => [b.id, b.name]);
    const links = S.box("Teammates", ctx.state.settings.bots.links.map((l, i) => '<div class="b-row" data-key="ln-' + i + '">' + B.disc(ctx, l.a, 30, { noGlow: true }) + ctx.icon("arrow-right", 16) + B.disc(ctx, l.b, 30, { noGlow: true }) + '<div class="b-row-main"><div class="b-row-t">' + esc(l.text) + "</div></div></div>").join("") +
      '<div class="b-switch-row">' + S.form(ctx, "bot.link", {}, S.select("a", "This bot", opts, "atlas", "", "lk-a") + '<span class="b-small">can ask</span>' + S.select("b", "That bot", opts, "echo", "", "lk-b"), "Link", { cls: "b-setform-2 b-grow" }) + "</div>");
    const st = ctx.state.settings.bots;
    const det = ctx.detailed ? S.box("Behind the scenes",
      st.threads.map((t, i) => B.row({ key: "th-" + i, lead: B.ico(ctx, "message", true), t: "Bot-to-bot thread", s: esc(t.text) })).join("") +
      st.holds.map((h) => B.row({ key: h.id, lead: B.ico(ctx, "lock", true), t: esc(B.botName(ctx, h.bot)) + " holds " + esc(h.what), s: "Others wait until it lets go", r: B.btn("Release", ctx.act("bot.release", { id: h.id }), { kind: "line", sm: true }) })).join("") +
      (st.holds.length ? "" : B.row({ lead: B.ico(ctx, "unlock", true), t: "Nothing is held", s: "No bot is keeping a desktop or file to itself" })) +
      B.row({ lead: B.ico(ctx, "history", true), t: "Older custom agents", s: "None. Bots you made before teams would show here." })) : "";
    const archived = arch.length ? S.box("Archived", arch.map((b) => B.row({ key: "ar-" + b.id, lead: B.disc(ctx, b, 36, { noGlow: true }), t: esc(b.name), s: "Chat, memory and files are kept", r: B.btn("Restore", ctx.act("bot.restore", { bot: b.id }), { kind: "soft", sm: true, icon: "undo" }) })).join(""), { count: arch.length }) : "";
    return S.page(ctx, S.box("Your team", rows, { count: live.length, right: B.btn("Hire a bot", ctx.overlay("hire-sheet"), { kind: "ink", sm: true, icon: "plus" }) }) +
      S.note(ctx, "fingerprint", "Raising a stage needs your " + (ctx.isAndroid ? "fingerprint" : "phone") + ". Lowering one never does.") + how + links + det + archived, { headTitle: "Your team", em: "and their stages", lede: "Watch only, Supervised or Trusted. Stages decide how much each bot may do alone." });
  }

  // ------------------------------------------------------------------ Brains
  const BRAINS = {
    chat: [["ChatGPT · GPT-5", "Can see images · Long context"], ["ChatGPT · GPT-5 mini", "Fast · Can see images"], ["Claude · Sonnet", "Long context · Careful writer"], ["Claude · Opus", "Deep thinking · Slower"], ["Local · llama3.1", "Runs on this PC · Private"]],
    work: [["Codex · GPT-5", "Writes and runs code"], ["Claude Code · on thinkpad", "Codes on your laptop"], ["ChatGPT · computer use", "Uses its own desktop"], ["ChatGPT · GPT-5 mini", "Quick small jobs"]],
    phone: [["Mistral · Small", "Fast answers on calls"], ["Mistral · Small (phone)", "Runs on your phone"], ["ChatGPT · Realtime", "Most natural voice · Costs more"]],
  };
  function brains(ctx) {
    const list = ctx.sel.bots();
    const id = B.view(ctx, "brainBot", list[0].id), b = ctx.sel.bot(id) || list[0];
    const slot = B.view(ctx, "brainSlot", "chat");
    const cur = b.brain[slot];
    const opts = BRAINS[slot].some((o) => o[0] === cur) ? BRAINS[slot] : [[cur, "Current"]].concat(BRAINS[slot]);
    const pick = '<div class="b-scrollx b-chips" role="group" aria-label="Pick a bot">' + list.map((x) => '<button type="button" class="b-chip b-chip-face" aria-pressed="' + (x.id === b.id) + '" ' + B.tab("brainBot", x.id) + ">" + B.disc(ctx, x, 24, { noGlow: true }) + esc(x.name) + "</button>").join("") + "</div>";
    const tiles = '<div class="b-tiles b-braintiles">' + opts.map((o) => '<button type="button" class="b-tile" aria-pressed="' + (o[0] === cur) + '" ' + ctx.act("bot.brain", { bot: b.id, slot, value: o[0] }) + "><b>" + esc(o[0].split(" · ")[0]) + "</b><span class=\"b-strong\">" + esc(o[0].split(" · ").slice(1).join(" · ") || "Default") + "</span><span>" + esc(o[1]) + "</span></button>").join("") + "</div>";
    const t = b.brainTest;
    const test = !t ? '<p class="b-small">Asks a tiny question and times the answer.</p>' : t.state === "testing" ? '<p class="b-small" role="status">' + ctx.icon("spinner", 14, { cls: "b-spin" }) + " Testing…</p>" :
      t.state === "ok" ? B.proof(ctx, t.text + " · Answered in 1.2 s") : B.err(ctx, t.text, t.fix ? B.btn(t.fix, ctx.act(t.act, t.arg || {}), { kind: "ink", sm: true }) : "");
    const fall = ["None"].concat(BRAINS.chat.map((o) => o[0]));
    const body = S.box(null, '<div class="b-brainhead">' + B.disc(ctx, b, 48) + '<div class="b-grow"><div class="b-h2">' + esc(b.name) + "</div>" + '<div class="b-small">' + esc(b.role || "") + "</div></div>" +
      B.btn("Use default", ctx.act("bot.brainDefault", { bot: b.id }), { kind: "line", sm: true }) + "</div>" +
      B.utabs(ctx, "brainSlot", [["chat", "Chat"], ["work", "Work"], ["phone", "Phone"]], slot, "Brain for") +
      '<p class="b-small" style="margin:12px 0">' + esc({ chat: "Used when " + b.name + " chats with you.", work: "Used for long jobs: code, files, the computer.", phone: "Used on phone calls. Needs to be fast." }[slot]) + "</p>" + tiles +
      '<div class="b-rows" style="margin-top:8px">' +
      S.ctl("Effort", "More effort thinks longer and costs more", B.seg([["Low", "Low"], ["Medium", "Medium"], ["High", "High"]], b.effort || "Medium", (v) => ctx.act("bot.brainEffort", { bot: b.id, value: v }), "Effort")) +
      S.ctl("If it's busy", "Use this brain when the main one hits a limit", S.select("value", "Fallback brain", fall, b.fallback || "None", ctx.input("bot.brainFallback", { bot: b.id }), "fb-" + b.id)) +
      '<div class="b-switch-row"><div class="b-row-main"><div class="b-row-t">Test it</div><div class="b-row-s">' + test + "</div></div>" + B.btn("Test", ctx.act("bot.brainTest", { bot: b.id }), { kind: "ink", sm: true, icon: "play", disabled: t && t.state === "testing" }) + "</div></div>", { raw: true, cls: "b-setcard-pad", key: "brain-" + b.id });
    const def = S.box("Default brains", B.row({ lead: B.ico(ctx, "brain", true), t: "New bots start with", s: "Chat: ChatGPT · GPT-5 mini · Work: Codex · GPT-5 · Phone: Mistral · Small" }));
    return S.page(ctx, pick + body + def + S.askset(ctx, "Or ask: “give Forge the strongest brain for code”"), { headTitle: "Brains", em: "for each bot", lede: "Which brain each bot uses to chat, to work and on phone calls." });
  }

  // ------------------------------------------------------------------ Memory
  function memory(ctx) {
    const s = ctx.state, ms = s.memoryStats;
    const q = String(B.view(ctx, "memQ", "")).toLowerCase().trim(), who = B.view(ctx, "memBot", "all");
    const list = s.memories.filter((m) => (who === "all" || m.bot === who) && (!q || m.text.toLowerCase().includes(q))).sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.at - a.at);
    const ed = B.view(ctx, "memEdit", null);
    const search = '<div class="b-search b-setsearch">' + ctx.icon("search", 18) + '<label class="b-sr" for="bs-memq">Search memories</label><input id="bs-memq" type="search" placeholder="Search what bots remember…" value="' + esc(B.view(ctx, "memQ", "")) + '" ' + ctx.input("ui.tab", { key: "memQ" }) + "></div>" +
      '<div class="b-scrollx b-chips" role="group" aria-label="Whose memories" style="margin:12px 0 16px">' + [["all", "All"], ["shared", "Shared"]].concat(ctx.sel.bots().map((b) => [b.id, b.name])).map((o) => B.chip(o[1], B.tab("memBot", o[0]), who === o[0])).join("") + "</div>";
    const rows = list.map((m) => '<div class="b-row b-memrow" data-key="' + esc(m.id) + '">' + (m.bot === "shared" ? B.ico(ctx, "users", true) : B.disc(ctx, m.bot, 32, { noGlow: true })) + '<div class="b-row-main">' +
      (ed === m.id ? S.form(ctx, "memory.edit", { id: m.id }, '<label class="b-sr" for="me-' + esc(m.id) + '">Memory</label><input class="b-input" id="me-' + esc(m.id) + '" name="text" value="' + esc(m.text) + '" data-keep maxlength="200">', "Save", { cls: "b-inline-form" }) + B.link("Done", B.tab("memEdit", null), true)
        : '<div class="b-row-t">' + (m.pinned ? ctx.icon("pin", 14) : "") + esc(m.text) + "</div>") +
      '<div class="b-row-s">' + esc(m.bot === "shared" ? "Every bot" : B.botName(ctx, m.bot) + " only") + " · " + esc(m.source) + "</div></div>" +
      '<div class="b-row-r">' + B.ibtn("pin", m.pinned ? "Unpin" : "Pin", ctx.act("memory.pin", { id: m.id }) + ' aria-pressed="' + !!m.pinned + '"', "b-ibtn-soft", 16) + B.ibtn("edit", "Edit", B.tab("memEdit", m.id), "b-ibtn-soft", 16) +
      (m.bot !== "shared" ? B.ibtn("share", "Share with every bot", ctx.act("memory.share", { id: m.id, bot: "shared" }), "b-ibtn-soft", 16) : "") + B.ibtn("trash", "Forget", ctx.act("memory.forget", { id: m.id }), "b-ibtn-soft", 16) + "</div></div>").join("");
    const listBox = S.box("What they remember", list.length ? rows : B.empty(ctx, "memory", q ? "Nothing matches" : "Nothing remembered yet", q ? "Try other words, or add it below." : "Tell a bot something, or add it here.", q ? B.btn("Clear search", B.tab("memQ", ""), { kind: "soft", sm: true }) : ""), { count: list.length });
    const add = S.box("Add a memory", S.form(ctx, "memory.add", {}, S.input("text", "What to remember", { placeholder: "Something to remember…", max: 200 }) + S.select("bot", "Who remembers it", S.botOpts(ctx, true), "shared", "", "mem-bot"), "Remember", { cls: "b-setform-2" }), { raw: true });
    const life = S.box("Life profile", '<dl class="b-kv b-setkv"><dt>Work</dt><dd>Manager: Dana Ruiz</dd><dt>School</dt><dd>Mock trial, Tuesdays at 4 pm</dd><dt>Family</dt><dd>Partner Jordan · anniversary 3 May</dd><dt>Routines</dt><dd>No meetings before 9 am · short answers</dd></dl>', { raw: true, cls: "b-setcard-pad" });
    const ctxBox = S.box("Room to think", '<p class="b-small">Bots are using ' + ms.context.used + "% of their " + esc(ms.context.of) + " memory room. They tidied it " + B.n(ms.context.compactions, "time") + " today.</p>" + B.bar(ms.context.used, "", true), { raw: true, cls: "b-setcard-pad" });
    const dream = S.box("Dreaming", S.sw("Overnight tidy-up", esc(ms.dreaming.when) + " · " + esc(ms.dreaming.lastRun), ms.dreaming.on, ctx.act("memory.dreaming", {})) +
      S.ctl("Export", ms.exporting ? "Packing your memories…" : "A file with everything bots remember", B.btn(ms.exporting ? "Exporting…" : "Export", ctx.act("memory.export", {}), { kind: "line", sm: true, icon: "download", disabled: ms.exporting })));
    return S.page(ctx, search + listBox + add + (ctx.isAndroid || ctx.compact ? "" : '<div class="b-grid2 b-grid2-even">') + life + ctxBox + (ctx.isAndroid || ctx.compact ? "" : "</div>") + dream + S.askset(ctx, "Or ask: “forget everything about the old flat”"), { headTitle: "Memory", em: "what they know about you", lede: "Shared memories go to every bot. Private ones stay with one bot." });
  }

  // ------------------------------------------------------------------ Skills
  function md(text) {
    return '<div class="b-md">' + String(text || "").split("\n").map((l) => /^# /.test(l) ? '<h3 class="b-serif">' + esc(l.slice(2)) + "</h3>" : /^\d+\. /.test(l) ? '<p class="b-mdli">' + esc(l) + "</p>" : l.trim() ? "<p>" + esc(l) + "</p>" : "").join("") + "</div>";
  }
  function skills(ctx) {
    const s = ctx.state;
    const q = String(B.view(ctx, "skillQ", "")).toLowerCase().trim(), who = B.view(ctx, "skillBot", "all");
    const open = B.view(ctx, "skillOpen", null), editing = B.view(ctx, "skillEditing", null);
    const live = s.skills.filter((k) => !k.archived && (who === "all" || k.bots.includes(who)) && (!q || (k.name + " " + k.about).toLowerCase().includes(q)));
    const arch = s.skills.filter((k) => k.archived);
    const head = '<div class="b-search b-setsearch">' + ctx.icon("search", 18) + '<label class="b-sr" for="bs-skq">Search skills</label><input id="bs-skq" type="search" placeholder="Search skills…" value="' + esc(B.view(ctx, "skillQ", "")) + '" ' + ctx.input("ui.tab", { key: "skillQ" }) + "></div>" +
      '<div class="b-scrollx b-chips" role="group" aria-label="Filter by bot" style="margin:12px 0 16px">' + [["all", "Every bot"]].concat(ctx.sel.bots().map((b) => [b.id, b.name])).map((o) => B.chip(o[1], B.tab("skillBot", o[0]), who === o[0])).join("") + "</div>";
    const row = (k) => {
      const isOpen = open === k.id;
      let detail = "";
      if (isOpen) {
        const others = ctx.sel.bots().filter((b) => !k.bots.includes(b.id));
        detail = '<div class="b-skilldetail">' +
          (editing === k.id ? S.form(ctx, "skill.edit", { id: k.id }, '<label class="b-sr" for="sk-body-' + esc(k.id) + '">Skill text</label><textarea class="b-textarea b-mono" id="sk-body-' + esc(k.id) + '" name="body" rows="7" data-keep>' + esc(k.body || "# " + k.name + "\n\n" + k.about) + "</textarea>", "Save as version " + (k.version + 1), { cls: "b-setform-col" }) + B.link("Stop editing", B.tab("skillEditing", null), true)
            : md(k.body || "# " + k.name + "\n\n" + k.about) + '<div class="b-acts">' + B.btn("Edit", B.tab("skillEditing", k.id), { kind: "line", sm: true, icon: "edit" }) + B.btn("Improve it in chat", ctx.act("skill.improve", { id: k.id }), { kind: "soft", sm: true, icon: "sparkle" }) + "</div>") +
          (others.length ? '<div class="b-label" style="margin-top:14px">Teach it to</div><div class="b-chips">' + others.map((b) => B.chip(b.name, ctx.act("skill.assign", { id: k.id, bot: b.id }))).join("") + "</div>" : "") +
          (k.history ? '<div class="b-label" style="margin-top:14px">History</div><ul class="b-vhist">' + k.history.map((h) => "<li><b>Version " + h.version + "</b> · " + esc(h.at) + " · by " + esc(h.by) + (h.version < k.version ? " " + B.link("Roll back to this", ctx.act("skill.rollback", { id: k.id, version: h.version })) : h.version === k.version ? " " + B.tag("In use", "green") : "") + "</li>").join("") + "</ul>" : "") + "</div>";
      }
      return '<div class="b-skillrow" data-key="sk-' + esc(k.id) + '"><div class="b-row">' + B.ico(ctx, "wand", true) + '<div class="b-row-main"><div class="b-row-t"><span class="b-mono">' + esc(k.name) + "</span>" + B.tag("v" + k.version, "line") + "</div>" +
        '<div class="b-row-s">' + esc(k.about) + " · " + esc(k.origin) + " · " + esc(k.bots.map((b) => B.botName(ctx, b)).join(", ")) + "</div></div>" +
        '<div class="b-row-r">' + B.switch(k.active, ctx.act("skill.activate", { id: k.id }), (k.active ? "Turn off " : "Turn on ") + k.name) + B.ibtn(isOpen ? "chevron-up" : "chevron-down", isOpen ? "Close " + k.name : "Open " + k.name, B.tab("skillOpen", isOpen ? null : k.id), "b-ibtn-soft", 16) + "</div></div>" + detail + "</div>";
    };
    const list = S.box("Skills", live.length ? live.map(row).join("") : B.empty(ctx, "wand", "No skills here", q ? "Nothing matches that search." : "Bots learn skills as they work. You can also write one.", B.btn("Show all", B.tab("skillBot", "all"), { kind: "soft", sm: true })), { count: live.length, raw: true, cls: "b-skillbox" });
    const cmds = S.box("Slash commands", s.commands.map((c) => B.row({ key: "cmd-" + c.name, lead: '<span class="b-cmdname b-mono">' + esc(c.name) + "</span>", t: esc(c.about), s: "Made by " + esc(c.by) })).join("") +
      '<div class="b-switch-row">' + S.form(ctx, "command.create", {}, S.input("name", "Command name", { placeholder: "/name" , max: 24 }) + S.input("about", "What it does", { placeholder: "What it does" }), "Make command", { cls: "b-setform-2 b-grow" }) + "</div>", { count: s.commands.length });
    const old = arch.length ? S.box("Archived", arch.map((k) => B.row({ key: "ska-" + k.id, lead: B.ico(ctx, "box", true), t: '<span class="b-mono">' + esc(k.name) + "</span>", s: esc(k.about), r: B.btn("Bring back", ctx.act("skill.unarchive", { id: k.id }), { kind: "soft", sm: true, icon: "undo" }) })).join("")) : "";
    return S.page(ctx, head + list + cmds + old + S.askset(ctx, "Or ask: “make a skill for my weekly report”"), { headTitle: "Skills", em: "and commands", lede: "What each bot knows how to do. Type / in any chat to use a command." });
  }

  // ------------------------------------------------------------------ Routines
  const KIND = { routine: "Routines", "check-in": "Check-ins and reminders", reminder: "Check-ins and reminders", workflow: "Workflows" };
  function routines(ctx) {
    const s = ctx.state, ed = B.view(ctx, "routineEdit", null);
    const groups = {};
    s.routines.forEach((r) => { (groups[KIND[r.kind] || "Routines"] = groups[KIND[r.kind] || "Routines"] || []).push(r); });
    const hook = (r) => {
      if (!r.webhook) return "";
      if (ctx.hidden("webhook-token")) return S.note(ctx, "lock", "Starts when a web address is called. The address is shown on your PC only.");
      const w = r.webhook;
      if (w.reveal) return '<div class="b-hook"><div class="b-label">Web address · shown once</div><div class="b-code b-mono">' + esc(w.reveal.url) + '</div><div class="b-label">Token</div><div class="b-code b-mono">' + esc(w.reveal.token) + "</div>" +
        '<div class="b-acts">' + B.btn("Copy address", ctx.copy(w.reveal.url), { kind: "ink", sm: true, icon: "copy" }) + B.btn("Copy token", ctx.copy(w.reveal.token), { kind: "soft", sm: true, icon: "copy" }) + '</div><p class="b-small">Save them now. They hide in a minute and won\'t show again.</p></div>';
      if (w.shown) return S.note(ctx, "eye-off", "The address was shown once. " ) + B.btn("Make a new address", ctx.act("routine.webhookNew", { id: r.id }), { kind: "line", sm: true });
      return B.btn("Show the web address once", ctx.act("routine.webhook", { id: r.id }), { kind: "line", sm: true, icon: "link" });
    };
    const row = (r) => '<div class="b-routine" data-key="rt-' + esc(r.id) + '"><div class="b-row">' + B.disc(ctx, r.bot, 38, { noGlow: true }) + '<div class="b-row-main"><div class="b-row-t">' + esc(r.name) + (r.on ? "" : B.tag("Off", "line")) + "</div>" +
      '<div class="b-row-s">' + esc(r.when) + " · " + esc(B.botName(ctx, r.bot)) + " · reports to your Inbox</div>" +
      '<div class="b-row-s">' + (r.on ? "Next <i class=\"b-serif-i\">" + esc(ctx.fmt.in(r.nextAt)) + "</i>" : "Paused") + (r.lastRun ? " · last ran " + esc(ctx.fmt.ago(r.lastRun)) : "") + "</div></div>" +
      '<div class="b-row-r">' + B.switch(r.on, ctx.act("routine.toggle", { id: r.id }), (r.on ? "Turn off " : "Turn on ") + r.name) + "</div></div>" +
      (ed === r.id ? '<div class="b-routine-edit">' + S.form(ctx, "routine.edit", { id: r.id }, S.input("name", "Name", { value: r.name, attrs: "data-keep", id: "rn-" + r.id }) + S.input("when", "When", { value: r.when, attrs: "data-keep", id: "rw-" + r.id }), "Save", { cls: "b-setform-2" }) + B.link("Done", B.tab("routineEdit", null), true) + "</div>" :
        '<div class="b-acts b-routine-acts">' + B.btn("Run now", ctx.act("routine.runNow", { id: r.id }), { kind: "soft", sm: true, icon: "play" }) + B.btn("Snooze 1 h", ctx.act("routine.snooze", { id: r.id, minutes: 60 }), { kind: "ghost", sm: true, icon: "clock" }) + B.btn("Edit", B.tab("routineEdit", r.id), { kind: "ghost", sm: true, icon: "edit" }) + B.btn("Remove", ctx.act("routine.remove", { id: r.id }), { kind: "ghost", sm: true, icon: "trash" }) + "</div>") +
      (r.webhook ? '<div class="b-routine-hook">' + hook(r) + "</div>" : "") + "</div>";
    const order = ["Routines", "Check-ins and reminders", "Workflows"];
    const lists = s.routines.length ? order.filter((g) => groups[g]).map((g) => S.box(g, groups[g].map(row).join(""), { count: groups[g].length, raw: true })).join("") :
      S.box(null, B.empty(ctx, "clock", "No routines yet", "Bots can do things on a schedule: a morning brief, a price check, a reminder.", B.btn("Add the morning brief", ctx.act("routine.add", { name: "Morning brief", when: "Weekdays 7:30 am", bot: "cindro" }), { kind: "ink", sm: true })), { raw: true });
    const proof = ctx.isAndroid ? S.note(ctx, "fingerprint", "On the phone, adding or changing a routine asks for your fingerprint.") : "";
    const add = S.box("Add a routine", S.form(ctx, "routine.add", {}, S.input("name", "What to do", { placeholder: "What to do, like Check the weather" }) + S.input("when", "When", { placeholder: "When, like Daily 8 am" }) + S.select("bot", "Which bot", S.botOpts(ctx), "cindro", "", "rt-bot"), "Add", { cls: "b-setform-3" }), { raw: true });
    return S.page(ctx, proof + lists + add + S.note(ctx, "globe", "Times are in Central time (Chicago).") + S.askset(ctx, "Or ask: “remind me to stretch every hour”"), { headTitle: "Routines", em: "on a schedule", lede: "Things bots do by themselves, check-ins, and workflows that start from the web." });
  }

  // ------------------------------------------------------------------ Chief of staff
  function chief(ctx) {
    const s = ctx.state, c = s.settings.chief;
    const set = (patch) => ctx.act("settings.set", { key: "chief", value: Object.assign({}, c, patch) });
    // drafts typed here live in ui.view until approved with your fingerprint
    const v = s.ui.view;
    const extraVips = Object.keys(v).filter((k) => /^chiefVip-\d+$/.test(k) && v[k]).map((k) => ({ k, name: String(v[k]) }));
    const vipN = Object.keys(v).filter((k) => /^chiefVip-\d+$/.test(k)).length;
    const drafts = Object.keys(v).filter((k) => /^chiefOrder-\d+$/.test(k) && v[k] && !c.orders.some((o) => o.text === v[k])).map((k) => ({ k, text: String(v[k]) }));
    const ordN = Object.keys(v).filter((k) => /^chiefOrder-\d+$/.test(k)).length;
    const waiting = s.proof && /^Standing order/.test(s.proof.reason);
    const top = '<section class="b-card b-setcard-pad b-chiefhero">' + B.disc(ctx, "cindro", 56) + '<div class="b-grow"><p class="b-modebig">' + (!c.on ? "Chief of staff is <em>off</em>" : c.paused ? "Taking a <em>break</em>" : "Watching <em>for you</em>") + "</p>" +
      '<p class="b-small">' + (c.on ? "Last check-in " + esc(ctx.fmt.ago(c.lastCheckIn)) + (c.paused ? " · paused until you resume" : "") : "Cindro won't read email or nudge you.") + "</p>" +
      '<div class="b-acts">' + (c.on ? B.btn("Check in now", set({ lastCheckIn: ctx.now }), { kind: "ink", sm: true, icon: "refresh" }) + B.btn(c.paused ? "Resume" : "Pause", set({ paused: !c.paused }), { kind: "soft", sm: true, icon: c.paused ? "play" : "pause" }) : "") + "</div></div>" + B.switch(c.on, set({ on: !c.on }), "Chief of staff") + "</section>";
    const LV = [["Everything", "All"], ["Important only", "Important"], ["Changes only", "Changes"], ["Off", "Off"]];
    const levels = S.box("When to tell you", Object.keys(c.levels).map((k) => S.ctl(k, "", B.seg(LV, c.levels[k], (val) => set({ levels: Object.assign({}, c.levels, { [k]: val }) }), k + " alerts"), { key: "lv-" + k })).join("") +
      S.ctl("Most alerts a day", "After that they wait for the morning brief", B.seg([["5", "5"], ["10", "10"], ["20", "20"]], String(c.cap || "10"), (val) => set({ cap: val }), "Most alerts a day")) +
      S.sw("Morning brief after quiet hours", "Everything that waited overnight, in one note", c.brief !== false, set({ brief: c.brief === false })));
    const vips = S.box("VIPs", '<div class="b-chips" style="padding:12px 0">' + c.vips.map((n) => '<span class="b-chip b-chip-x">' + esc(n) + B.ibtn("x", "Remove " + n, set({ vips: c.vips.filter((x) => x !== n) }), "", 14) + "</span>").join("") +
      extraVips.map((e) => '<span class="b-chip b-chip-x">' + esc(e.name) + B.ibtn("x", "Remove " + e.name, B.tab(e.k, ""), "", 14) + "</span>").join("") + "</div>" +
      S.form(ctx, "ui.tab", { key: "chiefVip-" + vipN }, S.input("value", "Add a VIP", { placeholder: "Add a person", max: 40 }), "Add", { cls: "b-inline-form" }) +
      '<div class="b-rows">' + S.sw("VIPs break quiet hours", "Their messages reach you even in Sleep", c.vipBreak !== false, set({ vipBreak: c.vipBreak === false })) + "</div>", { raw: true });
    const approve = (text, patchOrders) => ctx.act("proof.request", { reason: "Standing order: “" + text + "”", then: { act: "settings.set", arg: { key: "chief", value: Object.assign({}, c, { orders: patchOrders }) } } });
    const eo = B.view(ctx, "chiefEdit", null);
    const orders = S.box("Standing orders", c.orders.map((o) => {
      const changed = v["chiefOrderEdit-" + o.id];
      return '<div class="b-row" data-key="so-' + esc(o.id) + '">' + B.ico(ctx, "flag", true) + '<div class="b-row-main"><div class="b-row-t">“' + esc(o.text) + "”</div>" +
        (eo === o.id ? S.form(ctx, "ui.tab", { key: "chiefOrderEdit-" + o.id }, S.input("value", "New wording", { value: o.text, id: "soe-" + o.id }), "Save", { cls: "b-inline-form" }) :
          changed && changed !== o.text ? '<div class="b-row-s">Changed to “' + esc(changed) + "” · needs your OK again</div>" : '<div class="b-row-s">Approved · Cindro follows it exactly</div>') + "</div>" +
        '<div class="b-row-r">' + (changed && changed !== o.text ? B.btn("Approve change", approve(changed, c.orders.map((x) => x.id === o.id ? Object.assign({}, x, { text: changed }) : x)), { kind: "ink", sm: true, icon: "fingerprint" }) :
          B.btn(eo === o.id ? "Done" : "Edit", B.tab("chiefEdit", eo === o.id ? null : o.id), { kind: "line", sm: true })) + B.ibtn("trash", "Remove order", set({ orders: c.orders.filter((x) => x.id !== o.id) }), "b-ibtn-soft", 16) + "</div></div>";
    }).join("") + drafts.map((d, i) => B.row({ key: "sod-" + d.k, lead: B.ico(ctx, "hourglass", true), t: "“" + esc(d.text) + "”", s: waiting ? (ctx.isAndroid ? "Waiting for your fingerprint…" : "Waiting for your phone…") : "Not active until you approve the exact words",
      r: B.btn("Approve", approve(d.text, c.orders.concat([{ id: "so-n" + i + "-" + d.text.length, text: d.text, state: "active" }])), { kind: "ink", sm: true, icon: "fingerprint" }) + B.ibtn("x", "Discard", B.tab(d.k, ""), "b-ibtn-soft", 16) })).join("") +
      '<div class="b-switch-row">' + S.form(ctx, "ui.tab", { key: "chiefOrder-" + ordN }, S.input("value", "New standing order", { placeholder: "Like “Tell me when a parcel is late”", max: 120 }), "Add", { cls: "b-inline-form b-grow" }) + "</div>", { count: c.orders.length });
    const loops = S.box("Open loops", c.loops.length ? c.loops.map((l) => B.row({ key: "lp-" + l.id, lead: B.ico(ctx, "circle", true), t: esc(l.text), s: "Cindro reminds you until it's done", r: B.btn("Done", set({ loops: c.loops.filter((x) => x.id !== l.id) }), { kind: "soft", sm: true, icon: "check" }) })).join("") : B.empty(ctx, "check-circle", "No open loops", "Nothing is waiting on you."), { count: c.loops.length });
    return S.page(ctx, top + levels + vips + orders + loops + S.askset(ctx, "Or ask: “tell me when Dana emails, even at night”"), { headTitle: "Chief of staff", em: "watching your life", lede: "How Cindro watches email and your day, and when it taps you on the shoulder." });
  }

  Sim.extendLook("b", {
    screens: {
      "set-you": you, "set-modes": modes, "set-voice": voice, "set-bots": bots, "set-bot-brains": brains,
      "set-memory": memory, "set-skills": skills, "set-routines": routines, "set-chief": chief,
    },
  });
})();
