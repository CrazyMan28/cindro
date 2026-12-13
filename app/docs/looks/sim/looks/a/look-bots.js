// Look A · Orbit: the team. bots (a constellation of faces), bot-panel (a bot's room), bot-studio.
(function () {
  "use strict";
  const Sim = window.Sim, AO = Sim.AO, h = Sim.h, raw = Sim.raw, esc = Sim.esc, fmt = Sim.fmt, I = AO.I;
  const STATE_WORD = { idle: "Ready", listening: "Listening", thinking: "Thinking", talking: "Talking", working: "Working", happy: "Happy", surprised: "Surprised", blocked: "Stuck", alert: "Alert", sleeping: "Asleep", offline: "Offline", approval: "Needs your OK", using_tool: "Using a tool" };
  const PERS = [["calm", "Calm & direct"], ["dry", "Dry & funny"], ["curious", "Curious"], ["dramatic", "Big & dramatic"], ["shy", "Shy & careful"], ["warm", "Warm & encouraging"], ["steady", "Steady"], ["zippy", "Quick & zippy"]];
  const BODIES = ["blob", "star", "flower", "drop", "circle", "cloud", "clover"];
  const SWATCHES = ["#f4f4f5", "#ff9f1c", "#3b82f6", "#f472b6", "#2dd4bf", "#22c55e", "#a855f7", "#ef4444", "#facc15", "#38bdf8"];

  // ------------------------------------------------------------------ bots
  function botsScreen(ctx) {
    const s = ctx.state, bots = ctx.sel.bots(), arch = ctx.sel.archived(), phone = ctx.isAndroid || ctx.compact;
    const sug = s.suggestions.filter((x) => !x.hidden);
    const card = (b, i) => {
      const a = ctx.sel.activity(b.id), st = Sim.faceState(b.id);
      const slow = a.tone === "live" && b.rt.thinking && b.rt.since && ctx.now - b.rt.since > 30000;
      return h`<section class="${"ao-botcard ao-glass ao-rise" + (b.executive ? " exec" : "")}" style="${"--d:" + i}" data-key="${"bc-" + b.id}">
        ${raw('<button type="button" class="ao-face-btn" ' + ctx.act("bot.trick", { bot: b.id }) + ' aria-label="' + esc("Poke " + b.name) + '" title="Tap for a trick">')}${AO.bub(ctx, b, phone ? 54 : 70, "", "ao-bob")}${raw("</button>")}
        <div class="ao-grow" style="min-width:0"><div style="display:flex;gap:8px;align-items:center"><h3 class="ao-h3">${b.name}</h3>${b.executive ? AO.tag("Executive", "violet") : ""}${b.pinned ? raw('<span class="ao-mut" title="Pinned">' + I("pin", 13) + "</span>") : ""}</div>
          <p class="ao-small">${b.role}${(STATE_WORD[st] || st) === a.text ? "" : " · " + (STATE_WORD[st] || st)}</p><p class="${AO.toneCls(a.tone)}" style="font-size:13.5px;margin-top:4px">${slow ? "Still working · " + fmt.dur((ctx.now - b.rt.since) / 1000) : a.text}</p>
          <div class="ao-btns" style="margin-top:10px">${AO.a(ctx, "chat", { bot: b.id }, I("message", 14) + "<span>Chat</span>", "ao-btn ao-btn-primary ao-btn-sm")}${AO.a(ctx, "bot-panel", { bot: b.id }, "<span>Open</span>", "ao-btn ao-btn-sm")}
            ${b.executive ? "" : AO.btn(b.pinned ? "Unpin" : "Pin", ctx.act("bot.pin", { bot: b.id, on: !b.pinned }), "quiet", "pin", "ao-btn-sm")}${b.executive ? "" : AO.btn("Archive", ctx.act("bot.archive", { bot: b.id }), "quiet", "box", "ao-btn-sm")}</div></div></section>`;
    };
    const offline = s.conn.state !== "online";
    const body = h`<div class="ao-stack" ${ctx.feature("A.bots-team", "P.bot-faces")}>
      ${offline ? AO.note("Showing your team as of " + fmt.ago(s.conn.lastOnline) + ". Faces update when you're back online.", "amber", "wifi-off") : ""}
      ${sug.map((x) => h`<div class="ao-card ao-glass violet" data-key="${x.id}" style="display:flex;gap:14px;align-items:center;flex-wrap:wrap">${ctx.face(x.proposal.color, x.proposal.body, "idle", 46, { label: x.proposal.name })}<div class="ao-grow" style="flex:1 1 200px"><strong class="ao-h3" style="display:block">${x.text}</strong><span class="ao-small">${x.why}</span></div>${AO.btn("Meet " + x.proposal.name, ctx.act("hire.open", { id: x.id }), "primary", "sparkle")}${AO.btn("Hide", ctx.act("suggestion.hide", { id: x.id }), "quiet")}</div>`)}
      ${bots.length <= 1 ? AO.empty("users", "It's just you and Cindro", "Hire a bot for a job you'd hand to an assistant: email, coding, calls, research.", AO.btn("Hire a bot", ctx.act("hire.open", {}), "primary", "plus")) : ""}
      <div class="ao-grid" style="${phone ? "" : "grid-template-columns:repeat(2,1fr)"}">${bots.map(card)}</div>
      ${arch.length ? h`<div class="ao-sec">${AO.cap("Archived")}</div><div class="ao-list">${arch.map((b) => AO.row({ face: String(ctx.face(b.color, b.body, "sleeping", 34, { label: b.name })), title: b.name, sub: b.role + " · chats, memory and files are kept", right: String(AO.btn("Restore", ctx.act("bot.restore", { bot: b.id }), "", "undo", "ao-btn-sm")), key: "ar-" + b.id }))}</div>` : ""}</div>`;
    return AO.layer(ctx, { title: "Your team", sub: bots.length + " bots · tap a face for a trick", icon: "users", back: !ctx.isAndroid, actions: AO.btn("Hire a bot", ctx.act("hire.open", {}), "primary", "plus", "ao-btn-sm"), body });
  }

  // ------------------------------------------------------------------ bot panel
  function panel(ctx) {
    const s = ctx.state, b = ctx.sel.bot(ctx.params.bot || "atlas") || ctx.sel.bot("atlas"), phone = ctx.isAndroid || ctx.compact;
    const tab = s.ui.view["panel-" + b.id] || "activity";
    const a = ctx.sel.activity(b.id);
    const tabs = h`<div class="ao-seg" role="tablist" aria-label="Sections">${[["activity", "Activity"], ["tasks", "Tasks"], ["library", "Library"]].map((t) => raw('<button type="button" role="tab" aria-selected="' + (tab === t[0]) + '" aria-pressed="' + (tab === t[0]) + '" ' + ctx.act("ui.tab", { key: "panel-" + b.id, value: t[0] }) + ">" + t[1] + "</button>"))}</div>`;
    let body;
    if (tab === "activity") {
      const items = s.actionHistory.filter((x) => x.bot === b.id);
      const tone = (st) => /done/.test(st) ? "green" : /OK|waiting/.test(st) ? "amber" : /denied|failed|expired|cancel/.test(st) ? "red" : /running|checking/.test(st) ? "blue" : "";
      body = items.length ? h`<ol class="ao-timeline">${items.map((x) => h`<li data-key="${x.id}"><span class="${"dot " + tone(x.state)}"></span><div class="ao-grow"><strong>${x.text}</strong><span class="ao-small" style="display:block">${x.state} · ${fmt.ago(x.at)}</span></div>${x.cancellable && x.state !== "cancelled" ? AO.btn("Cancel", ctx.act("action.cancel", { id: x.id }), "quiet", null, "ao-btn-sm") : ""}</li>`)}</ol>` : AO.empty("history", "Nothing yet today", b.name + "'s actions show up here, with what you said yes or no to.");
    } else if (tab === "tasks") {
      const js = ctx.sel.jobsFor(b.id);
      body = js.length ? h`<div class="ao-stack">${js.map((j) => AO.jobCard(ctx, j, { steps: false }))}</div>` : AO.empty("task", "No tasks", "Ask " + b.name + " for something and it shows up here.");
    } else {
      const mems = s.memories.filter((m) => m.bot === b.id || m.bot === "shared").slice(0, 5), notes = s.notes.filter((n) => n.bot === b.id), files = s.files[b.id] || [], skills = s.skills.filter((k) => (k.bots || []).includes(b.id)), app = ctx.sel.botApp(b.id);
      body = h`<div class="ao-grid">
        ${AO.card("Memory", h`<div class="ao-list">${mems.map((m) => AO.row({ icon: m.pinned ? "pin" : "memory", title: m.text, sub: (m.bot === "shared" ? "Shared · " : "") + m.source, key: m.id }))}</div>${raw('<a href="#set-memory" class="ao-btn ao-btn-quiet ao-btn-sm" ' + ctx.go("set-memory") + ">All memories</a>")}`, { icon: "memory" })}
        ${AO.card("Notes", h`<div class="ao-list">${notes.length ? notes.map((n) => AO.row({ icon: "note", title: n.title, sub: n.text, key: n.id })) : h`<p class="ao-small">No notes yet.</p>`}</div><form class="ao-inline-form" style="margin-top:10px" ${ctx.act("note.add", { bot: b.id })}><label class="ao-sr" for="${"nt-" + b.id}">New note</label><input class="ao-input" id="${"nt-" + b.id}" name="title" placeholder="Add a note" autocomplete="off"><button type="submit" class="ao-btn">${I("plus", 14)}Add</button></form>`, { icon: "note" })}
        ${AO.card("Files", h`<p class="ao-small" style="margin-bottom:8px">${I("folder", 12)} ${b.folder}</p><div class="ao-list">${files.map((f) => AO.row({ icon: f.folder ? "folder" : "file", title: f.name, sub: (f.folder ? "Folder" : f.size) + " · " + fmt.ago(f.at) + (f.conflict ? " · changed in two places" : ""), right: f.folder ? "" : String(AO.ibtn("download", "Download " + f.name, ctx.act("file.download", { name: f.name }))), key: "f-" + f.name }))}</div><div class="ao-btns" style="margin-top:10px">${AO.btn("Upload", ctx.act("file.upload", { bot: b.id, name: "photo-2041.jpg" }), "", "upload", "ao-btn-sm")}</div>`, { icon: "folder" })}
        ${AO.card("Skills", skills.length ? h`<div class="ao-list">${skills.map((k) => AO.row({ icon: "wand", title: k.name, sub: k.about, key: k.id }))}</div>` : h`<p class="ao-small">No skills of its own yet.</p>`, { icon: "wand" })}
        ${AO.card("Its app", app && app.state !== "none" ? h`<p class="ao-p">${app.name} · ${app.rows.length} rows</p><div class="ao-btns" style="margin-top:10px">${AO.a(ctx, "stage-app", { bot: b.id }, "<span>Open the app</span>", "ao-btn ao-btn-sm ao-btn-primary")}</div>` : h`<p class="ao-small">${b.name} hasn't built its app yet.</p><div class="ao-btns" style="margin-top:10px">${AO.btn("Ask " + b.name + " to build one", ctx.act("app.askChange", { bot: b.id, text: "Build me a small app" }), "", "wand", "ao-btn-sm")}</div>`, { icon: "app-window" })}
        ${AO.card("Its computer", h`${raw('<a href="#stage-computer" ' + ctx.go("stage-computer", { bot: b.id }) + ' style="display:block;text-decoration:none;color:inherit" aria-label="Open its computer">')}${AO.screenView(ctx, { style: "aspect-ratio:16/9" })}${raw("</a>")}<p class="ao-small" style="margin-top:6px">About 1 frame a second · tap to open big</p>`, { icon: "desktop" })}</div>`;
    }
    const head = h`<div class="ao-panelhead">${raw('<button type="button" class="ao-face-btn" ' + ctx.act("bot.trick", { bot: b.id }) + ' aria-label="' + esc("Poke " + b.name) + '">')}${AO.bub(ctx, b, phone ? 64 : 88, "", "ao-bob")}${raw("</button>")}
      <div class="ao-grow"><h2 class="ao-h2" style="margin:0">${b.name}</h2><p class="ao-small">${b.role} · ${b.stage} · ${b.brain.chat}</p><p class="${AO.toneCls(a.tone)}" style="margin-top:4px">${a.text}</p>
        <div class="ao-btns" style="margin-top:10px">${AO.a(ctx, "chat", { bot: b.id }, I("message", 14) + "<span>Open chat</span>", "ao-btn ao-btn-primary ao-btn-sm")}${b.executive ? "" : AO.btn(b.pinned ? "Unpin" : "Pin", ctx.act("bot.pin", { bot: b.id, on: !b.pinned }), "", "pin", "ao-btn-sm")}${AO.btn("Studio", ctx.act("studio.open", { bot: b.id }), "", "wand", "ao-btn-sm")}${AO.a(ctx, "set-bot-brains", { bot: b.id }, I("brain", 14) + "<span>Brains</span>", "ao-btn ao-btn-quiet ao-btn-sm")}</div></div></div>`;
    return AO.layer(ctx, { title: b.name, sub: b.role, face: AO.faceRing(ctx, b, 36), body: h`${head}<div style="margin:18px 0 14px">${tabs}</div>${body}`, actions: AO.cached(ctx) });
  }

  // ------------------------------------------------------------------ studio
  function studio(ctx) {
    const s = ctx.state, bid = (s.studio && s.studio.bot) || ctx.params.bot || "forge", b = ctx.sel.bot(bid);
    const st = s.studio && s.studio.bot === bid ? s.studio : null;
    const d = st ? st.draft : { name: b.name, body: b.body, color: b.color, personality: b.personality, voice: b.voice, folder: b.folder };
    const states = ["idle", "thinking", "working", "happy"];
    const ix = Math.floor(ctx.now / 2400) % states.length;
    const ed = (field, value) => ctx.act("studio.edit", { bot: bid, field, value });
    const phone = ctx.isAndroid || ctx.compact;
    const preview = h`<div class="ao-card ao-glass" style="display:flex;flex-direction:column;align-items:center;gap:10px;padding:26px">${ctx.face(d.color, d.body, states[ix], phone ? 120 : 160, { personality: d.personality, label: d.name + " preview" })}<p class="ao-h2" style="margin:0">${d.name || "Unnamed"}</p><div class="ao-btns" role="group" aria-label="Preview state">${states.map((x, i) => raw('<span class="ao-tag' + (i === ix ? " blue" : "") + '">' + x.replace(/^./, (c) => c.toUpperCase()) + "</span>"))}</div></div>`;
    const form = h`<div class="ao-stack">
      <div class="ao-field"><label for="ao-st-name">Name</label><input class="ao-input" id="ao-st-name" value="${d.name}" autocomplete="off" ${ctx.input("studio.edit", { bot: bid, field: "name" })}></div>
      <div class="ao-field"><span class="lbl">Body</span><div class="ao-bodies" role="group" aria-label="Body">${BODIES.map((x) => raw('<button type="button" aria-pressed="' + (d.body === x) + '" aria-label="' + x + '" ' + ed("body", x) + ">" + ctx.face(d.color, x, "idle", 40, { label: "", still: true }) + "</button>"))}</div></div>
      <div class="ao-field"><span class="lbl">Colour</span><div class="ao-swatches" role="group" aria-label="Colour">${SWATCHES.map((c) => raw('<button type="button" class="ao-swatch" aria-pressed="' + (d.color === c) + '" aria-label="' + c + '" style="background:' + c + '" ' + ed("color", c) + "></button>"))}</div></div>
      <div class="ao-field"><span class="lbl">Personality</span><div class="ao-btns">${PERS.map((p) => AO.chip(p[1], ed("personality", p[0]), d.personality === p[0]))}</div></div>
      ${AO.opt("Voice", d.voice, h`<div class="ao-btns">${s.voice.library.slice(0, 3).map((v) => AO.chip(v.name, ed("voice", v.name), d.voice === v.name))}${AO.btn("Preview", ctx.act("studio.previewVoice"), "quiet", "play", "ao-btn-sm")}</div>`, "volume")}
      ${AO.opt("Laptop folder", d.folder, AO.btn("Change", ed("folder", "~/Cindro/" + (d.name || b.name)), "", "folder", "ao-btn-sm"), "folder")}</div>`;
    const saving = st && st.state === "saving", saved = st && st.state === "saved";
    return AO.layer(ctx, { title: "Studio · " + b.name, sub: saved ? "Saved" : saving ? "Saving…" : "Change how " + b.name + " looks and sounds", face: AO.faceRing(ctx, b, 36), body: h`<div ${ctx.feature("P.bot-studio")}>${phone ? h`<div class="ao-stack">${preview}${form}</div>` : h`<div class="ao-grid-2" style="grid-template-columns:340px 1fr;align-items:start">${preview}${form}</div>`}</div>`,
      foot: h`<span class="ao-grow ao-small">${saved ? raw(I("check", 14) + " Saved. " + esc(b.name) + " looks new.") : ""}</span>${AO.btn("Cancel", ctx.act("nav.back"), "quiet")}${raw('<button type="button" class="ao-btn ao-btn-primary"' + (saving ? ' aria-disabled="true"' : "") + " " + ctx.act("studio.save") + ">" + I(saving ? "spinner" : "check", 16) + "<span>" + (saving ? "Saving…" : "Save") + "</span></button>")}` });
  }

  Sim.extendLook("a", { screens: { bots: botsScreen, "bot-panel": panel, "bot-studio": studio } });
})();
