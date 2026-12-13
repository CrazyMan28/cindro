// Look A · Orbit: Settings, part 1. The settings layer (two rows of chips: section, then page) and the
// You + Bots sections: set-you, set-modes, set-voice, set-bots, set-bot-brains, set-memory, set-skills,
// set-routines, set-chief.
(function () {
  "use strict";
  const Sim = window.Sim, AO = Sim.AO, h = Sim.h, raw = Sim.raw, esc = Sim.esc, fmt = Sim.fmt, I = AO.I;
  const SEC_IC = { You: "user", Bots: "users", Connections: "plug", Permissions: "shield", Vault: "key", "Usage & updates": "chart" };
  const pageName = (ctx, id) => ((ctx.inventory.screens.find((x) => x.id === id) || { name: id }).name || id).replace(/^Settings\s*[·:›-]\s*/, "");

  // The settings layer: section chips, page chips, then the page.
  AO.setPage = function (ctx, body, o) {
    o = o || {};
    const secs = ctx.settingsSections, cur = Object.keys(secs).find((k) => secs[k].includes(ctx.screen)) || "You";
    const nav = h`<nav class="ao-setnav" aria-label="Settings sections"><div class="rowa">${Object.keys(secs).map((k) => raw('<a href="#' + esc(secs[k][0]) + '" class="ao-chip' + (k === cur ? " on" : "") + '" ' + ctx.go(secs[k][0]) + (k === cur ? ' aria-current="true"' : "") + ">" + I(SEC_IC[k] || "settings", 14) + esc(k) + "</a>"))}</div>
      ${secs[cur].length > 1 ? h`<div class="rowb">${secs[cur].map((id) => raw('<a href="#' + esc(id) + '" class="ao-chip' + (id === ctx.screen ? " on" : "") + '" ' + ctx.go(id) + (id === ctx.screen ? ' aria-current="page"' : "") + ">" + esc(pageName(ctx, id)) + "</a>"))}</div>` : ""}</nav>`;
    const ask = o.ask !== false ? raw('<button type="button" class="ao-btn ao-btn-quiet ao-btn-sm" ' + ctx.act("settings.askCindro", { text: "Help me with " + pageName(ctx, ctx.screen).toLowerCase() }) + " " + ctx.go("chat", { bot: "cindro" }) + ">" + I("sparkle", 14) + "<span>Ask Cindro instead</span></button>") : "";
    const level = AO.seg(ctx, "Detail level", ctx.state.settings.level, [["simple", "Simple"], ["detailed", "Detailed"]], "ui.level", (v) => ({ level: v }));
    return AO.layer(ctx, { title: o.title || pageName(ctx, ctx.screen), sub: o.sub || "Settings · " + cur, icon: o.icon || SEC_IC[cur], back: !ctx.isAndroid || ctx.screen !== "set-you", tabs: nav, actions: h`${o.actions || ""}${ctx.isAndroid ? "" : level}${ctx.isAndroid ? "" : ask}`, body: h`<div class="ao-setbody ao-stack">${ctx.state.conn.state !== "online" ? AO.note("Offline: settings show what you had and save when you're back.", "amber", "wifi-off") : ""}${body}</div>` });
  };
  AO.sec = (title, body, icon, extra) => AO.card(title, body, { icon, right: extra });
  const oao = (ctx, label, value, act, argFn, opts) => AO.seg(ctx, label, value, opts || AO.OAO, act, argFn);

  // ------------------------------------------------------------------ You
  function you(ctx) {
    const st = ctx.state.settings;
    const themeSeg = AO.seg(ctx, "Theme", st.theme, [["dark", "Dark"], ["light", "Light"], ["system", "Follow system"]], "settings.set", (v) => ({ key: "theme", value: v }));
    const sw = (key, label) => AO.sw(label, !!st[key], ctx.input("settings.toggle", { key }));
    const body = h`
      ${AO.sec("Look", h`${AO.opt("Theme", "Orbit is made for the dark. Light follows you when you switch.", themeSeg, "moon")}
        ${AO.opt("Level of detail", "Simple keeps words short. Detailed shows tool names, timings and more.", AO.seg(ctx, "Level", st.level, [["simple", "Simple"], ["detailed", "Detailed"]], "ui.level", (v) => ({ level: v })), "sliders")}
        ${AO.opt("Motion", "Follow your system, or keep things still.", AO.seg(ctx, "Motion", st.reducedMotion, [["system", "Follow system"], ["reduce", "Reduce"], ["full", "Full"]], "settings.set", (v) => ({ key: "reducedMotion", value: v })), "sparkle")}`, "eye")}
      ${AO.sec("Start up", h`${AO.opt("Wake up at start", "The face, glow and three quick checks when Cindro opens.", sw("wake", "Wake up at start"), "sun")}
        ${ctx.isWindows ? AO.opt("Start with Windows", "Cindro waits in the tray.", sw("startWithWindows", "Start with Windows"), "windows") : ""}
        ${AO.opt("Notifications", "Also changes it on your other devices.", sw("notifications", "Notifications"), "bell")}
        ${AO.opt("Sounds", "A soft chime when a bot needs you.", sw("sounds", "Sounds"), "volume")}
        ${AO.opt("Summary on Home", "Morning brief and the Now card on Home.", sw("homeSummary", "Summary on Home"), "home")}`, "bolt")}
      ${AO.sec("You", h`<div class="ao-grid-2"><div class="ao-field"><label for="ao-you-name">What bots call you</label><input class="ao-input" id="ao-you-name" value="${ctx.state.user.name}" autocomplete="off" readonly aria-readonly="true"></div><div class="ao-field"><label for="ao-you-tz">Time zone</label><input class="ao-input" id="ao-you-tz" value="Europe/London (it's ${fmt.time(ctx.now)})" readonly aria-readonly="true"></div></div>
        <p class="ao-small" style="margin-top:10px">To change these, tell Cindro: "Call me Samantha".</p>`, "user")}
      ${AO.sec("Everything else", h`<div class="ao-grid-2">${Object.keys(ctx.settingsSections).filter((k) => k !== "You").map((k) => AO.row({ icon: SEC_IC[k], title: k, sub: ctx.settingsSections[k].map((id) => pageName(ctx, id)).join(", "), go: ctx.settingsSections[k][0], goAttrs: ctx.go(ctx.settingsSections[k][0]), right: I("chevron-right", 16) }))}</div>`, "grid")}`;
    return AO.setPage(ctx, body, { title: "Settings", sub: "You · how Cindro looks and starts" });
  }

  // ------------------------------------------------------------------ Modes
  function modes(ctx) {
    const m = ctx.state.modes, cur = ctx.sel.mode();
    const body = h`
      <section class="ao-card ao-glass blue"><div class="ao-card-head"><span class="ao-row-ic">${I("moon", 18)}</span><div class="ao-grow"><h3 class="ao-h3">${cur.text}</h3><p class="ao-small">${cur.reason || ""}</p></div>${m.override ? AO.btn("Back to the schedule", ctx.act("mode.clearOverride"), "", "undo", "ao-btn-sm") : AO.btn("End now", ctx.act("mode.end"), "", "x", "ao-btn-sm")}</div>
        <div class="ao-btns">${m.list.map((x) => AO.btn(x.name + " for 1 hour", ctx.act("mode.switch", { id: x.id, name: x.name, minutes: 60 }), m.active === x.name ? "primary" : "", null, "ao-btn-sm"))}</div></section>
      <div class="ao-grid">${m.list.map((x) => h`<section class="${"ao-card ao-glass" + (m.active === x.name ? " blue" : "")}" data-key="${"md-" + x.id}"><div class="ao-card-head"><h3 class="ao-h3 ao-grow">${x.name}</h3>${m.active === x.name ? AO.tag("On now", "blue") : ""}</div><p class="ao-small">${I("clock", 12)} ${x.when}</p><ul class="ao-willlist">${x.rules.map((r) => h`<li>${I("check", 13)}${r}</li>`)}</ul>
        <form class="ao-inline-form" style="margin-top:10px" ${ctx.act("mode.edit", { id: x.id })}><label class="ao-sr" for="${"mr-" + x.id}">Add a rule to ${x.name}</label><input class="ao-input" id="${"mr-" + x.id}" name="rule" placeholder="Add a rule, like: Echo may call Mom" autocomplete="off"><button type="submit" class="ao-btn ao-btn-sm">Add</button></form></section>`)}</div>
      ${AO.sec("Phone signals", AO.opt("Use your phone to switch modes", "Driving and Do Not Disturb on your Pixel switch modes here too.", AO.sw("Use phone signals", m.phoneSignals, ctx.input("mode.phoneSignals")), "phone"), "phone")}
      ${AO.sec("New mode", h`<form class="ao-inline-form" ${ctx.act("mode.add")}><label class="ao-sr" for="ao-md-n">Name</label><input class="ao-input" id="ao-md-n" name="name" placeholder="Name, like Gym" autocomplete="off"><label class="ao-sr" for="ao-md-w">When</label><input class="ao-input" id="ao-md-w" name="when" placeholder="When, like Mon and Wed 6 pm" autocomplete="off"><button type="submit" class="ao-btn ao-btn-primary">${I("plus", 14)}Add</button></form>`, "plus")}`;
    return AO.setPage(ctx, body);
  }

  // ------------------------------------------------------------------ Voice
  function voice(ctx) {
    const v = ctx.state.voice, view = ctx.state.ui.view, def = view.defVoice || v.default, rec = view.clone || "idle";
    const lib = h`<div class="ao-grid-3">${v.library.map((x) => h`<section class="${"ao-card ao-glass" + (def === x.name ? " blue" : "")}" data-key="${x.id}"><div class="ao-card-head"><span class="ao-row-ic">${I(x.kind === "clone" ? "user" : "volume", 18)}</span><h3 class="ao-h3 ao-grow">${x.name}</h3>${def === x.name ? AO.tag("Default", "blue") : ""}</div><p class="ao-small">${x.tone} · ${x.kind}</p><div class="ao-btns" style="margin-top:10px">${AO.btn("Play", ctx.act("ui.toast", { text: "Playing " + x.name }), "", "play", "ao-btn-sm")}${def === x.name ? "" : AO.btn("Make default", ctx.act("ui.tab", { key: "defVoice", value: x.name }), "quiet", null, "ao-btn-sm")}</div></section>`)}</div>`;
    const clone = rec === "recording" ? h`<div class="ao-note green" style="align-items:center">${I("mic", 18)}<span class="ao-grow">Recording… read this out loud: <b>"The quick brown fox jumps over the lazy dog, and then naps in the warm sun."</b></span><span class="ao-meter" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span></div><div class="ao-btns">${AO.btn("Stop", ctx.act("ui.tab", { key: "clone", value: "done" }), "primary", "stop")}${AO.btn("Cancel", ctx.act("ui.tab", { key: "clone", value: "idle" }), "quiet")}</div>`
      : rec === "done" ? h`<div class="ao-note green">${I("check", 16)}<span>Got 21 seconds. Your clone is ready to try.</span></div><div class="ao-btns">${AO.btn("Save clone", ctx.act("ui.tab", { key: "clone", value: "idle" }), "primary", "check")}${AO.btn("Record again", ctx.act("ui.tab", { key: "clone", value: "recording" }), "quiet", "refresh")}</div>`
      : ctx.state.sim.noMic ? AO.note("No microphone found. Plug one in, or pick an audio file instead.", "red", "mic-off")
      : h`<p class="ao-p">About 20 seconds of you reading a short text. It stays on your Core.</p><div class="ao-btns" style="margin-top:10px">${AO.btn("Record a clone", ctx.act("ui.tab", { key: "clone", value: "recording" }), "primary", "mic")}${AO.btn("Pick a file", ctx.act("ui.toast", { text: "Pick an audio file (MP3 or WAV)" }), "", "file")}</div>`;
    const body = h`${AO.sec("Voices", lib, "volume")}${AO.sec("Your voice clone", clone, "user")}
      ${AO.sec("Each bot's voice", h`<div class="ao-list">${ctx.sel.bots().map((b) => AO.row({ face: String(ctx.faceFor(b, 28)), title: b.name, sub: b.voice, right: String(AO.btn("Change", ctx.act("studio.open", { bot: b.id }), "quiet", null, "ao-btn-sm")), key: "bv-" + b.id }))}</div>`, "users")}
      ${AO.sec("Phone calls", h`<div class="ao-list">${v.callVoices.map((c) => AO.row({ icon: "call", title: c.line, sub: c.voice + " · speed " + c.speed + "×", key: c.line }))}</div>`, "call")}
      ${AO.sec("Talking", h`${AO.opt("“Hey Cindro”", ctx.isAndroid ? "Listen for the wake word on this phone. A small notice stays up while it listens." : "Works on your Android phone.", AO.sw("Hey Cindro", v.wakeWord, ctx.input("voice.wakeWord"), ctx.isWindows), "mic")}
        ${AO.opt("How chatty", "How much bots say out loud.", AO.seg(ctx, "Chattiness", view.chatty || v.chattiness, [["Quiet", "Quiet"], ["Balanced", "Balanced"], ["Chatty", "Chatty"]], "ui.tab", (x) => ({ key: "chatty", value: x })), "message")}`, "volume")}`;
    return AO.setPage(ctx, body);
  }

  // ------------------------------------------------------------------ Bots
  function bots(ctx) {
    const s = ctx.state, bs = ctx.sel.bots(), MODES = s.permissions.modes;
    const row = (b) => h`<div class="ao-opt" data-key="${"sb-" + b.id}">${ctx.faceFor(b, 36)}<div class="ao-row-main"><strong>${b.name}</strong><span>${b.role} · works in ${b.mode} mode</span></div>
      <div class="ao-row-right" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">${AO.secure(ctx, "stage:" + b.id, h`<div class="ao-seg" role="group" aria-label="${b.name + " stage"}">${["Watch", "Assist", "Trusted"].map((x, i, arr) => raw('<button type="button" aria-pressed="' + (b.stage === x) + '" ' + ctx.act("bot.stage", { bot: b.id, dir: arr.indexOf(x) > arr.indexOf(b.stage) ? "up" : "down" }) + ">" + x + "</button>"))}</div>`)}
        ${AO.a(ctx, "bot-panel", { bot: b.id }, "<span>Open</span>", "ao-btn ao-btn-sm")}</div></div>`;
    const links = s.settings.bots.links, holds = s.settings.bots.holds, threads = s.settings.bots.threads;
    const body = h`
      ${AO.note("Watch: only looks. Assist: does things you OK. Trusted: does routine things on its own. Raising a stage needs your fingerprint.", "", "info")}
      ${AO.sec("Your bots", h`${bs.map(row)}`, "users")}
      ${AO.sec("Bot modes", h`${bs.map((b) => AO.opt(b.name, "How it asks before acting", AO.secure(ctx, "botmode:" + b.id, AO.seg(ctx, b.name + " mode", b.mode, MODES.map((m) => [m, m]), "policy.botMode", (m) => ({ bot: b.id, mode: m }))), null, "bm-" + b.id))}`, "shield")}
      ${AO.sec("Teammates", h`<div class="ao-list">${links.map((l) => AO.row({ icon: "link", title: l.text, sub: ctx.sel.bot(l.a).name + " ↔ " + ctx.sel.bot(l.b).name }))}</div><div class="ao-btns" style="margin-top:10px">${AO.btn("Let Atlas hand off to Echo", ctx.act("bot.link", { a: "atlas", b: "echo" }), "", "plus", "ao-btn-sm")}</div>`, "link")}
      ${ctx.detailed ? AO.sec("Behind the scenes", h`<div class="ao-list">${holds.map((x) => AO.row({ icon: "lock", title: ctx.sel.bot(x.bot).name + " holds " + x.what, right: String(AO.btn("Release", ctx.act("bot.release", { id: x.id }), "", null, "ao-btn-sm")), key: x.id }))}${threads.map((t) => AO.row({ icon: "message", title: t.text, sub: ctx.sel.bot(t.a).name + " → " + ctx.sel.bot(t.b).name }))}</div>`, "layers") : ""}
      ${ctx.sel.archived().length ? AO.sec("Archived", h`<div class="ao-list">${ctx.sel.archived().map((b) => AO.row({ face: String(ctx.face(b.color, b.body, "sleeping", 28, { label: b.name })), title: b.name, sub: b.role, right: String(AO.btn("Restore", ctx.act("bot.restore", { bot: b.id }), "", "undo", "ao-btn-sm")) }))}</div>`, "box") : ""}`;
    return AO.setPage(ctx, body, { actions: AO.btn("Hire a bot", ctx.act("hire.open", {}), "primary", "plus", "ao-btn-sm") });
  }

  // ------------------------------------------------------------------ Brains
  const PROVIDERS = ["ChatGPT · GPT-5", "ChatGPT · GPT-5 mini", "Claude · Sonnet", "Claude Code", "Codex · GPT-5", "Mistral · Small", "Local · llama3.1"];
  function brains(ctx) {
    const bs = ctx.sel.bots(), bid = ctx.state.ui.view.brainBot || ctx.params.bot || "forge", b = ctx.sel.bot(bid) || bs[0];
    const slot = ctx.state.ui.view.brainSlot || "chat";
    const cur = b.brain[slot];
    const hint = (p) => /GPT-5|Claude|Sonnet/.test(p) ? "Can see images · Long context" : /Mistral/.test(p) ? "Text only · Fast" : /llama/.test(p) ? "Runs on your PC · Text only" : "Writes code";
    const t = b.brainTest;
    const body = h`
      <div class="ao-btns" role="group" aria-label="Bot">${bs.map((x) => raw('<button type="button" class="ao-chip' + (x.id === b.id ? " on" : "") + '" aria-pressed="' + (x.id === b.id) + '" ' + ctx.act("ui.tab", { key: "brainBot", value: x.id }) + ">" + ctx.faceFor(x, 18, { label: "" }) + esc(x.name) + "</button>"))}</div>
      <section class="ao-card ao-glass"><div class="ao-card-head">${AO.faceRing(ctx, b, 36)}<h3 class="ao-h3 ao-grow">${b.name}'s brains</h3>${AO.seg(ctx, "Which brain", slot, [["chat", "Chat"], ["work", "Work"], ["phone", "Phone"]], "ui.tab", (v) => ({ key: "brainSlot", value: v }))}</div>
        <p class="ao-small" style="margin-bottom:10px">${{ chat: "Talks with you.", work: "Does the tasks.", phone: "Speaks on calls. Fast and short." }[slot]}</p>
        <div class="ao-list">${PROVIDERS.map((p) => raw('<button type="button" class="ao-row" aria-pressed="' + (p === cur) + '" ' + ctx.act("bot.brain", { bot: b.id, slot, value: p }) + '><span class="ao-row-ic">' + I(p === cur ? "check-circle" : "circle", 18) + '</span><span class="ao-row-main"><strong>' + esc(p) + "</strong><span>" + esc(hint(p)) + "</span></span></button>"))}</div>
        ${AO.opt("Effort", "More effort thinks longer.", AO.seg(ctx, "Effort", b.effort || "medium", [["low", "Low"], ["medium", "Medium"], ["high", "High"]], "bot.brainEffort", (v) => ({ bot: b.id, value: v })), "sliders")}
        ${AO.opt("If it's busy or out of credit", "Fallback: " + (b.fallback || "ChatGPT · GPT-5 mini"), AO.btn("Use GPT-5 mini", ctx.act("bot.brainFallback", { bot: b.id, value: "ChatGPT · GPT-5 mini" }), "", null, "ao-btn-sm"), "route")}
        <div class="ao-btns" style="margin-top:12px">${AO.btn(t && t.state === "testing" ? "Testing…" : "Test it", ctx.act("bot.brainTest", { bot: b.id }), "primary", t && t.state === "testing" ? "spinner" : "play")}${AO.btn("Use default", ctx.act("bot.brainDefault", { bot: b.id }), "quiet")}</div>
        ${t && t.state === "ok" ? AO.note(t.text, "green", "check-circle") : ""}${t && t.state === "failed" ? h`${AO.note(t.text, "red", "alert")}<div class="ao-btns" style="margin-top:8px">${AO.btn(t.fix, ctx.act(t.act, t.arg), "primary", null, "ao-btn-sm")}</div>` : ""}</section>`;
    return AO.setPage(ctx, body);
  }

  // ------------------------------------------------------------------ Memory
  function memory(ctx) {
    const s = ctx.state, q = (s.ui.view.memQ || "").toLowerCase(), ms = s.memories.filter((m) => !q || m.text.toLowerCase().includes(q)), st = s.memoryStats;
    const editing = s.ui.view.memEdit;
    const row = (m) => editing === m.id ? h`<form class="ao-inline-form" data-key="${m.id}" style="padding:8px 0" ${ctx.act("memory.edit", { id: m.id })}><label class="ao-sr" for="${"me-" + m.id}">Edit memory</label><input class="ao-input" id="${"me-" + m.id}" name="text" value="${m.text}" data-keep autocomplete="off"><button type="submit" class="ao-btn ao-btn-primary ao-btn-sm">Save</button>${AO.btn("Done", ctx.act("ui.tab", { key: "memEdit", value: "" }), "quiet", null, "ao-btn-sm")}</form>`
      : AO.row({ icon: m.pinned ? "pin" : "memory", title: m.text, sub: (m.bot === "shared" ? "Shared" : ctx.sel.bot(m.bot) ? ctx.sel.bot(m.bot).name : m.bot) + " · " + m.source, right: String(AO.ibtn("pin", m.pinned ? "Unpin" : "Pin", ctx.act("memory.pin", { id: m.id }))) + String(AO.ibtn("edit", "Edit", ctx.act("ui.tab", { key: "memEdit", value: m.id }))) + String(AO.ibtn("share", "Share with every bot", ctx.act("memory.share", { id: m.id, bot: "shared" }))) + String(AO.ibtn("trash", "Forget", ctx.act("memory.forget", { id: m.id }))), key: m.id });
    const body = h`
      <form ${ctx.act("ui.tab", { key: "memQ" })} role="search"><label class="ao-sr" for="ao-memq">Search memories</label><input class="ao-input" id="ao-memq" type="search" name="value" value="${s.ui.view.memQ || ""}" placeholder="Search what your bots remember" autocomplete="off" ${ctx.input("ui.tab", { key: "memQ" })}></form>
      ${AO.sec("Memories · " + ms.length, ms.length ? h`<div class="ao-list">${ms.map(row)}</div>` : AO.empty("memory", q ? "Nothing matches" : "No memories yet", "Bots remember what you tell them. You approve each one."), "memory")}
      ${AO.sec("Add one", h`<form class="ao-inline-form" ${ctx.act("memory.add", { bot: "shared" })}><label class="ao-sr" for="ao-memadd">Something to remember</label><input class="ao-input" id="ao-memadd" name="text" placeholder="Something every bot should know" autocomplete="off"><button type="submit" class="ao-btn ao-btn-primary">${I("plus", 14)}Add</button></form>`, "plus")}
      ${AO.sec("Overnight tidy-up", h`${AO.opt("Dreaming", st.dreaming.when + " · " + st.dreaming.lastRun, AO.sw("Dreaming", st.dreaming.on, ctx.input("memory.dreaming")), "moon")}${ctx.detailed ? AO.opt("Context", st.context.used + "% of " + st.context.of + " used · compacted " + st.context.compactions + " times today", AO.bar(st.context.used / 100), "layers") : ""}`, "moon")}
      ${AO.sec("Take it with you", h`<div class="ao-btns">${AO.btn(st.exporting ? "Exporting…" : "Export memories", ctx.act("memory.export", {}), "", st.exporting ? "spinner" : "download")}</div>`, "download")}`;
    return AO.setPage(ctx, body);
  }

  // ------------------------------------------------------------------ Skills
  function skills(ctx) {
    const s = ctx.state, open = s.ui.view.skillOpen && s.skills.find((k) => k.id === s.ui.view.skillOpen);
    const act = s.skills.filter((k) => !k.archived), arch = s.skills.filter((k) => k.archived);
    const detail = open ? h`<section class="ao-card ao-glass blue" data-key="skill-detail"><div class="ao-card-head"><span class="ao-row-ic">${I("wand", 18)}</span><div class="ao-grow"><h3 class="ao-h3">${open.name} · version ${open.version}</h3><p class="ao-small">${open.about}</p></div>${AO.ibtn("x", "Close", ctx.act("ui.tab", { key: "skillOpen", value: "" }))}</div>
      <form ${ctx.act("skill.edit", { id: open.id })}><label class="ao-sr" for="ao-skbody">Skill text</label><textarea class="ao-input ao-mono" id="ao-skbody" name="body" rows="7" data-keep>${open.body || "# " + open.name + "\n\n" + open.about}</textarea><div class="ao-btns" style="margin-top:10px"><button type="submit" class="ao-btn ao-btn-primary">${I("check", 14)}Save</button>${AO.btn("Ask " + (ctx.sel.bot(open.bots[0]) || { name: "Cindro" }).name + " to improve it", ctx.act("skill.improve", { id: open.id }), "", "sparkle")}</div></form>
      ${open.history ? h`<div class="ao-list" style="margin-top:10px">${open.history.map((x) => AO.row({ icon: "history", title: "Version " + x.version, sub: x.at + " · " + x.by, right: x.version === open.version ? '<span class="ao-tag blue">Now</span>' : String(AO.btn("Roll back", ctx.act("skill.rollback", { id: open.id, version: x.version }), "quiet", null, "ao-btn-sm")) }))}</div>` : ""}</section>` : "";
    const body = h`${detail}
      ${AO.sec("Skills", h`<div class="ao-list">${act.map((k) => AO.row({ icon: "wand", title: k.name, sub: k.about + " · " + k.origin + " · v" + k.version + " · " + k.bots.map((x) => (ctx.sel.bot(x) || { name: x }).name).join(", "), right: (k.active ? '<span class="ao-tag green">On</span> ' : String(AO.btn("Turn on", ctx.act("skill.activate", { id: k.id }), "", null, "ao-btn-sm"))) + String(AO.btn("Open", ctx.act("ui.tab", { key: "skillOpen", value: k.id }), "quiet", null, "ao-btn-sm")), key: k.id }))}</div>`, "wand")}
      ${AO.sec("Commands", h`<div class="ao-list">${s.commands.map((c) => AO.row({ icon: "terminal", title: c.name, sub: c.about + " · " + c.by, key: c.name }))}</div><form class="ao-inline-form" style="margin-top:10px" ${ctx.act("command.create")}><label class="ao-sr" for="ao-cmdn">Command name</label><input class="ao-input" id="ao-cmdn" name="name" placeholder="/name" autocomplete="off"><label class="ao-sr" for="ao-cmda">What it does</label><input class="ao-input" id="ao-cmda" name="about" placeholder="What it does" autocomplete="off"><button type="submit" class="ao-btn">${I("plus", 14)}Add</button></form>`, "terminal")}
      ${arch.length ? AO.sec("Archived", h`<div class="ao-list">${arch.map((k) => AO.row({ icon: "box", title: k.name, sub: k.about, right: String(AO.btn("Bring back", ctx.act("skill.unarchive", { id: k.id }), "", null, "ao-btn-sm")) }))}</div>`, "box") : ""}`;
    return AO.setPage(ctx, body);
  }

  // ------------------------------------------------------------------ Routines
  function routines(ctx) {
    const s = ctx.state, rs = s.routines;
    const row = (r) => {
      const b = ctx.sel.bot(r.bot), wh = r.webhook && r.webhook.reveal;
      return h`<section class="ao-card ao-glass" data-key="${r.id}"><div class="ao-card-head">${b ? ctx.faceFor(b, 32) : ""}<div class="ao-grow"><h3 class="ao-h3">${r.name}</h3><p class="ao-small">${r.when} · ${b ? b.name : ""}${r.on && r.nextAt ? " · next " + fmt.in(r.nextAt) : ""}</p></div>${AO.sw((r.on ? "Turn off " : "Turn on ") + r.name, r.on, ctx.input("routine.toggle", { id: r.id }))}</div>
        <div class="ao-btns">${AO.btn("Run now", ctx.act("routine.runNow", { id: r.id }), "", "play", "ao-btn-sm")}${AO.btn("Remove", ctx.act("routine.remove", { id: r.id }), "quiet", "trash", "ao-btn-sm")}${r.webhook && !ctx.hidden("webhook-token") ? AO.btn(r.webhook.shown ? "Make a new address" : "Show the address once", ctx.act(r.webhook.shown ? "routine.webhookNew" : "routine.webhook", { id: r.id }), "quiet", "link", "ao-btn-sm") : ""}</div>
        ${wh ? h`<div class="ao-note amber" style="margin-top:10px">${I("key", 16)}<span class="ao-grow">Shown once. Copy it now.<br><span class="ao-mono">${wh.url}</span></span>${raw('<button type="button" class="ao-btn ao-btn-sm" ' + ctx.copy(wh.url) + ">" + I("copy", 14) + "<span>Copy</span></button>")}</div>` : ""}</section>`;
    };
    const body = h`${rs.length ? h`<div class="ao-stack">${rs.map(row)}</div>` : AO.empty("clock", "No routines", "Ask a bot to do something every day, and it shows up here.")}
      ${AO.sec("New routine", h`<form class="ao-inline-form" ${ctx.act("routine.add", { bot: "cindro" })}><label class="ao-sr" for="ao-rn">What</label><input class="ao-input" id="ao-rn" name="name" placeholder="What, like Water the plants" autocomplete="off"><label class="ao-sr" for="ao-rw">When</label><input class="ao-input" id="ao-rw" name="when" placeholder="When, like Sundays 10 am" autocomplete="off"><button type="submit" class="ao-btn ao-btn-primary">${I("plus", 14)}Add</button></form><p class="ao-small" style="margin-top:8px">Times are in your time zone (Europe/London).</p>`, "plus")}`;
    return AO.setPage(ctx, body);
  }

  // ------------------------------------------------------------------ Chief of staff
  function chief(ctx) {
    const c = ctx.state.settings.chief;
    const set = (patch) => ctx.act("settings.set", { key: "chief", value: Object.assign({}, c, patch) });
    const body = h`
      <section class="${"ao-card ao-glass" + (c.paused ? " amber" : " blue")}"><div class="ao-card-head">${AO.faceRing(ctx, ctx.sel.bot("cindro"), 40)}<div class="ao-grow"><h3 class="ao-h3">Cindro watches out for you</h3><p class="ao-small">${c.paused ? "Paused" : "On"} · last check-in ${fmt.ago(c.lastCheckIn)}</p></div>${AO.seg(ctx, "Chief of staff", c.on ? "on" : "off", [["off", "Off"], ["on", "On"]], "settings.set", (v) => ({ key: "chief", value: Object.assign({}, c, { on: v === "on" }) }))}</div>
        <div class="ao-btns">${AO.btn("Check in now", ctx.act("brief.runNow"), "primary", "refresh", "ao-btn-sm")}${AO.btn(c.paused ? "Resume" : "Pause for today", set({ paused: !c.paused }), "", c.paused ? "play" : "pause", "ao-btn-sm")}</div></section>
      ${AO.sec("What gets through", h`${Object.keys(c.levels).map((k) => AO.opt(k, null, AO.seg(ctx, k, c.levels[k], [["Off", "Off"], ["Changes only", "Changes"], ["Important only", "Important"], ["Everything", "All"]], "settings.set", (v) => ({ key: "chief", value: Object.assign({}, c, { levels: Object.assign({}, c.levels, { [k]: v }) }) })), null, "lv-" + k))}`, "filter")}
      ${AO.sec("VIPs", h`<div class="ao-btns">${c.vips.map((v) => AO.chip(v + " ✕", set({ vips: c.vips.filter((x) => x !== v) }), true))}</div><p class="ao-small" style="margin-top:8px">VIPs break quiet hours. Tap one to remove it.</p><div class="ao-btns" style="margin-top:8px">${["Priya", "Jordan"].filter((x) => !c.vips.includes(x)).map((x) => AO.btn("Add " + x, set({ vips: c.vips.concat([x]) }), "", "plus", "ao-btn-sm"))}</div>`, "star")}
      ${AO.sec("Standing orders", h`<div class="ao-list">${c.orders.map((o) => AO.row({ icon: "shield-check", title: "“" + o.text + "”", sub: o.state === "active" ? "Approved with your fingerprint · changing it asks again" : o.state, key: o.id }))}</div><p class="ao-small" style="margin-top:8px">Standing orders are exact words you approved. Ask Cindro to add one.</p>`, "note")}
      ${AO.sec("Open loops", h`<div class="ao-list">${c.loops.map((l) => AO.row({ icon: "circle", title: l.text, right: String(AO.btn("Close", set({ loops: c.loops.filter((x) => x.id !== l.id) }), "quiet", "check", "ao-btn-sm")), key: l.id }))}</div>`, "refresh")}`;
    return AO.setPage(ctx, body);
  }

  Sim.extendLook("a", { screens: { "set-you": you, "set-modes": modes, "set-voice": voice, "set-bots": bots, "set-bot-brains": brains, "set-memory": memory, "set-skills": skills, "set-routines": routines, "set-chief": chief } });
})();
