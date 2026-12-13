// The plain stand-in look. It draws every screen and overlay from the inventory with its live
// state and real buttons, so the engine can be tested before a designed look exists, and so a
// designed look can fall back to it for anything it has not drawn yet.
(function () {
  "use strict";
  const Sim = window.Sim;
  const esc = Sim.esc;

  // Buttons that really work on each screen and overlay: [label, action, arg].
  const TRY = {
    wake: [["Skip", "wake.skip"], ["Play again", "wake.play", { next: "home" }], ["Turn the wake off", "wake.off"]],
    connect: [["Run Cindro on this PC", "connect.mode", { mode: "host" }], ["Connect to my Cindro Core", "connect.mode", { mode: "client" }], ["Find my server", "connect.find"], ["Pick homebox", "connect.pick", { server: "homebox" }], ["Enter code 482913", "connect.code", { code: "482913" }], ["Wrong code", "connect.code", { code: "000000" }], ["Finish", "connect.finish"], ["Forget server", "connect.forget"], ["Server key changed", "connect.identity"]],
    "core-unreachable": [["Retry now", "conn.retry"], ["Find my server", "conn.findServer"], ["Open Tailscale", "conn.openTailscale"], ["Back online", "conn.unreachable", { on: false }]],
    "phone-pair-scanner": [["Allow camera", "scanner.allowCamera"], ["Deny camera", "scanner.denyCamera"], ["Scan the QR", "scanner.scan"], ["Type it instead", "scanner.type"], ["Submit homebox + 482913", "scanner.submit", { host: "homebox", code: "482913" }], ["Wrong network", "scanner.wrongNetwork"], ["Try again", "scanner.retry"]],
    "phone-setup": [["Allow", "phoneSetup.allow", { pin: "135790" }], ["Later", "phoneSetup.later"], ["Deny", "phoneSetup.deny"], ["No fingerprint set up", "phoneSetup.notEnrolled"], ["Fingerprint added", "phoneSetup.enrolled"], ["Finish", "phoneSetup.finish"]],
    home: [["Play the brief", "brief.play"], ["Pin Scout", "bot.pin", { id: "scout" }], ["Switch Simple / Detailed", "ui.level"], ["Open the mode chip", "overlay.open", { id: "mode-chip" }], ["Reorder: weather up", "liveCard.move", { id: "lc-weather", dir: "up" }]],
    now: [["Hold Fix the build", "job.hold", { id: "j-build" }], ["Resume it", "job.resume", { id: "j-build" }], ["Retry flights", "job.retry", { id: "j-flights" }], ["Stop Dana task", "job.stop", { id: "j-dana" }]],
    "an-more": [["About this device", "overlay.open", { id: "about-device" }], ["Lock the PC", "lock.desktop", { on: true }]],
    bots: [["Hire a bot", "hire.open"], ["Archive Ledger", "bot.archive", { id: "ledger" }], ["Restore Ledger", "bot.restore", { id: "ledger" }]],
    "bot-panel": [["Pin", "bot.pin", { id: "atlas" }], ["Activity", "ui.tab", { key: "panel", value: "activity" }], ["Tasks", "ui.tab", { key: "panel", value: "tasks" }], ["Library", "ui.tab", { key: "panel", value: "library" }], ["Add a note", "note.add", { bot: "atlas", title: "Offsite ideas", text: "Boat trip?" }]],
    "bot-studio": [["Body: star", "studio.edit", { field: "body", value: "star" }], ["Colour: orange", "studio.edit", { field: "color", value: "#f97316" }], ["Preview voice", "studio.previewVoice"], ["Save", "studio.save"]],
    chat: [["Send \"hi\"", "chat.send", { text: "Hi! What's on today?" }], ["Thursday works", "chat.chip", { text: "Thursday works" }], ["Paste an image", "chat.pasteImage"], ["Dictate", "chat.dictate"], ["Stop", "chat.stop"], ["Load earlier", "chat.loadEarlier"], ["Paste a key", "chat.send", { text: "my key is sk-proj-4f9QaXw2LmT8vB7nK3pZr1a3f" }]],
    "chat-plan": [["Plan mode", "chat.mode", { mode: "plan" }], ["Send a plan request", "chat.send", { text: "Add a dark mode switch" }]],
    "chat-coding": [["Allow", "job.allow", { id: "j-build" }], ["Deny", "job.deny", { id: "j-build" }], ["Steer", "job.steer", { id: "j-build", text: "Keep the old API" }], ["Stop", "job.stop", { id: "j-build" }], ["Laptop not ready", "sim.laptopNotReady"], ["Laptop offline", "device.laptopOffline"]],
    "chat-coworker": [["Start co-worker", "coworker.start", { bot: "pilot" }], ["No frames", "coworker.noFrames"], ["Ask for real screen", "coworker.askRealScreen"], ["Stop", "coworker.stop"]],
    "stage-computer": [["Take the controls", "stage.takeControl"], ["Give back", "stage.giveBack"], ["Open Notepad", "stage.openApp", { app: "Notepad" }], ["Click", "stage.click", { x: 300, y: 200 }]],
    "stage-code": [["Copy output", "chat.copy", { text: "214 passed" }], ["Commit", "job.commit", { id: "j-build" }], ["Open a pull request", "job.openPR", { id: "j-build" }]],
    "stage-browser": [["Back", "browser.back"], ["Reload", "browser.reload"], ["New tab", "browser.newTab"], ["Click a link", "browser.click"]],
    "stage-app": [["Reload", "app.reload"], ["Ask for a change", "app.askChange", { text: "Add a price alert" }], ["Break it", "app.error"]],
    "stage-canvas": [["Save weather to Home", "liveCard.save", { id: "lc-weather" }], ["Pop out", "liveCard.popout", { id: "lc-bh" }], ["Clear", "canvas.clear"]],
    "stage-replay": [["Play", "replay.play"], ["Pause", "replay.pause"], ["Step", "replay.step"], ["2×", "replay.speed", { x: 2 }]],
    "inbox-needs-you": [["Open Atlas's email", "approval.open", { id: "a-email" }], ["Answer 27 inch", "question.answer", { id: "q-size", answer: "27 inch" }], ["New approval", "approval.new"], ["Forge withdraws", "approval.withdraw", { id: "a-email" }]],
    "inbox-updates": [["Play the brief", "brief.play"], ["Mark seen", "update.seen"]],
    "inbox-messages": [["Screen a call", "call.screen"], ["Reply to Mom", "msg.reply", { id: "t-mom", text: "Love you!" }]],
    lens: [["Search \"monitor\"", "nav.go", { screen: "lens", params: { q: "monitor" } }]],
    call: [["Call Echo", "call.bot", { bot: "echo" }], ["Call me", "call.callMe"], ["Dial Dr. Lee", "call.dial", { bot: "echo", with: "Dr. Lee's office" }], ["Take over", "call.takeOver"], ["Mute", "call.mute"], ["End", "call.end"], ["Line busy", "call.fail"]],
    "war-room": [["Start a red alert", "warroom.start"], ["Conference", "warroom.conference"], ["Leave", "warroom.leave"]],
    "an-sms": [["Let Echo text", "sms.allowBot"], ["Open Mom", "sms.open", { thread: "s-mom" }], ["Allow texts", "sms.permission"]],
    voice: [["Hold to talk", "voice.holdStart"], ["Let go", "voice.holdEnd"], ["Interrupt", "voice.interrupt"], ["Hands-free", "voice.handsFree"], ["No mic", "voice.noMic"]],
    "win-desktop": [["Win+Space", "summon.open"], ["Start menu", "start.open"], ["Tray menu", "tray.open"]],
    dock: [["Float", "win.dock", { mode: "float" }], ["Dock right", "win.dock", { mode: "docked" }]],
    "an-home-screen": [["Open Cindro", "app.open"], ["Resize the weather widget", "widget.size", { id: "lc-weather" }]],
    "set-you": [["Dark", "settings.set", { key: "theme", value: "dark" }], ["Light", "settings.set", { key: "theme", value: "light" }], ["Follow system", "settings.set", { key: "theme", value: "system" }], ["Simple / Detailed", "ui.level"], ["Reduce motion", "settings.set", { key: "reducedMotion", value: "on" }], ["Ask Cindro instead", "settings.askCindro", { q: "How do I change my name?" }]],
    "set-modes": [["Focus for 1 h", "mode.switch", { name: "Focus", minutes: 60 }], ["Clear override", "mode.clearOverride"], ["Add Driving", "mode.add", { name: "Driving" }]],
    "set-voice": [["Hands-free", "voice.handsFree"]],
    "set-bots": [["Release a hold", "bot.release", { id: "h1" }], ["Link Atlas and Echo", "bot.link"]],
    "set-bot-brains": [["Forge chat: GPT-5 mini", "bot.brain", { id: "forge", part: "chat", value: "GPT-5 mini" }], ["Test", "bot.brainTest", { id: "forge" }], ["Use default", "bot.brainDefault", { id: "forge" }]],
    "set-memory": [["Add a memory", "memory.add", { text: "Sam likes window seats" }], ["Export", "memory.export"], ["Dreaming on/off", "memory.dreaming"]],
    "set-skills": [["Create /standup", "command.create", { name: "standup" }], ["Roll back pr-triage", "skill.rollback", { id: "sk-pr" }]],
    "set-routines": [["Run morning brief now", "routine.runNow", { id: "r-brief" }], ["Add a routine", "routine.add", { name: "Water the plants", when: "Sundays 10 am" }], ["New webhook", "routine.webhookNew", { id: "r-monitor" }]],
    "set-chief": [["Add a standing order", "settings.set", { key: "chief.order", value: "File receipts from Chase into Drive" }]],
    "set-accounts": [["Connect Canvas", "account.connect", { id: "canvas" }], ["GitHub app", "github.app"]],
    "set-tools": [["Add a tool connection", "tool.add"], ["Test Home Assistant", "tool.test", { id: "tc-ha" }], ["Make it fail", "tool.fail", { id: "tc-ha" }], ["Install Notion", "addon.install", { id: "notion" }]],
    "set-devices": [["Add a phone", "pair.start", { kind: "phone" }], ["Add a computer", "pair.start", { kind: "computer" }], ["Remove build-box", "device.remove", { id: "build-box" }], ["Install Cursor", "device.install", { id: "thinkpad", agent: "cursor" }]],
    "set-this-device": [["Run sharing setup again", "sharing.rerun"], ["Chrome goes stale", "chrome.stale"], ["Files: Allow", "lend.set", { key: "files", value: "on" }], ["About this device", "overlay.open", { id: "about-device" }]],
    "set-folders": [["Sync now", "folder.sync", { id: "f-forge" }], ["Choose a folder", "folder.choose"]],
    "set-phone-calls": [["Set up a phone line", "phoneline.setup"], ["Relay puck", "phoneline.puck"], ["Android permissions", "phoneline.androidGrant"]],
    "set-remote-machines": [["Restart vm-104", "vm.restart", { vm: "vm-104" }], ["Pair build-box", "remote.pair", { code: "482913" }], ["Screenshot", "remote.screenshot", { id: "build-box" }], ["Scout the fleet", "proxmox.scout"]],
    "set-permissions": [["Run everything (needs proof)", "policy.mode", { mode: "Run everything" }], ["Ask", "policy.mode", { mode: "Ask" }], ["Set a recovery PIN", "vault.recoveryPin", { pin: "135790" }], ["Add a rule", "policy.ruleAdd", { text: "Ask before deleting files" }]],
    "set-safety": [["Test the reviewer", "safety.test"], ["Run an evaluation", "safety.eval"], ["Roll back rules", "safety.rulesRollback"]],
    "set-security": [["Off switch for Pilot", "security.offSwitch", { bot: "pilot" }], ["Restore point", "security.restorePoint"], ["Block a site", "security.block", { site: "example-casino.com" }], ["Verify record", "security.verify"]],
    "set-vault": [["Add a secret", "vault.add", { name: "Stripe key", secret: "sk_live_abc123a3f" }], ["Export recovery kit", "vault.exportKit"], ["Sign in again", "signin.again", { id: "chatgpt" }]],
    "set-usage": [["Near the limit", "usage.nearLimit"], ["Check backup", "usage.backupCheck"]],
    "set-updates": [["Check for updates", "update.check"], ["Update now", "update.now"], ["Restart", "update.restart"], ["Self-test", "selftest.run"]],
    "custom-page": [["Refresh", "custom.refresh"], ["Core changes the page", "custom.change"], ["Empty", "custom.empty"]],
    // overlays
    "connection-banner": [["Retry now", "conn.retry"], ["Go offline", "conn.offline", { on: true }], ["Back online", "conn.offline", { on: false }], ["Pair again", "conn.pairAgain"]],
    "approval-sheet": [["Once", "approval.scope", { id: "a-email", scope: "Once" }], ["Approve", "approval.approve", { id: "a-email" }], ["Use recovery PIN", "approval.usePin", { id: "a-email" }], ["Deny", "approval.deny", { id: "a-email", note: "Not yet" }]],
    "stop-everything": [["STOP now", "stop.all"], ["Resume", "stop.resume"]],
    "lock-gate": [["Unlock with your phone", "lock.withPhone"], ["Wrong PIN", "lock.pin", { pin: "0000" }], ["PIN 1234", "lock.pin", { pin: "1234" }]],
    "driving-overlay": [["Stop", "driving.stop"]],
    "consent-prompt": [["Allow once", "consent.allow"], ["Always for Notepad", "consent.allow", { remember: true }], ["Deny", "consent.deny"]],
    "summon-bar": [["Listen", "summon.listen"], ["Send", "summon.send", { text: "What's next on my calendar?" }], ["Change shortcut", "summon.shortcut"], ["Close", "summon.close"]],
    "popout-card": [["Close", "liveCard.closePopout", { id: "lc-bh" }]],
    "pair-sheet": [["Phone", "pair.kind", { kind: "phone" }], ["Computer", "pair.kind", { kind: "computer" }], ["Browser", "pair.kind", { kind: "browser" }], ["New code", "pair.newCode"], ["The phone joins", "pair.simulateJoin"], ["Close", "pair.close"]],
    "browser-signin": [["Approve in the browser", "browser.approve"], ["Cancel", "browser.cancel"], ["Try again", "browser.retry"]],
    "slash-menu": [["/standup", "chat.slashPick", { bot: "cindro", item: "/standup" }]],
    "hire-sheet": [["Name: Penny", "hire.edit", { field: "name", value: "Penny" }], ["Hire", "hire.confirm"], ["Back", "hire.back"]],
    "mode-chip": [["Focus for 1 h", "mode.switch", { name: "Focus", minutes: 60 }], ["End the mode", "mode.end"]],
    "confirm-sheet": [["Confirm", "confirm.yes"], ["Cancel", "confirm.no"]],
    "coach-tour": [["Next", "tour.next"], ["Skip", "tour.skip"]],
    "file-offer": [["Open", "file.offerAction", { v: "open" }], ["Save", "file.offerAction", { v: "save" }], ["Share", "file.offerAction", { v: "share" }]],
    "call-screening": [["Take over", "screen.takeOver"], ["End", "screen.end"], ["Block", "screen.block"]],
    "an-lock-approval": [["Approve", "approval.approve", { id: "a-email" }], ["Deny", "approval.deny", { id: "a-email" }]],
    "an-fingerprint": [["Touch the sensor", "proof.touch"], ["Not recognised", "proof.fail"], ["Use device PIN", "proof.devicePin"], ["Cancel", "proof.cancel"]],
    "an-unlock-desktop": [["Approve with fingerprint", "unlock.approve"], ["Deny", "unlock.deny"]],
    "an-qs-tile": [["Long-press", "qs.longPress"], ["Close", "overlay.close", { id: "an-qs-tile" }]],
    "an-share-target": [["Send to Scout", "share.send", { bot: "scout" }]],
    "an-incoming-call": [["Accept", "call.accept"], ["Decline", "call.decline"], ["Reply with a text", "call.replyText"]],
    "error-card": [["Fix", "error.fix"], ["Dismiss", "error.dismiss"]],
    "about-device": [["Close", "overlay.close", { id: "about-device" }]],
  };
  Sim.debugTry = TRY;

  const tryButtons = (ctx, id) => (TRY[id] || []).map((t) => '<button type="button" class="dbg-btn" ' + ctx.act(t[1], t[2] || (/^(chat|job)\./.test(t[1]) && ctx.params.bot ? { bot: ctx.params.bot } : null)) + ">" + esc(t[0]) + "</button>").join("");
  const featureList = (ctx, it) => (it && it.features && it.features.length ? '<p class="dbg-feats">' + it.features.map((f) => '<span class="dbg-fid">' + esc(f) + "</span>").join(" ") + "</p>" : "");

  function botsRow(ctx) {
    return '<div class="dbg-bots">' + ctx.sel.bots().map((b) => { const a = ctx.sel.activity(b.id);
      return '<button type="button" class="dbg-bot" ' + ctx.go("bot-panel", { bot: b.id }) + ">" + ctx.faceFor(b, 40) + "<span><strong>" + esc(b.name) + '</strong><span class="dbg-act dbg-' + esc(a.tone) + '">' + esc(a.text) + "</span></span></button>"; }).join("") + "</div>";
  }
  function needsList(ctx) {
    const n = ctx.sel.needsYou();
    return "<h3>Needs you (" + n.length + ")</h3>" + (n.length ? '<ul class="dbg-list">' + n.map((x) => "<li>" + esc(x.title) + " " + (x.kind === "approval" ? '<button type="button" class="dbg-btn" ' + ctx.act("approval.open", { id: x.id }) + ">Open</button>" : x.kind === "question" ? x.ref.options.map((o) => '<button type="button" class="dbg-btn" ' + ctx.act("question.answer", { id: x.id, answer: o }) + ">" + esc(o) + "</button>").join("") : "") + "</li>").join("") + "</ul>" : "<p>Nothing needs you.</p>");
  }
  function msgHTML(ctx, m, bot) {
    if (m.kind === "marker") return '<div class="dbg-marker" data-key="m-' + esc(m.id) + '">' + esc(m.text) + "</div>";
    if (m.kind === "thinking") return '<div class="dbg-aside" data-key="m-' + esc(m.id) + '">' + (m.done ? "Thought for " + m.seconds + "s" : "Thinking… " + (m.seconds || 0) + "s") + "</div>";
    if (m.kind === "tool") return ctx.detailed ? '<div class="dbg-aside" data-key="m-' + esc(m.id) + '">' + ctx.icon("wand", 14) + " " + esc(m.tool) + (m.state ? " · " + esc(m.state) : "") + "</div>" : "";
    if (m.kind === "note") return '<div class="dbg-aside" data-key="m-' + esc(m.id) + '">' + esc(m.text) + "</div>";
    if (m.kind === "card") { const c = m.card || {}; return '<div class="dbg-card" data-key="m-' + esc(m.id) + '"><strong>Card: ' + esc(c.type) + "</strong> " + esc(c.text || c.ref || c.job || "") + (c.type === "approval" ? ' <button type="button" class="dbg-btn" ' + ctx.act("approval.open", { id: c.ref }) + ">Open</button>" : "") + (c.type === "question" ? (ctx.sel.question(c.ref) || { options: [] }).options.map((o) => '<button type="button" class="dbg-btn" ' + ctx.act("question.answer", { id: c.ref, answer: o }) + ">" + esc(o) + "</button>").join("") : "") + "</div>"; }
    const me = m.from === "me";
    return '<div class="dbg-msg' + (me ? " me" : "") + '" data-key="m-' + esc(m.id) + '"><p>' + esc(m.text || "") + (m.streaming ? "▍" : "") + "</p>" +
      (m.attachments && m.attachments.length ? '<p class="dbg-small">' + m.attachments.map((a) => esc(a.name || a.kind)).join(", ") + "</p>" : "") +
      (me && m.state ? '<p class="dbg-small">' + esc(m.state === "waiting" ? "Waiting to send" : m.state) + "</p>" : "") +
      (!me && m.text ? '<button type="button" class="dbg-link" ' + ctx.copy(m.text) + ">Copy</button>" : "") +
      (m.chips ? '<div class="dbg-chips">' + m.chips.map((c) => '<button type="button" class="dbg-btn" ' + ctx.act("chat.chip", { bot, text: c }) + ">" + esc(c) + "</button>").join("") + "</div>" : "") + "</div>";
  }
  function chatHTML(ctx) {
    const bot = ctx.params.bot || Sim.currentBot(ctx.state), c = ctx.sel.chat(bot), b = ctx.sel.bot(bot);
    if (!c || !b) return "<p>No chat.</p>";
    const a = ctx.sel.activity(bot);
    return '<div class="dbg-chathead">' + ctx.faceFor(b, 36) + "<div><strong>" + esc(b.name) + '</strong><span class="dbg-act dbg-' + esc(a.tone) + '">' + esc(a.text) + "</span></div></div>" +
      '<div class="dbg-thread" data-autoscroll="thread-' + esc(bot) + '">' + c.messages.map((m) => msgHTML(ctx, m, bot)).join("") + "</div>" +
      (c.attachments && c.attachments.length ? '<p class="dbg-small">Attached: ' + c.attachments.map((x) => esc(x.name || x.kind) + ' <button type="button" class="dbg-link" ' + ctx.act("chat.removeAttachment", { bot, id: x.id }) + ">Remove</button>").join(" ") + "</p>" : "") +
      '<form class="dbg-composer" ' + ctx.act("chat.send", { bot }) + '><label class="dbg-sr" for="dbg-in-' + esc(bot) + '">Message ' + esc(b.name) + '</label><textarea id="dbg-in-' + esc(bot) + '" name="text" rows="2" data-enter ' + ctx.input("chat.input", { bot }) + ' placeholder="Message ' + esc(b.name) + '">' + esc(c.draft || "") + '</textarea><button type="submit" class="dbg-btn dbg-primary">' + (b.rt.streaming ? "Queue" : "Send") + "</button></form>";
  }
  function setupHTML(ctx) {
    const st = ctx.state.setup;
    const card = (c) => {
      const open = c.status === "open";
      let h = '<div class="dbg-card dbg-scard dbg-' + esc(c.status) + '" data-key="sc-' + esc(c.id) + '" data-card-type="' + esc(c.type) + '"><strong>' + esc(c.title || c.type) + "</strong>" + (c.text ? "<p>" + esc(c.text) + "</p>" : "");
      if (c.code) h += '<p class="dbg-code">' + esc(c.code) + "</p>";
      if (c.hint) h += '<p class="dbg-small">' + ctx.icon("lock", 14) + " " + esc(c.hint) + "</p>";
      (c.rows || []).forEach((r) => { h += '<p class="dbg-small">' + esc(r.label) + ": " + esc(r.value || "") + "</p>"; });
      ["chips", "toggles", "bots", "voices", "chatty"].forEach((k) => { if (c[k]) h += '<div class="dbg-chips">' + c[k].map((x) => '<button type="button" class="dbg-btn" aria-pressed="' + !!x.on + '" ' + ctx.act("setup.toggle", { card: c.id, key: x.key }) + (open ? "" : " disabled") + ">" + esc(x.label || x.name || x.key) + "</button>").join("") + "</div>"; });
      if (c.proof) h += '<p class="dbg-ok">' + esc(c.proof) + "</p>";
      if (c.error) h += '<p class="dbg-err">' + esc(typeof c.error === "string" ? c.error : c.error.text || "") + "</p>";
      if (c.saved) h += '<p class="dbg-ok">Saved (…' + esc(c.saved.tail || "") + ")</p>";
      if (open && (c.type === "name" || c.type === "vault")) {
        const fid = c.type === "name" ? "name" : "secret";
        h += '<form ' + ctx.act("setup.pick", { card: c.id, v: c.buttons[0] ? c.buttons[0].v : "ok" }) + '><label class="dbg-sr" for="f-' + esc(c.id) + '">' + (fid === "name" ? "Your name" : "Secret") + '</label><input id="f-' + esc(c.id) + '" name="' + fid + '" type="' + (fid === "secret" ? "password" : "text") + '" autocomplete="off" placeholder="' + (fid === "name" ? "Your name" : "Paste it here") + '"></form>';
      }
      h += '<div class="dbg-chips">' + (c.buttons || []).map((b) => '<button type="button" class="dbg-btn' + (b.kind === "primary" ? " dbg-primary" : "") + '" data-v="' + esc(b.v) + '" ' + ctx.act("setup.pick", { card: c.id, v: b.v }) + (open && !b.disabled ? "" : " disabled") + ">" + esc(b.label) + "</button>").join("") + "</div>";
      return h + "</div>";
    };
    return '<div class="dbg-setup"><div class="dbg-dots" role="list">' + (st.dotNames || ["Brain", "Accounts", "Devices", "Phone", "Bots"]).map((n, i) => '<button type="button" role="listitem" class="dbg-btn" ' + ctx.act("setup.dot", { i }) + ">" + esc(n) + " " + Math.round((st.dots[i] || 0) * 100) + "%</button>").join("") + (st.later.length ? '<button type="button" class="dbg-btn" ' + ctx.act("setup.tray") + ">Finish setup (" + st.later.length + ")</button>" : "") + "</div>" +
      '<div class="dbg-thread" data-autoscroll="setup">' + st.log.map((it) => it.kind === "card" ? card(it.card) : '<div class="dbg-msg' + (it.kind === "me" ? " me" : "") + (it.kind === "note" ? " note" : "") + '" data-key="sl-' + esc(it.id) + '"><p>' + esc(it.text || "") + (it.typing ? "…" : "") + "</p></div>").join("") + "</div>" +
      (st.activity ? '<p class="dbg-small">' + esc(st.activity) + (st.wait ? "…" : "") + "</p>" : "") +
      '<div class="dbg-chips">' + (st.tries || []).map((t) => '<button type="button" class="dbg-btn" ' + ctx.act("setup.send", { text: t.text }) + ">Try: " + esc(t.label) + "</button>").join("") + "</div>" +
      '<form class="dbg-composer" ' + ctx.act("setup.send") + '><label class="dbg-sr" for="dbg-setup-in">Message Cindro</label><input id="dbg-setup-in" name="text" autocomplete="off" placeholder="Message Cindro"><button type="submit" class="dbg-btn dbg-primary">Send</button></form></div>';
  }
  function live(ctx, id) {
    const s = ctx.state;
    if (/^chat/.test(id)) return chatHTML(ctx);
    if (id === "setup-chat") return setupHTML(ctx);
    if (id === "wake") return '<ol class="dbg-list">' + s.wake.steps.map((t, i) => "<li>" + esc(t) + " · " + (i < s.wake.step ? "done" : i === s.wake.step && s.wake.state === "playing" ? "working…" : "waiting") + "</li>").join("") + "</ol>" + (s.wake.error ? '<p class="dbg-err">' + esc(s.wake.error) + ' <button type="button" class="dbg-btn" ' + ctx.act("wake.fix") + ">Fix</button></p>" : "");
    if (id === "home") return '<h2 class="dbg-greet">' + esc(ctx.sel.greeting()) + "</h2>" + needsList(ctx) + "<h3>Bots</h3>" + botsRow(ctx);
    if (id === "bots") return botsRow(ctx);
    if (id === "inbox-needs-you") return needsList(ctx);
    if (id === "now") return '<ul class="dbg-list">' + s.jobs.map((j) => "<li>" + esc(j.title) + " · " + esc(j.state) + "</li>").join("") + "</ul>";
    if (id === "phone-setup") return '<ol class="dbg-list">' + s.phoneSetup.steps.map((x, i) => "<li" + (i === s.phoneSetup.step ? ' aria-current="step"' : "") + "><strong>" + esc(x.title) + "</strong> · " + esc(x.state) + "</li>").join("") + "</ol>" + (s.phoneSetup.done ? "<p>Done</p>" : "");
    if (id === "phone-pair-scanner") return "<p>Scanner: " + esc(s.scanner.state) + "</p>";
    if (id === "connect") return "<p>Connect: " + esc(s.connect.state) + (s.connect.error ? " · " + esc(s.connect.error) : "") + "</p>";
    if (id === "core-unreachable") return '<p class="dbg-err">cindro-core isn\'t reachable</p>';
    if (id === "lens") { const q = ctx.state.ui.view.search != null ? ctx.state.ui.view.search : ctx.params.q || ""; const r = ctx.sel.search(q); return '<label for="dbg-q">Search everything</label> <input id="dbg-q" type="search" value="' + esc(q) + '" ' + ctx.input("search.query") + ' autocomplete="off"><div>' + (r.query ? r.groups.map((g) => "<h3>" + esc(g.name) + "</h3><ul class=\"dbg-list\">" + g.items.map((x) => "<li>" + (x.go ? '<a href="#' + esc(x.go) + '" ' + ctx.go(x.go, x.params || {}) + ">" + esc(x.title) + "</a>" : esc(x.title)) + "</li>").join("") + "</ul>").join("") + '<p class="dbg-small">Searched: ' + esc(r.sources.join(", ")) + "</p>" : "<p>Type to search</p>") + "</div>"; }
    if (id === "set-permissions") { const p = ctx.pending("policy"); return "<p>Mode: <strong>" + esc(s.permissions.mode) + "</strong>" + (p ? ' · <span class="dbg-pend">' + (p.state === "waiting" ? "Waiting for your fingerprint…" : p.state === "needs-pin" ? "Set a recovery PIN to approve this" : "Enter your recovery PIN") + "</span>" : "") + "</p>"; }
    if (id === "about-device") return "<p>Only on the PC that runs Core: " + Sim.HOST_ONLY.map(esc).join(", ") + ". These rows are hidden here, not greyed.</p>";
    return "";
  }
  function screenGeneric(ctx) {
    const id = ctx.screen, it = ctx.info;
    return '<div class="dbg-page"><header class="dbg-head"><h1>' + esc(it ? it.name : id) + '</h1><p class="dbg-purpose">' + esc(it ? it.purpose : "") + "</p></header>" +
      '<section class="dbg-live">' + live(ctx, id) + "</section>" +
      (TRY[id] ? '<section><h3>Try it</h3><div class="dbg-chips">' + tryButtons(ctx, id) + "</div></section>" : "") +
      (it ? '<details class="dbg-more"><summary>What this screen shows (' + it.shows.length + ")</summary><ul>" + it.shows.map((x) => "<li>" + esc(x) + "</li>").join("") + "</ul><p><strong>States:</strong> " + esc((it.states || []).join(", ")) + "</p><p><strong>Actions:</strong> " + esc((it.actions || []).join(", ")) + "</p>" + featureList(ctx, it) + "</details>" : "") + "</div>";
  }
  function overlayGeneric(ctx) {
    const id = ctx.screen, it = ctx.info, s = ctx.state;
    let extra = "";
    if (id === "approval-sheet") { const a = ctx.sel.approval(ctx.params.id); if (a) extra = "<p><strong>" + esc(ctx.sel.bot(a.bot).name + " wants to " + Sim.fmt.lowerFirst(a.action)) + "</strong></p><p>" + esc(a.why || "") + "</p><p>State: " + esc(a.state) + (a.receipt ? " · " + esc(a.receipt) : "") + "</p>" + (a.state === "pin-entry" ? '<form ' + ctx.act("approval.pin", { id: a.id }) + '><label for="dbg-pin">Recovery PIN</label> <input id="dbg-pin" name="pin" inputmode="numeric" autocomplete="off"></form>' : ""); }
    if (id === "confirm-sheet" && s.confirm) extra = "<p><strong>" + esc(s.confirm.title) + "</strong></p><p>This will:</p><ul>" + s.confirm.thisWill.map((x) => "<li>" + esc(x) + "</li>").join("") + "</ul><p>" + esc(s.confirm.state) + "</p>";
    if (id === "error-card") { const e = Sim.errors[ctx.params.code]; if (e) extra = "<p><strong>" + esc(e.title) + "</strong></p><p>" + esc(e.text) + '</p><button type="button" class="dbg-btn dbg-primary" ' + ctx.act("error.fix", { code: ctx.params.code }) + ">" + esc(e.fix) + "</button>"; }
    if (id === "an-fingerprint" && s.proof) extra = "<p>" + esc(s.proof.reason) + " · " + esc(s.proof.state) + "</p>";
    if (id === "lock-gate") extra = "<p>Locked · " + esc(s.lock.state) + "</p>";
    if (id === "stop-everything") extra = '<ul>' + ctx.sel.stopPreview().map((x) => "<li>" + esc(x) + "</li>").join("") + '</ul><button type="button" class="dbg-btn dbg-stop" ' + ctx.hold("stop.all", null, "stop everything") + ">Hold to STOP</button>";
    if (id === "pair-sheet" && s.pair) extra = "<p>Code <strong>" + esc(s.pair.code) + "</strong> · " + esc(s.pair.state) + " · " + esc(Sim.fmt.left(s.pair.expiresAt)) + "</p>";
    if (id === "about-device") extra = live(ctx, id);
    const sticky = ["lock-gate", "driving-overlay", "an-incoming-call"].includes(id);
    return '<div class="dbg-ovwrap"' + (sticky ? "" : " data-backdrop") + '><div class="dbg-sheet"><h2>' + esc(it ? it.name : id) + '</h2><p class="dbg-purpose">' + esc(it ? it.purpose : "") + "</p>" + extra +
      '<div class="dbg-chips">' + tryButtons(ctx, id) + (sticky ? "" : '<button type="button" class="dbg-btn" ' + ctx.close(id) + ">Close</button>") + "</div>" +
      (it ? '<details class="dbg-more"><summary>What it shows</summary><ul>' + it.shows.map((x) => "<li>" + esc(x) + "</li>").join("") + "</ul></details>" : "") + "</div></div>";
  }

  const screens = { "*": screenGeneric };
  Sim.inventory.screens.forEach((x) => { if (x.id !== "an-home-screen" && x.id !== "win-desktop") screens[x.id] = screenGeneric; });
  const overlays = { "*": overlayGeneric };
  Sim.inventory.overlays.forEach((x) => { if (!["win-toast", "win-tray-menu", "an-shade"].includes(x.id)) overlays[x.id] = overlayGeneric; });

  function navHTML(ctx, vertical) {
    return '<nav class="dbg-nav' + (vertical ? " v" : "") + '" aria-label="Main">' + ctx.nav.map((n) => '<a href="#' + esc(n.id) + '" class="dbg-navi' + (n.active ? " on" : "") + '" ' + ctx.go(n.id) + (n.active ? ' aria-current="page"' : "") + ">" + ctx.icon(n.icon, 20) + "<span>" + esc(n.label) + "</span>" + (n.badge ? '<span class="dbg-badge">' + n.badge + "</span>" : "") + "</a>").join("") + "</nav>";
  }
  function titleBar(ctx) {
    const c = ctx.sel.connection(), m = ctx.sel.mode();
    return '<div class="dbg-title">' + ctx.face("#7c5cff", "circle", ctx.sel.face("cindro"), 22) + '<strong>Cindro</strong><button type="button" class="dbg-pill" ' + ctx.overlay("connection-banner", { kind: "status" }) + ">" + esc(c.text) + '</button><button type="button" class="dbg-pill" ' + ctx.overlay("mode-chip") + ">" + esc(m.text) + '</button><span class="dbg-grow"></span><button type="button" class="dbg-btn dbg-stop" ' + ctx.hold("stop.all", null, "stop everything") + ">STOP</button>" + ctx.windowButtons() + "</div>";
  }
  Sim.registerLook({
    id: "_debug", name: "the plain stand-in", theme: "auto",
    screens, overlays,
    frame: {
      windows(ctx, body) {
        if (ctx.chromeless) return '<div class="dbg-win">' + titleBar(ctx) + ctx.banners() + '<div class="dbg-main">' + body + "</div></div>";
        return '<div class="dbg-win">' + titleBar(ctx) + ctx.banners() + '<div class="dbg-cols">' + (ctx.compact ? "" : navHTML(ctx, true)) + '<div class="dbg-main">' + body + "</div></div>" + (ctx.compact ? navHTML(ctx, false) : "") + "</div>";
      },
      android(ctx, body) {
        return '<div class="dbg-phone">' + ctx.banners() + '<div class="dbg-main">' + body + "</div>" + (ctx.chromeless ? "" : navHTML(ctx, false)) + "</div>";
      },
    },
    css: `
.simx-device[data-look="_debug"] { --sim-bg:#ffffff; --sim-fg:#1b1b1f; --sim-muted:#575a64; --sim-line:#dcdde3; --sim-card:#f4f4f7; --sim-accent:#4b3fd6; }
[data-look-theme="dark"] .simx-device[data-look="_debug"] { --sim-bg:#16171b; --sim-fg:#ececf1; --sim-muted:#a8abb6; --sim-line:#2d2f36; --sim-card:#202227; --sim-accent:#a99dff; }
.dbg-win, .dbg-phone { display:flex; flex-direction:column; height:100%; background:var(--sim-bg); color:var(--sim-fg); font:14px/1.45 system-ui, sans-serif; }
.dbg-title { display:flex; align-items:center; gap:10px; height:44px; padding-left:12px; border-bottom:1px solid var(--sim-line); flex:none; }
.dbg-grow { flex:1; }
.dbg-pill { border:1px solid var(--sim-line); background:var(--sim-card); color:var(--sim-fg); border-radius:999px; padding:3px 10px; font:inherit; font-size:12px; cursor:pointer; }
.dbg-cols { display:flex; flex:1; min-height:0; }
.dbg-main { flex:1; min-height:0; overflow:auto; position:relative; }
.dbg-nav { display:flex; border-top:1px solid var(--sim-line); background:var(--sim-card); flex:none; }
.dbg-nav.v { flex-direction:column; width:180px; border-top:0; border-right:1px solid var(--sim-line); padding:8px; gap:2px; }
.dbg-navi { flex:1; display:flex; align-items:center; gap:8px; min-height:44px; padding:0 10px; color:var(--sim-fg); text-decoration:none; border-radius:8px; justify-content:center; font-size:13px; position:relative; }
.dbg-nav.v .dbg-navi { justify-content:flex-start; flex:none; }
.dbg-navi.on { background:color-mix(in srgb, var(--sim-accent) 18%, transparent); font-weight:600; }
.dbg-badge { background:#b42318; color:#fff; border-radius:999px; font-size:11px; padding:0 6px; }
.dbg-page { padding:18px 22px 40px; display:flex; flex-direction:column; gap:12px; }
.dbg-head h1 { margin:0; font-size:22px; }
.dbg-purpose { margin:4px 0 0; color:var(--sim-muted); }
.dbg-greet { margin:0; font-size:20px; }
.dbg-btn { min-height:34px; padding:0 12px; border:1px solid var(--sim-line); border-radius:8px; background:var(--sim-card); color:var(--sim-fg); font:inherit; font-size:13px; cursor:pointer; }
.dbg-btn[aria-pressed="true"] { border-color:var(--sim-accent); background:color-mix(in srgb, var(--sim-accent) 20%, transparent); }
.dbg-btn:disabled { opacity:.55; cursor:default; }
.simx-phone-screen .dbg-btn { min-height:44px; }
.dbg-primary { background:var(--sim-accent); color:var(--sim-bg); border-color:var(--sim-accent); }
.dbg-stop { background:#b42318; color:#fff; border-color:#b42318; font-weight:700; }
.dbg-link { border:0; background:none; color:var(--sim-accent); font:inherit; font-size:12px; cursor:pointer; padding:0; min-height:24px; }
.dbg-chips { display:flex; flex-wrap:wrap; gap:6px; margin-top:6px; }
.dbg-bots { display:grid; grid-template-columns:repeat(auto-fill, minmax(220px, 1fr)); gap:8px; }
.dbg-bot { display:flex; gap:10px; align-items:center; text-align:left; border:1px solid var(--sim-line); border-radius:12px; background:var(--sim-card); color:var(--sim-fg); padding:8px 10px; font:inherit; cursor:pointer; }
.dbg-bot span span, .dbg-chathead span { display:block; }
.dbg-act { font-size:12px; color:var(--sim-muted); }
.dbg-amber { color:#9a5b00; } [data-look-theme="dark"] .dbg-amber { color:#ffcf70; }
.dbg-red { color:#b42318; } [data-look-theme="dark"] .dbg-red { color:#ff9b8f; }
.dbg-list { padding-left:18px; }
.dbg-list li { margin:4px 0; }
.dbg-chathead { display:flex; gap:10px; align-items:center; }
.dbg-thread { display:flex; flex-direction:column; gap:6px; max-height:420px; overflow:auto; padding:8px; border:1px solid var(--sim-line); border-radius:10px; }
.simx-phone-screen .dbg-thread { max-height:300px; }
.dbg-msg { align-self:flex-start; max-width:80%; background:var(--sim-card); border-radius:12px; padding:6px 10px; }
.dbg-msg p { margin:0; white-space:pre-wrap; }
.dbg-msg.me { align-self:flex-end; background:color-mix(in srgb, var(--sim-accent) 22%, var(--sim-bg)); }
.dbg-msg.note, .dbg-aside { align-self:center; font-size:12px; color:var(--sim-muted); background:none; }
.dbg-marker { align-self:center; font-size:12px; font-weight:600; color:var(--sim-accent); border-top:1px solid var(--sim-accent); padding-top:2px; }
.dbg-card { border:1px dashed var(--sim-line); border-radius:10px; padding:8px 10px; }
.dbg-scard.dbg-done, .dbg-scard.dbg-later { opacity:.75; }
.dbg-code { font:700 22px ui-monospace, monospace; letter-spacing:2px; margin:4px 0; }
.dbg-small { font-size:12px; color:var(--sim-muted); margin:2px 0; }
.dbg-ok { color:#1f7a3e; margin:4px 0; } [data-look-theme="dark"] .dbg-ok { color:#7ee2a0; }
.dbg-err { color:#b42318; } [data-look-theme="dark"] .dbg-err { color:#ff9b8f; }
.dbg-pend { color:#9a5b00; font-weight:600; } [data-look-theme="dark"] .dbg-pend { color:#ffcf70; }
.dbg-composer { display:flex; gap:6px; align-items:flex-end; margin-top:8px; }
.dbg-composer textarea, .dbg-composer input, .dbg-scard input, .dbg-sheet input { flex:1; font:inherit; color:var(--sim-fg); background:var(--sim-bg); border:1px solid var(--sim-line); border-radius:8px; padding:8px; min-height:20px; }
.dbg-sr { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); }
.dbg-dots { display:flex; flex-wrap:wrap; gap:6px; margin-bottom:8px; }
.dbg-setup { display:flex; flex-direction:column; }
.dbg-more summary { cursor:pointer; color:var(--sim-muted); }
.dbg-feats { display:flex; flex-wrap:wrap; gap:4px; }
.dbg-fid { font:11px ui-monospace, monospace; border:1px solid var(--sim-line); border-radius:4px; padding:0 4px; }
.dbg-ovwrap { position:absolute; inset:0; background:rgba(0,0,0,.35); display:flex; align-items:center; justify-content:center; padding:16px; }
.dbg-sheet { background:var(--sim-bg); color:var(--sim-fg); border-radius:14px; padding:16px 18px; width:min(520px, 100%); max-height:90%; overflow:auto; box-shadow:0 12px 40px rgba(0,0,0,.35); font:14px/1.45 system-ui, sans-serif; }
.dbg-sheet h2 { margin:0 0 4px; font-size:18px; }
`,
  });
})();
