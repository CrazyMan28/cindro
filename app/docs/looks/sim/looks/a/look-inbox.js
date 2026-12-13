// Look A · Orbit: the Inbox layer. Needs you · Updates · Messages, as one glass layer with segments.
(function () {
  "use strict";
  const Sim = window.Sim, AO = Sim.AO, h = Sim.h, raw = Sim.raw, esc = Sim.esc, fmt = Sim.fmt, I = AO.I;

  function shell(ctx, body, extra) {
    const n = ctx.sel.inboxCounts();
    const segs = AO.tabs(ctx, [{ go: "inbox-needs-you", label: "Needs you", icon: "bell", n: n.needs, on: ctx.screen === "inbox-needs-you" }, { go: "inbox-updates", label: "Updates", icon: "sparkle", n: n.updates, on: ctx.screen === "inbox-updates" }, { go: "inbox-messages", label: "Messages", icon: "message", n: n.messages, on: ctx.screen === "inbox-messages" }]);
    return AO.layer(ctx, { title: "Inbox", sub: n.needs ? n.needs + " need you" : "All clear", icon: "inbox", back: !ctx.isAndroid, tabs: segs, actions: h`${AO.cached(ctx)}${extra || ""}`, body });
  }
  const botFilter = (ctx, key, ids) => {
    const cur = ctx.state.ui.view[key] || "all";
    return h`<div class="ao-btns" role="group" aria-label="Filter by bot">${AO.chip("All", ctx.act("ui.tab", { key, value: "all" }), cur === "all")}${ids.map((id) => { const b = ctx.sel.bot(id); return b ? raw('<button type="button" class="ao-chip' + (cur === id ? " on" : "") + '" aria-pressed="' + (cur === id) + '" ' + ctx.act("ui.tab", { key, value: id }) + ">" + ctx.faceFor(b, 18, { label: "" }) + esc(b.name) + "</button>") : ""; })}</div>`;
  };

  // ------------------------------------------------------------------ needs you
  function approvalCard(ctx, a) {
    const b = ctx.sel.bot(a.bot), st = a.state;
    const done = ["approved", "denied", "withdrawn", "answered-elsewhere", "expired"].includes(st);
    const risk = { low: ["Low risk", "green"], medium: ["Medium risk", "amber"], high: ["High risk", "red"] }[a.risk] || ["", ""];
    const denying = ctx.state.ui.view["deny-" + a.id];
    let actions;
    if (done) actions = h`<p class="${"ao-small " + (st === "approved" ? "ao-green" : "")}">${I(st === "approved" ? "check-circle" : st === "withdrawn" ? "undo" : "x-circle", 13)} ${a.receipt || st}</p>`;
    else if (st === "waiting-phone") actions = h`<span class="ao-pend"><span class="ao-dots"><i></i><i></i><i></i></span>Waiting for your phone · touch the sensor there</span>${AO.btn("Use recovery PIN", ctx.act("approval.usePin", { id: a.id }), "quiet", null, "ao-btn-sm")}`;
    else if (st === "pin-entry") actions = h`${a.pinError ? h`<p class="ao-small ao-red">${a.pinError}</p>` : ""}${a.lockedOut ? "" : h`<form class="ao-inline-form" ${ctx.act("approval.pin", { id: a.id })}><label class="ao-sr" for="${"ipin-" + a.id}">Recovery PIN</label><input class="ao-input" id="${"ipin-" + a.id}" name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="Recovery PIN"><button type="submit" class="ao-btn ao-btn-primary">Approve</button></form>`}`;
    else if (denying) actions = h`<form class="ao-inline-form" ${ctx.act("approval.deny", { id: a.id })}><label class="ao-sr" for="${"dn-" + a.id}">${"Tell " + b.name + " what to change"}</label><input class="ao-input" id="${"dn-" + a.id}" name="note" placeholder="${"Tell " + b.name + " what to change (optional)"}" autocomplete="off" autofocus><button type="submit" class="ao-btn ao-btn-danger">Deny</button></form>${AO.btn("Back", ctx.act("ui.toggle", { key: "deny-" + a.id }), "quiet", null, "ao-btn-sm")}`;
    else actions = h`<div class="ao-btns" role="group" aria-label="How long">${a.scopes.map((sc) => AO.chip(sc, ctx.act("approval.scope", { id: a.id, scope: sc }), a.scope === sc))}</div>
      <div class="ao-btns" style="margin-top:10px">${AO.btn(ctx.isAndroid ? "Approve with fingerprint" : "Approve " + a.scope.toLowerCase(), ctx.act("approval.approve", { id: a.id, scope: a.scope }), "primary", ctx.isAndroid ? "fingerprint" : "check")}${AO.btn("Deny…", ctx.act("ui.toggle", { key: "deny-" + a.id }), "ghost")}${AO.a(ctx, "chat", { bot: a.bot }, "<span>Open chat</span>", "ao-btn ao-btn-quiet")}</div>`;
    return h`<section class="${"ao-card ao-glass" + (done ? " done" : " amber")}" data-key="${"ap-" + a.id}" ${ctx.feature("A.approvals-actions", "P.approval-fingerprint")}>
      <div class="ao-card-head">${AO.faceRing(ctx, b, 36)}<div class="ao-grow"><h3 class="ao-h3">${b.name} wants to ${fmt.lowerFirst(a.action)}</h3><p class="ao-small">${a.createdAt ? fmt.ago(a.createdAt) : ""}${a.expiresAt && !done ? " · ends in " + fmt.left(a.expiresAt) : ""}</p></div>${risk[0] ? AO.tag(risk[0], risk[1]) : ""}</div>
      ${done ? "" : h`<div class="ao-kv" style="margin:4px 0 10px"><span>Why</span><b>${a.why}</b><span>Rule</span><b>${a.rule}</b><span>If you approve</span><b>${a.ifApprove}</b></div>`}
      ${!done && a.thisWill ? h`<ul class="ao-willlist">${a.thisWill.map((t) => h`<li>${I("check", 13)}${t}</li>`)}</ul>` : ""}
      ${!done && ctx.detailed && a.command ? h`<div class="ao-code">${a.command}</div>` : ""}
      ${a.applyError ? AO.note(a.applyError, "red", "alert") : ""}
      <div style="margin-top:12px">${actions}</div></section>`;
  }
  function questionCard(ctx, q) {
    const b = q.bot ? ctx.sel.bot(q.bot) : null;
    return h`<section class="ao-card ao-glass blue" data-key="${"q-" + q.id}" ${ctx.feature("P.question-cards", q.source ? "P.proxmox-fleet" : "N.approvals-and-questions")}>
      <div class="ao-card-head">${b ? AO.faceRing(ctx, b, 36) : raw('<span class="ao-row-ic">' + I("server", 18) + "</span>")}<div class="ao-grow"><h3 class="ao-h3">${q.text}</h3><p class="ao-small">${b ? b.name : q.source} asks · ${fmt.ago(q.askedAt)}${q.blocking ? " · a task waits for this" : ""}</p></div></div>
      ${q.why ? h`<p class="ao-p">${q.why}</p>` : ""}<div class="ao-btns" style="margin-top:12px">${q.options.map((o) => AO.chip(o, ctx.act("question.answer", { id: q.id, answer: o })))}</div>
      ${q.free || true ? h`<form class="ao-inline-form" style="margin-top:10px" ${ctx.act("question.answer", { id: q.id })}><label class="ao-sr" for="${"iq-" + q.id}">Your answer</label><input class="ao-input" id="${"iq-" + q.id}" name="answer" placeholder="Or type your own answer" autocomplete="off"><button type="submit" class="ao-btn">Send</button></form>` : ""}</section>`;
  }
  function conflictCard(ctx, c) {
    return h`<section class="ao-card ao-glass amber" data-key="${"cf-" + c.id}" ${ctx.feature("N.bot-folder-sync")}><div class="ao-card-head"><span class="ao-row-ic">${I("file", 18)}</span><div class="ao-grow"><h3 class="ao-h3">${c.file} changed in two places</h3><p class="ao-small">${c.text} · ${c.folder}</p></div></div>
      <div class="ao-btns">${[["both", "Keep both"], ["laptop", "Keep laptop"], ["pc", "Keep this PC"]].map((x) => AO.btn(x[1], ctx.act("conflict.resolve", { id: c.id, choice: x[0] }), x[0] === "both" ? "primary" : "", null, "ao-btn-sm"))}</div></section>`;
  }
  function needs(ctx) {
    const s = ctx.state, items = ctx.sel.needsYou(), f = s.ui.view.needsBot || "all";
    const pick = (x) => f === "all" || x.bot === f;
    const bots = [...new Set(items.map((x) => x.bot).filter(Boolean))];
    const resolved = s.approvals.filter((a) => ["approved", "denied", "withdrawn", "answered-elsewhere"].includes(a.state) && a.resolvedAt !== undefined || a.state === "withdrawn").filter(pick).slice(0, 4);
    const open = items.filter(pick).map((x) => x.kind === "approval" ? approvalCard(ctx, x.ref) : x.kind === "question" ? questionCard(ctx, x.ref) : x.kind === "conflict" ? conflictCard(ctx, x.ref) : x.kind === "prompt" ? h`<section class="ao-card ao-glass amber" data-key="${"pr-" + x.id}"><div class="ao-card-head">${AO.faceRing(ctx, ctx.sel.bot(x.bot), 36)}<h3 class="ao-h3 ao-grow">${x.title}</h3></div><div class="ao-btns">${AO.btn("Allow", ctx.act("job.allow", { id: x.id }), "primary")}${AO.btn("Deny", ctx.act("job.deny", { id: x.id }), "ghost")}</div></section>` : "");
    const body = h`<div class="ao-stack">${bots.length > 1 ? botFilter(ctx, "needsBot", bots) : ""}
      ${open.length ? open : h`${AO.empty("check-circle", "All clear", "Nothing needs you. When a bot wants your OK, it lands here and on your phone.")}`}
      ${resolved.length ? h`<div class="ao-sec">${AO.cap("Answered")}</div><div class="ao-stack">${resolved.map((a) => approvalCard(ctx, a))}</div>` : ""}</div>`;
    return shell(ctx, body, AO.btn("Try a new request", ctx.act("approval.new"), "quiet", "plus", "ao-btn-sm"));
  }

  // ------------------------------------------------------------------ updates
  function updates(ctx) {
    const s = ctx.state, f = s.ui.view.updKind || "all";
    const all = s.inbox.updates.filter((u) => !u.done || u.kind === "handled" || u.resolved);
    const shown = all.filter((u) => f === "all" || (f === "brief" && u.kind === "brief") || (f === "alert" && (u.kind === "alert" || u.kind === "noticed")) || (f === "review" && u.kind === "review"));
    const filt = h`<div class="ao-btns" role="group" aria-label="Show">${[["all", "All"], ["brief", "Briefs"], ["alert", "Alerts"], ["review", "Reviews"]].map((x) => AO.chip(x[1], ctx.act("ui.tab", { key: "updKind", value: x[0] }), f === x[0]))}</div>`;
    const quiet = s.modes.active === "quiet" || /Quiet|Sleep/.test(ctx.sel.mode().name);
    const card = (u) => {
      const b = ctx.sel.bot(u.bot), src = (b ? b.name : "") + (u.from ? " · " + u.from : "");
      if (u.kind === "brief") return h`<section class="ao-card ao-glass" data-key="${u.id}" ${ctx.feature("A.proactive")}><div class="ao-card-head">${AO.faceRing(ctx, b, 34)}<div class="ao-grow"><h3 class="ao-h3">${u.title}</h3><p class="ao-small">${fmt.time(u.at)} · ${u.played ? "Played" : "Not played yet"}</p></div>${AO.btn(s.voiceSession.state === "speaking" ? "Playing…" : "Play", ctx.act("brief.play"), "primary", "play", "ao-btn-sm")}</div><ul class="ao-willlist">${u.items.map((t) => h`<li>${I("dot", 13)}${t}</li>`)}</ul><div class="ao-btns" style="margin-top:10px">${AO.btn("Run it again now", ctx.act("brief.runNow"), "quiet", "refresh", "ao-btn-sm")}</div></section>`;
      if (u.kind === "review") return h`<section class="ao-card ao-glass violet" data-key="${u.id}" ${ctx.feature("A.skills-commands-review", "A.memory")}><div class="ao-card-head">${AO.faceRing(ctx, b, 34)}<div class="ao-grow"><h3 class="ao-h3">${u.title}</h3><p class="ao-small">${b.name} wants to ${u.sub === "skill" ? "save a skill" : "remember this"} · ${u.text}</p></div></div>${u.resolved ? h`<p class="ao-small ao-green">${I("check", 13)} ${u.resolved === "approved" ? "Approved" : "Rejected"}</p>` : h`<div class="ao-btns">${AO.btn("Approve", ctx.act("review.approve", { id: u.id }), "primary", "check", "ao-btn-sm")}${AO.btn("Reject", ctx.act("review.reject", { id: u.id }), "ghost", "x", "ao-btn-sm")}</div>`}</section>`;
      if (u.kind === "handled") return AO.row({ face: String(AO.botFace(ctx, u.bot, 28)), title: u.title, sub: u.text + " · " + fmt.ago(u.at), right: '<span class="ao-tag green">Handled</span>', key: u.id });
      return h`<section class="${"ao-card ao-glass" + (u.urgent ? " red" : "")}" data-key="${u.id}" ${ctx.feature("P.proactive-chief")}><div class="ao-card-head">${AO.faceRing(ctx, b, 34)}<div class="ao-grow"><h3 class="ao-h3">${u.title}</h3><p class="ao-small">${src} · ${fmt.ago(u.at)}</p></div>${u.urgent ? AO.tag("Urgent", "red") : ""}${u.later ? AO.tag("Later") : ""}${u.always ? AO.tag("Always tell me", "blue") : ""}</div><p class="ao-p">${u.text}</p>
        <div class="ao-btns" style="margin-top:10px">${AO.chip("Later", ctx.act("update.mark", { id: u.id, as: "later" }), u.later)}${AO.chip("Done", ctx.act("update.mark", { id: u.id, as: "done" }))}${AO.chip("Not important", ctx.act("update.mark", { id: u.id, as: "not-important" }))}${AO.chip("Always tell me", ctx.act("update.mark", { id: u.id, as: "always" }), u.always)}${u.from ? AO.chip("Mute " + u.from, ctx.act("update.mute", { from: u.from })) : ""}</div></section>`;
    };
    const live = shown.filter((u) => u.kind !== "handled"), handled = shown.filter((u) => u.kind === "handled");
    const body = h`<div class="ao-stack">${filt}${quiet ? AO.note("Quiet hours: updates wait here silently until morning.", "", "moon") : ""}
      ${live.length ? live.map(card) : AO.empty("sparkle", "Nothing new", "Your bots will tell you when they notice something.")}
      ${handled.length ? h`<div class="ao-sec">${AO.cap("Handled for you")}</div><div class="ao-list ao-glass ao-card">${handled.map(card)}</div>` : ""}</div>`;
    return shell(ctx, body, AO.btn("Mark all seen", ctx.act("update.seen"), "quiet", "check", "ao-btn-sm"));
  }

  // ------------------------------------------------------------------ messages
  function messages(ctx) {
    const s = ctx.state, seg = s.ui.view.msgSeg || "messages", open = s.ui.view.thread && s.inbox.threads.find((t) => t.id === s.ui.view.thread);
    const filt = h`<div class="ao-btns" role="group" aria-label="Show">${[["messages", "Messages"], ["calls", "Calls"], ["captures", "Captures"]].map((x) => AO.chip(x[1], ctx.act("ui.tab", { key: "msgSeg", value: x[0] }), seg === x[0]))}</div>`;
    if (open) {
      const b = open.bot ? ctx.sel.bot(open.bot) : null;
      const body = h`<div class="ao-stack">
        <div style="display:flex;gap:12px;align-items:center">${AO.btn("All messages", ctx.act("msg.close"), "quiet", "arrow-left", "ao-btn-sm")}<span class="ao-grow"></span>${open.kind === "text" ? AO.btn("Call back", ctx.act("msg.callBack", { with: open.from }), "", "call", "ao-btn-sm") : ""}${AO.btn("Delete", ctx.act("msg.delete", { thread: open.id }), "quiet", "trash", "ao-btn-sm")}</div>
        <div class="ao-card ao-glass"><div class="ao-card-head">${b ? AO.faceRing(ctx, b, 34) : raw('<span class="ao-row-ic">' + I(open.kind === "email" ? "mail" : "message", 18) + "</span>")}<div class="ao-grow"><h3 class="ao-h3">${open.subject || open.from}</h3><p class="ao-small">${open.from}${open.kind === "email" ? " · Email" : open.kind === "text" ? " · Text" : ""}${b && open.kind !== "bot" ? " · " + b.name + " is watching this" : ""}</p></div>${open.vip ? AO.tag("VIP", "amber") : ""}</div>
          <div class="ao-stack" data-autoscroll="${"msg-" + open.id}">${open.messages.map((m) => h`<div class="${"ao-msg " + (m.from === "me" ? "me" : "bot")}"><div class="${"bub" + (m.from === "me" ? "" : " ao-glass")}">${m.text}</div><div class="meta"><span>${fmt.time(m.at)}</span>${m.state === "waiting" ? h`<span class="waiting">Waiting to send</span>` : ""}</div></div>`)}</div>
          ${open.replies ? h`<div class="ao-replies">${open.replies.map((r) => AO.chip(r, ctx.act("msg.quick", { thread: open.id, reply: r })))}</div>` : ""}
          <form class="ao-inline-form" style="margin-top:12px" ${ctx.act("msg.reply", { thread: open.id })}><label class="ao-sr" for="ao-mr">Reply</label><input class="ao-input" id="ao-mr" name="text" placeholder="${"Reply to " + open.from}" autocomplete="off"><button type="submit" class="ao-btn ao-btn-primary">${I("send", 14)}Send</button></form></div></div>`;
      return shell(ctx, body);
    }
    let list;
    if (seg === "calls") list = h`<div class="ao-list ao-card ao-glass">${s.callHistory.map((c) => { const o = !!s.ui.view["call-" + c.id]; return h`<div data-key="${c.id}">${AO.row({ icon: c.dir === "missed" ? "call-in" : c.dir === "screened" ? "shield" : "call", title: c.with, sub: (c.dir === "missed" ? "Missed" : c.dir === "screened" ? "Screened by Echo" : c.dir === "in" ? "Incoming" : "Outgoing") + " · " + fmt.ago(c.at) + (c.duration ? " · " + c.duration : "") + (c.note ? " · " + c.note : ""), right: String(AO.btn("Call back", ctx.act("msg.callBack", { with: c.with }), "", "call", "ao-btn-sm")) + (c.summary || c.transcript || c.voicemail ? String(AO.btn(o ? "Hide" : "Transcript", ctx.act("ui.toggle", { key: "call-" + c.id }), "quiet", null, "ao-btn-sm")) : "") })}${o ? h`<div class="ao-note" style="margin:0 10px 10px">${I("note", 14)}<span>${c.summary || c.voicemail || ""}${c.transcript ? raw("<br>" + c.transcript.map(esc).join("<br>")) : ""}</span></div>` : ""}</div>`; })}</div>`;
    else if (seg === "captures") list = h`<div class="ao-stack">${ctx.isWindows ? h`<div class="ao-dropzone">${I("upload", 22)}<span>Drop a file here to send it to a bot</span>${AO.btn("Try one", ctx.act("capture.drop", { name: "invoice-dec.pdf" }), "", "plus", "ao-btn-sm")}</div>` : ""}${s.inbox.captures.length ? s.inbox.captures.map((c) => h`<section class="ao-card ao-glass" data-key="${c.id}" ${ctx.feature("P.inbox-capture")}><div class="ao-card-head"><span class="ao-row-ic">${I(c.kind === "image" ? "image" : "file", 18)}</span><div class="ao-grow"><h3 class="ao-h3">${c.what}</h3><p class="ao-small">${c.from} · ${fmt.ago(c.at)}</p></div>${AO.tag(c.status, "green")}</div><p class="ao-p">Pulled out: <b>${c.extracted}</b></p><div class="ao-btns" style="margin-top:10px">${AO.menu(ctx, "rr-" + c.id, "Send to another bot", "Re-route", ctx.sel.bots().map((b) => ({ label: b.name, act: "capture.reroute", arg: { id: c.id, bot: b.id }, on: b.id === c.to, face: String(ctx.faceFor(b, 18, { label: "" })) })), "route")}${AO.btn("Delete", ctx.act("capture.delete", { id: c.id }), "quiet", "trash", "ao-btn-sm")}</div></section>`) : AO.empty("share", "Nothing captured", "Share something from your phone, or drop a file on the window.")}</div>`;
    else {
      const th = s.inbox.threads.filter((t) => ctx.detailed || t.kind !== "botbot");
      list = th.length ? h`<div class="ao-list ao-card ao-glass" ${ctx.feature("M.phone-inbox-messages")}>${th.map((t) => h`<div data-key="${t.id}">${AO.row({ face: t.bot && t.kind === "bot" ? String(AO.botFace(ctx, t.bot, 30)) : null, icon: t.kind === "email" ? "mail" : "message", title: (t.subject ? t.from + " · " + t.subject : t.from) + (t.pendingDelete ? " (deleting when online)" : ""), sub: t.text + " · " + fmt.ago(t.at), right: (t.priority === "high" || t.urgent ? '<span class="ao-tag ' + (t.urgent ? "red" : "amber") + '">' + (t.urgent ? "Urgent" : "Important") + "</span> " : "") + (t.vip ? '<span class="ao-tag amber">VIP</span> ' : "") + (t.unread ? '<span class="ao-dotnew" aria-label="Unread"></span>' : ""), attrs: ctx.act("msg.open", { thread: t.id }) })}${t.replies && t.kind === "bot" ? h`<div class="ao-btns" style="padding:0 10px 10px 58px">${t.replies.map((r) => AO.chip(r, ctx.act("msg.quick", { thread: t.id, reply: r })))}</div>` : ""}</div>`)}</div>` : AO.empty("message", "No messages", "");
    }
    return shell(ctx, h`<div class="ao-stack">${filt}${s.conn.state !== "online" ? AO.note("Offline: deletes and replies wait until you're back.", "amber", "wifi-off") : ""}${list}</div>`);
  }

  AO.approvalCard = approvalCard;
  Sim.extendLook("a", { screens: { "inbox-needs-you": needs, "inbox-updates": updates, "inbox-messages": messages } });
})();
