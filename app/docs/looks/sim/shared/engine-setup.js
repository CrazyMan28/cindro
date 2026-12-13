// Engine part 4: the wake, the first-run setup chat, the phone's pairing and setup stepper, the
// Windows "Connect this PC" flow. The setup chat follows the approved mockup
// (app/docs/reference/firstrun-mockup/setup-chat.html) step by step, but writes plain data into
// Sim.state.setup.log so every look can draw the cards its own way. See CONTRACT.md "Setup chat".
(function () {
  "use strict";
  const Sim = window.Sim, H = Sim.helpers, on = Sim.on;

  // ------------------------------------------------------------------ the wake (P.boot-sequence)
  let wakeRun = 0, wakeWaiter = null;
  on("wake.play", (s, p) => {
    const run = ++wakeRun;
    s.wake = { state: "playing", step: 0, steps: ["Finding Cindro Core on this PC", "Signing in", "Loading your bots"], error: null, next: p.next || "home", startedAt: s.clock.now };
    Sim.act("nav.go", { screen: "wake" });
    const stepOn = () => {
      if (run !== wakeRun || s.wake.state !== "playing") return;
      if (s.wake.step === 0 && s.conn.state === "unreachable") { s.wake.state = "error"; s.wake.error = "server-unreachable"; return; }
      if (s.wake.step === 1 && s.conn.noToken) { s.wake.state = "error"; s.wake.error = "no-token"; return; }
      s.wake.step++;
      if (s.wake.step >= s.wake.steps.length) { Sim.later(500, () => finishWake(s, run)); return; }
      Sim.later(700, stepOn);
    };
    Sim.later(700, stepOn);
  });
  function finishWake(s, run) {
    if (run !== wakeRun || s.wake.state === "done") return;
    s.wake.state = "done"; s.wake.step = s.wake.steps.length;
    H.happy(s, "cindro", 3000);
    Sim.act("nav.go", { screen: s.wake.next });
    if (wakeWaiter) { const w = wakeWaiter; wakeWaiter = null; w(); }
  }
  on("wake.skip", (s) => { s.wake.skipped = true; finishWake(s, wakeRun); });
  on("wake.retry", (s) => Sim.act("wake.play", { next: s.wake.next }));
  on("wake.fix", (s) => { if (s.wake.error === "no-token") { s.conn.noToken = false; Sim.toast("Signed in again", { kind: "ok" }); } Sim.act("wake.play", { next: s.wake.next }); });
  on("wake.off", (s) => { s.settings.wake = false; Sim.act("nav.go", { screen: "set-you" }); });
  const waitWake = () => new Promise((res) => { wakeWaiter = res; });

  // ------------------------------------------------------------------ setup chat plumbing
  const DOTS = ["Brain", "Accounts", "Devices", "Phone", "Bots"];
  let run = 0;
  let waiters = {};
  const laterFns = {};
  const S = () => Sim.state.setup;
  const sleep = (ms) => { const r = run; return Sim.sleep(ms).then(() => { if (r !== run) throw "stop"; }); };
  const LATER = { v: "later", label: "Later", kind: "later" };

  function add(item) { const it = Object.assign({ id: Sim.uid("sl"), at: Sim.now() }, item); S().log.push(it); Sim.changed(); return it; }
  function me(text) { return add({ kind: "me", text }); }
  function note(text, safe) { return add({ kind: "note", text, safe: !!safe }); }
  async function say(text, ms) {
    const m = add({ kind: "bot", text: "", typing: true });
    Sim.state.bots[0].rt.thinking = true;
    await sleep(ms != null ? ms : Math.min(900, 350 + text.length * 6));
    Sim.state.bots[0].rt.thinking = false;
    m.typing = false; m.text = text; Sim.changed();
    return m;
  }
  function card(c, dot) { return add({ kind: "card", card: Object.assign({ id: Sim.uid("sc"), status: "open", dot: dot == null ? null : dot, buttons: [], rows: [] }, c) }).card; }
  function act(text, wait) { S().activity = text; S().wait = !!wait; Sim.changed(); }
  function dot(i, v) { if (S().dots[i] < v) { S().dots[i] = v; Sim.changed(); } }
  function happy() { S().happyAt = Date.now(); H.happy(Sim.state, "cindro", 2500); }
  function proof(c, text) { c.proof = text; Sim.changed(); }
  function finish(c) { if (c.status !== "later") c.status = "done"; c.buttons = c.buttons.map((b) => Object.assign({}, b, { disabled: true })); Sim.changed(); }
  // Wait for setup.pick on this card. Resolves with the button's v (or "skipall").
  function pick(c) { return new Promise((res) => { waiters[c.id] = res; S().pending = c.id; Sim.changed(); }); }
  function later(c, name, fn, d) {
    c.status = "later"; c.buttons = c.buttons.map((b) => Object.assign({}, b, { disabled: true }));
    laterFns[name] = fn; S().later.push({ name, dot: d == null ? null : d });
    note(name + " moved to Finish setup. It's one tap away whenever you want it.");
  }
  const findCard = (id) => { const it = S().log.find((x) => x.kind === "card" && x.card.id === id); return it && it.card; };
  Sim.setupCard = findCard;

  on("setup.pick", (s, p) => {
    const c = findCard(p.card); if (!c) return;
    if (c.status === "done" || c.status === "later") { Sim.toast("Already done", { kind: "info" }); return; }
    const b = c.buttons.find((x) => x.v === p.v);
    if (b && b.disabled) return;
    const fields = Object.assign({}, p.fields || {});
    ["name", "secret", "provider"].forEach((k) => { if (p[k] != null) fields[k] = p[k]; });
    if (Object.keys(fields).length) c.fields = Object.assign({}, c.fields || {}, sanitize(fields));
    const w = waiters[c.id]; if (w) { delete waiters[c.id]; S().pending = Object.keys(waiters).pop() || null; w(p.v); }
  });
  // Secrets never land in state: a field called "secret" becomes { secretTail } only.
  function sanitize(f) { const o = {}; Object.keys(f).forEach((k) => { if (k === "secret") { const v = String(f[k] || "").trim(); o.secretTail = v ? v.slice(-3) : ""; o.hasSecret = !!v; } else o[k] = f[k]; }); return o; }
  on("setup.toggle", (s, p) => {
    const c = findCard(p.card); if (!c || c.status !== "open") return;
    const it = (c.chips || c.toggles || c.bots || c.voices || c.chatty || []).find((x) => x.key === p.key) ||
      (c.voices || []).find((x) => x.key === p.key) || (c.chatty || []).find((x) => x.key === p.key);
    if (!it) return;
    if (c.type === "uses") {
      const now = !it.on;
      if (it.key === "all") c.chips.forEach((x) => { x.on = now; }); else { it.on = now; if (!now) c.chips.find((x) => x.key === "all").on = false; }
      c.buttons[0].disabled = !c.chips.some((x) => x.on);
    } else if (c.type === "voice") {
      if (c.voices.includes(it)) { c.voices.forEach((x) => { x.on = x === it; }); c.playing = it.key; setTimeout(() => { if (c.playing === it.key) { c.playing = null; Sim.changed(); } }, 1600); }
      else c.chatty.forEach((x) => { x.on = x === it; });
    } else if (c.type === "perms" && p.demo) {
      it.demo = true; setTimeout(() => { it.demo = false; Sim.changed(); }, 3000);
    } else it.on = !it.on;
  });
  on("setup.input", (s, p) => { S().draft = String(p.value || ""); });
  on("setup.skipWake", () => Sim.act("wake.skip"));
  on("setup.dot", (s, p) => {
    const i = +p.i, cards = S().log.filter((x) => x.kind === "card" && x.card.dot === i);
    if (cards.length) { S().focus = { card: cards[cards.length - 1].card.id, at: Date.now() }; return; }
    const l = S().later.find((x) => x.dot === i);
    if (l) Sim.act("setup.reopen", { name: l.name }); else note(DOTS[i] + " comes up soon.");
  });
  on("setup.tray", () => {
    const c = card({ type: "tray", title: "Finish setup", chips: S().later.map((l, i) => ({ key: String(i), label: l.name })) });
    pick(c).then((v) => { finish(c); const l = S().later[+v]; if (l) Sim.act("setup.reopen", { name: l.name }); }).catch(() => {});
    c.buttons = S().later.map((l, i) => ({ v: String(i), label: l.name, kind: "chip" }));
  });
  on("setup.reopen", (s, p) => {
    const l = S().later.find((x) => x.name === p.name); if (!l) return;
    S().later = S().later.filter((x) => x !== l);
    note("Back to: " + l.name);
    const fn = laterFns[l.name]; if (fn) fn().catch((e) => { if (e !== "stop") console.error(e); });
  });
  Sim.SETUP_TRIES = [
    { label: "Paste a key", text: "here is my key sk-proj-4f9QaXw2LmT8vB7nK3pZr1a3f" },
    { label: "Ask a question", text: "What's the difference between Codex and Claude?" },
    { label: "Skip the rest", text: "skip all that, let's just talk" },
  ];
  on("setup.send", async (s, p) => {
    const text = String(p.text != null ? p.text : S().draft || "").trim(); S().draft = "";
    if (!text) return;
    const caught = Sim.catchKey(s, text, "setup");
    if (caught) { Sim.setupCatch(s, caught); return; }
    me(text);
    try {
      if (/skip/i.test(text)) { S().skipAll = true; await say("No problem. Let's just talk. I'll keep the rest in Finish setup."); Object.keys(waiters).forEach((k) => { const w = waiters[k]; delete waiters[k]; w("skipall"); }); return; }
      if (S().waitName && S().pending) { S().name = text.slice(0, 40); const w = waiters[S().pending]; delete waiters[S().pending]; w("name"); return; }
      if (/codex|claude|differen/i.test(text)) { await say("Codex is OpenAI's coding agent and runs on your ChatGPT plan. Claude Code is Anthropic's and runs on your Claude plan. Both can work on your laptop. I can use either, and switch to the other if one is down. The card above is still there when you're ready."); return; }
      if (/\?$/.test(text)) { await say("Good question. Short version: you can change anything here later, just by asking me in any chat. The card above is still waiting."); return; }
      await say("Got it. The card above is still there when you want it.");
    } catch (e) { if (e !== "stop") console.error(e); }
  });
  // Paste guard during setup: the key becomes a vault card and never reaches the model.
  Sim.setupCatch = function (s, caught) {
    note("Caught a key before it was sent. It never reached me.", true);
    const c = card({ type: "vault", title: caught.title, kind: caught.kind, tail: caught.tail, caught: true, buttons: [{ v: "save", label: "Save to the vault", kind: "primary" }, { v: "later", label: "Throw it away", kind: "later" }],
      hint: "Goes straight to Cindro's vault. I never see it." }, 1);
    pick(c).then((v) => {
      if (v === "later" || v === "skipall") { finish(c); note("Thrown away. It was never sent."); return; }
      c.saved = { label: caught.kind, tail: caught.tail }; finish(c);
      note("What I was told: \"" + caught.kind + " key saved (…" + caught.tail + ")\". Nothing else.", true);
      s.vault.items.unshift({ id: Sim.uid("vk"), name: caught.kind + " key", kind: "key", tail: caught.tail, usedBy: [], at: s.clock.now });
      happy(); dot(1, 1);
    }).catch(() => {});
  };

  // ------------------------------------------------------------------ setup.start: the whole flow
  on("setup.start", (s, p) => {
    run++; waiters = {};
    s.setup = { active: true, done: false, branch: p.branch === "found" ? "found" : "fresh", name: "", uses: [], dots: [0, 0, 0, 0, 0], dotNames: DOTS.slice(), later: [], log: [], activity: "Waking up", wait: false, pending: null, skipAll: false, brain: "", draft: "", tries: Sim.SETUP_TRIES, phase: "wake", startedAt: s.clock.now };
    s.ui.overlays = [];
    Sim.act("wake.play", { next: "setup-chat" });
    flow().catch((e) => { if (e !== "stop") console.error(e); });
  });
  on("setup.end", (s, p) => {
    run++; waiters = {}; s.setup.active = false; s.setup.done = true; s.setup.phase = "done";
    if (p.tour) Sim.act("tour.start"); else Sim.act("nav.go", { screen: p.screen || "home", params: p.params || {} });
  });

  async function flow() {
    await waitWake();
    S().phase = "chat"; act("Saying hi"); happy();
    await say("Hey, I'm Cindro. What should I call you?");
    const c = card({ type: "name", fieldId: "setup-name", placeholder: "Your name", buttons: [{ v: "ok", label: "Continue", kind: "primary" }] });
    S().waitName = true;
    const v = await pick(c); S().waitName = false;
    if (v !== "name") S().name = String((c.fields && c.fields.name) || "").trim().slice(0, 40);
    finish(c); if (S().skipAll) return done();
    if (S().name && v !== "name") me(S().name);
    if (S().name) Sim.state.user.name = S().name;
    await say(S().name ? "Nice to meet you, " + S().name + ". Give me a second, I'm looking around this PC." : "Nice to meet you. Give me a second, I'm looking around this PC.");
    act("Looking around this PC");
    await detect(); if (S().skipAll) return done();
    await uses(); if (S().skipAll) return done();
    const q = [];
    if (S().uses.includes("code")) q.push(github, laptop);
    if (S().uses.includes("mail")) q.push(google);
    if (S().uses.includes("calls")) q.push(calls);
    if (S().uses.includes("pc")) q.push(perms);
    q.splice(1, 0, personality);
    q.push(phoneApp, moveCard);
    for (const f of q) { if (S().skipAll) break; await f(); }
    if (!S().skipAll) await bots();
    await done();
  }

  async function detect() {
    const found = S().branch === "found", src = Sim.state.setupDetect[found ? "found" : "fresh"];
    const c = card({ type: "detect", title: "Checking what's already here", rows: src.map((r) => ({ label: r[0], value: "checking…", state: "checking" })) });
    for (let i = 0; i < src.length; i++) { await sleep(420); c.rows[i] = { label: src[i][0], value: src[i][1], state: src[i][2] ? "ok" : "no" }; Sim.changed(); }
    await sleep(300); finish(c);
    if (found) {
      await say("I looked around. Codex and Claude Code are both signed in, GitHub is connected, and this PC is on your Tailscale. Want me to use all that?");
      const u = card({ type: "use-found", buttons: [{ v: "use", label: "Use them", kind: "primary" }, { v: "pick", label: "Let me pick", kind: "secondary" }] }, 0);
      act("Waiting for you", true);
      const v = await pick(u); finish(u);
      if (v === "skipall") return;
      if (v === "use") {
        me("Use them"); S().brain = "Codex (ChatGPT)"; dot(0, 2); dot(1, 1); dot(2, 1); happy();
        const pc = card({ type: "proof", title: "Quick test" }, 0); await sleep(500);
        proof(pc, "I asked Codex \"Say hi in five words\" and it answered \"Hi there, ready to help!\" Your brain works."); finish(pc);
        return;
      }
      me("Let me pick");
    } else await say("This PC is fresh, so let's start with the one thing I need: a brain. Pick how you want me to think.");
    await brain();
  }
  async function brain() {
    act("Picking a brain", true);
    const c = card({ type: "brain", title: "Sign in to a brain", text: "Use a plan you already pay for, a model on this PC, or a key.",
      tiles: [{ v: "claude", title: "Claude Code", sub: "Sign in with your Claude plan" }, { v: "gpt", title: "ChatGPT / Codex", sub: "Sign in with a code" }, { v: "local", title: "Local model", sub: "Runs on this PC, free" }, { v: "key", title: "API key", sub: "OpenAI, Anthropic, Mistral, Gemini" }],
      buttons: [{ v: "claude", label: "Claude Code", kind: "tile" }, { v: "gpt", label: "ChatGPT / Codex", kind: "tile" }, { v: "local", label: "Local model", kind: "tile" }, { v: "key", label: "API key", kind: "tile" }] }, 0);
    const v = await pick(c); c.picked = v; finish(c); if (v === "skipall") return;
    if (v === "gpt") await signGpt(); else if (v === "claude") await signClaude(); else if (v === "local") await localModel(); else if (v === "key") await apiKey();
  }
  async function signGpt() {
    const s = Sim.state;
    const c = card({ type: "device-code", title: "Sign in to ChatGPT", code: s.setupDetect.deviceCode, expiresAt: s.clock.now + 900000, total: 900, state: "waiting",
      text: "Open the ChatGPT page, sign in, and type this code. I'll notice the moment you're done.",
      buttons: [{ v: "open", label: "Copy and open", kind: "primary" }, { v: "err", label: "Show me an error", kind: "secondary" }, LATER] }, 0);
    act("Waiting for you in ChatGPT", true);
    for (;;) {
      const v = await pick(c);
      if (v === "skipall") { finish(c); return; }
      if (v === "later") { later(c, "ChatGPT sign-in", signGpt, 0); return; }
      if (v === "newcode") { c.expiresAt = Sim.now() + 900000; c.error = null; c.buttons = [{ v: "open", label: "Copy and open", kind: "primary" }, LATER]; continue; }
      if (v === "err") { c.error = "ChatGPT said: \"Device code sign-in is turned off for this account.\" Turn it on in ChatGPT, then press Try again. Your code still works."; c.buttons = [{ v: "open", label: "Copy and open", kind: "primary" }, { v: "fix", label: "Turn it on in ChatGPT", kind: "secondary" }, LATER]; continue; }
      if (v === "fix") { c.error = "Opened ChatGPT › Settings › Security. Switch on Device code sign-in, then come back."; c.buttons = [{ v: "open", label: "Try again", kind: "primary" }, LATER]; continue; }
      break;
    }
    c.state = "copied"; c.error = null; c.buttons = [{ v: "open", label: "Copied. Waiting for you…", kind: "primary", disabled: true }];
    await sleep(2600);
    c.state = "signed-in"; c.pill = "Signed in · ChatGPT"; finish(c); happy(); S().brain = "ChatGPT"; dot(0, 2); act("Testing the brain");
    await sleep(700); proof(c, "I asked ChatGPT \"Say hi in five words\" and it answered \"Hi there, ready to help!\" Your brain works.");
  }
  async function signClaude() {
    const c = card({ type: "claude-signin", title: "Sign in to Claude Code", text: "Your browser opens Claude's sign-in page. Approve it there and come back.", buttons: [{ v: "go", label: "Open Claude sign-in", kind: "primary" }, LATER] }, 0);
    act("Waiting for you in Claude", true);
    const v = await pick(c); if (v === "later") return later(c, "Claude sign-in", signClaude, 0); if (v === "skipall") return finish(c);
    c.buttons = [{ v: "go", label: "Waiting for Claude…", kind: "primary", disabled: true }];
    await sleep(2200); c.pill = "Signed in · Claude Code"; finish(c); happy(); S().brain = "Claude"; dot(0, 2);
    await sleep(600); proof(c, "I asked Claude \"Say hi in five words\" and it answered \"Hello! Happy to help today.\" Your brain works.");
  }
  async function localModel() {
    const c = card({ type: "local-model", title: "A model on this PC", rows: [{ label: "Looking for Ollama", value: "…", state: "checking" }] }, 0);
    act("Looking for a local model"); await sleep(1200);
    c.rows = [{ label: "Ollama", value: "running", state: "ok" }, { label: "llama3.1 8B", value: "downloaded, fits your GPU", state: "ok" }];
    c.buttons = [{ v: "use", label: "Use llama3.1 8B", kind: "primary" }, LATER]; Sim.changed();
    const v = await pick(c); if (v === "later") return later(c, "Local model", localModel, 0); if (v === "skipall") return finish(c);
    finish(c); S().brain = "llama3.1"; dot(0, 2); happy(); await sleep(500);
    proof(c, "Asked it \"Say hi in five words\": \"Hi! What can I do?\" Runs fully on this PC.");
  }
  function vaultCard(title, d, extra) {
    return card(Object.assign({ type: "vault", title, fieldId: "setup-secret", hint: "Goes straight to Cindro's vault. I never see it.", buttons: [{ v: "save", label: "Save", kind: "primary" }, LATER] }, extra || {}), d);
  }
  async function vaultSave(c, name, fn, d) {
    act("Waiting for a key", true);
    for (;;) {
      const v = await pick(c);
      if (v === "later") { later(c, name, fn, d); return null; }
      if (v === "skipall") { finish(c); return null; }
      const f = c.fields || {};
      if (!f.hasSecret) { c.hint = "Paste the key first. It goes straight to the vault."; Sim.changed(); continue; }
      const label = f.provider || c.provider || name;
      c.saved = { label, tail: f.secretTail }; c.fields = { provider: f.provider }; finish(c);
      note("What I was told: \"" + label + " key saved (…" + f.secretTail + ")\". Nothing else.", true);
      Sim.state.vault.items.unshift({ id: Sim.uid("vk"), name: label + " key", kind: "key", tail: f.secretTail, usedBy: [], at: Sim.now() });
      happy(); return { label, tail: f.secretTail };
    }
  }
  async function apiKey() {
    const c = vaultCard("Paste an API key", 0, { providers: ["OpenAI", "Anthropic", "Mistral", "Gemini"], provider: "OpenAI" });
    const v = await vaultSave(c, "API key", apiKey, 0); if (!v) return;
    S().brain = v.label; dot(0, 2); await sleep(600);
    proof(c, "Checked the key with " + v.label + ": it works. I asked \"Say hi in five words\": \"Hi, ready when you are.\"");
  }
  async function uses() {
    await say("What do you want me for? Pick as many as you like, and I'll only set up what you need.");
    act("Waiting for you", true);
    const c = card({ type: "uses", chips: [["code", "Coding"], ["mail", "Email & calendar"], ["calls", "Phone calls"], ["pc", "My PC"], ["research", "Research"], ["all", "Everything"]].map((o) => ({ key: o[0], label: o[1], on: false })),
      buttons: [{ v: "go", label: "Continue", kind: "primary", disabled: true }] });
    const v = await pick(c); finish(c); if (v === "skipall") return;
    S().uses = c.chips.filter((x) => x.on).map((x) => x.key);
    me(c.chips.filter((x) => x.on && x.key !== "all").map((x) => x.label).join(", "));
    const n = ["code", "mail", "calls", "pc"].filter((x) => S().uses.includes(x)).length;
    await say("Got it. That's " + (n + 2) + " quick cards, about two minutes." + (S().uses.includes("research") ? " Research works out of the box: I can search the web and read pages." : ""));
  }
  async function github() {
    if (S().branch === "found") {
      const c = card({ type: "github", title: "GitHub", text: "Already signed in on this PC, so I just checked it works." }, 1);
      act("Checking GitHub"); await sleep(900);
      proof(c, "Your latest repos: cindro, dotfiles, homelab-notes."); dot(1, 2); finish(c); return;
    }
    const c = card({ type: "github", title: "Connect GitHub", text: "So I can read your repos and open pull requests. You approve it on GitHub.", buttons: [{ v: "go", label: "Connect GitHub", kind: "primary" }, LATER] }, 1);
    act("Waiting for you", true);
    const v = await pick(c); if (v === "later") return later(c, "GitHub", github, 1); if (v === "skipall") return finish(c);
    c.buttons = [{ v: "go", label: "Waiting for GitHub…", kind: "primary", disabled: true }]; act("Waiting for you in GitHub", true);
    await sleep(1800); finish(c); happy(); dot(1, 2);
    proof(c, "Connected. Your latest repos: cindro, dotfiles, homelab-notes.");
  }
  async function laptop() {
    const found = S().branch === "found";
    const c = card({ type: "laptop", title: found ? "Code on WORK-PC" : "Code on your laptop", text: found ? "I can see WORK-PC on your Tailscale. Want tasks to code there?" : "Cindro needs to be on the laptop too. I'll send it a link; open it there and it installs itself.",
      buttons: found ? [{ v: "go", label: "Use WORK-PC", kind: "primary" }, LATER] : [{ v: "go", label: "Send link to my laptop", kind: "primary" }, { v: "here", label: "Use this PC", kind: "secondary" }, LATER] }, 2);
    act("Waiting for you", true);
    const v = await pick(c); if (v === "later") return later(c, "Laptop for coding", laptop, 2); if (v === "skipall") return finish(c);
    c.buttons = []; c.rows = ["Connected", "Codex installed", "Coding sharing on", "This bot has access"].map((t) => ({ label: t, state: "checking" })); Sim.changed();
    act(v === "go" && !found ? "Waiting for your laptop" : "Checking " + (found ? "WORK-PC" : "this PC"));
    for (const r of c.rows) { await sleep(420); r.state = "ok"; Sim.changed(); }
    await sleep(300); finish(c); dot(2, 2); happy();
    proof(c, "Ran whoami on " + (found ? "WORK-PC" : v === "go" ? "thinkpad" : "this PC") + ": it answered. PowerShell 7.5 works, Codex is installed.");
  }
  async function google() {
    const c = card({ type: "google", title: "Email & calendar", text: "Connect Google so I can read your calendar and draft emails. I always ask before sending.",
      toggles: [{ key: "read", label: "Read mail and calendar", on: true }, { key: "write", label: "Send or change things (asks first)", on: true }, { key: "watch", label: "Watch mail for important things", on: true }, { key: "drafts", label: "Save drafts for you", on: false }],
      buttons: [{ v: "go", label: "Connect Google", kind: "primary" }, LATER] }, 1);
    act("Waiting for you", true);
    for (;;) {
      const v = await pick(c); if (v === "later") return later(c, "Email & calendar", google, 1); if (v === "skipall") return finish(c);
      c.buttons = [{ v: "go", label: "Waiting for Google…", kind: "primary", disabled: true }]; act("Waiting for you in Google", true);
      const r = await browserStep("google", "Google");
      if (r === "connected") break;
      c.error = r === "cancelled" ? "You cancelled in the browser. Nothing was shared." : "Google didn't answer in 5 minutes.";
      c.buttons = [{ v: "go", label: "Try again", kind: "primary" }, LATER]; Sim.changed();
    }
    c.error = null; finish(c); happy(); dot(1, 2);
    proof(c, "Connected. You have 3 events today; next is Dentist at 3:30 pm.");
  }
  let browserWaiter = null;
  function browserStep(id, service) {
    return new Promise((res) => { browserWaiter = res; Sim.act("account.connect", { id, from: "setup" }); Sim.state.browserSignin.service = service; });
  }
  Sim.onBrowserSignin = function (b) { if (b.from === "setup" && browserWaiter && b.state !== "waiting") { const w = browserWaiter; browserWaiter = null; w(b.state); } };
  async function calls() {
    await say("For phone calls I need a phone line. Paste its key here.");
    const c = vaultCard("Phone line key (Twilio)", 3, { provider: "Twilio" });
    const r = await vaultSave(c, "Phone line key", calls, 3); if (!r) return;
    const t = card({ type: "test-call", title: "Test call", text: "I'll ring the phone number on your account and say hi.", buttons: [{ v: "go", label: "Call my phone", kind: "primary" }, LATER] }, 3);
    const v = await pick(t); if (v === "later") return later(t, "Test call", calls, 3); if (v === "skipall") return finish(t);
    t.buttons = []; t.rows = [{ label: "Calling (555) 014-2290…", state: "ringing" }]; act("Calling your phone"); Sim.changed();
    await sleep(2400); t.rows = [{ label: "Picked up", state: "ok" }]; finish(t); dot(3, 1); happy();
    proof(t, "You heard: \"Hi, it's Cindro. Calls work.\"");
  }
  async function perms() {
    const c = card({ type: "perms", title: "What I can do on this PC", text: "Tap Show me to see each one for 3 seconds.",
      toggles: [["open", "Open apps and windows", "Opening Notepad…", true], ["type", "Type and click for you", "Typing \"hello\" in Notepad…", true], ["files", "Read files in Documents", "Listing 12 files in Documents…", true], ["shell", "Run PowerShell (asks you first)", "Asking you: run Get-Date?", true], ["watch", "Watch the screen while working", "Taking one screenshot…", false]]
        .map((x) => ({ key: x[0], label: x[1], demoText: x[2], on: x[3], demo: false })),
      buttons: [{ v: "ok", label: "Looks good", kind: "primary" }, LATER] }, 2);
    act("Waiting for you", true);
    const v = await pick(c); if (v === "later") return later(c, "What I can do on this PC", perms, 2); finish(c); if (v === "skipall") return;
    dot(2, 2); note("Saved. You can change any of these later by asking me.");
  }
  async function personality() {
    await say("While that settles, pick how I sound.");
    const c = card({ type: "voice", title: "My voice",
      voices: [["nova", "Nova", "bright"], ["ember", "Ember", "warm"], ["sage", "Sage", "calm"]].map((v, i) => ({ key: v[0], label: v[1] + " · " + v[2], on: i === 0 })),
      chatty: ["Short", "Balanced", "Chatty"].map((t, i) => ({ key: t.toLowerCase(), label: t, on: i === 1 })),
      buttons: [{ v: "ok", label: "Sounds good", kind: "primary" }, LATER] });
    const v = await pick(c); if (v === "later") return later(c, "Voice and chattiness", personality);
    const vo = c.voices.find((x) => x.on), ch = c.chatty.find((x) => x.on);
    if (vo) Sim.state.voice.default = vo.label.split(" ")[0]; if (ch) Sim.state.voice.chattiness = ch.label;
    finish(c);
  }
  async function phoneApp() {
    const droid = H.platform(Sim.state) === "android";
    if (droid) {
      const c = card({ type: "fingerprint", title: "Approve with your fingerprint", text: "Big actions ask for your fingerprint. Try it on something harmless.", buttons: [{ v: "fp", label: "Touch the fingerprint sensor", kind: "fingerprint" }, LATER] }, 3);
      act("Waiting for your fingerprint", true);
      const v = await pick(c); if (v === "later") return later(c, "Fingerprint approvals", phoneApp, 3); if (v === "skipall") return finish(c);
      c.fingerprintOk = true; finish(c); dot(3, 2); happy(); proof(c, "Approved with your fingerprint. A test notification popped up."); return;
    }
    const c = card({ type: "phone", title: "Your phone", qr: "jarvis://pair?host=work-pc&code=482913", code: Sim.state.setupDetect.pairCode, expiresAt: Sim.now() + 300000,
      text: "Scan this with your phone's camera. The Cindro app opens in this same chat, so we can keep going there.", buttons: [{ v: "scan", label: "I scanned it", kind: "primary" }, LATER] }, 3);
    act("Waiting for your phone", true);
    let v = await pick(c); if (v === "later") return later(c, "Phone app", phoneApp, 3); if (v === "skipall") return finish(c);
    c.mirror = true; c.qr = null; c.text = "Your phone joined this chat. Now try approving something with your fingerprint: tap the sensor on the phone.";
    c.buttons = [{ v: "fp", label: "Touch the fingerprint sensor", kind: "fingerprint" }, LATER]; dot(3, 1); act("Waiting for your fingerprint", true); Sim.changed();
    v = await pick(c); if (v === "later") return later(c, "Fingerprint approvals", phoneApp, 3); if (v === "skipall") return finish(c);
    c.fingerprintOk = true; finish(c); dot(3, 2); happy();
    proof(c, "Approved with your fingerprint. Anything risky will ask you this way.");
  }
  async function moveCard() {
    const c = card({ type: "move", title: "Moving from another PC?", text: "If Cindro Core already runs somewhere, I can bring your bots, memories and vault over in one step.",
      buttons: [{ v: "restore", label: "Restore from my Core", kind: "primary" }, { v: "no", label: "No, this is new", kind: "secondary" }] });
    const v = await pick(c); if (v === "skipall") return finish(c);
    if (v !== "restore") { finish(c); return; }
    c.buttons = []; c.rows = [{ label: "Found homebox · Cindro Core 0.32", state: "ok" }, { label: "Waiting for your fingerprint on the phone", state: "checking" }]; act("Waiting for your fingerprint", true); Sim.changed();
    await sleep(2200); c.rows[1] = { label: "Approved on your phone", state: "ok" }; c.rows.push({ label: "Restoring bots, memories and vault", state: "checking" }); Sim.changed();
    await sleep(1600); c.rows[2].state = "ok"; finish(c); happy();
    proof(c, "Found 5 bots, 312 memories and 9 vault items. Everything is back.");
  }
  async function bots() {
    const all = [["code", "forge", "Forge", "code and pull requests", "#ff9f1c", "star"], ["mail", "atlas", "Atlas", "your inbox and calendar", "#3b82f6", "drop"], ["calls", "echo", "Echo", "phone calls", "#f472b6", "flower"], ["pc", "pilot", "Pilot", "this PC", "#2dd4bf", "cloud"], ["research", "scout", "Scout", "research", "#22c55e", "clover"]];
    let pro = all.filter((b) => S().uses.includes(b[0])).slice(0, 3); if (!pro.length) pro = [all[0]];
    await say("Last thing. From what you told me, want me to make " + (pro.length > 1 ? "these bots" : "this bot") + "? Each gets its own chat.");
    const c = card({ type: "bots", bots: pro.map((b) => ({ key: b[1], name: b[2], label: "for " + b[3], color: b[4], body: b[5], on: true })), buttons: [{ v: "go", label: "Make them", kind: "primary" }, LATER] }, 4);
    act("Waiting for you", true);
    const v = await pick(c); if (v === "later") return later(c, "Your first bots", bots, 4); if (v === "skipall") return finish(c);
    const made = c.bots.filter((b) => b.on); finish(c);
    if (!made.length) { note("No bots for now. Say \"make me a bot\" any time."); dot(4, 2); return; }
    act("Making your bots");
    const born = card({ type: "born", bots: [] }, 4);
    for (const b of made) { await sleep(450); born.bots.push(Object.assign({}, b, { born: Date.now() })); Sim.changed(); }
    dot(4, 2); happy(); await sleep(500);
    const f = made[0];
    const tasks = { forge: "Check my repos for open pull requests", atlas: "What's on my calendar today?", echo: "Call me at 9 tomorrow with my day", pilot: "Tidy up my Downloads folder", scout: "Find the best budget 4K monitors" };
    await say(f.name + " is ready. Want to give it a first job?");
    const t = card({ type: "first-task", buttons: [{ v: "t", label: tasks[f.key], kind: "chip" }, { v: "no", label: "Not now", kind: "chip" }] }, 4);
    const tv = await pick(t); finish(t); if (tv !== "t") return;
    me(tasks[f.key]);
    const j = card({ type: "task", bot: f.key, name: f.name, color: f.color, body: f.body, rows: [{ label: f.name, value: "Working: " + (f.key === "forge" ? "checking 3 repos" : "on it"), state: "checking" }] }, 4);
    act(f.name + " is working"); await sleep(2200);
    j.rows[0] = { label: f.name, value: "Done", state: "ok" }; finish(j);
    proof(j, f.key === "forge" ? "Found 2 open pull requests in cindro. One has failing checks." : "Done. The full answer is in its chat.");
  }
  async function done() {
    S().pending = null;
    if (S().skipAll) note("Skipped the rest. Everything is in Finish setup whenever you want it.");
    act("Ready"); happy();
    const st = (x) => (x === 2 ? "done" : x === 1 ? "partly" : "later");
    const c = card({ type: "summary", title: "You're set" + (S().name ? ", " + S().name : ""),
      rows: DOTS.map((d, i) => ({ label: d, state: st(S().dots[i]), value: { done: "done", partly: "partly done", later: "later" }[st(S().dots[i])] })),
      laterItems: S().later.map((l) => l.name),
      buttons: [{ v: "tour", label: "Show me around", kind: "chip" }, { v: "task", label: "Start a task", kind: "chip" }].concat(S().later.map((l, i) => ({ v: "later-" + i, label: "Do it now: " + l.name, kind: "secondary" }))) });
    S().phase = "summary";
    for (;;) {
      const v = await pick(c);
      if (v && v.startsWith("later-")) { const l = S().later[+v.slice(6)]; if (l) { c.buttons = c.buttons.filter((b) => b.v !== v); Sim.act("setup.reopen", { name: l.name }); } continue; }
      finish(c);
      Sim.act("setup.end", v === "tour" ? { tour: true } : { screen: "chat", params: { bot: "forge" } });
      return;
    }
  }

  // ------------------------------------------------------------------ Android first run: scanner and phone setup stepper
  on("setup.startPhone", (s) => {
    s.scanner = { state: "camera-permission", host: "", code: "" };
    s.phoneSetup.step = 0; s.phoneSetup.done = false; s.phoneSetup.error = null; s.phoneSetup.steps.forEach((x) => { x.state = "todo"; });
    Sim.act("platform.set", { platform: "android" });
    Sim.act("wake.play", { next: "phone-pair-scanner" });
  });
  on("scanner.allowCamera", (s) => { s.scanner.state = "scanning"; });
  on("scanner.denyCamera", (s) => { s.scanner.state = "camera-denied"; });
  on("scanner.type", (s) => { s.scanner.state = "typing"; });
  on("scanner.scan", (s) => { if (s.scanner.state !== "scanning") return; pairPhone(s); });
  on("scanner.submit", (s, p) => {
    s.scanner.host = String(p.host || "").trim(); s.scanner.code = String(p.code || "").replace(/\D/g, "");
    if (s.scanner.code.length !== 6) { s.scanner.state = "typing"; s.scanner.error = "The code has 6 digits."; return; }
    if (s.scanner.code === "000000") { s.scanner.state = "expired-code"; return; }
    pairPhone(s);
  });
  on("scanner.wrongNetwork", (s) => { s.scanner.state = "wrong-network"; });
  on("scanner.retry", (s) => { s.scanner.state = "scanning"; s.scanner.error = null; });
  function pairPhone(s) {
    s.scanner.state = "pairing"; s.scanner.error = null;
    Sim.later(1400, () => { s.scanner.state = "paired"; s.phone.unpaired = false; if (s.pair) Sim.act("pair.simulateJoin"); });
    Sim.later(2600, () => { if (s.ui.screen === "phone-pair-scanner") Sim.act("nav.go", { screen: "phone-setup" }); });
  }
  on("phoneSetup.allow", (s, p) => {
    const ps = s.phoneSetup, st = ps.steps[ps.step]; if (!st) return;
    if (st.key === "fingerprint" && ps.notEnrolled) { ps.error = "fingerprint-not-enrolled"; return; }
    if (st.key === "pin") { if (!/^\d{6}$/.test(String(p.pin || ""))) { ps.error = "pin-format"; return; } s.vault.recoveryPin = true; }
    st.state = "done"; ps.error = null; next(s);
  });
  on("phoneSetup.deny", (s) => { s.phoneSetup.error = "permission-denied"; });
  on("phoneSetup.later", (s) => { const ps = s.phoneSetup; const st = ps.steps[ps.step]; if (st) st.state = "later"; ps.error = null; next(s); });
  on("phoneSetup.go", (s, p) => { const i = +p.i; if (i >= 0 && i < s.phoneSetup.steps.length) s.phoneSetup.step = i; });
  on("phoneSetup.notEnrolled", (s, p) => { s.phoneSetup.notEnrolled = p.on != null ? !!p.on : !s.phoneSetup.notEnrolled; });
  on("phoneSetup.enrolled", (s) => { s.phoneSetup.notEnrolled = false; s.phoneSetup.error = null; Sim.toast("Fingerprint added in Android settings", { kind: "ok" }); });
  function next(s) {
    const ps = s.phoneSetup;
    if (s.pair && s.pair.state === "paired") s.pair.mirror.push(ps.steps[ps.step].title);
    if (ps.step < ps.steps.length - 1) { ps.step++; return; }
    ps.done = true;
  }
  on("phoneSetup.finish", (s) => {
    s.phoneSetup.done = true; s.phone.appOpen = true;
    Sim.act("nav.go", { screen: "chat", params: { bot: "cindro" } });
    H.msg(s, "cindro", { from: "bot", text: "Hi from your phone! Same chat as on your PC. Approvals will come here now." });
  });

  // ------------------------------------------------------------------ Windows: Connect this PC (client mode)
  on("connect.mode", (s, p) => {
    const c = s.connect; c.mode = p.mode;
    if (p.mode === "standalone") { c.state = "switching-mode"; c.switchText = "Starting Cindro Core on this PC…"; Sim.later(1500, () => { c.state = "choose-mode"; s.conn.client = null; Sim.act("nav.go", { screen: "home" }); Sim.toast("Cindro Core runs on this PC", { kind: "ok" }); }); return; }
    c.state = "switching-mode"; c.switchText = "Restarting Cindro in client mode…";
    Sim.later(1500, () => Sim.act("connect.find"));
  });
  on("connect.find", (s) => {
    const c = s.connect; c.state = "searching";
    Sim.later(1500, () => { c.state = s.sim.tailscaleMissing ? "tailscale-missing" : "found"; });
  });
  on("connect.tailscaleMissing", (s, p) => { s.sim.tailscaleMissing = p.on != null ? !!p.on : !s.sim.tailscaleMissing; });
  on("connect.openTailscale", (s) => { s.sim.tailscaleMissing = false; Sim.toast("Tailscale is on", { kind: "ok" }); Sim.act("connect.find"); });
  on("connect.pick", (s, p) => { const c = s.connect; c.server = s.servers.find((x) => x.name === p.server) || s.servers[0]; c.state = "enter-code"; c.error = null; });
  on("connect.address", (s, p) => { const c = s.connect; c.server = { name: String(p.address || "homebox").trim(), ms: 31, reachable: true, core: true }; c.state = "enter-code"; });
  on("connect.code", (s, p) => {
    const c = s.connect, code = String(p.code || "").replace(/\D/g, "");
    if (code.length !== 6 || code === "000000") { c.state = "wrong-code"; c.error = "That code didn't work. Make a new one on " + ((c.server && c.server.name) || "the host") + " (Settings › Devices › Add a computer)."; return; }
    c.state = "pairing"; Sim.later(1200, () => { c.state = "lend"; c.error = null; });
  });
  on("connect.lend", (s, p) => { s.connect.lend[p.key] = p.value; });
  on("connect.finish", (s) => {
    const c = s.connect; c.state = "paired";
    s.conn.client = { server: (c.server && c.server.name) || "homebox", ms: (c.server && c.server.ms) || 23 };
    Sim.later(900, () => Sim.act("nav.go", { screen: "home" }));
  });
  on("connect.forget", (s) => Sim.confirm({ title: "Forget this server?", thisWill: ["Disconnect from " + ((s.conn.client && s.conn.client.server) || "the server"), "Go back to running Cindro on this PC", "Nothing on the server is deleted"], confirm: "Forget", then: { act: "connect.forgetNow" } }));
  on("connect.forgetNow", (s) => { s.conn.client = null; s.connect.state = "choose-mode"; s.connect.server = null; Sim.toast("Back to this PC", { kind: "ok" }); });
  on("connect.identity", (s) => { s.connect.state = "identity-changed"; });
  on("connect.pairAgain", (s) => { s.connect.state = "enter-code"; s.conn.identityChanged = false; });
})();
