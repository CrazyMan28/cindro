// Look C · Studio: Bots (the team as a wall of colour tiles), Bot panel, Bot studio.
(function () {
  "use strict";
  const Sim = window.Sim, C = Sim.C, esc = Sim.esc, I = C.I;
  const PALETTE = ["#ff9f1c", "#3b82f6", "#f472b6", "#2dd4bf", "#22c55e", "#a855f7", "#ef4444", "#facc15", "#f97316", "#f4f4f5"];
  const PERS = [["calm", "Calm & direct"], ["zippy", "Dry & funny"], ["curious", "Curious"], ["dramatic", "Big & dramatic"], ["shy", "Shy & careful"], ["bouncy", "Warm & encouraging"], ["steady", "Steady"]];
  C.PALETTE = PALETTE; C.PERS = PERS;

  // ------------------------------------------------------------------ Bots
  function bots(ctx) {
    const s = ctx.state, sel = ctx.sel, list = sel.bots(), arch = sel.archived();
    const sugg = s.suggestions.filter((x) => !x.hidden);
    const one = list.length <= 1;
    const tile = (b, i) => {
      const a = sel.activity(b.id), faceBtn = '<button type="button" class="cs-facebtn" aria-label="Tap ' + esc(b.name) + ' for a trick" ' + ctx.act("bot.trick", { bot: b.id }) + ">" + C.face(ctx, b, b.executive ? 96 : 78) + "</button>";
      const silent = a.tone === "live" && a.since && ctx.now - a.since > 30000 ? '<span class="cs-stillw">Still working · ' + esc(ctx.fmt.dur((ctx.now - a.since) / 1000)) + "</span>" : "";
      return C.tile('<div class="cs-bot-top">' + faceBtn + '<div class="cs-bot-pin">' + C.ibtn("pin", b.pinned ? "Unpin " + b.name : "Pin " + b.name, ctx.act("bot.pin", { bot: b.id, on: !b.pinned }), "cs-ib-sm" + (b.pinned ? " on" : "")) + "</div></div>" +
        '<h3 class="cs-bot-n">' + esc(b.name) + '</h3><p class="cs-bot-r">' + esc(b.role) + "</p>" + C.act(ctx, b.id) + silent +
        '<div class="cs-acts">' + C.btn("Chat", ctx.go("chat", { bot: b.id }), { kind: "solid", sm: true, icon: "chat" }) + C.btn("Panel", ctx.go("bot-panel", { bot: b.id }), { kind: "glass", sm: true }) +
        (b.executive ? "" : C.ibtn("box", "Archive " + b.name, ctx.act("bot.archive", { bot: b.id }), "cs-ib-sm")) + "</div>",
      { bot: b, key: "bot-" + b.id, cls: "cs-botcard" + (b.executive ? " cs-botcard-x" : ""), style: "--d:" + i, label: b.name, attrs: ctx.feature("A.bots-team", "P.bot-faces") });
    };
    const sTiles = sugg.map((g) => C.tile('<div class="cs-sugg-h">' + Sim.face(g.proposal.color, g.proposal.body, "idle", 48, { personality: g.proposal.personality, label: g.proposal.name }) + "<div><b>" + esc(g.text) + "</b><span>" + esc(g.why) + "</span></div></div>" +
      '<div class="cs-acts">' + C.btn("Hire " + g.proposal.name, ctx.act("hire.open", { id: g.id }), { kind: "accent", sm: true, icon: "plus" }) + C.btn("Hide", ctx.act("suggestion.hide", { id: g.id }), { kind: "ghost", sm: true }) + "</div>", { key: "sg-" + g.id, cls: "cs-sugg" }));
    const hire = '<button type="button" class="cs-tile cs-hire cs-botcard" data-key="hire" ' + ctx.act("hire.open") + ' data-feature="P.hire-bot"><b aria-hidden="true">+</b><span>Hire a bot</span><small>Cindro proposes one, you say yes.</small></button>';
    const archived = arch.length ? C.tile(C.h5("Archived · " + arch.length) + arch.map((b) => C.row({ key: "ar-" + b.id, lead: '<span class="cs-gray">' + C.face(ctx, b, 36) + "</span>", title: esc(b.name), sub: esc(b.role), right: C.btn("Restore", ctx.act("bot.restore", { bot: b.id }), { kind: "dark", sm: true }) })).join(""), { key: "arch", cls: "cs-span-all" }) : "";
    return C.page(ctx, { kicker: "Your team", title: "Bots", sub: C.n(list.length, "bot") + (C.offline(ctx) ? " · " + C.stale(ctx) : " · tap a face for a trick"), actions: C.btn("Hire a bot", ctx.act("hire.open"), { kind: "accent", icon: "plus" }) },
      (one ? C.tile(C.empty("sparkle", "Just you and Cindro", "Hire a bot for code, email, calls or research. Cindro will suggest one.", ""), { key: "one", cls: "cs-span-all" }) : "") +
      '<div class="cs-botgrid">' + list.map(tile).join("") + sTiles.join("") + hire + archived + "</div>");
  }

  // ------------------------------------------------------------------ Bot panel
  const AH_TONE = { "waiting for your OK": "amber", asked: "", "checking permissions": "live", queued: "", running: "live", done: "ok", denied: "red", expired: "", cancelled: "", failed: "red", unsure: "amber" };
  function panel(ctx) {
    const s = ctx.state, sel = ctx.sel, id = ctx.params.bot || "atlas", b = sel.bot(id);
    if (!b) return C.page(ctx, { title: "Bot not found", back: ["bots"] }, C.empty("bots", "That bot isn't here", "It may have been archived.", C.btn("All bots", ctx.go("bots"), { kind: "white" })));
    const tab = C.view(ctx, "panel", ctx.params.tab || "activity");
    const head = C.tile('<div class="cs-ph">' + '<button type="button" class="cs-facebtn" aria-label="Tap ' + esc(b.name) + ' for a trick" ' + ctx.act("bot.trick", { bot: b.id }) + ">" + C.face(ctx, b, ctx.isAndroid ? 74 : 104) + "</button>" +
      '<div class="cs-ph-t"><span class="cs-kicker">' + esc(b.stage || "") + " · " + esc(b.mode || "") + '</span><h1 class="cs-ph-n">' + esc(b.name) + '</h1><p class="cs-ph-r">' + esc(b.role) + "</p>" + C.act(ctx, b.id) + "</div></div>" +
      '<div class="cs-acts">' + C.btn("Open chat", ctx.go("chat", { bot: b.id }), { kind: "solid", icon: "chat" }) + C.btn("Studio", ctx.act("studio.open", { bot: b.id }), { kind: "glass", icon: "wand" }) +
      C.btn(b.pinned ? "Pinned" : "Pin", ctx.act("bot.pin", { bot: b.id, on: !b.pinned }), { kind: "glass", icon: "pin" }) + C.btn("Brains", ctx.go("set-bot-brains", { bot: b.id }), { kind: "glass", icon: "brain" }) + "</div>",
    { bot: b, key: "ph-" + b.id, cls: "cs-phero", attrs: ctx.feature("P.bot-panel") });
    const tabs = C.seg([["activity", "Activity", "activity"], ["tasks", "Tasks", "task"], ["library", "Library", "book"]], tab, (v) => ctx.act("ui.tab", { key: "panel", value: v }), b.name + " sections", "cs-ptabs");
    let body = "";
    if (C.offline(ctx)) body += '<p class="cs-note cs-note-amber">' + I("wifi-off", 16) + "Offline. This is what " + esc(b.name) + " was doing " + esc(ctx.fmt.ago(s.conn.lastOnline || ctx.now)) + ". Changes wait until you're back.</p>";
    if (tab === "activity") {
      const ah = s.actionHistory.filter((x) => x.bot === b.id);
      body += C.tile(C.h5("What " + b.name + " did") + (ah.length ? '<ol class="cs-tl">' + ah.map((x) => '<li data-key="ah-' + esc(x.id) + '" class="cs-tl-' + esc(AH_TONE[x.state] || "x") + '"><i aria-hidden="true"></i><div><b>' + esc(x.text) + "</b><span>" + esc(C.cap(x.state)) + " · " + esc(ctx.fmt.ago(x.at)) + "</span></div>" +
        (["waiting for your OK", "queued", "asked", "checking permissions"].includes(x.state) ? C.btn("Cancel", ctx.act("action.cancel", { id: x.id }), { kind: "dark", sm: true }) : "") + "</li>").join("") + "</ol>" : C.empty("activity", "Nothing yet", b.name + " hasn't done anything today.")), { key: "pa", attrs: ctx.feature("C.action-history") });
      if (b.id === "pilot" || s.computer.bot === b.id) body += C.tile(C.h5("Its computer · live") + '<a href="#stage-computer" class="cs-thumb" ' + ctx.go("stage-computer", { bot: b.id }) + ' aria-label="Open ' + esc(b.name) + "'s computer big\">" + C.desk(ctx) + "</a>", { key: "pcomp", attrs: ctx.feature("N.bot-desktop-streams") });
    } else if (tab === "tasks") {
      const jobs = s.jobs.filter((j) => j.bot === b.id);
      body += jobs.length ? '<div class="cs-ptasks">' + jobs.map((j) => '<div data-key="pt-' + esc(j.id) + '">' + C.jobCard(ctx, j, { big: true }) + "</div>").join("") + "</div>" : C.tile(C.empty("task", "No tasks", "Ask " + b.name + " for something in its chat.", C.btn("Open chat", ctx.go("chat", { bot: b.id }), { kind: "white" })), { key: "pt0" });
    } else {
      const mems = s.memories.filter((m) => m.bot === b.id || m.bot === "shared").slice(0, 5);
      const notes = s.notes.filter((n) => n.bot === b.id);
      const files = s.files[b.id] || [];
      const skills = s.skills.filter((k) => (k.bots || []).includes(b.id));
      const app = s.apps.find((a) => a.bot === b.id);
      const job = s.jobs.find((j) => j.bot === b.id && j.diff);
      const editing = C.view(ctx, "cMemEdit");
      body += '<div class="cs-grid cs-libgrid">' +
        C.tile(C.h5("Memory") + mems.map((m) => editing === m.id ? '<form class="cs-inline" data-key="me-' + esc(m.id) + '" ' + ctx.act("memory.edit", { id: m.id }) + '><label class="cs-sr" for="cs-me-' + esc(m.id) + '">Edit memory</label><input id="cs-me-' + esc(m.id) + '" class="cs-in" name="text" value="' + esc(m.text) + '">' + C.btn("Save", "", { kind: "white", sm: true, type: "submit" }) + C.btn("Done", ctx.act("ui.tab", { key: "cMemEdit", value: null }), { kind: "ghost", sm: true }) + "</form>"
          : C.row({ key: "me-" + m.id, title: esc(m.text), sub: esc(m.source + (m.bot === "shared" ? " · shared" : "")), right: C.ibtn("edit", "Edit", ctx.act("ui.tab", { key: "cMemEdit", value: m.id }), "cs-ib-sm") })).join("") + C.link("All memories", ctx.go("set-memory")), { key: "lm", attrs: ctx.feature("A.memory") }) +
        C.tile(C.h5("Notes") + (notes.length ? notes.map((n) => C.row({ key: "no-" + n.id, lead: '<span class="cs-icbox">' + I("note", 16) + "</span>", title: esc(n.title), sub: esc(n.text.slice(0, 70)), right: C.ibtn("trash", "Remove note", ctx.act("note.remove", { id: n.id }), "cs-ib-sm") })).join("") : '<p class="cs-muted">No notes yet.</p>') +
          '<form class="cs-inline" ' + ctx.act("note.add", { bot: b.id, title: "Note" }) + '><label class="cs-sr" for="cs-note-' + esc(b.id) + '">New note</label><input id="cs-note-' + esc(b.id) + '" class="cs-in" name="text" placeholder="Add a note for ' + esc(b.name) + '…">' + C.btn("Add", "", { kind: "white", sm: true, type: "submit" }) + "</form>", { key: "ln", attrs: ctx.feature("A.notes") }) +
        C.tile(C.h5("Files · " + esc(b.folder || "~/Cindro")) + (files.length ? files.map((f) => C.row({ key: "fi-" + f.name, lead: '<span class="cs-icbox">' + I(f.folder ? "folder" : "file", 16) + "</span>", title: esc(f.name), sub: esc((f.size || "") + " · " + ctx.fmt.ago(f.at)),
          right: C.ibtn("download", "Download " + f.name, ctx.act("file.download", { name: f.name }), "cs-ib-sm") + C.ibtn("pencil", "Rename " + f.name, ctx.act("file.rename", { bot: b.id, name: f.name, to: f.name.replace(/(\.\w+)$/, " (2)$1") }), "cs-ib-sm") })).join("") : '<p class="cs-muted">No files yet.</p>') +
          '<div class="cs-acts">' + C.btn("Upload a file", ctx.act("file.upload", { bot: b.id, name: "receipt.pdf" }), { kind: "dark", sm: true, icon: "upload" }) + "</div>" + (job ? C.diffCard(ctx, job) : ""), { key: "lf", attrs: ctx.feature("A.files-workspaces", "C.mobile-workspace") }) +
        C.tile(C.h5("Skills") + (skills.length ? skills.map((k) => C.row({ key: "sk-" + k.id, lead: '<span class="cs-icbox">' + I("book", 16) + "</span>", title: esc(k.name), sub: esc(k.about) })).join("") : '<p class="cs-muted">No skills yet.</p>') + C.link("All skills", ctx.go("set-skills")), { key: "ls" }) +
        C.tile(C.h5("Its app") + (app && app.state !== "none" ? '<a href="#stage-app" class="cs-appi" ' + C.toneAttr(b) + " " + ctx.go("stage-app", { bot: b.id }) + ">" + I("app-window", 20) + "<span><b>" + esc(app.name) + "</b>" + esc(app.state === "running" ? "Running" : app.state) + "</span></a>"
          : C.empty("app-window", "No app yet", b.name + " hasn't built its own app.", C.btn("Ask for one", ctx.act("chat.send", { bot: b.id, text: "Can you build yourself a small app for this?" }), { kind: "dark", sm: true }))), { key: "la" }) + "</div>";
    }
    return '<div class="cs-page cs-panel" ' + C.feat(ctx) + '><header class="cs-phead">' + (ctx.isAndroid || ctx.compact ? C.backAct(ctx) : C.back(ctx, "bots", null, "All bots")) + '<div class="cs-phead-t"><span class="cs-kicker">Bot panel</span></div></header>' + head + tabs + '<div class="cs-pbody">' + body + "</div></div>";
  }

  // ------------------------------------------------------------------ Bot studio
  function studio(ctx) {
    const s = ctx.state, bid = (s.studio && s.studio.bot) || ctx.params.bot || "forge", b = ctx.sel.bot(bid);
    const d = s.studio && s.studio.bot === bid ? s.studio.draft : { name: b.name, body: b.body, color: b.color, personality: b.personality, voice: b.voice, folder: b.folder };
    const st = s.studio ? s.studio.state : "editing";
    const ed = (field, value) => ctx.act("studio.edit", { bot: bid, field, value });
    const states = ["idle", "thinking", "working", "happy"];
    const cyc = states[(ctx.state.clock.ticks >> 1) % 4];
    const tone = C.tone(d.color);
    const preview = '<section class="cs-tile cs-tile-c cs-studio-prev ' + (tone.dark ? "cs-ink-light" : "cs-ink-dark") + '" style="' + tone.style + '" data-key="sprev" aria-label="Live preview">' +
      '<div class="cs-studio-face">' + Sim.face(d.color, d.body, cyc, ctx.isAndroid ? 150 : 210, { personality: d.personality, label: d.name + ": " + Sim.faceLabels[cyc] }) + "</div>" +
      '<h2 class="cs-studio-n">' + esc(d.name || "Unnamed") + '</h2><p class="cs-studio-s">' + esc(Sim.faceLabels[cyc]) + "</p>" +
      '<div class="cs-studio-mini">' + ["idle", "thinking", "working", "happy", "approval", "sleeping"].map((x) => "<span>" + Sim.face(d.color, d.body, x, 44, { personality: d.personality, label: "" }) + "<em>" + esc(Sim.faceLabels[x]) + "</em></span>").join("") + "</div></section>";
    const form = C.stile("Name", C.field("cs-st-name", "What it's called", '<input id="cs-st-name" class="cs-in" value="' + esc(d.name) + '" ' + ctx.input("studio.edit", { bot: bid, field: "name" }) + '>'), { key: "sn" }) +
      C.stile("Body", '<div class="cs-bodies">' + Sim.face.bodies.map((x) => '<button type="button" class="cs-bodyp" aria-pressed="' + (x === d.body) + '" aria-label="' + esc(x) + '" ' + ed("body", x) + ">" + Sim.face(d.color, x, "idle", 52, { label: "", still: true }) + "<span>" + esc(C.cap(x)) + "</span></button>").join("") + "</div>", { key: "sb" }) +
      C.stile("Colour", '<div class="cs-swatches">' + PALETTE.map((c) => '<button type="button" class="cs-swatch" style="background:' + c + '" aria-pressed="' + (c.toLowerCase() === String(d.color).toLowerCase()) + '" aria-label="Colour ' + c + '" ' + ed("color", c) + ">" + (c.toLowerCase() === String(d.color).toLowerCase() ? I("check", 18) : "") + "</button>").join("") + "</div>", { key: "sc" }) +
      C.stile("Personality", '<div class="cs-acts cs-pers">' + PERS.map((p) => C.chip(p[1], ed("personality", p[0]), p[0] === d.personality)).join("") + "</div>", { key: "sp", sub: "Changes how fast it moves and how it talks." }) +
      C.stile("Voice", C.row({ lead: '<span class="cs-icbox">' + I("volume", 16) + "</span>", title: esc(d.voice || "Nova"), sub: "Used on calls and read-aloud", right: C.btn("Preview", ctx.act("studio.previewVoice"), { kind: "dark", sm: true, icon: "play" }) + C.btn("Change", ctx.go("set-voice", { bot: bid }), { kind: "ghost", sm: true }) }), { key: "sv" }) +
      C.stile("Laptop folder", C.row({ lead: '<span class="cs-icbox">' + I("folder", 16) + "</span>", title: '<span class="cs-mono">' + esc(d.folder || "~/Cindro/" + d.name) + "</span>", sub: "Where its files live", right: C.btn("Choose", ed("folder", "~/Cindro/" + (d.name || "Bot") + "-2"), { kind: "ghost", sm: true }) }), { key: "sf" });
    const save = '<div class="cs-studio-save">' + (st === "saved" ? C.tag("Saved", "ok", "check") : "") + C.btn(st === "saving" ? "Saving…" : "Save", ctx.act("studio.save"), { kind: "accent", lg: true, disabled: st === "saving", icon: st === "saving" ? "spinner" : "check" }) + "</div>";
    return '<div class="cs-page cs-studio" ' + C.feat(ctx) + '><header class="cs-phead">' + C.backAct(ctx) + '<div class="cs-phead-t"><span class="cs-kicker">Studio</span><h1>' + esc(b.name) + "'s look</h1></div>" + (ctx.isWindows && !ctx.compact ? save : "") + "</header>" +
      '<div class="cs-studio-grid">' + preview + '<div class="cs-studio-form">' + form + "</div></div>" + (ctx.isWindows && !ctx.compact ? "" : save) + "</div>";
  }

  Sim.extendLook("c", { screens: { bots, "bot-panel": panel, "bot-studio": studio } });
})();
