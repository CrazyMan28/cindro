// Look C · Studio: the Stage. One big tile per surface (Computer, App, Code, Browser, Canvas,
// Replay) under a segmented tab strip, with the bot's colour as the stage light.
(function () {
  "use strict";
  const Sim = window.Sim, C = Sim.C, esc = Sim.esc, I = C.I;
  const TAB = { "stage-computer": ["Computer", "desktop"], "stage-app": ["App", "app-window"], "stage-code": ["Code", "terminal"], "stage-browser": ["Browser", "globe"], "stage-canvas": ["Canvas", "canvas"], "stage-replay": ["Replay", "replay"] };

  function frame(ctx, bot, title, right, body, opts) {
    opts = opts || {};
    const b = ctx.sel.bot(bot) || ctx.sel.bot("cindro");
    const tabs = '<nav class="cs-stabs" aria-label="Stage">' + ctx.stageTabs.map((id) => '<a href="#' + id + '" class="cs-stab' + (id === ctx.screen ? " on" : "") + '"' + (id === ctx.screen ? ' aria-current="page"' : "") + " " + ctx.go(id, { bot }) + ">" + I(TAB[id][1], 16) + "<span>" + TAB[id][0] + "</span></a>").join("") + "</nav>";
    const head = '<header class="cs-stagehead" ' + C.toneAttr(b) + ">" + C.backAct(ctx, "Close the stage") + '<span class="cs-bob">' + C.face(ctx, b, ctx.isAndroid ? 40 : 48) + '</span><div class="cs-stagehead-t"><span class="cs-kicker">' + esc(b.name) + " · Stage</span><h1>" + esc(title) + "</h1></div>" + (right ? '<div class="cs-stagehead-a">' + right + "</div>" : "") + "</header>";
    return '<div class="cs-stage" ' + C.feat(ctx) + ' style="' + C.botTone(b).style + '"><div class="cs-stage-light" aria-hidden="true"></div>' + head + tabs + '<div class="cs-stage-body' + (opts.cls ? " " + opts.cls : "") + '">' + body + "</div></div>";
  }
  C.stageFrame = frame;

  // ------------------------------------------------------------------ Computer
  function computer(ctx) {
    const s = ctx.state, cp = s.computer, bot = ctx.params.bot || cp.bot, b = ctx.sel.bot(bot);
    const you = cp.driver === "you", droid = ctx.isAndroid;
    if (droid && !C.view(ctx, "cWatchOk")) {
      return frame(ctx, bot, b.name + "'s computer", "", '<div class="cs-gate">' + C.tile('<span class="cs-gate-ic">' + I("fingerprint", 46) + '</span><h2>Watch ' + esc(b.name) + "'s desktop</h2><p class=\"cs-muted\">Touch the sensor to see what it sees. Nothing on your phone is shared.</p>" +
        '<div class="cs-acts cs-center">' + C.btn("Use fingerprint", ctx.act("ui.tab", { key: "cWatchOk", value: true }), { kind: "white", lg: true, icon: "fingerprint" }) + "</div>", { key: "gate", cls: "cs-gate-t" }) + "</div>");
    }
    const usedPct = cp.budgetUsed / Math.max(1, cp.budget);
    const right = (you ? C.btn("Give control back", ctx.act("stage.giveBack"), { kind: "amber", sm: true, icon: "hand" }) : C.btn("Take the controls", ctx.act("stage.takeControl"), { kind: "white", sm: true, icon: "cursor" }));
    const strip = '<div class="cs-cstrip2"><span class="cs-execlabel">' + I(you ? "hand" : "desktop", 14) + (you ? "You're driving · " + esc(b.name) + " is waiting" : esc(b.name) + " is using its own desktop") + "</span>" +
      (cp.state === "no-frames" ? C.tag("Re-watching…", "amber", "spinner") : cp.state === "paused" || ctx.state.stop.active ? C.tag("Paused", "amber", "pause") : C.tag("Live", "live", "dot")) + (ctx.detailed ? C.tag(cp.fps + " fps · " + cp.width + " px", "") : "") + "</div>";
    const screen = '<div class="cs-bigdesk' + (you ? " cs-driving" : "") + '">' + C.desk(ctx, { big: true, state: ctx.state.stop.active ? "no-frames" : cp.state }) +
      (you ? '<button type="button" class="cs-deskhit" aria-label="Click on the desktop" ' + ctx.act("stage.click", { x: 30 + (cp.clicks * 17) % 50, y: 30 + (cp.clicks * 11) % 40 }) + "></button>" : "") + "</div>";
    const apps = C.tile(C.h5("Open an app on it") + '<div class="cs-acts">' + cp.apps.map((a) => C.chip(a, ctx.act("stage.openApp", { app: a }), null, { icon: "app-window" })).join("") + "</div>", { key: "capps" });
    const budget = C.tile(C.h5("Screen time today") + '<div class="cs-budget"><b>' + esc(Math.max(0, Math.ceil(cp.budget - cp.budgetUsed))) + " min left</b>" + C.bar(usedPct, usedPct > 0.8 ? "amber" : "") + "</div>" +
      C.seg([["15", "15 min"], ["30", "30 min"], ["60", "1 hour"], ["120", "2 hours"]], String(cp.budget), (v) => ctx.act("stage.budget", { minutes: +v }), "Daily screen time", "cs-seg-sm"), { key: "cbud" });
    const others = C.tile(C.h5("Other computers") + '<div class="cs-thumbs">' + ctx.sel.bots().filter((x) => ["pilot", "scout", "forge"].includes(x.id)).map((x) => '<button type="button" class="cs-thumbb' + (x.id === cp.bot ? " on" : "") + '" aria-pressed="' + (x.id === cp.bot) + '" ' + ctx.act("stage.switchBot", { bot: x.id }) + ">" + C.face(ctx, x, 30) + "<span>" + esc(x.name) + "</span></button>").join("") + "</div>", { key: "coth" });
    return frame(ctx, bot, b.name + "'s computer", right, strip + '<div class="cs-stagegrid"><div class="cs-stagemain">' + screen + (droid ? '<p class="cs-hint">' + I("info", 14) + " Pinch to zoom. Tap to click while you're driving.</p>" : '<p class="cs-hint">' + I("info", 14) + " Esc closes. Your own screen is never touched.</p>") + "</div><aside class=\"cs-stagerail\">" + apps + budget + others + "</aside></div>");
  }

  // ------------------------------------------------------------------ App
  function app(ctx) {
    const bot = ctx.params.bot || "scout", b = ctx.sel.bot(bot), a = ctx.sel.botApp(bot);
    if (a.state === "none") return frame(ctx, bot, "Its app", "", C.tile(C.empty("app-window", b.name + " hasn't built its app yet", "Bots can build a small app for their work: a tracker, a board, a checklist.", C.btn("Ask " + b.name + " to build one", ctx.act("app.askChange", { bot, text: "Can you build yourself a small app for this?" }), { kind: "white", icon: "wand" })), { key: "noapp" }));
    const right = C.ibtn("refresh", "Reload the app", ctx.act("app.reload", { bot }), "cs-hib") + C.btn("Ask for a change", ctx.act("app.askChange", { bot, text: "Add a column for the stand" }), { kind: "white", sm: true, icon: "wand" });
    let inner;
    if (a.state === "loading") inner = '<div class="cs-appload">' + I("spinner", 28) + "Loading " + esc(a.name) + "…</div>";
    else if (a.state === "error") inner = '<div class="cs-apperr">' + I("alert", 28) + "<b>The app stopped</b><p>" + esc(a.error || "") + "</p>" + C.btn("Reload", ctx.act("app.reload", { bot }), { kind: "white", sm: true }) + "</div>";
    else {
      const max = Math.max(...a.rows.map((r) => parseInt(String(r.price).replace(/\D/g, ""), 10) || 0));
      inner = '<div class="cs-appdoc"><h2>' + esc(a.name) + "</h2>" + '<table class="cs-table"><thead><tr><th scope="col">Name</th><th scope="col">' + (bot === "scout" ? "Size" : "Repo") + '</th><th scope="col">' + (bot === "scout" ? "Price" : "State") + '</th><th scope="col">Note</th></tr></thead><tbody>' + a.rows.map((r) => "<tr><td>" + esc(r.name) + "</td><td>" + esc(r.size) + "</td><td>" + esc(r.price) + "</td><td>" + esc(r.note) + "</td></tr>").join("") + "</tbody></table>" +
        (max ? '<div class="cs-chart" role="img" aria-label="Price chart">' + a.rows.map((r) => { const v = parseInt(String(r.price).replace(/\D/g, ""), 10) || 0; return '<div><i style="height:' + Math.round((v / max) * 100) + '%"></i><span>' + esc(r.price) + "</span></div>"; }).join("") + "</div>" : "") + "</div>";
    }
    return frame(ctx, bot, a.name || "App", right, '<div class="cs-appframe">' + '<div class="cs-appbarx">' + I("shield-check", 14) + "Runs on its own, no access to Cindro</div>" + inner + "</div>");
  }

  // ------------------------------------------------------------------ Code
  function code(ctx) {
    const s = ctx.state, bot = ctx.params.bot || "forge";
    const j = ctx.sel.job(ctx.params.job) || s.jobs.find((x) => x.bot === bot && x.kind === "coding") || s.jobs.find((x) => x.kind === "coding");
    if (!j) return frame(ctx, bot, "Code", "", C.tile(C.empty("terminal", "No coding task", "Nothing is running in a terminal right now.", ""), { key: "nocode" }));
    const view = C.view(ctx, "cCodeTab", "output");
    const live = ["running", "needs-ok", "starting"].includes(j.state);
    const right = '<button type="button" class="cs-btn cs-btn-dark cs-btn-sm" ' + ctx.copy((j.log || j.tail || []).join("\n")) + ">" + I("copy", 15) + "Copy output</button>" + (live ? C.btn("Stop", ctx.act("job.stop", { id: j.id }), { kind: "stop", sm: true, icon: "stop" }) : "");
    const state = j.state === "laptop-offline" ? C.tag("Laptop offline · waiting", "amber", "wifi-off") : j.state === "needs-ok" ? C.tag("Waiting for your OK", "amber") : j.state === "done" ? C.tag("Finished", "ok", "check") : j.state === "failed" ? C.tag("Didn't finish", "red") : C.tag("Live", "live", "dot");
    const prompt = j.prompt && !j.prompt.answered && j.state === "needs-ok" ? '<div class="cs-cprompt">' + I("alert", 18) + "<span><b>" + esc(j.agent) + " wants to: " + esc(j.prompt.text) + "</b>" + (j.prompt.files ? '<span class="cs-mono">' + esc(j.prompt.files.join("  ")) + "</span>" : "") + "</span>" + C.btn("Allow", ctx.act("job.allow", { id: j.id }), { kind: "amber", sm: true }) + C.btn("Deny", ctx.act("job.deny", { id: j.id }), { kind: "dark", sm: true }) + "</div>" : "";
    const lines = (j.log || j.tail || []);
    const term = view === "diff" ? (j.diff ? C.diffCard(ctx, j) : C.tile(C.empty("git-branch", "No changes yet", "The diff shows here once files change."), { key: "nodiff" }))
      : '<div class="cs-bigterm" data-autoscroll="term-' + esc(j.id) + '" role="log" aria-label="Terminal output">' + lines.map((l, i) => '<div class="' + (/^PASS|✓|passed|^Done/.test(l) ? "ok" : /^FAIL|error|failed/i.test(l) ? "bad" : /^\$/.test(l) ? "cmd" : "") + '" data-key="tl-' + i + '">' + esc(l) + "</div>").join("") + (live ? '<div class="cs-caret" aria-hidden="true"></div>' : "") + "</div>";
    const steer = '<form class="cs-steer" ' + ctx.act("job.steer", { id: j.id }) + '><label class="cs-sr" for="cs-steer">Message the task</label><input id="cs-steer" class="cs-in" name="text" placeholder="Tell ' + esc(j.agent || "it") + ' something while it works…"' + (live ? "" : " disabled") + ">" + C.btn("Send", "", { kind: "white", sm: true, type: "submit", icon: "send", disabled: !live }) + "</form>";
    const steps = C.tile(C.h5("Steps") + '<ol class="cs-jsteps">' + (j.steps || []).map((x, i) => '<li class="cs-st-' + esc(x.state) + '" data-key="cs-' + i + '">' + I(x.state === "done" ? "check" : x.state === "current" ? "dot" : "circle", 13) + "<span>" + esc(x.text) + "</span></li>").join("") + "</ol>" +
      C.kv([["Agent", esc(j.agent || "")], ["Where", esc((j.device || "") + (j.window ? " · " + j.window : ""))], ["Repo", esc(j.repo || "")], ["Running", esc(ctx.fmt.dur(ctx.sel.jobSeconds(j)))]]), { key: "csteps", bot: ctx.sel.bot(j.bot) });
    return frame(ctx, j.bot, j.title, right, '<div class="cs-cstrip2">' + state + C.seg([["output", "Output", "terminal"], ["diff", "Changes", "git-branch"]], view, (v) => ctx.act("ui.tab", { key: "cCodeTab", value: v }), "Show", "cs-seg-sm") + "</div>" + prompt +
      '<div class="cs-stagegrid"><div class="cs-stagemain">' + term + steer + '</div><aside class="cs-stagerail">' + steps + "</aside></div>");
  }

  // ------------------------------------------------------------------ Browser
  function browser(ctx) {
    const br = ctx.state.browser, bot = ctx.params.bot || br.bot, t = br.tabs[br.active] || br.tabs[0];
    if (br.state === "idle" || br.state === "not-running") return frame(ctx, bot, "Browser", "", C.tile(C.empty("globe", "The browser isn't running", "It starts when a bot needs to read the web.", C.btn("Start it", ctx.act("browser.newTab"), { kind: "white" })), { key: "nobr" }));
    const page = br.pages[t.url] || { title: t.title, text: "", links: [] };
    const tabs = '<div class="cs-btabs">' + br.tabs.map((x, i) => '<span class="cs-btab' + (i === br.active ? " on" : "") + '" data-key="bt-' + i + '"><button type="button" ' + ctx.act("browser.tab", { i }) + ">" + I("globe", 13) + "<span>" + esc(x.title) + "</span></button>" + (br.tabs.length > 1 ? '<button type="button" aria-label="Close tab" ' + ctx.act("browser.closeTab", { i }) + ">" + I("x", 13) + "</button>" : "") + "</span>").join("") + C.ibtn("plus", "New tab", ctx.act("browser.newTab"), "cs-ib-sm") + "</div>";
    const bar = '<form class="cs-urlbar" ' + ctx.act("browser.go") + ">" + C.ibtn("arrow-left", "Back", ctx.act("browser.back"), "cs-ib-sm") + C.ibtn("arrow-right", "Forward", ctx.act("browser.forward"), "cs-ib-sm") + C.ibtn(br.state === "loading" ? "spinner" : "refresh", "Reload", ctx.act("browser.reload"), "cs-ib-sm") +
      '<label class="cs-sr" for="cs-url">Address</label><input id="cs-url" name="url" class="cs-in" value="' + esc(t.url) + '" data-keep autocomplete="off">' + C.ibtn("camera", "Take a screenshot", ctx.act("browser.screenshot"), "cs-ib-sm") + "</form>";
    const shot = '<div class="cs-webpage' + (br.state === "loading" ? " cs-loading" : "") + '"><div class="cs-wp-hero"><span class="cs-wp-logo">' + esc(t.url.split("/")[0]) + "</span><h2>" + esc(page.title) + "</h2></div><p>" + esc(page.text) + "</p>" +
      '<div class="cs-wp-links">' + (page.links || []).map((l) => '<button type="button" class="cs-wp-link" ' + ctx.act("browser.click", { link: l }) + ">" + esc(l) + "</button>").join("") + "</div>" + '<div class="cs-wp-img" aria-hidden="true"><i></i><i></i><i></i></div></div>';
    const snap = ctx.detailed ? C.tile(C.h5("Page text it read") + C.code(page.text), { key: "snap" }) : "";
    return frame(ctx, bot, "Browser", C.tag(br.state === "loading" ? "Loading…" : "Live", br.state === "loading" ? "amber" : "live", "dot"), '<div class="cs-browser">' + tabs + bar + shot + "</div>" + snap);
  }

  // ------------------------------------------------------------------ Canvas
  function canvas(ctx) {
    const bot = ctx.params.bot || "cindro", cards = ctx.state.liveCards;
    const ic = { package: "package", ci: "git-branch", weather: "snow", todo: "list" };
    const right = cards.some((c) => !c.onHome) ? C.btn("Clear all", ctx.act("canvas.clear"), { kind: "glass", sm: true }) : "";
    if (!cards.length) return frame(ctx, bot, "Canvas", "", C.tile(C.empty("canvas", "No live cards", "Bots put live things here: a delivery, the weather, a build."), { key: "nocv" }));
    return frame(ctx, bot, "Canvas", right, '<div class="cs-cvgrid">' + cards.map((c, i) => { const b = ctx.sel.bot(c.bot);
      return C.tile('<div class="cs-lc-h">' + I(ic[c.kind] || "pulse", 18) + "<span>" + esc(c.title) + '</span></div><p class="cs-lc-v">' + esc(c.value) + '</p><p class="cs-lc-s">' + esc(c.sub || "") + "</p>" + '<p class="cs-small">' + esc(b ? b.name : "") + " · updated " + esc(ctx.fmt.ago(c.updatedAt)) + "</p>" +
        '<div class="cs-acts">' + (c.onHome ? C.tag("On Home", "", "home") + C.btn("Remove", ctx.act("liveCard.remove", { id: c.id }), { kind: "glass", sm: true }) : C.btn("Save to Home", ctx.act("liveCard.save", { id: c.id }), { kind: "solid", sm: true, icon: "home" })) + (ctx.isWindows ? C.btn("Pop out", ctx.act("liveCard.popout", { id: c.id }), { kind: "glass", sm: true, icon: "pop-out" }) : "") + "</div>",
      { bot: b, key: "cv-" + c.id, style: "--d:" + i, attrs: ctx.feature("P.live-cards") }); }).join("") + "</div>");
  }

  // ------------------------------------------------------------------ Replay
  function replay(ctx) {
    const r = ctx.state.replay, pos = Math.round(r.pos), last = r.steps.length - 1, atEnd = pos >= last && !r.playing;
    const ticks = '<div class="cs-scrub"><div class="cs-scrub-track"><i style="width:' + (last ? (r.pos / last) * 100 : 0) + '%"></i></div>' + r.steps.map((x, i) => '<button type="button" class="cs-tick' + (i <= pos ? " on" : "") + '" style="left:' + (last ? (i / last) * 100 : 0) + '%" aria-label="Jump to ' + esc(x.at) + ": " + esc(x.text) + '" ' + ctx.act("replay.seek", { pos: i }) + "></button>").join("") + "</div>";
    const ctl = '<div class="cs-rctl">' + C.ibtn("skip-back", "First", ctx.act("replay.seek", { pos: 0 }), "") + C.ibtn("chevron-left", "Step back", ctx.act("replay.step", { dir: "back" }), "") +
      '<button type="button" class="cs-rplay" aria-label="' + (r.playing ? "Pause" : "Play") + '" ' + ctx.act(r.playing ? "replay.pause" : "replay.play") + ">" + I(r.playing ? "pause" : "play", 26) + "</button>" +
      C.ibtn("chevron-right", "Step forward", ctx.act("replay.step", { dir: "fwd" }), "") + C.ibtn("skip-forward", "Last", ctx.act("replay.end"), "") +
      C.seg([["0.5", "0.5×"], ["1", "1×"], ["2", "2×"], ["4", "4×"]], String(r.speed), (v) => ctx.act("replay.speed", { x: +v }), "Speed", "cs-seg-sm") + "</div>";
    const cur = r.steps[pos] || r.steps[0];
    const list = '<ol class="cs-rlist">' + r.steps.map((x, i) => '<li class="' + (i === pos ? "on" : i < pos ? "past" : "") + '" data-key="rs-' + i + '"><button type="button" ' + ctx.act("replay.seek", { pos: i }) + "><b>" + esc(x.at) + "</b><span>" + esc(x.text) + "</span></button></li>").join("") + "</ol>";
    return frame(ctx, r.bot, r.title, atEnd ? C.tag("At the end", "ok", "check") : r.playing ? C.tag("Playing", "live", "play") : C.tag("Paused", "", "pause"),
      '<div class="cs-stagegrid"><div class="cs-stagemain">' + C.tile('<span class="cs-kicker">' + esc(cur.at) + '</span><p class="cs-rnow" data-key="rnow-' + pos + '">' + esc(cur.text) + "</p>" + ticks + ctl, { bot: ctx.sel.bot(r.bot), key: "rmain", cls: "cs-rtile" }) +
      '<p class="cs-hint">' + I("info", 14) + " Cards replay exactly as they looked. Nothing runs again.</p></div><aside class=\"cs-stagerail\">" + C.tile(C.h5("Every step") + list, { key: "rlist" }) + "</aside></div>");
  }

  Sim.extendLook("c", { screens: { "stage-computer": computer, "stage-app": app, "stage-code": code, "stage-browser": browser, "stage-canvas": canvas, "stage-replay": replay } });
})();
