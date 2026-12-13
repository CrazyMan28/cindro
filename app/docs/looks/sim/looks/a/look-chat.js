// Look A · Orbit: chats. chat, chat-plan, chat-coding, chat-coworker, plus every in-chat card.
// A chat is the bot's face zoomed into a glass header, a thread in the room, and a floating composer.
(function () {
  "use strict";
  const Sim = window.Sim, AO = Sim.AO, h = Sim.h, raw = Sim.raw, esc = Sim.esc, fmt = Sim.fmt, I = AO.I;

  const MODELS = ["GPT-5", "GPT-5 mini", "Claude Sonnet", "Claude Code", "Mistral Small"];
  const paras = (t) => raw(String(t || "").split(/\n{2,}/).map((p) => "<p>" + esc(p).replace(/\n/g, "<br>") + "</p>").join(""));

  // ------------------------------------------------------------------ screen of a computer (peek + stage)
  AO.screenView = function (ctx, opts) {
    opts = opts || {};
    const c = ctx.state.computer, cw = ctx.state.coworker;
    const off = cw.state === "no-frames" || c.state === "no-frames";
    const stopped = c.state === "stopped" || cw.state === "stopped";
    const ds = ctx.state.driving;
    const lines = ["Shopping list", "- milk", "- coffee beans", "- batteries (AA)"].slice(0, ds.active ? 1 + Math.min(3, (ds.step || 0) + 1) : 4);
    const win = (w, i) => h`<div class="win" style="${"left:" + w.x + "%;top:" + w.y + "%;width:" + w.w + "%;height:" + w.h + "%"}"><b>${w.title}</b>${/Notepad/.test(w.title) ? h`<pre>${lines.join("\n")}</pre>` : h`<ul>${["Invoices", "Photos", "Installers", "Docs", "Music", "Old"].map((f) => h`<li><i></i>${f}</li>`)}</ul>`}</div>`;
    return h`<div class="ao-screenview" style="${opts.style || "aspect-ratio:16/9"}" ${opts.attrs ? raw(opts.attrs) : ""} role="img" aria-label="${(ctx.sel.bot(c.bot) || { name: "The bot" }).name + "'s screen"}">
      ${stopped ? h`<div class="ao-center" style="position:absolute;inset:0;display:grid;place-items:center;color:#a3a6c4">${I("pause", 30)}<span>Stopped</span></div>` : c.windows.map(win)}
      ${!stopped && !off ? raw('<span class="ao-cursor-bot" style="left:' + c.cursor.x + "%;top:" + c.cursor.y + '%">' + I("cursor", 20, { cls: "" }) + "</span>") : ""}
      ${off ? h`<div style="position:absolute;inset:0;display:grid;place-items:center;background:rgba(5,5,10,.55);backdrop-filter:blur(4px);text-align:center"><span>${I("refresh", 20)}<br>Lost the picture · watching again…</span></div>` : ""}
      <div class="ao-taskbar-mini">${I("windows", 12)}<span>${c.realScreen ? "Your real screen" : (ctx.sel.bot(c.bot) || { name: "Bot" }).name + "'s own desktop"}</span><span class="ao-grow"></span><span>${c.fps} fps</span></div></div>`;
  };

  // ------------------------------------------------------------------ in-chat cards
  const cards = {};
  cards.approval = (ctx, card, bot) => {
    const a = ctx.sel.approval(card.ref); if (!a) return "";
    const b = ctx.sel.bot(a.bot), st = a.state;
    const done = ["approved", "denied", "withdrawn", "answered-elsewhere", "expired"].includes(st);
    let foot;
    if (st === "checking") foot = h`<p class="w"><span class="ao-dots"><i></i><i></i><i></i></span> Checking the rules…</p>`;
    else if (st === "waiting-phone") foot = h`<p class="w ao-amber">${I("phone", 14)} Waiting for your phone · touch the sensor there</p><div class="ao-btns">${AO.btn("Use recovery PIN", ctx.act("approval.usePin", { id: a.id }), "ghost", null, "ao-btn-sm")}</div>`;
    else if (st === "pin-entry") foot = h`<p class="w">${a.pinError || "Type your recovery PIN to approve."}</p>${a.lockedOut ? "" : h`<form class="ao-inline-form" ${ctx.act("approval.pin", { id: a.id })}><label class="ao-sr" for="${"pin-" + a.id}">Recovery PIN</label><input class="ao-input" id="${"pin-" + a.id}" name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="Recovery PIN"><button type="submit" class="ao-btn ao-btn-primary">Approve</button></form>`}`;
    else if (done) foot = h`<p class="w ${st === "approved" ? "ao-green" : ""}">${I(st === "approved" ? "check-circle" : "x-circle", 14)} ${a.receipt || st}</p>${a.applyError ? AO.note(a.applyError, "red", "alert") : ""}`;
    else foot = h`<div class="ao-btns" role="group" aria-label="How long">${a.scopes.map((sc) => AO.chip(sc, ctx.act("approval.scope", { id: a.id, scope: sc }), a.scope === sc))}</div>
      <div class="ao-btns">${AO.btn(ctx.isAndroid ? "Approve with fingerprint" : "Approve", ctx.act("approval.approve", { id: a.id, scope: a.scope }), "primary", ctx.isAndroid ? "fingerprint" : "check")}${AO.btn("Deny", ctx.act("approval.deny", { id: a.id }), "ghost")}${AO.btn("Details", ctx.act("approval.open", { id: a.id }), "quiet")}</div>`;
    return h`<div class="${"ao-incard ao-glass" + (done ? " done" : " amber")}" ${ctx.feature("P.inline-approvals", "X1")}>
      <p class="${"h " + (done ? (st === "approved" ? "green" : "") : "amber")}">${I(done ? "shield-check" : "shield", 14)}${done ? "Answered" : "Needs your OK"} · ${b.name}${a.risk === "high" ? raw(' <span class="ao-tag red">High risk</span>') : ""}</p>
      <p class="t">${a.action}</p><p class="w" style="margin-top:0">${a.ifApprove}</p>
      ${!done && a.preview ? h`<div class="ao-code" style="margin-top:10px;white-space:pre-wrap;font-family:var(--ao-body)">${a.preview}</div>` : ""}
      ${foot}</div>`;
  };
  cards.question = (ctx, card) => {
    const q = ctx.sel.question(card.ref); if (!q) return "";
    const done = q.state === "answered";
    return h`<div class="${"ao-incard ao-glass" + (done ? " done" : " blue")}" ${ctx.feature("A.approvals-actions")}><p class="${"h " + (done ? "green" : "blue")}">${I("help", 14)}${done ? "Answered" : "Question"}${q.blocking && !done ? " · the task waits for this" : ""}</p><p class="t">${q.text}</p>${q.why ? h`<p class="w" style="margin-top:0">${q.why}</p>` : ""}
      ${done ? h`<p class="w ao-green">${I("check", 14)} You said “${q.answer}” · ${q.by || "this PC"}</p>` : h`<div class="ao-btns">${q.options.map((o) => AO.chip(o, ctx.act("question.answer", { id: q.id, answer: o })))}</div>
        <form class="ao-inline-form" style="margin-top:10px" ${ctx.act("question.answer", { id: q.id })}><label class="ao-sr" for="${"qa-" + q.id}">Or type an answer</label><input class="ao-input" id="${"qa-" + q.id}" name="answer" placeholder="Or type an answer" autocomplete="off"><button type="submit" class="ao-btn">Send</button></form>`}</div>`;
  };
  AO.jobCard = (ctx, j, opts) => {
    opts = opts || {};
    const b = ctx.sel.bot(j.bot), live = ["running", "starting", "needs-ok", "needs-input", "on-call", "stopping", "laptop-offline"].includes(j.state);
    const label = { running: "Working", starting: "Starting", "needs-ok": "Needs your OK", "needs-input": "Waiting for your answer", "on-call": "On a call", queued: "In the Queue", held: "Held", paused: "Paused", stopping: "Stopping…", stopped: "Stopped", done: "Done", failed: "Didn't work", "laptop-offline": "Laptop offline: waiting for it to come back", blocked: "Something's missing" }[j.state] || j.state;
    const tone = j.state === "failed" || j.state === "stopped" ? "red" : j.state === "done" ? "green" : ["needs-ok", "needs-input", "laptop-offline", "blocked"].includes(j.state) ? "amber" : "blue";
    const coding = j.kind === "coding";
    const helpers = (j.helpers || []);
    return h`<div class="${"ao-incard ao-glass " + (tone === "amber" ? "amber" : "")}" data-key="${"jc-" + j.id}" ${ctx.feature("P.job-cards-stop", coding ? "P.coding-workers" : "P.talk-while-working")}>
      <p class="${"h " + tone}">${I(coding ? "terminal" : j.kind === "call" ? "call" : "task", 14)}${coding ? j.agent + " · " + j.repo + " · " + j.device + " · " + (j.window || "no window") : "Task"} ${live ? raw('<span class="ao-tag blue" style="margin-left:auto">Live</span>') : ""}</p>
      <p class="t">${j.title}</p>
      <p class="w" style="margin-top:0"><span class="${AO.toneCls(tone === "blue" ? "live" : tone === "green" ? "ok" : tone)}">${label}</span>${live ? " · " + fmt.dur(ctx.sel.jobSeconds(j)) : j.endedAt ? " · " + fmt.ago(j.endedAt) : ""}${j.result ? " · " + j.result : ""}${j.error ? " · " + j.error : ""}</p>
      ${j.progress != null && live ? AO.bar(j.progress) : ""}
      ${coding && j.tail && live ? h`<div class="ao-term" style="margin-top:10px;max-height:84px;overflow:hidden">${j.tail.slice(-3).map((l) => h`<div class="${/^FAIL/.test(l) ? "bad" : /^PASS/.test(l) ? "ok" : ""}">${l}</div>`)}</div>` : ""}
      ${opts.steps && j.steps && j.steps.length ? AO.steps(ctx, j) : ""}
      ${coding && j.prompt && !j.prompt.answered ? h`<div class="ao-note amber" style="margin-top:10px">${I("shield", 16)}<span>${j.agent} wants to: ${j.prompt.text}${j.prompt.files ? " (" + j.prompt.files.join(", ") + ")" : ""}</span></div><div class="ao-btns">${AO.btn("Allow", ctx.act("job.allow", { id: j.id }), "primary", null, "ao-btn-sm")}${AO.btn("Deny", ctx.act("job.deny", { id: j.id }), "ghost", null, "ao-btn-sm")}</div>` : ""}
      ${coding && live && opts.modes ? h`<div style="display:flex;align-items:center;gap:10px;margin-top:12px;flex-wrap:wrap"><span class="ao-small">Mode</span>${AO.seg(ctx, "Coding mode", j.codingMode, [["plan", "Plan"], ["ask", "Ask"], ["edit", "Edit"], ["full", "Full"]], "job.codingMode", (v) => ({ id: j.id, mode: v }))}${j.codingMode === "full" ? AO.tag("Full needs your OK", "amber") : ""}</div>` : ""}
      ${helpers.length && opts.helpers !== false ? h`<div class="ao-btns">${helpers.map((x) => AO.chip("✦ " + x.name + " · " + (x.state === "done" ? "done" : "working"), ctx.act("ui.toggle", { key: "helper-" + x.id }), ctx.state.ui.view["helper-" + x.id]))}</div>${helpers.filter((x) => ctx.state.ui.view["helper-" + x.id]).map((x) => h`<div class="ao-note" style="margin-top:8px">${I("git-branch", 14)}<span>${b.name} › ${j.title} › <b>${x.name}</b>: ${x.state === "done" ? x.result : x.step}</span></div>`)}` : ""}
      <div class="ao-btns">${coding ? AO.btn("Open live terminal", ctx.act("job.open", { id: j.id }), "", "terminal", "ao-btn-sm") : AO.a(ctx, "now", { job: j.id }, I("activity", 14) + "<span>See in Now</span>", "ao-btn ao-btn-sm")}
        ${live && j.state !== "stopping" ? AO.btn("Stop this task", ctx.act("job.stop", { id: j.id }), "danger", "stop", "ao-btn-sm") : ""}${j.state === "failed" ? AO.btn(j.fix || "Try again", ctx.act("job.retry", { id: j.id }), "primary", "refresh", "ao-btn-sm") : ""}${j.state === "held" ? AO.btn("Resume", ctx.act("job.resume", { id: j.id }), "", null, "ao-btn-sm") : ""}</div></div>`;
  };
  cards.job = (ctx, card) => { const j = ctx.sel.job(card.ref); return j ? AO.jobCard(ctx, j, { modes: ctx.screen === "chat-coding" }) : ""; };
  cards.worker = (ctx, card) => { const j = ctx.sel.job(card.job); return h`<div class="ao-aside" style="padding-left:4px">${I("git-branch", 14)}<span>${card.text}</span>${j ? AO.a(ctx, "chat", { bot: j.bot }, "Open " + esc(ctx.sel.bot(j.bot).name), "ao-btn ao-btn-quiet ao-btn-sm") : ""}</div>`; };
  cards.live = (ctx, card) => {
    const c = ctx.state.liveCards.find((x) => x.id === card.ref); if (!c) return "";
    return h`<div class="ao-incard ao-glass" ${ctx.feature("P.live-cards")}><p class="h blue">${I("pulse", 14)}Live · updated ${fmt.ago(c.updatedAt)}</p><p class="t" style="font-size:26px;font-weight:300">${c.value}</p><p class="w" style="margin-top:0">${c.title} · ${c.sub}</p>
      <div class="ao-btns">${c.onHome ? AO.tag("On your Home", "green") : AO.btn("Save to Home", ctx.act("liveCard.save", { id: c.id }), "", "pin", "ao-btn-sm")}${ctx.isWindows ? AO.btn("Pop out", ctx.act("liveCard.popout", { id: c.id }), "quiet", "pop-out", "ao-btn-sm") : ""}</div></div>`;
  };
  cards.call = (ctx, card) => {
    const c = ctx.state.call;
    if (card.ended || !c || c.state === "ended") return h`<div class="ao-incard ao-glass done"><p class="h green">${I("call-end", 14)}Call ended${card.duration ? " · " + fmt.dur(card.duration) : ""}</p><p class="t">${card.with || (c && c.with) || "Call"}</p>${card.summary || (c && c.summary) ? h`<p class="w" style="margin-top:0">${card.summary || c.summary}</p>` : ""}</div>`;
    const b = ctx.sel.bot(c.bot), last = (c.transcript || []).slice(-2);
    return h`<div class="ao-incard ao-glass" style="border-color:rgba(124,240,192,.35)" ${ctx.feature("P.phone-calls")}><p class="h green">${I("call", 14)}${c.state === "live" ? "On a call · " + fmt.dur((ctx.now - c.startedAt) / 1000) : c.state === "failed" ? "Call didn't connect" : "Calling…"}</p><p class="t">${b.name} → ${c.with}</p>
      ${last.map((l) => h`<p class="w" style="margin:4px 0"><b>${l.who === "bot" ? b.name : l.who === "you" ? "You" : c.with}:</b> ${l.text}</p>`)}
      <div class="ao-btns">${AO.a(ctx, "call", { bot: c.bot }, I("headphones", 14) + "<span>Listen</span>", "ao-btn ao-btn-primary ao-btn-sm")}${c.state === "failed" ? AO.btn("Try again", ctx.act("call.retry"), "", "refresh", "ao-btn-sm") : AO.btn("Hang up", ctx.act("call.end"), "danger", "call-end", "ao-btn-sm")}</div></div>`;
  };
  cards.checklist = (ctx, card) => {
    const j = ctx.sel.job(card.ref); if (!j) return "";
    if (!j.checklist) return h`<div class="ao-incard ao-glass done"><p class="h green">${I("check-circle", 14)}Everything's ready</p><p class="t">${j.device || "The laptop"} is set up for ${j.agent || "coding"}</p></div>`;
    return h`<div class="ao-incard ao-glass amber" ${ctx.feature("P.no-dead-ends")}><p class="h amber">${I("alert", 14)}Before I can start</p><p class="t">A few things are missing on ${j.device}</p>
      <div class="ao-checkrows">${j.checklist.map((x) => h`<div class="${"ao-checkrow " + (x.ok ? "ok" : x.busy ? "checking" : "no")}" data-key="${"ck-" + x.key}"><span class="s">${x.ok ? I("check", 13) : x.busy ? "" : I("x", 13)}</span><span class="ao-grow">${x.text}</span>${!x.ok ? (x.busy ? raw('<span class="v">Fixing…</span>') : AO.btn(x.fix || "Fix", ctx.act("job.fix", { id: j.id, key: x.key }), "primary", null, "ao-btn-sm")) : ""}</div>`)}</div></div>`;
  };
  cards.diff = (ctx, card) => {
    const j = ctx.sel.job(card.ref); if (!j || !j.diff) return "";
    const d = j.diff, adds = d.files.reduce((n, f) => n + f.adds, 0), dels = d.files.reduce((n, f) => n + f.dels, 0);
    const open = ctx.state.ui.view["diff-" + j.id];
    return h`<div class="ao-incard ao-glass" ${ctx.feature("A.coding-agents")}><p class="h">${I("git-branch", 14)}Changes on ${d.branch}</p><p class="t">${d.files.length} files · <span class="ao-green">+${adds}</span> <span class="ao-red">−${dels}</span></p>
      <div class="ao-list">${d.files.map((f) => h`<div class="ao-row" style="padding:6px 4px"><span class="ao-row-ic">${I("file", 15)}</span><span class="ao-row-main"><strong class="ao-mono">${f.path}</strong></span><span class="ao-row-right ao-small"><span class="ao-green">+${f.adds}</span> <span class="ao-red">−${f.dels}</span></span></div>`)}</div>
      ${open ? h`<div class="ao-diff">${d.files.map((f) => h`<div class="f">${f.path}</div><pre>${f.lines.map((l) => raw('<span class="' + (l.t === "+" ? "a" : l.t === "-" ? "d" : "") + '">' + esc(l.t + " " + l.s) + "</span>\n"))}</pre>`)}</div>` : ""}
      <div class="ao-btns">${AO.btn(open ? "Hide changes" : "Show changes", ctx.act("ui.toggle", { key: "diff-" + j.id }), "quiet", "eye", "ao-btn-sm")}${d.committed ? AO.tag("Committed", "green") : AO.btn("Commit", ctx.act("job.commit", { id: j.id }), "", "check", "ao-btn-sm")}${d.pr ? AO.tag("Pull request " + d.pr, "blue") : AO.btn("Open pull request", ctx.act("job.openPR", { id: j.id }), "primary", "pull-request", "ao-btn-sm")}</div></div>`;
  };
  cards.receipt = (ctx, card) => {
    const j = ctx.sel.job(card.ref); const a = j ? ctx.state.approvals.find((x) => x.job === j.id && x.receipt) : ctx.sel.approval(card.ref);
    return h`<div class="ao-incard ao-glass done"><p class="h green">${I("receipt", 14)}Receipt</p><p class="t">${j ? j.title : a ? a.action : "Done"}</p><p class="w" style="margin-top:0">${j && j.result ? j.result + " · " : ""}${a ? a.receipt : "Finished " + fmt.ago(j ? j.endedAt || ctx.now : ctx.now)}</p></div>`;
  };
  cards.error = (ctx, card) => h`<div class="ao-incard ao-glass" style="border-color:rgba(255,90,110,.4)"><p class="h red">${I("alert", 14)}Something's in the way</p><p class="t">${card.title}</p><p class="w" style="margin-top:0">${card.text}</p><div class="ao-btns">${card.fix ? AO.btn(card.fix, ctx.act(card.act, card.arg), "primary", null, "ao-btn-sm") : ""}</div></div>`;
  cards.pair = (ctx) => {
    const p = ctx.state.pair || {};
    const st = p.state || "waiting";
    return h`<div class="ao-incard ao-glass blue" ${ctx.feature("P.phone-pairing")}><p class="h blue">${I("phone", 14)}Set up your phone</p>
      ${st === "paired" ? h`<p class="t">Your phone joined</p><p class="w ao-green">${I("check", 14)} It now gets approvals and calls.</p>`
        : st === "expired" ? h`<p class="t">That code ran out</p><div class="ao-btns">${AO.btn("Make a new code", ctx.act("pair.newCode"), "primary", "refresh", "ao-btn-sm")}</div>`
        : h`<div style="display:flex;gap:16px;align-items:center;margin-top:8px">${AO.qr(p.code || "cindro")}<div><p class="ao-p">Open the Cindro app on your phone and scan this. Or type the code:</p><p class="ao-h3 ao-mono" style="font-size:20px;letter-spacing:2px;margin:6px 0">${p.code || "—"}</p><p class="ao-small">Good for ${p.expiresAt ? fmt.left(p.expiresAt) : "10 minutes"}</p></div></div>
          <div class="ao-btns">${raw('<button type="button" class="ao-btn ao-btn-sm" ' + ctx.copy(p.code || "") + ">" + I("copy", 14) + "<span>Copy code</span></button>")}${AO.btn("New code", ctx.act("pair.newCode"), "quiet", "refresh", "ao-btn-sm")}</div>`}</div>`;
  };
  cards.peek = (ctx, card) => {
    const cw = ctx.state.coworker, b = ctx.sel.bot(card.bot || cw.bot);
    return h`<div class="ao-incard ao-glass" ${ctx.feature("P.coworker-mode")}><p class="h ${cw.state === "live" ? "green" : "blue"}">${I("desktop", 14)}${cw.state === "starting" ? "Starting " + b.name + "'s desktop…" : cw.state === "stopped" ? "Stopped" : cw.label}</p>
      ${cw.state === "starting" ? h`<div class="ao-screenview ao-shimmer" style="aspect-ratio:16/9;margin-top:8px"></div>` : AO.screenView(ctx, { style: "aspect-ratio:16/9;margin-top:8px" })}
      <div class="ao-btns">${AO.a(ctx, "stage-computer", { bot: b.id }, I("expand", 14) + "<span>Open big</span>", "ao-btn ao-btn-primary ao-btn-sm")}${["live", "no-frames", "starting"].includes(cw.state) ? AO.btn("Stop co-worker", ctx.act("coworker.stop"), "danger", "stop", "ao-btn-sm") : ""}</div></div>`;
  };
  cards.vault = (ctx, card, bot) => {
    const st = card.state;
    return h`<div class="ao-incard ao-glass" style="border-color:rgba(124,240,192,.35)" ${ctx.feature("P.vault-cards", "S.paste-guard")}><p class="h green">${I("lock", 14)}Caught a key</p><p class="t">${st === "saved" ? card.kind + " key saved to the vault (…" + card.tail + ")" : st === "discarded" ? "Thrown away. It never reached the bot." : card.title}</p>
      <p class="w" style="margin-top:0">${st === "caught" ? "It looked like a key, so I stopped it before it reached the bot. It goes straight to Cindro's vault; I never see it." : "The bot only hears: saved (…" + card.tail + ")."}</p>
      ${st === "caught" ? h`<div class="ao-btns">${AO.btn("Save to vault", ctx.act("chat.vaultSave", { bot, card: card.id, v: "save" }), "primary", "lock", "ao-btn-sm")}${AO.btn("Throw it away", ctx.act("chat.vaultSave", { bot, card: card.id, v: "discard" }), "ghost", "trash", "ao-btn-sm")}</div>` : ""}</div>`;
  };
  // Small QR made of squares (decorative; the code is always printed beside it)
  AO.qr = function (seed, size) {
    let x = 0; for (const ch of String(seed)) x = (x * 31 + ch.charCodeAt(0)) >>> 0;
    const cells = []; const N = 21;
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      const finder = (r < 7 && c < 7) || (r < 7 && c >= N - 7) || (r >= N - 7 && c < 7);
      let on;
      if (finder) { const rr = r % 14 > 6 ? r - (N - 7) : r, cc = c >= N - 7 ? c - (N - 7) : c; const R = r >= N - 7 ? r - (N - 7) : rr; on = R === 0 || R === 6 || cc === 0 || cc === 6 || (R >= 2 && R <= 4 && cc >= 2 && cc <= 4); }
      else { x = (x * 1103515245 + 12345) >>> 0; on = (x >> 16) % 2 === 0; }
      cells.push(on ? '<i class="b"></i>' : "<i></i>");
    }
    return raw('<div class="ao-qr" role="img" aria-label="Pairing QR code" style="' + (size ? "width:" + size + "px;height:" + size + "px" : "") + '">' + cells.join("") + "</div>");
  };
  AO.inCard = (ctx, card, bot) => { const f = cards[card.type]; if (!f) return h`<div class="ao-incard ao-glass"><p class="t">${card.title || card.type}</p></div>`; return f(ctx, card, bot); };

  // ------------------------------------------------------------------ messages
  function message(ctx, b, m, last) {
    const k = m.kind, bot = b.id;
    if (k === "thinking") {
      if (m.done) return h`<div class="ao-aside thinking" data-key="${m.id}">${I("sparkle", 14)}<span>Thought for ${m.seconds || 1}s${m.stopped ? " · stopped" : ""}</span></div>`;
      return h`<div class="ao-aside thinking" data-key="${m.id}" role="status">${I("sparkle", 14)}<span>Thinking</span><span class="ao-dots"><i></i><i></i><i></i></span></div>`;
    }
    if (k === "tool") {
      const open = ctx.detailed || ctx.state.ui.view["tool-" + m.id];
      return h`<div class="ao-aside tool" data-key="${m.id}">${m.state === "running" ? raw('<span class="ao-spin">' + I("spinner", 14) + "</span>") : m.state === "failed" ? I("x-circle", 14) : I("check-circle", 14)}<span>${m.tool}${m.state === "running" ? "…" : ""}</span>${m.detail ? raw('<button type="button" class="ao-btn ao-btn-quiet ao-btn-sm" style="min-height:24px;padding:0 6px" aria-expanded="' + (open ? "true" : "false") + '" ' + ctx.act("ui.toggle", { key: "tool-" + m.id }) + ">" + (open ? "Hide" : "Details") + "</button>") : ""}${open && m.detail ? raw(' <span class="det">' + esc(m.detail) + "</span>") : ""}${m.detail ? raw('<button type="button" class="ao-btn ao-btn-quiet ao-btn-sm" style="min-height:24px;padding:0 6px" aria-label="Copy tool output" ' + ctx.copy(m.detail) + ">" + I("copy", 12) + "</button>") : ""}</div>`;
    }
    if (k === "note" || m.from === "system") return h`<div class="${"ao-sysnote" + (m.safe ? " safe" : "")}" data-key="${m.id}">${m.safe ? I("lock", 13) : I("info", 13)}<span>${m.text}</span></div>`;
    if (k === "marker") return h`<div class="ao-marker" data-key="${m.id}"><span>${m.text}</span></div>`;
    if (k === "card") return h`<div data-key="${m.id}" style="display:contents">${AO.inCard(ctx, m.card, bot)}</div>`;
    const me = m.from === "me";
    const long = m.long && !ctx.state.ui.view["long-" + m.id];
    const reading = ctx.state.voiceSession.reading && ctx.state.voiceSession.reading.id === m.id;
    const atts = (m.attachments || []).map((a) => h`<span class="ao-attach">${I(a.kind === "image" ? "image" : "file", 14)}${a.name}</span>`);
    return h`<div class="${"ao-msg " + (me ? "me" : "bot") + (m.priority === "high" ? " high" : "")}" data-key="${m.id}">
      ${atts.length ? h`<div class="ao-btns" style="justify-content:${me ? "flex-end" : "flex-start"};margin-bottom:6px">${atts}</div>` : ""}
      ${m.text ? h`<div class="${"bub" + (me ? "" : " ao-glass")}" style="${long ? "max-height:180px;overflow:hidden;-webkit-mask-image:linear-gradient(#000 60%,transparent)" : ""}${m.priority === "high" ? ";border-color:rgba(245,184,74,.5)" : ""}">${paras(m.text)}${m.streaming ? raw('<span class="ao-cursor"></span>') : ""}</div>` : ""}
      ${m.long ? AO.btn(long ? "Show all" : "Show less", ctx.act("ui.toggle", { key: "long-" + m.id }), "quiet", long ? "chevron-down" : "chevron-up", "ao-btn-sm") : ""}
      ${m.aside ? h`<p class="ao-small" style="margin:6px 8px 0">${I("info", 12)} ${m.aside}</p>` : ""}
      ${!me && m.chips && m.chips.length && last ? h`<div class="ao-replies">${m.chips.map((c) => AO.chip(c, ctx.act("chat.chip", { bot, msg: m.id, text: c })))}</div>` : ""}
      <div class="meta">${m.at ? h`<span>${fmt.time(m.at)}</span>` : ""}
        ${me && m.state === "waiting" ? h`<span class="waiting">${I("clock", 12)} ${m.queued ? "Will send after this step" : "Waiting to send"}</span>` : ""}
        ${me && m.state === "sending" ? h`<span>Sending…</span>` : ""}
        ${me && m.state === "failed" ? h`<span class="failed">${I("alert", 12)} Didn't send</span>${raw('<button type="button" ' + ctx.act("chat.send", { bot, text: m.text }) + ">Try again</button>")}` : ""}
        ${m.text ? raw('<button type="button" aria-label="Copy message" ' + ctx.copy(m.text) + ">" + I("copy", 12) + "Copy</button>") : ""}
        ${!me && m.text && !m.streaming ? raw('<button type="button" ' + (reading ? ctx.act("chat.stopReading") : ctx.act("chat.readAloud", { bot, id: m.id })) + ">" + I(reading ? "volume-off" : "volume", 12) + (reading ? "Stop reading" : "Read aloud") + "</button>") : ""}
        ${m.stopped ? h`<span>Stopped</span>` : ""}</div></div>`;
  }
  AO.messages = (ctx, b, msgs) => { const lastBot = [...msgs].reverse().find((m) => m.from === "bot" && !m.kind); return msgs.filter((m) => !m.hiddenEarlier).map((m) => message(ctx, b, m, m === lastBot)); };

  // ------------------------------------------------------------------ header + composer
  function chatHead(ctx, b, extra) {
    const a = ctx.sel.activity(b.id), phone = ctx.isAndroid || ctx.compact;
    return h`<header class="ao-chathead ao-glass ao-zoom" data-key="chathead">
      ${raw('<button type="button" class="ao-back" aria-label="Back" ' + ctx.act("nav.back") + ">" + I("arrow-left", 18) + "</button>")}
      ${raw('<a href="#bot-panel" class="ao-face-btn" ' + ctx.go("bot-panel", { bot: b.id }) + ' aria-label="' + esc("About " + b.name) + '">')}${AO.faceRing(ctx, b, phone ? 40 : 48)}${raw("</a>")}
      <div class="ao-grow"><div class="nm">${b.name}${b.archived ? raw(' <span class="ao-tag">Archived</span>') : ""}</div><div class="${"st " + AO.toneCls(a.tone)}">${a.tone === "live" ? raw('<i class="ao-livedot"></i>') : ""}<span class="ao-ell">${a.text}</span></div></div>
      ${extra ? h`<div class="ao-chx">${extra}</div>` : ""}
      ${phone ? "" : h`<span class="ao-small" title="Model">${ctx.sel.chat(b.id).model}</span>`}
      ${AO.ibtn("call", "Call " + b.name, ctx.act("call.bot", { bot: b.id }))}
      ${raw('<a href="#voice" class="ao-iconbtn" aria-label="Talk out loud" ' + ctx.go("voice", { bot: b.id }) + ">" + I("mic", 18) + "</a>")}
      ${phone ? "" : raw('<a href="#bot-panel" class="ao-iconbtn" aria-label="Bot details" ' + ctx.go("bot-panel", { bot: b.id }) + ">" + I("more", 18) + "</a>")}
    </header>`;
  }
  function composer(ctx, b, opts) {
    opts = opts || {};
    const c = ctx.sel.chat(b.id), bot = b.id, phone = ctx.isAndroid || ctx.compact;
    const busy = b.rt.thinking || b.rt.streaming || b.rt.turn;
    const runJob = ctx.sel.jobsFor ? ctx.sel.jobsFor(bot).find((j) => j.state === "running" && j.kind === "coding") : null;
    const queue = !!runJob && ctx.screen === "chat-coding";
    const offline = ctx.state.conn.state !== "online";
    const modes = [["chat", "Chat", "message"], ["plan", "Plan", "list"], ["build", "Build", "code"], ["coworker", "Co-worker", "desktop"]];
    const curMode = ctx.screen === "chat-plan" ? "plan" : c.mode;
    if (b.archived) return h`<div class="ao-composer ao-glass" data-key="composer"><div style="display:flex;gap:10px;align-items:center;padding:6px 8px">${I("box", 18)}<span class="ao-grow">${b.name} is archived. Restore it to chat again.</span>${AO.btn("Restore", ctx.act("bot.restore", { bot }), "primary")}</div></div>`;
    return h`<div class="ao-composer ao-glass" data-key="composer" ${ctx.feature("P.chat-composer")}>
      ${c.attachments.length || c.hint || c.intent || c.dictating || offline || queue ? h`<div class="tools" style="padding:4px 6px 6px">
        ${c.attachments.map((a) => h`<span class="ao-attach" data-key="${a.id}">${I(a.kind === "image" ? "image" : "file", 14)}${a.name}${raw('<button type="button" aria-label="' + esc("Remove " + a.name) + '" ' + ctx.act("chat.removeAttachment", { bot, id: a.id }) + ">" + I("x", 12) + "</button>")}</span>`)}
        ${c.hint ? h`<span class="ao-tag amber">${I("eye-off", 12)} ${c.hint.text}</span>${AO.btn(c.hint.fix, ctx.act(c.hint.act, c.hint.arg), "quiet", null, "ao-btn-sm")}` : ""}
        ${c.intent ? AO.btn(c.intent.label, ctx.act(c.intent.act, c.intent.arg), "primary", "sparkle", "ao-btn-sm") : ""}
        ${c.dictating ? h`<span class="ao-tag green">${I("mic", 12)} Listening…</span>` : ""}
        ${offline ? h`<span class="ao-tag amber">${I("wifi-off", 12)} Offline · messages wait and send when you're back</span>` : ""}
        ${queue ? h`<span class="ao-tag amber">${I("clock", 12)} ${runJob.agent} is working · your message steers it after this step</span>` : ""}</div>` : ""}
      <form ${queue ? ctx.act("job.steer", { id: runJob.id }) : ctx.act("chat.send", { bot })}>
        <label class="ao-sr" for="${"ao-comp-" + bot}">${"Message " + b.name}</label>
        <textarea id="${"ao-comp-" + bot}" name="text" rows="1" data-enter placeholder="${queue ? "Steer the task…" : "Message " + b.name + (phone ? "" : " · / for commands")}" ${ctx.input("chat.input", { bot })}>${c.draft}</textarea>
        ${busy ? raw('<button type="button" class="ao-iconbtn" style="background:rgba(255,90,110,.16);color:#ff9ba6" aria-label="Stop" ' + ctx.act("chat.stop", { bot }) + ">" + I("stop", 16) + "</button>") : ""}
        <button type="submit" class="${"send" + (queue ? " queue" : "")}" aria-label="${queue ? "Queue: will send after this step" : "Send"}">${queue ? raw("<span>Queue</span>") : ""}${I(queue ? "clock" : "send", 16)}</button>
      </form>
      <div class="tools">
        ${AO.ibtn("attach", "Attach a file", ctx.act("chat.attach", { bot, kind: "file" }))}${AO.ibtn("image", "Add a photo", ctx.act("chat.attach", { bot, kind: phone ? "camera" : "image" }))}${AO.ibtn("mic", "Dictate", ctx.act("chat.dictate", { bot }))}
        ${opts.noModes ? "" : h`<div class="ao-modepill" role="group" aria-label="Chat mode">${modes.map((m) => raw('<button type="button" aria-pressed="' + (curMode === m[0]) + '" ' + ctx.act("chat.mode", { bot, mode: m[0] }) + ">" + I(m[2], 13) + (phone && curMode !== m[0] ? "" : esc(m[1])) + "</button>"))}</div>`}
        <span class="ao-grow"></span>
        ${phone ? "" : AO.menu(ctx, "model-" + bot, "Model for this chat", c.model, (MODELS.includes(c.model) ? MODELS : [c.model].concat(MODELS)).map((m) => ({ label: m, act: "chat.model", arg: { bot, model: m }, on: m === c.model })), "brain")}
      </div></div>`;
  }
  function earlier(ctx, b) {
    const c = ctx.sel.chat(b.id);
    return c.earlier ? h`<div style="text-align:center">${AO.btn("Load earlier messages (" + c.earlier + ")", ctx.act("chat.loadEarlier", { bot: b.id }), "quiet", "history", "ao-btn-sm")}</div>` : "";
  }
  function chatShell(ctx, b, head, threadInner, comp) {
    return h`<div class="ao-chat" ${AO.features(ctx)}>${head}<div class="ao-thread" data-autoscroll="${"thread-" + b.id + "-" + ctx.screen}" role="log" aria-live="polite" aria-label="${"Chat with " + b.name}">${threadInner}</div>${comp}</div>`;
  }

  // ------------------------------------------------------------------ screens
  function chatScreen(ctx) {
    const b = ctx.sel.bot(ctx.params.bot || "cindro") || ctx.sel.bot("cindro"), c = ctx.sel.chat(b.id);
    const off = ctx.state.security.offSwitches.find((o) => o.bot === b.id && o.on);
    const empty = !c.messages.length;
    const inner = h`${earlier(ctx, b)}${off ? AO.note(b.name + "'s Off switch is on. It won't do anything until you turn it off.", "amber", "pause") : ""}
      ${empty ? AO.empty("message", "Say hi to " + b.name, b.role + ". Ask anything, or type / for commands.", h`<div class="ao-btns" style="justify-content:center">${["What can you do?", "What's on today?"].map((t) => AO.chip(t, ctx.act("chat.send", { bot: b.id, text: t })))}</div>`) : AO.messages(ctx, b, c.messages)}`;
    return chatShell(ctx, b, chatHead(ctx, b), inner, composer(ctx, b));
  }
  function planScreen(ctx) {
    const b = ctx.sel.bot(ctx.params.bot || "forge"), p = ctx.state.plan, c = ctx.sel.chat(b.id);
    const lastAt = p.messages.length ? p.messages[p.messages.length - 1].at : 0;
    const later = c.messages.filter((m) => m.at && m.at > lastAt && m.at >= ctx.now - 3600000 && !m.hiddenEarlier).filter((m) => !(m.kind === "note" && /Plan only/.test(m.text)));
    const done = p.todo.filter((t) => t.state === "done").length;
    const lock = h`<span class="ao-tag amber" title="${b.name + " can read but not change anything"}">${I("lock", 12)} Plan only</span>`;
    const todo = h`<div class="ao-incard ao-glass" ${ctx.feature("M.live-todo-plan-card")}><p class="h blue">${I("list", 14)}To-do · ${done}/${p.todo.length}</p>${AO.bar(done / p.todo.length)}<ol class="ao-steps" style="margin-top:10px">${p.todo.map((t) => h`<li class="${t.state}"><span class="st">${t.state === "done" ? I("check", 12) : ""}</span><span>${t.text}</span></li>`)}</ol></div>`;
    const pr = p.proposal, building = p.state === "building";
    const plan = h`<div class="${"ao-incard ao-glass" + (building ? " done" : "")}" ${ctx.feature("A.plan-mode")}><p class="${"h " + (building ? "green" : "")}">${I("note", 14)}Plan · version ${pr.version}${building ? " · approved" : ""}</p><p class="t">${pr.title}</p>
      <ol style="margin:6px 0 0;padding-left:20px;line-height:1.7">${pr.steps.map((s) => h`<li>${s}</li>`)}</ol>
      <p class="w">${pr.files} files will change · ${pr.risk === "low" ? "Low risk" : pr.risk + " risk"}${p.note ? " · You asked: " + p.note : ""}</p>
      ${building ? "" : h`<div class="ao-btns">${raw('<button type="button" class="ao-btn ao-btn-primary ao-btn-sm" ' + ctx.act("chat.mode", { bot: b.id, mode: "build" }) + " " + ctx.go("chat-coding", { bot: b.id }) + ">" + I("check", 14) + "<span>Approve &amp; build</span></button>")}</div>
        <form class="ao-inline-form" style="margin-top:10px" ${ctx.act("chat.send", { bot: b.id })}><label class="ao-sr" for="ao-plan-note">What should change?</label><input class="ao-input" id="ao-plan-note" name="text" placeholder="Request changes: what should be different?" autocomplete="off"><button type="submit" class="ao-btn">Request changes</button></form>`}</div>`;
    const inner = h`<div class="ao-sysnote">${I("lock", 13)}<span>Plan only: ${b.name} can read and plan, but not change anything.</span></div>${AO.messages(ctx, b, p.messages)}${todo}${p.state !== "planning" ? plan : h`<div class="ao-aside thinking">${I("sparkle", 14)}<span>Writing the plan</span><span class="ao-dots"><i></i><i></i><i></i></span></div>`}${AO.messages(ctx, b, later)}`;
    const extra = h`${lock}${raw('<button type="button" class="ao-btn ao-btn-quiet ao-btn-sm" ' + ctx.act("chat.mode", { bot: b.id, mode: "chat" }) + " " + ctx.go("chat", { bot: b.id }) + ">Leave plan mode</button>")}`;
    return chatShell(ctx, b, chatHead(ctx, b, extra), inner, composer(ctx, b));
  }
  function codingScreen(ctx) {
    const b = ctx.sel.bot(ctx.params.bot || "forge"), c = ctx.sel.chat(b.id);
    const j = ctx.sel.jobsFor(b.id).find((x) => x.kind === "coding" && !["done", "failed", "stopped", "queued"].includes(x.state)) || ctx.sel.job("j-build");
    const all = ctx.sel.jobsFor(b.id).filter((x) => x.kind === "coding");
    const running = all.filter((x) => ["running", "needs-ok", "starting"].includes(x.state)).length;
    const strip = h`<div class="ao-incard ao-glass" style="width:100%;max-width:none;position:sticky;top:0;z-index:2" data-key="coding-strip">
      <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">${I("terminal", 18)}<strong>${j.agent} · ${j.repo} · ${j.device}</strong><span class="ao-small">${j.window || "no window"}</span>${AO.tag(running + "/" + all.length + " running", "blue")}<span class="ao-grow"></span>
        ${j.helpers && j.helpers.length ? AO.tag("✦ " + j.helpers.length + " helpers", "violet") : ""}${AO.btn("Stop the whole chat", ctx.act("chat.stop", { bot: b.id }), "danger", "stop", "ao-btn-sm")}</div>
      ${j.state === "laptop-offline" ? AO.note(j.device + " is offline. Waiting for it to come back; nothing is lost.", "amber", "wifi-off") : ""}</div>`;
    const jobCard = j.checklist ? cards.checklist(ctx, { ref: j.id }) : AO.jobCard(ctx, j, { steps: true, modes: true });
    const diff = j.diff ? cards.diff(ctx, { ref: j.id }) : "";
    const msgs = c.messages.filter((m) => !(m.kind === "card" && m.card.type === "job" && m.card.ref === j.id) && !(m.kind === "card" && m.card.type === "checklist") && !(m.kind === "card" && m.card.type === "diff"));
    const inner = h`${strip}${earlier(ctx, b)}${AO.messages(ctx, b, msgs)}${jobCard}${diff}`;
    return chatShell(ctx, b, chatHead(ctx, b, AO.tag("Build", "blue")), inner, composer(ctx, b));
  }
  function coworkerScreen(ctx) {
    const b = ctx.sel.bot(ctx.params.bot || "pilot"), cw = ctx.state.coworker, c = ctx.sel.chat(b.id);
    const labelTone = ctx.state.computer.realScreen ? "amber" : "green";
    const label = h`<span class="${"ao-tag " + labelTone}" ${ctx.feature("P.coworker-mode")}>${I(ctx.state.computer.realScreen ? "eye" : "desktop", 12)} ${cw.label}${ctx.state.computer.realScreen ? (ctx.state.driving.active ? " · Esc to stop" : " · asks first") : ""}</span>`;
    const brains = ["ChatGPT · computer use", "Claude · computer use", "Local · UI-TARS"];
    const starter = ["idle", "stopped", "blocked"].includes(cw.state) ? h`<div class="ao-incard ao-glass blue"><p class="h blue">${I("desktop", 14)}Start a co-worker</p><p class="t">${b.name} works on its own desktop while you chat</p><p class="w" style="margin-top:0">It can't see your screen unless you say yes.</p>
      <div class="ao-btns" role="group" aria-label="Brain">${brains.map((x) => AO.chip(x, ctx.act("coworker.start", { bot: b.id, brain: x }), cw.brain === x))}</div>
      <div class="ao-btns">${AO.btn("Start", ctx.act("coworker.start", { bot: b.id, brain: cw.brain }), "primary", "play", "ao-btn-sm")}${AO.btn("Ask to use my real screen", ctx.act("coworker.askRealScreen"), "ghost", "eye", "ao-btn-sm")}</div></div>` : "";
    const live = ["starting", "live", "no-frames"].includes(cw.state) ? h`<div class="ao-incard ao-glass" style="width:100%;max-width:none">${cards.peek(ctx, { bot: b.id })}</div>` : "";
    const msgs = c.messages.filter((m) => !(m.kind === "card" && m.card.type === "peek"));
    const inner = h`<div class="ao-stickylabel" style="position:sticky;top:0;z-index:2;display:flex;justify-content:center">${label}</div>${earlier(ctx, b)}${AO.messages(ctx, b, msgs)}${starter}${live}`;
    const extra = ["live", "no-frames", "starting"].includes(cw.state) ? AO.btn("Stop", ctx.act("coworker.stop"), "danger", "stop", "ao-btn-sm") : "";
    return chatShell(ctx, b, chatHead(ctx, b, extra), inner, composer(ctx, b));
  }

  Sim.extendLook("a", { screens: { chat: chatScreen, "chat-plan": planScreen, "chat-coding": codingScreen, "chat-coworker": coworkerScreen } });
})();
