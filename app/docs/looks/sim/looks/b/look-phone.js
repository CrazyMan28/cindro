// Look B · Paper — talking: a call, voice, the red-alert war room, and a page Core adds at runtime.
(function () {
  "use strict";
  const Sim = window.Sim, B = Sim.B, esc = B.esc;

  function bigDisc(ctx, botId, size, state) {
    const b = ctx.sel.bot(botId) || ctx.sel.bot("cindro");
    return '<span class="b-disc' + (B.plus(ctx) && B.needs(ctx, b.id) ? " b-glow" : "") + '" style="--c:' + esc(b.color) + ";width:" + size + "px;height:" + size + 'px">' + ctx.face(b.color, b.body, state, Math.round(size * 0.82), { shadow: 0, personality: b.personality }) + "</span>";
  }
  function top(ctx, title, right) {
    return '<header class="b-stagehead">' + B.ibtn(ctx.isAndroid ? "chevron-left" : "x", "Close", ctx.act("nav.back")) + '<span class="b-grow b-serif" style="font-size:24px">' + esc(title) + "</span>" + (right || "") + "</header>";
  }

  // ------------------------------------------------------------------ call
  function call(ctx) {
    const s = ctx.state, c = s.call, line = s.phoneLine;
    if (!line.setUp) {
      return '<div class="' + B.cls(ctx, "b-stage") + '"' + B.featAttr(ctx) + ">" + top(ctx, "Calls") + '<div class="b-stagebody"><div class="b-card b-card-pad" style="max-width:560px;margin:20px auto">' +
        '<h2 class="b-serif" style="font-size:30px">Set up a phone line first</h2><p class="b-small" style="margin:6px 0 14px">Bots need their own number to make calls for you.</p><ul class="b-checks">' +
        [["Get a number from Twilio", false], ["Paste its key into the vault", false], ["Make a test call", false]].map((x, i) => '<li data-key="nl-' + i + '"><span class="b-ck">' + ctx.icon("circle", 13) + "</span>" + esc(x[0]) + "</li>").join("") + "</ul>" +
        '<div class="b-acts" style="margin-top:14px">' + B.btn("Set it up", ctx.go("set-phone-calls"), { kind: "ink" }) + B.btn("I already have one", ctx.act("call.noLine", { on: false }), { kind: "ghost" }) + "</div></div></div></div>";
    }
    if (!c) {
      const bots = ctx.sel.bots().filter((b) => !b.archived);
      const dialer = '<div class="b-card b-card-pad"><p class="b-kicker">Call a bot</p><div class="b-rows">' + bots.map((b, i) => B.row({ key: "cb-" + b.id, lead: B.disc(ctx, b, 36, { noGlow: true }), t: b.name, s: "Extension " + (100 + i), r: B.btn("Call", ctx.act("call.bot", { bot: b.id }), { kind: "ink", sm: true, icon: "call" }) + B.btn("Call me", ctx.act("call.callMe", { bot: b.id }), { kind: "ghost", sm: true }) })).join("") + "</div></div>";
      const ask = '<form class="b-card b-card-pad" ' + ctx.act("call.start", { bot: "echo" }) + '><p class="b-kicker">Have Echo call someone</p><div class="b-inline-form" style="margin-top:8px"><label class="b-sr" for="call-to">Who to call</label><input class="b-input" id="call-to" name="to" placeholder="The pharmacy, Dr. Lee…" autocomplete="off">' + B.btn("Ask to call", "", { kind: "soft", sm: true, type: "submit" }) + '</div><p class="b-tiny" style="margin-top:8px">Calls always ask you first. No calls in quiet hours, at most 3 an hour.</p></form>';
      return '<div class="' + B.cls(ctx, "b-stage") + '"' + B.featAttr(ctx) + ">" + top(ctx, "Calls") + '<div class="b-stagebody"><div class="b-stagegrid"><div>' + dialer + "</div><aside>" + ask + "</aside></div></div></div>";
    }
    const b = ctx.sel.bot(c.bot);
    const live = c.state === "live";
    const talking = live && (Math.floor(ctx.now / 1400) % 2 === 0);
    const timer = live ? ctx.fmt.dur((ctx.now - c.startedAt) / 1000) : c.state === "ended" ? c.duration || "" : "";
    const status = { dialing: "Dialing…", ringing: "Ringing…", live: (c.takenOver ? "You're talking · " : "On a call · ") + timer, ended: "Call ended · " + (c.duration || ""), failed: "Didn't connect" }[c.state] || c.state;
    const who = c.dir === "in-app" ? "You and " + (b ? b.name : "the bot") : (b ? b.name : "Bot") + " → " + c.with;
    const face = '<div class="b-callface' + (live ? " live" : "") + '">' + bigDisc(ctx, c.bot, ctx.isAndroid ? 150 : 190, c.state === "failed" ? "sleeping" : c.state === "ended" ? "happy" : live ? (talking ? "talking" : "listening") : "thinking") + "</div>";
    const tr = '<div class="b-transcriptbox" data-autoscroll="call-' + esc(c.id) + '" aria-live="polite">' + (c.transcript.length ? c.transcript.map((t, i) => '<p data-key="ct-' + i + '"' + (t.who === "Note" ? ' class="b-tiny"' : "") + ">" + (t.who === "Note" ? "" : "<b>" + esc(t.who) + ":</b> ") + esc(t.text) + "</p>").join("") : '<p class="b-small">The words show up here as they talk.</p>') + "</div>";
    let ctrls;
    if (c.state === "ended") {
      ctrls = '<div class="b-card b-card-pad" style="text-align:left">' + B.proof(ctx, c.summary || "Call ended.") + '<div class="b-acts" style="margin-top:12px">' + B.btn("Back to " + (b ? b.name : "chat"), ctx.go("chat", { bot: c.bot }), { kind: "ink", sm: true }) + B.btn("Call again", ctx.act("call.retry"), { kind: "soft", sm: true }) + "</div></div>";
    } else if (c.state === "failed") {
      ctrls = B.err(ctx, c.error || "The call didn't connect.", B.btn("Try again", ctx.act("call.retry"), { kind: "ink", sm: true }));
    } else {
      const kp = !!B.view(ctx, "keypad", false);
      ctrls = '<div class="b-callctl">' + cbtn(ctx, c.muted ? "mic-off" : "mic", c.muted ? "Unmute" : "Mute", ctx.act("call.mute"), c.muted) + cbtn(ctx, "volume", "Speaker", B.tab("speaker", !B.view(ctx, "speaker", false)), !!B.view(ctx, "speaker", false)) +
        cbtn(ctx, "grid", "Keypad", ctx.act("ui.toggle", { key: "keypad" }), kp) + (c.dir !== "in-app" ? cbtn(ctx, "hand", c.takenOver ? "You took over" : "Take over", ctx.act("call.takeOver"), c.takenOver) : "") +
        '<button type="button" class="b-endcall" aria-label="End the call" ' + ctx.act("call.end") + ">" + ctx.icon("call-end", 26) + "</button></div>" +
        (kp ? '<div class="b-keypad" role="group" aria-label="Keypad">' + "123456789*0#".split("").map((k) => '<button type="button" ' + ctx.act("ui.toast", { text: "Pressed " + k }) + ">" + k + "</button>").join("") + "</div>" : "");
    }
    return '<div class="' + B.cls(ctx, "b-stage b-callstage") + '"' + B.featAttr(ctx) + ">" + top(ctx, "Call") + '<div class="b-stagebody"><div class="b-callgrid"><div class="b-callmain">' + face +
      '<h1 class="b-serif" style="font-size:' + (ctx.isAndroid ? 32 : 42) + 'px;line-height:1.05">' + esc(who) + '</h1><p class="b-small" role="status">' + esc(status) + (c.number ? " · " + esc(c.number) : "") + "</p>" + ctrls + "</div>" +
      '<div class="b-card b-card-pad"><p class="b-kicker">What\'s being said</p>' + tr + "</div></div></div></div>";
  }
  function cbtn(ctx, icon, label, attrs, on) {
    return '<button type="button" class="b-cbtn" aria-pressed="' + !!on + '" ' + attrs + ">" + ctx.icon(icon, 22) + "<span>" + esc(label) + "</span></button>";
  }

  // ------------------------------------------------------------------ voice
  function voice(ctx) {
    const s = ctx.state, v = s.voiceSession, b = ctx.sel.bot(v.bot) || ctx.sel.bot("cindro");
    const st = s.sim.noMic ? "no-mic" : v.state;
    const faceState = { listening: "listening", thinking: "thinking", speaking: "talking", muted: "sleeping", "no-mic": "sleeping" }[st] || "idle";
    const word = { listening: "Listening", thinking: "Thinking", speaking: "Speaking", muted: "Muted", "no-mic": "No microphone", idle: v.handsFree ? "Listening" : "Ready" }[st] || "Ready";
    const level = st === "listening" ? 0.35 + 0.6 * Math.abs(Math.sin(ctx.now / 300)) : st === "speaking" ? 0.5 : 0.1;
    const orb = '<div class="b-orb ' + esc(st) + '" style="--lvl:' + level.toFixed(2) + '">' + bigDisc(ctx, b.id, ctx.isAndroid ? 170 : 220, faceState) + "</div>";
    const caps = '<div class="b-caps" aria-live="polite">' + v.captions.slice(-4).map((c, i) => '<p data-key="vc-' + i + '" class="' + (c.who === "You" ? "me" : "") + '"><b>' + esc(c.who) + ":</b> " + esc(c.text) + "</p>").join("") + (st === "speaking" && v.reply ? '<p class="live"><b>' + esc(b.name) + ":</b> " + esc(v.reply) + "</p>" : "") + "</div>";
    let main;
    if (st === "no-mic") main = B.err(ctx, "No microphone found. Plug one in, or type instead.", B.btn("Check again", ctx.act("voice.noMic", { on: false }), { kind: "ink", sm: true }) + B.btn("Type instead", ctx.go("chat", { bot: b.id }), { kind: "soft", sm: true }));
    else {
      const talk = st === "listening" && !v.handsFree ? B.btn("Done talking", ctx.act("voice.holdEnd", { text: "What's next on my calendar?" }), { kind: "ink", lg: true, icon: "check" }) :
        st === "speaking" ? B.btn("Talk over it", ctx.act("voice.interrupt"), { kind: "soft", lg: true, icon: "mic" }) :
        ctx.isAndroid || !v.handsFree ? B.btn("Tap to talk", ctx.act("voice.holdStart"), { kind: "ink", lg: true, icon: "mic" }) : "";
      main = '<div class="b-acts" style="justify-content:center">' + talk + (ctx.isWindows ? B.btn(v.handsFree ? "Hands-free on" : "Hands-free", ctx.act("voice.handsFree"), { kind: v.handsFree ? "ink" : "soft", lg: true, icon: "headphones" }) : "") + B.btn(st === "muted" ? "Unmute" : "Mute", ctx.act("voice.mute"), { kind: "ghost", icon: st === "muted" ? "mic" : "mic-off" }) + "</div>" +
        '<div class="b-qchips" style="justify-content:center"><span class="b-tiny" style="align-self:center">Try saying:</span>' + ["What's next on my calendar?", "Approve the email"].map((t) => B.chip(t, ctx.act("voice.say", { text: t }))).join("") + "</div>";
    }
    const side = '<div class="b-voiceside"><label class="b-field"><span>Talk to</span></label><div class="b-qchips" style="margin-top:0">' + ctx.sel.bots().filter((x) => !x.archived).slice(0, 5).map((x) => '<button type="button" class="b-chip b-chip-face" aria-pressed="' + (x.id === b.id) + '" ' + ctx.act("voice.switchBot", { bot: x.id }) + ">" + B.disc(ctx, x, 22, { noGlow: true }) + esc(x.name) + "</button>").join("") + "</div>" +
      (ctx.isWindows ? '<p class="b-tiny" style="margin-top:12px">Sound comes out of</p>' + B.btn(s.voice.output, ctx.act("voice.output"), { kind: "soft", sm: true, icon: "volume" }) : "") +
      '<p class="b-tiny" style="margin-top:12px">' + ctx.icon("shield", 13) + " Voice never approves anything. Tap the card for that.</p></div>";
    return '<div class="' + B.cls(ctx, "b-stage b-voice") + '"' + B.featAttr(ctx) + ">" + top(ctx, "Talk to " + b.name, B.btn("End", ctx.act("voice.close"), { kind: "ghost", sm: true })) +
      '<div class="b-stagebody"><div class="b-voicemain">' + orb + '<p class="b-serif b-it" style="font-size:30px" role="status">' + esc(word) + "</p>" + caps + main + side + "</div></div></div>";
  }

  // ------------------------------------------------------------------ war room
  function warRoom(ctx) {
    const w = ctx.state.warRoom;
    let body;
    if (w.state === "idle" || w.state === "confirm" || w.state === "ended") {
      body = '<div class="b-card b-card-pad b-war">' + (w.state === "ended" ? B.proof(ctx, "The red alert is over. Routines are back on.") : "") +
        '<h2 class="b-serif" style="font-size:34px;line-height:1.05">Something urgent?</h2><p class="b-small" style="margin:8px 0 16px">A red alert pulls every bot into one chat and rings your phone if nobody answers. You\'ll confirm first.</p>' +
        '<form class="b-inline-form" ' + ctx.act("warroom.start") + '><label class="b-sr" for="wr-why">What\'s wrong</label><input class="b-input" id="wr-why" name="reason" placeholder="The website is down" autocomplete="off">' + B.btn("Start a red alert", "", { kind: "danger", type: "submit", icon: "alert" }) + "</form>" +
        '<div class="b-dialhelp"><p class="b-kicker" style="margin-top:20px">Phone shortcuts</p><div class="b-rows">' + [["911", "Real emergency services. Cindro never dials this for you."], ["900", "Ring every bot at once"], ["902", "Ring Cindro only"]].map((x) => B.row({ key: "dh-" + x[0], lead: '<span class="b-mono b-dialnum">' + x[0] + "</span>", t: x[1] })).join("") + "</div></div></div>";
    } else {
      const roster = '<div class="b-roster">' + w.roster.map((r) => '<figure data-key="wr-' + esc(r.bot) + '" class="b-in">' + B.disc(ctx, r.bot, 48) + "<figcaption>" + esc(B.botName(ctx, r.bot)) + '<span class="b-tiny">' + esc(r.state) + "</span></figcaption></figure>").join("") + "</div>";
      const msgs = '<div class="b-thread-in b-warmsgs" data-autoscroll="war">' + (w.messages.length ? w.messages.map((m, i) => m.bot === "me" ? '<div class="b-m-me" data-key="wm-' + i + '"><div class="b-bub">' + esc(m.text) + "</div></div>" : '<div class="b-warmsg" data-key="wm-' + i + '">' + B.disc(ctx, m.bot, 30, { noGlow: true }) + "<p><b>" + esc(B.botName(ctx, m.bot)) + "</b> " + esc(m.text) + "</p></div>").join("") : '<p class="b-small">' + ctx.icon("spinner", 14, { cls: "b-spin" }) + " Everyone is joining…</p>") + "</div>";
      body = '<div class="b-war-banner" role="alert">' + ctx.icon("alert", 18) + "<b>Red alert:</b> " + esc(w.reason) + '<span class="b-grow"></span>' + (w.state === "conference" ? B.tag("On the call", "terra", "call") : B.btn("Start a conference call", ctx.act("warroom.conference"), { kind: "soft", sm: true, icon: "call" })) + B.btn("End it", ctx.act("warroom.leave"), { kind: "ink", sm: true }) + "</div>" +
        roster + '<div class="b-card b-card-pad">' + msgs + '<form class="b-inline-form" style="margin-top:12px" ' + ctx.act("warroom.say") + '><label class="b-sr" for="wr-say">Say something to everyone</label><input class="b-input" id="wr-say" name="text" autocomplete="off" placeholder="Say something to everyone…">' + B.btn("Send", "", { kind: "ink", sm: true, type: "submit", icon: "arrow-up" }) + "</form></div>";
    }
    return '<div class="' + B.cls(ctx, "b-stage") + '"' + B.featAttr(ctx) + ">" + top(ctx, "Red alert") + '<div class="b-stagebody">' + body + "</div></div>";
  }

  // ------------------------------------------------------------------ custom page
  function customPage(ctx) {
    const cp = ctx.state.customPage;
    const segs = '<div class="b-segs">' + cp.segments.map((x, i) => '<div class="b-card b-seg-card b-in" data-key="cs-' + i + '"><span class="b-tiny">' + esc(x.label) + '</span><span class="b-serif" style="font-size:26px">' + esc(x.value) + "</span></div>").join("") + "</div>";
    const body = cp.state === "loading" ? '<div class="b-empty">' + ctx.icon("spinner", 26, { cls: "b-spin" }) + '<p class="b-small">Asking Cindro Core…</p></div>' :
      cp.state === "empty" ? B.empty(ctx, "layers", "This page is empty", "Cindro Core hasn't put anything here yet.", B.btn("Refresh", ctx.act("custom.refresh"), { kind: "soft", sm: true })) :
      (cp.state === "changed" ? '<div class="b-note">' + ctx.icon("refresh", 15) + "<span>Cindro Core just changed this page.</span></div>" : "") + segs +
      '<section style="margin-top:20px">' + B.secHead("What it can do") + '<div class="b-qchips">' + cp.commands.map((c) => B.btn(c.running ? c.label + "…" : c.label, ctx.act("custom.run", { id: c.id }), { kind: "soft", icon: c.running ? "spinner" : "play", disabled: c.running })).join("") + "</div></section>" +
      (cp.log.length ? '<section style="margin-top:20px">' + B.secHead("Done") + '<div class="b-card"><div class="b-rows">' + cp.log.map((l, i) => B.row({ key: "cl-" + i, lead: B.ico(ctx, "check", true), t: l.text, r: '<span class="b-tiny">' + esc(ctx.fmt.ago(l.at)) + "</span>" })).join("") + "</div></div></section>" : "");
    const right = B.btn("Refresh", ctx.act("custom.refresh"), { kind: "ghost", sm: true, icon: "refresh" });
    if (ctx.isAndroid) return B.page(ctx, B.ptop(ctx, cp.title, { right }) + '<p class="b-tiny" style="margin-bottom:12px">Added by ' + esc(cp.by) + "</p>" + body);
    return B.page(ctx, B.head(cp.title, "", "A page " + cp.by + " added. It changes when Core does.", right) + body);
  }

  Sim.extendLook("b", { screens: { call, voice, "war-room": warRoom, "custom-page": customPage } });
})();
