// Look C · Studio: Home (the bento of live tiles), Work (Now + Queue), More (Android), Dock,
// Search, Wake and "Cindro Core is not reachable".
(function () {
  "use strict";
  const Sim = window.Sim, C = Sim.C, esc = Sim.esc, I = C.I;

  // ------------------------------------------------------------------ what a bot is doing, as data for its tile
  const LIVE = ["running", "starting", "stopping", "laptop-offline", "paused", "needs-ok", "needs-input", "on-call"];
  C.botNow = function (ctx, b) {
    const s = ctx.state, id = b.id;
    const ap = s.approvals.find((a) => a.bot === id && ["pending", "waiting-phone", "pin-entry"].includes(a.state));
    const pj = s.jobs.find((j) => j.bot === id && j.prompt && !j.prompt.answered && j.state === "needs-ok");
    const q = s.questions.find((x) => x.bot === id && x.state === "pending" && x.blocking);
    const call = s.call && s.call.state === "live" && s.call.bot === id ? s.call : null;
    const job = s.jobs.find((j) => j.bot === id && ["running", "starting", "stopping", "laptop-offline"].includes(j.state)) || s.jobs.find((j) => j.bot === id && LIVE.includes(j.state));
    const paused = s.stop.active || b.paused || (s.security.offSwitches.find((o) => o.bot === id) || {}).on;
    const kind = b.archived ? "archived" : ap ? "approval" : pj ? "prompt" : q ? "question" : call ? "call" : paused && !job ? "paused" : job ? (job.kind === "coding" ? "coding" : "task") : "idle";
    return { kind, ap, pj, q, call, job, paused, act: ctx.sel.activity(id) };
  };
  const SIZE = { approval: "tall", prompt: "big", coding: "big", question: "tall", call: "wide", task: "wide", paused: "small", idle: "small", archived: "small" };
  const LABEL = { approval: "needs you", prompt: "needs you", question: "asked you", call: "on a call", coding: "working", task: "working", paused: "paused", idle: "ready", archived: "archived" };

  function term(lines, n) { return '<div class="cs-term" aria-label="Latest output">' + lines.slice(-(n || 3)).map((l) => '<div class="' + (/^PASS|✓|passed|^Done/.test(l) ? "ok" : /^FAIL|error|failed/i.test(l) ? "bad" : /^\$/.test(l) ? "cmd" : "") + '">' + esc(l) + "</div>").join("") + '<div class="cs-caret" aria-hidden="true"></div></div>'; }
  C.term = term;
  function wave(n) { let h = '<span class="cs-wave" aria-hidden="true">'; for (let i = 0; i < (n || 14); i++) h += '<i style="--i:' + i + '"></i>'; return h + "</span>"; }
  C.wave = wave;
  function pages(n) { let h = '<span class="cs-pages" aria-hidden="true">'; for (let i = 0; i < (n || 5); i++) h += '<i style="--k:' + i + '"></i>'; return h + "</span>"; }

  // the live block inside a bot tile (also used big in the expanded tile)
  C.botLive = function (ctx, b, big) {
    const s = ctx.state, n = C.botNow(ctx, b), sel = ctx.sel, fmt = ctx.fmt;
    const droid = ctx.isAndroid || ctx.compact;
    if (n.kind === "approval") {
      const a = n.ap;
      const head = '<p class="cs-tbig">' + esc(C.cap(fmt.lowerFirst(a.action))) + "?</p>" + (a.preview && (big || !droid) ? '<p class="cs-quote">“' + esc(a.preview) + "”</p>" : "") +
        '<p class="cs-twill">' + I("info", 14) + esc((a.thisWill && a.thisWill[0]) || a.ifApprove || "") + "</p>";
      if (a.state === "waiting-phone") return head + '<div class="cs-tacts"><span class="cs-waitpill">' + I("phone", 15) + "Waiting for your phone…</span></div>";
      return head + '<div class="cs-tacts">' + (droid ? C.btn("Review", ctx.act("approval.open", { id: a.id }), { kind: "solid", sm: !big }) : C.btn("Approve", ctx.act("approval.approve", { id: a.id }), { kind: "solid", sm: !big }) + C.btn("Details", ctx.act("approval.open", { id: a.id }), { kind: "glass", sm: !big })) +
        C.btn("Deny", ctx.act("approval.deny", { id: a.id }), { kind: "glass", sm: !big }) + "</div>";
    }
    if (n.kind === "prompt") {
      const j = n.pj;
      return '<p class="cs-tbig">' + esc(j.agent) + " wants to " + esc(j.prompt.text) + "</p>" + (j.prompt.files ? '<p class="cs-tsub cs-mono">' + esc(j.prompt.files.join(" · ")) + "</p>" : "") + term(j.tail || [], big ? 6 : 2) +
        '<div class="cs-tacts">' + C.btn("Allow", ctx.act("job.allow", { id: j.id }), { kind: "solid", sm: !big }) + C.btn("Deny", ctx.act("job.deny", { id: j.id }), { kind: "glass", sm: !big }) + "</div>";
    }
    if (n.kind === "question") {
      const q = n.q;
      return '<p class="cs-tbig">' + esc(q.text) + "</p>" + (q.why ? '<p class="cs-tsub">' + esc(q.why) + "</p>" : "") +
        '<div class="cs-tacts cs-tchips">' + q.options.map((o) => C.chip(o, ctx.act("question.answer", { id: q.id, answer: o }))).join("") + "</div>";
    }
    if (n.kind === "call") {
      const c = n.call, secs = (s.clock.now - c.startedAt) / 1000;
      return '<div class="cs-callrow"><span class="cs-timer">' + esc(fmt.dur(secs)) + "</span>" + wave(big ? 22 : 12) + "</div>" +
        '<p class="cs-tsub">' + esc(b.name) + " → " + esc(c.with) + (c.muted ? " · muted" : "") + "</p>" +
        (big ? '<div class="cs-transcript">' + c.transcript.slice(-4).map((t) => "<p><b>" + esc(t.who) + "</b> " + esc(t.text) + "</p>").join("") + "</div>" : "") +
        '<div class="cs-tacts">' + C.btn("Listen in", ctx.go("call"), { kind: "solid", sm: !big, icon: "headphones" }) + C.btn("End", ctx.act("call.end"), { kind: "glass", sm: !big }) + "</div>";
    }
    if (n.kind === "coding" || n.kind === "task") {
      const j = n.job, st = sel.currentStep(j);
      const pct = j.progress != null ? j.progress : (j.steps || []).filter((x) => x.state === "done").length / Math.max(1, (j.steps || []).length);
      const stepLine = j.state === "laptop-offline" ? "Laptop offline: waiting for it to come back" : j.state === "paused" ? "Paused · STOP is on" : j.state === "starting" ? "Starting · " + fmt.dur(sel.jobSeconds(j)) : (st ? st.text : j.title) + " · " + fmt.dur(sel.stepSeconds(j));
      const reading = /read/i.test(stepLine) && !big;
      const top = '<div class="cs-tjob"><div class="cs-tjob-t"><p class="cs-tbig">' + esc(j.title) + '</p><p class="cs-tsub">' + esc(stepLine) + "</p></div>" + (n.kind === "coding" || big ? C.ring(pct, big ? 110 : 84, big ? 11 : 9, Math.round(pct * 100) + "% done") : "") + "</div>";
      let mid = "";
      if (n.kind === "coding") mid = term(big ? j.log || j.tail || [] : j.tail || [], big ? 9 : 3);
      else if (reading) mid = pages(5);
      else mid = '<ol class="cs-tsteps">' + (j.steps || []).slice(0, big ? 8 : 3).map((x) => '<li class="cs-st-' + esc(x.state) + '">' + I(x.state === "done" ? "check" : x.state === "current" ? "dot" : "circle", 13) + esc(x.text) + "</li>").join("") + "</ol>";
      const acts = '<div class="cs-tacts">' + (n.kind === "coding" ? C.btn("Watch", ctx.go("stage-code", { bot: b.id, job: j.id }), { kind: "solid", sm: !big, icon: "terminal" }) : C.btn("Open chat", ctx.go("chat", { bot: b.id }), { kind: "solid", sm: !big })) +
        (["running", "starting"].includes(j.state) ? C.btn("Stop", ctx.act("job.stop", { id: j.id }), { kind: "glass", sm: !big }) : "") + "</div>";
      return top + mid + (big || n.kind === "coding" ? acts : "");
    }
    if (n.kind === "paused") {
      const off = (s.security.offSwitches.find((o) => o.bot === b.id) || {}).on;
      return '<p class="cs-tbig">' + (s.stop.active ? "Paused by STOP" : off ? "Off switch is on" : "Paused") + '</p><p class="cs-tsub">' + (s.stop.active ? "Resume on your phone." : "It won't do anything until you turn it back on.") + "</p>" +
        (s.stop.active ? "" : '<div class="cs-tacts">' + C.btn("Turn back on", ctx.act(off ? "security.offSwitchOff" : "coworker.unpause", { bot: b.id }), { kind: "glass", sm: true }) + "</div>");
    }
    if (n.kind === "archived") return '<p class="cs-tbig">Archived</p><div class="cs-tacts">' + C.btn("Restore", ctx.act("bot.restore", { bot: b.id }), { kind: "glass", sm: true }) + "</div>";
    const last = sel.handled().find((j) => j.bot === b.id);
    return '<p class="cs-tbig">' + (n.act.tone === "ok" ? "Done" : "Ready") + '</p><p class="cs-tsub">' + esc(last ? (last.state === "failed" ? "Last task didn't finish: " : "Last: ") + fmt.lowerFirst(last.title) : b.role) + "</p>" +
      (big ? '<div class="cs-tacts">' + C.btn("Message " + b.name, ctx.go("chat", { bot: b.id }), { kind: "solid" }) + "</div>" : "");
  };

  function tileMenu(ctx, b) {
    const close = ctx.act("ui.tab", { key: "cMenu", value: null });
    const item = (label, icon, attrs) => '<button type="button" role="menuitem" ' + attrs + ">" + I(icon, 16) + esc(label) + "</button>";
    return '<div class="cs-tmenu" role="menu" aria-label="' + esc(b.name) + ' actions">' +
      item("Open chat", "chat", close + " " + ctx.go("chat", { bot: b.id })) + item("Bot panel", "layers", close + " " + ctx.go("bot-panel", { bot: b.id })) +
      item("Studio", "wand", close + " " + ctx.act("studio.open", { bot: b.id })) + item(b.pinned ? "Unpin" : "Pin", "pin", ctx.act("bot.pin", { bot: b.id, on: !b.pinned })) +
      item("Call " + b.name, "call", close + " " + ctx.act("call.bot", { bot: b.id })) + item("Close", "x", close) + "</div>";
  }
  C.botTile = function (ctx, b, i, forced) {
    const n = C.botNow(ctx, b), size = forced || SIZE[n.kind] || "small";
    const menuOpen = C.view(ctx, "cMenu") === b.id;
    const hit = '<button type="button" class="cs-hit" aria-label="Open ' + esc(b.name) + '" ' + ctx.act("ui.tab", { key: "cExpand", value: b.id }) + "></button>";
    const head = '<div class="cs-thead"><div class="cs-thead-t"><h5 class="cs-h5">' + esc(b.name) + " · " + esc(LABEL[n.kind]) + "</h5>" + (n.kind === "approval" || n.kind === "prompt" || n.kind === "question" ? '<span class="cs-needchip">' + I("dot", 12) + "Needs you</span>" : "") + "</div>" +
      '<span class="cs-tface cs-bob" style="--d:' + (i || 0) + '">' + C.face(ctx, b, size === "big" ? 72 : 54) + "</span></div>";
    const more = '<button type="button" class="cs-tmore" aria-label="' + esc(b.name) + ' actions" aria-expanded="' + menuOpen + '" ' + ctx.act("ui.tab", { key: "cMenu", value: menuOpen ? null : b.id }) + ">" + I("more", 18) + "</button>";
    return C.tile(hit + head + '<div class="cs-tbody">' + C.botLive(ctx, b, false) + "</div>" + more + (menuOpen ? tileMenu(ctx, b) : ""),
      { bot: b, cls: "cs-bt cs-s-" + size + " cs-k-" + n.kind, key: "bt-" + b.id, style: "--d:" + (i || 0), label: b.name, attrs: ctx.feature("P.home-dashboard", "X2") });
  };

  // ------------------------------------------------------------------ the executive tile (with the composer inside)
  function execTile(ctx, compact) {
    const s = ctx.state, cin = ctx.sel.bot("cindro"), needs = ctx.sel.needsYou(), chat = ctx.sel.chat("cindro");
    const live = ctx.sel.liveJobs().filter((j) => j.state === "running");
    const sub = (needs.length ? C.n(needs.length, "thing needs", "things need") + " you." : "Nothing needs you.") + (live.length ? " " + ctx.sel.bot(live[0].bot).name + " is " + Sim.fmt.lowerFirst((ctx.sel.currentStep(live[0]) || { text: "working" }).text) + "." : "");
    const lastMe = [...chat.messages].reverse().find((m) => m.from === "me");
    const lastBot = [...chat.messages].reverse().find((m) => m.from === "bot" && !m.kind && m.text);
    const recent = lastMe && lastMe.at > s.clock.start ? '<div class="cs-xrecent" data-key="xrecent"><p class="cs-xme">' + esc(lastMe.text) + (lastMe.state === "waiting" ? " · Waiting to send" : "") + "</p>" + (lastBot && lastBot.at >= lastMe.at ? '<p class="cs-xbot">' + esc(lastBot.text.slice(0, 160)) + (lastBot.streaming ? "▍" : "") + "</p>" : '<p class="cs-xbot cs-typing"><i></i><i></i><i></i></p>') + C.link("Open the chat", ctx.go("chat", { bot: "cindro" })) + "</div>" : "";
    const needList = needs.slice(0, compact ? 2 : 3).map((x) => C.row({ key: "xn-" + x.id, lead: x.bot ? C.faceId(ctx, x.bot, 30) : '<span class="cs-icbox">' + I("server", 16) + "</span>", title: esc(x.kind === "approval" ? C.botName(ctx, x.bot) + " wants to " + Sim.fmt.lowerFirst(x.title) : x.title), attrs: x.kind === "approval" ? ctx.act("approval.open", { id: x.id }) : x.kind === "prompt" ? ctx.go("chat-coding", { bot: x.bot }) : ctx.go("inbox-needs-you") })).join("");
    const composer = '<form class="cs-say" ' + ctx.act("chat.send", { bot: "cindro" }) + ' data-feature="P.home-composer"><label class="cs-sr" for="cs-home-say">Tell Cindro what you need</label><textarea id="cs-home-say" name="text" rows="1" data-enter placeholder="Tell Cindro what you need…" ' + ctx.input("chat.input", { bot: "cindro" }) + ">" + esc(chat.draft || "") + "</textarea>" +
      '<button type="button" class="cs-say-mic" aria-label="Talk instead" ' + ctx.act("voice.open", { bot: "cindro" }) + ">" + I("mic", 18) + '</button><button type="submit" class="cs-say-send" aria-label="Send">' + I("send", 18) + "</button></form>";
    return C.tile('<h5 class="cs-h5">Cindro · your executive</h5>' + '<div class="cs-xface"><span class="cs-bob">' + C.face(ctx, cin, compact ? 76 : 112) + "</span></div>" +
      '<h2 class="cs-hi">' + esc(ctx.sel.greeting()) + ".</h2>" + '<p class="cs-xsub">' + esc(sub) + "</p>" + C.stale(ctx) +
      (needList ? '<div class="cs-xneeds">' + needList + "</div>" : "") + recent + composer,
    { cls: "cs-exec" + (compact ? " cs-exec-c" : ""), key: "exec", attrs: ctx.feature("P.home-dashboard", "P.executive-face") });
  }

  function comingTile(ctx, cls) {
    const up = ctx.sel.comingUp(4);
    return C.tile(C.h5("Coming up") + '<ul class="cs-up">' + up.map((x) => '<li data-key="up-' + esc(x.id) + '"><b>' + esc(Sim.fmt.in(x.at).replace(/^in /, "")) + "</b><span>" + esc(x.title) + "</span>" + (x.bot ? C.faceId(ctx, x.bot, 24) : "") + "</li>").join("") + "</ul>" +
      (up.length ? "" : '<p class="cs-muted">Nothing scheduled.</p>'), { cls: "cs-uptile " + (cls || "cs-s-wide"), key: "upt" });
  }
  function liveCardTile(ctx, c, i) {
    const ic = { package: "package", ci: "git-branch", weather: "snow", todo: "list" }[c.kind] || "pulse";
    const b = ctx.sel.bot(c.bot);
    const stale = ctx.now - (c.updatedAt || ctx.now) > 30 * 60000;
    return C.tile('<div class="cs-lc-h">' + I(ic, 18) + "<span>" + esc(c.title) + "</span></div>" + '<p class="cs-lc-v">' + esc(c.value) + '</p><p class="cs-lc-s">' + esc(c.sub || "") + "</p>" +
      '<p class="cs-lc-a">' + (stale ? "Updated " + esc(ctx.fmt.ago(c.updatedAt)) : "Live · " + esc(b ? b.name : "Cindro")) + "</p>" +
      '<div class="cs-lc-acts">' + (ctx.isWindows ? C.ibtn("pop-out", "Pop out", ctx.act("liveCard.popout", { id: c.id }), "cs-ib-sm") : "") + C.ibtn("arrow-up", "Move up", ctx.act("liveCard.move", { id: c.id, dir: "up" }), "cs-ib-sm") + C.ibtn("x", "Remove from Home", ctx.act("liveCard.remove", { id: c.id }), "cs-ib-sm") + "</div>",
    { cls: "cs-lc cs-s-small" + (c.kind === "ci" ? " cs-lc-ci" : ""), key: "lc-" + c.id, style: "--d:" + (i + 5), attrs: ctx.feature("P.live-cards") });
  }
  function appsTile(ctx) {
    return C.tile(C.h5("Your bots' apps") + '<div class="cs-apps">' + ctx.state.apps.map((a) => { const b = ctx.sel.bot(a.bot);
      return a.state === "none" ? '<a href="#stage-app" class="cs-appi cs-appi-none" data-key="ap-' + esc(a.bot) + '" ' + ctx.go("stage-app", { bot: a.bot }) + ">" + C.face(ctx, b, 26) + "<span>" + esc(b.name) + " hasn't built its app yet</span></a>"
        : '<a href="#stage-app" class="cs-appi" data-key="ap-' + esc(a.bot) + '" ' + C.toneAttr(b) + " " + ctx.go("stage-app", { bot: a.bot }) + ">" + I("app-window", 18) + "<span><b>" + esc(a.name) + "</b>" + esc(b.name) + "</span></a>"; }).join("") + "</div>",
    { cls: "cs-s-wide", key: "apps", attrs: ctx.feature("P.bot-apps") });
  }
  function handledTile(ctx) {
    const h = ctx.state.inbox.updates.filter((u) => u.kind === "handled").slice(0, 3);
    return C.tile(C.h5("Handled") + '<ul class="cs-hand">' + h.map((u) => '<li data-key="h-' + esc(u.id) + '">' + C.faceId(ctx, u.bot, 24) + "<span><b>" + esc(u.title) + "</b>" + esc(u.text) + "</span></li>").join("") + "</ul>", { cls: "cs-s-wide", key: "hand" });
  }
  function briefTile(ctx) {
    const b = ctx.state.inbox.updates.find((u) => u.id === "u-brief");
    if (!b) return "";
    return C.tile(C.h5("Morning brief") + '<p class="cs-brief">' + esc(b.items[0]) + "</p>" + '<div class="cs-acts">' + C.btn(b.played ? "Play again" : "Play", ctx.act("brief.play"), { kind: "white", sm: true, icon: "play" }) + C.btn("Read", ctx.go("inbox-updates"), { kind: "dark", sm: true }) + "</div>",
      { cls: "cs-s-small cs-brieft", key: "brief", color: "#7c3aed", attrs: ctx.feature("P.morning-brief") });
  }
  function hireTile(ctx) {
    const sg = ctx.state.suggestions[0];
    return '<button type="button" class="cs-tile cs-hire cs-s-small" data-key="hire" ' + ctx.act("hire.open", sg ? { id: sg.id } : {}) + ' data-feature="P.hire-bot"><b aria-hidden="true">+</b><span>Hire a bot</span>' + (sg ? "<small>" + esc(sg.text) + "</small>" : "") + "</button>";
  }
  function statsTile(ctx) {
    const st = ctx.state.systemStats;
    return C.tile(C.h5("This PC") + '<div class="cs-stats">' + [["CPU", st.cpu], ["Memory", st.ram], ["GPU", st.gpu]].map((x) => "<div><span>" + x[0] + "</span>" + C.bar(x[1] / 100) + "<b>" + x[1] + "%</b></div>").join("") + "<div><span>Network</span><b>" + st.net + " MB/s</b></div></div>", { cls: "cs-s-small", key: "stats" });
  }
  function orderBots(ctx) {
    const rank = { approval: 0, prompt: 0, question: 1, call: 2, coding: 2, task: 3, paused: 5, idle: 4 };
    return ctx.sel.bots().filter((b) => !b.executive).map((b) => ({ b, n: C.botNow(ctx, b) })).sort((x, y) => rank[x.n.kind] - rank[y.n.kind]).map((x) => x.b);
  }

  // expanded tile: the bot's tile grows to fill Home (spring)
  function expanded(ctx, id) {
    const b = ctx.sel.bot(id); if (!b) return "";
    const n = C.botNow(ctx, b);
    return '<div class="cs-expand-wrap" data-key="expand-' + esc(id) + '"><div class="cs-expand-scrim" aria-hidden="true"></div>' +
      C.tile('<div class="cs-xp-head">' + '<span class="cs-bob">' + C.face(ctx, b, ctx.isAndroid ? 76 : 120) + '</span><div class="cs-xp-t"><h5 class="cs-h5">' + esc(b.name) + " · " + esc(b.role) + '</h5><h2 class="cs-xp-name">' + esc(n.act.text) + "</h2></div>" +
        '<button type="button" class="cs-xp-close" aria-label="Shrink back" ' + ctx.act("ui.tab", { key: "cExpand", value: null }) + ">" + I("shrink", 20) + "</button></div>" +
        '<div class="cs-xp-body">' + C.botLive(ctx, b, true) + "</div>" +
        '<div class="cs-xp-foot">' + C.btn("Open chat", ctx.act("ui.tab", { key: "cExpand", value: null }) + " " + ctx.go("chat", { bot: b.id }), { kind: "solid", icon: "chat" }) +
        C.btn("Bot panel", ctx.act("ui.tab", { key: "cExpand", value: null }) + " " + ctx.go("bot-panel", { bot: b.id }), { kind: "glass", icon: "layers" }) +
        (n.job && n.job.kind === "coding" ? C.btn("Watch the code", ctx.act("ui.tab", { key: "cExpand", value: null }) + " " + ctx.go("stage-code", { bot: b.id, job: n.job.id }), { kind: "glass", icon: "terminal" }) : "") +
        (b.id === "pilot" ? C.btn("Its computer", ctx.act("ui.tab", { key: "cExpand", value: null }) + " " + ctx.go("stage-computer", { bot: b.id }), { kind: "glass", icon: "desktop" }) : "") + "</div>",
      { bot: b, cls: "cs-expand", key: "xp-" + b.id, label: b.name + " up close" }) + "</div>";
  }

  // ------------------------------------------------------------------ Home
  function homeWide(ctx) {
    const s = ctx.state, bots = orderBots(ctx);
    if (!bots.length) return '<div class="cs-bento">' + execTile(ctx) + C.tile(C.empty("bots", "No bots yet", "Cindro can make one for code, email, calls or research.", C.btn("Hire your first bot", ctx.act("hire.open"), { kind: "accent" })), { cls: "cs-s-big" }) + hireTile(ctx) + "</div>";
    const tiles = bots.map((b, i) => C.botTile(ctx, b, i + 1));
    const cards = ctx.sel.homeCards().map((c, i) => liveCardTile(ctx, c, i));
    const ex = C.view(ctx, "cExpand");
    return '<div class="cs-home' + (s.stop.active ? " cs-stopped" : "") + '"><div class="cs-bento">' + execTile(ctx) + tiles.join("") + comingTile(ctx) + briefTile(ctx) + cards.join("") + appsTile(ctx) + (ctx.detailed ? statsTile(ctx) : "") + handledTile(ctx) + hireTile(ctx) + "</div>" + (ex ? expanded(ctx, ex) : "") + "</div>";
  }
  function homeCompact(ctx) {
    const s = ctx.state, bots = orderBots(ctx), ex = C.view(ctx, "cExpand");
    const head = ctx.isAndroid ? '<header class="cs-hhead">' + '<span class="cs-hhead-t"><span class="cs-kicker">' + esc(ctx.fmt.longDay(ctx.now)) + "</span>" + '<button type="button" class="cs-mode cs-mode-sm" ' + ctx.overlay("mode-chip") + ">" + I("flag", 14) + "<span>" + esc(ctx.sel.mode().text) + "</span></button></span>" + C.stopBtn(ctx, true) + "</header>" : "";
    const cards = ctx.sel.homeCards();
    return '<div class="cs-home cs-home-c' + (s.stop.active ? " cs-stopped" : "") + '">' + head + execTile(ctx, true) +
      '<div class="cs-bento-c">' + bots.map((b, i) => { const n = C.botNow(ctx, b); return C.botTile(ctx, b, i + 1, ["approval", "prompt", "question", "coding", "call"].includes(n.kind) ? "full" : "half"); }).join("") + hireTile(ctx) + "</div>" +
      comingTile(ctx, "cs-s-full") +
      (cards.length ? '<div class="cs-lcrow" aria-label="Live cards">' + cards.map((c, i) => liveCardTile(ctx, c, i)).join("") + "</div>" : "") + appsTile(ctx) + (ex ? expanded(ctx, ex) : "") + "</div>";
  }

  // ------------------------------------------------------------------ Work (Now · Coming up · Queue · Handled)
  function nowScreen(ctx) {
    const s = ctx.state, sel = ctx.sel, fmt = ctx.fmt, live = sel.liveJobs(), q = sel.queue(), h = sel.handled();
    const liveTiles = live.map((j, i) => {
      const b = sel.bot(j.bot), st = sel.currentStep(j);
      const label = j.state === "needs-ok" ? "Needs your OK" : j.state === "needs-input" ? "Asked you" : j.state === "on-call" ? "On a call" : j.state === "starting" ? "Starting" : j.state === "laptop-offline" ? "Laptop offline" : j.state === "paused" ? "Paused" : j.state === "stopping" ? "Stopping" : st ? st.text : "Working";
      const secs = j.state === "on-call" && s.call && s.call.state === "live" ? (s.clock.now - s.call.startedAt) / 1000 : sel.jobSeconds(j);
      return C.tile('<div class="cs-nowt">' + C.face(ctx, b, 48) + '<div class="cs-nowt-m"><h5 class="cs-h5">' + esc(b.name) + '</h5><p class="cs-nowt-title">' + esc(j.title) + '</p><p class="cs-nowt-l">' + esc(label) + "</p></div>" + '<span class="cs-timer">' + esc(fmt.dur(secs)) + "</span></div>" +
        (j.progress != null ? C.bar(j.progress) : "") +
        '<div class="cs-tacts">' + (j.kind === "coding" ? C.btn("Watch", ctx.go("stage-code", { bot: j.bot, job: j.id }), { kind: "solid", sm: true }) : C.btn("Open", ctx.go(j.kind === "call" ? "call" : "chat", { bot: j.bot }), { kind: "solid", sm: true })) +
        (j.state === "needs-ok" && j.approval ? C.btn("Review", ctx.act("approval.open", { id: j.approval }), { kind: "glass", sm: true }) : "") +
        (["running", "starting", "needs-ok", "needs-input"].includes(j.state) ? C.btn("Stop", ctx.act("job.stop", { id: j.id }), { kind: "glass", sm: true }) : "") + "</div>",
      { bot: b, key: "now-" + j.id, cls: "cs-nowtile" + (j.state === "starting" ? " cs-ghost" : ""), style: "--d:" + i });
    });
    const up = sel.comingUp(4);
    const upTile = C.tile(C.h5("Coming up") + '<ul class="cs-up">' + up.map((x) => '<li data-key="cu-' + esc(x.id) + '"><b>' + esc(fmt.in(x.at)) + "</b><span>" + esc(x.title) + "</span></li>").join("") + "</ul>", { key: "cu", cls: "cs-uptile" });
    const qOpen = C.view(ctx, "cQ");
    const qrow = (j) => {
      const b = sel.bot(j.bot), menu = C.view(ctx, "cQMenu") === j.id;
      return '<li class="cs-qrow" data-key="q-' + esc(j.id) + '">' + '<span class="cs-qprio">' + (j.priority || "·") + "</span>" + C.face(ctx, b, 30) +
        '<span class="cs-qm"><b>' + esc(j.title) + "</b><span>" + esc(b.name) + " · " + (j.state === "held" ? "Held" : "Waiting") + (j.device ? " · on " + esc(j.device) : "") + (j.dependsOn ? " · after " + esc(j.dependsOn) : "") + "</span></span>" +
        '<span class="cs-qa">' + C.ibtn("arrow-up", "Move up", ctx.act("job.priority", { id: j.id, dir: "up" }), "cs-ib-sm") + C.ibtn("arrow-down", "Move down", ctx.act("job.priority", { id: j.id, dir: "down" }), "cs-ib-sm") +
        (j.state === "held" ? C.btn("Resume", ctx.act("job.resume", { id: j.id }), { kind: "dark", sm: true }) : C.btn("Hold", ctx.act("job.hold", { id: j.id }), { kind: "dark", sm: true })) +
        C.btn("Run now", ctx.act("job.run", { id: j.id }), { kind: "dark", sm: true }) + C.btn("Give to…", ctx.act("ui.tab", { key: "cQMenu", value: menu ? null : j.id }), { kind: "ghost", sm: true }) +
        C.ibtn("x", "Cancel this task", ctx.act("job.stop", { id: j.id }), "cs-ib-sm") + "</span>" +
        (menu ? '<span class="cs-qmenu">' + sel.bots().filter((x) => x.id !== j.bot).map((x) => C.chip(x.name, ctx.act("job.reassign", { id: j.id, bot: x.id }))).join("") + "</span>" : "") + "</li>";
    };
    const queueBody = q.length ? '<ol class="cs-queue">' + q.map(qrow).join("") + "</ol>" : '<p class="cs-muted">Nothing is waiting.</p>';
    const qTile = C.tile('<div class="cs-stile-h"><div><h2>Queue</h2><p class="cs-stile-sub">' + C.n(q.length, "task") + " waiting their turn</p></div>" + C.btn("Add a task", ctx.act("job.add", { bot: "cindro", title: "Draft Friday's notes" }), { kind: "dark", sm: true, icon: "plus" }) + "</div>" + queueBody, { key: "queue", cls: "cs-quetile" });
    const hTile = C.tile(C.h5("Handled") + '<ul class="cs-hand">' + h.slice(0, 5).map((j) => '<li data-key="hd-' + esc(j.id) + '">' + C.faceId(ctx, j.bot, 26) + "<span><b>" + esc(j.title) + "</b>" + esc(j.state === "failed" ? "Didn't finish: " + (j.error || "") : j.state === "stopped" ? "Stopped" : j.result || "Done") + "</span>" + (j.state === "failed" ? C.btn("Retry", ctx.act("job.retry", { id: j.id }), { kind: "dark", sm: true }) : "") + "</li>").join("") + "</ul>", { key: "hd" });
    const quiet = !live.length ? C.tile(C.empty("now", "All quiet", "No bot is working right now. Ask Cindro for something, or start a routine.", C.btn("Ask Cindro", ctx.go("chat", { bot: "cindro" }), { kind: "accent" })), { key: "quiet", cls: "cs-span2" }) : "";
    if (ctx.isAndroid || ctx.compact) {
      return C.page(ctx, { kicker: "Work", title: "Now", sub: C.n(live.length, "thing") + " happening" + (C.offline(ctx) ? " · " + C.stale(ctx) : ""), back: ctx.isAndroid ? ["an-more"] : null }, quiet + '<div class="cs-nowlist">' + liveTiles.join("") + "</div>" + upTile +
        '<button type="button" class="cs-qbar" aria-expanded="' + !!qOpen + '" ' + ctx.act("ui.toggle", { key: "cQ" }) + ">" + I("queue", 18) + "<span>Queue · " + q.length + " waiting</span>" + I(qOpen ? "chevron-down" : "chevron-up", 18) + "</button>" + (qOpen ? '<div class="cs-qsheet">' + qTile + "</div>" : "") + hTile);
    }
    return C.page(ctx, { kicker: "Work", title: "Now", sub: C.n(live.length, "thing") + " happening across your bots" + (C.offline(ctx) ? " " + C.stale(ctx) : ""), actions: C.btn("Open the coding view", ctx.go("stage-code", { bot: "forge", job: "j-build" }), { kind: "dark", icon: "terminal" }) },
      '<div class="cs-worklayout"><div class="cs-workmain">' + quiet + '<div class="cs-nowgrid">' + liveTiles.join("") + "</div>" + hTile + '</div><aside class="cs-workrail">' + upTile + qTile + "</aside></div>");
  }

  // ------------------------------------------------------------------ More (Android)
  function moreScreen(ctx) {
    const s = ctx.state, c = ctx.sel.connection(), ph = s.devices.find((d) => d.id === "pixel");
    const stop = s.stop.active
      ? '<button type="button" class="cs-bigstop cs-bigstop-on" ' + ctx.act("stop.resume") + ">" + I("fingerprint", 34) + "<span><b>Everything is stopped</b>Resume with your fingerprint</span></button>"
      : '<button type="button" class="cs-bigstop" ' + ctx.hold("stop.all", null, "stop everything") + ' data-feature="X7">' + '<i class="cs-stop-sq" aria-hidden="true"></i><span><b>STOP</b>Hold to stop every bot</span></button>';
    const tile = (icon, title, sub, attrs, color) => '<a href="#" class="cs-mtile" ' + attrs + (color ? ' style="' + C.tone(color).style + '"' : "") + ">" + '<span class="cs-mtile-ic">' + I(icon, 22) + "</span><b>" + esc(title) + "</b><span>" + esc(sub) + "</span></a>";
    const secs = ctx.settingsSections;
    return '<div class="cs-page cs-more" ' + C.feat(ctx) + '><header class="cs-phead"><div class="cs-phead-t"><span class="cs-kicker">More</span><h1>Everything else</h1></div></header>' + stop +
      '<div class="cs-mgrid">' + tile("search", "Search", "Chats, memories, tasks", ctx.go("lens"), "#3d6fe0") + tile("mic", "Voice", "Talk to Cindro", ctx.act("voice.open", { bot: "cindro" }), "#7c3aed") +
      tile("now", "Work", ctx.sel.liveJobs().length + " happening now", ctx.go("now"), "#ff9f1c") + tile("phone", "Calls", "Echo, your phone line", ctx.go("call"), "#22c55e") +
      tile("message", "Texts", "Through this phone", ctx.go("an-sms"), "#f472b6") + tile("warroom", "Red alert", "Every bot on one call", ctx.go("war-room"), "#ef4444") + "</div>" +
      C.tile(C.h5("Settings") + '<div class="cs-msets">' + Object.keys(secs).map((k) => '<div class="cs-mset"><b>' + esc(k) + "</b>" + secs[k].filter((id) => !(id === "set-remote-machines" && ctx.hidden("remote-machines"))).map((id) => '<a href="#' + id + '" ' + ctx.go(id) + ">" + esc(C.setName(ctx, id)) + "</a>").join("") + "</div>").join("") +
        '<div class="cs-mset"><b>From Cindro Core</b><a href="#custom-page" ' + ctx.go("custom-page") + ">" + esc(s.customPage.title) + "</a></div></div>", { key: "msets" }) +
      C.tile(C.h5("This phone") + C.kv([["Connection", esc(c.text)], ["Battery", esc((ph ? ph.battery : s.phone.battery) + "%")], ["Approvals", "Fingerprint"]]) +
        '<div class="cs-acts">' + C.btn("What bots may use here", ctx.go("set-this-device"), { kind: "dark", sm: true }) + C.btn("About this device", ctx.overlay("about-device"), { kind: "ghost", sm: true }) + "</div>", { key: "thisphone" }) + "</div>";
  }

  // ------------------------------------------------------------------ Dock
  function dockScreen(ctx) {
    const mode = ctx.state.win.mode;
    return '<div class="cs-dockwrap"><div class="cs-dockbar">' + C.h5("Window") + C.seg([["float", "Float"], ["docked", "Dock right"]], mode === "docked" ? "docked" : "float", (v) => ctx.act("win.dock", { mode: v }), "Window place") + C.btn("Hide", ctx.act("win.close"), { kind: "ghost", sm: true }) + "</div>" +
      '<p class="cs-docknote">' + I("info", 14) + "Cindro remembers where you put it: size, screen and maximized.</p>" + homeCompact(ctx) + "</div>";
  }

  // ------------------------------------------------------------------ Search
  function lens(ctx) {
    const s = ctx.state, q = s.ui.view.search != null ? s.ui.view.search : ctx.params.q || "";
    const r = ctx.sel.search(q);
    const box = '<div class="cs-lensbox">' + I("search", 22) + '<label class="cs-sr" for="cs-lens">Search everything</label><input id="cs-lens" type="search" autocomplete="off" placeholder="Search chats, memories, skills, tasks…" value="' + esc(q) + '" ' + ctx.input("search.query") + ">" + (ctx.isWindows ? '<kbd>Ctrl K</kbd>' : "") + "</div>";
    const switcher = '<div class="cs-switch">' + ctx.sel.bots().map((b) => '<a href="#chat" class="cs-swi" data-key="sw-' + esc(b.id) + '" ' + ctx.go("chat", { bot: b.id }) + ">" + C.face(ctx, b, 40) + "<span>" + esc(b.name) + "</span></a>").join("") + "</div>";
    let body;
    if (!r.query) body = C.tile(C.h5("Jump to a bot") + switcher, { key: "ls-sw" }) + C.tile(C.h5("Recent") + '<div class="cs-acts">' + s.searchRecent.map((x) => C.chip(x, ctx.act("search.query", { value: x }), null, { icon: "history" })).join("") + "</div>", { key: "ls-rec" });
    else if (!r.groups.length) body = C.tile(C.empty("search", "Nothing for “" + q + "”", "I searched chats, memories, skills, tasks, notes and settings.", C.btn("Ask Cindro instead", ctx.act("settings.askCindro", { text: q }), { kind: "accent", icon: "sparkle" })), { key: "ls-none" });
    else body = '<div class="cs-grid cs-lensgrid">' + r.groups.map((g, i) => C.tile(C.h5(g.name + " · " + g.items.length) + g.items.map((x, k) => C.row({ key: "lr-" + i + "-" + k, lead: x.bot ? C.faceId(ctx, x.bot, 28) : '<span class="cs-icbox">' + I({ Memories: "memory", Skills: "book", Settings: "gear", Commands: "terminal", Notes: "note" }[g.name] || "search", 16) + "</span>",
      title: esc(x.title), attrs: x.go ? ctx.go(x.go, x.params || {}) : ctx.act(x.act, x.arg || {}) })).join(""), { key: "lg-" + g.name, style: "--d:" + i })).join("") + "</div>";
    const foot = '<p class="cs-lensfoot">' + I("info", 14) + "Searched: chats, bots, memories, skills, tasks, notes, settings, commands. Not yet: files, email.</p>";
    return C.page(ctx, { kicker: "Search", title: q ? "Results" : "Find anything", back: ctx.isAndroid ? ["an-more"] : null }, box + body + (r.query ? foot : ""));
  }

  // ------------------------------------------------------------------ Wake and unreachable
  function wake(ctx) {
    const w = ctx.state.wake, cin = ctx.sel.bot("cindro");
    const err = w.error;
    const steps = '<ol class="cs-wsteps">' + w.steps.map((t, i) => { const st = i < w.step ? "done" : i === w.step && w.state === "playing" ? "now" : err && i === w.step ? "bad" : "wait";
      return '<li class="cs-ws-' + st + '" data-key="ws-' + i + '">' + I(st === "done" ? "check" : st === "bad" ? "x" : st === "now" ? "spinner" : "dot", 15) + esc(t) + "</li>"; }).join("") + "</ol>";
    const parts = []; for (let i = 0; i < 14; i++) parts.push('<i style="--a:' + i * 26 + "deg;--r:" + (90 + (i % 4) * 26) + 'px"></i>');
    return '<div class="cs-wake" ' + C.feat(ctx) + '><div class="cs-wake-glow" aria-hidden="true"></div><div class="cs-wake-parts" aria-hidden="true">' + parts.join("") + "</div>" +
      '<div class="cs-wake-face">' + C.face(ctx, cin, 188) + "</div>" + '<h1 class="cs-wake-h">' + (err ? (err === "no-token" ? "I need you to sign in again" : "I can't find Cindro Core") : w.state === "done" ? "Hi." : "Waking up") + "</h1>" + steps +
      (err ? '<div class="cs-acts cs-center">' + C.btn(err === "no-token" ? "Sign in again" : "Try again", ctx.act(err === "no-token" ? "wake.fix" : "wake.retry"), { kind: "white" }) + (err === "server-unreachable" ? C.btn("Find my server", ctx.act("conn.findServer"), { kind: "dark" }) : "") + "</div>" : "") +
      '<div class="cs-wake-foot">' + C.btn("Skip", ctx.act("wake.skip"), { kind: "ghost", sm: true }) + C.link("Turn the wake off", ctx.act("wake.off")) + "</div></div>";
  }
  function unreachable(ctx) {
    const c = ctx.sel.connection(), s = ctx.state, cin = ctx.sel.bot("cindro");
    const reason = c.noToken ? "This device was signed out of Cindro Core." : s.conn.client ? "This PC can't reach " + s.conn.client.server + " on Tailscale." : "Your " + (ctx.isAndroid ? "phone" : "PC") + " can't reach WORK-PC on Tailscale.";
    const peek = C.view(ctx, "cPeek");
    return '<div class="cs-down" ' + C.feat(ctx) + '><div class="cs-down-card">' + '<div class="cs-down-face">' + C.face(ctx, cin, 120) + "</div>" + '<h1>cindro-core isn\'t reachable</h1><p class="cs-down-why">' + esc(reason) + "</p>" +
      '<p class="cs-down-retry">' + (c.state === "unreachable" ? "Tried " + C.n(Math.max(3, c.failures), "time") + ". Trying again when you ask." : "Trying again in " + c.retryIn + " s") + "</p>" +
      '<div class="cs-acts cs-center">' + (c.noToken ? C.btn("Sign in again", ctx.act("conn.noToken", { on: false }), { kind: "white", lg: true }) : C.btn("Retry now", ctx.act("conn.retry"), { kind: "white", lg: true, icon: "refresh" })) + C.btn("Find my server", ctx.act("conn.findServer"), { kind: "dark", lg: true }) + C.btn("Check Tailscale", ctx.act("conn.openTailscale"), { kind: "dark", lg: true }) + "</div>" +
      '<button type="button" class="cs-link" aria-expanded="' + !!peek + '" ' + ctx.act("ui.toggle", { key: "cPeek" }) + ">" + (peek ? "Hide what you had" : "Peek at what you had") + "</button>" +
      (peek ? '<div class="cs-down-peek">' + ctx.sel.bots().slice(0, 4).map((b) => '<div class="cs-down-p">' + C.face(ctx, b, 28) + "<span><b>" + esc(b.name) + "</b>" + esc(b.role) + '</span><span class="cs-stale">' + I("clock", 12) + "From " + esc(ctx.fmt.ago(s.conn.lastOnline)) + "</span></div>").join("") + "</div>" : "") + "</div></div>";
  }

  Sim.extendLook("c", {
    screens: {
      home: (ctx) => '<div class="cs-homewrap" ' + C.feat(ctx) + ">" + (ctx.isAndroid || ctx.compact ? homeCompact(ctx) : homeWide(ctx)) + "</div>",
      now: nowScreen, "an-more": moreScreen, dock: dockScreen, lens, wake, "core-unreachable": unreachable,
    },
  });
})();
