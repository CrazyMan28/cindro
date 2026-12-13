// Look B · Paper — Inbox (needs you, updates, messages), Search (lens) and the phone's texts.
(function () {
  "use strict";
  const Sim = window.Sim, B = Sim.B, esc = B.esc;
  const WORD = { approval: "wants your OK", prompt: "asks to go on", question: "asked you", conflict: "found a clash" };

  function tabs(ctx) {
    const c = ctx.sel.inboxCounts();
    const items = [{ id: "inbox-needs-you", label: "Needs you", badge: c.needs }, { id: "inbox-updates", label: "Updates", badge: c.updates }, { id: "inbox-messages", label: "Messages", badge: c.messages }]
      .map((x) => Object.assign(x, { active: ctx.screen === x.id }));
    return B.navTabs(ctx, items, "Inbox sections");
  }
  function frame(ctx, title, em, lede, inner, right) {
    if (ctx.isAndroid) return B.page(ctx, B.ptop(ctx, "Inbox", { noBack: true, right: right || "" }) + '<div class="b-scrollx">' + tabs(ctx) + "</div>" + B.stale(ctx) + inner);
    return B.page(ctx, B.head(title, em, lede, right) + '<div style="margin:-6px 0 22px">' + tabs(ctx) + "</div>" + B.stale(ctx) + inner);
  }

  // ------------------------------------------------------------------ needs you
  function filterRow(ctx, cur) {
    const bots = ctx.sel.bots().filter((b) => !b.archived);
    return '<div class="b-qchips" role="group" aria-label="Filter by bot">' + B.chip("Everyone", B.tab("inboxBot", ""), !cur) +
      bots.map((b) => '<button type="button" class="b-chip b-chip-face" aria-pressed="' + (cur === b.id) + '" ' + B.tab("inboxBot", b.id) + ">" + B.disc(ctx, b, 24, { noGlow: true }) + esc(b.name) + (B.needs(ctx, b.id) ? ' <span class="b-badge">' + ctx.sel.needsYou(b.id).length + "</span>" : "") + "</button>").join("") + "</div>";
  }
  function fullItem(ctx, it) {
    const r = it.ref;
    let extra = "";
    if (it.kind === "approval") {
      const open = !!B.view(ctx, "deny-" + r.id, false);
      extra = '<div class="b-tk-more">' + (r.rule ? '<p class="b-small">' + ctx.icon("shield", 13) + " Rule: " + esc(r.rule) + "</p>" : "") +
        (r.ifApprove ? '<p class="b-small"><b>If you approve:</b> ' + esc(r.ifApprove) + "</p>" : "") +
        (r.scopes && r.scopes.length > 1 && r.state === "pending" ? '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span class="b-tiny">How long</span>' + B.seg(r.scopes.map((x) => [x, x]), r.scope, (v) => ctx.act("approval.scope", { id: r.id, scope: v }), "How long this OK lasts") + "</div>" : "") +
        (open ? '<form class="b-inline-form" ' + ctx.act("approval.deny", { id: r.id }) + '><label class="b-sr" for="dn-' + esc(r.id) + '">What should change</label><input class="b-input b-grow" id="dn-' + esc(r.id) + '" name="note" placeholder="Tell ' + esc(B.botName(ctx, r.bot)) + ' what to change">' + B.btn("Deny", "", { kind: "danger", sm: true, type: "submit" }) + B.btn("Cancel", ctx.act("ui.toggle", { key: "deny-" + r.id }), { kind: "ghost", sm: true }) + "</form>" : "") + "</div>";
      const acts = B.needActions(ctx, it) + (r.state === "pending" && !open ? B.btn("Deny…", ctx.act("ui.toggle", { key: "deny-" + r.id }), { kind: "ghost", sm: true }) : "");
      return card(ctx, it, extra, acts);
    }
    if (it.kind === "question" && r.free) {
      extra = '<form class="b-inline-form" ' + ctx.act("question.answer", { id: r.id }) + '><label class="b-sr" for="qa-' + esc(r.id) + '">Your answer</label><input class="b-input b-grow" id="qa-' + esc(r.id) + '" name="answer" placeholder="Or say it your way…">' + B.btn("Answer", "", { kind: "ink", sm: true, type: "submit" }) + "</form>";
    }
    return card(ctx, it, extra, B.needActions(ctx, it));
  }
  function card(ctx, it, extra, acts) {
    const chatGo = it.bot ? B.link("Open the chat", ctx.go(it.kind === "prompt" ? "chat-coding" : "chat", { bot: it.bot }), true) : "";
    return '<article class="b-card b-ticket b-in" data-key="nd-' + esc(it.id) + '"><div class="b-tk-h">' + B.needFace(ctx, it, 40) + '<span class="b-grow"><b>' + esc(B.needWho(ctx, it)) + "</b> " + esc(WORD[it.kind]) + " · " + esc(ctx.fmt.ago(it.at)) + "</span>" + chatGo + "</div>" +
      '<h3 class="b-tk-t">' + esc(it.title) + "</h3>" + B.needBody(ctx, it) + extra + '<div class="b-tk-b">' + acts + "</div></article>";
  }
  function receipts(ctx, bot) {
    const s = ctx.state, out = [];
    s.approvals.forEach((a) => { if ((!bot || a.bot === bot) && !["pending", "checking", "waiting-phone", "pin-entry"].includes(a.state)) out.push({ key: a.id, bot: a.bot, t: a.action, s: a.state === "withdrawn" ? B.botName(ctx, a.bot) + " withdrew this" : a.receipt || (a.state === "approved" ? "Approved" : "Denied"), at: a.resolvedAt || a.createdAt, tone: a.state === "approved" ? "green" : "line" }); });
    s.questions.forEach((q) => { if ((!bot || q.bot === bot) && q.state !== "pending") out.push({ key: q.id, bot: q.bot, t: q.text, s: "Answered: " + (q.answer || "") + (q.by ? " · by " + q.by : ""), at: q.answeredAt || q.askedAt, tone: "green" }); });
    s.inbox.conflicts.forEach((c) => { if ((!bot || c.bot === bot) && c.state !== "pending") out.push({ key: c.id, bot: c.bot, t: c.file, s: c.choice === "keep-both" ? "Kept both copies" : "Kept one copy", at: c.at, tone: "green" }); });
    out.sort((a, b) => (b.at || 0) - (a.at || 0));
    if (!out.length) return "";
    return '<section style="margin-top:28px">' + B.secHead("Handled", "", out.length) + '<div class="b-card b-quiet"><div class="b-rows">' + out.slice(0, 8).map((x) => B.row({ key: "rc-" + x.key, lead: x.bot ? B.disc(ctx, x.bot, 30, { noGlow: true }) : B.ico(ctx, "server", true), t: x.t, s: x.s, r: '<span class="b-tiny">' + esc(ctx.fmt.ago(x.at)) + "</span>" })).join("") + "</div></div></section>";
  }
  function needsYou(ctx) {
    const cur = B.view(ctx, "inboxBot", "") || "";
    const items = ctx.sel.needsYou(cur || undefined);
    const n = ctx.sel.needsYou().length;
    const lede = n ? B.word(n) + (n === 1 ? " thing is" : " things are") + " waiting on you." : "Nothing is waiting on you.";
    const list = items.length ? '<div class="b-list">' + items.map((it) => fullItem(ctx, it)).join("") + "</div>" :
      '<div class="b-card b-allclear">' + B.disc(ctx, "cindro", 64) + '<div><p class="b-serif">All clear.</p><p class="b-muted">' + (cur ? esc(B.botName(ctx, cur)) + " doesn't need you right now." : "Nothing needs you. I'll tap you on the shoulder when something does.") + "</p></div></div>";
    return frame(ctx, "Needs", "you", lede, filterRow(ctx, cur) + '<div style="height:16px"></div>' + list + receipts(ctx, cur));
  }

  // ------------------------------------------------------------------ updates
  function upItem(ctx, u) {
    const src = (u.bot ? B.botName(ctx, u.bot) : "Cindro") + " · " + (u.kind === "alert" ? "Alert" : u.kind === "review" ? (u.sub === "skill" ? "New skill" : "Memory") : "Noticed") + (u.from ? " · " + u.from : "");
    let acts = "";
    if (u.kind === "review") acts = u.resolved ? B.tag(u.resolved === "approved" ? "Saved" : "Not saved", u.resolved === "approved" ? "green" : "line") : B.btn(u.sub === "skill" ? "Save skill" : "Remember", ctx.act("review.approve", { id: u.id }), { kind: "ink", sm: true }) + B.btn("Reject", ctx.act("review.reject", { id: u.id }), { kind: "ghost", sm: true });
    else if (u.kind === "handled") acts = "";
    else acts = (u.done ? B.tag("Done", "green", "check") : B.chip("Later", ctx.act("update.mark", { id: u.id, as: "later" }), u.later ? true : null) + B.chip("Done", ctx.act("update.mark", { id: u.id, as: "done" })) + B.chip("Not important", ctx.act("update.mark", { id: u.id, as: "not-important" }))) +
      (u.always ? B.tag("Always tells you", "blue") : B.chip("Always tell me", ctx.act("update.mark", { id: u.id, as: "always" }))) + (u.from && !u.muted ? B.chip("Mute " + u.from, ctx.act("update.mute", { from: u.from })) : "");
    return '<article class="b-card b-upd b-in' + (u.urgent ? " urgent" : "") + (u.done ? " done" : "") + '" data-key="up-' + esc(u.id) + '"><div class="b-tk-h">' + (u.bot ? B.disc(ctx, u.bot, 32, { noGlow: true }) : "") + '<span class="b-grow b-tiny">' + esc(src) + "</span>" + (u.urgent ? B.tag("Urgent", "terra", "alert") : "") + '<span class="b-tiny">' + esc(ctx.fmt.ago(u.at)) + "</span></div>" +
      '<h3 class="b-upd-t">' + esc(u.title) + "</h3>" + (u.text ? '<p class="b-small">' + esc(u.text) + "</p>" : "") + (acts ? '<div class="b-qchips" style="margin-top:10px">' + acts + "</div>" : "") + "</article>";
  }
  function brief(ctx, u) {
    const vs = ctx.state.voiceSession, playing = vs.state === "speaking" && vs.bot === "cindro" && u.played;
    return '<article class="b-card b-brief b-in" data-key="up-brief"><div class="b-tk-h">' + B.disc(ctx, "cindro", 40) + '<span class="b-grow"><span class="b-kicker">Morning brief</span><span class="b-tiny" style="display:block">' + esc(ctx.fmt.ago(u.at)) + "</span></span>" +
      (playing ? B.btn("Playing…", ctx.act("voice.stop"), { kind: "soft", sm: true, icon: "volume" }) : B.btn("Play", ctx.act("brief.play"), { kind: "ink", sm: true, icon: "play" })) + B.btn("Run it now", ctx.act("brief.runNow"), { kind: "ghost", sm: true, icon: "refresh" }) + "</div>" +
      '<ul class="b-brief-l">' + u.items.map((x, i) => '<li data-key="bi-' + i + '">' + esc(x) + "</li>").join("") + "</ul>" + (playing ? '<div class="b-wave" aria-hidden="true">' + Array.from({ length: 24 }, (_, i) => '<i style="--i:' + i + '"></i>').join("") + "</div>" : "") + "</article>";
  }
  function updates(ctx) {
    const f = B.view(ctx, "updFilter", "all");
    const all = ctx.state.inbox.updates.filter((u) => !u.muted || u.kind === "review");
    const pick = (u) => f === "all" ? true : f === "briefs" ? u.kind === "brief" : f === "alerts" ? u.kind === "alert" || u.kind === "noticed" : f === "reviews" ? u.kind === "review" : true;
    const live = all.filter((u) => pick(u) && u.kind !== "handled" && !(u.done && u.kind !== "review") && !u.later);
    const later = all.filter((u) => pick(u) && u.later && !u.done);
    const handled = all.filter((u) => u.kind === "handled" && f === "all");
    const m = ctx.sel.mode();
    const quiet = m.name !== "Free" ? '<div class="b-note">' + ctx.icon("moon", 16) + "<span>" + esc(m.name) + " is on, so only urgent alerts make a sound. The rest wait here.</span></div>" : "";
    const filters = '<div class="b-qchips" role="group" aria-label="Show">' + [["all", "All"], ["briefs", "Briefs"], ["alerts", "Alerts"], ["reviews", "Reviews"]].map((x) => B.chip(x[1], B.tab("updFilter", x[0]), f === x[0])).join("") +
      '<span class="b-grow"></span>' + B.btn("Mark all seen", ctx.act("update.seen"), { kind: "ghost", sm: true, icon: "check" }) + "</div>";
    const body = (live.length ? '<div class="b-list">' + live.map((u) => u.kind === "brief" ? brief(ctx, u) : upItem(ctx, u)).join("") + "</div>" : B.empty(ctx, "inbox", "Nothing new", "Briefs, alerts and things bots notice land here.", B.btn("Run the brief now", ctx.act("brief.runNow"), { kind: "soft", sm: true }))) +
      (later.length ? '<section style="margin-top:24px">' + B.secHead("Later", "", later.length) + '<div class="b-list">' + later.map((u) => upItem(ctx, u)).join("") + "</div></section>" : "") +
      (handled.length ? '<section style="margin-top:24px">' + B.secHead("Handled for you", "", handled.length) + '<div class="b-card b-quiet"><div class="b-rows">' + handled.map((u) => B.row({ key: "hd-" + u.id, lead: B.disc(ctx, u.bot, 30, { noGlow: true }), t: u.title, s: u.text, r: '<span class="b-tiny">' + esc(ctx.fmt.ago(u.at)) + "</span>" })).join("") + "</div></div></section>" : "");
    return frame(ctx, "What", "happened", "Briefs, alerts, and what bots want to remember.", quiet + filters + '<div style="height:14px"></div>' + body);
  }

  // ------------------------------------------------------------------ messages
  function threadRow(ctx, t, cur) {
    const lead = t.bot && t.kind === "bot" ? B.disc(ctx, t.bot, 38, { noGlow: true }) : '<span class="b-avatar" aria-hidden="true">' + esc((t.from || "?").slice(0, 1)) + "</span>";
    const sub = (t.subject ? t.subject + " · " : "") + (t.text || "");
    return '<button type="button" class="b-row b-thread-row' + (t.unread ? " unread" : "") + '" data-key="th-' + esc(t.id) + '"' + (cur ? ' aria-current="true"' : "") + " " + ctx.act("msg.open", { thread: t.id }) + ">" + lead +
      '<div class="b-row-main"><div class="b-row-t">' + esc(t.from) + (t.vip ? " " + B.tag("VIP", "amber") : "") + (t.priority === "high" ? " " + B.tag("Important", "terra") : "") + (t.urgent ? " " + B.tag("Urgent", "terra") : "") + (t.pendingDelete ? " " + B.tag("Deletes when online", "line") : "") + '</div><div class="b-row-s b-ellip">' + esc(sub) + "</div></div>" +
      '<span class="b-tiny">' + esc(ctx.fmt.ago(t.at)) + "</span></button>";
  }
  function threadView(ctx, t) {
    const via = t.kind === "email" ? "Email" + (t.bot ? " · " + B.botName(ctx, t.bot) + " reads it" : "") : t.kind === "text" ? "Text message" : "From " + B.botName(ctx, t.bot);
    return '<div class="b-card b-tview" data-key="tv-' + esc(t.id) + '"><div class="b-tk-h">' + B.ibtn(ctx.isAndroid ? "chevron-left" : "x", "Close", ctx.act("msg.close")) + '<span class="b-grow"><b class="b-serif" style="font-size:22px;font-weight:400">' + esc(t.from) + '</b><span class="b-tiny" style="display:block">' + esc(via) + "</span></span>" +
      (t.kind === "text" || t.kind === "bot" ? B.ibtn("call", "Call back", ctx.act("msg.callBack", { with: t.from })) : "") + B.ibtn("trash", "Delete", ctx.act("msg.delete", { thread: t.id })) + "</div>" +
      (t.subject ? '<p class="b-serif" style="font-size:20px;margin:6px 0 0">' + esc(t.subject) + "</p>" : "") +
      '<div class="b-tmsgs" data-autoscroll="th-' + esc(t.id) + '">' + t.messages.map((m, i) => '<div class="' + (m.from === "me" ? "b-m-me" : "b-m-bot") + '" data-key="tm-' + i + '">' + (m.from === "me" ? '<div class="b-bub">' + esc(m.text) + "</div>" + (m.state === "waiting" ? '<span class="b-mstate">' + ctx.icon("clock", 12) + "Waiting to send</span>" : "") : '<p class="b-said">' + esc(m.text) + "</p>") + '<span class="b-tiny">' + esc(ctx.fmt.time(m.at)) + "</span></div>").join("") + "</div>" +
      (t.replies && t.replies.length ? '<div class="b-qchips">' + t.replies.map((r) => B.chip(r, ctx.act("msg.quick", { thread: t.id, reply: r }))).join("") + "</div>" : "") +
      '<form class="b-inline-form" ' + ctx.act("msg.reply", { thread: t.id }) + '><label class="b-sr" for="rp-' + esc(t.id) + '">Reply to ' + esc(t.from) + '</label><input class="b-input b-grow" id="rp-' + esc(t.id) + '" name="text" autocomplete="off" placeholder="Reply to ' + esc(t.from) + '…">' + B.btn("Send", "", { kind: "ink", sm: true, type: "submit", icon: "arrow-up" }) + "</form></div>";
  }
  function callsList(ctx) {
    const h = ctx.state.callHistory || [];
    if (!h.length) return B.empty(ctx, "call", "No calls yet", "Calls your bots make or take show up here.");
    return '<div class="b-list">' + h.map((c) => {
      const open = !!B.view(ctx, "call-" + c.id, false);
      const icon = c.dir === "missed" ? "call-in" : c.dir === "screened" ? "shield" : c.dir === "out" ? "call" : "call-in";
      return '<article class="b-card b-card-pad b-in" data-key="cl-' + esc(c.id) + '"><div class="b-tk-h">' + B.ico(ctx, icon, true) + '<span class="b-grow"><b>' + esc(c.with) + '</b><span class="b-tiny" style="display:block">' + esc({ missed: "Missed", screened: "Screened", out: "You called", in: "Called you" }[c.dir] || "") + (c.duration ? " · " + esc(c.duration) : "") + " · " + esc(ctx.fmt.ago(c.at)) + "</span></span>" +
        B.btn("Call back", ctx.act("msg.callBack", { with: c.with }), { kind: "soft", sm: true, icon: "call" }) + "</div>" +
        (c.note ? '<p class="b-small" style="margin-top:8px">' + esc(c.note) + "</p>" : "") + (c.summary ? '<p class="b-small">' + esc(c.summary) + "</p>" : "") + (c.voicemail ? '<p class="b-quote">' + esc(c.voicemail) + "</p>" : "") +
        (c.transcript ? '<div style="margin-top:8px">' + B.link(open ? "Hide what was said" : "Read what was said", ctx.act("ui.toggle", { key: "call-" + c.id })) + (open ? '<ul class="b-transcript">' + c.transcript.map((x, i) => '<li data-key="tr-' + i + '">' + esc(x) + "</li>").join("") + "</ul>" : "") + "</div>" : "") + "</article>";
    }).join("") + "</div>";
  }
  function captures(ctx) {
    const cs = ctx.state.inbox.captures;
    const drop = ctx.isWindows ? '<button type="button" class="b-drop" ' + ctx.act("capture.drop", { name: "meeting-notes.pdf" }) + ">" + ctx.icon("upload", 22) + "<span><b>Drop to send to a bot</b><span class=\"b-tiny\" style=\"display:block\">Or click to drop a sample file</span></span></button>" : "";
    return drop + (cs.length ? '<div class="b-list">' + cs.map((c) => '<article class="b-card b-card-pad b-in" data-key="cp-' + esc(c.id) + '"><div class="b-tk-h">' + B.ico(ctx, c.kind === "image" ? "image" : "file", true) + '<span class="b-grow"><b>' + esc(c.what) + '</b><span class="b-tiny" style="display:block">' + esc(c.from) + " · " + esc(ctx.fmt.ago(c.at)) + "</span></span>" + B.tag(c.status, "green", "check") + "</div>" +
      (c.extracted ? '<p class="b-small" style="margin-top:8px">Pulled out: ' + esc(c.extracted) + "</p>" : "") +
      '<div class="b-qchips" style="margin-top:10px"><span class="b-tiny" style="align-self:center">Send to</span>' + ["scout", "atlas", "forge", "cindro"].map((b) => B.chip(B.botName(ctx, b), ctx.act("capture.reroute", { id: c.id, bot: b }), c.to === b)).join("") + B.ibtn("trash", "Delete " + c.what, ctx.act("capture.delete", { id: c.id }), "", 16) + "</div></article>").join("") + "</div>" :
      B.empty(ctx, "share", "Nothing captured", "Share something from your phone, or drop a file on the window."));
  }
  function messages(ctx) {
    const f = B.view(ctx, "msgFilter", "messages");
    const s = ctx.state;
    const cur = s.ui.view.thread && s.inbox.threads.find((t) => t.id === s.ui.view.thread);
    const filters = '<div class="b-qchips" role="group" aria-label="Show">' + [["messages", "Messages"], ["calls", "Calls"], ["captures", "Captures"]].map((x) => B.chip(x[1], B.tab("msgFilter", x[0]), f === x[0])).join("") + "</div>";
    let body;
    if (f === "calls") body = callsList(ctx);
    else if (f === "captures") body = captures(ctx);
    else {
      const threads = s.inbox.threads.slice().sort((a, b) => b.at - a.at);
      const list = threads.length ? '<div class="b-card"><div class="b-rows">' + threads.map((t) => threadRow(ctx, t, cur && cur.id === t.id)).join("") + "</div></div>" : B.empty(ctx, "message", "No messages", "Texts, emails and notes from your bots show up here.");
      if (ctx.isAndroid || ctx.compact) body = cur ? threadView(ctx, cur) : list;
      else body = '<div class="b-split"><div>' + list + "</div><div>" + (cur ? threadView(ctx, cur) : '<div class="b-card b-card-pad b-empty" style="min-height:260px">' + ctx.icon("message", 28) + '<p class="b-serif">Pick a conversation</p></div>') + "</div></div>";
    }
    return frame(ctx, "Messages", "& calls", "From your bots and the outside world.", filters + '<div style="height:14px"></div>' + body);
  }

  // ------------------------------------------------------------------ search
  function lens(ctx) {
    const q = ctx.state.ui.view.search || "";
    const r = ctx.sel.search(q);
    const box = '<form class="b-search b-search-big" role="search" ' + ctx.act("search.query") + ">" + ctx.icon("search", 20) + '<label class="b-sr" for="b-lens-q">Search everything</label><input id="b-lens-q" name="value" autocomplete="off" placeholder="Search chats, memories, tasks, settings…" value="' + esc(q) + '" ' + ctx.input("search.query") + ">" +
      (q ? B.ibtn("x", "Clear", ctx.act("search.query", { value: "" }), "", 17) : (ctx.isAndroid ? "" : '<kbd class="b-kbd">Ctrl K</kbd>')) + "</form>";
    let body;
    if (!q) {
      body = '<section style="margin-top:20px">' + B.secHead("Recent") + '<div class="b-qchips">' + (ctx.state.searchRecent || []).map((t) => B.chip(t, ctx.act("search.query", { value: t }))).join("") + "</div></section>" +
        '<section style="margin-top:24px">' + B.secHead("Jump to a bot") + '<div class="b-qchips">' + ctx.sel.bots().filter((b) => !b.archived).map((b) => '<button type="button" class="b-chip b-chip-face" ' + ctx.go("chat", { bot: b.id }) + ">" + B.disc(ctx, b, 24, { noGlow: true }) + esc(b.name) + "</button>").join("") + "</div></section>";
    } else if (!r.groups.length) {
      body = B.empty(ctx, "search", "Nothing for “" + q + "”", "Cindro can look further: the web, your email, your files.", B.btn("Ask Cindro", ctx.act("chat.send", { bot: "cindro", text: "Find " + q }) + " " + ctx.go("chat", { bot: "cindro" }), { kind: "ink", sm: true, icon: "sparkle" }));
    } else {
      body = r.groups.map((g) => '<section class="b-in" style="margin-top:20px" data-key="lg-' + esc(g.name) + '">' + B.secHead(g.name, "", g.items.length) + '<div class="b-card"><div class="b-rows">' + g.items.map((it, i) => {
        const lead = it.bot ? B.disc(ctx, it.bot, 30, { noGlow: true }) : B.ico(ctx, { Memories: "memory", Skills: "puzzle", Tasks: "task", Notes: "note", Settings: "settings", Commands: "terminal", Chats: "message", Bots: "bots" }[g.name] || "search", true);
        const attrs = it.act ? ctx.act(it.act, it.arg || {}) : ctx.go(it.go, it.params || {});
        return B.rowBtn({ key: "lr-" + g.name + i, lead, t: it.title, r: ctx.icon("chevron-right", 16) }, attrs);
      }).join("") + "</div></div></section>").join("");
    }
    const foot = '<p class="b-tiny" style="margin-top:22px">Searched: chats, bots, memories, skills, tasks, notes, settings and commands. Not yet: files and email.</p>';
    const inner = box + body + foot;
    if (ctx.isAndroid) return B.page(ctx, B.ptop(ctx, "Search", { noBack: true }) + inner);
    return B.page(ctx, B.head("Find", "anything", "Chats, memories, tasks, settings and commands, in one box.") + inner, "b-narrow");
  }

  // ------------------------------------------------------------------ phone texts
  function sms(ctx) {
    const s = ctx.state, sm = s.sms;
    if (!sm.permission) return B.page(ctx, B.ptop(ctx, "Texts") + B.empty(ctx, "message", "Let Cindro read texts?", "So Echo can see texts like appointment reminders and answer them when you ask.", B.btn("Allow texts", ctx.act("sms.permission", { on: true }), { kind: "ink" })));
    const cur = s.ui.view.sms && sm.threads.find((t) => t.id === s.ui.view.sms);
    if (cur) {
      return B.page(ctx, B.ptop(ctx, cur.with, { back: ctx.act("sms.close") }) + '<div class="b-tmsgs" data-autoscroll="sms-' + esc(cur.id) + '">' + cur.messages.map((m, i) => {
        const mine = m.from === "me" || m.from === "bot";
        return '<div class="' + (mine ? "b-m-me" : "b-m-bot") + (m.failed ? " failed" : "") + '" data-key="sm-' + i + '">' + (mine ? '<div class="b-bub">' + esc(m.text) + "</div>" : '<p class="b-said">' + esc(m.text) + "</p>") +
          '<span class="b-tiny">' + (m.sentBy ? "Sent by " + esc(m.sentBy) + " · " : "") + esc(ctx.fmt.time(m.at)) + "</span>" + (m.failed ? '<span class="b-mstate">' + ctx.icon("alert", 12) + esc(m.reason || "Didn't send") + " " + B.link("Try again", ctx.act("sms.retry", { thread: cur.id })) + "</span>" : "") + "</div>";
      }).join("") + "</div>" +
        '<form class="b-inline-form" style="margin-top:12px" ' + ctx.act("sms.reply", { thread: cur.id }) + '><label class="b-sr" for="sms-in">Text ' + esc(cur.with) + '</label><input class="b-input b-grow" id="sms-in" name="text" autocomplete="off" placeholder="Text ' + esc(cur.with) + '…"><button type="submit" class="b-ibtn b-ibtn-ink" aria-label="Send">' + ctx.icon("arrow-up", 19) + "</button></form>");
    }
    const list = sm.threads.length ? '<div class="b-card"><div class="b-rows">' + sm.threads.map((t) => {
      const last = t.messages[t.messages.length - 1];
      const failed = t.messages.some((m) => m.failed);
      return B.rowBtn({ key: "st-" + t.id, lead: '<span class="b-avatar" aria-hidden="true">' + esc(t.with.slice(0, 1)) + "</span>", t: t.with + (t.unread ? " ·" : ""), s: (last.sentBy ? last.sentBy + ": " : "") + last.text, r: failed ? B.tag("Didn't send", "terra") : '<span class="b-tiny">' + esc(ctx.fmt.ago(t.at)) + "</span>" }, ctx.act("sms.open", { thread: t.id }));
    }).join("") + "</div></div>" : B.empty(ctx, "message", "No texts", "Texts on this phone show up here.");
    return B.page(ctx, B.ptop(ctx, "Texts") + '<div class="b-card b-card-pad" style="margin-bottom:16px">' + B.row({ t: "Let Echo send texts from this phone", s: "Echo always tells you what it sent. 2FA codes stay hidden.", r: B.switch(sm.botMaySend, ctx.act("sms.allowBot"), "Let Echo send texts") }) + "</div>" + list);
  }

  Sim.extendLook("b", { screens: { "inbox-needs-you": needsYou, "inbox-updates": updates, "inbox-messages": messages, lens, "an-sms": sms } });
})();
