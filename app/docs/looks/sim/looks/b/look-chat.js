// Look B · Paper: chats. Editorial threads: the bot speaks in plain paragraphs, your lines are ink
// pills, tool rows are small green (done) or grey (working) lines, cards sit in the flow.
// Screens: chat, chat-plan, chat-coding, chat-coworker. Shared card renderer: B.chatCard.
(function () {
  "use strict";
  const Sim = window.Sim, B = Sim.B, esc = Sim.esc;

  const busy = (ctx, bot) => { const b = ctx.sel.bot(bot); return !!(b && (b.rt.streaming || b.rt.thinking || ctx.state.jobs.some((j) => j.bot === bot && ["running", "starting"].includes(j.state)))); };

  // ------------------------------------------------------------------ mini desktop (peek + stage computer)
  B.desk = function (ctx, big) {
    const c = ctx.state.computer;
    const wins = c.windows.map((w, i) => '<div class="w" data-key="dw-' + i + '" style="left:' + w.x + "%;top:" + w.y + "%;width:" + w.w + "%;height:" + w.h + '%"><i>' + esc(w.title) + "</i><p>" + (/Notepad/.test(w.title) ? "Shopping list<br>- milk<br>- coffee beans" : /Explorer/.test(w.title) ? "Invoices · Photos · Installers · Docs" : "") + "</p></div>").join("");
    const frozen = c.state === "no-frames" ? '<div class="frozen">' + ctx.icon("refresh", 18, { cls: "b-spin" }) + "&nbsp;Re-watching…</div>" : c.state === "stopped" ? '<div class="frozen">Stopped</div>' : "";
    return '<div class="b-desk' + (big ? " b-desk-big" : "") + '" role="img" aria-label="' + esc(ctx.state.coworker.label || "Bot desktop") + '">' + wins + '<div class="bar"></div>' +
      (c.state === "live" ? '<span class="cur" style="left:' + c.cursor.x + "%;top:" + c.cursor.y + '%">' + ctx.icon("cursor", 18) + "</span>" + (c.clicks % 2 ? '<span class="b-ripple" style="left:' + c.cursor.x + "%;top:" + c.cursor.y + '%"></span>' : "") : "") + frozen + "</div>";
  };

  // ------------------------------------------------------------------ cards in a thread
  function approvalCard(ctx, a, bot) {
    if (!a) return "";
    const done = ["approved", "denied", "withdrawn", "answered-elsewhere", "expired"].includes(a.state);
    let foot;
    if (a.state === "idle") foot = '<span class="b-small">Not asked yet.</span>';
    else if (a.state === "approved") foot = '<div class="b-proof">' + ctx.icon("check-circle", 17) + "<span>" + esc(a.receipt || "Approved") + "</span></div>" + (a.applyError ? B.err(ctx, a.applyError) : "");
    else if (a.state === "denied") foot = '<span class="b-tag">' + ctx.icon("x", 13) + esc(a.receipt || "Denied") + "</span>";
    else if (a.state === "withdrawn" || a.state === "answered-elsewhere" || a.state === "expired") foot = '<span class="b-tag">' + esc(a.receipt || (a.state === "expired" ? "Expired. Nothing was done." : "Done elsewhere")) + "</span>";
    else foot = '<div class="b-acts">' + B.needActions(ctx, { kind: "approval", ref: a, id: a.id }) + "</div>";
    return '<div class="b-card b-mcard' + (done ? " b-done" : "") + '" ' + ctx.feature("A.approvals", "I3.approval-card") + ">" +
      '<div class="b-tk-h">' + B.disc(ctx, a.bot, 34) + "<span><b>" + esc(B.botName(ctx, a.bot)) + "</b> " + (done ? "asked" : "needs your OK") + "</span>" + (a.risk === "high" ? B.tag("Big one", "terra", "shield") : "") + "</div>" +
      '<h3 class="b-tk-t" style="margin:8px 0 6px">' + esc(a.action) + "</h3>" +
      (a.ifApprove ? '<p class="b-small" style="margin-bottom:8px"><b>If you say yes:</b> ' + esc(a.ifApprove) + "</p>" : "") +
      (a.preview ? '<p class="b-quote" style="margin-bottom:10px">' + esc(a.preview) + "</p>" : "") +
      (ctx.detailed && a.command ? '<pre class="b-code" style="margin-bottom:10px">' + esc(a.command) + "</pre>" : "") + foot + "</div>";
  }
  function questionCard(ctx, q, bot) {
    if (!q) return "";
    if (q.state !== "pending") return '<div class="b-card b-mcard"><p class="b-small">' + esc(B.botName(ctx, q.bot)) + " asked: " + esc(q.text) + '</p><p style="margin-top:6px"><b>' + esc(q.answer || "Answered") + "</b>" + (q.by ? ' <span class="b-tiny">· answered on ' + esc(q.by) + "</span>" : "") + "</p></div>";
    const fid = "qa-" + q.id;
    return '<div class="b-card b-mcard" ' + ctx.feature("A.questions") + '><div class="b-tk-h">' + B.needFace(ctx, { bot: q.bot }, 30) + "<span><b>" + esc(B.needWho(ctx, { bot: q.bot, ref: q })) + "</b> asked you</span>" + (q.blocking ? B.tag("Waiting on you", "amber") : "") + "</div>" +
      '<h3 class="b-tk-t" style="margin:8px 0 4px">' + esc(q.text) + "</h3>" + (q.why ? '<p class="b-small">' + esc(q.why) + "</p>" : "") +
      '<div class="b-qchips">' + q.options.map((o) => B.chip(o, ctx.act("question.answer", { id: q.id, answer: o }))).join("") + "</div>" +
      '<form class="b-inline-form" style="margin-top:12px" ' + ctx.act("question.answer", { id: q.id }) + '><label class="b-sr" for="' + fid + '">Your own answer</label><input class="b-input" id="' + fid + '" name="answer" placeholder="Or say it your way…" autocomplete="off">' + B.btn("Answer", "", { kind: "ink", type: "submit", sm: true }) + "</form></div>";
  }
  function stepList(ctx, j) {
    return '<ul class="b-steplist">' + (j.steps || []).map((s) => '<li class="' + s.state + '"><span class="st">' + ctx.icon(s.state === "done" ? "check" : s.state === "current" ? "spinner" : "circle", 15, s.state === "current" ? { cls: "b-spin" } : undefined) + "</span>" + esc(s.text) +
      "<time>" + (s.state === "done" && s.took ? esc(ctx.fmt.dur(s.took)) : s.state === "current" ? esc(ctx.fmt.dur(ctx.sel.stepSeconds(j))) : "") + "</time></li>").join("") + "</ul>";
  }
  B.codingCard = function (ctx, j, opts) {
    opts = opts || {};
    if (!j) return "";
    const live = ["running", "starting", "needs-ok"].includes(j.state);
    const helpers = j.helpers || [], hRun = helpers.filter((h) => h.state === "running").length;
    const showH = !!B.view(ctx, "helpers-" + j.id, false);
    const head = '<div class="b-tk-h">' + B.ico(ctx, "terminal", true) + '<span class="b-grow"><b>' + esc(j.agent || "Coding") + "</b> · " + esc(j.repo || "") + " · " + esc(j.device || "") + (ctx.detailed && j.window ? " · " + esc(j.window) : "") + "</span>" +
      (live ? B.tag(j.state === "needs-ok" ? "Needs your OK" : "Live", j.state === "needs-ok" ? "amber" : "blue", j.state === "needs-ok" ? "alert" : "pulse") : j.state === "done" ? B.tag("Done", "green", "check") : j.state === "laptop-offline" ? B.tag("Laptop offline", "amber", "wifi-off") : B.tag(B.jobWord(ctx, j))) +
      (helpers.length ? '<button type="button" class="b-tag b-tag-line" style="border:0;cursor:pointer" ' + ctx.act("ui.toggle", { key: "helpers-" + j.id }) + ' aria-expanded="' + showH + '">' + ctx.icon("sparkle", 13) + helpers.length + " helpers" + (hRun ? " · " + hRun + " running" : "") + "</button>" : "") + "</div>";
    const pct = B.jobPct(ctx, j);
    const prompt = j.prompt && !j.prompt.answered && j.state === "needs-ok"
      ? '<div class="b-card-sunk" style="padding:14px 16px;margin-top:12px"><p><b>' + esc(j.agent) + " wants to " + esc(j.prompt.text) + '</b></p><p class="b-small b-mono" style="margin:4px 0 10px">' + esc((j.prompt.files || []).join(" · ")) + '</p><div class="b-acts">' +
        B.needActions(ctx, { kind: "prompt", ref: j, id: j.id }) + "</div></div>"
      : j.prompt && j.prompt.answered ? '<p class="b-small" style="margin-top:8px">' + ctx.icon(j.prompt.answered === "allowed" ? "check" : "x", 14) + " You " + (j.prompt.answered === "allowed" ? "allowed" : "said no to") + ": " + esc(j.prompt.text) + "</p>" : "";
    const term = (j.tail && j.tail.length) ? B.term(ctx.detailed && opts.big ? (j.log || j.tail).slice(-8) : j.tail.slice(-3), live, false) : "";
    const steer = live && opts.steer ? '<form class="b-inline-form" style="margin-top:12px" ' + ctx.act("job.steer", { id: j.id }) + '><label class="b-sr" for="steer-' + esc(j.id) + '">Tell the task something</label><input class="b-input" id="steer-' + esc(j.id) + '" name="text" placeholder="Steer it while it works…" autocomplete="off">' + B.btn("Send", "", { kind: "soft", type: "submit", sm: true }) + "</form>" : "";
    const offline = j.state === "laptop-offline" ? '<p class="b-hint" style="margin-top:10px">' + ctx.icon("wifi-off", 15) + "Laptop offline: waiting for it to come back. Nothing is lost.</p>" : "";
    return '<div class="b-card b-mcard" data-key="code-' + esc(j.id) + '" ' + ctx.feature("A.coding-agents", "A8.coding") + ">" + head +
      '<h3 class="b-tk-t" style="font-size:24px;margin:10px 0 4px">' + esc(j.title) + "</h3>" +
      (B.plus(ctx) && live ? '<div class="b-work-r">' + '<div class="b-grow">' + term + "</div>" + B.ring(pct, 56, B.jobTone(j)) + "</div>" : term + (live ? B.bar(pct, B.jobTone(j), true) : "")) +
      prompt + offline + (j.steps && j.steps.length ? stepList(ctx, j) : "") +
      (showH ? '<div class="b-rows" style="margin-top:10px">' + helpers.map((h) => B.row({ key: "hp-" + h.id, lead: B.ico(ctx, "sparkle", true), t: esc(h.name), s: esc(h.state === "running" ? h.step + " · " + ctx.fmt.dur((ctx.now - h.startedAt) / 1000) : h.result || "Done"), r: h.state === "running" ? B.tag("Running", "blue") : B.tag("Done", "green") })).join("") + "</div>" : "") +
      steer +
      '<div class="b-acts" style="margin-top:12px">' + B.btn("Open the terminal", ctx.act("job.open", { id: j.id }), { kind: "soft", sm: true, icon: "terminal" }) +
      (live ? B.btn("Stop this task", ctx.act("job.stop", { id: j.id }), { kind: "ghost", sm: true, icon: "stop" }) : "") + "</div></div>";
  };
  function jobCard(ctx, j) {
    if (!j) return "";
    if (j.kind === "coding" && !j.checklist) return B.codingCard(ctx, j, {});
    if (j.state === "starting") return '<div class="b-card b-mcard b-card-pad" style="opacity:.85"><p class="b-small">' + ctx.icon("spinner", 14, { cls: "b-spin" }) + " " + esc(j.title) + " · Starting · " + esc(ctx.fmt.dur(ctx.sel.jobSeconds(j))) + "</p></div>";
    const live = ["running", "needs-ok", "needs-input", "on-call"].includes(j.state);
    return '<div class="b-card b-mcard" data-key="job-' + esc(j.id) + '"><div class="b-tk-h">' + B.ico(ctx, j.kind === "call" ? "call" : "task", true) + '<span class="b-grow"><b>' + esc(j.title) + "</b></span>" +
      (j.state === "done" ? B.tag("Done", "green", "check") : j.state === "failed" ? B.tag("Didn't work", "red") : B.tag(B.jobWord(ctx, j), live ? (B.jobTone(j) === "amber" ? "amber" : "blue") : "")) + "</div>" +
      (live ? B.jobLive(ctx, j, { noSteps: true }) : "") + (j.steps && j.steps.length ? stepList(ctx, j) : "") +
      (j.state === "done" && j.result ? '<p class="b-small" style="margin-top:8px">' + esc(j.result) + "</p>" : "") +
      (j.state === "failed" ? B.err(ctx, j.error || "It didn't work.", B.btn(j.fix || "Try again", ctx.act("job.retry", { id: j.id }), { kind: "ink", sm: true })) : "") +
      (live ? '<div class="b-acts" style="margin-top:10px">' + B.btn("Stop", ctx.act("job.stop", { id: j.id }), { kind: "ghost", sm: true, icon: "stop" }) + "</div>" : "") + "</div>";
  }
  function callCard(ctx) {
    const c = ctx.state.call;
    if (!c) return "";
    const live = c.state === "live", last = (c.transcript || []).slice(-1)[0];
    return '<div class="b-card b-mcard" ' + ctx.feature("A.phone-calls") + '><div class="b-tk-h">' + B.disc(ctx, c.bot, 34) + '<span class="b-grow"><b>' + esc(B.botName(ctx, c.bot)) + "</b> " + (live ? "is on a call with " : c.state === "ringing" ? "is calling " : "called ") + esc(c.with) + "</span>" +
      (live ? '<span class="b-tag b-tag-blue" style="font-variant-numeric:tabular-nums">' + ctx.icon("call", 13) + esc(ctx.fmt.dur((ctx.now - c.startedAt) / 1000)) + "</span>" : B.tag(c.state === "failed" ? "Didn't connect" : "Ended", c.state === "failed" ? "red" : "")) + "</div>" +
      (last ? '<p class="b-quote" style="margin:10px 0">' + esc(last.who) + ": " + esc(last.text) + "</p>" : "") +
      (live ? '<div class="b-acts">' + B.btn("Listen in", ctx.go("call"), { kind: "ink", sm: true, icon: "headphones" }) + (c.takenOver ? "" : B.btn("Take over", ctx.act("call.takeOver"), { kind: "soft", sm: true })) + B.btn("Hang up", ctx.act("call.end"), { kind: "ghost", sm: true, icon: "call-end" }) + "</div>" :
        c.state === "failed" ? B.err(ctx, c.error || "The call didn't go through.", B.btn("Try again", ctx.act("call.retry"), { kind: "ink", sm: true })) : B.btn("See the call", ctx.go("call"), { kind: "soft", sm: true })) + "</div>";
  }
  function diffCard(ctx, j) {
    if (!j || !j.diff) return "";
    const d = j.diff, adds = d.files.reduce((n, f) => n + f.adds, 0), dels = d.files.reduce((n, f) => n + f.dels, 0);
    return '<div class="b-card b-mcard" ' + ctx.feature("A.diff-review") + '><div class="b-tk-h">' + B.ico(ctx, "git-branch", true) + '<span class="b-grow"><b>' + d.files.length + " files changed</b> on " + esc(d.branch) + '</span><span class="b-tag b-tag-green">+' + adds + '</span><span class="b-tag b-tag-red">−' + dels + "</span></div>" +
      d.files.map((f, i) => "<details" + (i === 0 ? " open" : "") + ' style="margin-top:8px"><summary class="b-difffile" style="cursor:pointer"><span class="b-mono">' + esc(f.path) + '</span><span class="b-tiny">+' + f.adds + " −" + f.dels + '</span></summary><div class="b-diff">' + f.lines.map((l) => '<div class="' + (l.t === "+" ? "add" : l.t === "-" ? "del" : "ctx") + '">' + esc(l.t + " " + l.s) + "</div>").join("") + "</div></details>").join("") +
      '<div class="b-acts" style="margin-top:12px">' + (d.pr ? B.tag("Pull request " + d.pr + " is open", "green", "pull-request") : (d.committed ? B.tag("Committed", "green", "check") : B.btn("Commit", ctx.act("job.commit", { id: j.id }), { kind: "soft", sm: true })) + B.btn("Open a pull request", ctx.act("job.openPR", { id: j.id }), { kind: "ink", sm: true, icon: "pull-request" })) + "</div></div>";
  }
  function checklistCard(ctx, j) {
    if (!j) return "";
    if (!j.checklist) return '<div class="b-card b-mcard">' + B.proof(ctx, "Everything's ready on " + (j.device || "the laptop") + ". The task started.") + "</div>";
    return '<div class="b-card b-mcard" ' + ctx.feature("A7.no-dead-ends") + '><h3 class="b-tk-t" style="font-size:24px;margin-bottom:10px">Before ' + esc(B.botName(ctx, j.bot)) + " can start</h3><ul class=\"b-checks\">" + j.checklist.map((it) =>
      '<li class="' + (it.ok ? "ok" : "no") + '" data-key="ck-' + esc(it.key) + '"><span class="b-ck">' + ctx.icon(it.ok ? "check" : "minus", 14) + '</span><span class="b-grow">' + esc(it.text) + "</span>" +
      (it.ok ? "" : it.busy ? '<span class="b-tiny">' + ctx.icon("spinner", 13, { cls: "b-spin" }) + " Fixing…</span>" : B.btn(it.fix || "Fix", ctx.act("job.fix", { id: j.id, key: it.key }), { kind: "ink", sm: true })) + "</li>").join("") + "</ul></div>";
  }
  function peekCard(ctx, bot) {
    const cw = ctx.state.coworker;
    return '<div class="b-card b-mcard" ' + ctx.feature("A.coworker") + '><div class="b-tk-h">' + B.disc(ctx, bot || cw.bot, 30) + '<span class="b-grow"><b>' + esc(cw.label) + "</b></span>" + (cw.state === "live" ? B.tag("Live", "blue", "pulse") : cw.state === "starting" ? B.tag("Starting", "blue") : B.tag(cw.state === "no-frames" ? "Re-watching" : cw.state === "stopped" ? "Stopped" : "Ready")) + "</div>" +
      '<div style="margin:10px 0">' + B.desk(ctx) + "</div>" + '<div class="b-acts">' + B.btn("Open big", ctx.go("stage-computer", { bot: bot || cw.bot }), { kind: "soft", sm: true, icon: "expand" }) + (cw.state === "live" ? B.btn("Stop", ctx.act("coworker.stop"), { kind: "ghost", sm: true, icon: "stop" }) : "") + "</div></div>";
  }
  B.qr = function (seed) {
    let h = 0; String(seed || "cindro").split("").forEach((c) => { h = (h * 31 + c.charCodeAt(0)) >>> 0; });
    const cells = [];
    for (let y = 0; y < 21; y++) for (let x = 0; x < 21; x++) {
      const finder = (x < 7 && y < 7) || (x > 13 && y < 7) || (x < 7 && y > 13);
      let on;
      if (finder) { const fx = x > 13 ? x - 14 : x, fy = y > 13 ? y - 14 : y; on = fx === 0 || fx === 6 || fy === 0 || fy === 6 || (fx > 1 && fx < 5 && fy > 1 && fy < 5); }
      else { h = (h * 1103515245 + 12345) >>> 0; on = (h >> 16) % 3 === 0; }
      cells.push("<i" + (on ? "" : ' class="o"') + "></i>");
    }
    return '<div class="b-qr" role="img" aria-label="Pairing QR code">' + cells.join("") + "</div>";
  };
  function pairCard(ctx) {
    const p = ctx.state.pair;
    if (!p) return '<div class="b-card b-mcard">' + B.btn("Pair my phone", ctx.act("pair.start", { kind: "phone", inline: true }), { kind: "ink", icon: "qr" }) + "</div>";
    if (p.state === "paired") return '<div class="b-card b-mcard">' + B.proof(ctx, "Your phone joined. Approvals and this chat are on it now.") + "</div>";
    const left = Math.max(0, (p.expiresAt - ctx.now) / 1000);
    return '<div class="b-card b-mcard" ' + ctx.feature("C.pairing") + '><h3 class="b-tk-t" style="font-size:24px;margin-bottom:10px">Pair your phone</h3><div style="display:flex;gap:18px;align-items:center;flex-wrap:wrap">' + B.qr(p.code) +
      '<div class="b-grow" style="min-width:160px"><p class="b-small">Open the Cindro app and scan this. Or type the code:</p><p class="b-codebig" style="margin:6px 0">' + esc(p.code) + '</p><p class="b-tiny">' + (left > 0 ? "Works for " + esc(ctx.fmt.left(p.expiresAt)) : "This code expired") + '</p><div class="b-acts" style="margin-top:10px">' +
      (left > 0 ? B.btn("I scanned it", ctx.act("pair.simulateJoin"), { kind: "ink", sm: true }) : B.btn("New code", ctx.act("pair.newCode"), { kind: "ink", sm: true })) + B.btn("Copy code", ctx.copy(p.code), { kind: "ghost", sm: true, icon: "copy" }) + "</div></div></div></div>";
  }
  function vaultCard(ctx, c, bot) {
    if (c.state === "saved") return '<div class="b-card b-mcard"><span class="b-saved">' + ctx.icon("lock", 15) + esc(c.kind) + " key saved · …" + esc(c.tail) + "</span></div>";
    if (c.state === "discarded") return '<div class="b-card b-mcard"><p class="b-small">' + ctx.icon("trash", 14) + " Thrown away. It was never sent.</p></div>";
    return '<div class="b-card b-mcard" ' + ctx.feature("V7.paste-guard", "V6.vault-cards") + '><div class="b-tk-h">' + B.ico(ctx, "lock", true) + "<span><b>" + esc(c.title) + "</b></span></div>" +
      '<div class="b-vault" style="margin:12px 0"><span class="b-mono" aria-label="Key ending in ' + esc(c.tail) + '">•••• •••• •••• ' + esc(c.tail) + "</span></div>" +
      '<p class="b-small" style="margin-bottom:10px">Goes straight to Cindro\'s vault. ' + esc(B.botName(ctx, bot)) + " never sees it.</p>" +
      '<div class="b-acts">' + B.btn("Save to the vault", ctx.act("chat.vaultSave", { bot, card: c.id, v: "save" }), { kind: "ink", sm: true, icon: "lock" }) + B.btn("Throw it away", ctx.act("chat.vaultSave", { bot, card: c.id, v: "discard" }), { kind: "ghost", sm: true }) + "</div></div>";
  }
  function liveCardCard(ctx, id) {
    const c = ctx.sel.liveCard(id);
    if (!c) return "";
    return '<div class="b-card b-mcard b-live" style="max-width:360px"><span class="b-tiny">' + esc(c.title) + " · updated " + esc(ctx.fmt.ago(c.updatedAt || ctx.now)) + '</span><span class="b-live-v">' + esc(c.value) + '</span><span class="b-small">' + esc(c.sub || "") + '</span><div class="b-acts" style="margin-top:8px">' +
      (c.onHome ? B.tag("On Home", "green", "check") : B.btn("Save to Home", ctx.act("liveCard.save", { id: c.id }), { kind: "soft", sm: true, icon: "pin" })) + (ctx.isWindows ? B.btn("Pop out", ctx.act("chat.popout", { card: c.id }), { kind: "ghost", sm: true, icon: "pop-out" }) : "") + "</div></div>";
  }
  B.chatCard = function (ctx, card, bot) {
    const t = card.type;
    if (t === "approval") return approvalCard(ctx, ctx.sel.approval(card.ref), bot);
    if (t === "question") return questionCard(ctx, ctx.sel.question(card.ref), bot);
    if (t === "job") return jobCard(ctx, ctx.sel.job(card.ref));
    if (t === "worker") { const j = ctx.sel.job(card.job); return '<div class="b-card b-mcard"><div class="b-tk-h">' + B.disc(ctx, j ? j.bot : bot, 30) + '<span class="b-grow">' + esc(card.text || "From a task") + "</span>" + (j ? B.tag(B.jobWord(ctx, j), j.state === "done" ? "green" : "blue") : "") + "</div>" + (j ? '<div class="b-acts" style="margin-top:10px">' + B.btn("Open the task", B.jobGo(ctx, j), { kind: "soft", sm: true }) + "</div>" : "") + "</div>"; }
    if (t === "live") return liveCardCard(ctx, card.ref);
    if (t === "call") return callCard(ctx);
    if (t === "receipt") { const j = ctx.sel.job(card.ref); return j ? '<div class="b-card b-mcard">' + B.proof(ctx, "Done: " + j.title + (j.result ? ". " + j.result : "")) + '<p class="b-tiny" style="margin-top:6px">Took ' + esc(ctx.fmt.dur(ctx.sel.jobSeconds(j))) + "</p></div>" : ""; }
    if (t === "diff") return diffCard(ctx, ctx.sel.job(card.ref));
    if (t === "checklist") return checklistCard(ctx, ctx.sel.job(card.ref));
    if (t === "error") return '<div class="b-card b-mcard">' + B.err(ctx, card.title + ". " + (card.text || ""), card.fix ? B.btn(card.fix, ctx.act(card.act, card.arg || {}), { kind: "ink", sm: true }) : "") + "</div>";
    if (t === "peek") return peekCard(ctx, card.bot);
    if (t === "pair") return pairCard(ctx);
    if (t === "vault") return vaultCard(ctx, card, bot);
    return "";
  };

  // ------------------------------------------------------------------ messages
  B.msg = function (ctx, m, bot, isLastBot) {
    const k = ' data-key="m-' + esc(m.id) + '"';
    if (m.kind === "marker") return '<div class="b-marker"' + k + ">" + esc(m.text) + "</div>";
    if (m.kind === "thinking") {
      const sec = m.done ? m.seconds : Math.max(0, Math.round((ctx.now - (m.startedAt || ctx.now)) / 1000));
      return '<div class="b-think"' + k + ">" + (m.done ? ctx.icon("brain", 16) + (m.stopped ? "Stopped after " : "Thought for ") + sec + "s" : ctx.icon("spinner", 16, { cls: "b-spin" }) + "Thinking… " + sec + "s") + "</div>";
    }
    if (m.kind === "tool") {
      const run = m.state === "running";
      return '<div class="b-did' + (run ? " run" : "") + '"' + k + ">" + ctx.icon(run ? "spinner" : "check", 15, run ? { cls: "b-spin" } : undefined) + "<span>" + esc(m.tool) + (run ? "…" : "") + "</span>" + (ctx.detailed && m.detail ? '<span class="b-mono b-ellip">' + esc(m.detail) + "</span>" : "") + "</div>";
    }
    if (m.kind === "note") return '<div class="b-mnote' + (m.safe ? " safe" : "") + '"' + k + ">" + (m.safe ? ctx.icon("lock", 14) : "") + esc(m.text) + "</div>";
    if (m.kind === "card") return '<div' + k + ">" + B.chatCard(ctx, m.card || {}, bot) + "</div>";
    const atts = m.attachments && m.attachments.length ? '<div class="b-attach">' + m.attachments.map((a) => B.tag(a.name || a.kind, "line", a.kind === "image" ? "image" : "file")).join("") + "</div>" : "";
    if (m.from === "me") {
      const st = m.state === "sending" ? "Sending…" : m.state === "waiting" ? "Waiting to send" : m.state === "failed" ? "Didn't send · " + (m.errorText || "try again") : m.queued ? "Will send after this step" : "";
      return '<div class="b-m-me' + (m.state === "waiting" ? " waiting" : "") + (m.state === "failed" ? " failed" : "") + '"' + k + '><div class="b-bub">' + esc(m.text || "") + "</div>" + atts + (st ? '<span class="b-mstate">' + (m.state === "waiting" ? ctx.icon("clock", 12) : m.state === "sending" ? ctx.icon("spinner", 12, { cls: "b-spin" }) : "") + esc(st) + "</span>" : "") + "</div>";
    }
    if (m.from === "system") return '<div class="b-mnote"' + k + ">" + esc(m.text || "") + "</div>";
    const text = m.text || "";
    const long = (m.long || text.length > 560) && !m.streaming;
    const open = long && !!B.view(ctx, "long-" + m.id, false);
    const reading = ctx.state.voiceSession.reading && ctx.state.voiceSession.reading.id === m.id;
    return '<div class="b-m-bot' + (m.priority === "high" ? " priority" : "") + '"' + k + ">" +
      '<p class="b-said' + (long && !open ? " long" : "") + '">' + esc(text) + (m.streaming ? '<span class="b-caret" aria-hidden="true"></span>' : "") + "</p>" + atts +
      (m.stopped ? '<p class="b-m-aside">Stopped</p>' : "") + (ctx.detailed && m.aside ? '<p class="b-m-aside">' + esc(m.aside) + "</p>" : "") +
      (!m.streaming && text ? '<div class="b-mtools">' + (long ? '<button type="button" class="b-link" ' + ctx.act("ui.toggle", { key: "long-" + m.id }) + ">" + (open ? "Show less" : "Show all") + "</button>" : "") +
        '<button type="button" class="b-link" ' + ctx.copy(text) + ">" + ctx.icon("copy", 13) + "Copy</button>" +
        (reading ? '<button type="button" class="b-link" ' + ctx.act("chat.stopReading") + ">" + ctx.icon("volume", 13) + "Reading… stop</button>" : '<button type="button" class="b-link" ' + ctx.act("chat.readAloud", { bot, id: m.id }) + ">" + ctx.icon("volume", 13) + "Read aloud</button>") + "</div>" : "") +
      (isLastBot && m.chips && m.chips.length ? '<div class="b-qchips">' + m.chips.slice(0, 4).map((c) => B.chip(c, ctx.act("chat.chip", { bot, msg: m.id, text: c }))).join("") + "</div>" : "") + "</div>";
  };
  B.thread = function (ctx, bot, messages, opts) {
    opts = opts || {};
    const c = ctx.sel.chat(bot);
    let lastBot = -1;
    messages.forEach((m, i) => { if (m.from === "bot" && !m.kind) lastBot = i; });
    let prevAt = 0;
    const out = messages.map((m, i) => {
      let gap = "";
      if (m.at && prevAt && m.at - prevAt > 8 * 60000) gap = '<div class="b-mnote b-it" style="font-size:15px" data-key="tm-' + esc(m.id) + '">' + esc(ctx.fmt.time(m.at)) + "</div>";
      if (m.at) prevAt = m.at;
      if (m.hiddenEarlier) return "";
      return gap + B.msg(ctx, m, bot, i === lastBot);
    }).join("");
    const earlier = c && c.earlier && !opts.noEarlier ? '<div class="b-loadearlier">' + B.btn("Load earlier", ctx.act("chat.loadEarlier", { bot }), { kind: "ghost", sm: true, icon: "chevron-up" }) + "</div>" : "";
    const empty = !messages.length ? B.empty(ctx, "message", "Say hello to " + B.botName(ctx, bot), "Ask for anything. " + B.botName(ctx, bot) + " answers here and shows its work.") : "";
    return '<div class="b-thread" data-autoscroll="t-' + esc(opts.key || bot) + '"><div class="b-thread-in">' + earlier + empty + out + (opts.after || "") + "</div></div>";
  };

  // ------------------------------------------------------------------ header and composer
  function head(ctx, bot, extra) {
    const b = ctx.sel.bot(bot), c = ctx.sel.chat(bot);
    if (!b) return "";
    const isBusy = busy(ctx, bot);
    const right = (c ? '<button type="button" class="b-modelchip" ' + ctx.overlay("slash-menu", { bot, filter: "" }) + ' title="Switch brain">' + ctx.icon("brain", 14) + esc(c.model) + (c.modelNote ? " · " + esc(c.modelNote) : "") + "</button>" : "") +
      (ctx.isWindows && !ctx.compact ? B.seg([["simple", "Simple"], ["detailed", "Detailed"]], ctx.sel.level(), (v) => ctx.act("ui.level", { level: v }), "How much detail") : "") +
      (isBusy ? B.btn("Stop", ctx.act("chat.stop", { bot }), { kind: "stop", sm: true, icon: "stop" }) : "");
    return '<header class="b-chead">' + (ctx.isAndroid ? B.ibtn("chevron-left", "Back", ctx.act("nav.back")) : "") +
      '<a href="#bot-panel" ' + ctx.go("bot-panel", { bot }) + ' style="text-decoration:none" aria-label="About ' + esc(b.name) + '">' + B.disc(ctx, b, ctx.isAndroid ? 42 : 52) + "</a>" +
      '<div class="b-grow" style="min-width:0"><span class="b-name">' + esc(b.name) + "</span>" + B.actLine(ctx, bot) + "</div>" +
      '<div class="b-chead-acts">' + (extra || "") + (ctx.isAndroid ? (isBusy ? B.ibtn("stop", "Stop", ctx.act("chat.stop", { bot })) : "") + B.ibtn("brain", "Switch brain: " + (c ? c.model : ""), ctx.overlay("slash-menu", { bot, filter: "" })) : right) + "</div></header>";
  }
  const MODES = [["chat", "Chat"], ["plan", "Plan"], ["build", "Build"], ["coworker", "Co-worker"]];
  function composer(ctx, bot, opts) {
    opts = opts || {};
    const c = ctx.sel.chat(bot), b = ctx.sel.bot(bot);
    if (!c || !b) return "";
    const fid = "b-comp-" + bot + (opts.id || "");
    const q = busy(ctx, bot);
    const action = opts.act || ctx.act("chat.send", { bot });
    return '<div class="b-composer">' +
      (c.intent ? '<div style="max-width:760px;margin:0 auto 8px">' + B.btn(c.intent.label, ctx.act("chat.intentOpen", { bot }), { kind: "soft", sm: true, icon: "sparkle" }) + "</div>" : "") +
      '<form class="b-card b-comp" ' + action + ">" +
      (c.attachments && c.attachments.length && !opts.act ? '<div class="b-attach">' + c.attachments.map((a) => '<span class="b-tag b-tag-line" data-key="at-' + esc(a.id) + '">' + ctx.icon(a.kind === "image" ? "image" : "file", 13) + esc(a.name) + '<button type="button" aria-label="Remove ' + esc(a.name) + '" ' + ctx.act("chat.removeAttachment", { bot, id: a.id }) + ">" + ctx.icon("x", 12) + "</button></span>").join("") + "</div>" : "") +
      (c.hint && !opts.act ? '<p class="b-hint">' + ctx.icon("eye-off", 15) + esc(c.hint.text) + " " + B.btn(c.hint.fix, ctx.act(c.hint.act, c.hint.arg), { kind: "soft", sm: true }) + "</p>" : "") +
      (c.dictating ? '<p class="b-hint" style="color:var(--p-blue-t)">' + ctx.icon("mic", 15) + "Listening… speak now</p>" : "") +
      '<label class="b-sr" for="' + esc(fid) + '">' + esc(opts.label || "Message " + b.name) + "</label>" +
      '<textarea id="' + esc(fid) + '" name="' + (opts.field || "text") + '" rows="1" data-enter ' + (opts.act ? "" : ctx.input("chat.input", { bot })) + ' placeholder="' + esc(opts.placeholder || "Message " + b.name + "…") + '">' + (opts.act ? "" : esc(c.draft || "")) + "</textarea>" +
      '<div class="b-comp-row">' +
      (opts.noModes ? "" : '<div class="b-modes" role="group" aria-label="Chat mode" ' + ctx.feature("A.chat-modes") + ">" + MODES.filter((m) => ctx.isWindows || m[0] !== "build").map((m) => '<button type="button" aria-pressed="' + (c.mode === m[0]) + '" ' + ctx.act("chat.mode", { bot, mode: m[0] }) + ">" + esc(m[1]) + "</button>").join("") + "</div>") +
      '<span class="b-grow"></span>' +
      (opts.act ? "" : B.ibtn("attach", "Attach a file", ctx.act("chat.attach", { bot, kind: "file" }), "", 18) + (ctx.isAndroid ? "" : B.ibtn("image", "Paste an image", ctx.act("chat.pasteImage", { bot }), "", 18) +
        B.ibtn("terminal", "Commands", ctx.overlay("slash-menu", { bot, filter: "" }), "", 18)) + B.ibtn(c.dictating ? "mic-off" : "mic", c.dictating ? "Listening" : "Dictate", ctx.act("chat.dictate", { bot }), "b-ibtn-soft", 18)) +
      (ctx.isAndroid ? '<button type="submit" class="b-ibtn b-ibtn-ink" aria-label="' + esc(opts.send || (q ? "Queue" : "Send")) + '">' + ctx.icon(q && !opts.send ? "clock" : "arrow-up", 19) + "</button>" :
      B.btn(opts.send || (q ? "Queue" : "Send"), "", { kind: "ink", type: "submit", sm: true, icon: q && !opts.send ? "clock" : "arrow-up" })) + "</div></form></div>";
  }
  function rail(ctx, bot) {
    if (ctx.isAndroid || ctx.compact) return "";
    return '<nav class="b-chatrail" aria-label="Chats">' + '<h2 class="b-kicker" style="margin:10px 10px 10px">Chats</h2>' + ctx.sel.bots().map((b) => {
      const a = ctx.sel.activity(b.id);
      return '<a href="#chat" data-key="rl-' + esc(b.id) + '" ' + ctx.go(b.id === "forge" && ctx.screen === "chat-coding" ? "chat-coding" : "chat", { bot: b.id }) + (b.id === bot ? ' aria-current="page"' : "") + ">" + B.disc(ctx, b, 36) + '<span style="min-width:0"><b>' + esc(b.name) + '</b><small class="' + B.tone(a.tone) + '">' + esc(a.text) + "</small></span></a>";
    }).join("") + '<div style="padding:10px">' + B.btn("Hire a bot", ctx.act("hire.open"), { kind: "ghost", sm: true, icon: "plus" }) + "</div></nav>";
  }
  function shell(ctx, bot, headHTML, middle, comp) {
    return '<div class="b-chat"' + B.featAttr(ctx) + ">" + rail(ctx, bot) + '<div class="b-chatcol">' + headHTML + middle + comp + "</div></div>";
  }

  // ------------------------------------------------------------------ screens
  function chat(ctx) {
    const bot = ctx.params.bot || Sim.currentBot(ctx.state), c = ctx.sel.chat(bot), b = ctx.sel.bot(bot);
    if (!c || !b) return B.page(ctx, B.empty(ctx, "message", "That chat is gone", "The bot may have been removed.", B.btn("Back to Bots", ctx.go("bots"), { kind: "ink" })));
    const archived = b.archived ? '<div class="b-composer"><div class="b-card b-card-pad" style="max-width:760px;margin:0 auto;display:flex;gap:12px;align-items:center">' + ctx.icon("box", 20) + '<span class="b-grow">' + esc(b.name) + " is archived. Restore it to chat again.</span>" + B.btn("Restore", ctx.act("bot.restore", { bot }), { kind: "ink", sm: true }) + "</div></div>" : "";
    return shell(ctx, bot, head(ctx, bot), B.thread(ctx, bot, c.messages), archived || composer(ctx, bot));
  }

  function planScreen(ctx) {
    const s = ctx.state, p = s.plan, bot = (p && p.bot) || ctx.params.bot || "forge", b = ctx.sel.bot(bot);
    if (!p) return chat(ctx);
    const job = p.job ? ctx.sel.job(p.job) : null;
    let todo = p.todo;
    if (p.state === "building" && job) {
      const pct = B.jobPct(ctx, job) / 100, base = todo.filter((t) => t.state === "done").length, rest = todo.length - base;
      const doneN = base + Math.floor(pct * rest);
      todo = todo.map((t, i) => ({ text: t.text, state: i < doneN || job.state === "done" ? "done" : i === doneN ? "current" : "next" }));
    }
    const todoCard = '<div class="b-card b-mcard" data-key="plan-todo" ' + ctx.feature("A.plan-mode") + ">" + '<div class="b-tk-h">' + B.ico(ctx, "list", true) + '<span class="b-grow"><b>To-do</b> · ' + todo.filter((t) => t.state === "done").length + " of " + todo.length + "</span>" + (p.state === "building" ? B.tag("Building", "blue", "pulse") : "") + "</div>" +
      '<ul class="b-steplist">' + todo.map((t) => '<li class="' + (t.state === "next" ? "" : t.state) + '"><span class="st">' + ctx.icon(t.state === "done" ? "check" : t.state === "current" ? "spinner" : "circle", 15, t.state === "current" ? { cls: "b-spin" } : undefined) + "</span>" + esc(t.text) + "</li>").join("") + "</ul></div>";
    const pr = p.proposal, showNote = !!B.view(ctx, "plan-note", false);
    let foot;
    if (p.state === "building") foot = B.proof(ctx, "Approved. " + b.name + " is building it now.");
    else if (p.state === "changes-requested") foot = '<p class="b-small">' + ctx.icon("spinner", 14, { cls: "b-spin" }) + " Updating the plan with your note…</p>";
    else foot = '<div class="b-acts">' + B.btn("Approve & build", ctx.act("plan.approve"), { kind: "ink", icon: "check" }) + B.btn("Request changes", ctx.act("ui.toggle", { key: "plan-note" }), { kind: "soft" }) + B.btn("Leave plan mode", ctx.act("plan.leave"), { kind: "ghost" }) + "</div>" +
      (showNote ? '<form style="margin-top:12px;display:flex;flex-direction:column;gap:8px" ' + ctx.act("plan.changes") + '><label class="b-label" for="b-plan-note">What should change?</label><textarea class="b-textarea" id="b-plan-note" name="note" placeholder="Keep the old colours for charts…"></textarea><div class="b-acts">' + B.btn("Send the note", "", { kind: "ink", sm: true, type: "submit" }) + "</div></form>" : "");
    const planCard = '<div class="b-card b-mcard" data-key="plan-card"><div class="b-tk-h">' + B.ico(ctx, "note", true) + '<span class="b-grow"><b>The plan</b> · version ' + (pr.version || 1) + "</span>" + B.tag(pr.risk === "low" ? "Low risk" : "Worth a look", pr.risk === "low" ? "green" : "amber") + "</div>" +
      '<h3 class="b-tk-t" style="margin:10px 0 8px">' + esc(pr.title) + '</h3><ol style="margin:0 0 10px;padding-left:22px;display:flex;flex-direction:column;gap:6px">' + pr.steps.map((x) => "<li>" + esc(x) + "</li>").join("") + "</ol>" +
      '<p class="b-small" style="margin-bottom:12px">Touches ' + pr.files + " files · nothing changes until you approve.</p>" + foot + "</div>";
    const lock = '<span class="b-execlabel" style="background:var(--p-amber-bg);color:var(--p-amber-t)">' + ctx.icon("lock", 14) + "Plan only · " + esc(b.name) + " can read but not change anything</span>";
    const thread = B.thread(ctx, bot, p.messages, { key: "plan", noEarlier: true, after: todoCard + planCard + (job ? B.codingCard(ctx, job, {}) : "") });
    return shell(ctx, bot, head(ctx, bot) + '<div style="padding:10px 40px 0;max-width:840px;width:100%;margin:0 auto">' + lock + "</div>", thread,
      composer(ctx, bot, { act: ctx.act("plan.changes"), field: "note", placeholder: "Ask " + b.name + " to change the plan…", label: "Ask for a change to the plan", send: "Send", noModes: false, id: "-plan" }));
  }

  function codingScreen(ctx) {
    const bot = ctx.params.bot || "forge", c = ctx.sel.chat(bot);
    const jobs = ctx.sel.jobsFor(bot).filter((j) => j.kind === "coding");
    const j = jobs.find((x) => ["running", "needs-ok", "starting", "laptop-offline", "blocked", "stopping"].includes(x.state)) || jobs[0];
    const modes = j && j.codingMode ? '<div class="b-seg" role="group" aria-label="Coding mode">' + [["plan", "Plan"], ["ask", "Ask"], ["edit", "Edit"], ["full", "Full"]].map((m) =>
      '<button type="button" aria-pressed="' + (j.codingMode === m[0]) + '" ' + ctx.act("job.codingMode", { id: j.id, mode: m[0] }) + (m[0] === "full" ? ' title="Full needs your OK"' : "") + ">" + esc(m[1]) + (m[0] === "full" ? " " + ctx.icon("lock", 12) : "") + "</button>").join("") + "</div>" : "";
    const pinned = j ? '<div style="padding:12px 40px 0;max-width:840px;width:100%;margin:0 auto">' + (j.checklist ? checklistCard(ctx, j) : B.codingCard(ctx, j, { steer: true, big: true })) + "</div>" : "";
    const msgs = c.messages.filter((m) => !(m.kind === "card" && m.card && m.card.type === "job" && j && m.card.ref === j.id));
    return shell(ctx, bot, head(ctx, bot, ctx.isWindows && !ctx.compact ? modes : ""), (ctx.isAndroid ? '<div style="padding:8px 14px 0">' + modes + "</div>" : "") +
      '<div style="flex:1;min-height:0;display:flex;flex-direction:column;overflow:auto" data-autoscroll="code-' + esc(bot) + '">' + pinned.replace("padding:12px 40px 0", ctx.isAndroid ? "padding:10px 14px 0" : "padding:12px 40px 0") + B.thread(ctx, bot, msgs).replace('class="b-thread"', 'class="b-thread" style="overflow:visible;flex:none"') + "</div>", composer(ctx, bot));
  }

  function coworkerScreen(ctx) {
    const bot = ctx.params.bot || "pilot", c = ctx.sel.chat(bot), cw = ctx.state.coworker, b = ctx.sel.bot(bot);
    const real = ctx.state.computer.realScreen;
    const label = '<span class="b-execlabel' + (real ? " real" : "") + '" ' + ctx.feature("A.execution-label") + ">" + ctx.icon(real ? "desktop" : "app-window", 14) + esc(real ? "On your real screen" : cw.label || "On " + b.name + "'s own desktop") + "</span>";
    const brains = ["ChatGPT · computer use", "Claude · computer use", "Local · UI-TARS"];
    let panel;
    if (cw.state === "idle" || cw.state === "stopped" || cw.state === "blocked") {
      panel = '<div class="b-card b-card-pad" data-key="cw-start"><h3 class="b-tk-t" style="font-size:26px;margin-bottom:6px">Start a co-worker</h3><p class="b-small" style="margin-bottom:12px">' + esc(b.name) + " works on its own desktop. Your screen stays yours.</p>" +
        '<p class="b-label" style="margin-bottom:6px">Brain</p>' + B.seg(brains.map((x) => [x, x]), cw.brain, (v) => ctx.act("coworker.start", { bot, brain: v }), "Brain for the co-worker") +
        '<div class="b-acts" style="margin-top:14px">' + B.btn("Start", ctx.act("coworker.start", { bot, brain: cw.brain }), { kind: "ink", icon: "play" }) + "</div></div>";
    } else {
      panel = '<div class="b-card b-card-pad" data-key="cw-live"><div class="b-tk-h" style="margin-bottom:10px">' + (cw.state === "starting" ? ctx.icon("spinner", 15, { cls: "b-spin" }) + "<span>Starting " + esc(b.name) + "'s desktop…</span>" : cw.state === "no-frames" ? "<span>No new picture for a moment. Re-watching…</span>" : '<span class="b-grow">Live · ' + esc(ctx.state.computer.fps) + " pictures a second</span>") + "</div>" +
        B.desk(ctx) + '<div class="b-acts" style="margin-top:12px">' + B.btn("Open big", ctx.go("stage-computer", { bot }), { kind: "soft", sm: true, icon: "expand" }) +
        (real ? "" : B.btn("Use my real screen", ctx.act("coworker.askRealScreen"), { kind: "ghost", sm: true, icon: "desktop" })) + B.btn("Stop co-worker", ctx.act("coworker.stop"), { kind: "ghost", sm: true, icon: "stop" }) + "</div></div>";
    }
    const top = '<div style="padding:12px 40px 0;max-width:840px;width:100%;margin:0 auto;display:flex;flex-direction:column;gap:12px">' + label + panel + "</div>";
    return shell(ctx, bot, head(ctx, bot), '<div style="flex:1;min-height:0;display:flex;flex-direction:column;overflow:auto" data-autoscroll="cw-' + esc(bot) + '">' + (ctx.isAndroid ? top.replace("padding:12px 40px 0", "padding:10px 14px 0") : top) + B.thread(ctx, bot, c.messages.filter((m) => !(m.kind === "card" && m.card && m.card.type === "peek"))).replace('class="b-thread"', 'class="b-thread" style="overflow:visible;flex:none"') + "</div>", composer(ctx, bot));
  }

  Sim.extendLook("b", {
    screens: { chat, "chat-plan": planScreen, "chat-coding": codingScreen, "chat-coworker": coworkerScreen },
  });
})();
