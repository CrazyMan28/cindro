// Look B · Paper — Bots: the team list, one bot's panel, and the studio.
(function () {
  "use strict";
  const Sim = window.Sim, B = Sim.B, esc = B.esc;

  // ------------------------------------------------------------------ bots list
  function botCard(ctx, b) {
    const pinned = !!b.pinned;
    const face = '<button type="button" class="b-facebtn" aria-label="Poke ' + esc(b.name) + '" ' + ctx.act("bot.trick", { bot: b.id }) + ">" + B.disc(ctx, b, ctx.isAndroid ? 56 : 72) + "</button>";
    return '<article class="b-card b-botcard b-in" data-key="bt-' + esc(b.id) + '">' + face +
      '<div class="b-grow" style="min-width:0"><a class="b-botname" href="#chat" ' + ctx.go("chat", { bot: b.id }) + ">" + esc(b.name) + "</a>" + (b.executive ? " " + B.tag("Runs the team", "line") : "") +
      '<p class="b-small">' + esc(b.role) + "</p>" + B.actLine(ctx, b.id) + "</div>" +
      '<div class="b-botacts">' + B.ibtn("pin", pinned ? "Unpin " + b.name : "Pin " + b.name, ctx.act("bot.pin", { bot: b.id }) + ' aria-pressed="' + pinned + '"', pinned ? "b-ibtn-soft" : "", 17) +
      B.btn("Chat", ctx.go("chat", { bot: b.id }), { kind: "ink", sm: true }) + B.btn("About", ctx.go("bot-panel", { bot: b.id }), { kind: "soft", sm: true }) + "</div></article>";
  }
  function bots(ctx) {
    const all = ctx.sel.bots({ all: true });
    const live = all.filter((b) => !b.archived).sort((a, b) => (b.executive ? 1 : 0) - (a.executive ? 1 : 0) || (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
    const arch = all.filter((b) => b.archived);
    const sugg = (ctx.state.suggestions || []).filter((x) => x.kind === "hire");
    const sg = sugg.map((x) => '<div class="b-card b-card-pad b-sugg b-in" data-key="sg-' + esc(x.id) + '">' + B.disc(ctx, "cindro", 40) + '<div class="b-grow"><p class="b-serif" style="font-size:22px">' + esc(x.text) + '</p><p class="b-small">' + esc(x.why) + "</p></div>" +
      '<div class="b-acts">' + B.btn("Hire " + x.proposal.name, ctx.act("hire.open", { id: x.id }), { kind: "ink", sm: true }) + B.btn("Hide", ctx.act("suggestion.hide", { id: x.id }), { kind: "ghost", sm: true }) + "</div></div>").join("");
    const lonely = live.length <= 1 ? '<div class="b-card b-card-pad" style="margin-top:14px">' + B.empty(ctx, "users", "It's just Cindro for now", "Hire a bot for one job, like your inbox, your code or phone calls. Each gets its own chat.", B.btn("Hire a bot", ctx.act("hire.open"), { kind: "ink", icon: "plus" })) + "</div>" : "";
    const list = '<div class="b-botgrid">' + live.map((b) => botCard(ctx, b)).join("") + "</div>";
    const archived = arch.length ? '<section style="margin-top:28px">' + B.secHead("Archived", "", arch.length) + '<div class="b-card"><div class="b-rows">' + arch.map((b) => B.row({ key: "ar-" + b.id, lead: '<span style="filter:grayscale(1);opacity:.7">' + B.disc(ctx, b, 36, { noGlow: true }) + "</span>", t: b.name, s: b.role, r: B.btn("Restore", ctx.act("bot.restore", { bot: b.id }), { kind: "soft", sm: true }) })).join("") + "</div></div></section>" : "";
    const hire = B.btn("Hire a bot", ctx.act("hire.open"), { kind: "ink", icon: "plus", sm: ctx.isAndroid });
    const n = live.length;
    const inner = B.stale(ctx) + sg + '<div style="height:14px"></div>' + list + lonely + archived;
    if (ctx.isAndroid) return B.page(ctx, B.ptop(ctx, "Bots", { noBack: true, right: hire }) + inner);
    return B.page(ctx, B.head("Your", "team", B.word(n) + (n === 1 ? " bot works" : " bots work") + " for you. Tap a face to say hi.", hire) + inner);
  }

  // ------------------------------------------------------------------ bot panel
  const STATE_TONE = { done: "green", running: "blue", queued: "line", "waiting for your OK": "amber", "checking permissions": "blue", denied: "terra", expired: "line", cancelled: "line", failed: "terra", unsure: "amber", asked: "line" };
  function activity(ctx, bot) {
    const list = (ctx.state.actionHistory || []).filter((a) => a.bot === bot).sort((a, b) => b.at - a.at);
    if (!list.length) return B.empty(ctx, "activity", "Nothing yet", B.botName(ctx, bot) + "'s actions show up here, each with what happened.");
    return '<ol class="b-hist">' + list.map((a) => '<li data-key="ah-' + esc(a.id) + '"><time>' + esc(ctx.fmt.time(a.at)) + "</time><div class=\"b-grow\"><b>" + esc(a.text) + "</b><div>" + B.tag(a.state, STATE_TONE[a.state] || "line") + "</div></div>" +
      (a.cancellable ? B.btn("Cancel", ctx.act("action.cancel", { id: a.id }), { kind: "ghost", sm: true }) : "") + "</li>").join("") + "</ol>";
  }
  function tasks(ctx, bot) {
    const js = ctx.sel.jobsFor(bot);
    const live = js.filter((j) => !["done", "failed", "cancelled"].includes(j.state));
    const past = js.filter((j) => ["done", "failed", "cancelled"].includes(j.state));
    const helpers = (j) => j.helpers && j.helpers.length ? '<div class="b-helpers"><p class="b-tiny">' + ctx.icon("users", 13) + " " + j.helpers.length + " helpers</p>" + j.helpers.map((h) => '<div class="b-helper" data-key="hp-' + esc(h.id) + '">' + ctx.icon(h.state === "done" ? "check" : "spinner", 14) + "<b>" + esc(h.name) + "</b><span class=\"b-small\">" + esc(h.state === "done" ? h.result || "Done" : h.step || "Working") + "</span></div>").join("") + "</div>" : "";
    return (live.length ? '<div class="b-list">' + live.map((j) => '<div data-key="bj-' + esc(j.id) + '">' + B.jobCard(ctx, j, { stop: true }) + helpers(j) + "</div>").join("") + "</div>" : B.empty(ctx, "task", "No tasks right now", "Ask " + B.botName(ctx, bot) + " for something in its chat.", B.btn("Open the chat", ctx.go("chat", { bot }), { kind: "soft", sm: true }))) +
      (past.length ? '<section style="margin-top:22px">' + B.secHead("Recent", "", past.length) + '<div class="b-card"><div class="b-rows">' + past.map((j) => B.row({ key: "pj-" + j.id, lead: B.ico(ctx, j.state === "done" ? "check-circle" : "x-circle", true), t: j.title, s: j.state === "done" ? (j.result || "Done") : (j.error || "Didn't finish"), r: j.state === "failed" ? B.btn("Try again", ctx.act("job.retry", { id: j.id }), { kind: "soft", sm: true }) : '<span class="b-tiny">' + esc(ctx.fmt.ago(j.endedAt || j.startedAt || ctx.now)) + "</span>" })).join("") + "</div></div></section>" : "");
  }
  function library(ctx, bot) {
    const s = ctx.state, b = ctx.sel.bot(bot);
    const mems = s.memories.filter((m) => m.bot === bot || m.bot === "shared").slice(0, 5);
    const notes = s.notes.filter((n) => n.bot === bot);
    const files = s.files[bot] || [];
    const skills = s.skills.filter((k) => (k.bots || []).includes(bot));
    const app = (s.apps || []).find((a) => a.bot === bot);
    const editing = B.view(ctx, "rename", "");
    const sec = (t, icon, inner, right) => '<section class="b-card b-card-pad b-libsec" data-key="lib-' + esc(t) + '"><div class="b-sec-head"><h2 class="b-kicker">' + ctx.icon(icon, 14) + " " + esc(t) + "</h2>" + (right || "") + "</div>" + inner + "</section>";
    const mem = sec("Memory", "memory", mems.length ? '<ul class="b-bul">' + mems.map((m) => '<li data-key="mm-' + esc(m.id) + '">' + esc(m.text) + ' <span class="b-tiny">· ' + esc(m.bot === "shared" ? "shared" : "only " + b.name) + "</span></li>").join("") + "</ul>" : '<p class="b-small">Nothing remembered yet.</p>', B.link("All memories", ctx.go("set-memory")));
    const nt = sec("Notes", "note", (notes.length ? '<div class="b-rows">' + notes.map((n) => B.row({ key: "nt-" + n.id, t: n.title, s: n.text, r: B.ibtn("trash", "Remove note " + n.title, ctx.act("note.remove", { id: n.id }), "", 16) })).join("") + "</div>" : '<p class="b-small">No notes yet.</p>') +
      '<form class="b-inline-form" style="margin-top:10px" ' + ctx.act("note.add", { bot }) + '><label class="b-sr" for="nn-' + esc(bot) + '">New note</label><input class="b-input" id="nn-' + esc(bot) + '" name="text" placeholder="Add a note for ' + esc(b.name) + '…" autocomplete="off">' + B.btn("Add", "", { kind: "soft", sm: true, type: "submit" }) + "</form>");
    const fl = sec("Files", "folder", (files.length ? '<div class="b-rows">' + files.map((f) => {
      if (editing === bot + "/" + f.name) return '<form class="b-inline-form b-row" data-key="fl-' + esc(f.name) + '" ' + ctx.act("file.rename", { bot, name: f.name }) + '><label class="b-sr" for="rn">New name</label><input class="b-input" id="rn" name="to" value="' + esc(f.name) + '">' + B.btn("Save", "", { kind: "ink", sm: true, type: "submit" }) + B.btn("Cancel", B.tab("rename", ""), { kind: "ghost", sm: true }) + "</form>";
      return B.row({ key: "fl-" + f.name, lead: B.ico(ctx, f.folder ? "folder" : "file", true), t: f.name + (f.conflict ? "" : ""), s: (f.folder ? "Folder" : f.size) + " · " + ctx.fmt.ago(f.at) + (f.conflict ? " · changed in two places" : ""),
        r: (f.conflict ? B.btn("Sort it out", ctx.go("inbox-needs-you"), { kind: "soft", sm: true }) : "") + (f.folder ? "" : B.ibtn("download", "Download " + f.name, ctx.act("file.download", { name: f.name }), "", 16)) + B.ibtn("edit", "Rename " + f.name, B.tab("rename", bot + "/" + f.name), "", 16) + B.ibtn("trash", "Delete " + f.name, ctx.act("file.delete", { bot, name: f.name }), "", 16) });
    }).join("") + "</div>" : '<p class="b-small">No files yet.</p>'), B.btn("Upload", ctx.act("file.upload", { bot, name: "photo-" + (files.length + 1) + ".jpg" }), { kind: "soft", sm: true, icon: "upload" }));
    const sk = sec("Skills", "puzzle", skills.length ? '<div class="b-rows">' + skills.map((k) => B.row({ key: "sk-" + k.id, t: k.name, s: k.about + " · version " + k.version, r: k.active ? B.tag("On", "green") : B.tag("Off", "line") })).join("") + "</div>" : '<p class="b-small">No skills yet. Bots make skills when they learn a better way.</p>', B.link("All skills", ctx.go("set-skills")));
    const ap = sec("Its app", "app-window", app ? '<p class="b-serif" style="font-size:22px">' + esc(app.name) + '</p><p class="b-small">' + esc(app.rows ? app.rows.length + " rows · " : "") + esc(app.state === "running" ? "Running" : app.state) + '</p><div class="b-acts" style="margin-top:10px">' + B.btn("Open it", ctx.go("stage-app", { bot, app: app.id }), { kind: "ink", sm: true }) + "</div>" :
      '<p class="b-small">' + esc(b.name) + ' has no app yet. Ask it to make one, like a tracker or a dashboard.</p><div class="b-acts" style="margin-top:10px">' + B.btn("Ask for an app", ctx.act("chat.send", { bot, text: "Make me a small app for this" }) + " " + ctx.go("chat", { bot }), { kind: "soft", sm: true, icon: "sparkle" }) + "</div>");
    const comp = s.computer && s.computer.bot === bot ? sec("Its computer", "desktop", '<button type="button" class="b-thumb" aria-label="Open ' + esc(b.name) + '\'s computer" ' + ctx.go("stage-computer", { bot }) + ">" + (B.desk ? B.desk(ctx, false) : "") + "</button>") : "";
    const job = ctx.sel.jobsFor(bot).find((j) => j.diff);
    const diff = job ? sec("Changed files", "git", '<div class="b-rows">' + job.diff.files.map((f) => B.row({ key: "df-" + f.path, lead: B.ico(ctx, "file", true), t: f.path, s: "+" + f.adds + " −" + f.dels })).join("") + "</div>" +
      '<div class="b-acts" style="margin-top:10px">' + B.btn("Look at it", ctx.go("stage-code", { bot, job: job.id }), { kind: "soft", sm: true }) + (job.diff.committed ? B.tag("Saved", "green", "check") : B.btn("Save the changes", ctx.act("job.commit", { id: job.id }), { kind: "ink", sm: true })) + (job.diff.pr ? B.tag("Pull request open", "blue") : B.btn("Open a pull request", ctx.act("job.openPR", { id: job.id }), { kind: "soft", sm: true })) + "</div>") : "";
    return '<div class="b-libgrid">' + comp + diff + mem + nt + fl + sk + ap + "</div>";
  }
  function botPanel(ctx) {
    const bot = ctx.params.bot || "forge", b = ctx.sel.bot(bot);
    if (!b) return B.page(ctx, B.empty(ctx, "bots", "That bot is gone", "It may have been removed.", B.btn("Back to Bots", ctx.go("bots"), { kind: "ink" })));
    const tab = B.view(ctx, "botTab-" + bot, ctx.params.tab || "activity");
    const head = '<header class="b-bphead">' + '<button type="button" class="b-facebtn" aria-label="Poke ' + esc(b.name) + '" ' + ctx.act("bot.trick", { bot }) + ">" + B.disc(ctx, b, ctx.isAndroid ? 76 : 104, { ring: true }) + "</button>" +
      '<div class="b-grow" style="min-width:0"><h1 class="b-serif" style="font-size:' + (ctx.isAndroid ? 38 : 54) + 'px;line-height:1">' + esc(b.name) + '</h1><p class="b-small">' + esc(b.role) + " · " + esc(b.stage || "") + "</p>" + B.actLine(ctx, bot) + "</div>" +
      '<div class="b-acts">' + B.btn("Open chat", ctx.go(bot === "forge" ? "chat-coding" : "chat", { bot }), { kind: "ink", sm: true, icon: "message" }) + B.btn(b.pinned ? "Pinned" : "Pin", ctx.act("bot.pin", { bot }), { kind: "soft", sm: true, icon: "pin" }) + B.btn("Studio", ctx.act("studio.open", { bot }), { kind: "soft", sm: true, icon: "wand" }) +
      (b.executive ? "" : b.archived ? B.btn("Restore", ctx.act("bot.restore", { bot }), { kind: "ghost", sm: true }) : B.btn("Archive", ctx.act("bot.archive", { bot }), { kind: "ghost", sm: true })) + "</div></header>";
    const body = tab === "tasks" ? tasks(ctx, bot) : tab === "library" ? library(ctx, bot) : activity(ctx, bot);
    const inner = head + B.stale(ctx) + B.utabs(ctx, "botTab-" + bot, [["activity", "Activity"], ["tasks", "Tasks", ctx.sel.jobsFor(bot).filter((j) => !["done", "failed", "cancelled"].includes(j.state)).length || ""], ["library", "Library"]], tab, b.name + " sections") + '<div style="height:18px"></div>' + body;
    if (ctx.isAndroid) return B.page(ctx, B.ptop(ctx, "", {}) + inner);
    return B.page(ctx, '<p style="margin-bottom:10px">' + B.link("← All bots", ctx.go("bots"), true) + "</p>" + inner);
  }

  // ------------------------------------------------------------------ studio
  const BODIES = ["blob", "star", "flower", "drop", "circle", "cloud", "clover"];
  const COLORS = ["#ff9f1c", "#3b82f6", "#f472b6", "#2dd4bf", "#22c55e", "#a855f7", "#ef4444", "#eab308", "#f4f4f5"];
  const PERS = [["calm", "Calm & direct"], ["zippy", "Dry & funny"], ["curious", "Curious"], ["dramatic", "Big & dramatic"], ["shy", "Shy & careful"], ["bouncy", "Warm & encouraging"], ["steady", "Steady"]];
  const PREVIEW = [["idle", "Waiting"], ["thinking", "Thinking"], ["working", "Working"], ["happy", "Done"]];
  function studio(ctx) {
    const bot = ctx.params.bot || (ctx.state.studio && ctx.state.studio.bot) || "forge", b = ctx.sel.bot(bot);
    if (!b) return B.page(ctx, B.empty(ctx, "bots", "Pick a bot first", "", B.btn("Back to Bots", ctx.go("bots"), { kind: "ink" })));
    const st = ctx.state.studio && ctx.state.studio.bot === bot ? ctx.state.studio : { state: "editing", draft: { name: b.name, body: b.body, color: b.color, personality: b.personality, voice: b.voice, folder: b.folder } };
    const d = st.draft;
    const ed = (field, value) => ctx.act("studio.edit", { bot, field, value });
    const pinned = B.view(ctx, "studioState", "");
    const auto = document.documentElement.getAttribute("data-reduced-motion") === "on" ? 0 : Math.floor(ctx.now / 1800) % PREVIEW.length;
    const cur = pinned ? PREVIEW.findIndex((x) => x[0] === pinned) : auto;
    const ps = PREVIEW[cur < 0 ? 0 : cur];
    const preview = '<div class="b-card b-studio-prev"><span class="b-disc" style="--c:' + esc(d.color) + ';width:200px;height:200px">' + ctx.face(d.color, d.body, ps[0], 164, { shadow: 0, personality: d.personality }) + "</span>" +
      '<p class="b-serif" style="font-size:34px">' + esc(d.name || "Unnamed") + '</p><p class="b-small" aria-live="polite">' + esc(ps[1]) + "</p>" +
      '<div class="b-qchips" style="justify-content:center">' + PREVIEW.map((x) => B.chip(x[1], B.tab("studioState", pinned === x[0] ? "" : x[0]), pinned === x[0])).join("") + "</div></div>";
    const field = (label, inner) => '<div class="b-sfield"><p class="b-kicker">' + esc(label) + "</p>" + inner + "</div>";
    const form = field("Name", '<label class="b-sr" for="st-name">Name</label><input class="b-input" id="st-name" value="' + esc(d.name) + '" maxlength="24" ' + ctx.input("studio.edit", { bot, field: "name" }) + ">") +
      field("Body", '<div class="b-bodies" role="group" aria-label="Body">' + BODIES.map((x) => '<button type="button" class="b-bodybtn" aria-pressed="' + (d.body === x) + '" aria-label="' + esc(x) + '" ' + ed("body", x) + ">" + ctx.face(d.color, x, "idle", 40, { shadow: 0, still: true }) + "</button>").join("") + "</div>") +
      field("Colour", '<div class="b-swatches" role="group" aria-label="Colour">' + COLORS.map((c) => '<button type="button" class="b-swatch" style="--c:' + c + '" aria-pressed="' + (d.color === c) + '" aria-label="Colour ' + c + '" ' + ed("color", c) + "></button>").join("") + "</div>") +
      field("Personality", '<div class="b-qchips">' + PERS.map((x) => B.chip(x[1], ed("personality", x[0]), d.personality === x[0])).join("") + "</div>") +
      field("Voice", '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">' + B.seg([["Nova", "Nova"], ["Ember", "Ember"], ["Sage", "Sage"], ["Atlas", "Atlas"]], d.voice, (v) => ed("voice", v), "Voice") + B.btn("Preview", ctx.act("studio.previewVoice"), { kind: "ghost", sm: true, icon: "volume" }) + "</div>") +
      field("Laptop folder", '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span class="b-mono b-grow">' + esc(d.folder || "~/Cindro/" + b.name) + "</span>" + B.btn("Choose…", ed("folder", "~/Cindro/" + (d.name || b.name)), { kind: "soft", sm: true, icon: "folder" }) + "</div>");
    const save = '<div class="b-acts" style="margin-top:6px">' + (st.state === "saving" ? B.btn("Saving…", "", { kind: "ink", icon: "spinner", disabled: true }) : st.state === "saved" ? B.tag("Saved", "green", "check") + B.btn("Back to " + b.name, ctx.go("bot-panel", { bot }), { kind: "soft", sm: true }) : B.btn("Save", ctx.act("studio.save"), { kind: "ink", icon: "check" }) + B.btn("Cancel", ctx.act("nav.back"), { kind: "ghost" })) + "</div>";
    const inner = '<div class="b-studio">' + preview + '<div class="b-studio-form">' + form + save + "</div></div>";
    if (ctx.isAndroid) return B.page(ctx, B.ptop(ctx, "Studio · " + b.name) + inner);
    return B.page(ctx, B.head("Studio", b.name, "How " + b.name + " looks and sounds. The preview shows every face it makes.") + inner);
  }

  Sim.extendLook("b", { screens: { bots, "bot-panel": botPanel, "bot-studio": studio } });
})();
