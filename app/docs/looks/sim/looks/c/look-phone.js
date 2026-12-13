// Look C · Studio: Phone (calls), Red alert (war room), Texts (Android SMS), Voice.
(function () {
  "use strict";
  const Sim = window.Sim, C = Sim.C, esc = Sim.esc, I = C.I;

  // ------------------------------------------------------------------ Calls
  function call(ctx) {
    const s = ctx.state, c = s.call, line = s.phoneLine, droid = ctx.isAndroid || ctx.compact;
    const dialer = C.tile(C.h5("Call a bot") + '<div class="cs-dial">' + ctx.sel.bots().map((b, i) => '<button type="button" class="cs-dialb" data-key="dl-' + esc(b.id) + '" ' + ctx.act("call.bot", { bot: b.id }) + ">" + C.face(ctx, b, 44) + "<b>" + esc(b.name) + "</b><span>ext " + (100 + i) + "</span></button>").join("") + "</div>" +
      '<div class="cs-acts">' + C.btn("Ask Echo to call me", ctx.act("call.callMe", { bot: "echo" }), { kind: "dark", sm: true, icon: "call-in" }) + C.btn("Echo, call the pharmacy", ctx.act("call.start", { bot: "echo", to: "the pharmacy", why: "Refill is ready to confirm" }), { kind: "ghost", sm: true }) + "</div>", { key: "dialer", attrs: ctx.feature("H.call-a-bot") });
    const history = C.tile(C.h5("Recent calls") + s.callHistory.slice(0, 4).map((h) => C.row({ key: "rh-" + h.id, lead: '<span class="cs-icbox cs-ic-' + esc(h.dir) + '">' + I(h.dir === "missed" ? "call-end" : h.dir === "in" ? "call-in" : "call", 16) + "</span>", title: esc(h.with), sub: esc((h.dir === "missed" ? "Missed" : h.duration || "") + " · " + ctx.fmt.ago(h.at) + (h.summary ? " · " + h.summary : "")) })).join("") + C.link("All calls", ctx.act("ui.tab", { key: "cMsg", value: "calls" }) + " " + ctx.go("inbox-messages")), { key: "hist" });
    if (!line.setUp) {
      return C.page(ctx, { kicker: "Phone", title: "Set up a phone line", back: ctx.isAndroid ? ["an-more"] : null }, C.tile('<div class="cs-noline">' + C.face(ctx, ctx.sel.bot("echo"), 90) + "<div><h2>Echo needs a phone number</h2><p class=\"cs-muted\">Three steps, about 5 minutes. Calls inside the app work without one.</p></div></div>" +
        '<ol class="cs-chk3">' + [["Get a number from Twilio", "Account at twilio.com, about $1 a month", "set-phone-calls"], ["Paste the key in the vault", "Goes straight to the vault", "set-vault"], ["Pick who answers", "Echo answers and screens unknown callers", "set-phone-calls"]].map((x, i) => '<li data-key="nl-' + i + '"><span>' + (i + 1) + "</span><div><b>" + esc(x[0]) + "</b>" + esc(x[1]) + "</div>" + C.btn("Open", ctx.go(x[2]), { kind: "dark", sm: true }) + "</li>").join("") + "</ol>", { key: "noline", bot: ctx.sel.bot("echo") }) + dialer);
    }
    if (!c || c.state === "idle") return C.page(ctx, { kicker: "Phone", title: "Calls", sub: esc(line.number) + " · Echo answers", back: ctx.isAndroid ? ["an-more"] : null }, '<div class="cs-grid">' + dialer + history + "</div>");
    const b = ctx.sel.bot(c.bot);
    const secs = c.state === "live" ? (s.clock.now - c.startedAt) / 1000 : 0;
    const stateText = { dialing: "Dialing…", ringing: "Ringing…", live: (c.takenOver ? "You're on the call · " : "On a call · ") + ctx.fmt.dur(secs), ended: "Call ended · " + (c.duration || ""), failed: "Call didn't connect" }[c.state] || c.state;
    const faceState = c.state === "live" ? (c.takenOver ? "listening" : "talking") : c.state === "ended" ? "happy" : c.state === "failed" ? "blocked" : "thinking";
    const stage = '<div class="cs-callstage" ' + C.toneAttr(b) + ">" + '<div class="cs-callglow' + (c.state === "live" ? " on" : "") + '" aria-hidden="true"></div>' +
      '<div class="cs-callface' + (c.state === "ringing" || c.state === "dialing" ? " cs-ring2" : "") + '">' + C.face(ctx, b, droid ? 150 : 200, { state: faceState }) + "</div>" +
      '<p class="cs-callwho">' + esc(b.name) + " → " + esc(c.with) + '</p><h1 class="cs-callstate">' + esc(stateText) + "</h1>" + (c.state === "live" ? C.wave(26) : "") +
      (c.state === "failed" ? '<p class="cs-note cs-note-red">' + I("alert", 16) + esc(c.error || "The call failed.") + "</p>" : "") + "</div>";
    const ctl = c.state === "ended" || c.state === "failed"
      ? '<div class="cs-callctl">' + (c.state === "failed" ? C.btn("Try again", ctx.act("call.retry"), { kind: "white", lg: true, icon: "refresh" }) : "") + C.btn("Back to calls", ctx.act("ui.toast", { text: "Call saved to Recent calls" }) + " " + ctx.go("inbox-messages"), { kind: "dark", lg: true }) + "</div>"
      : '<div class="cs-callctl">' + '<button type="button" class="cs-cbtn' + (c.muted ? " on" : "") + '" aria-pressed="' + !!c.muted + '" ' + ctx.act("call.mute") + ">" + I(c.muted ? "mic-off" : "mic", 24) + "<span>" + (c.muted ? "Unmute" : "Mute") + "</span></button>" +
        '<button type="button" class="cs-cbtn" ' + ctx.act("voice.output") + ">" + I("volume", 24) + "<span>Speaker</span></button>" +
        '<button type="button" class="cs-cbtn" ' + ctx.act("ui.toggle", { key: "cKeypad" }) + ">" + I("grid", 24) + "<span>Keypad</span></button>" +
        '<button type="button" class="cs-cbtn' + (c.takenOver ? " on" : "") + '" ' + ctx.act("call.takeOver") + (c.state !== "live" ? ' aria-disabled="true"' : "") + ">" + I("hand", 24) + "<span>" + (c.takenOver ? "You're talking" : "Take over") + "</span></button>" +
        '<button type="button" class="cs-cbtn cs-cend" ' + ctx.act("call.end") + ">" + I("call-end", 26) + "<span>End</span></button></div>";
    const keypad = C.view(ctx, "cKeypad") && c.state === "live" ? '<div class="cs-keypad">' + "123456789*0#".split("").map((k) => '<button type="button" ' + ctx.act("ui.toast", { text: "Sent tone " + k }) + ">" + k + "</button>").join("") + "</div>" : "";
    const transcript = C.tile(C.h5("Live transcript") + '<div class="cs-ctrans" data-autoscroll="ctr">' + (c.transcript.length ? c.transcript.map((t, i) => '<p data-key="ct-' + i + '" class="' + (t.who === "Note" ? "cs-ct-note" : t.who === b.name ? "cs-ct-bot" : "") + '"><b>' + esc(t.who) + "</b>" + esc(t.text) + "</p>").join("") : '<p class="cs-muted">Words show up here as they talk.</p>') + "</div>" +
      (c.state === "ended" && c.summary ? '<div class="cs-csum"><b>Summary</b><p>' + esc(c.summary) + "</p></div>" : ""), { key: "ctrans" });
    return '<div class="cs-callpage" ' + C.feat(ctx) + ">" + '<header class="cs-phead">' + C.backAct(ctx) + '<div class="cs-phead-t"><span class="cs-kicker">Phone · ' + esc(c.number || line.number) + "</span></div></header>" +
      '<div class="cs-callgrid"><div class="cs-callmain">' + stage + ctl + keypad + "</div>" + transcript + "</div></div>";
  }

  // ------------------------------------------------------------------ Red alert
  function warRoom(ctx) {
    const w = ctx.state.warRoom, bots = ctx.sel.bots();
    if (w.state === "idle" || w.state === "confirm" || w.state === "ended") {
      return C.page(ctx, { kicker: "Phone", title: "Red alert", back: ctx.isAndroid ? ["an-more"] : null },
        (w.state === "ended" ? '<p class="cs-note cs-note-ok">' + I("check", 16) + "Red alert ended" + (w.endedAt ? " " + esc(ctx.fmt.ago(w.endedAt)) : "") + ". Routines are back on.</p>" : "") +
        '<div class="cs-redwrap"><button type="button" class="cs-redbtn" ' + ctx.act("warroom.start", { reason: "The website is down" }) + ' data-feature="H.red-alert"><span class="cs-redbtn-in">' + I("warroom", 46) + "<b>Red alert</b><span>Every bot, one call</span></span></button>" +
        '<div class="cs-redfaces">' + bots.map((b, i) => '<span style="--d:' + i + '">' + C.face(ctx, b, 40) + "</span>").join("") + "</div></div>" +
        C.tile(C.h5("Dial shortcuts") + C.kv([["911", "Real emergency services. Bots never dial this."], ["900", "Red alert: rings you and pulls every bot in"], ["902", "Conference with every bot, no alarm"]]), { key: "dials", cls: "cs-dials" }));
    }
    const roster = '<div class="cs-roster">' + w.roster.map((r, i) => { const b = ctx.sel.bot(r.bot); return b ? '<span class="cs-rost" style="--d:' + i + '" data-key="ro-' + esc(r.bot) + '">' + C.face(ctx, b, 46) + "<b>" + esc(b.name) + "</b><em>" + esc(r.state) + "</em></span>" : ""; }).join("") + "</div>";
    const msgs = '<div class="cs-wchat" data-autoscroll="wr">' + w.messages.map((m, i) => { const b = m.bot === "me" ? null : ctx.sel.bot(m.bot);
      return '<div class="cs-msg ' + (b ? "cs-it" : "cs-me") + '" data-key="wm-' + i + '">' + (b ? '<span class="cs-mface">' + C.face(ctx, b, 28) + "</span>" : "") + '<div class="cs-mcol"><div class="cs-bub">' + (b ? "<b>" + esc(b.name) + "</b> " : "") + esc(m.text) + "</div></div></div>"; }).join("") + (w.messages.length ? "" : '<p class="cs-muted">Bots are joining…</p>') + "</div>";
    return '<div class="cs-page cs-warroom" ' + C.feat(ctx) + '><header class="cs-phead cs-redhead">' + C.backAct(ctx) + '<div class="cs-phead-t"><span class="cs-kicker">Red alert · ' + esc(ctx.fmt.dur((ctx.now - (w.startedAt || ctx.now)) / 1000)) + "</span><h1>" + esc(w.reason) + "</h1></div>" +
      '<div class="cs-phead-a">' + (w.state === "live" ? C.btn("Start a conference", ctx.act("warroom.conference"), { kind: "white", icon: "conference" }) : C.tag("Everyone is on the call", "live", "conference")) + C.btn("End red alert", ctx.act("warroom.leave"), { kind: "stop" }) + "</div></header>" +
      roster + C.tile(msgs + '<form class="cs-cform" ' + ctx.act("warroom.say") + '><label class="cs-sr" for="cs-wsay">Message every bot</label><textarea id="cs-wsay" name="text" rows="1" data-enter placeholder="Tell every bot…"></textarea><button type="submit" class="cs-send">' + I("send", 17) + "<span>Send</span></button></form>", { key: "wchat", cls: "cs-wtile" }) + "</div>";
  }

  // ------------------------------------------------------------------ Texts (Android)
  function sms(ctx) {
    const s = ctx.state, x = s.sms, open = s.ui.view.sms && x.threads.find((t) => t.id === s.ui.view.sms);
    if (!x.permission) return C.page(ctx, { kicker: "Phone", title: "Texts", back: ["an-more"] }, C.tile(C.empty("message", "Cindro can't read texts yet", "Android asks before any app reads or sends texts.", C.btn("Allow texts", ctx.act("sms.permission", { on: true }), { kind: "white", icon: "check" })), { key: "perm" }));
    if (open) {
      const msgs = open.messages.map((m, i) => '<div class="cs-msg ' + (m.from === "them" ? "cs-it" : "cs-me") + (m.from === "bot" ? " cs-botsent" : "") + '" data-key="sm-' + i + '"><div class="cs-mcol"><div class="cs-bub">' + esc(m.text) + "</div>" +
        '<span class="cs-mst' + (m.failed ? " cs-mst-bad" : "") + '">' + (m.from === "bot" ? I("sparkle", 12) + "Sent by " + esc(m.sentBy || "Echo") + " · " : "") + esc(ctx.fmt.time(m.at)) + "</span>" +
        (m.failed ? '<button type="button" class="cs-retry" ' + ctx.act("sms.retry", { thread: open.id }) + ">" + I("refresh", 14) + esc(m.reason || "Not sent. Try again.") + "</button>" : "") + "</div></div>").join("");
      return '<div class="cs-smsth" ' + C.feat(ctx) + '><header class="cs-phead">' + '<button type="button" class="cs-back" aria-label="Back to texts" ' + ctx.act("sms.close") + ">" + I("chevron-left", 22) + '</button><div class="cs-phead-t"><span class="cs-kicker">Text</span><h1>' + esc(open.with) + "</h1></div>" + C.ibtn("call", "Call " + open.with, ctx.act("msg.callBack", { with: open.with }), "") + "</header>" +
        '<div class="cs-thread" data-autoscroll="sms-' + esc(open.id) + '"><div class="cs-thread-in">' + msgs + "</div></div>" +
        '<div class="cs-compose"><form class="cs-cform" ' + ctx.act("sms.reply", { thread: open.id }) + '><label class="cs-sr" for="cs-smsr">Text ' + esc(open.with) + '</label><textarea id="cs-smsr" name="text" rows="1" data-enter placeholder="Text ' + esc(open.with) + '…"></textarea><button type="submit" class="cs-send">' + I("send", 17) + "<span>Send</span></button></form></div></div>";
    }
    const allow = C.tile(C.row({ lead: C.face(ctx, ctx.sel.bot("echo"), 36), title: "Let Echo send texts from this phone", sub: "It always says who sent it", right: C.sw(x.botMaySend, ctx.act("sms.allowBot", { on: !x.botMaySend }), "Let Echo send texts") }), { key: "allow", bot: ctx.sel.bot("echo") });
    const list = x.threads.length ? C.tile(x.threads.map((t) => { const last = t.messages[t.messages.length - 1]; const failed = t.messages.some((m) => m.failed);
      return '<div class="cs-mrow' + (t.unread ? " cs-unread" : "") + '" data-key="st-' + esc(t.id) + '"><button type="button" class="cs-mrow-hit" ' + ctx.act("sms.open", { thread: t.id }) + '><span class="cs-avatar">' + esc(t.with.slice(0, 1)) + '</span><span class="cs-mrow-m"><b>' + esc(t.with) + "</b><span>" + (last.from === "bot" ? "Echo: " : last.from === "me" ? "You: " : "") + esc(last.text) + '</span></span><span class="cs-mrow-r">' + esc(ctx.fmt.ago(t.at)) + (failed ? C.tag("Not sent", "red") : "") + (t.unread ? '<i class="cs-udot" aria-label="Unread"></i>' : "") + "</span></button></div>"; }).join("") +
      '<p class="cs-hint cs-mt">' + I("eye-off", 14) + " Codes from banks and 2-step sign-ins are hidden from bots.</p>", { key: "sl" }) : C.tile(C.empty("message", "No texts", "Texts on this phone show up here."), { key: "se" });
    return C.page(ctx, { kicker: "Phone", title: "Texts", back: ["an-more"] }, allow + list);
  }

  // ------------------------------------------------------------------ Voice
  function voice(ctx) {
    const s = ctx.state, v = s.voiceSession, b = ctx.sel.bot(v.bot) || ctx.sel.bot("cindro"), droid = ctx.isAndroid;
    const st = s.sim.noMic ? "no-mic" : v.state;
    const label = { idle: droid ? "Tap to talk" : "Say something, or turn on hands-free", listening: "Listening…", thinking: "Thinking…", speaking: "Speaking · talk to interrupt", muted: "Muted", "no-mic": "No microphone" }[st] || st;
    const faceSt = { listening: "listening", thinking: "thinking", speaking: "talking", muted: "sleeping", "no-mic": "blocked" }[st] || "idle";
    const lvl = Math.max(0.08, (v.level || 0) / 100);
    const orb = '<div class="cs-orb cs-orb-' + esc(st) + '" style="--lvl:' + lvl.toFixed(2) + '" ' + C.toneAttr(b) + '><i class="cs-orb-r1"></i><i class="cs-orb-r2"></i><div class="cs-orb-f">' + C.face(ctx, b, droid ? 150 : 190, { state: faceSt }) + "</div></div>";
    const caps = '<div class="cs-caps" aria-live="polite">' + v.captions.slice(-3).map((c, i) => '<p data-key="vc-' + i + '" class="' + (c.who === "You" ? "cs-cap-me" : "") + '"><b>' + esc(c.who) + "</b>" + esc(c.text) + "</p>").join("") + (st === "speaking" && v.reply ? '<p class="cs-cap-live"><b>' + esc(b.name) + "</b>" + esc(v.reply) + "</p>" : "") + "</div>";
    const main = st === "no-mic" ? '<div class="cs-acts cs-center">' + C.btn("Check the microphone", ctx.act("voice.noMic", { on: false }), { kind: "white", lg: true, icon: "mic" }) + C.btn("Type instead", ctx.go("chat", { bot: b.id }), { kind: "dark", lg: true }) + "</div>"
      : '<div class="cs-vctl">' + C.ibtn(v.state === "muted" ? "mic-off" : "mic", v.state === "muted" ? "Unmute" : "Mute", ctx.act("voice.mute"), "cs-vside" + (v.state === "muted" ? " on" : "")) +
        (st === "listening" && !v.handsFree ? '<button type="button" class="cs-vbig cs-vbig-on" ' + ctx.act("voice.holdEnd", { text: "What's next on my calendar?" }) + ">" + I("send", 30) + "<span>Done talking</span></button>"
          : st === "speaking" ? '<button type="button" class="cs-vbig" ' + ctx.act("voice.interrupt") + ">" + I("hand", 30) + "<span>Interrupt</span></button>"
          : '<button type="button" class="cs-vbig" ' + ctx.act("voice.holdStart") + (st === "thinking" ? ' aria-disabled="true"' : "") + ">" + I("mic", 30) + "<span>" + (droid ? "Talk" : "Talk") + "</span></button>") +
        C.ibtn("close", "Close voice", ctx.act("voice.close"), "cs-vside") + "</div>";
    const opts = '<div class="cs-vopts">' + (droid ? "" : '<button type="button" class="cs-chip" aria-pressed="' + !!v.handsFree + '" ' + ctx.act("voice.handsFree", { on: !v.handsFree }) + ">" + I("headphones", 14) + "Hands-free</button>") +
      '<button type="button" class="cs-chip" ' + ctx.act("voice.output") + ">" + I("volume", 14) + esc(s.voice.output) + "</button>" +
      ctx.sel.bots().slice(0, 5).map((x) => '<button type="button" class="cs-vbot" aria-pressed="' + (x.id === b.id) + '" aria-label="Talk to ' + esc(x.name) + '" ' + ctx.act("voice.switchBot", { bot: x.id }) + ">" + C.face(ctx, x, 30) + "</button>").join("") + "</div>";
    return '<div class="cs-voice" ' + C.feat(ctx) + ' style="' + C.botTone(b).style + '"><div class="cs-voice-bg" aria-hidden="true"></div>' + '<header class="cs-voice-h">' + C.backAct(ctx, "Close voice") + "<span>" + esc(b.name) + "</span></header>" + orb +
      '<h1 class="cs-vstate">' + esc(label) + "</h1>" + caps + main + opts + '<p class="cs-vnote">' + I("shield", 14) + "Voice never approves anything. Approvals always need a tap.</p></div>";
  }

  Sim.extendLook("c", { screens: { call, "war-room": warRoom, "an-sms": sms, voice } });
})();
