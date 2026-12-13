// Look A · Orbit: the stage (computer, app, code, browser, canvas, replay), calls, red alert,
// texts and voice. Work opens as a full-screen glass layer that zooms out of what you touched.
(function () {
  "use strict";
  const Sim = window.Sim, AO = Sim.AO, h = Sim.h, raw = Sim.raw, esc = Sim.esc, fmt = Sim.fmt, I = AO.I;
  const TAB = { "stage-computer": ["Computer", "desktop", "pilot"], "stage-app": ["App", "app-window", "scout"], "stage-code": ["Code", "terminal", "forge"], "stage-browser": ["Browser", "globe", "scout"], "stage-canvas": ["Canvas", "canvas", "cindro"], "stage-replay": ["Replay", "replay", "forge"] };

  function stage(ctx, o) {
    const b = ctx.sel.bot(ctx.params.bot || TAB[ctx.screen][2]) || ctx.sel.bot("cindro");
    const tabs = AO.tabs(ctx, (ctx.stageTabs || Object.keys(TAB)).map((id) => ({ go: id, params: { bot: id === "stage-replay" ? "forge" : id === "stage-code" ? "forge" : b.id }, label: TAB[id][0], icon: TAB[id][1], on: ctx.screen === id })));
    return AO.layer(ctx, { title: o.title, sub: o.sub, face: AO.faceRing(ctx, b, 40), actions: h`${o.actions || ""}${AO.ibtn("x", "Close", ctx.act("nav.back"))}`, tabs, body: o.body, foot: o.foot, full: true, cls: "ao-stage" });
  }

  // ------------------------------------------------------------------ computer
  function computer(ctx) {
    const c = ctx.state.computer, b = ctx.sel.bot(ctx.params.bot || c.bot) || ctx.sel.bot("pilot"), phone = ctx.isAndroid || ctx.compact;
    const you = c.driver === "you", left = Math.max(0, Math.ceil(c.budget - c.budgetUsed)), used = Math.min(c.budget, Math.floor(c.budgetUsed));
    const others = ctx.sel.bots().filter((x) => x.id !== b.id && ["scout", "forge"].includes(x.id));
    const view = AO.screenView(ctx, { style: "aspect-ratio:16/10" + (you ? ";outline:2px solid #f5b84a;outline-offset:3px" : "") });
    const controls = h`<div class="ao-btns">${you ? AO.btn("Give control back", ctx.act("stage.giveBack"), "primary", "hand") : AO.btn("Take the controls", ctx.act("stage.takeControl"), "primary", phone ? "fingerprint" : "hand")}
      ${AO.menu(ctx, "openapp" + c.windows.length + (c.windows[c.windows.length - 1] || {}).title, "Open an app on it", "Open an app", c.apps.map((a) => ({ label: a, act: "stage.openApp", arg: { app: a } })), "app-window")}</div>`;
    const side = h`<div class="ao-stack">${AO.card("Screen time today", h`<p class="ao-h2" style="margin:0">${left} min left</p>${AO.bar(c.budgetUsed / c.budget, left < 5 ? "amber" : "")}<p class="ao-small" style="margin-top:8px">${used} of ${c.budget} minutes used</p><div class="ao-btns" style="margin-top:10px">${[15, 30, 60].map((m) => AO.chip(m + " min", ctx.act("stage.budget", { minutes: m }), c.budget === m))}</div>`, { icon: "hourglass" })}
      ${AO.card("Other computers", h`<div class="ao-thumbrow">${others.map((o) => raw('<button type="button" class="ao-thumb" ' + ctx.act("stage.switchBot", { bot: o.id }) + " " + ctx.go("stage-computer", { bot: o.id }) + ' aria-label="' + esc("Watch " + o.name + "'s computer") + '"><span class="scr"></span>' + ctx.faceFor(o, 20, { label: "" }) + "<span>" + esc(o.name) + "</span></button>"))}</div>`, { icon: "grid" })}
      ${ctx.detailed ? AO.card("Details", h`<div class="ao-kv"><span>Frames</span><b>${c.fps} per second</b><span>Clicks</span><b>${c.clicks}</b><span>Where</span><b>${c.realScreen ? "Your real screen" : b.name + "'s own desktop"}</b></div>`, { icon: "info" }) : ""}</div>`;
    const st = c.state === "stopped" ? "Paused" : c.state === "no-frames" ? "Lost the picture · watching again" : you ? "You're driving · " + b.name + " is waiting" : b.name + " is using its own desktop";
    const body = phone ? h`<div class="ao-stack">${view}<p class="ao-small">${I("hand", 12)} Tap the screen to click. Pinch to zoom.</p>${controls}${side}</div>` : h`<div class="ao-split"><div class="ao-stack">${view}${controls}</div>${side}</div>`;
    return stage(ctx, { title: st, sub: c.realScreen ? "On your real screen · Esc stops it" : "Only " + b.name + "'s desktop: it can't see yours", body: h`<div ${ctx.feature("P.bot-computer")}>${raw('<div style="display:contents" role="group" aria-label="Click on the screen">')}${body}${raw("</div>")}</div>` });
  }

  // ------------------------------------------------------------------ app
  function app(ctx) {
    const b = ctx.sel.bot(ctx.params.bot || "scout") || ctx.sel.bot("scout"), a = ctx.sel.botApp(b.id);
    let body;
    if (!a || a.state === "none") body = AO.empty("app-window", b.name + " hasn't built its app yet", "Bots can build small apps for you: a tracker, a board, a checklist.", AO.btn("Ask " + b.name + " to build one", ctx.act("app.askChange", { bot: b.id, text: "Build me a small app for what you do" }), "primary", "wand"));
    else if (a.state === "error") body = h`${AO.note(a.error || "The app stopped.", "red", "alert")}<div class="ao-btns" style="margin-top:12px">${AO.btn("Reload", ctx.act("app.reload", { bot: b.id }), "primary", "refresh")}${AO.btn("Ask " + b.name + " to fix it", ctx.act("app.askChange", { bot: b.id, text: "The app stopped, can you fix it?" }), "ghost")}</div>`;
    else if (a.state === "loading") body = h`<div class="ao-stack">${[1, 2, 3, 4].map(() => h`<div class="ao-shimmer" style="height:44px;border-radius:14px"></div>`)}</div>`;
    else {
      const max = Math.max(...a.rows.map((r) => parseInt(String(r.price).replace(/\D/g, ""), 10) || 0));
      body = h`<div class="ao-card ao-glass" style="padding:0;overflow:hidden"><table class="ao-table"><thead><tr><th>Name</th><th>${b.id === "forge" ? "Repo" : "Size"}</th><th>${b.id === "forge" ? "Status" : "Price"}</th><th>Note</th></tr></thead><tbody>${a.rows.map((r) => h`<tr><td><strong>${r.name}</strong></td><td>${r.size}</td><td>${r.price}</td><td><span class="ao-tag">${r.note}</span></td></tr>`)}</tbody></table></div>
        ${max ? h`<div class="ao-card ao-glass" style="margin-top:14px"><p class="ao-cap">Price</p><div class="ao-hbars">${a.rows.map((r) => { const v = parseInt(String(r.price).replace(/\D/g, ""), 10) || 0; return h`<div><span>${r.name}</span><i style="${"width:" + Math.round((v / max) * 100) + "%"}"></i><b>${r.price}</b></div>`; })}</div></div>` : ""}
        <form class="ao-inline-form" style="margin-top:14px" ${ctx.act("app.askChange", { bot: b.id })}><label class="ao-sr" for="ao-appask">Ask for a change</label><input class="ao-input" id="ao-appask" name="text" placeholder="${"Ask " + b.name + " to change the app"}" autocomplete="off"><button type="submit" class="ao-btn ao-btn-primary">Ask</button></form>`;
    }
    return stage(ctx, { title: a && a.name ? a.name : b.name + "'s app", sub: h`${I("shield", 12)} Runs on its own. It can't reach Cindro, your files or accounts.`, actions: a && a.state !== "none" ? AO.ibtn("refresh", "Reload the app", ctx.act("app.reload", { bot: b.id })) : "", body: h`<div ${ctx.feature("P.bot-apps")}>${body}</div>` });
  }

  // ------------------------------------------------------------------ code (live terminal)
  function code(ctx) {
    const j = ctx.sel.job(ctx.params.job) || ctx.sel.job("j-build"), b = ctx.sel.bot(j.bot), phone = ctx.isAndroid || ctx.compact;
    const live = ["running", "needs-ok", "starting"].includes(j.state);
    const log = (j.log || []).concat(j.state === "done" ? ["Finished: " + (j.result || "done")] : []);
    const term = h`<div class="ao-term" style="min-height:${phone ? 260 : 380}px;max-height:${phone ? 380 : 520}px;overflow:auto" data-autoscroll="${"term-" + j.id}" role="log" aria-label="Live output">${log.map((l) => h`<div class="${/^\$/.test(l) ? "cmd" : /^FAIL|error/i.test(l) ? "bad" : /^PASS|Finished/.test(l) ? "ok" : /^You:/.test(l) ? "you" : ""}">${l}</div>`)}${live ? raw('<span class="ao-cursor"></span>') : ""}</div>`;
    const prompt = j.prompt && !j.prompt.answered ? h`<div class="ao-note amber">${I("shield", 16)}<span class="ao-grow">${j.agent} wants to: <b>${j.prompt.text}</b></span>${AO.btn("Allow", ctx.act("job.allow", { id: j.id }), "primary", null, "ao-btn-sm")}${AO.btn("Deny", ctx.act("job.deny", { id: j.id }), "ghost", null, "ao-btn-sm")}</div>` : "";
    const steer = live ? h`<form class="ao-inline-form" ${ctx.act("job.steer", { id: j.id })}><label class="ao-sr" for="ao-steer">Message the task</label><input class="ao-input" id="ao-steer" name="text" placeholder="Tell ${j.agent} something while it works" autocomplete="off"><button type="submit" class="ao-btn ao-btn-primary">${I("send", 14)}Send</button></form>` : "";
    const tabsView = ctx.state.ui.view.codeTab || "output";
    const switcher = h`<div class="ao-seg" role="group" aria-label="View">${[["output", "Output"], ["diff", "Changes"]].map((x) => raw('<button type="button" aria-pressed="' + (tabsView === x[0]) + '" ' + ctx.act("ui.tab", { key: "codeTab", value: x[0] }) + ">" + x[1] + "</button>"))}</div>`;
    const diff = j.diff ? h`<div class="ao-diff">${j.diff.files.map((f) => h`<div class="f">${f.path} <span class="ao-green">+${f.adds}</span> <span class="ao-red">−${f.dels}</span></div><pre>${f.lines.map((l) => raw('<span class="' + (l.t === "+" ? "a" : l.t === "-" ? "d" : "") + '">' + esc(l.t + " " + l.s) + "</span>\n"))}</pre>`)}</div><div class="ao-btns" style="margin-top:10px">${j.diff.committed ? AO.tag("Committed", "green") : AO.btn("Commit", ctx.act("job.commit", { id: j.id }), "", "check")}${j.diff.pr ? AO.tag("Pull request " + j.diff.pr, "blue") : AO.btn("Open pull request", ctx.act("job.openPR", { id: j.id }), "primary", "pull-request")}</div>` : AO.empty("git-branch", "No changes yet", "");
    const main = h`<div class="ao-stack">${j.state === "laptop-offline" ? AO.note(j.device + " is offline. Waiting for it to come back.", "amber", "wifi-off") : ""}${prompt}<div style="display:flex;gap:10px;align-items:center">${switcher}<span class="ao-grow"></span>${raw('<button type="button" class="ao-btn ao-btn-quiet ao-btn-sm" ' + ctx.copy(log.join("\n")) + ">" + I("copy", 14) + "<span>Copy output</span></button>")}</div>${tabsView === "diff" ? diff : term}${steer}</div>`;
    const side = h`<div class="ao-stack">${AO.card("Steps", AO.steps(ctx, j), { icon: "list" })}${j.helpers && j.helpers.length ? AO.card("Helpers", h`<div class="ao-list">${j.helpers.map((x) => AO.row({ icon: "git-branch", title: x.name, sub: x.state === "done" ? x.result : x.step }))}</div>`, { icon: "users" }) : ""}</div>`;
    const sub = (live ? "Live · " : j.state === "done" ? "Finished · " : "") + j.agent + " · " + j.repo + " · " + j.device + " · " + fmt.dur(ctx.sel.jobSeconds(j));
    return stage(ctx, { title: j.title, sub, actions: live ? AO.btn("Stop", ctx.act("job.stop", { id: j.id }), "danger", "stop", "ao-btn-sm") : "", body: h`<div ${ctx.feature("P.coding-workers")}>${phone ? h`<div class="ao-stack">${main}${side}</div>` : h`<div class="ao-split">${main}${side}</div>`}</div>` });
  }

  // ------------------------------------------------------------------ browser
  function browser(ctx) {
    const br = ctx.state.browser, b = ctx.sel.bot(br.bot) || ctx.sel.bot("scout"), t = br.tabs[br.active], pg = br.pages[t.url];
    const loading = br.state === "loading", off = br.state === "not-running" || br.state === "stopped";
    const view = h`<div class="ao-browser">
      <div class="tabs">${br.tabs.map((x, i) => raw('<button type="button" class="' + (i === br.active ? "on" : "") + '" ' + ctx.act("browser.tab", { i }) + ">" + esc(x.title) + "</button>"))}<button type="button" aria-label="New tab" ${ctx.act("browser.newTab")}>${I("plus", 14)}</button></div>
      <div class="bar">${raw('<button type="button" aria-label="Back" ' + ctx.act("browser.back") + ">" + I("arrow-left", 16) + '</button><button type="button" aria-label="Forward" ' + ctx.act("browser.forward") + ">" + I("arrow-right", 16) + '</button><button type="button" aria-label="Reload" ' + ctx.act("browser.reload") + ">" + I(loading ? "spinner" : "refresh", 16) + "</button>")}
        <form ${ctx.act("browser.go")} style="flex:1;display:flex"><label class="ao-sr" for="ao-url">Address</label><input class="url" id="ao-url" name="url" value="${t.url}" autocomplete="off"></form>
        ${br.tabs.length > 1 ? raw('<button type="button" aria-label="Close this tab" ' + ctx.act("browser.closeTab", { i: br.active }) + ">" + I("x", 16) + "</button>") : ""}</div>
      <div class="page${loading ? " ao-shimmer" : ""}">${off ? h`<p>${b.name}'s browser isn't running.</p>` : pg ? h`<h2>${pg.title}</h2><p>${pg.text}</p>${pg.links.map((l) => raw('<button type="button" class="lnk" ' + ctx.act("browser.click", { link: l }) + ">" + esc(l) + "</button>"))}` : h`<p>Loading…</p>`}
        ${!off ? raw('<span class="ao-cursor-bot" style="left:62%;top:58%">' + I("cursor", 18) + "</span>") : ""}</div></div>`;
    const side = h`<div class="ao-stack">${AO.card("What " + b.name + " is doing", h`<p class="ao-p">${ctx.sel.activity(b.id).text}</p>`, { icon: "eye" })}${ctx.detailed && pg ? AO.card("Page text", h`<p class="ao-small">${pg.text}</p>`, { icon: "note" }) : ""}</div>`;
    return stage(ctx, { title: b.name + "'s browser", sub: loading ? "Loading…" : off ? "Not running" : "Live · its own browser, not yours", actions: AO.btn("Screenshot", ctx.act("browser.screenshot"), "ghost", "camera", "ao-btn-sm"), body: h`<div ${ctx.feature("P.bot-browser")}>${ctx.isAndroid || ctx.compact ? h`<div class="ao-stack">${view}${side}</div>` : h`<div class="ao-split">${view}${side}</div>`}</div>` });
  }

  // ------------------------------------------------------------------ canvas (live cards)
  function canvas(ctx) {
    const cards = ctx.state.liveCards.slice().sort((a, b) => a.order - b.order);
    const ic = { package: "package", ci: "git", weather: "snow", todo: "list" };
    const body = cards.length ? h`<div class="ao-grid">${cards.map((c, i) => h`<section class="ao-card ao-glass ao-rise" style="${"--d:" + i}" data-key="${"cv-" + c.id}"><div class="ao-card-head"><span class="ao-row-ic">${I(ic[c.kind] || "sparkle", 18)}</span><h3 class="ao-h3">${c.title}</h3>${c.stale ? AO.tag("Not updated", "amber") : AO.tag("Live", "blue")}</div>
        <p style="font:300 34px var(--ao-disp);margin:6px 0 2px">${c.value}</p><p class="ao-small">${c.sub}</p><p class="ao-small" style="display:flex;align-items:center;gap:6px;margin-top:2px">${AO.botFace(ctx, c.bot, 16)}<span>${ctx.sel.bot(c.bot).name} · ${fmt.ago(c.updatedAt)}</span></p>
        <div class="ao-btns" style="margin-top:12px">${c.onHome ? AO.tag("On Home", "green") : AO.btn("Save to Home", ctx.act("liveCard.save", { id: c.id }), "primary", "pin", "ao-btn-sm")}${ctx.isWindows ? AO.btn("Pop out", ctx.act("liveCard.popout", { id: c.id }), "", "pop-out", "ao-btn-sm") : ""}${AO.btn("Remove", ctx.act("liveCard.remove", { id: c.id }), "quiet", "trash", "ao-btn-sm")}</div></section>`)}</div>`
      : AO.empty("canvas", "The canvas is empty", "Ask a bot to track something, like a package or a build, and a live card shows up here.", AO.btn("Ask Cindro to track a package", ctx.act("chat.send", { bot: "cindro", text: "Track my B&H package" }), "primary"));
    return stage(ctx, { title: "Canvas", sub: cards.length + " live cards", actions: cards.length ? AO.btn("Clear all", ctx.act("canvas.clear"), "quiet", "trash", "ao-btn-sm") : "", body: h`<div ${ctx.feature("P.live-cards")}>${body}</div>` });
  }

  // ------------------------------------------------------------------ replay
  function replay(ctx) {
    const r = ctx.state.replay, pos = Math.round(r.pos), n = r.steps.length, end = pos >= n - 1;
    const scrub = h`<div class="ao-scrub"><div class="track"><div class="fill" style="${"width:" + (n > 1 ? (r.pos / (n - 1)) * 100 : 0) + "%"}"></div>${r.steps.map((s, i) => raw('<button type="button" class="tick' + (i <= pos ? " on" : "") + '" style="left:' + (n > 1 ? (i / (n - 1)) * 100 : 0) + '%" aria-label="' + esc("Jump to " + s.at + ": " + s.text) + '" ' + ctx.act("replay.seek", { pos: i }) + "></button>"))}</div>
      <div class="ao-btns" style="justify-content:center;margin-top:16px">${AO.ibtn("skip-back", "First", ctx.act("replay.seek", { pos: 0 }))}${AO.ibtn("chevron-left", "Step back", ctx.act("replay.step", { dir: "back" }))}
        ${raw('<button type="button" class="ao-mic" style="width:52px;height:52px" aria-label="' + (r.playing ? "Pause" : "Play") + '" ' + ctx.act(r.playing ? "replay.pause" : "replay.play") + ">" + I(r.playing ? "pause" : "play", 20) + "</button>")}
        ${AO.ibtn("chevron-right", "Step", ctx.act("replay.step", { dir: "fwd" }))}${AO.ibtn("skip-forward", "Last", ctx.act("replay.end"))}</div>
      <div class="ao-btns" style="justify-content:center;margin-top:10px" role="group" aria-label="Speed">${[0.5, 1, 2, 4].map((x) => AO.chip(x + "×", ctx.act("replay.speed", { x }), r.speed === x))}</div></div>`;
    const cur = r.steps[pos];
    const cards = h`<div class="ao-stack">${r.steps.slice(0, pos + 1).map((s, i) => h`<div class="${"ao-incard ao-glass" + (i === pos ? " blue ao-up" : " done")}" style="width:100%" data-key="${"rp-" + i}"><p class="h">${I("clock", 12)} ${s.at}</p><p class="t" style="margin:4px 0 0">${s.text}</p></div>`)}</div>`;
    return stage(ctx, { title: r.title, sub: (r.playing ? "Playing" : end ? "At the end" : "Paused") + " · step " + (pos + 1) + " of " + n + " · " + cur.at, body: h`<div ${ctx.feature("P.replay")}>${scrub}<div style="margin-top:20px">${cards}</div></div>` });
  }

  // ------------------------------------------------------------------ call
  function call(ctx) {
    const c = ctx.state.call, line = ctx.state.phoneLine, phone = ctx.isAndroid || ctx.compact;
    if (!line.setUp) {
      const items = [["A phone number for your bots", false, "Set up"], ["A way to place calls (Twilio)", false, "Connect"], ["Echo answers and screens", true, ""]];
      return AO.layer(ctx, { title: "Calls", icon: "call", body: h`<div class="ao-stack" style="max-width:560px;margin:0 auto">${AO.empty("call", "No phone line yet", "Bots need their own number to make and take calls.")}<div class="ao-checkrows">${items.map((x) => h`<div class="${"ao-checkrow " + (x[1] ? "ok" : "no")}"><span class="s">${x[1] ? I("check", 13) : I("x", 13)}</span><span class="ao-grow">${x[0]}</span>${x[2] ? AO.a(ctx, "set-phone-calls", null, esc(x[2]), "ao-btn ao-btn-sm ao-btn-primary") : ""}</div>`)}</div></div>` });
    }
    if (!c || c.state === "ended" && !ctx.state.ui.view.callSummary && false) return "";
    if (!c) {
      return AO.layer(ctx, { title: "Calls", icon: "call", body: dialer(ctx) });
    }
    const b = ctx.sel.bot(c.bot) || ctx.sel.bot("echo");
    const timer = c.state === "live" ? fmt.dur((ctx.now - c.startedAt) / 1000) : c.state === "ended" ? c.duration : "";
    const status = { dialing: "Dialing…", ringing: "Ringing…", live: c.takenOver ? "You took over · " + timer : "On a call · " + timer, ended: "Call ended · " + (c.duration || ""), failed: "Didn't connect" }[c.state] || c.state;
    const faceState = c.state === "live" ? (c.takenOver ? "listening" : "talking") : c.state === "failed" ? "blocked" : c.state === "ended" ? "happy" : "thinking";
    const tr = (c.transcript || []).map((t) => h`<p class="${t.who === "Note" ? "ao-small" : ""}"><b>${t.who === "Note" ? "" : t.who + ": "}</b>${t.text}</p>`);
    const buttons = c.state === "ended" ? h`<div class="ao-callgrp">${AO.btn("Back to chat", ctx.act("nav.go", { screen: "chat", params: { bot: b.id } }), "primary", "message")}${AO.btn("Call again", ctx.act("call.retry"), "ghost", "call")}</div>`
      : c.state === "failed" ? h`<p class="ao-red" style="text-align:center">${c.error || "The call didn't connect."}</p><div class="ao-callgrp">${AO.btn("Try again", ctx.act("call.retry"), "primary", "refresh")}${AO.btn("Close", ctx.act("nav.back"), "ghost")}</div>`
      : h`<div class="ao-callgrp">
        ${raw('<button type="button" class="ao-callbtn glass" aria-pressed="' + !!c.muted + '" ' + ctx.act("call.mute") + ">" + I(c.muted ? "mic-off" : "mic", 22) + "<span>" + (c.muted ? "Unmute" : "Mute") + "</span></button>")}
        ${raw('<button type="button" class="ao-callbtn glass" ' + ctx.act("voice.output", { device: ctx.state.voice.outputs[(ctx.state.voice.outputs.indexOf(ctx.state.voice.output) + 1) % ctx.state.voice.outputs.length] }) + ">" + I("volume", 22) + "<span>" + esc(ctx.state.voice.output || "Speaker") + "</span></button>")}
        ${raw('<button type="button" class="ao-callbtn glass" ' + ctx.act("ui.toggle", { key: "keypad" }) + ">" + I("grid", 22) + "<span>Keypad</span></button>")}
        ${c.dir !== "in-app" && c.state === "live" && !c.takenOver ? raw('<button type="button" class="ao-callbtn glass" ' + ctx.act("call.takeOver") + ">" + I("hand", 22) + "<span>Take over</span></button>") : ""}
        ${raw('<button type="button" class="ao-callbtn red" ' + ctx.act("call.end") + ">" + I("call-end", 24) + "<span>End</span></button>")}</div>`;
    const keypad = ctx.state.ui.view.keypad && c.state === "live" ? h`<div class="ao-keypad">${["1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "0", "#"].map((k) => raw('<button type="button" class="ao-btn">' + k + "</button>"))}</div>` : "";
    return h`<div class="ao-call-full" ${AO.features(ctx)}>
      <div class="ao-grow"></div>
      <div style="position:relative">${ctx.face(b.color, b.body, faceState, phone ? 150 : 190, { personality: b.personality, label: b.name + " on a call" })}${c.state === "live" ? raw('<i class="ao-ring-green" style="inset:-14px"></i>') : ""}</div>
      <p class="ao-cap ${c.state === "live" ? "green" : ""}" style="margin-top:14px"><i class="dot"></i>${status}</p>
      <h1 class="ao-h1" style="font-size:${phone ? 26 : 34}px;margin:8px 0 4px">${c.dir === "in-app" ? "You ↔ " + b.name : b.name + " → " + c.with}</h1>
      ${c.number ? h`<p class="ao-small">${c.number}</p>` : ""}
      ${c.state === "ended" && c.summary ? h`<div class="ao-card ao-glass" style="max-width:520px;margin-top:14px;text-align:left"><p class="ao-cap green">Summary</p><p class="ao-p" style="margin-top:6px">${c.summary}</p></div>` : ""}
      <div class="ao-transcript ao-glass" data-autoscroll="call-tr" aria-live="polite" aria-label="Live transcript">${tr.length ? tr : h`<p class="ao-small">The transcript shows up here.</p>`}</div>
      ${keypad}${buttons}<div class="ao-grow"></div>
      <p class="ao-small" style="margin-bottom:${phone ? 14 : 20}px">${I("shield", 12)} ${b.name} can't pay or share card numbers on calls.</p></div>`;
  }
  function dialer(ctx) {
    const bots = ctx.sel.bots();
    return h`<div class="ao-stack" style="max-width:640px;margin:0 auto">${AO.card("Call a bot", h`<div class="ao-grid-3">${bots.map((b, i) => raw('<button type="button" class="ao-app" ' + ctx.act("call.bot", { bot: b.id }) + ">" + ctx.faceFor(b, 36) + "<strong>" + esc(b.name) + '</strong><span class="ao-small">ext ' + (100 + i) + "</span></button>"))}</div>`, { icon: "call" })}
      ${AO.card("Or have a bot call you", h`<div class="ao-btns">${AO.btn("Echo, call me", ctx.act("call.callMe", { bot: "echo" }), "primary", "call-in")}</div>`, { icon: "phone" })}
      ${AO.card("Recent calls", h`<div class="ao-list">${ctx.state.callHistory.map((c) => AO.row({ icon: c.dir === "missed" ? "call-in" : c.dir === "screened" ? "shield" : "call", title: c.with, sub: (c.summary || c.note || c.dir) + " · " + fmt.ago(c.at), right: c.duration ? '<span class="ao-small">' + esc(c.duration) + "</span>" : "", key: c.id }))}</div>`, { icon: "history" })}</div>`;
  }

  // ------------------------------------------------------------------ red alert / war room
  function warRoom(ctx) {
    const w = ctx.state.warRoom, phone = ctx.isAndroid || ctx.compact;
    if (w.state === "idle" || w.state === "confirm") {
      return AO.layer(ctx, { title: "Red alert", icon: "warroom", body: h`<div class="ao-stack" style="max-width:640px;margin:0 auto;text-align:center" ${ctx.feature("P.war-room")}>
        <p class="ao-p" style="font-size:15px">When something is really wrong, pull every bot into one room at once.</p>
        ${raw('<button type="button" class="ao-redalert" ' + ctx.act("warroom.start", { reason: "The website is down" }) + ">" + I("alert", 34) + "<span>Start a red alert</span></button>")}
        <p class="ao-small">You'll confirm first. Nothing rings until you do.</p>
        ${AO.card("Phone shortcuts", h`<div class="ao-list">${[["911", "Real emergency services. Cindro never dials this for you."], ["900", "Starts a red alert from any phone"], ["902", "Calls every bot into one conference"]].map((x) => AO.row({ icon: "call", title: x[0], sub: x[1] }))}</div>`, { icon: "info" })}</div>` });
    }
    const bots = (id) => ctx.sel.bot(id);
    const ended = w.state === "ended";
    const roster = h`<div class="ao-roster">${w.roster.map((r, i) => { const b = bots(r.bot); return b ? h`<div class="ao-rise" style="${"--d:" + i}">${AO.bub(ctx, b, phone ? 34 : 44)}<span>${b.name}</span><span class="ao-small">${r.state}</span></div>` : ""; })}</div>`;
    const msgs = h`<div class="ao-stack" data-autoscroll="warroom">${w.messages.map((m) => m.bot === "me" ? h`<div class="ao-msg me"><div class="bub">${m.text}</div></div>` : h`<div class="ao-msg bot" style="display:flex;gap:8px;align-items:flex-end">${AO.botFace(ctx, m.bot, 26)}<div class="bub ao-glass"><b>${bots(m.bot).name}:</b> ${m.text}</div></div>`)}${!w.messages.length ? h`<p class="ao-small">Bots are joining…</p>` : ""}</div>`;
    return AO.layer(ctx, { title: ended ? "Red alert ended" : "Red alert · " + w.reason, sub: ended ? "Everyone went back to work" : (w.state === "conference" ? "Conference call · " : "Group chat · ") + w.roster.length + " bots", icon: "warroom", cls: ended ? "" : "ao-alertlayer",
      actions: ended ? "" : h`${w.state === "live" ? AO.btn("Start a conference", ctx.act("warroom.conference"), "", "call", "ao-btn-sm") : AO.tag("On the call", "green")}${AO.btn("Leave", ctx.act("warroom.leave"), "danger", "x", "ao-btn-sm")}`,
      body: h`<div class="ao-stack" ${ctx.feature("P.war-room")}>${roster}${msgs}</div>`,
      foot: ended ? AO.btn("Back home", ctx.act("nav.go", { screen: "home" }), "primary") : h`<form class="ao-inline-form" style="flex:1" ${ctx.act("warroom.say")}><label class="ao-sr" for="ao-wr">Message everyone</label><input class="ao-input" id="ao-wr" name="text" placeholder="Message every bot" autocomplete="off"><button type="submit" class="ao-btn ao-btn-primary">Send</button></form>` });
  }

  // ------------------------------------------------------------------ texts (Android)
  function sms(ctx) {
    const s = ctx.state.sms, open = ctx.state.ui.view.sms && s.threads.find((t) => t.id === ctx.state.ui.view.sms);
    if (!s.permission) return AO.layer(ctx, { title: "Texts", icon: "message", body: AO.empty("message", "Cindro can't read texts yet", "Allow it so Echo can sort your texts and answer the easy ones.", AO.btn("Allow texts", ctx.act("sms.permission", { on: true }), "primary")) });
    if (open) {
      return AO.layer(ctx, { title: open.with, sub: open.vip ? "Important" : "Text messages", icon: "message", actions: AO.btn("All texts", ctx.act("sms.close"), "quiet", null, "ao-btn-sm"),
        body: h`<div class="ao-stack" data-autoscroll="${"sms-" + open.id}">${open.messages.map((m) => h`<div class="${"ao-msg " + (m.from === "them" ? "bot" : "me")}"><div class="${"bub" + (m.from === "them" ? " ao-glass" : "")}">${m.hidden ? "Code hidden · tap to show" : m.text}</div><div class="meta">${m.sentBy ? h`<span>${AO.botFace(ctx, m.bot || "echo", 14)} Sent by ${m.sentBy}</span>` : ""}<span>${fmt.time(m.at)}</span>${m.failed ? h`<span class="failed">${m.reason || "Didn't send"}</span>${raw('<button type="button" ' + ctx.act("sms.retry", { thread: open.id }) + ">Try again</button>")}` : ""}</div></div>`)}</div>`,
        foot: h`<form class="ao-inline-form" style="flex:1" ${ctx.act("sms.reply", { thread: open.id })}><label class="ao-sr" for="ao-smsr">Reply</label><input class="ao-input" id="ao-smsr" name="text" placeholder="Text message" autocomplete="off"><button type="submit" class="ao-btn ao-btn-primary">${I("send", 14)}</button></form>` });
    }
    const body = s.threads.length ? h`<div class="ao-stack">${AO.opt("Let Echo send texts from this phone", "Each text says it was sent by Echo", AO.sw("Let Echo send texts", s.botMaySend, ctx.input("sms.allowBot")), "message")}
      <div class="ao-list">${s.threads.map((t) => { const last = t.messages[t.messages.length - 1]; return AO.row({ icon: t.code ? "lock" : "user", title: t.with, sub: (last.sentBy ? "Echo: " : "") + (t.code ? "Code hidden" : last.failed ? "Didn't send · " + (last.reason || "") : last.text), right: (t.unread ? '<span class="ao-badge" style="position:static">1</span> ' : "") + '<span class="ao-small">' + esc(fmt.ago(t.at)) + "</span>", attrs: ctx.act("sms.open", { thread: t.id }), key: t.id }); })}</div></div>`
      : AO.empty("message", "No texts yet", "");
    return AO.layer(ctx, { title: "Texts", sub: "On this phone", icon: "message", body: h`<div ${ctx.feature("C.sms")}>${body}</div>` });
  }

  // ------------------------------------------------------------------ voice
  function voice(ctx) {
    const v = ctx.state.voiceSession, b = ctx.sel.bot(v.bot || ctx.params.bot || "cindro"), phone = ctx.isAndroid || ctx.compact;
    const st = v.state;
    const label = { idle: phone ? "Hold to talk" : "Press Talk, or turn on hands-free", listening: "Listening…", thinking: "Thinking…", speaking: "Speaking", "no-mic": "No microphone found", muted: "Muted" }[st] || st;
    const fstate = { listening: "listening", thinking: "thinking", speaking: "talking", "no-mic": "blocked", muted: "sleeping" }[st] || "idle";
    const caps = v.captions.slice(-4);
    return h`<div class="ao-voice" ${AO.features(ctx)}>
      <div style="position:absolute;top:14px;left:18px;right:18px;display:flex;gap:8px;align-items:center">${raw('<button type="button" class="ao-back" aria-label="Close voice" ' + ctx.act("voice.close") + ">" + I("x", 18) + "</button>")}<span class="ao-grow"></span>
        <div class="ao-btns" role="group" aria-label="Talk to">${ctx.sel.bots().slice(0, phone ? 3 : 6).map((x) => raw('<button type="button" class="ao-chip' + (x.id === b.id ? " on" : "") + '" aria-pressed="' + (x.id === b.id) + '" ' + ctx.act("voice.switchBot", { bot: x.id }) + ">" + ctx.faceFor(x, 18, { label: "" }) + (phone ? "" : esc(x.name)) + "</button>"))}</div></div>
      <div class="${"ao-orb " + (st === "listening" ? "listening" : st === "speaking" ? "speaking" : "")}" style="${"--lv:" + (v.level || 0.4)}">${ctx.face(b.color, b.body, fstate, phone ? 130 : 160, { personality: b.personality, label: b.name })}</div>
      <p class="ao-cap ${st === "listening" ? "green" : st === "no-mic" ? "red" : ""}" role="status" aria-live="polite">${label}</p>
      <div class="ao-captions">${caps.map((c) => h`<p class="${c.who === "You" ? "you" : ""}">${c.text}</p>`)}${st === "speaking" && v.reply ? h`<p>${v.reply}<span class="ao-cursor"></span></p>` : ""}</div>
      ${st === "no-mic" ? h`${AO.note("Plug in a microphone or allow it, then try again. You can also type.", "red", "mic-off")}<div class="ao-btns">${AO.btn("Try again", ctx.act("voice.noMic", { on: false }), "primary", "refresh")}${AO.a(ctx, "chat", { bot: b.id }, "<span>Type instead</span>", "ao-btn")}</div>`
        : h`<div class="ao-btns" style="justify-content:center">
        ${st === "speaking" ? AO.btn("Interrupt", ctx.act("voice.interrupt"), "", "hand") : ""}
        ${raw('<button type="button" class="ao-holdtalk' + (st === "listening" ? " on" : "") + '" ' + (st === "listening" ? ctx.act("voice.holdEnd", {}) : ctx.act("voice.holdStart")) + ' aria-label="' + (st === "listening" ? "Done talking" : "Talk") + '">' + I(st === "listening" ? "check" : "mic", 26) + "<span>" + (st === "listening" ? "Done" : "Talk") + "</span></button>")}
        ${phone ? "" : AO.chip("Hands-free", ctx.act("voice.handsFree", { on: !v.handsFree }), v.handsFree)}
        ${AO.ibtn(st === "muted" ? "mic-off" : "volume", st === "muted" ? "Unmute" : "Mute", ctx.act("voice.mute"))}</div>`}
      <div class="ao-btns" style="justify-content:center;margin-top:6px">${AO.menu(ctx, "vout", "Output device", ctx.state.voice.output, ctx.state.voice.outputs.map((o) => ({ label: o, act: "voice.output", arg: { device: o }, on: o === ctx.state.voice.output })), "headphones")}</div>
      <p class="ao-small" style="margin-top:8px">${I("shield", 12)} Voice never approves anything. Tap Approve on the card.</p></div>`;
  }

  Sim.extendLook("a", { screens: { "stage-computer": computer, "stage-app": app, "stage-code": code, "stage-browser": browser, "stage-canvas": canvas, "stage-replay": replay, call, "war-room": warRoom, "an-sms": sms, voice } });
})();
