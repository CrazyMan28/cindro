// Look B · Paper: Home, Now, Dock, More (Android), the Android launcher and the Windows desktop.
// Also the shared pieces other parts reuse: team strip, tickets, job cards, timeline, ask bar.
(function () {
  "use strict";
  const Sim = window.Sim, B = Sim.B, esc = Sim.esc;

  // ------------------------------------------------------------------ team strip
  B.team = function (ctx, opts) {
    opts = opts || {};
    const bots = ctx.sel.bots().slice().sort((a, b) => (b.executive ? 1 : 0) - (a.executive ? 1 : 0) || (B.needs(ctx, b.id) ? 1 : 0) - (B.needs(ctx, a.id) ? 1 : 0) || (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
    return '<div class="b-team" role="list" aria-label="Your team" ' + ctx.feature("P.bots-nav-pinning", "B2.activity") + ">" + bots.map((b, i) => {
      const a = ctx.sel.activity(b.id), need = B.needs(ctx, b.id);
      const dim = a.text.indexOf("Paused") === 0 || a.text === "Offline";
      return '<a role="listitem" href="#chat" class="b-mate b-in' + (need ? " need" : "") + (dim ? " dim" : "") + '" style="--d:' + i + '" data-key="mate-' + esc(b.id) + '" ' + ctx.go(opts.to || "chat", { bot: b.id }) + ' aria-label="' + esc(b.name + ": " + a.text) + '">' +
        B.disc(ctx, b, 46) + '<span style="min-width:0"><b>' + esc(b.name) + (b.pinned && !b.executive ? ' <span class="b-sr">pinned</span>' : "") + "</b><small>" + esc(a.text) + "</small></span></a>";
    }).join("") + (opts.noHire ? "" : '<button type="button" class="b-mate b-mate-add" ' + ctx.act("hire.open") + ">" + ctx.icon("plus", 18) + "<span><b>Hire a bot</b></span></button>") + "</div>";
  };

  // ------------------------------------------------------------------ tickets (things that need you)
  const KIND_WORD = { approval: "wants your OK", prompt: "wants your OK", question: "asked you", conflict: "found a clash" };
  B.needFace = function (ctx, it, z) {
    if (it.bot) return B.disc(ctx, it.bot, z);
    return '<span class="b-disc" style="--c:#8a8174;width:' + z + "px;height:" + z + 'px;color:var(--p-soft-fg)">' + ctx.icon("server", Math.round(z * 0.5)) + "</span>";
  };
  B.needWho = (ctx, it) => it.bot ? B.botName(ctx, it.bot) : (it.source || (it.ref && it.ref.source) || "Your homelab");
  // the action buttons for one item. phone approvals are HOLD to allow.
  B.needActions = function (ctx, it, opts) {
    opts = opts || {};
    const r = it.ref, out = [];
    if (it.kind === "approval") {
      if (r.state === "checking") return '<span class="b-tag b-tag-blue">' + ctx.icon("spinner", 13, { cls: "b-spin" }) + "Checking the rules…</span>";
      if (r.state === "waiting-phone") return '<span class="b-pend">' + ctx.icon("fingerprint", 15) + "Waiting for your phone…</span>" + B.btn("Use recovery PIN", ctx.act("approval.usePin", { id: r.id }), { kind: "ghost", sm: true });
      if (r.state === "pin-entry") return B.btn("Enter your recovery PIN", ctx.act("approval.open", { id: r.id }), { kind: "ink", icon: "key" });
      const send = /^Send /.test(r.action) ? "Send it" : /^Call /.test(r.action) ? "Make the call" : /^Buy /.test(r.action) ? "Buy it" : "Allow";
      if (ctx.isAndroid) out.push(B.btn("Hold to " + send.toLowerCase().replace(" it", ""), ctx.hold("approval.approve", { id: r.id }, send.toLowerCase()), { kind: "ink", hold: true, icon: "fingerprint", lg: !opts.sm }));
      else out.push(B.btn(send, ctx.act("approval.approve", { id: r.id }), { kind: "ink", icon: "check" }));
      out.push(B.btn(/^Send /.test(r.action) ? "Edit first" : "See details", ctx.act("approval.open", { id: r.id }), { kind: "soft" }));
      out.push(B.btn("Not now", ctx.act("approval.deny", { id: r.id }), { kind: "ghost" }));
    } else if (it.kind === "prompt") {
      if (ctx.isAndroid) out.push(B.btn("Hold to allow", ctx.hold("job.allow", { id: r.id }, "allow"), { kind: "ink", hold: true, icon: "fingerprint" }));
      else out.push(B.btn("Allow", ctx.act("job.allow", { id: r.id }), { kind: "ink", icon: "check" }));
      out.push(B.btn("Look first", ctx.go("chat-coding", { bot: r.bot }), { kind: "soft" }));
      out.push(B.btn("Deny", ctx.act("job.deny", { id: r.id }), { kind: "ghost" }));
    } else if (it.kind === "question") {
      return '<div class="b-chips">' + r.options.map((o, i) => B.chip(o, ctx.act("question.answer", { id: r.id, answer: o }) + (i === 0 ? ' data-first' : ""))).join("") + "</div>";
    } else if (it.kind === "conflict") {
      out.push(B.btn("Keep both", ctx.act("conflict.resolve", { id: r.id, choice: "keep-both" }), { kind: "ink" }));
      out.push(B.btn("Keep the laptop's", ctx.act("conflict.resolve", { id: r.id, choice: "laptop" }), { kind: "soft" }));
      out.push(B.btn("Keep this PC's", ctx.act("conflict.resolve", { id: r.id, choice: "pc" }), { kind: "soft" }));
    }
    return out.join("");
  };
  B.needBody = function (ctx, it) {
    const r = it.ref;
    if (it.kind === "approval") {
      const q = r.preview ? '<p class="b-quote">' + esc(r.preview) + "</p>" : r.ifApprove ? '<p class="b-quote">' + esc(r.ifApprove) + "</p>" : "";
      return q + '<div class="b-tk-meta">' + (r.risk === "high" ? B.tag("Big one", "terra", "shield") : r.risk === "medium" ? B.tag("Worth a look", "amber") : B.tag("Low risk", "green")) +
        (r.why ? '<span class="b-small">' + esc(r.why) + "</span>" : "") + (r.expiresAt ? '<span class="b-tiny">' + ctx.icon("clock", 12) + " Expires " + esc(ctx.fmt.in(r.expiresAt)) + "</span>" : "") + "</div>" +
        (ctx.detailed && r.command ? '<pre class="b-code">' + esc(r.command) + "</pre>" : "");
    }
    if (it.kind === "prompt") return '<p class="b-quote">' + esc((r.prompt.files || []).join(", ")) + "</p>" + '<div class="b-tk-meta">' + B.tag("Coding task", "blue", "code") + '<span class="b-small">' + esc(r.title) + "</span></div>";
    if (it.kind === "question") return (r.why ? '<p class="b-quote">' + esc(r.why) + "</p>" : "") + (r.blocking ? '<div class="b-tk-meta">' + B.tag("Waiting on you", "amber", "hourglass") + "</div>" : "");
    if (it.kind === "conflict") return '<p class="b-quote">' + esc(r.file) + " in " + esc(r.folder) + "</p>";
    return "";
  };
  B.ticket = function (ctx, it, i, n, opts) {
    opts = opts || {};
    const nav = n > 1 && !opts.noNav ? '<span class="b-tk-nav">' + B.ibtn("chevron-left", "Previous", ctx.act("ui.tab", { key: "ticket", value: (i - 1 + n) % n })) + "<span>" + (i + 1) + " of " + n + "</span>" + B.ibtn("chevron-right", "Next", ctx.act("ui.tab", { key: "ticket", value: (i + 1) % n })) + "</span>" : "";
    return '<article class="b-card b-ticket" data-key="tk-' + esc(it.id) + '" aria-label="' + esc(B.needWho(ctx, it) + " " + KIND_WORD[it.kind] + ": " + it.title) + '">' +
      '<div class="b-tk-h">' + B.needFace(ctx, it, 40) + "<span><b>" + esc(B.needWho(ctx, it)) + "</b> " + esc(KIND_WORD[it.kind]) + " · " + esc(ctx.fmt.ago(it.at)) + "</span>" + (n > 1 && opts.noNav ? "" : n > 1 ? "" : "") + "</div>" +
      '<h3 class="b-tk-t">' + esc(it.title) + "</h3>" + B.needBody(ctx, it) +
      '<div class="b-tk-b">' + B.needActions(ctx, it) + nav + "</div></article>";
  };
  B.ticketStack = function (ctx) {
    const items = ctx.sel.needsYou(), n = items.length;
    if (!n) return '<div class="b-card b-allclear b-in" data-key="allclear">' + B.disc(ctx, "cindro", 64) + '<div><p class="b-serif">All clear.</p><p class="b-muted">Nothing needs you. I\'ll tap you on the shoulder when something does.</p></div></div>';
    const i = Math.min(n - 1, Math.max(0, +B.view(ctx, "ticket", 0) || 0));
    return '<div class="b-stack" ' + ctx.feature("X.needs-you", "A.approvals") + ">" + (n > 2 ? '<div class="b-stack-behind two" aria-hidden="true"></div>' : "") + (n > 1 ? '<div class="b-stack-behind" aria-hidden="true"></div>' : "") + B.ticket(ctx, items[i], i, n) + "</div>";
  };

  // ------------------------------------------------------------------ job cards and timeline
  B.jobGo = function (ctx, j) {
    if (j.kind === "coding") return ctx.go("chat-coding", { bot: j.bot });
    if (j.kind === "call" || j.state === "on-call") return ctx.go("call");
    return ctx.go("chat", { bot: j.bot });
  };
  B.jobCard = function (ctx, j, opts) {
    opts = opts || {};
    const b = ctx.sel.bot(j.bot);
    const timer = j.state === "on-call" && ctx.state.call && ctx.state.call.state === "live" ? ctx.fmt.dur((ctx.now - ctx.state.call.startedAt) / 1000) : ctx.fmt.dur(ctx.sel.jobSeconds(j));
    return '<div class="b-card b-work" data-key="job-' + esc(j.id) + '" style="cursor:default">' +
      '<div class="b-work-r">' + B.disc(ctx, b, 40) + '<a href="#chat" class="b-grow" style="text-decoration:none;color:inherit" ' + B.jobGo(ctx, j) + "><b>" + esc(j.title) + "</b><p>" + esc(b ? b.name : "") + " · " + esc(B.jobWord(ctx, j)) + ' · <span style="font-variant-numeric:tabular-nums">' + esc(timer) + "</span></p></a>" +
      (opts.stop ? B.ibtn("stop", "Stop this task", ctx.act("job.stop", { id: j.id }), "", 17) : "") + "</div>" +
      (j.state === "starting" ? '<p class="b-small" style="margin-top:10px">' + ctx.icon("spinner", 14, { cls: "b-spin" }) + " Starting · " + esc(ctx.fmt.dur(ctx.sel.jobSeconds(j))) + "</p>" : B.jobLive(ctx, j)) + "</div>";
  };
  B.timeline = function (ctx, n) {
    const items = ctx.sel.comingUp(n || 4);
    if (!items.length) return '<p class="b-small">Nothing scheduled.</p>';
    return '<ol class="b-tl">' + items.map((x) => '<li data-key="cu-' + esc(x.id) + '"><time>' + esc(ctx.fmt.time(x.at).replace(" ", "")) + "</time><span>" + esc(x.title) + (x.bot ? ' <span class="b-tiny">· ' + esc(B.botName(ctx, x.bot)) + "</span>" : "") + '</span><span class="b-tiny">' + esc(ctx.fmt.in(x.at)) + "</span></li>").join("") + "</ol>";
  };
  B.askBar = function (ctx, opts) {
    opts = opts || {};
    const c = ctx.sel.chat("cindro"), msgs = (c && c.messages) || [];
    const li = msgs.map((m) => m.from === "bot" && m.text && !m.kind).lastIndexOf(true), last = li >= 0 ? msgs[li] : null;
    // Only a reply to something you just asked, while it streams and for a short while after.
    const asked = last && msgs.slice(Math.max(0, li - 4), li).some((m) => m.from === "me");
    const recent = asked && (last.streaming || ctx.now - last.at < 30000) && B.view(ctx, "askHide", "") !== String(last.id || last.at);
    return '<div class="b-ask" ' + ctx.feature("P.ask-anything") + ">" +
      (recent ? '<div class="b-card b-whisper b-in" data-key="ask-reply">' + B.disc(ctx, "cindro", 30) + '<div class="b-grow"><p class="b-whisper-t">' + esc(last.text.length > 220 ? last.text.slice(0, 220) + "…" : last.text) + (last.streaming ? '<span class="b-caret"></span>' : "") + "</p>" + B.link("Open the chat", ctx.go("chat", { bot: "cindro" })) + "</div>" +
        (last.streaming ? "" : B.ibtn("x", "Hide this reply", B.tab("askHide", String(last.id || last.at)), "b-whisper-x", 16)) + "</div>" : "") +
      '<form class="b-card b-askbar" ' + ctx.act("chat.send", { bot: "cindro" }) + '><label class="b-sr" for="b-ask-in">Ask Cindro anything</label>' +
      '<input id="b-ask-in" name="text" autocomplete="off" placeholder="Ask Cindro anything…">' +
      B.ibtn("mic", "Talk to Cindro", ctx.act("voice.open", { bot: "cindro" }), "b-ibtn-soft") + '<button type="submit" class="b-ibtn b-ibtn-ink" aria-label="Send">' + ctx.icon("arrow-up", 19) + "</button></form></div>";
  };

  // ------------------------------------------------------------------ home pieces
  function heroText(ctx) {
    const s = ctx.state, n = ctx.sel.needsCount();
    const g = ctx.sel.greeting().split(",")[0] + ".";
    let em;
    if (s.stop.active) em = "Everything is stopped.";
    else if (!n) em = "Nothing needs you.";
    else em = B.word(n) + (n === 1 ? " thing needs you." : " things need you.");
    const parts = [];
    ctx.sel.bots().forEach((b) => {
      const a = ctx.sel.activity(b.id);
      if (a.tone !== "live") return;
      let t = a.text.split(" · ")[0];
      if (/^On a call/.test(t)) t = t.replace("On a call", "on a call");
      parts.push(b.name + " is " + ctx.fmt.lowerFirst(t));
    });
    const m = ctx.sel.mode();
    let lede = parts.length ? (parts.length > 1 ? parts.slice(0, -1).join(", ") + " and " + parts[parts.length - 1] : parts[0]) + "." : "Your bots are quiet right now.";
    if (s.stop.active) lede = "Every task, call and routine is paused until you resume.";
    if (m.name !== "Free") lede += " " + m.name + " is on until " + ctx.fmt.time(m.until || ctx.now) + ".";
    return { g, em, lede };
  }
  function briefCard(ctx) {
    const b = ctx.state.inbox.updates.find((u) => u.id === "u-brief");
    if (!b) return "";
    const playing = ctx.state.voiceSession.state === "speaking" && ctx.state.voiceSession.bot === "cindro";
    return '<section class="b-card b-card-pad b-in" style="--d:1" data-key="brief" ' + ctx.feature("A.briefs") + ">" + '<div class="b-sec-head">' + B.kicker("Morning brief", ctx.fmt.time(b.at)) + B.stale(ctx) + "</div>" +
      '<ul class="b-steplist" style="margin:0 0 14px">' + b.items.map((x) => '<li><span class="st">' + ctx.icon("dot", 14) + "</span>" + esc(x) + "</li>").join("") + "</ul>" +
      '<div class="b-acts">' + (playing ? '<span class="b-tag b-tag-blue">' + ctx.icon("volume", 13) + "Playing…</span>" + B.btn("Stop", ctx.act("voice.interrupt"), { kind: "ghost", sm: true }) : B.btn(b.played ? "Play again" : "Play", ctx.act("brief.play"), { kind: "ink", icon: "play", sm: true })) + B.link("All updates", ctx.go("inbox-updates"), true) + "</div></section>";
  }
  function liveCards(ctx) {
    const cards = ctx.sel.homeCards();
    if (!cards.length) return "";
    return '<section class="b-sec" ' + ctx.feature("N.widgets-canvas") + ">" + B.secHead("Saved cards", B.stale(ctx)) + '<div class="b-feed">' + cards.map((c, i) => {
      const old = ctx.now - (c.updatedAt || ctx.now) > 30 * 60000;
      return '<div class="b-card b-live b-in" style="--d:' + i + '" data-key="lc-' + esc(c.id) + '">' + '<span class="b-tiny">' + esc(c.title) + (old ? " · " + esc(ctx.fmt.ago(c.updatedAt)) : "") + '</span><span class="b-live-v">' + esc(c.value) + '</span><span class="b-small">' + esc(c.sub || "") + "</span>" +
        '<span class="b-live-acts">' + (i > 0 ? B.ibtn("arrow-up", "Move " + c.title + " up", ctx.act("liveCard.move", { id: c.id, dir: "up" }), "", 15) : "") + (i < cards.length - 1 ? B.ibtn("arrow-down", "Move " + c.title + " down", ctx.act("liveCard.move", { id: c.id, dir: "down" }), "", 15) : "") +
        (ctx.isWindows ? B.ibtn("pop-out", "Pop out " + c.title, ctx.act("liveCard.popout", { id: c.id }), "", 15) : "") + "</span></div>";
    }).join("") + "</div></section>";
  }
  function appsGallery(ctx) {
    const apps = ctx.state.apps;
    return '<section class="b-sec" ' + ctx.feature("P.bot-apps") + ">" + B.secHead("Your bots' apps") + '<div class="b-apps">' + apps.map((a, i) => {
      const b = ctx.sel.bot(a.bot);
      if (a.state === "none") return '<button type="button" class="b-card b-app b-app-none b-in" style="--d:' + i + '" data-key="app-' + esc(a.bot) + '" ' + ctx.go("stage-app", { bot: a.bot }) + ">" + B.disc(ctx, b, 34) + '<span class="b-small">' + esc(b ? b.name : "") + " hasn't built its app yet</span></button>";
      return '<button type="button" class="b-card b-app b-in" style="--d:' + i + '" data-key="app-' + esc(a.bot) + '" ' + ctx.go("stage-app", { bot: a.bot }) + '><span style="display:flex;gap:10px;align-items:center">' + B.disc(ctx, b, 34) + '<span><b style="display:block;font-size:14.5px">' + esc(a.name) + '</b><span class="b-tiny">by ' + esc(b ? b.name : "") + "</span></span></span>" +
        '<table class="b-mini-table"><tbody>' + (a.rows || []).slice(0, 3).map((r) => "<tr><td>" + esc(r.name) + "</td><td>" + esc(r.price) + "</td></tr>").join("") + "</tbody></table></button>";
    }).join("") + "</div></section>";
  }
  function handled(ctx) {
    const done = ctx.sel.handled().slice(0, 3).map((j) => ({ id: j.id, bot: j.bot, t: j.state === "failed" ? "Didn't work: " + j.title : j.title, s: j.state === "failed" ? j.error : j.result || "Done", at: j.endedAt, bad: j.state === "failed" }));
    const ups = ctx.state.inbox.updates.filter((u) => u.kind === "handled").map((u) => ({ id: u.id, bot: u.bot, t: u.title, s: u.text, at: u.at }));
    const all = done.concat(ups).sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 4);
    return '<section class="b-sec" ' + ctx.feature("P.home-dashboard") + ">" + B.secHead("Handled for you", B.link("See all", ctx.go("now"), true)) + '<div class="b-card b-setcard"><div class="b-rows">' + all.map((x) =>
      B.row({ key: "hd-" + x.id, lead: B.disc(ctx, x.bot, 34), t: esc(x.t), s: esc(x.s || "") + " · " + esc(ctx.fmt.ago(x.at || ctx.now)), r: x.bad ? B.btn("Try again", ctx.act("job.retry", { id: x.id }), { kind: "soft", sm: true }) : '<span class="b-t-ok">' + ctx.icon("check", 18) + "</span>" })).join("") + "</div></div></section>";
  }
  function devicesCard(ctx) {
    return '<section class="b-sec" ' + ctx.feature("N.remote-presence-heartbeat") + ">" + B.secHead("Devices", B.link("Manage", ctx.go("set-devices"), true)) + '<div class="b-card b-setcard"><div class="b-rows">' + ctx.state.devices.filter((d) => !(d.id === "pixel" && ctx.state.phone.unpaired)).map((d) =>
      B.row({ key: "dv-" + d.id, lead: B.ico(ctx, d.icon, true), t: esc(d.name) + (d.thisDevice ? ' <span class="b-tag">this PC</span>' : ""), s: esc(d.kind) + (d.battery ? " · " + d.battery + "% battery" : "") + (d.latency ? " · " + d.latency + " ms" : ""), r: '<span class="' + (d.status === "online" ? "b-t-ok" : "b-t-muted") + ' b-small"><i class="b-dot"></i> ' + (d.status === "online" ? "Online" : "Offline") + "</span>" })).join("") + "</div></div></section>";
  }
  function detailedStats(ctx) {
    if (!ctx.detailed) return "";
    const st = ctx.state.systemStats, by = ctx.state.usage.byBot;
    return '<section class="b-sec" ' + ctx.feature("N.system-stats") + ">" + B.secHead("Under the hood") +
      '<div class="b-statbar" style="margin-bottom:16px">' + [["CPU", st.cpu + "%"], ["Memory", st.ram + "%"], ["Network", st.net + " MB/s"], ["Graphics", st.gpu + "%"]].map((x) => '<div class="b-card b-stat"><span class="b-tiny">' + x[0] + "</span><b>" + esc(x[1]) + "</b></div>").join("") + "</div>" +
      '<div class="b-card b-card-pad">' + B.kicker("Work by bot today") + '<div class="b-hbars">' + by.map((x) => '<div class="b-hbar"><span>' + esc(B.botName(ctx, x.bot)) + "</span>" + B.bar(x.share, "", false) + "<span>" + x.share + "%</span></div>").join("") + "</div></div></section>";
  }
  function sideColumn(ctx) {
    const live = ctx.sel.liveJobs().filter((j) => ["running", "starting", "on-call", "stopping", "laptop-offline"].includes(j.state));
    return '<aside class="b-side" aria-label="Happening now and coming up">' +
      '<div class="b-sec">' + B.secHead("Happening now", B.link("See all", ctx.go("now"), true)) + (live.length ? live.map((j) => B.jobCard(ctx, j)).join("") : '<div class="b-card b-card-pad b-small">Nobody is working right now.</div>') + "</div>" +
      '<div class="b-sec">' + B.secHead("Coming up") + '<div class="b-card b-card-pad" ' + ctx.feature("A.routines") + ">" + B.timeline(ctx, 4) + "</div></div>" +
      (ctx.compact || ctx.isAndroid ? "" : devicesCard(ctx)) + "</aside>";
  }

  function home(ctx) {
    const s = ctx.state, t = heroText(ctx);
    if (ctx.sel.bots().length <= 1) {
      return '<div class="b-home">' + B.page(ctx, '<div class="b-hero b-in"><h1>' + esc(t.g) + " <em>Just you and me.</em></h1><p class=\"b-lede\">You don't have any bots yet. Tell me what you want help with and I'll make one.</p></div>" +
        B.card('<div class="b-acts">' + B.btn("Hire a bot", ctx.act("hire.open"), { kind: "ink", icon: "plus" }) + B.btn("Restore an archived bot", ctx.go("bots"), { kind: "soft" }) + "</div>")) + B.askBar(ctx) + "</div>";
    }
    const dateline = '<div class="b-dateline"><span>' + esc(ctx.fmt.longDay(ctx.now)) + " · " + esc(ctx.fmt.time(ctx.now)) + "</span>" + B.stale(ctx) +
      (ctx.isWindows && !ctx.compact ? '<span class="b-grow"></span>' + B.seg([["simple", "Simple"], ["detailed", "Detailed"]], ctx.sel.level(), (v) => ctx.act("ui.level", { level: v }), "How much detail") : "") + "</div>";
    const hero = '<div class="b-hero b-in" ' + ctx.feature("P.home-dashboard") + "><h1>" + esc(t.g) + " <em>" + esc(t.em) + '</em></h1><p class="b-lede">' + esc(t.lede) + "</p>" +
      (s.stop.active ? '<div class="b-acts" style="margin:-8px 0 24px">' + B.btn(ctx.isWindows ? "Resume on my phone" : "Resume", ctx.act("stop.resume"), { kind: "ink", icon: "play" }) + "</div>" : "") + "</div>";
    const left = dateline + hero + B.ticketStack(ctx) + '<div class="b-sec" style="margin-top:34px">' + briefCard(ctx) + "</div>" + liveCards(ctx) + appsGallery(ctx) + handled(ctx) + detailedStats(ctx) +
      (ctx.compact || ctx.isAndroid ? devicesCard(ctx) : "");
    const page = ctx.compact || ctx.isAndroid
      ? '<div class="b-page">' + dateline + hero + B.ticketStack(ctx) + sideColumn(ctx) + '<div class="b-sec" style="margin-top:28px">' + briefCard(ctx) + "</div>" + liveCards(ctx) + appsGallery(ctx) + handled(ctx) + detailedStats(ctx) + devicesCard(ctx) + "</div>"
      : '<div class="b-page"><div class="b-grid2"><div style="min-width:0">' + left + "</div>" + sideColumn(ctx) + "</div></div>";
    const top = ctx.isAndroid ? '<div class="b-ptop" style="padding:10px 18px 2px"><span class="b-word" aria-hidden="true">cindro</span><span class="b-grow"></span>' + B.connPill(ctx) + B.ibtn("search", "Search", ctx.go("lens")) + "</div>" : "";
    return '<div class="b-home"' + B.featAttr(ctx) + ">" + top + B.team(ctx) + page + B.askBar(ctx) + "</div>";
  }

  // ------------------------------------------------------------------ Now
  function now(ctx) {
    const s = ctx.state;
    const live = ctx.sel.liveJobs(), queue = ctx.sel.queue(), done = ctx.sel.handled();
    const running = live.filter((j) => j.state === "running" || j.state === "starting").length;
    const calls = live.filter((j) => j.state === "on-call").length;
    const lede = live.length ? [running ? B.n(running, "task") + " running" : "", calls ? B.n(calls, "call") + " going" : "", queue.length ? B.n(queue.length, "task") + " waiting their turn" : ""].filter(Boolean).join(", ") + "." : "Quiet. Nothing is running right now.";
    const openKey = B.view(ctx, "reassign", "");
    const qRow = (j, i) => {
      const b = ctx.sel.bot(j.bot);
      return '<div class="b-row" data-key="q-' + esc(j.id) + '">' + '<span class="b-it" style="font-size:24px;width:28px;color:var(--p-muted)">' + (i + 1) + "</span>" + B.disc(ctx, b, 34) +
        '<div class="b-row-main"><div class="b-row-t">' + esc(j.title) + (j.state === "held" ? " " + B.tag("On hold", "amber") : "") + '</div><div class="b-row-s">' + esc(b ? b.name : "") + (j.device ? " · on " + esc(j.device) : "") + (j.queuedAt ? " · added " + esc(ctx.fmt.ago(j.queuedAt)) : "") + "</div>" +
        (openKey === j.id ? '<div class="b-chips" style="margin-top:8px">' + ctx.sel.bots().filter((x) => x.id !== j.bot).map((x) => B.chip("Give to " + x.name, ctx.act("job.reassign", { id: j.id, bot: x.id }))).join("") + "</div>" : "") + "</div>" +
        '<div class="b-row-r">' + (i > 0 ? B.ibtn("arrow-up", "Do sooner", ctx.act("job.priority", { id: j.id, dir: "up" }), "", 16) : "") + (i < queue.length - 1 ? B.ibtn("arrow-down", "Do later", ctx.act("job.priority", { id: j.id, dir: "down" }), "", 16) : "") +
        (j.state === "held" ? B.btn("Resume", ctx.act("job.resume", { id: j.id }), { kind: "soft", sm: true }) : B.btn("Hold", ctx.act("job.hold", { id: j.id }), { kind: "soft", sm: true })) +
        B.btn("Reassign", ctx.act("ui.tab", { key: "reassign", value: openKey === j.id ? "" : j.id }), { kind: "ghost", sm: true }) + B.ibtn("x", "Cancel this task", ctx.act("job.stop", { id: j.id }), "", 16) + "</div></div>";
    };
    const body = B.head("Now", null, esc(lede) + " " + B.stale(ctx)) +
      '<div class="' + (ctx.compact ? "" : "b-grid2") + '"><div style="min-width:0">' +
      '<section class="b-sec">' + B.secHead("Live", null, live.length || null) + (live.length ? live.map((j) => B.jobCard(ctx, j, { stop: true })).join("") : B.card(B.empty(ctx, "sparkle", "Quiet for now", "Start something from any chat, or add a task below."))) + "</section>" +
      '<section class="b-sec" ' + ctx.feature("A.queue") + ">" + B.secHead("Queue", null, queue.length || null) + '<div class="b-card b-setcard"><div class="b-rows">' + (queue.length ? queue.map(qRow).join("") : '<p class="b-small" style="padding:16px 0">Nothing waiting.</p>') + "</div>" +
      '<form class="b-inline-form" style="padding:4px 0 16px" ' + ctx.act("job.add", { bot: "cindro" }) + '><label class="b-sr" for="b-addtask">Add a task</label><input class="b-input" id="b-addtask" name="title" placeholder="Add a task for Cindro…" autocomplete="off">' + B.btn("Add", "", { kind: "ink", type: "submit", icon: "plus" }) + "</form></div></section>" +
      '<section class="b-sec">' + B.secHead("Handled", null, done.length || null) + '<div class="b-card b-setcard"><div class="b-rows">' + (done.length ? done.map((j) => B.row({ key: "h-" + j.id, lead: B.disc(ctx, j.bot, 34),
        t: esc(j.title), s: esc(j.state === "failed" ? j.error || "Didn't work" : j.state === "stopped" ? "Stopped" : j.result || "Done") + " · " + esc(ctx.fmt.ago(j.endedAt || ctx.now)) + (j.fix && j.state === "failed" ? " · " + esc(j.fix) : ""),
        r: j.state === "failed" ? B.btn("Try again", ctx.act("job.retry", { id: j.id }), { kind: "soft", sm: true }) : j.state === "stopped" ? '<span class="b-tiny">Stopped</span>' : '<span class="b-t-ok">' + ctx.icon("check", 18) + "</span>" })).join("") : '<p class="b-small" style="padding:16px 0">Nothing finished yet today.</p>') + "</div></div></section>" +
      "</div>" + (ctx.compact ? '<section class="b-sec">' + B.secHead("Coming up") + B.card(B.timeline(ctx, 5)) + "</section>" : '<aside class="b-side"><section class="b-sec">' + B.secHead("Coming up") + B.card(B.timeline(ctx, 6)) + "</section></aside>") + "</div>";
    return (ctx.isAndroid ? B.ptop(ctx, "") : "") + B.page(ctx, body);
  }

  // ------------------------------------------------------------------ Dock (Windows)
  function dock(ctx) {
    const mode = ctx.state.win.mode;
    return '<div class="b-page" style="padding:8px 18px 0"' + B.featAttr(ctx) + '><div class="b-acts" style="justify-content:space-between">' +
      '<span class="b-small">' + ctx.icon("dock-right", 15) + " Docked to the right edge</span>" +
      B.seg([["float", "Float"], ["docked", "Dock right"]], mode === "docked" ? "docked" : "float", (v) => ctx.act("win.dock", { mode: v }), "Window placement") + B.btn("Hide", ctx.act("win.close"), { kind: "ghost", sm: true }) + "</div></div>" +
      ctx.renderScreen("home", {});
  }

  // ------------------------------------------------------------------ More (Android)
  function more(ctx) {
    const s = ctx.state, me = s.devices.find((d) => d.id === "pixel") || {};
    const secs = ctx.settingsSections;
    const SEC_ICON = { You: "user", Bots: "bots", Connections: "plug", Permissions: "shield", Vault: "key", "Usage & updates": "chart" };
    const stopTile = s.stop.active
      ? '<div class="b-card b-card-pad" style="display:flex;gap:14px;align-items:center;background:var(--p-terra-bg)">' + ctx.icon("stop", 30) + '<div class="b-grow"><b>Everything is stopped</b><p class="b-small">Resume with your fingerprint.</p></div>' + B.btn("Resume", ctx.act("stop.resume"), { kind: "ink", icon: "fingerprint" }) + "</div>"
      : '<button type="button" class="b-btn b-btn-stop b-hold b-btn-wide" style="min-height:76px;border-radius:24px;font-size:18px" ' + ctx.hold("stop.all", null, "stop everything") + ' aria-label="Hold to stop everything">' + ctx.icon("stop", 24) + "<span>Hold to STOP everything</span></button>";
    return '<div class="b-page"' + B.featAttr(ctx) + ">" + '<h1 class="b-serif" style="font-size:40px;margin:6px 0 18px">More</h1>' + stopTile +
      '<div class="b-grid-cards" style="grid-template-columns:1fr 1fr;margin:16px 0 8px">' +
      [["Search", "search", ctx.go("lens")], ["Talk", "mic", ctx.act("voice.open", { bot: "cindro" })], ["Now", "activity", ctx.go("now")], ["Calls", "call", ctx.go("call")], ["Texts", "message", ctx.go("an-sms")], ["Red alert room", "warroom", ctx.go("war-room")]].map((x) =>
        '<button type="button" class="b-card b-app" style="min-height:76px;flex-direction:row;align-items:center" ' + x[2] + ">" + B.ico(ctx, x[1], true) + "<b>" + esc(x[0]) + "</b></button>").join("") + "</div>" +
      '<section class="b-sec">' + B.kicker("Settings") + '<div class="b-card b-setcard"><div class="b-rows">' + Object.keys(secs).map((k) => B.rowBtn({ key: "ms-" + k, lead: B.ico(ctx, SEC_ICON[k] || "settings", true), t: esc(k), s: esc(secs[k].length + (secs[k].length === 1 ? " page" : " pages")), r: ctx.icon("chevron-right", 18) }, ctx.go(secs[k][0]))).join("") + "</div></div></section>" +
      '<section class="b-sec">' + B.kicker("This phone") + '<div class="b-card b-setcard"><div class="b-rows">' +
      B.row({ lead: B.ico(ctx, "wifi", true), t: "Connected to " + esc(s.core.host), s: esc(ctx.sel.connection().text) }) +
      B.row({ lead: B.ico(ctx, "battery", true), t: s.phone.battery + "% battery", s: "Cindro may run in the background" }) +
      B.rowBtn({ lead: B.ico(ctx, "sliders", true), t: "What bots may use here", s: esc(s.thisDevice.phoneTools.filter((x) => x.value !== "off").length + " of " + s.thisDevice.phoneTools.length + " allowed"), r: ctx.icon("chevron-right", 18) }, ctx.go("set-this-device")) +
      B.rowBtn({ lead: B.ico(ctx, "info", true), t: "About this device", s: "Why some settings live only on your PC", r: ctx.icon("chevron-right", 18) }, ctx.overlay("about-device")) +
      "</div></div></section>" + '<p class="b-tiny" style="text-align:center;margin-top:18px">' + esc(me.name || "This phone") + " · Cindro " + esc(s.core.appVersion) + "</p></div>";
  }

  // ------------------------------------------------------------------ Android launcher
  function launcher(ctx) {
    const s = ctx.state, offline = s.conn.state === "unreachable" || B.offline(ctx);
    const edit = !!B.view(ctx, "wedit", false);
    const cards = s.liveCards.filter((c) => c.onPhone || (c.onHome && c.order <= 2 && c.onPhone !== false));
    const others = s.liveCards.filter((c) => !cards.includes(c));
    const a = ctx.sel.activity("cindro");
    const sizeCls = (c) => ((c.size || "2x2") === "4x2" || (c.size || "") === "2x1" ? " w4" : "");
    const widget = (c) => '<div class="b-wdg' + sizeCls(c) + '" data-key="w-' + esc(c.id) + '" style="cursor:default">' +
      '<button type="button" style="all:unset;cursor:pointer;display:flex;flex-direction:column;gap:3px" ' + ctx.act("app.open", { screen: "stage-canvas", params: { bot: c.bot || "cindro" } }) + "><strong>" + esc(c.title) + '</strong><span class="v">' + esc(s.phone.previewsWiped ? "—" : c.value) + "</span><span>" + esc(c.sub || "") + "</span><span>" + (offline ? "Last updated " : "Updated ") + esc(ctx.fmt.ago(c.updatedAt || ctx.now)) + "</span></button>" +
      (edit ? '<div class="b-acts" style="margin-top:6px">' + B.btn("Size " + (c.size || "2x2"), ctx.act("widget.size", { id: c.id }), { kind: "soft", sm: true }) + B.btn("Remove", ctx.act("widget.remove", { id: c.id }), { kind: "ghost", sm: true, cls: "b-on-dark" }) + "</div>" : "") + "</div>";
    return '<div class="b-sys ' + B.cls(ctx, "") + '" style="position:absolute;inset:0"' + B.featAttr(ctx) + '><div class="b-launch">' +
      '<div><div class="t">' + esc(ctx.fmt.clock(ctx.now)) + '</div><div class="d">' + esc(ctx.fmt.longDay(ctx.now)) + "</div></div>" +
      '<button type="button" class="b-wdg b-wdg-face" ' + ctx.act("app.open", { screen: "chat", params: { bot: "cindro" } }) + " " + ctx.feature("C.bot-face-widget") + ">" + B.rawDisc(ctx, "#f4efe6", "blob", offline ? "offline" : ctx.sel.face("cindro"), 60) + '<span class="b-grow"><strong>Cindro</strong><br><span>' + esc(offline ? "Offline · can't reach your PC" : a.text) + "</span></span></button>" +
      (s.phone.previewsWiped ? '<div class="b-wdg">' + ctx.icon("eye-off", 18) + "<span>Previews were wiped when this phone was unpaired</span></div>" : '<div class="b-wdgs" ' + ctx.feature("C.live-widgets-home", "C.launcher-preview-widget") + ">" + cards.map(widget).join("") + "</div>") +
      (edit && others.length ? '<div class="b-wdg"><strong>Add a widget</strong><div class="b-acts">' + others.map((c) => B.btn(c.title, ctx.act("widget.add", { id: c.id, size: "2x2" }), { kind: "soft", sm: true, icon: "plus" })).join("") + "</div></div>" : "") +
      '<div class="b-acts" style="justify-content:space-between;align-items:center">' + '<button type="button" class="b-wdg" style="flex-direction:row;align-items:center;padding:10px 16px" ' + ctx.act("voice.sayHey") + ">" + ctx.icon("mic", 18) + "<strong>Say “Hey Cindro”</strong></button>" +
      '<button type="button" class="b-wdg" style="flex-direction:row;align-items:center;padding:10px 16px" ' + ctx.act("ui.toggle", { key: "wedit" }) + "><strong>" + (edit ? "Done" : "Edit widgets") + "</strong></button></div>" +
      '<div class="b-lapps">' + [["Cindro", "sparkle", ctx.act("app.open")], ["Phone", "call"], ["Messages", "message"], ["Chrome", "globe"], ["Camera", "camera"], ["Photos", "image"], ["Clock", "clock"], ["Settings", "settings"]].map((x) =>
        x[2] ? '<button type="button" class="b-lapp cindro" ' + x[2] + " " + ctx.feature("C.deep-links") + "><span>" + B.rawDisc(ctx, "#f4efe6", "blob", offline ? "offline" : "idle", 50) + "</span>" + esc(x[0]) + "</button>" : '<span class="b-lapp off"><span>' + ctx.icon(x[1], 24) + "</span>" + esc(x[0]) + "</span>").join("") + "</div></div></div>";
  }

  // ------------------------------------------------------------------ Windows desktop
  function desktop(ctx) {
    const s = ctx.state, a = ctx.sel.bots().map((b) => ctx.sel.activity(b.id)).find((x) => x.tone === "amber" || x.tone === "live") || ctx.sel.activity("cindro");
    const lines = ["Shopping list", "- milk", "- coffee beans", "- batteries (AA)"];
    const shown = s.driving.active ? lines.slice(0, 1 + Math.min(3, s.driving.step || 0)) : lines;
    return '<div class="b-sys ' + B.cls(ctx, "") + '" style="position:absolute;inset:0"' + B.featAttr(ctx) + '><div class="b-wall"></div>' +
      '<div class="b-wall-ic">' + [["Recycle Bin", "trash"], ["Notepad", "note"], ["Chrome", "globe"], ["Downloads", "folder"]].map((x) => "<span>" + ctx.icon(x[1], 30) + esc(x[0]) + "</span>").join("") + "</div>" +
      '<div class="b-notepad" aria-label="Notepad window"><div>shopping list.txt - Notepad</div><pre>' + esc(shown.join("\n")) + (s.driving.active ? "▍" : "") + "</pre></div>" +
      '<div class="b-card b-card-pad" style="position:absolute;right:28px;top:28px;width:340px;display:flex;flex-direction:column;gap:12px">' +
      '<div style="display:flex;gap:12px;align-items:center">' + B.disc(ctx, "cindro", 46) + '<div class="b-grow"><b class="b-serif" style="font-size:24px">Cindro</b><br>' + '<span class="b-act ' + B.tone(a.tone) + '"><i class="b-dot"></i><span class="b-ellip">' + esc(a.text) + "</span></span></div></div>" +
      '<p class="b-small">' + (s.win.state === "shown" ? "The Cindro window is open." : "Cindro is running in the tray.") + " Press " + esc(s.summon.shortcut) + " to ask from anywhere.</p>" +
      '<div class="b-acts">' + B.btn("Open Cindro", ctx.act("start.open"), { kind: "ink", sm: true }) + B.btn(s.summon.shortcut, ctx.act("summon.open"), { kind: "soft", sm: true, icon: "keyboard" }) + B.btn("Tray menu", ctx.act("tray.open"), { kind: "ghost", sm: true }) + "</div></div></div>";
  }

  Sim.extendLook("b", {
    screens: { home, now, dock, "an-more": more, "an-home-screen": launcher, "win-desktop": desktop },
  });
})();
