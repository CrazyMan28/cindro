// Look C · Studio: chats. One standing chat per bot with a header in the bot's colour, every kind of
// inline card as a small tile, a chunky composer, and (on a wide window) a side rail of live tiles.
// Also plan mode, the coding chat and the co-worker chat.
(function () {
  "use strict";
  const Sim = window.Sim, C = Sim.C, esc = Sim.esc, I = C.I;

  // ------------------------------------------------------------------ the bot's computer, drawn small or big
  C.desk = function (ctx, opts) {
    opts = opts || {};
    const cp = ctx.state.computer, st = opts.state || cp.state;
    if (st === "no-frames") return '<div class="cs-desk cs-desk-wait"><span>' + I("spinner", 22) + "Waiting for the picture… re-watching</span></div>";
    if (st === "stopped" || st === "idle") return '<div class="cs-desk cs-desk-wait"><span>' + I("desktop", 22) + "Not running</span></div>";
    const wins = cp.windows.map((w, i) => '<div class="cs-dwin" data-key="dw-' + i + '" style="left:' + w.x + "%;top:" + w.y + "%;width:" + w.w + "%;height:" + w.h + '%"><div class="cs-dwin-bar"><i></i><i></i><i></i><span>' + esc(w.title) + "</span></div>" +
      (/Notepad/.test(w.title) ? '<pre class="cs-dwin-np">' + esc(["Shopping list", "- milk", "- coffee beans", "- batteries (AA)"].slice(0, 1 + ((ctx.state.clock.ticks >> 1) % 4)).join("\n")) + "</pre>" : '<div class="cs-dwin-files">' + ["Invoices", "Photos", "Installers", "Docs", "Music", "Old"].map((f) => "<span>" + I("folder", 14) + esc(f) + "</span>").join("") + "</div>") + "</div>").join("");
    const cur = cp.cursor || { x: 50, y: 50 };
    return '<div class="cs-desk' + (opts.big ? " cs-desk-big" : "") + (cp.driver === "you" ? " cs-desk-you" : "") + '" role="img" aria-label="' + esc(C.botName(ctx, cp.bot) + "'s desktop: " + cp.windows.map((w) => w.title).join(", ")) + '">' +
      '<div class="cs-desk-bar"><span>Activities</span><span>' + esc(ctx.fmt.clock(ctx.now)) + "</span></div>" + wins +
      '<span class="cs-cursor" style="left:' + cur.x + "%;top:" + cur.y + '%" aria-hidden="true"><i></i></span>' + (cp.clicks ? '<span class="cs-ripple" data-key="rip-' + cp.clicks + '" style="left:' + cur.x + "%;top:" + cur.y + '%" aria-hidden="true"></span>' : "") + "</div>";
  };

  // ------------------------------------------------------------------ cards inside chats
  function apCard(ctx, a, bot) {
    if (!a) return "";
    const b = ctx.sel.bot(a.bot), fmt = ctx.fmt, droid = ctx.isAndroid || ctx.compact;
    const done = ["approved", "denied", "withdrawn", "answered-elsewhere", "expired"].includes(a.state);
    const risk = { low: ["Low risk", "ok"], medium: ["Medium risk", "amber"], high: ["High risk", "red"] }[a.risk] || ["", ""];
    if (a.state === "idle") return "";
    if (done) {
      const txt = a.receipt || { denied: "Denied", withdrawn: b.name + " withdrew this", "answered-elsewhere": "Answered on your phone", expired: "Expired: nobody answered in time" }[a.state] || a.state;
      return '<div class="cs-ccard cs-apdone cs-apdone-' + esc(a.state) + '">' + I(a.state === "approved" ? "check-circle" : a.state === "denied" ? "x-circle" : "clock", 18) + "<div><b>" + esc(C.cap(fmt.lowerFirst(a.action))) + "</b><span>" + esc(txt) + "</span>" + (a.applyError ? '<span class="cs-aperr">' + esc(a.applyError) + "</span>" : "") + "</div></div>";
    }
    return '<div class="cs-ccard cs-apcard" data-feature="A.approvals X5">' + '<div class="cs-apc-h"><span class="cs-needchip">' + I("dot", 12) + b.name + " needs your OK</span>" + (risk[0] ? C.tag(risk[0], risk[1]) : "") + "</div>" +
      '<p class="cs-apc-t">' + esc(C.cap(fmt.lowerFirst(a.action))) + "?</p>" + (a.preview ? '<p class="cs-quote">“' + esc(a.preview) + "”</p>" : "") +
      '<p class="cs-apc-if"><b>If you approve:</b> ' + esc(a.ifApprove || "") + "</p>" + (a.why ? '<p class="cs-apc-why">Why: ' + esc(a.why) + " · " + esc(a.rule || "") + "</p>" : "") +
      (ctx.detailed && a.command ? C.code(a.command) : "") +
      (a.scopes && a.scopes.length > 1 ? C.seg(a.scopes.map((x) => [x, x]), a.scope, (v) => ctx.act("approval.scope", { id: a.id, scope: v }), "How long", "cs-seg-sm") : "") +
      '<div class="cs-acts">' + (a.state === "waiting-phone" ? '<span class="cs-waitpill">' + I("phone", 15) + "Waiting for your phone…</span>" + C.link("Use recovery PIN", ctx.act("approval.usePin", { id: a.id })) :
        a.state === "pin-entry" ? C.btn("Enter recovery PIN", ctx.act("approval.open", { id: a.id }), { kind: "amber" }) :
        (droid ? C.btn("Review and approve", ctx.act("approval.open", { id: a.id }), { kind: "amber" }) : C.btn("Approve", ctx.act("approval.approve", { id: a.id }), { kind: "amber", icon: "check" })) + C.btn("Deny", ctx.act("approval.deny", { id: a.id }), { kind: "dark" }) + C.link("Details", ctx.act("approval.open", { id: a.id }))) + "</div>" +
      '<p class="cs-apc-v">' + I("mic-off", 13) + "Voice never approves anything.</p></div>";
  }
  C.apCard = apCard;
  function qCard(ctx, q) {
    if (!q) return "";
    const who = q.bot ? C.botName(ctx, q.bot) : q.source || "Cindro";
    if (q.state !== "pending") return '<div class="cs-ccard cs-qdone">' + I("check", 16) + "<span>" + esc(q.text) + " <b>" + esc(q.answer || "") + "</b>" + (q.by ? " · on " + esc(q.by) : "") + "</span></div>";
    return '<div class="cs-ccard cs-qcard"><span class="cs-kicker">' + esc(who) + ' asks</span><p class="cs-qc-t">' + esc(q.text) + "</p>" + (q.why ? '<p class="cs-muted cs-small">' + esc(q.why) + "</p>" : "") +
      '<div class="cs-acts">' + q.options.map((o) => C.chip(o, ctx.act("question.answer", { id: q.id, answer: o }))).join("") + "</div></div>";
  }
  C.qCard = qCard;
  function jobCard(ctx, j, opts) {
    if (!j) return "";
    opts = opts || {};
    const b = ctx.sel.bot(j.bot), sel = ctx.sel, fmt = ctx.fmt, st = sel.currentStep(j);
    const steps = j.steps || [], done = steps.filter((x) => x.state === "done").length;
    const pct = j.progress != null ? j.progress : steps.length ? done / steps.length : 0;
    const ended = ["done", "failed", "stopped"].includes(j.state);
    const stateLine = { done: "Done" + (j.result ? ": " + j.result : ""), failed: "Didn't finish" + (j.error ? ": " + j.error : ""), stopped: "Stopped", "laptop-offline": "Laptop offline: waiting for it to come back", queued: "Waiting its turn", held: "Held", paused: "Paused · STOP is on", stopping: "Stopping…", starting: "Starting · " + fmt.dur(sel.jobSeconds(j)), "needs-ok": j.prompt ? j.agent + " wants to " + j.prompt.text : "Needs your OK", "needs-input": "Asked you a question", "on-call": "On a call" }[j.state] || ((st ? st.text : "Working") + " · " + fmt.dur(sel.stepSeconds(j)));
    const head = '<div class="cs-jc-h">' + (j.kind === "coding" ? '<span class="cs-icbox">' + I("terminal", 18) + "</span>" : C.face(ctx, b, 34)) + '<div class="cs-jc-t"><b>' + esc(j.title) + "</b><span>" + esc(j.kind === "coding" ? [j.agent, j.repo, j.device, j.window].filter(Boolean).join(" · ") : b.name + "'s task") + "</span></div>" +
      (ended ? C.tag(j.state === "done" ? "Done" : j.state === "failed" ? "Didn't finish" : "Stopped", j.state === "done" ? "ok" : "red") : '<span class="cs-livechip">' + I("dot", 10) + "Live</span>") + "</div>";
    const helpers = (j.helpers || []).length ? '<p class="cs-jc-help">' + I("sparkle", 13) + C.n(j.helpers.length, "helper") + ": " + esc(j.helpers.map((x) => x.name + (x.state === "running" ? " (" + Sim.fmt.lowerFirst(x.step || "working") + ")" : " (done)")).join(", ")) + "</p>" : "";
    const stepsHTML = '<ol class="cs-jsteps">' + steps.map((x, i) => '<li class="cs-st-' + esc(x.state) + '" data-key="js-' + i + '">' + I(x.state === "done" ? "check" : x.state === "current" ? "dot" : "circle", 13) + "<span>" + esc(x.text) + "</span>" + (ctx.detailed && x.took ? "<em>" + esc(fmt.dur(x.took)) + "</em>" : x.state === "current" && x.startedAt ? "<em>" + esc(fmt.dur(sel.stepSeconds(j))) + "</em>" : "") + "</li>").join("") + "</ol>";
    const prompt = j.prompt && !j.prompt.answered && j.state === "needs-ok" ? '<div class="cs-jc-prompt">' + I("alert", 16) + "<span><b>" + esc(j.agent) + " wants to " + esc(j.prompt.text) + "</b>" + (j.prompt.files ? esc(j.prompt.files.join(", ")) : "") + "</span>" + C.btn("Allow", ctx.act("job.allow", { id: j.id }), { kind: "amber", sm: true }) + C.btn("Deny", ctx.act("job.deny", { id: j.id }), { kind: "dark", sm: true }) + "</div>" : "";
    const acts = '<div class="cs-acts">' + (j.kind === "coding" ? C.btn("Watch", ctx.go("stage-code", { bot: j.bot, job: j.id }), { kind: "white", sm: true, icon: "terminal" }) : "") +
      (["running", "starting", "needs-ok", "needs-input", "laptop-offline"].includes(j.state) ? C.btn("Stop this task", ctx.act("job.stop", { id: j.id }), { kind: "dark", sm: true }) : "") +
      (j.state === "failed" ? C.btn(j.fix || "Try again", ctx.act("job.retry", { id: j.id }), { kind: "white", sm: true }) : "") + (ended ? C.btn("Replay", ctx.go("stage-replay", { bot: j.bot, job: j.id }), { kind: "ghost", sm: true, icon: "replay" }) : "") + "</div>";
    return '<div class="cs-ccard cs-jobcard' + (ended ? " cs-jc-ended" : "") + '" ' + C.toneAttr(b) + ' data-feature="A.jobs A.coding-workers">' + head + (!ended ? C.bar(pct) : "") + '<p class="cs-jc-line">' + esc(stateLine) + "</p>" +
      (j.kind === "coding" && j.tail && !ended ? C.term(j.tail, opts.big ? 6 : 3) : "") + prompt + (opts.big || ctx.detailed ? stepsHTML : "") + helpers + acts + "</div>";
  }
  C.jobCard = jobCard;
  function diffCard(ctx, j) {
    if (!j || !j.diff) return "";
    const d = j.diff, open = C.view(ctx, "cDiff-" + j.id);
    return '<div class="cs-ccard cs-diff"><div class="cs-jc-h"><span class="cs-icbox">' + I("git-branch", 18) + '</span><div class="cs-jc-t"><b>' + C.n(d.files.length, "file") + " changed</b><span>Branch " + esc(d.branch) + (d.pr ? " · pull request " + esc(d.pr) : d.committed ? " · committed" : "") + "</span></div></div>" +
      '<ul class="cs-dfiles">' + d.files.map((f) => '<li data-key="df-' + esc(f.path) + '"><span class="cs-mono">' + esc(f.path) + '</span><span class="cs-add">+' + f.adds + '</span><span class="cs-del">−' + f.dels + "</span></li>" + (open ? '<li class="cs-dlines">' + f.lines.map((l) => '<code class="cs-dl cs-dl-' + (l.t === "+" ? "add" : l.t === "-" ? "del" : "ctx") + '">' + esc(l.t + " " + l.s) + "</code>").join("") + "</li>" : "")).join("") + "</ul>" +
      '<div class="cs-acts">' + C.btn(open ? "Hide changes" : "See changes", ctx.act("ui.toggle", { key: "cDiff-" + j.id }), { kind: "dark", sm: true }) + (d.committed ? "" : C.btn("Commit", ctx.act("job.commit", { id: j.id }), { kind: "white", sm: true })) +
      (d.pr ? C.tag("Pull request " + d.pr + " is open", "ok", "pull-request") : C.btn("Open pull request", ctx.act("job.openPR", { id: j.id }), { kind: "white", sm: true, icon: "pull-request" })) + C.btn("Undo", ctx.act("ui.toast", { text: "Undid the changes on " + d.branch, kind: "ok" }), { kind: "ghost", sm: true }) + "</div></div>";
  }
  C.diffCard = diffCard;
  function liveMini(ctx, c) {
    if (!c) return "";
    const b = ctx.sel.bot(c.bot);
    return '<div class="cs-ccard cs-livemini" ' + C.toneAttr(b) + "><div><span class=\"cs-kicker\">" + esc(c.title) + '</span><p class="cs-lm-v">' + esc(c.value) + "</p><span>" + esc(c.sub || "") + "</span></div>" +
      '<div class="cs-lm-a">' + (ctx.isWindows ? C.ibtn("pop-out", "Pop out", ctx.act("liveCard.popout", { id: c.id }), "cs-ib-sm") : "") + (c.onHome ? C.tag("On Home", "", "home") : C.btn("Save to Home", ctx.act("liveCard.save", { id: c.id }), { kind: "glass", sm: true })) + "</div></div>";
  }
  C.liveMini = liveMini;
  function callCard(ctx, card) {
    const s = ctx.state, c = card.ended ? null : s.call;
    if (c && c.state === "live") return '<div class="cs-ccard cs-callcard" ' + C.toneAttr(ctx.sel.bot(c.bot)) + '><div class="cs-callrow"><span class="cs-timer">' + esc(ctx.fmt.dur((s.clock.now - c.startedAt) / 1000)) + "</span>" + C.wave(14) + "</div><p>" + esc(C.botName(ctx, c.bot)) + " → " + esc(c.with) + "</p>" + '<div class="cs-acts">' + C.btn("Listen in", ctx.go("call"), { kind: "solid", sm: true, icon: "headphones" }) + C.btn("End", ctx.act("call.end"), { kind: "glass", sm: true }) + "</div></div>";
    return '<div class="cs-ccard cs-callend">' + I("call-end", 18) + "<div><b>Call with " + esc(card.with || (c && c.with) || "") + (card.duration ? " · " + esc(card.duration) : "") + "</b><span>" + esc(card.summary || (c && c.summary) || "The call ended.") + "</span></div></div>";
  }
  function cardHTML(ctx, m, bot) {
    const c = m.card || {}, s = ctx.state;
    switch (c.type) {
      case "approval": return apCard(ctx, ctx.sel.approval(c.ref), bot);
      case "question": return qCard(ctx, ctx.sel.question(c.ref));
      case "job": return jobCard(ctx, ctx.sel.job(c.ref));
      case "worker": { const j = ctx.sel.job(c.job); return '<div class="cs-ccard cs-worker">' + I("route", 16) + "<span>" + esc(c.text || "From a task") + (j ? " · " + esc(j.state === "running" ? "running" : j.state) : "") + "</span>" + (j ? C.link("Open", ctx.go("chat", { bot: j.bot })) : "") + "</div>"; }
      case "receipt": { const j = ctx.sel.job(c.ref); return j ? '<div class="cs-ccard cs-receipt">' + I(j.state === "failed" ? "x-circle" : "check-circle", 18) + "<div><b>" + esc(j.state === "failed" ? "Didn't finish: " : "Done: ") + esc(j.title) + "</b><span>" + esc(j.result || j.error || "") + (j.endedAt && j.startedAt ? " · took " + esc(ctx.fmt.dur((j.endedAt - j.startedAt) / 1000)) : "") + "</span></div>" + C.link("Replay", ctx.go("stage-replay", { bot: j.bot, job: j.id })) + "</div>" : ""; }
      case "diff": return diffCard(ctx, ctx.sel.job(c.ref));
      case "live": return liveMini(ctx, ctx.sel.liveCard(c.ref));
      case "call": return callCard(ctx, c);
      case "checklist": { const j = ctx.sel.job(c.ref); if (!j || !j.checklist) return j ? '<div class="cs-ccard cs-receipt">' + I("check-circle", 18) + "<div><b>Everything's ready</b><span>" + esc(j.title) + "</span></div></div>" : "";
        return '<div class="cs-ccard cs-check"><b>Before ' + esc(C.botName(ctx, j.bot)) + " can start</b>" + j.checklist.map((x) => '<div class="cs-chk" data-key="ck-' + esc(x.key) + '">' + I(x.ok ? "check-circle" : "x-circle", 17) + "<span>" + esc(x.text) + "</span>" + (!x.ok && x.fix ? C.btn(x.fix, ctx.act("job.fix", { id: j.id, key: x.key }), { kind: "white", sm: true }) : "") + "</div>").join("") + "</div>"; }
      case "error": return '<div class="cs-ccard cs-errcard">' + I("alert", 18) + "<div><b>" + esc(c.title) + "</b><span>" + esc(c.text) + "</span></div>" + (c.fix ? C.btn(c.fix, ctx.act(c.act, c.arg || {}), { kind: "white", sm: true }) : "") + "</div>";
      case "peek": return peekCard(ctx);
      case "pair": { const p = s.pair; return '<div class="cs-ccard cs-paircard"><div class="cs-qr" aria-hidden="true">' + qrArt() + '</div><div><b>Set up your phone</b><p class="cs-muted">Scan this with your phone, or type the code in the Cindro app.</p><p class="cs-paircode">' + esc(p ? p.code : "482 913") + "</p>" +
        (p ? '<p class="cs-small cs-muted">' + (p.state === "paired" ? "Paired. Your phone is setting itself up." : p.state === "expired" ? "That code expired." : "Code works for " + esc(ctx.fmt.left(p.expiresAt))) + "</p>" : "") + '<div class="cs-acts">' + (p && p.state === "expired" ? C.btn("Get a new code", ctx.act("pair.newCode"), { kind: "white", sm: true }) : C.btn("The phone joined", ctx.act("pair.simulateJoin"), { kind: "white", sm: true })) + "</div></div></div>"; }
      case "vault": {
        if (c.state === "saved") return '<div class="cs-ccard cs-vsaved">' + I("lock", 17) + "<span>" + esc(c.kind) + " key saved in the vault (…" + esc(c.tail) + ")</span></div>";
        if (c.state === "discarded") return '<div class="cs-ccard cs-vsaved cs-vgone">' + I("trash", 17) + "<span>Thrown away. It was never sent.</span></div>";
        return '<div class="cs-ccard cs-vault"><div class="cs-vault-h"><span class="cs-lock">' + I("lock", 20) + "</span><div><b>" + esc(c.title) + '</b><span class="cs-mono">••••••••••••' + esc(c.tail) + "</span></div></div><p class=\"cs-small\">Goes straight to Cindro's vault. " + esc(C.botName(ctx, bot)) + " never sees it.</p>" +
          '<div class="cs-acts">' + C.btn("Save to the vault", ctx.act("chat.vaultSave", { bot, card: c.id, v: "save" }), { kind: "white", sm: true, icon: "lock" }) + C.btn("Throw it away", ctx.act("chat.vaultSave", { bot, card: c.id, v: "discard" }), { kind: "dark", sm: true }) + "</div></div>"; }
      default: return '<div class="cs-ccard">' + esc(c.text || "") + "</div>";
    }
  }
  C.cardHTML = cardHTML;
  function qrArt() { let h = '<svg viewBox="0 0 21 21" width="100%" height="100%" shape-rendering="crispEdges"><rect width="21" height="21" fill="#fff"/>'; const sq = (x, y) => '<rect x="' + x + '" y="' + y + '" width="7" height="7" fill="#111"/><rect x="' + (x + 1) + '" y="' + (y + 1) + '" width="5" height="5" fill="#fff"/><rect x="' + (x + 2) + '" y="' + (y + 2) + '" width="3" height="3" fill="#111"/>'; h += sq(0, 0) + sq(14, 0) + sq(0, 14); let seed = 11; for (let y = 0; y < 21; y++) for (let x = 0; x < 21; x++) { if ((x < 8 && y < 8) || (x > 12 && y < 8) || (x < 8 && y > 12)) continue; seed = (seed * 9301 + 49297) % 233280; if (seed / 233280 > 0.52) h += '<rect x="' + x + '" y="' + y + '" width="1" height="1" fill="#111"/>'; } return h + "</svg>"; }
  C.qrArt = qrArt;
  function peekCard(ctx) {
    const cw = ctx.state.coworker, b = ctx.sel.bot(cw.bot || "pilot");
    return '<div class="cs-ccard cs-peek" data-feature="A.coworker"><div class="cs-peek-h"><span class="cs-execlabel">' + I(ctx.state.computer.realScreen ? "alert" : "desktop", 14) + esc(cw.label) + "</span>" + '<span class="cs-livechip">' + I("dot", 10) + (cw.state === "live" ? "Live" : cw.state === "starting" ? "Starting" : cw.state === "no-frames" ? "Re-watching" : "Stopped") + "</span></div>" +
      C.desk(ctx, { state: cw.state === "starting" ? "no-frames" : cw.state === "live" ? "live" : cw.state === "no-frames" ? "no-frames" : "stopped" }) +
      '<div class="cs-acts">' + C.btn("Open big", ctx.go("stage-computer", { bot: b.id }), { kind: "white", sm: true, icon: "expand" }) + (cw.state === "live" || cw.state === "starting" || cw.state === "no-frames" ? C.btn("Stop co-worker", ctx.act("coworker.stop"), { kind: "dark", sm: true }) : C.btn("Start again", ctx.act("coworker.start", { bot: b.id }), { kind: "dark", sm: true })) + "</div></div>";
  }
  C.peekCard = peekCard;

  // ------------------------------------------------------------------ messages
  function lastChipIx(msgs) { for (let i = msgs.length - 1; i >= 0; i--) { const m = msgs[i]; if (m.from === "me") return -1; if (m.chips && m.chips.length) return i; } return -1; }
  C.msgs = function (ctx, msgs, bot) {
    const chipIx = lastChipIx(msgs), b = ctx.sel.bot(bot);
    return msgs.map((m, i) => {
      const key = ' data-key="m-' + esc(m.id) + '"';
      if (m.hiddenEarlier) return "";
      if (m.kind === "marker") return '<div class="cs-marker"' + key + '><span>' + I("check", 13) + esc(m.text) + "</span></div>";
      if (m.kind === "thinking") return '<div class="cs-think' + (m.done ? "" : " cs-think-on") + '"' + key + ">" + I("sparkle", 14) + (m.done ? "Thought for " + (m.seconds || 1) + "s" : "Thinking… " + Math.max(0, Math.round((ctx.now - (m.startedAt || ctx.now)) / 1000)) + "s") + "</div>";
      if (m.kind === "tool") return ctx.detailed ? '<div class="cs-tool"' + key + ">" + I(m.state === "running" ? "spinner" : "wand", 14) + "<span><b>" + esc(m.tool) + "</b>" + (m.detail ? '<code>' + esc(m.detail) + "</code>" : "") + "</span>" + (m.state === "running" ? "" : I("check", 14)) + "</div>" : (m.state === "running" ? '<div class="cs-tool cs-tool-s"' + key + ">" + I("spinner", 14) + esc(m.tool) + "…</div>" : "");
      if (m.kind === "note") return '<div class="cs-cnote' + (m.safe ? " cs-cnote-safe" : "") + '"' + key + ">" + (m.safe ? I("lock", 13) : "") + esc(m.text) + "</div>";
      if (m.kind === "card") return '<div class="cs-cwrap"' + key + ">" + cardHTML(ctx, m, bot) + "</div>";
      const me = m.from === "me";
      const long = m.long && !C.view(ctx, "cLong-" + m.id);
      const text = long ? m.text.slice(0, 420) + "…" : m.text || "";
      let st = "";
      if (me) st = m.state === "waiting" ? '<span class="cs-mst cs-mst-wait">' + I("clock", 12) + "Waiting to send</span>" : m.state === "sending" ? '<span class="cs-mst">' + I("circle", 12) + "Sending</span>" : m.state === "failed" ? '<span class="cs-mst cs-mst-bad">' + I("x-circle", 12) + "Not sent · " + esc(m.errorText || "try again") + "</span>" : m.queued ? '<span class="cs-mst">' + I("queue", 12) + "Will send after this step</span>" : '<span class="cs-mst">' + I("check", 12) + "Sent</span>";
      const atts = m.attachments && m.attachments.length ? '<div class="cs-atts">' + m.attachments.map((a) => '<span class="cs-att">' + I(a.kind === "image" ? "image" : "file", 14) + esc(a.name || a.kind) + "</span>").join("") + "</div>" : "";
      const tools = !me && m.text && !m.streaming ? '<div class="cs-mtools">' + '<button type="button" class="cs-mtool" ' + ctx.copy(m.text) + ' aria-label="Copy this message">' + I("copy", 14) + "Copy</button>" + '<button type="button" class="cs-mtool" ' + ctx.act((ctx.state.voiceSession.reading && ctx.state.voiceSession.reading.id === m.id) ? "chat.stopReading" : "chat.readAloud", { bot, id: m.id }) + ">" + I((ctx.state.voiceSession.reading && ctx.state.voiceSession.reading.id === m.id) ? "stop" : "volume", 14) + ((ctx.state.voiceSession.reading && ctx.state.voiceSession.reading.id === m.id) ? "Stop reading" : "Read aloud") + "</button>" + (m.priority === "high" ? C.tag("Important", "amber") : "") + "</div>" : "";
      const capped = m.long ? '<p class="cs-capped">' + (long ? "Long reply, showing the start. Copy takes all of it. " : "") + C.link(long ? "Show all" : "Show less", ctx.act("ui.toggle", { key: "cLong-" + m.id })) + "</p>" : "";
      const chips = i === chipIx ? '<div class="cs-rchips">' + m.chips.slice(0, 4).map((c) => C.chip(c, ctx.act("chat.chip", { bot, msg: m.id, text: c }))).join("") + "</div>" : "";
      return '<div class="cs-msg ' + (me ? "cs-me" : "cs-it") + '"' + key + ">" + (me ? "" : '<span class="cs-mface">' + C.face(ctx, b, 26) + "</span>") + '<div class="cs-mcol"><div class="cs-bub">' + esc(text) + (m.streaming ? '<i class="cs-caretb" aria-hidden="true"></i>' : "") + atts + "</div>" +
        (m.aside && ctx.detailed ? '<p class="cs-aside">' + esc(m.aside) + "</p>" : "") + capped + st + tools + chips + "</div></div>";
    }).join("");
  };

  // ------------------------------------------------------------------ composer
  const MODELS = ["GPT-5", "GPT-5 mini", "Claude Sonnet", "Claude Code", "Mistral Small", "llama3.1"];
  C.composer = function (ctx, bot, opts) {
    opts = opts || {};
    const c = ctx.sel.chat(bot), b = ctx.sel.bot(bot), s = ctx.state;
    const busy = s.jobs.some((j) => j.bot === bot && j.state === "running");
    const atts = (c.attachments || []).length ? '<div class="cs-catts">' + c.attachments.map((a) => '<span class="cs-att" data-key="ca-' + esc(a.id) + '">' + I(a.kind === "image" ? "image" : "file", 14) + esc(a.name) + '<button type="button" aria-label="Remove ' + esc(a.name) + '" ' + ctx.act("chat.removeAttachment", { bot, id: a.id }) + ">" + I("x", 13) + "</button></span>").join("") + "</div>" : "";
    const hint = c.hint ? '<p class="cs-chint">' + I("eye-off", 14) + esc(C.botName(ctx, bot)) + "'s brain " + esc(c.hint.text.toLowerCase()) + ". " + C.link(c.hint.fix, ctx.act(c.hint.act, c.hint.arg || {})) + "</p>" : "";
    const intent = c.intent ? '<button type="button" class="cs-intent" ' + ctx.act(c.intent.act, c.intent.arg || {}) + ">" + I("sparkle", 15) + esc(c.intent.label) + "</button>" : "";
    const id = "cs-in-" + bot;
    const form = '<form class="cs-cform" ' + ctx.act("chat.send", { bot }) + ' data-feature="A.chat X4">' +
      C.ibtn("attach", "Attach a photo or file", ctx.act("chat.attach", { bot, kind: "image" }), "cs-cf-ib") +
      '<label class="cs-sr" for="' + id + '">Message ' + esc(b.name) + '</label><textarea id="' + id + '" name="text" rows="1" data-enter placeholder="' + (c.dictating ? "Listening…" : busy ? "Steer " + esc(b.name) + " while it works…" : "Message " + esc(b.name) + " · type / for commands") + '" ' + ctx.input("chat.input", { bot }) + ">" + esc(c.draft || "") + "</textarea>" +
      '<button type="button" class="cs-cf-ib cs-ibtn' + (c.dictating ? " cs-dictating" : "") + '" aria-label="Dictate" ' + ctx.act("chat.dictate", { bot }) + ">" + I("mic", 18) + "</button>" +
      '<button type="submit" class="cs-send' + (busy ? " cs-send-q" : "") + '">' + I(busy ? "queue" : "send", 17) + "<span>" + (busy ? "Queue" : "Send") + "</span></button></form>";
    const modeMenu = C.view(ctx, "cModel") === bot;
    const tools = opts.noTools ? "" : '<div class="cs-ctools">' + C.seg([["chat", "Chat"], ["plan", "Plan"], ["build", "Build"], ["coworker", "Co-worker"]], c.mode, (v) => v === "plan" ? ctx.go("chat-plan", { bot }) : ctx.act("chat.mode", { bot, mode: v }), "Chat mode", "cs-seg-sm") +
      '<button type="button" class="cs-modelchip" aria-expanded="' + modeMenu + '" ' + ctx.act("ui.tab", { key: "cModel", value: modeMenu ? null : bot }) + ">" + I("brain", 14) + esc(c.model) + (c.modelNote ? " · " + esc(c.modelNote) : "") + "</button>" +
      (c.folder ? '<span class="cs-folderchip">' + I("folder", 14) + esc(c.folder) + "</span>" : "") +
      (modeMenu ? '<div class="cs-modelmenu" role="menu">' + MODELS.map((m) => '<button type="button" role="menuitem" aria-pressed="' + (m === c.model) + '" ' + ctx.act("chat.model", { bot, model: m }) + " " + ctx.go(ctx.screen, ctx.params) + ">" + esc(m) + "</button>").join("") + "</div>" : "") + "</div>";
    return '<div class="cs-compose">' + atts + hint + intent + form + (busy ? '<p class="cs-chint">' + I("queue", 14) + "<span>Will send after this step. Messages steer the running task.</span></p>" : "") + tools + "</div>";
  };

  // ------------------------------------------------------------------ header and side rail
  C.chatHead = function (ctx, bot, opts) {
    opts = opts || {};
    const b = ctx.sel.bot(bot), a = ctx.sel.activity(bot), s = ctx.state, c = ctx.sel.chat(bot);
    const busy = b.rt.streaming || b.rt.thinking || s.jobs.some((j) => j.bot === bot && ["running", "starting", "needs-ok"].includes(j.state));
    const droid = ctx.isAndroid || ctx.compact;
    const right = '<div class="cs-bhead-a">' + (droid ? "" : C.seg([["simple", "Simple"], ["detailed", "Detailed"]], ctx.sel.level(), (v) => ctx.act("ui.level", { level: v }), "How much detail", "cs-seg-sm")) +
      C.ibtn("call", "Call " + b.name, ctx.act("call.bot", { bot }), "cs-hib") + C.ibtn("layers", b.name + "'s panel", ctx.go("bot-panel", { bot }), "cs-hib") +
      (busy ? (droid ? C.ibtn("stop", "Stop " + b.name, ctx.act("chat.stop", { bot, tasks: true }), "cs-hib cs-hib-stop") : C.btn("Stop", ctx.act("chat.stop", { bot, tasks: true }), { kind: "solid", sm: true, icon: "stop" })) : "") + "</div>";
    return '<header class="cs-bhead" ' + C.toneAttr(b) + ">" + (droid ? C.backAct(ctx) : "") + '<span class="cs-bhead-f cs-bob">' + C.face(ctx, b, droid ? 42 : 60) + "</span>" +
      '<div class="cs-bhead-t"><span class="cs-kicker">' + esc(b.name) + " · " + esc(ctx.sel.faceLabel(a.face || "idle")) + "</span><h1>" + esc(opts.title || b.name) + '</h1><span class="cs-bhead-act">' + esc(a.text) + "</span>" + (opts.sub || "") + "</div>" + right + "</header>";
  };
  function sideRail(ctx, bot, extra) {
    const s = ctx.state, b = ctx.sel.bot(bot);
    const jobs = s.jobs.filter((j) => j.bot === bot && !["done", "failed", "stopped"].includes(j.state));
    const needs = ctx.sel.needsYou(bot);
    const cards = s.liveCards.filter((c) => c.bot === bot);
    const files = (s.files[bot] || []).slice(0, 3);
    const stages = [["stage-computer", "Computer", "desktop"], ["stage-app", "App", "app-window"], ["stage-code", "Code", "terminal"], ["stage-browser", "Browser", "globe"], ["stage-canvas", "Canvas", "canvas"], ["stage-replay", "Replay", "replay"]];
    return '<aside class="cs-chatside" aria-label="' + esc(b.name) + ' live">' + (extra || "") +
      (jobs.length ? jobs.map((j) => '<div data-key="sj-' + esc(j.id) + '">' + jobCard(ctx, j, { big: true }) + "</div>").join("") : C.tile(C.h5("Working on") + '<p class="cs-muted">Nothing right now.</p>', { key: "sj-none" })) +
      (needs.length ? C.tile(C.h5("Needs you · " + needs.length) + needs.map((x) => C.row({ key: "sn-" + x.id, title: esc(x.title), attrs: x.kind === "approval" ? ctx.act("approval.open", { id: x.id }) : ctx.go("inbox-needs-you") })).join(""), { key: "sn" }) : "") +
      C.tile(C.h5("Stage") + '<div class="cs-stagechips">' + stages.map((x) => '<a href="#' + x[0] + '" class="cs-stagechip" ' + ctx.go(x[0], { bot }) + ">" + I(x[2], 16) + esc(x[1]) + "</a>").join("") + "</div>", { key: "sst" }) +
      (cards.length ? C.tile(C.h5("Live cards") + cards.map((c) => liveMini(ctx, c)).join(""), { key: "slc" }) : "") +
      (files.length ? C.tile(C.h5("Files") + files.map((f) => C.row({ key: "sf-" + f.name, lead: '<span class="cs-icbox">' + I(f.folder ? "folder" : "file", 16) + "</span>", title: esc(f.name), sub: esc((f.size ? f.size + " · " : "") + ctx.fmt.ago(f.at)) })).join("") + C.link("All files", ctx.go("bot-panel", { bot, tab: "library" })), { key: "sfi" }) : "") + "</aside>";
  }
  C.sideRail = sideRail;

  // ------------------------------------------------------------------ the chat screen (and its variants)
  function chatScreen(ctx, o) {
    const bot = o.bot, c = ctx.sel.chat(bot), b = ctx.sel.bot(bot);
    if (!c || !b) return C.page(ctx, { title: "No chat" }, C.empty("chat", "That chat isn't here", "It may have been removed.", C.btn("Go home", ctx.go("home"), { kind: "white" })));
    const msgs = o.messages || c.messages;
    const empty = !msgs.filter((m) => !m.hiddenEarlier).length;
    const earlier = c.earlier && !o.messages ? '<button type="button" class="cs-earlier" ' + ctx.act("chat.loadEarlier", { bot }) + ">" + I("arrow-up", 14) + "Load " + c.earlier + " earlier</button>" : "";
    const body = empty ? '<div class="cs-chatempty">' + C.face(ctx, b, 110) + "<h2>Say hi to " + esc(b.name) + "</h2><p>" + esc(b.role) + '</p><div class="cs-acts cs-center">' + ["What can you do?", "Start with something small"].map((t) => C.chip(t, ctx.act("chat.send", { bot, text: t }))).join("") + "</div></div>" : "";
    const thread = '<div class="cs-thread" data-autoscroll="t-' + esc(o.key || bot) + '"><div class="cs-thread-in">' + (o.top || "") + earlier + body + C.msgs(ctx, msgs, bot) + (o.bottom || "") + "</div></div>";
    const col = '<div class="cs-chatcol">' + (o.head || C.chatHead(ctx, bot, o)) + (o.strip || "") + thread + (o.composer != null ? o.composer : C.composer(ctx, bot)) + "</div>";
    const wide = ctx.isWindows && !ctx.compact;
    return '<div class="cs-chat' + (wide ? " cs-chat-wide" : "") + '" ' + C.feat(ctx) + ">" + col + (wide ? sideRail(ctx, bot, o.side) : "") + "</div>";
  }
  C.chatScreen = chatScreen;

  function chat(ctx) { return chatScreen(ctx, { bot: ctx.params.bot || "cindro" }); }

  function plan(ctx) {
    const p = ctx.state.plan, bot = p.bot || ctx.params.bot || "forge", b = ctx.sel.bot(bot);
    const todo = '<div class="cs-ccard cs-todo" ' + C.toneAttr(b) + '><span class="cs-kicker">' + esc(b.name) + "'s plan · live</span>" + '<ol class="cs-jsteps">' + p.todo.map((t, i) => '<li class="cs-st-' + esc(t.state === "done" ? "done" : t.state === "current" ? "current" : "next") + '" data-key="td-' + i + '">' + I(t.state === "done" ? "check" : t.state === "current" ? "dot" : "circle", 13) + "<span>" + esc(t.text) + "</span></li>").join("") + "</ol></div>";
    const pr = p.proposal;
    const changing = C.view(ctx, "cPlanNote");
    const card = '<div class="cs-ccard cs-plancard"><div class="cs-jc-h"><span class="cs-icbox">' + I("list", 18) + '</span><div class="cs-jc-t"><b>' + esc(pr.title) + "</b><span>Version " + pr.version + " · touches " + C.n(pr.files, "file") + " · " + esc(pr.risk) + " risk</span></div>" + C.tag(p.state === "building" ? "Building" : p.state === "changes-requested" ? "Updating" : "Ready", p.state === "building" ? "live" : "amber") + "</div>" +
      '<ol class="cs-planlist">' + pr.steps.map((x, i) => '<li data-key="ps-' + i + '">' + esc(x) + "</li>").join("") + "</ol>" +
      (p.state === "plan-ready" ? '<div class="cs-acts">' + C.btn("Approve & build", ctx.act("plan.approve"), { kind: "accent", icon: "check" }) + C.btn("Request changes", ctx.act("ui.toggle", { key: "cPlanNote" }), { kind: "dark" }) + "</div>" +
        (changing ? '<form class="cs-plannote" ' + ctx.act("plan.changes") + '><label for="cs-plannote">What should change?</label><textarea id="cs-plannote" name="note" rows="2" data-enter placeholder="For example: keep the old colours for charts"></textarea>' + C.btn("Send to " + b.name, "", { kind: "white", sm: true, type: "submit" }) + "</form>" : "") :
        p.state === "changes-requested" ? '<p class="cs-chint">' + I("spinner", 14) + "<span>" + esc(b.name) + " is updating the plan with your note…</span></p>" :
        '<div class="cs-acts">' + C.btn("Watch the build", ctx.go("chat-coding", { bot }), { kind: "white", sm: true, icon: "terminal" }) + "</div>") + "</div>";
    const strip = '<div class="cs-modestrip">' + '<span class="cs-lockpill">' + I("lock", 14) + "Plan only</span><span>" + esc(b.name) + " can read but not change anything.</span>" + C.btn("Leave plan mode", ctx.act("plan.leave"), { kind: "ghost", sm: true }) + "</div>";
    return chatScreen(ctx, { bot, key: "plan-" + bot, messages: p.messages, title: b.name + " · Plan", strip, bottom: '<div class="cs-cwrap" data-key="todo">' + todo + '</div><div class="cs-cwrap" data-key="plan">' + card + "</div>" });
  }

  function coding(ctx) {
    const bot = ctx.params.bot || "forge", s = ctx.state;
    const j = s.jobs.find((x) => x.bot === bot && x.kind === "coding" && !["done", "failed", "stopped", "queued", "held"].includes(x.state)) || s.jobs.find((x) => x.bot === bot && x.kind === "coding");
    const mode = j ? j.codingMode || "edit" : "edit";
    const strip = j ? '<div class="cs-modestrip">' + I("terminal", 15) + "<span>" + esc([j.agent, j.repo, j.device, j.window].filter(Boolean).join(" · ")) + "</span>" +
      C.seg([["plan", "Plan"], ["ask", "Ask"], ["edit", "Edit"], ["full", "Full"]], mode, (v) => ctx.act("job.codingMode", { id: j.id, mode: v }), "How much it may do", "cs-seg-sm") + (mode === "full" ? C.tag("Full needs your OK each time", "amber") : "") +
      (["running", "needs-ok"].includes(j.state) ? C.btn("Stop the task", ctx.act("job.stop", { id: j.id }), { kind: "ghost", sm: true, icon: "stop" }) : "") + "</div>" : "";
    const side = j ? "" : C.tile(C.empty("terminal", "No coding task", "Ask " + C.botName(ctx, bot) + " to fix or build something."), { key: "nocode" });
    return chatScreen(ctx, { bot, key: "code-" + bot, strip, side });
  }

  function coworker(ctx) {
    const bot = ctx.params.bot || "pilot", s = ctx.state, cw = s.coworker, b = ctx.sel.bot(bot);
    const label = '<div class="cs-modestrip cs-execstrip' + (s.computer.realScreen ? " cs-execreal" : "") + '">' + I(s.computer.realScreen ? "alert" : "desktop", 15) + "<b>" + esc(cw.label) + "</b>" + (s.computer.realScreen ? "<span>Needs your OK · Esc stops it</span>" : "<span>Your screen stays yours.</span>") +
      (cw.state === "live" ? C.btn("Use my real screen", ctx.act("coworker.askRealScreen"), { kind: "ghost", sm: true }) : "") + "</div>";
    const brains = ["ChatGPT · computer use", "Claude · computer use"];
    const start = cw.state === "idle" || cw.state === "stopped" || cw.state === "blocked" ? C.tile('<div class="cs-cwstart">' + C.face(ctx, b, 56) + "<div><h3>Start a co-worker</h3><p class=\"cs-muted\">" + esc(b.name) + " gets its own desktop. You can watch and take over.</p></div></div>" +
      C.seg(brains.map((x) => [x, x]), cw.brain, (v) => ctx.act("coworker.start", { bot, brain: v }), "Brain", "cs-seg-sm") + '<div class="cs-acts">' + C.btn("Start " + b.name + "'s desktop", ctx.act("coworker.start", { bot, brain: cw.brain }), { kind: "accent", icon: "play" }) + "</div>", { key: "cwstart", cls: "cs-cwtile" }) : "";
    const side = '<div data-key="peekside">' + peekCard(ctx) + "</div>" + start;
    const droid = ctx.isAndroid || ctx.compact;
    return chatScreen(ctx, { bot, key: "cw-" + bot, strip: label + (droid ? '<div class="cs-peekstrip">' + (start || peekCard(ctx)) + "</div>" : ""), side });
  }

  Sim.extendLook("c", { screens: { chat, "chat-plan": plan, "chat-coding": coding, "chat-coworker": coworker } });
})();
