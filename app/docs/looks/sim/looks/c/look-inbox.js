// Look C · Studio: Inbox. Three segments (Needs you · Updates · Messages); every item is a tile,
// approvals are amber, questions blue, conflicts violet.
(function () {
  "use strict";
  const Sim = window.Sim, C = Sim.C, esc = Sim.esc, I = C.I;
  const SEG = { "inbox-needs-you": "Needs you", "inbox-updates": "Updates", "inbox-messages": "Messages" };

  function shell(ctx, body, opts) {
    opts = opts || {};
    const counts = ctx.sel.inboxCounts();
    const cnt = { "inbox-needs-you": counts.needs, "inbox-updates": counts.updates, "inbox-messages": counts.messages };
    const seg = '<nav class="cs-iseg" aria-label="Inbox">' + ctx.inboxSegments.map((id) => '<a href="#' + id + '" class="cs-isegi' + (id === ctx.screen ? " on" : "") + '"' + (id === ctx.screen ? ' aria-current="page"' : "") + " " + ctx.go(id) + ">" + esc(SEG[id]) + (cnt[id] ? "<em>" + cnt[id] + "</em>" : "") + "</a>").join("") + "</nav>";
    return C.page(ctx, { kicker: "Inbox", title: SEG[ctx.screen], sub: opts.sub || "", actions: opts.actions || "", back: ctx.isAndroid && opts.back ? opts.back : null }, seg + (C.offline(ctx) ? '<p class="cs-note cs-note-amber">' + I("wifi-off", 16) + "Offline. You can read everything; answers wait until you're back.</p>" : "") + body);
  }
  function botFilter(ctx, key, ids) {
    const cur = C.view(ctx, key, "all");
    return '<div class="cs-bfilter" role="group" aria-label="Filter by bot"><button type="button" class="cs-bfi" aria-pressed="' + (cur === "all") + '" ' + ctx.act("ui.tab", { key, value: "all" }) + "><span class=\"cs-bfi-all\">" + I("users", 18) + "</span>All</button>" +
      ids.map((id) => { const b = ctx.sel.bot(id); return b ? '<button type="button" class="cs-bfi" aria-pressed="' + (cur === id) + '" ' + ctx.act("ui.tab", { key, value: id }) + ">" + C.face(ctx, b, 32) + esc(b.name) + "</button>" : ""; }).join("") + "</div>";
  }

  // ------------------------------------------------------------------ Needs you
  function apTile(ctx, a, i) {
    const b = ctx.sel.bot(a.bot), fmt = ctx.fmt, droid = ctx.isAndroid || ctx.compact;
    const risk = { low: ["Low risk", "ok"], medium: ["Medium risk", "amber"], high: ["High risk", "red"] }[a.risk] || ["", ""];
    const deny = C.view(ctx, "cDeny") === a.id;
    const body = '<div class="cs-nt-h">' + C.face(ctx, b, 44) + '<div class="cs-nt-t"><span class="cs-kicker">' + esc(b.name) + " · " + esc(fmt.ago(a.at || ctx.now)) + "</span><h3>" + esc(C.cap(fmt.lowerFirst(a.action))) + "?</h3></div>" + (risk[0] ? C.tag(risk[0], risk[1]) : "") + "</div>" +
      (a.preview ? '<p class="cs-quote">“' + esc(a.preview) + "”</p>" : "") + '<p class="cs-apc-if"><b>If you approve:</b> ' + esc(a.ifApprove || "") + "</p>" +
      '<p class="cs-apc-why">' + I("info", 13) + " " + esc(a.why || "") + (a.rule ? " · " + esc(a.rule) : "") + "</p>" + (ctx.detailed && a.command ? C.code(a.command) : "") +
      (a.scopes && a.scopes.length > 1 ? C.seg(a.scopes.map((x) => [x, x]), a.scope, (v) => ctx.act("approval.scope", { id: a.id, scope: v }), "How long", "cs-seg-sm") : "") +
      (a.state === "waiting-phone" ? '<div class="cs-acts"><span class="cs-waitpill">' + I("phone", 15) + "Waiting for your phone…</span>" + C.link("Use recovery PIN instead", ctx.act("approval.usePin", { id: a.id })) + "</div>"
        : deny ? '<form class="cs-inline" ' + ctx.act("approval.deny", { id: a.id }) + '><label class="cs-sr" for="cs-deny-' + esc(a.id) + '">What should ' + esc(b.name) + ' change?</label><input id="cs-deny-' + esc(a.id) + '" class="cs-in" name="note" placeholder="Tell ' + esc(b.name) + ' what to change (optional)">' + C.btn("Deny", "", { kind: "danger", sm: true, type: "submit" }) + C.btn("Back", ctx.act("ui.tab", { key: "cDeny", value: null }), { kind: "ghost", sm: true }) + "</form>"
        : '<div class="cs-acts">' + (droid ? C.btn("Review and approve", ctx.act("approval.open", { id: a.id }), { kind: "amber", icon: "fingerprint" }) : C.btn("Approve " + (a.scope || "once").toLowerCase(), ctx.act("approval.approve", { id: a.id }), { kind: "amber", icon: "check" })) +
          C.btn("Deny…", ctx.act("ui.tab", { key: "cDeny", value: a.id }), { kind: "dark" }) + C.link("Open the chat", ctx.go("chat", { bot: a.bot })) + "</div>");
    return C.tile(body, { key: "ap-" + a.id, cls: "cs-ntile cs-nt-amber", style: "--d:" + i, attrs: ctx.feature("A.approvals", "X5") });
  }
  function qTile(ctx, q, i) {
    const who = q.bot ? ctx.sel.bot(q.bot) : null;
    return C.tile('<div class="cs-nt-h">' + (who ? C.face(ctx, who, 44) : '<span class="cs-icbox">' + I("homelab", 20) + "</span>") + '<div class="cs-nt-t"><span class="cs-kicker">' + esc(who ? who.name : q.source || "Homelab") + " asks</span><h3>" + esc(q.text) + "</h3></div></div>" +
      (q.why ? '<p class="cs-muted">' + esc(q.why) + "</p>" : "") + '<div class="cs-acts">' + q.options.map((o) => C.chip(o, ctx.act("question.answer", { id: q.id, answer: o }))).join("") + "</div>", { key: "q-" + q.id, cls: "cs-ntile cs-nt-blue", style: "--d:" + i });
  }
  function cfTile(ctx, c, i) {
    return C.tile('<div class="cs-nt-h"><span class="cs-icbox">' + I("file", 20) + '</span><div class="cs-nt-t"><span class="cs-kicker">File changed in two places</span><h3>' + esc(c.text) + '</h3></div></div><p class="cs-muted cs-mono cs-small">' + esc(c.folder + "/" + c.file) + "</p>" +
      '<div class="cs-acts">' + C.btn("Keep both", ctx.act("conflict.resolve", { id: c.id, choice: "keep-both" }), { kind: "white", sm: true }) + C.btn("Keep laptop's", ctx.act("conflict.resolve", { id: c.id, choice: "laptop" }), { kind: "dark", sm: true }) + C.btn("Keep this PC's", ctx.act("conflict.resolve", { id: c.id, choice: "pc" }), { kind: "dark", sm: true }) + "</div>", { key: "cf-" + c.id, cls: "cs-ntile cs-nt-violet", style: "--d:" + i });
  }
  function needs(ctx) {
    const s = ctx.state, sel = ctx.sel, fb = C.view(ctx, "cInboxBot", "all");
    const items = sel.needsYou().filter((x) => fb === "all" || x.bot === fb);
    const ids = [...new Set(sel.needsYou().map((x) => x.bot).filter(Boolean))];
    const tiles = items.map((x, i) => {
      if (x.kind === "approval") return apTile(ctx, sel.approval(x.id), i);
      if (x.kind === "question") return qTile(ctx, sel.question(x.id), i);
      if (x.kind === "conflict") return cfTile(ctx, s.inbox.conflicts.find((c) => c.id === x.id), i);
      const j = sel.job(x.ref || x.id) || s.jobs.find((jj) => jj.prompt && jj.state === "needs-ok");
      return j ? C.tile(C.jobCard(ctx, j), { key: "pj-" + x.id, cls: "cs-ntile cs-nt-amber cs-nt-job" }) : "";
    }).join("");
    const done = s.approvals.filter((a) => ["approved", "denied", "withdrawn", "answered-elsewhere", "expired"].includes(a.state) && (fb === "all" || a.bot === fb));
    const receipts = done.length ? C.tile(C.h5("Resolved") + done.map((a) => '<div data-key="rc-' + esc(a.id) + '">' + C.apCard(ctx, a, a.bot) + "</div>").join(""), { key: "rcpt", cls: "cs-receipts" }) : "";
    const empty = !items.length ? C.tile('<div class="cs-allclear">' + C.face(ctx, sel.bot("cindro"), 110, { state: "happy" }) + "<h2>All clear</h2><p>Nothing needs you. I'll tap you when something does.</p></div>", { key: "clear", cls: "cs-span-all" }) : "";
    return shell(ctx, (ids.length ? botFilter(ctx, "cInboxBot", ids) : "") + '<div class="cs-ngrid">' + empty + tiles + "</div>" + receipts, { sub: items.length ? C.n(items.length, "thing") + " waiting for you" : "Nothing waiting" });
  }

  // ------------------------------------------------------------------ Updates
  function updates(ctx) {
    const s = ctx.state, f = C.view(ctx, "cUpd", "all");
    const quiet = s.settings.quietHours && s.settings.quietHours.on && C.view(ctx, "cQuiet");
    const KIND = { brief: "briefs", alert: "alerts", review: "reviews", noticed: "briefs", handled: "handled" };
    const list = s.inbox.updates.filter((u) => !u.done || u.kind === "handled").filter((u) => f === "all" || KIND[u.kind] === f);
    const filt = C.seg([["all", "All"], ["briefs", "Briefs"], ["alerts", "Alerts"], ["reviews", "Reviews"]], f, (v) => ctx.act("ui.tab", { key: "cUpd", value: v }), "Show", "");
    const tile = (u, i) => {
      const b = ctx.sel.bot(u.bot) || ctx.sel.bot("cindro");
      if (u.kind === "brief") return C.tile('<div class="cs-nt-h">' + C.face(ctx, b, 44) + '<div class="cs-nt-t"><span class="cs-kicker">Morning brief · ' + esc(ctx.fmt.ago(u.at)) + "</span><h3>Your day</h3></div></div>" + '<ul class="cs-brieflist">' + u.items.map((x, k) => '<li data-key="bi-' + k + '">' + I(["calendar", "mail", "package"][k] || "dot", 16) + esc(x) + "</li>").join("") + "</ul>" +
        '<div class="cs-acts">' + C.btn(u.played ? "Play again" : "Play", ctx.act("brief.play"), { kind: "solid", icon: "play" }) + C.btn("Run it now", ctx.act("brief.runNow"), { kind: "glass" }) + "</div>", { key: "u-" + u.id, color: "#7c3aed", cls: "cs-ubrief cs-span2", style: "--d:" + i, attrs: ctx.feature("P.morning-brief") });
      if (u.kind === "review") return C.tile('<div class="cs-nt-h">' + C.face(ctx, b, 40) + '<div class="cs-nt-t"><span class="cs-kicker">' + esc(b.name) + (u.sub === "skill" ? " proposes a skill" : " wants to remember") + "</span><h3>" + esc(u.title) + '</h3></div></div><p class="cs-muted">' + esc(u.text) + "</p>" +
        (u.resolved ? C.tag(u.resolved === "approved" ? "Approved" : "Rejected", u.resolved === "approved" ? "ok" : "") : '<div class="cs-acts">' + C.btn("Approve", ctx.act("review.approve", { id: u.id }), { kind: "white", sm: true }) + C.btn("Reject", ctx.act("review.reject", { id: u.id }), { kind: "dark", sm: true }) + "</div>"), { key: "u-" + u.id, cls: "cs-ntile cs-nt-violet", style: "--d:" + i });
      if (u.kind === "handled") return C.tile('<div class="cs-nt-h">' + C.face(ctx, b, 36) + '<div class="cs-nt-t"><span class="cs-kicker">Handled · ' + esc(ctx.fmt.ago(u.at)) + "</span><h3>" + esc(u.title) + '</h3></div>' + I("check-circle", 20) + '</div><p class="cs-muted">' + esc(u.text) + "</p>", { key: "u-" + u.id, cls: "cs-ntile cs-nt-ok", style: "--d:" + i });
      const urgent = u.kind === "alert" || u.urgent;
      return C.tile('<div class="cs-nt-h">' + C.face(ctx, b, 40) + '<div class="cs-nt-t"><span class="cs-kicker">' + esc(b.name + " · " + (u.from || "") + " · " + ctx.fmt.ago(u.at)) + "</span><h3>" + esc(u.title) + "</h3></div>" + (urgent ? C.tag("Urgent", "red") : u.later ? C.tag("Later", "") : u.always ? C.tag("Always tell me", "live") : "") + '</div><p class="cs-muted">' + esc(u.text || "") + "</p>" +
        '<div class="cs-acts">' + ["later", "done", "not-important", "always"].map((k) => C.chip({ later: "Later", done: "Done", "not-important": "Not important", always: "Always tell me" }[k], ctx.act("update.mark", { id: u.id, as: k }))).join("") + (u.from ? C.chip("Mute " + u.from, ctx.act("update.mute", { from: u.from }), null, { icon: "bell-off" }) : "") + "</div>",
      { key: "u-" + u.id, cls: "cs-ntile" + (urgent ? " cs-nt-red" : ""), style: "--d:" + i });
    };
    const body = filt + (quiet ? '<p class="cs-note">' + I("moon", 16) + "Quiet hours until 7 am. Only urgent things come through.</p>" : "") +
      (list.length ? '<div class="cs-ngrid">' + list.map(tile).join("") + "</div>" : C.tile(C.empty("inbox", "No updates", "When a bot notices something, it shows up here."), { key: "uempty" }));
    return shell(ctx, body, { sub: "What your bots noticed", actions: C.btn("Mark all seen", ctx.act("update.seen"), { kind: "dark", sm: true }) });
  }

  // ------------------------------------------------------------------ Messages
  function thread(ctx, t) {
    const b = t.bot ? ctx.sel.bot(t.bot) : null;
    const msgs = t.messages.map((m, i) => '<div class="cs-msg ' + (m.from === "me" ? "cs-me" : "cs-it") + '" data-key="tm-' + i + '"><div class="cs-mcol"><div class="cs-bub">' + esc(m.text) + "</div><span class=\"cs-mst\">" + esc(ctx.fmt.time(m.at)) + (m.state === "waiting" ? " · Waiting to send" : "") + "</span></div></div>").join("");
    const quick = t.replies && t.replies.length ? '<div class="cs-rchips">' + t.replies.map((r) => C.chip(r, ctx.act("msg.quick", { thread: t.id, reply: r }))).join("") + "</div>" : "";
    return C.tile('<div class="cs-thhead">' + C.ibtn("chevron-left", "Back to messages", ctx.act("msg.close"), "") + (b ? C.face(ctx, b, 40) : '<span class="cs-icbox">' + I(t.kind === "text" ? "message" : "mail", 18) + "</span>") + '<div class="cs-nt-t"><span class="cs-kicker">' + esc(t.kind === "email" ? "Email" : t.kind === "text" ? "Text" : "From " + (b ? b.name : "")) + "</span><h3>" + esc(t.subject || t.from) + "</h3></div>" +
      C.ibtn("call", "Call back", ctx.act("msg.callBack", { with: t.from }), "") + C.ibtn("trash", "Delete", ctx.act("msg.delete", { thread: t.id }), "") + "</div>" + (t.pendingDelete ? '<p class="cs-note cs-note-amber">' + I("clock", 14) + "Will delete when you're back online.</p>" : "") +
      '<div class="cs-tthread" data-autoscroll="th-' + esc(t.id) + '">' + msgs + "</div>" + quick +
      '<form class="cs-cform" ' + ctx.act("msg.reply", { thread: t.id }) + '><label class="cs-sr" for="cs-msgr">Reply</label><textarea id="cs-msgr" name="text" rows="1" data-enter placeholder="Reply to ' + esc(t.from) + '…"></textarea><button type="submit" class="cs-send">' + I("send", 17) + "<span>Send</span></button></form>", { key: "thr-" + t.id, cls: "cs-thread-t" });
  }
  function messages(ctx) {
    const s = ctx.state, f = C.view(ctx, "cMsg", "messages"), open = s.ui.view.thread && s.inbox.threads.find((t) => t.id === s.ui.view.thread);
    const filt = C.seg([["messages", "Messages"], ["calls", "Calls"], ["captures", "Captures"]], f, (v) => ctx.act("ui.tab", { key: "cMsg", value: v }), "Show", "");
    let list = "";
    if (f === "messages") {
      const th = s.inbox.threads.filter((t) => ctx.detailed || t.kind !== "bots");
      list = th.length ? th.map((t) => { const b = t.bot ? ctx.sel.bot(t.bot) : null;
        return '<div class="cs-mrow' + (t.unread ? " cs-unread" : "") + (open && open.id === t.id ? " on" : "") + '" data-key="th-' + esc(t.id) + '"><button type="button" class="cs-mrow-hit" ' + ctx.act("msg.open", { thread: t.id }) + ">" + (b ? C.face(ctx, b, 40) : '<span class="cs-icbox">' + I(t.kind === "text" ? "message" : "mail", 18) + "</span>") +
          '<span class="cs-mrow-m"><b>' + esc(t.from) + (t.vip ? " ★" : "") + "</b><span>" + esc(t.subject ? t.subject + " · " : "") + esc(t.text) + "</span></span><span class=\"cs-mrow-r\">" + esc(ctx.fmt.ago(t.at)) + (t.priority === "high" || t.urgent ? C.tag(t.urgent ? "Urgent" : "Important", t.urgent ? "red" : "amber") : "") + (t.unread ? '<i class="cs-udot" aria-label="Unread"></i>' : "") + "</span></button>" +
          (t.replies && t.replies.length ? '<div class="cs-mrow-q">' + t.replies.map((r) => C.chip(r, ctx.act("msg.quick", { thread: t.id, reply: r }))).join("") + "</div>" : "") + "</div>"; }).join("") : C.empty("message", "No messages", "Texts and emails your bots handle show here.");
    } else if (f === "calls") {
      list = s.callHistory.map((c) => { const b = ctx.sel.bot(c.bot); const open2 = C.view(ctx, "cCall") === c.id;
        return '<div class="cs-mrow" data-key="ch-' + esc(c.id) + '"><button type="button" class="cs-mrow-hit" aria-expanded="' + open2 + '" ' + ctx.act("ui.tab", { key: "cCall", value: open2 ? null : c.id }) + ">" + '<span class="cs-icbox cs-ic-' + esc(c.dir) + '">' + I(c.dir === "missed" ? "call-end" : c.dir === "in" ? "call-in" : "call", 18) + "</span>" +
          '<span class="cs-mrow-m"><b>' + esc(c.with) + "</b><span>" + esc((c.dir === "missed" ? "Missed" : c.dir === "in" ? "Incoming" : "Outgoing") + (c.duration ? " · " + c.duration : "") + (c.note ? " · " + c.note : "") + (b ? " · " + b.name : "")) + '</span></span><span class="cs-mrow-r">' + esc(ctx.fmt.ago(c.at)) + "</span></button>" +
          (open2 ? '<div class="cs-callx">' + (c.summary ? "<p><b>Summary:</b> " + esc(c.summary) + "</p>" : "") + (c.voicemail ? '<p class="cs-quote">“' + esc(c.voicemail) + "”</p>" : "") + (c.transcript ? '<div class="cs-transcript">' + c.transcript.map((x) => "<p>" + esc(x) + "</p>").join("") + "</div>" : "") +
            '<div class="cs-acts">' + C.btn("Call back", ctx.act("msg.callBack", { with: c.with }), { kind: "white", sm: true, icon: "call" }) + "</div></div>" : "") + "</div>"; }).join("");
    } else {
      list = s.inbox.captures.map((c) => { const menu = C.view(ctx, "cRer") === c.id;
        return '<div class="cs-mrow" data-key="cp-' + esc(c.id) + '"><div class="cs-mrow-hit cs-static"><span class="cs-icbox">' + I(c.kind === "image" ? "image" : "file", 18) + '</span><span class="cs-mrow-m"><b>' + esc(c.what) + "</b><span>" + esc(c.from + " · " + c.status) + "</span><span class=\"cs-extract\">" + I("sparkle", 12) + esc(c.extracted) + '</span></span><span class="cs-mrow-r">' + esc(ctx.fmt.ago(c.at)) + "</span></div>" +
          '<div class="cs-mrow-q">' + C.btn("Re-route", ctx.act("ui.tab", { key: "cRer", value: menu ? null : c.id }), { kind: "dark", sm: true }) + C.btn("Delete", ctx.act("capture.delete", { id: c.id }), { kind: "ghost", sm: true }) + (menu ? ctx.sel.bots().filter((b) => b.id !== c.to).map((b) => C.chip("To " + b.name, ctx.act("capture.reroute", { id: c.id, bot: b.id }))).join("") : "") + "</div></div>"; }).join("") +
        (ctx.isWindows ? '<button type="button" class="cs-drop" ' + ctx.act("capture.drop", { name: "invoice-dec.pdf" }) + ">" + I("upload", 22) + "<b>Drop to send to a bot</b><span>Cindro reads it and picks the right bot.</span></button>" : "");
    }
    const listTile = C.tile(filt + '<div class="cs-mlist">' + list + "</div>", { key: "mlist", cls: "cs-mlist-t" });
    const wide = ctx.isWindows && !ctx.compact;
    if (open && f === "messages") return shell(ctx, wide ? '<div class="cs-msplit">' + listTile + thread(ctx, open) + "</div>" : thread(ctx, open), { sub: "Texts, emails, calls and things you shared" });
    return shell(ctx, listTile, { sub: "Texts, emails, calls and things you shared" });
  }

  Sim.extendLook("c", { screens: { "inbox-needs-you": needs, "inbox-updates": updates, "inbox-messages": messages } });
})();
