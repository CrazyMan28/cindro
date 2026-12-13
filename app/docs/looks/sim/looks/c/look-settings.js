// Look C · Studio: Settings, part 1 (You, Modes, Voice, Bots, Brains, Memory, Skills, Routines,
// Chief of staff, Accounts, Tool connections). Every page is a grid of settings tiles.
(function () {
  "use strict";
  const Sim = window.Sim, C = Sim.C, esc = Sim.esc, I = C.I;
  const swRow = (ctx, title, sub, on, attrs, label, key) => C.row({ key, title: esc(title), sub: sub ? esc(sub) : "", right: C.sw(on, attrs, label || title) });
  C.swRow = swRow;

  // ------------------------------------------------------------------ You
  function you(ctx) {
    const s = ctx.state, st = s.settings;
    const look = C.stile("Look", '<div class="cs-setrow"><span>Theme</span>' + C.seg([["dark", "Dark"], ["light", "Light"], ["system", "Follow system"]], st.theme, (v) => ctx.act("settings.set", { key: "theme", value: v }), "Theme", "cs-seg-sm") + "</div>" +
      '<p class="cs-hint">' + I("info", 14) + " Studio is drawn dark. Other looks follow this.</p>" +
      '<div class="cs-setrow"><span>Detail</span>' + C.seg([["simple", "Simple"], ["detailed", "Detailed"]], ctx.sel.level(), (v) => ctx.act("ui.level", { level: v }), "Detail level", "cs-seg-sm") + "</div>" +
      '<div class="cs-setrow"><span>Motion</span>' + C.seg([["system", "Follow system"], ["reduce", "Reduce"], ["full", "Full"]], st.reducedMotion, (v) => ctx.act("settings.set", { key: "reducedMotion", value: v }), "Motion", "cs-seg-sm") + "</div>", { key: "look", icon: "sparkle" });
    const start = C.stile("Starting up", swRow(ctx, "Wake animation", "Cindro wakes up when the app opens", st.wake, ctx.act("settings.toggle", { key: "wake" }), "Wake animation", "w") +
      (ctx.isWindows ? swRow(ctx, "Start with Windows", "Opens in the tray when you sign in", st.startWithWindows, ctx.act("settings.toggle", { key: "startWithWindows" }), "Start with Windows", "sw") : "") +
      swRow(ctx, "Notifications", "Synced across your devices", st.notifications, ctx.act("settings.toggle", { key: "notifications" }), "Notifications", "n") +
      swRow(ctx, "Sounds", "", st.sounds, ctx.act("settings.toggle", { key: "sounds" }), "Sounds", "so"), { key: "start", icon: "bolt" });
    const me = C.stile("You", C.kv([["Name", esc(s.user.name)], ["Time zone", esc(s.user.timeZone.replace("_", " "))], ["Language", esc(st.language)]]) +
      '<div class="cs-acts">' + C.btn("Change my name", ctx.act("settings.askCindro", { text: "Please call me " }), { kind: "dark", sm: true }) + C.btn("Test a failed save", ctx.act("settings.saveFail", { key: "notifications" }), { kind: "ghost", sm: true }) + "</div>", { key: "me", icon: "user" });
    const index = C.stile("All settings", '<div class="cs-setidx">' + Object.keys(ctx.settingsSections).map((k) => '<div><b>' + esc(k) + "</b>" + ctx.settingsSections[k].filter((id) => !(id === "set-remote-machines" && ctx.hidden("remote-machines"))).map((id) => '<a href="#' + id + '" ' + ctx.go(id) + ">" + esc(C.setName(ctx, id)) + "</a>").join("") + "</div>").join("") + "</div>", { key: "idx", wide: true });
    return C.setPage(ctx, { sub: "How Cindro looks and starts" }, look + start + me + index);
  }

  // ------------------------------------------------------------------ Modes
  function modes(ctx) {
    const m = ctx.state.modes, cur = ctx.sel.mode();
    const now = C.stile("Right now", '<div class="cs-modenow"><span class="cs-bigmode">' + I("flag", 22) + esc(cur.name) + '</span><p class="cs-muted">' + esc(cur.text) + (cur.reason ? " · " + esc(cur.reason) : "") + "</p></div>" +
      '<div class="cs-acts">' + (m.override ? C.btn("Back to my schedule", ctx.act("mode.clearOverride"), { kind: "white", sm: true }) : "") + m.list.slice(0, 4).map((x) => C.chip(x.name + " for 1 h", ctx.act("mode.switch", { id: x.id, minutes: 60 }), cur.name === x.name)).join("") + C.btn("End " + cur.name, ctx.act("mode.end"), { kind: "ghost", sm: true }) + "</div>", { key: "now", icon: "flag", color: "#7c3aed" });
    const list = m.list.map((x, i) => C.stile(x.name, '<p class="cs-muted cs-small">' + I("clock", 13) + " " + esc(x.when) + "</p>" + '<ul class="cs-bul">' + x.rules.map((r, k) => '<li data-key="r-' + k + '">' + esc(r) + "</li>").join("") + "</ul>" +
      '<div class="cs-acts">' + C.btn("Add a rule", ctx.act("mode.edit", { id: x.id, rule: "Pause Scout's routines" }), { kind: "dark", sm: true }) + "</div>", { key: "m-" + x.id, sub: "" })).join("");
    const sig = C.stile("Phone signals", swRow(ctx, "Use driving and Do Not Disturb from the phone", "Driving mode starts on its own", m.phoneSignals, ctx.act("mode.phoneSignals", { on: !m.phoneSignals }), "Phone signals", "ps") +
      '<div class="cs-acts">' + C.btn("Add a mode", ctx.act("mode.add", { name: "Gym", when: "Phone at the gym" }), { kind: "dark", sm: true, icon: "plus" }) + "</div>", { key: "sig", icon: "phone" });
    return C.setPage(ctx, { sub: "When bots may interrupt you" }, now + sig + list);
  }

  // ------------------------------------------------------------------ Voice
  function voice(ctx) {
    const v = ctx.state.voice, rec = C.view(ctx, "cRec");
    const lib = C.stile("Voices", v.library.map((x) => C.row({ key: "v-" + x.id, lead: '<span class="cs-icbox">' + I(x.kind === "clone" ? "user" : "volume", 16) + "</span>", title: esc(x.name) + (v.default === x.name ? " " + C.tag("Default", "live") : ""), sub: esc((x.tone || "") + " · " + x.kind),
      right: C.btn("Play", ctx.act("ui.toast", { text: "Playing " + x.name }), { kind: "dark", sm: true, icon: "play" }) + (v.default === x.name ? "" : C.btn("Use", ctx.act("settings.askCindro", { text: "Make " + x.name + " my default voice" }), { kind: "ghost", sm: true })) })).join(""), { key: "lib", icon: "volume" });
    const clone = C.stile("Your own voice", rec === "recording" ? '<div class="cs-recbox"><span class="cs-recdot"></span><p>Read this out loud: <b>“The quick brown fox jumps over the lazy dog, then naps in the sun.”</b></p>' + C.wave(20) + '<div class="cs-acts">' + C.btn("Stop", ctx.act("ui.tab", { key: "cRec", value: "processing" }), { kind: "stop", sm: true, icon: "stop" }) + "</div></div>"
      : rec === "processing" ? '<div class="cs-recbox">' + I("spinner", 22) + "<p>Making your voice. About 20 seconds…</p>" + C.btn("Done", ctx.act("ui.tab", { key: "cRec", value: null }) + " " + ctx.act("ui.toast", { text: "Sam's voice is ready" }), { kind: "white", sm: true }) + "</div>"
      : '<p class="cs-muted">Record about 20 seconds, or pick a file. Only you can use it.</p><div class="cs-acts">' + (ctx.state.sim.noMic ? C.tag("No microphone found", "amber", "mic-off") : C.btn("Record", ctx.act("ui.tab", { key: "cRec", value: "recording" }), { kind: "stop", sm: true, icon: "record" })) + C.btn("Pick a file", ctx.act("ui.toast", { text: "Picked voice-sample.m4a" }), { kind: "dark", sm: true }) + "</div>", { key: "clone", icon: "mic" });
    const perBot = C.stile("Each bot's voice", ctx.sel.bots().map((b) => C.row({ key: "bv-" + b.id, lead: C.face(ctx, b, 30), title: esc(b.name), sub: esc(b.voice || v.default), right: C.btn("Change", ctx.act("studio.open", { bot: b.id }), { kind: "ghost", sm: true }) })).join(""), { key: "pb" });
    const calls = C.stile("On calls", v.callVoices.map((c, i) => C.row({ key: "cv-" + i, title: esc(c.line), sub: esc(c.voice + " · speed " + c.speed + "×") })).join("") +
      swRow(ctx, ctx.isAndroid ? "“Hey Cindro”" : "“Hey Cindro” on the phone", "Listens for the wake word with a notification", v.wakeWord, ctx.act("voice.wakeWord", { on: !v.wakeWord }), "Hey Cindro", "ww") +
      '<div class="cs-setrow"><span>How chatty</span>' + C.seg([["Quiet", "Quiet"], ["Balanced", "Balanced"], ["Chatty", "Chatty"]], v.chattiness, (x) => ctx.act("ui.toast", { text: "Chattiness: " + x }), "Chattiness", "cs-seg-sm") + "</div>", { key: "calls", icon: "call" });
    return C.setPage(ctx, { sub: "How your bots sound" }, lib + clone + perBot + calls);
  }

  // ------------------------------------------------------------------ Bots
  function bots(ctx) {
    const s = ctx.state, st = s.settings.bots;
    const list = C.stile("Your bots", ctx.sel.bots().map((b) => C.row({ key: "sb-" + b.id, lead: C.face(ctx, b, 34), title: esc(b.name), sub: esc(b.mode + " · " + b.stage),
      right: C.secure(ctx, "stage:" + b.id, C.seg([["Watch", "Watch only"], ["Assist", "Supervised"], ["Trusted", "Trusted"]], b.stage, (v) => ctx.act("bot.stage", { bot: b.id, dir: ["Watch", "Assist", "Trusted"].indexOf(v) > ["Watch", "Assist", "Trusted"].indexOf(b.stage) ? "up" : "down" }), b.name + " stage", "cs-seg-sm")) })).join(""), { key: "list", wide: true, icon: "bots", sub: "A bot earns trust step by step. Raising it needs your fingerprint." });
    const how = C.stile("How bots work", '<div class="cs-choice">' + [["talker", "Talker + workers", "One bot talks with you; helpers do the work in the background. Recommended."], ["classic", "Classic", "Each bot does everything itself in one chat."]].map((x) => '<button type="button" class="cs-choicei" aria-pressed="' + (x[0] === C.view(ctx, "cHow", "talker")) + '" ' + ctx.act("ui.tab", { key: "cHow", value: x[0] }) + "><b>" + esc(x[1]) + "</b><span>" + esc(x[2]) + "</span></button>").join("") + "</div>", { key: "how", icon: "route" });
    const links = C.stile("Teammates", st.links.map((l, i) => C.row({ key: "ln-" + i, lead: '<span class="cs-pair">' + C.faceId(ctx, l.a, 26) + C.faceId(ctx, l.b, 26) + "</span>", title: esc(l.text) })).join("") + '<div class="cs-acts">' + C.btn("Let Atlas hand off to Echo", ctx.act("bot.link", { a: "atlas", b: "echo" }), { kind: "dark", sm: true, icon: "link" }) + "</div>", { key: "links", icon: "users" });
    const det = ctx.detailed ? C.stile("Behind the scenes", C.h5("Bots talking to each other") + st.threads.map((t, i) => C.row({ key: "th-" + i, lead: '<span class="cs-pair">' + C.faceId(ctx, t.a, 24) + C.faceId(ctx, t.b, 24) + "</span>", title: esc(t.text) })).join("") +
      C.h5("Things bots are holding") + (st.holds.length ? st.holds.map((h) => C.row({ key: "hd-" + h.id, lead: C.faceId(ctx, h.bot, 24), title: esc(C.botName(ctx, h.bot) + " holds " + h.what), right: C.btn("Release", ctx.act("bot.release", { id: h.id }), { kind: "dark", sm: true }) })).join("") : '<p class="cs-muted">Nothing held.</p>'), { key: "det", icon: "layers" }) : "";
    return C.setPage(ctx, { sub: "Trust, teamwork and how bots run" }, list + how + links + det);
  }

  // ------------------------------------------------------------------ Brains
  function brains(ctx) {
    const s = ctx.state, bid = ctx.params.bot || C.view(ctx, "cBrainBot", "forge"), b = ctx.sel.bot(bid), slot = C.view(ctx, "cSlot", "chat");
    const test = b.brainTest;
    const OPTS = { chat: ["ChatGPT · GPT-5", "ChatGPT · GPT-5 mini", "Claude · Sonnet", "Local · llama3.1"], work: ["Codex · GPT-5", "Claude Code · Opus", "Claude Code · Sonnet"], phone: ["Mistral · Small", "ChatGPT · Realtime", "Local · llama3.1"] };
    const picker = '<div class="cs-bpick">' + ctx.sel.bots().map((x) => '<button type="button" class="cs-bfi" aria-pressed="' + (x.id === bid) + '" ' + ctx.act("ui.tab", { key: "cBrainBot", value: x.id }) + " " + ctx.go("set-bot-brains", { bot: x.id }) + ">" + C.face(ctx, x, 30) + esc(x.name) + "</button>").join("") + "</div>";
    const cur = b.brain[slot];
    const hints = { "ChatGPT · GPT-5": ["Can see images", "Long context"], "Claude · Sonnet": ["Can see images", "Long context"], "Local · llama3.1": ["Runs on your PC", "Can't see images"], "Mistral · Small": ["Fast on calls"], "Codex · GPT-5": ["Edits code"], "Claude Code · Opus": ["Edits code", "Slow but careful"] };
    const body = C.seg([["chat", "Chat", "chat"], ["work", "Work", "terminal"], ["phone", "Phone", "call"]], slot, (v) => ctx.act("ui.tab", { key: "cSlot", value: v }), "Brain for", "") +
      '<div class="cs-brainopts">' + OPTS[slot].map((o) => '<button type="button" class="cs-choicei" aria-pressed="' + (o === cur) + '" ' + ctx.act("bot.brain", { bot: bid, slot, value: o }) + "><b>" + esc(o) + '</b><span class="cs-hints">' + (hints[o] || ["Works well"]).map((h) => C.tag(h, /Can't/.test(h) ? "amber" : "")).join("") + "</span></button>").join("") + "</div>" +
      '<div class="cs-setrow"><span>Effort</span>' + C.seg([["low", "Quick"], ["medium", "Normal"], ["high", "Careful"]], b.effort || "medium", (v) => ctx.act("bot.brainEffort", { bot: bid, value: v }), "Effort", "cs-seg-sm") + "</div>" +
      C.row({ title: "If it's busy, use", sub: esc(b.fallback || s.usage.fallback), right: C.btn("Use default", ctx.act("bot.brainDefault", { bot: bid }), { kind: "ghost", sm: true }) }) +
      '<div class="cs-acts">' + C.btn(test && test.state === "testing" ? "Testing…" : "Test it", ctx.act("bot.brainTest", { bot: bid }), { kind: "white", sm: true, icon: test && test.state === "testing" ? "spinner" : "play", disabled: test && test.state === "testing" }) + "</div>" +
      (test && test.state === "ok" ? '<p class="cs-note cs-note-ok">' + I("check", 15) + esc(test.text) + "</p>" : "") +
      (test && test.state === "failed" ? '<div class="cs-note cs-note-red">' + I("alert", 15) + "<span>" + esc(test.text) + " " + C.link(test.fix, ctx.act(test.act, test.arg || {})) + "</span></div>" : "");
    return C.setPage(ctx, { sub: "Which AI each bot thinks with" }, C.stile(null, picker, { key: "pick", wide: true }) + C.stile(b.name + "'s brains", body, { key: "brain-" + bid, bot: b, wide: true }));
  }

  // ------------------------------------------------------------------ Memory
  function memory(ctx) {
    const s = ctx.state, q = (C.view(ctx, "cMemQ", "") || "").toLowerCase(), ms = s.memoryStats, editing = C.view(ctx, "cMemEdit");
    const list = s.memories.filter((m) => !q || m.text.toLowerCase().includes(q));
    const search = '<div class="cs-lensbox cs-lens-sm">' + I("search", 18) + '<label class="cs-sr" for="cs-memq">Search memories</label><input id="cs-memq" type="search" placeholder="Search memories" value="' + esc(C.view(ctx, "cMemQ", "")) + '" ' + ctx.input("ui.tab", { key: "cMemQ" }) + "></div>";
    const rows = list.length ? list.map((m) => editing === m.id ? '<form class="cs-inline" data-key="mm-' + esc(m.id) + '" ' + ctx.act("memory.edit", { id: m.id }) + '><label class="cs-sr" for="cs-mm-' + esc(m.id) + '">Edit</label><input id="cs-mm-' + esc(m.id) + '" class="cs-in" name="text" value="' + esc(m.text) + '">' + C.btn("Save", "", { kind: "white", sm: true, type: "submit" }) + C.btn("Done", ctx.act("ui.tab", { key: "cMemEdit", value: null }), { kind: "ghost", sm: true }) + "</form>"
      : C.row({ key: "mm-" + m.id, lead: m.bot === "shared" ? '<span class="cs-icbox">' + I("users", 16) + "</span>" : C.faceId(ctx, m.bot, 30), title: esc(m.text) + (m.pinned ? " " + I("pin", 13) : ""), sub: esc(m.source + (m.bot === "shared" ? " · everyone" : " · " + C.botName(ctx, m.bot))),
        right: C.ibtn("pin", m.pinned ? "Unpin" : "Pin", ctx.act("memory.pin", { id: m.id }), "cs-ib-sm" + (m.pinned ? " on" : "")) + C.ibtn("edit", "Edit", ctx.act("ui.tab", { key: "cMemEdit", value: m.id }), "cs-ib-sm") + C.ibtn("trash", "Forget", ctx.act("memory.forget", { id: m.id }), "cs-ib-sm") })).join("")
      : C.empty("memory", q ? "No memory matches" : "No memories yet", "Bots remember things you tell them. You can add one.");
    const add = '<form class="cs-inline" ' + ctx.act("memory.add", { bot: "shared" }) + '><label class="cs-sr" for="cs-memadd">Add a memory</label><input id="cs-memadd" class="cs-in" name="text" placeholder="Something every bot should know…">' + C.btn("Add", "", { kind: "white", sm: true, type: "submit", icon: "plus" }) + "</form>";
    const ctxT = C.stile("How full its head is", '<div class="cs-budget"><b>' + ms.context.used + "% of " + esc(ms.context.of) + "</b>" + C.bar(ms.context.used / 100) + '</div><p class="cs-muted cs-small">Tidied ' + C.n(ms.context.compactions, "time") + " today so it stays sharp.</p>", { key: "ctx", icon: "brain" });
    const dream = C.stile("Overnight tidy-up", swRow(ctx, "Dreaming", ms.dreaming.when, ms.dreaming.on, ctx.act("memory.dreaming", { on: !ms.dreaming.on }), "Dreaming", "dr") + '<p class="cs-muted cs-small">' + esc(ms.dreaming.lastRun) + "</p>" +
      '<div class="cs-acts">' + C.btn("Export everything", ctx.act("memory.export", { ok: true }), { kind: "dark", sm: true, icon: "download" }) + "</div>", { key: "dream", icon: "moon" });
    const life = C.stile("About you", C.kv([["Work", "Product lead at Northwind"], ["Family", "Mom (calls on Sundays)"], ["Routines", "Gym Tue and Thu, 7 am"]]), { key: "life", icon: "user", sub: "What bots know about your life. Edit any of it in chat." });
    return C.setPage(ctx, { sub: C.n(s.memories.length, "memory", "memories") }, C.stile("Memories", search + '<div class="cs-mt">' + rows + "</div>" + add, { key: "mem", wide: true }) + ctxT + dream + life);
  }

  // ------------------------------------------------------------------ Skills
  function skills(ctx) {
    const s = ctx.state, edit = C.view(ctx, "cSkill"), f = C.view(ctx, "cSkillBot", "all");
    const list = s.skills.filter((k) => !k.archived && (f === "all" || (k.bots || []).includes(f)));
    const arch = s.skills.filter((k) => k.archived);
    const filt = '<div class="cs-bfilter">' + '<button type="button" class="cs-bfi" aria-pressed="' + (f === "all") + '" ' + ctx.act("ui.tab", { key: "cSkillBot", value: "all" }) + '><span class="cs-bfi-all">' + I("users", 16) + "</span>All</button>" + ctx.sel.bots().map((b) => '<button type="button" class="cs-bfi" aria-pressed="' + (f === b.id) + '" ' + ctx.act("ui.tab", { key: "cSkillBot", value: b.id }) + ">" + C.face(ctx, b, 28) + esc(b.name) + "</button>").join("") + "</div>";
    const rows = list.length ? list.map((k) => C.row({ key: "sk-" + k.id, lead: '<span class="cs-icbox">' + I("book", 16) + "</span>", title: esc(k.name) + (k.active ? "" : " " + C.tag("Off", "")), sub: esc(k.about + " · v" + k.version + " · " + k.origin), right: C.btn("Open", ctx.act("ui.tab", { key: "cSkill", value: k.id }), { kind: "dark", sm: true }), attrs: ctx.act("ui.tab", { key: "cSkill", value: k.id }) })).join("") : C.empty("book", "No skills", "Skills are short how-tos a bot follows. Bots propose them as they learn.");
    const k = edit && s.skills.find((x) => x.id === edit);
    const editor = k ? C.stile(k.name, '<pre class="cs-md" data-key="md-' + esc(k.id) + '"># ' + esc(k.name) + "\n\n" + esc(k.about) + "\n\n## Steps\n1. Collect what changed this week\n2. Group by project\n3. Write 5 short lines</pre>" +
      '<div class="cs-setrow"><span>Used by</span><span class="cs-acts cs-m0">' + ctx.sel.bots().map((b) => C.chip(b.name, ctx.act("skill.assign", { id: k.id, bot: b.id }), (k.bots || []).includes(b.id))).join("") + "</span></div>" +
      '<div class="cs-acts">' + C.btn("Save a change", ctx.act("skill.edit", { id: k.id, body: "Updated steps" }), { kind: "white", sm: true }) + C.btn("Let the bot improve it", ctx.act("skill.improve", { id: k.id }), { kind: "dark", sm: true, icon: "wand" }) +
      (k.version > 1 ? C.btn("Roll back to v" + (k.version - 1), ctx.act("skill.rollback", { id: k.id, version: k.version - 1 }), { kind: "ghost", sm: true, icon: "undo" }) : "") + (k.active ? "" : C.btn("Turn on", ctx.act("skill.activate", { id: k.id }), { kind: "ghost", sm: true })) + C.btn("Close", ctx.act("ui.tab", { key: "cSkill", value: null }), { kind: "ghost", sm: true }) + "</div>", { key: "ed", icon: "edit" }) : "";
    const cmds = C.stile("Your commands", s.commands.map((c) => C.row({ key: "cm-" + c.name, lead: '<span class="cs-icbox cs-mono">/</span>', title: '<span class="cs-mono">' + esc(c.name) + "</span>", sub: esc(c.about + " · " + c.by) })).join("") +
      '<form class="cs-inline" ' + ctx.act("command.create", { about: "My new command" }) + '><label class="cs-sr" for="cs-cmd">New command</label><input id="cs-cmd" class="cs-in cs-mono" name="name" placeholder="/new-command">' + C.btn("Add", "", { kind: "white", sm: true, type: "submit" }) + "</form>", { key: "cmds", icon: "terminal" });
    const archT = arch.length ? C.stile("Archived", arch.map((x) => C.row({ key: "ka-" + x.id, title: esc(x.name), right: C.btn("Bring back", ctx.act("skill.unarchive", { id: x.id }), { kind: "dark", sm: true }) })).join(""), { key: "arch" }) : "";
    return C.setPage(ctx, { sub: "How-tos your bots follow", actions: C.btn("Install a skill", ctx.act("skill.install", { name: "trip-planner", bot: "cindro", about: "Plans trips end to end" }), { kind: "dark", sm: true, icon: "plus" }) }, C.stile("Skills", filt + '<div class="cs-mt">' + rows + "</div>", { key: "sk", wide: !k }) + editor + cmds + archT);
  }

  // ------------------------------------------------------------------ Routines
  function routines(ctx) {
    const s = ctx.state, hook = C.view(ctx, "cHook");
    const list = s.routines.length ? s.routines.map((r, i) => { const b = ctx.sel.bot(r.bot);
      return C.tile('<div class="cs-rt-h">' + C.face(ctx, b, 40) + '<div class="cs-nt-t"><span class="cs-kicker">' + esc(b ? b.name : "") + " · " + esc(r.kind === "checkin" ? "check-in" : r.kind) + "</span><h3>" + esc(r.name) + "</h3></div>" + C.secure(ctx, "routine:" + r.id, C.sw(r.on, ctx.act("routine.toggle", { id: r.id }), "Turn " + r.name + (r.on ? " off" : " on"))) + "</div>" +
        '<p class="cs-muted cs-small">' + I("clock", 13) + " " + esc(r.when) + (r.on && r.nextAt ? " · next " + esc(ctx.fmt.in(r.nextAt)) : r.on ? "" : " · off") + (r.note ? " · " + esc(r.note) : "") + "</p>" +
        '<div class="cs-acts">' + C.btn("Run now", ctx.act("routine.runNow", { id: r.id }), { kind: "solid", sm: true, icon: "play" }) + C.btn("Snooze 1 h", ctx.act("routine.snooze", { id: r.id, minutes: 60 }), { kind: "glass", sm: true }) + (r.kind === "workflow" ? C.btn("Webhook", ctx.act("ui.tab", { key: "cHook", value: hook === r.id ? null : r.id }), { kind: "glass", sm: true, icon: "link" }) : "") + C.ibtn("trash", "Remove", ctx.act("routine.remove", { id: r.id }), "cs-ib-sm") + "</div>" +
        (hook === r.id ? '<div class="cs-hook"><p class="cs-small">Shown once. Copy it now.</p><code class="cs-mono">https://core.local/hooks/' + esc(r.id) + "?t=9f3a…c21</code>" + '<button type="button" class="cs-btn cs-btn-solid cs-btn-sm" ' + ctx.copy("https://core.local/hooks/" + r.id + "?t=9f3ac21") + ">" + I("copy", 14) + "Copy</button>" + C.btn("New URL", ctx.act("routine.webhookNew", { id: r.id }), { kind: "glass", sm: true }) + "</div>" : ""),
      { key: "rt-" + r.id, bot: b, style: "--d:" + i, cls: "cs-rtn-t" }); }).join("") : C.tile(C.empty("clock", "No routines", "Ask a bot to do something every morning, every week, or when something happens."), { key: "rt0" });
    const add = '<form class="cs-tile cs-addrt" ' + ctx.act("routine.add", { ok: true, bot: "cindro", when: "Weekdays 6 pm" }) + '><h2>New routine</h2><label class="cs-sr" for="cs-rtn">What should happen</label><input id="cs-rtn" class="cs-in" name="name" placeholder="Every weekday at 6 pm, tell me what\'s left">' + C.btn("Add routine", "", { kind: "accent", sm: true, type: "submit", icon: "plus" }) + '<p class="cs-hint">' + I("clock", 13) + " Times are in " + esc(s.user.timeZone.replace("_", " ")) + ".</p></form>";
    return C.setPage(ctx, { sub: "Things that run on their own" }, list + add);
  }

  // ------------------------------------------------------------------ Chief of staff
  function chief(ctx) {
    const c = ctx.state.settings.chief, set = (patch) => ctx.act("settings.set", { key: "chief", value: Object.assign({}, c, patch) });
    const head = C.stile("Chief of staff", '<p class="cs-muted">Cindro watches email, texts and your calendar, and only taps you when it matters.</p>' + swRow(ctx, "On", c.paused ? "Paused" : "Checks in every 30 min · last " + ctx.fmt.ago(c.lastCheckIn), c.on, set({ on: !c.on }), "Chief of staff", "on") +
      '<div class="cs-acts">' + C.btn("Check in now", ctx.act("ui.toast", { text: "Checked in. Nothing new." }), { kind: "white", sm: true, icon: "refresh" }) + C.btn(c.paused ? "Resume" : "Pause", set({ paused: !c.paused }), { kind: "dark", sm: true }) + "</div>", { key: "head", bot: ctx.sel.bot("cindro"), icon: "sparkle" });
    const levels = C.stile("What gets through", Object.keys(c.levels).map((k) => '<div class="cs-setrow" data-key="lv-' + esc(k) + '"><span>' + esc(k) + "</span>" + C.seg([["Off", "Off"], ["Changes only", "Changes"], ["Important only", "Important"], ["Everything", "All"]], c.levels[k], (v) => set({ levels: Object.assign({}, c.levels, { [k]: v }) }), k, "cs-seg-sm") + "</div>").join(""), { key: "lv", icon: "bell" });
    const vips = C.stile("VIPs", '<div class="cs-acts cs-m0">' + c.vips.map((v) => C.chip(v, set({ vips: c.vips.filter((x) => x !== v) }), true, { icon: "star" })).join("") + C.chip("Add Priya", set({ vips: c.vips.concat("Priya") }), null, { icon: "plus" }) + "</div>" + '<p class="cs-hint cs-mt">' + I("moon", 13) + " VIPs can break quiet hours. Max 3 taps a day.</p>", { key: "vip", icon: "star" });
    const orders = C.stile("Standing orders", c.orders.map((o) => C.row({ key: "so-" + o.id, title: "“" + esc(o.text) + "”", sub: esc(o.state === "active" ? "Approved with your fingerprint" : "Waiting for your fingerprint"), right: C.tag(o.state === "active" ? "Active" : "Waiting", o.state === "active" ? "ok" : "amber") })).join("") + '<p class="cs-hint">' + I("fingerprint", 13) + " The exact words are approved. Editing needs approval again.</p>", { key: "so", icon: "shield" });
    const loops = C.stile("Open loops", c.loops.map((l) => C.row({ key: "lp-" + l.id, lead: '<span class="cs-icbox">' + I("circle", 14) + "</span>", title: esc(l.text) })).join(""), { key: "lp", icon: "refresh" });
    return C.setPage(ctx, { sub: "Cindro keeps an eye on things" }, head + levels + vips + orders + loops);
  }

  // ------------------------------------------------------------------ Accounts
  function accounts(ctx) {
    const s = ctx.state;
    const card = (a) => {
      const st = { connected: ["Connected", "ok"], "not-connected": ["Not connected", ""], expired: ["Expired", "red"] }[a.status] || [a.status, ""];
      const icon = { google: "globe", github: "git", canvas: "book" }[a.id] || "plug";
      let body = '<p class="cs-muted cs-small">' + esc(a.as ? "Signed in as " + a.as : "Not signed in") + "</p>" + '<div class="cs-acts cs-m0">' + a.parts.map((p) => C.tag(p, "")).join("") + "</div>";
      if (a.status === "connected" && a.grants.length) body += C.h5("Who may use it") + a.grants.map((g, i) => '<div class="cs-grant" data-key="g-' + i + '">' + C.faceId(ctx, g.bot, 26) + "<span>" + esc(C.botName(ctx, g.bot) + " · " + g.part) + '</span><span class="cs-gpair"><em>Read</em>' + C.tri(g.read, (v) => ctx.act("account.grant", { id: a.id, bot: g.bot, part: g.part, field: "read", value: v }), "Read") + '</span><span class="cs-gpair"><em>Write</em>' + C.secure(ctx, "grant:" + a.id + ":" + g.bot + ":" + g.part, C.tri(g.write, (v) => ctx.act("account.grant", { id: a.id, bot: g.bot, part: g.part, field: "write", value: v }), "Write")) + "</span></div>").join("");
      if (a.id === "google" && a.status === "connected") body += swRow(ctx, "Watch for important mail", "", a.mailWatch, ctx.act("account.mailWatch", { on: !a.mailWatch }), "Mail watch", "mw") + swRow(ctx, "Save drafts instead of sending", "", a.saveDrafts, ctx.act("account.saveDrafts", { on: !a.saveDrafts }), "Save drafts", "sd");
      if (a.id === "github") body += '<p class="cs-hint">' + I("key", 13) + " GitHub app: " + (a.app ? esc(a.app) : "using a token. Pick a .pem file to switch to the app.") + "</p>";
      if (a.id === "canvas" && a.status !== "connected") body += '<form class="cs-inline" ' + ctx.act("canvas.token") + '><label class="cs-sr" for="cs-cvt">Canvas token</label><input id="cs-cvt" class="cs-in" name="token" type="password" autocomplete="off" placeholder="Paste a Canvas token (goes to the vault)">' + C.btn("Save", "", { kind: "white", sm: true, type: "submit", icon: "lock" }) + "</form>";
      const acts = '<div class="cs-acts">' + (a.status === "connected" ? C.btn("Reconnect", ctx.act("account.connect", { id: a.id, service: a.name }), { kind: "dark", sm: true }) + C.btn("Remove", ctx.act("account.remove", { id: a.id }), { kind: "ghost", sm: true }) : C.btn("Connect " + a.name, ctx.act("account.connect", { id: a.id, service: a.name }), { kind: "accent", sm: true })) + "</div>";
      return C.stile(a.name, body + acts, { key: "ac-" + a.id, icon, right: C.tag(st[0], st[1]) });
    };
    return C.setPage(ctx, { sub: "Google, GitHub and other accounts" }, s.accounts.map(card).join(""));
  }

  // ------------------------------------------------------------------ Tool connections
  function tools(ctx) {
    const s = ctx.state, mine = s.tools.filter((t) => t.owner === "Cindro"), brains = s.tools.filter((t) => t.owner !== "Cindro");
    const row = (t) => C.row({ key: "tc-" + t.id, lead: '<span class="cs-icbox">' + I({ "tc-computer": "desktop", "tc-remote": "server", "tc-files": "folder", "tc-ha": "home" }[t.id] || "puzzle", 16) + "</span>", title: esc(t.name), sub: esc(C.n(t.count, "tool") + " · " + t.by + (t.status === "failed" ? " · test failed: " + (t.error || "no answer") : t.status === "testing" ? " · testing…" : t.status === "changed" ? " · changed" : " · working")),
      right: C.btn("Test", ctx.act("tool.test", { id: t.id }), { kind: "ghost", sm: true }) + C.secure(ctx, "tool:" + t.id, C.sw(t.on, ctx.act("tool.toggle", { id: t.id }), t.name)) });
    const changed = s.tools.filter((t) => t.status === "changed");
    const warn = changed.map((t) => C.stile("New tool wants approval", '<p>' + esc(t.name) + ": " + esc(t.change) + "</p>" + '<div class="cs-acts">' + C.btn("Approve the change", ctx.act("tool.approveChange", { id: t.id }), { kind: "amber", sm: true, icon: "check" }) + C.btn("Turn it off", ctx.act("tool.toggle", { id: t.id }), { kind: "dark", sm: true }) + "</div>", { key: "chg-" + t.id, icon: "alert", cls: "cs-nt-amber" })).join("");
    const addons = C.stile("Add-ons", s.addons.map((a) => C.row({ key: "ad-" + a.id, lead: '<span class="cs-icbox">' + I("package", 16) + "</span>", title: esc(a.name), sub: esc(a.about), right: a.installed ? C.btn("Remove", ctx.act("addon.remove", { id: a.id }), { kind: "ghost", sm: true }) : C.secure(ctx, "addon:" + a.id, C.btn("Install", ctx.act("addon.install", { id: a.id }), { kind: "white", sm: true })) })).join(""), { key: "addons", icon: "puzzle" });
    const gw = ctx.detailed ? C.stile("Gateway", C.kv([["Status", "Running · 3 tokens"], ["Last call", "12 s ago"]]), { key: "gw", icon: "server" }) : "";
    return C.setPage(ctx, { sub: "What bots can reach", actions: C.btn("Add a tool", ctx.act("tool.add", { name: "Notion" }), { kind: "dark", sm: true, icon: "plus" }) }, warn + C.stile("Cindro's tools", mine.map(row).join(""), { key: "mine", icon: "wand" }) + C.stile("Brains' own tools", brains.map(row).join(""), { key: "brains", icon: "brain" }) + addons + gw);
  }

  Sim.extendLook("c", { screens: { "set-you": you, "set-modes": modes, "set-voice": voice, "set-bots": bots, "set-bot-brains": brains, "set-memory": memory, "set-skills": skills, "set-routines": routines, "set-chief": chief, "set-accounts": accounts, "set-tools": tools } });
})();
