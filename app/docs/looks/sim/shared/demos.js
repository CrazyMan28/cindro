// "Show me" demos: how to land on every feature, overlay and flow step of the inventory.
//   Sim.showMe(featureId)       switch platform if needed, set up state, go to the screen, highlight
//   Sim.showOverlay(overlayId)  open an overlay on a sensible base screen with believable params
//   Sim.demoFor(featureId)      the resolved demo { platform, screen, params, run, then }
//   Sim.flowStep(flowId, i)     go to one step of a flow (steps start with "screen-id:" when they can)
// Every demo only calls Sim.act, so a look never needs to know about this file.
(function () {
  "use strict";
  const Sim = window.Sim;
  const inv = () => Sim.inventory;

  // Default params for screens that are about one bot.
  const SCREEN_PARAMS = {
    chat: { bot: "cindro" }, "chat-plan": { bot: "forge" }, "chat-coding": { bot: "forge" }, "chat-coworker": { bot: "pilot" },
    "bot-panel": { bot: "atlas" }, "bot-studio": { bot: "forge" }, "stage-computer": { bot: "pilot" }, "stage-code": { bot: "forge" },
    "stage-browser": { bot: "scout" }, "stage-app": { bot: "scout" }, "stage-canvas": { bot: "cindro" }, "stage-replay": { bot: "forge", job: "j-build" },
    voice: { bot: "cindro" }, call: {}, lens: {},
  };
  Sim.screenParams = (id) => Object.assign({}, SCREEN_PARAMS[id] || {});

  // Overlays: base screen, platform (when it only exists on one), and the actions that open it with real state.
  const O = {
    "connection-banner": { base: "home", run: [["overlay.open", { id: "connection-banner", params: { kind: "status" } }]] },
    "error-card": { base: "home", run: [["error.show", { code: "bad_request" }]] },
    "approval-sheet": { base: "inbox-needs-you", run: [["approval.open", { id: "a-email" }]] },
    "stop-everything": { base: "home", run: [["overlay.open", { id: "stop-everything" }]] },
    "lock-gate": { base: "home", platform: "windows", run: [["lock.desktop", { on: true }]] },
    "driving-overlay": { base: "chat-coworker", platform: "windows", run: [["driving.demo"], ["overlay.open", { id: "driving-overlay" }]] },
    "consent-prompt": { base: "chat-coworker", platform: "windows", run: [["coworker.askRealScreen"]] },
    "win-tray-menu": { base: "home", platform: "windows", run: [["tray.open"]] },
    "win-toast": { base: "home", platform: "windows", run: [["win.focus", { on: false }], ["demo.notify"]] },
    "summon-bar": { base: "win-desktop", platform: "windows", run: [["summon.open"]] },
    "popout-card": { base: "home", platform: "windows", run: [["liveCard.popout", { id: "lc-bh" }]] },
    "pair-sheet": { base: "set-devices", platform: "windows", run: [["pair.start", { kind: "phone" }]] },
    "browser-signin": { base: "set-accounts", run: [["account.connect", { id: "canvas" }]] },
    "slash-menu": { base: "chat", run: [["chat.input", { bot: "cindro", value: "/" }]] },
    "hire-sheet": { base: "bots", run: [["hire.open"]] },
    "mode-chip": { base: "home", run: [["overlay.open", { id: "mode-chip" }]] },
    "confirm-sheet": { base: "set-devices", run: [["device.remove", { id: "build-box" }]] },
    "coach-tour": { base: "home", run: [["tour.start"]] },
    "about-device": { base: "set-this-device", run: [["overlay.open", { id: "about-device" }]] },
    "file-offer": { base: "chat", params: { bot: "forge" }, run: [["file.offer"]] },
    "call-screening": { base: "inbox-messages", run: [["call.screen"]] },
    "an-shade": { base: "home", platform: "android", run: [["shade.open"]] },
    "an-lock-approval": { base: "home", platform: "android", run: [["phone.lock", { on: true }], ["overlay.open", { id: "an-lock-approval", params: { id: "a-email" } }]] },
    "an-fingerprint": { base: "set-routines", platform: "android", run: [["proof.request", { reason: "Edit \"Morning brief\"" }]] },
    "an-unlock-desktop": { base: "home", platform: "android", run: [["lock.desktop", { on: true }], ["lock.withPhone"], ["unlock.open"]] },
    "an-qs-tile": { base: "home", platform: "android", run: [["qs.tap"]] },
    "an-share-target": { base: "home", platform: "android", run: [["share.open"]] },
    "an-incoming-call": { base: "home", platform: "android", run: [["call.incoming", { bot: "echo" }]] },
  };
  Sim.overlayDemos = O;

  // Feature overrides. Anything not listed lands on its inventory screen (or overlay demo).
  const setup = { run: [["setup.start", { branch: "fresh" }]] };
  const offlineChat = (platform) => ({ platform, screen: "chat", params: { bot: "cindro" }, run: [["conn.offline", { on: true }], ["chat.send", { bot: "cindro", text: "Book the table for Friday" }], ["chat.send", { bot: "cindro", text: "And tell Dana" }]], then: [[3500, "conn.offline", { on: false }]] });
  const F = {
    X1: { overlay: "error-card", run: [["error.show", { code: "bad_request" }]] },
    X2: { screen: "set-remote-machines", run: [["vm.restart", { vm: "vm-104" }]] },
    X3: { overlay: "error-card", run: [["error.show", { code: "forbidden" }]] },
    X4: offlineChat(),
    X5: { screen: "set-permissions", run: [["policy.mode", { mode: "Run everything" }]] },
    X6: { screen: "chat", params: { bot: "cindro" }, run: [["conn.offline", { on: true }]], then: [[2500, "conn.offline", { on: false }]] },
    X8: { platform: "android", screen: "an-more", run: [["overlay.open", { id: "about-device" }]] },
    X9: { screen: "home", run: [["conn.unreachable", { on: true }]] },
    "A.desktop-lock": { platform: "windows", run: [["lock.desktop", { on: true }]] },
    "A.onboarding": setup, "P.first-chat-setup": setup, "P.secure-key-cards": setup, "P.pick-brain-signin": setup, "P.connector-cards": setup,
    "A.bots-team": { screen: "bots" },
    "A.coding-agents": { screen: "set-devices", params: { device: "thinkpad" } },
    "A.notes": { screen: "bot-panel", params: { bot: "atlas", tab: "library", sub: "notes" } },
    "A.memory": { screen: "bot-panel", params: { bot: "atlas", tab: "library", sub: "memory" } },
    "A.files-workspaces": { screen: "bot-panel", params: { bot: "forge", tab: "library", sub: "files" } },
    "C.mobile-workspace": { platform: "android", screen: "bot-panel", params: { bot: "forge", tab: "library", sub: "files" } },
    "C.action-history": { screen: "bot-panel", params: { bot: "atlas", tab: "activity" } },
    "A.phone-calls": { screen: "inbox-messages", params: { filter: "calls" } },
    "P.inbox-capture": { screen: "inbox-messages", params: { filter: "captures" } },
    "A.updates": { screen: "set-updates", run: [["update.check"]] },
    "C.reconnect-auth": { platform: "android", screen: "home", run: [["conn.identity", { on: true }]] },
    "C.capability-tiers": { platform: "android", screen: "set-routines", run: [["proof.request", { reason: "Edit \"Morning brief\"" }]] },
    "C.lockscreen-approval": { platform: "android", screen: "home", run: [["phone.lock", { on: true }], ["approval.new"]] },
    "C.desktop-unlock-2fa": { platform: "android", screen: "home", run: [["lock.desktop", { on: true }], ["lock.withPhone"], ["unlock.open"]] },
    "C.fcm-push": { platform: "android", run: [["app.close"]], then: [[900, "demo.notify", { title: "Forge finished: build fixed", text: "All 214 tests pass" }], [2400, "shade.open"]] },
    "C.offline-outbox": offlineChat("android"),
    "N.offline-outbox": offlineChat("windows"),
    "P.offline-state": { screen: "home", run: [["conn.offline", { on: true }]] },
    "C.wake-word": { platform: "android", screen: "voice", run: [["voice.wakeWord", { on: true }]], then: [[1200, "voice.sayHey"]] },
    "C.voice-ptt": { platform: "android", screen: "voice" },
    "C.live-mirror-remote-drive": { platform: "android", screen: "stage-computer", params: { bot: "pilot" } },
    "C.jobs-questions-coding": { platform: "android", screen: "chat-coding", params: { bot: "forge" } },
    "C.tasks-queue-schedules": { platform: "android", screen: "set-routines" },
    "C.memory-skills-agents-notes": { platform: "android", screen: "set-memory" },
    "C.team-proactive-modes-connectors": { platform: "android", screen: "bots", run: [["hire.open"]] },
    "C.config-tools-devices": { platform: "android", screen: "set-devices", run: [["device.remove", { id: "pixel" }]] },
    "C.signed-approvals": { platform: "android", screen: "inbox-needs-you", run: [["approval.open", { id: "a-email" }]] },
    "C.file-offers": { screen: "chat", params: { bot: "forge" }, run: [["file.offer"]] },
    "N.global-hotkey": { platform: "windows", screen: "win-desktop", run: [["summon.open"]] },
    "N.tray-icon": { platform: "windows", run: [["tray.open"]] },
    "N.desktop-notifications": { platform: "windows", run: [["win.focus", { on: false }], ["demo.notify", { title: "Forge finished: build fixed", text: "All 214 tests pass" }]] },
    "N.scheduled-reminders": { platform: "windows", run: [["sim.reminder"]] },
    "N.takeover-driving-overlay": { platform: "windows", screen: "chat-coworker", params: { bot: "pilot" }, run: [["coworker.askRealScreen"]], then: [[1400, "consent.allow"]] },
    "N.driving-demo": { platform: "windows", screen: "chat-coworker", params: { bot: "pilot" }, run: [["driving.demo"]] },
    "N.windows-local-consent": { platform: "windows", screen: "chat-coworker", params: { bot: "pilot" }, run: [["coworker.askRealScreen"]] },
    "N.chrome-extension-guide": { platform: "windows", screen: "set-devices", run: [["pair.start", { kind: "browser" }]] },
    "N.devices-and-pairing": { platform: "windows", screen: "set-devices", run: [["pair.start", { kind: "phone" }]] },
    "N.widget-popout": { platform: "windows", run: [["liveCard.popout", { id: "lc-bh" }]] },
    "N.google-oauth-loopback": { screen: "set-accounts", run: [["account.connect", { id: "google" }]] },
    "N.clipboard-image-paste": { screen: "chat", params: { bot: "cindro" }, run: [["chat.pasteImage", { bot: "cindro" }]] },
    "N.voice-dictation": { screen: "chat", params: { bot: "cindro" }, run: [["chat.dictate", { bot: "cindro" }]] },
    "N.window-modes-windows": { platform: "windows", screen: "dock", run: [["win.dock", { mode: "docked" }]] },
    "N.window-modes-linux": { platform: "windows", screen: "dock", run: [["win.dock", { mode: "docked" }]] },
    "N.lock-gate-security": { platform: "windows", run: [["lock.desktop", { on: true }]] },
    "N.system-stats": { screen: "home", run: [["ui.level", { level: "detailed" }]] },
    "N.launch-flags-and-diagnostics": { screen: "set-updates", run: [["ui.level", { level: "detailed" }]] },
    "N.rpc-team-jobs-ops": { screen: "set-bots", run: [["ui.level", { level: "detailed" }]] },
    "N.daemon-connect-local": { run: [["wake.play", { next: "home" }]] },
    "P.boot-sequence": { run: [["wake.play", { next: "home" }]] },
    "P.approval-fingerprint": { platform: "windows", screen: "inbox-needs-you", run: [["approval.open", { id: "a-email" }]] },
    "P.emergency-stop": { screen: "home", run: [["overlay.open", { id: "stop-everything" }]] },
    "C.emergency-stop": { platform: "android", screen: "an-more" },
    "P.modes": { screen: "home", run: [["overlay.open", { id: "mode-chip" }]] },
    "P.notifications": { screen: "now", then: [[1200, "demo.notify", { title: "Forge finished: build fixed", text: "All 214 tests pass" }]] },
    "P.no-dead-ends": { screen: "chat-coding", params: { bot: "forge" }, run: [["sim.laptopNotReady"]] },
    "P.global-search": { screen: "lens", params: { q: "monitor" } },
    "P.simple-detailed": { screen: "chat", params: { bot: "cindro" }, run: [["ui.level", { level: "detailed" }]] },
    "M.agent-phone-inapp-calls": { platform: "android", screen: "home", run: [["call.incoming", { bot: "echo" }]] },
    "M.call-screening-live": { screen: "inbox-messages", run: [["call.screen"]] },
    "M.slash-palette-quick-switcher": { screen: "chat", params: { bot: "cindro" }, run: [["chat.input", { bot: "cindro", value: "/" }]] },
    "M.subagent-tree": { screen: "chat-coding", params: { bot: "forge", helpers: true } },
    "M.war-room-conference": { screen: "war-room" },
    "C.bg-connection-service": { platform: "android", screen: "home", run: [["shade.open"]] },
    "C.routed-notifications": { platform: "android", screen: "home", run: [["shade.open"]] },
    "C.launcher-preview-widget": { platform: "android", run: [["app.close"]] },
    "C.live-widgets-home": { platform: "android", run: [["app.close"]] },
    "C.bot-face-widget": { platform: "android", run: [["app.close"]] },
    "C.deep-links": { platform: "android", run: [["app.close"]] },
  };
  Sim.featureDemos = F;

  // A plain OS notification for demos (Windows toast / Android heads-up and shade).
  Sim.on("demo.notify", (s, p) => {
    Sim.notify({ key: "demo-" + Sim.uid("n"), kind: p.kind || "urgent", channel: p.channel || "Updates", bot: p.bot || "forge", title: p.title || "Forge finished: build fixed", text: p.text || "All 214 tests pass. Want the summary?",
      actions: [{ label: "Open", act: "nav.go", arg: { screen: "chat", params: { bot: p.bot || "forge" } } }] });
  });

  const platformsOf = (str) => {
    const t = String(str || "W L A");
    const out = [];
    if (/\bW\b|\bL\b/.test(t)) out.push("windows");
    if (/\bA\b/.test(t)) out.push("android");
    return out.length ? out : ["windows", "android"];
  };
  Sim.featurePlatforms = (f) => platformsOf(f.platforms);

  // Resolve a demo for one feature.
  Sim.demoFor = function (id) {
    const f = inv().features.find((x) => x.id === id); if (!f) return null;
    const o = F[id] || {};
    const where = (f.where && f.where.screen) || "home";
    const isOverlay = inv().overlays.some((x) => x.id === where);
    let d;
    if (o.overlay || (isOverlay && !o.screen && !o.run)) {
      const oid = o.overlay || where, od = O[oid] || { base: "home", run: [["overlay.open", { id: oid }]] };
      d = { screen: od.base, params: od.params || Sim.screenParams(od.base), run: o.run || od.run, then: o.then || [], platform: o.platform || od.platform, overlay: oid };
    } else {
      const screen = o.screen || (isOverlay ? (O[where] ? O[where].base : "home") : where);
      d = { screen, params: o.params || Sim.screenParams(screen), run: o.run || [], then: o.then || [], platform: o.platform, overlay: isOverlay ? where : null };
    }
    const allowed = platformsOf(f.platforms);
    if (!d.platform) {
      const cur = Sim.state.meta.platform;
      const sc = inv().screens.find((x) => x.id === d.screen);
      const ok = (p) => allowed.includes(p) && (!sc || sc.platforms.includes(p));
      d.platform = ok(cur) ? cur : ["windows", "android"].find(ok) || cur;
    }
    d.feature = id;
    return d;
  };

  // Put the world back to something calm before a demo, so one demo never hides the next.
  let demoEpoch = 0;
  function calm(s, keep) {
    demoEpoch++;
    if (s.wake.state === "playing") s.wake.state = "done";
    if (s.sim.unreachable && keep !== "X9") Sim.act("conn.unreachable", { on: false });
    if (s.sim.offline && !/offline|X4|X6/.test(keep)) Sim.act("conn.offline", { on: false });
    if (s.lock.desktop) Sim.act("lock.desktop", { on: false });
    if (s.phone.locked) Sim.act("phone.unlock");
    if (s.driving.active) { s.driving.active = false; s.driving.demo = false; }
    if (s.conn.identityChanged) s.conn.identityChanged = false;
    if (s.setup.active && keep !== "setup") Sim.act("setup.end", { screen: s.ui.screen });
    s.phone.appOpen = true; s.sim.appClosed = false;
    if (s.win.state !== "shown") { s.win.state = "shown"; s.win.focused = true; }
    if (s.win.mode === "docked") s.win.mode = "float";
    s.ui.overlays = [];
  }

  function runList(list) { (list || []).forEach((r) => Sim.act(r[0], r[1] || {})); }
  function thenList(list) { const e = demoEpoch; (list || []).forEach((r) => Sim.later(r[0], () => { if (e === demoEpoch) Sim.act(r[1], r[2] || {}); })); }

  Sim.showMe = function (id) {
    const d = Sim.demoFor(id); if (!d) return false;
    const s = Sim.state;
    const isSetup = (d.run || []).some((r) => r[0] === "setup.start");
    calm(s, isSetup ? "setup" : id);
    if (d.platform && d.platform !== s.meta.platform) Sim.act("platform.set", { platform: d.platform });
    const startsElsewhere = (d.run || []).some((r) => ["setup.start", "wake.play", "app.close"].includes(r[0]));
    if (!startsElsewhere && d.screen) Sim.act("nav.go", { screen: d.screen, params: d.params || {} });
    runList(d.run); thenList(d.then);
    s.ui.highlight = { feature: id, until: Date.now() + 4500 };
    setTimeout(Sim.changed, 4600);
    Sim.changed();
    return true;
  };

  Sim.showOverlay = function (oid) {
    const od = O[oid] || { base: "home", run: [["overlay.open", { id: oid }]] };
    const s = Sim.state;
    calm(s, oid === "lock-gate" ? "lock" : oid);
    const ov = inv().overlays.find((x) => x.id === oid);
    const want = od.platform || (ov && !ov.platforms.includes(s.meta.platform) ? ov.platforms[0] : null);
    if (want && want !== s.meta.platform) Sim.act("platform.set", { platform: want });
    Sim.act("nav.go", { screen: od.base, params: od.params || Sim.screenParams(od.base) });
    runList(od.run);
    return true;
  };

  // Go to a screen from a menu: switches platform when the screen only exists on the other one.
  Sim.goScreen = function (id, params) {
    const sc = inv().screens.find((x) => x.id === id); if (!sc) return false;
    const s = Sim.state;
    demoEpoch++;
    if (s.wake.state === "playing" && id !== "wake") s.wake.state = "done";
    if (s.sim.unreachable && id !== "core-unreachable") Sim.act("conn.unreachable", { on: false });
    if (id === "core-unreachable" && !s.sim.unreachable) { Sim.act("conn.unreachable", { on: true }); }
    if (!sc.platforms.includes(s.meta.platform)) Sim.act("platform.set", { platform: sc.platforms[0] });
    if (id === "an-home-screen") { Sim.act("app.close"); return true; }
    if (id === "setup-chat" && !s.setup.active) { Sim.act("setup.start", { branch: "fresh" }); Sim.act("wake.skip"); return true; }
    if (id === "wake") { Sim.act("wake.play", { next: "home" }); return true; }
    if (id === "dock") Sim.act("win.dock", { mode: "docked" });
    else if (s.win.mode === "docked") Sim.act("win.dock", { mode: "float" });
    if (s.win.state !== "shown" && id !== "win-desktop") Sim.act("win.show");
    if (s.meta.platform === "android") { s.phone.appOpen = true; s.sim.appClosed = false; }
    Sim.act("nav.go", { screen: id, params: params || Sim.screenParams(id) });
    return true;
  };

  // Flow steps: "screen-id: what happens" lands on that screen; others start the flow's first action.
  const FLOW_START = {
    "first-run-setup": [["setup.start", { branch: "fresh" }]],
    "first-run-android": [["platform.set", { platform: "android" }], ["setup.startPhone"]],
    "connect-client-pc": [["platform.set", { platform: "windows" }], ["nav.go", { screen: "connect" }]],
    "approve-command": [["approval.new"]],
    "start-stop-task": [["nav.go", { screen: "chat", params: { bot: "forge" } }]],
    "coding-task": [["nav.go", { screen: "chat-coding", params: { bot: "forge" } }]],
    "pair-phone-from-desktop": [["platform.set", { platform: "windows" }], ["nav.go", { screen: "set-devices" }], ["pair.start", { kind: "phone" }]],
    "stop-everything-flow": [["nav.go", { screen: "home" }], ["overlay.open", { id: "stop-everything" }]],
    "unlock-desktop-from-phone": [["platform.set", { platform: "windows" }], ["lock.desktop", { on: true }]],
    "watch-and-take-over": [["nav.go", { screen: "chat-coworker", params: { bot: "pilot" } }]],
    "phone-call": [["nav.go", { screen: "call" }]],
    "capture-and-route": [["platform.set", { platform: "android" }], ["nav.go", { screen: "home" }], ["share.open"]],
    "offline-and-reconnect": [["nav.go", { screen: "chat", params: { bot: "cindro" } }], ["conn.offline", { on: true }]],
    "hire-a-bot": [["nav.go", { screen: "bots" }], ["hire.open"]],
    "chief-of-staff": [["nav.go", { screen: "inbox-updates" }]],
    "summon-and-voice": [["platform.set", { platform: "windows" }], ["nav.go", { screen: "win-desktop" }], ["summon.open"]],
    "move-from-another-pc": [["setup.start", { branch: "found" }]],
    "plan-then-build": [["nav.go", { screen: "chat-plan", params: { bot: "forge" } }]],
    "homelab-question": [["nav.go", { screen: "inbox-needs-you" }]],
  };
  Sim.flowStarts = FLOW_START;
  Sim.flowStepScreen = function (step) {
    const m = /^([a-z0-9-]+):/.exec(String(step || "").trim());
    if (!m) return null;
    const id = m[1];
    if (inv().screens.some((x) => x.id === id)) return { kind: "screen", id };
    if (inv().overlays.some((x) => x.id === id)) return { kind: "overlay", id };
    return null;
  };
  Sim.flowStep = function (flowId, i) {
    const fl = inv().flows.find((x) => x.id === flowId); if (!fl) return false;
    const step = fl.steps[i];
    const t = Sim.flowStepScreen(step);
    calm(Sim.state, flowId === "offline-and-reconnect" ? "offline" : flowId);
    if (i === 0 || !t) { runList(FLOW_START[flowId] || []); return true; }
    if (t.kind === "overlay") return Sim.showOverlay(t.id);
    return Sim.goScreen(t.id);
  };
})();
