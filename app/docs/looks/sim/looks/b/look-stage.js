// Look B · Paper — Stage: a bot's computer, code, browser, app, canvas and replay, shown big.
(function () {
  "use strict";
  const Sim = window.Sim, B = Sim.B, esc = B.esc;
  const TAB_WORD = { "stage-computer": "Computer", "stage-app": "App", "stage-code": "Code", "stage-browser": "Browser", "stage-canvas": "Canvas", "stage-replay": "Replay" };

  function defaultBot(ctx) {
    const s = ctx.state, sc = ctx.screen;
    if (ctx.params.bot) return ctx.params.bot;
    return sc === "stage-computer" ? s.computer.bot : sc === "stage-browser" ? s.browser.bot : sc === "stage-app" ? "scout" : sc === "stage-replay" ? s.replay.bot : sc === "stage-code" ? "forge" : "cindro";
  }
  function shell(ctx, bot, title, inner, right) {
    const b = ctx.sel.bot(bot);
    const tabs = '<nav class="b-tabs b-stagetabs" aria-label="Stage views">' + (ctx.stageTabs || Object.keys(TAB_WORD)).map((id) => '<a href="#' + esc(id) + '" ' + ctx.go(id, { bot }) + (ctx.screen === id ? ' aria-current="page"' : "") + ">" + esc(TAB_WORD[id] || id) + "</a>").join("") + "</nav>";
    const head = '<header class="b-stagehead">' + B.ibtn(ctx.isAndroid ? "chevron-left" : "x", "Close", ctx.act("nav.back")) + (b ? B.disc(ctx, b, 40) : "") +
      '<div class="b-grow" style="min-width:0"><span class="b-serif b-ellip" style="font-size:24px;display:block">' + esc(title) + "</span>" + (b ? B.actLine(ctx, bot) : "") + "</div>" + (right || "") + "</header>";
    return '<div class="' + B.cls(ctx, "b-stage") + '"' + B.featAttr(ctx) + ">" + head + '<div class="b-scrollx b-stagetabs-wrap">' + tabs + "</div>" + B.stale(ctx) + '<div class="b-stagebody">' + inner + "</div></div>";
  }

  // ------------------------------------------------------------------ computer
  function computer(ctx) {
    const s = ctx.state, c = s.computer, bot = c.bot, b = ctx.sel.bot(bot);
    const you = c.driver === "you";
    const watchOk = ctx.isWindows || B.view(ctx, "watchOk", "") === "1";
    if (!watchOk) {
      return shell(ctx, bot, (b ? b.name : "Bot") + "'s computer", '<div class="b-card b-card-pad b-empty">' + ctx.icon("fingerprint", 34) + '<p class="b-serif">Touch to watch</p><p class="b-small">Watching a bot\'s screen needs your fingerprint first.</p>' +
        B.btn("Hold to watch", ctx.hold("ui.tab", { key: "watchOk", value: "1" }, "watch"), { kind: "ink", hold: true, icon: "fingerprint", lg: true }) + "</div>");
    }
    const grid = you ? '<div class="b-clickgrid" aria-label="Click on the screen">' + [20, 50, 80].map((y) => [20, 50, 80].map((x) => '<button type="button" aria-label="Click at ' + x + "% across, " + y + '% down" ' + ctx.act("stage.click", { x, y }) + "></button>").join("")).join("") + "</div>" : "";
    const desk = '<div class="b-deskwrap' + (you ? " driving" : "") + '">' + B.desk(ctx, true) + grid + (c.state === "paused" ? '<div class="b-deskmsg">' + ctx.icon("pause", 20) + "Paused</div>" : "") + "</div>";
    const left = Math.max(0, Math.floor((c.budget || 0) - (c.budgetUsed || 0)));
    const bar = '<div class="b-stagebar">' + '<span class="b-small">' + (you ? "<b>You have the controls.</b> " + esc(b ? b.name : "The bot") + " is waiting." : esc(b ? b.name : "The bot") + " is using its own desktop.") + (ctx.detailed ? ' <span class="b-tiny">· ' + c.fps + " frames a second</span>" : "") + "</span>" +
      '<span class="b-grow"></span>' + (you ? B.btn("Give control back", ctx.act("stage.giveBack"), { kind: "ink", sm: true }) : B.btn("Take the controls", ctx.act("stage.takeControl"), { kind: "ink", sm: true, icon: "hand" })) + "</div>";
    const apps = '<div class="b-qchips"><span class="b-tiny" style="align-self:center">Open on it:</span>' + c.apps.map((a) => B.chip(a, ctx.act("stage.openApp", { app: a }))).join("") + "</div>";
    const budget = '<div class="b-card b-card-pad"><p class="b-kicker">Screen time today</p><p class="b-serif" style="font-size:28px">' + left + " min left</p>" + B.bar(Math.round(100 * (c.budgetUsed || 0) / Math.max(1, c.budget)), "", true) +
      '<div style="margin-top:10px">' + B.seg([[15, "15 min"], [30, "30 min"], [60, "1 hour"]], c.budget, (v) => ctx.act("stage.budget", { minutes: v }), "Daily screen time") + "</div></div>";
    const others = '<div class="b-card b-card-pad"><p class="b-kicker">Other computers</p><div class="b-rows">' + ["pilot", "forge"].filter((x) => x !== bot).map((x) => B.rowBtn({ key: "oc-" + x, lead: B.disc(ctx, x, 30, { noGlow: true }), t: B.botName(ctx, x) + "'s desktop", s: "Tap to watch" }, ctx.act("stage.switchBot", { bot: x }))).join("") + "</div></div>";
    const inner = '<div class="b-stagegrid"><div>' + desk + bar + apps + "</div><aside>" + budget + others + "</aside></div>";
    return shell(ctx, bot, (b ? b.name : "Bot") + "'s computer", inner);
  }

  // ------------------------------------------------------------------ code
  function findJob(ctx, bot) {
    const s = ctx.state;
    return (ctx.params.job && ctx.sel.job(ctx.params.job)) || s.jobs.find((j) => j.kind === "coding" && j.bot === bot && !["done", "failed", "cancelled"].includes(j.state)) || s.jobs.find((j) => j.kind === "coding" && j.bot === bot) || s.jobs.find((j) => j.kind === "coding");
  }
  function code(ctx) {
    const bot = defaultBot(ctx), j = findJob(ctx, bot);
    if (!j) return shell(ctx, bot, "Code", B.empty(ctx, "code", "No coding task", "Ask " + B.botName(ctx, bot) + " to fix or build something. Its terminal shows up here.", B.btn("Open the chat", ctx.go("chat-coding", { bot }), { kind: "ink" })));
    const tab = B.view(ctx, "codeTab", "terminal");
    const lines = (j.log || j.tail || []).slice();
    const live = ["running", "starting", "needs-ok"].includes(j.state);
    const offline = j.state === "laptop-offline" || (j.device && ctx.state.devices.some((d) => d.name === j.device && d.status !== "online"));
    const prompt = j.prompt && !j.prompt.answered ? '<div class="b-promptbar" role="alert">' + B.ico(ctx, "terminal", true) + '<span class="b-grow"><b>' + esc(j.agent || "The coding agent") + " wants to:</b> " + esc(j.prompt.text) + "</span>" +
      (ctx.isAndroid ? B.btn("Hold to allow", ctx.hold("job.allow", { id: j.id }, "allow"), { kind: "ink", sm: true, hold: true, icon: "fingerprint" }) : B.btn("Allow", ctx.act("job.allow", { id: j.id }), { kind: "ink", sm: true })) + B.btn("Deny", ctx.act("job.deny", { id: j.id }), { kind: "ghost", sm: true }) + "</div>" : "";
    const steps = '<div class="b-card b-card-pad"><p class="b-kicker">Steps</p><ul class="b-steplist">' + (j.steps || []).map((st, i) => '<li class="' + st.state + '" data-key="cs-' + i + '"><span class="st">' + ctx.icon(st.state === "done" ? "check" : st.state === "current" ? "spinner" : "circle", 15, st.state === "current" ? { cls: "b-spin" } : undefined) + "</span>" + esc(st.text) + "</li>").join("") + "</ul>" +
      (B.plus(ctx) ? '<div style="margin-top:12px;display:flex;gap:10px;align-items:center">' + B.ring(B.jobPct(ctx, j), 44, B.jobTone(j), "Progress") + '<span class="b-small">' + esc(B.jobWord(ctx, j)) + "</span></div>" : B.bar(B.jobPct(ctx, j), B.jobTone(j))) + "</div>";
    let main;
    if (tab === "diff" && j.diff) {
      main = '<div class="b-card b-card-pad"><div class="b-sec-head"><h2 class="b-kicker">Changes on ' + esc(j.diff.branch) + "</h2>" + (j.diff.committed ? B.tag("Saved", "green", "check") : B.btn("Save the changes", ctx.act("job.commit", { id: j.id }), { kind: "ink", sm: true })) + (j.diff.pr ? B.tag("Pull request open", "blue") : B.btn("Open a pull request", ctx.act("job.openPR", { id: j.id }), { kind: "soft", sm: true })) + "</div>" +
        j.diff.files.map((f) => '<div class="b-dfile" data-key="df-' + esc(f.path) + '"><p class="b-mono" style="font-weight:600;margin:12px 0 6px">' + esc(f.path) + ' <span class="b-t-ok">+' + f.adds + '</span> <span class="b-t-red">−' + f.dels + "</span></p>" + (f.lines ? '<pre class="b-code b-diff">' + f.lines.map((l) => '<span class="' + (l.t === "+" ? "add" : l.t === "-" ? "del" : "") + '">' + esc((l.t === " " ? "  " : l.t + " ") + l.s) + "</span>").join("\n") + "</pre>" : "") + "</div>").join("") + "</div>";
    } else {
      main = B.term(lines, live && !offline, true, "code-" + j.id) + (offline ? B.err(ctx, "The laptop went offline. The task picks up where it stopped when it's back.", B.btn("Try again", ctx.act("job.retry", { id: j.id }), { kind: "ink", sm: true })) : "");
    }
    const tools = '<div class="b-qchips" style="margin:10px 0">' + B.chip("Terminal", B.tab("codeTab", "terminal"), tab !== "diff") + (j.diff ? B.chip("Changes", B.tab("codeTab", "diff"), tab === "diff") : "") + '<span class="b-grow"></span>' +
      B.btn("Copy output", ctx.copy(lines.join("\n")), { kind: "ghost", sm: true, icon: "copy" }) + (live ? B.btn("Stop", ctx.act("job.stop", { id: j.id }), { kind: "stop", sm: true, icon: "stop" }) : "") + "</div>";
    const steer = live ? '<form class="b-inline-form" style="margin-top:12px" ' + ctx.act("job.steer", { id: j.id }) + '><label class="b-sr" for="steer-' + esc(j.id) + '">Tell the task something</label><input class="b-input" id="steer-' + esc(j.id) + '" name="text" autocomplete="off" placeholder="Tell it something while it works…">' + B.btn("Send", "", { kind: "ink", sm: true, type: "submit", icon: "arrow-up" }) + "</form>" :
      j.state === "done" ? B.proof(ctx, "Finished: " + (j.result || j.title)) : "";
    return shell(ctx, j.bot, j.title, prompt + '<div class="b-stagegrid"><div>' + tools + main + steer + "</div><aside>" + steps + "</aside></div>");
  }

  // ------------------------------------------------------------------ browser
  function browser(ctx) {
    const br = ctx.state.browser, bot = br.bot;
    if (br.state === "not-running") return shell(ctx, bot, "Browser", B.empty(ctx, "globe", "The browser isn't open", B.botName(ctx, bot) + " opens it when a task needs the web.", B.btn("Open it", ctx.act("browser.go", { url: "google.com" }), { kind: "ink" })));
    const t = br.tabs[br.active] || br.tabs[0];
    const page = t && br.pages[t.url];
    const tabs = '<div class="b-btabs" role="tablist" aria-label="Tabs">' + br.tabs.map((x, i) => '<span class="b-btab' + (i === br.active ? " on" : "") + '" data-key="bt-' + i + '"><button type="button" role="tab" aria-selected="' + (i === br.active) + '" ' + ctx.act("browser.tab", { i }) + '><span class="b-ellip">' + esc(x.title) + "</span></button>" + (br.tabs.length > 1 ? B.ibtn("x", "Close tab " + x.title, ctx.act("browser.closeTab", { i }), "", 13) : "") + "</span>").join("") + B.ibtn("plus", "New tab", ctx.act("browser.newTab"), "", 16) + "</div>";
    const bar = '<form class="b-addr" ' + ctx.act("browser.go") + ">" + B.ibtn("arrow-left", "Back", ctx.act("browser.back"), "", 17) + B.ibtn("arrow-right", "Forward", ctx.act("browser.forward"), "", 17) + B.ibtn("refresh", "Reload", ctx.act("browser.reload"), "", 17) +
      '<label class="b-sr" for="b-url">Address</label><input class="b-input" id="b-url" name="url" autocomplete="off" value="' + esc(t ? t.url : "") + '">' + B.ibtn("camera", "Take a screenshot", ctx.act("browser.screenshot"), "", 17) + "</form>";
    const body = br.state === "loading" ? '<div class="b-bpage b-empty">' + ctx.icon("spinner", 28, { cls: "b-spin" }) + '<p class="b-small">Loading…</p></div>' :
      page ? '<article class="b-bpage"><h2 class="b-serif" style="font-size:30px;line-height:1.1">' + esc(page.title) + '</h2><p style="margin:12px 0 18px">' + esc(page.text) + '</p><div class="b-qchips">' + page.links.map((l) => '<button type="button" class="b-weblink" ' + ctx.act("browser.click", { link: l }) + ">" + esc(l) + "</button>").join("") + "</div></article>" :
        '<div class="b-bpage b-empty">' + ctx.icon("globe", 28) + '<p class="b-small">' + esc(t ? t.url : "") + "</p></div>";
    const snap = ctx.detailed && page ? '<div class="b-card b-card-pad"><p class="b-kicker">Page text the bot sees</p><pre class="b-code" style="white-space:pre-wrap">' + esc(page.title + "\n\n" + page.text + "\n\nLinks: " + page.links.join(", ")) + "</pre></div>" : "";
    return shell(ctx, bot, B.botName(ctx, bot) + "'s browser", '<div class="b-card b-browser2">' + tabs + bar + body + "</div>" + snap);
  }

  // ------------------------------------------------------------------ app
  function app(ctx) {
    const bot = ctx.params.bot || "scout", a = ctx.sel.botApp(bot), name = B.botName(ctx, bot);
    if (!a || a.state === "none" || !a.id) return shell(ctx, bot, name + "'s app", B.empty(ctx, "app-window", name + " hasn't built its app yet", "Bots can make small apps, like a tracker or a dashboard. They run on their own, with no access to Cindro.", B.btn("Ask " + name + " to build one", ctx.act("app.askChange", { bot, text: "Build me a small app for what you do" }), { kind: "ink", icon: "sparkle" })));
    let body;
    if (a.state === "error") body = B.err(ctx, a.error || "The app stopped.", B.btn("Reload", ctx.act("app.reload", { bot }), { kind: "ink", sm: true }) + B.btn("Ask " + name + " to fix it", ctx.act("app.askChange", { bot, text: "The app stopped. Can you fix it?" }), { kind: "soft", sm: true }));
    else if (a.state === "loading") body = '<div class="b-empty">' + ctx.icon("spinner", 28, { cls: "b-spin" }) + '<p class="b-small">Starting the app…</p></div>';
    else {
      const prices = (a.rows || []).map((r) => parseFloat(String(r.price).replace(/[^0-9.]/g, "")) || 0);
      const max = Math.max(1, ...prices);
      const chart = prices.some((p) => p > 0) ? '<div class="b-chart" role="img" aria-label="Prices compared">' + a.rows.map((r, i) => '<div data-key="ch-' + i + '"><span style="height:' + Math.round(100 * prices[i] / max) + '%"></span><small>' + esc(r.price) + "</small></div>").join("") + "</div>" : "";
      body = '<div class="b-apptable"><table><thead><tr><th scope="col">Name</th><th scope="col">Detail</th><th scope="col">Price / status</th><th scope="col">Note</th></tr></thead><tbody>' + (a.rows || []).map((r, i) => '<tr data-key="ar-' + i + '"><td>' + esc(r.name) + "</td><td>" + esc(r.size) + "</td><td>" + esc(r.price) + "</td><td>" + esc(r.note) + "</td></tr>").join("") + "</tbody></table></div>" + chart;
    }
    const ask = '<form class="b-inline-form" style="margin-top:14px" ' + ctx.act("app.askChange", { bot }) + '><label class="b-sr" for="app-ask">Ask for a change</label><input class="b-input" id="app-ask" name="text" placeholder="Ask ' + esc(name) + ' to change something…" autocomplete="off">' + B.btn("Ask", "", { kind: "ink", sm: true, type: "submit" }) + "</form>";
    return shell(ctx, bot, a.name, '<div class="b-card b-card-pad"><div class="b-sec-head"><p class="b-tiny">' + ctx.icon("shield", 13) + " Runs on its own, with no access to Cindro</p>" + B.btn("Reload", ctx.act("app.reload", { bot }), { kind: "ghost", sm: true, icon: "refresh" }) + "</div>" + body + "</div>" + ask);
  }

  // ------------------------------------------------------------------ canvas
  function canvas(ctx) {
    const bot = ctx.params.bot || "cindro";
    const cards = ctx.state.liveCards;
    if (!cards.length) return shell(ctx, bot, "Canvas", B.empty(ctx, "canvas", "No live cards", "When a bot tracks something for you, like a package or a build, its card shows up here."));
    const grid = '<div class="b-canvas">' + cards.map((c) => '<div class="b-card b-live b-in" data-key="cv-' + esc(c.id) + '">' + '<span class="b-tiny">' + esc(c.title) + " · " + esc(B.botName(ctx, c.bot)) + '</span><span class="b-live-v">' + esc(c.value) + '</span><span class="b-small">' + esc(c.sub || "") + '</span><span class="b-tiny">Updated ' + esc(ctx.fmt.ago(c.updatedAt || ctx.now)) + "</span>" +
      '<div class="b-acts" style="margin-top:8px">' + (c.onHome ? B.tag("On Home", "green", "check") : B.btn("Save to Home", ctx.act("liveCard.save", { id: c.id }), { kind: "soft", sm: true, icon: "pin" })) + (ctx.isWindows ? B.btn("Pop out", ctx.act("liveCard.popout", { id: c.id }), { kind: "ghost", sm: true, icon: "pop-out" }) : "") + B.ibtn("trash", "Remove " + c.title, ctx.act("liveCard.remove", { id: c.id }), "", 16) + "</div></div>").join("") + "</div>";
    return shell(ctx, bot, "Live cards", grid, B.btn("Clear all", ctx.act("canvas.clear"), { kind: "ghost", sm: true }));
  }

  // ------------------------------------------------------------------ replay
  function replay(ctx) {
    const r = ctx.state.replay, n = r.steps.length, pos = Math.round(r.pos);
    const atEnd = pos >= n - 1;
    const ticks = '<div class="b-scrub" role="group" aria-label="Scrub through the replay">' + r.steps.map((st, i) => '<button type="button" class="' + (i <= pos ? "on" : "") + (i === pos ? " cur" : "") + '" aria-label="Go to ' + esc(st.at + ": " + st.text) + '" ' + ctx.act("replay.seek", { pos: i }) + "></button>").join("") + "</div>";
    const ctrls = '<div class="b-replayctl">' + B.ibtn("skip-back", "First", ctx.act("replay.seek", { pos: 0 })) + B.ibtn("chevron-left", "Step back", ctx.act("replay.step", { dir: "back" })) +
      (r.playing ? '<button type="button" class="b-ibtn b-ibtn-ink b-big" aria-label="Pause" ' + ctx.act("replay.pause") + ">" + ctx.icon("pause", 22) + "</button>" : '<button type="button" class="b-ibtn b-ibtn-ink b-big" aria-label="Play" ' + ctx.act("replay.play") + ">" + ctx.icon("play", 22) + "</button>") +
      B.ibtn("chevron-right", "Step", ctx.act("replay.step", { dir: "fwd" })) + B.ibtn("skip-forward", "Last", ctx.act("replay.end")) + '<span class="b-grow"></span>' +
      B.seg([[0.5, "0.5×"], [1, "1×"], [2, "2×"], [4, "4×"]], r.speed, (v) => ctx.act("replay.speed", { x: v }), "Speed") + "</div>";
    // Every step is listed; the ones still ahead of the play head are faded, so you can see what is coming and jump to it.
    const shown = r.steps.map((st, i) => (i === pos + 1 ? '<p class="b-kicker b-rahead" data-key="rs-ahead">Still to come</p>' : "") + '<div class="b-rstep' + (i === pos ? " cur" : i > pos ? " ahead" : "") + '" data-key="rs-' + i + '"><time>' + esc(st.at) + '</time><p class="' + (i === 0 ? "b-said" : "b-small") + '">' + esc(st.text) + "</p></div>").join("");
    const state = r.playing ? "Playing" : atEnd ? "At the end" : "Paused";
    return shell(ctx, r.bot, r.title, '<div class="b-card b-card-pad"><p class="b-kicker">' + esc(state) + " · step " + (pos + 1) + " of " + n + "</p>" + ticks + ctrls + "</div>" + '<div class="b-replay" data-autoscroll="replay">' + shown + (atEnd ? B.proof(ctx, "That's how it went. " + r.steps[n - 1].text + ".") : "") + "</div>");
  }

  Sim.extendLook("b", { screens: { "stage-computer": computer, "stage-code": code, "stage-browser": browser, "stage-app": app, "stage-canvas": canvas, "stage-replay": replay } });
})();
