// Engine part 2: chats (streaming replies), tasks, approvals, questions, coding, co-worker, stage,
// voice, calls, texts, STOP, lock, war room, summon bar. Needs engine.js first.
(function () {
  "use strict";
  const Sim = window.Sim, H = Sim.helpers, on = Sim.on, fmt = Sim.fmt;

  // ------------------------------------------------------------------ paste guard
  Sim.KEY_RE = /\b(sk-[A-Za-z0-9_-]{16,}|sk-ant-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{20,}|SK[0-9a-f]{32})\b/;
  Sim.keyKind = (k) => (k.startsWith("sk-ant") ? "Anthropic" : k.startsWith("sk-") ? "OpenAI" : /^gh|^github/.test(k) ? "GitHub" : k.startsWith("AKIA") ? "AWS" : k.startsWith("AIza") ? "Gemini" : "Twilio");
  // Turn a key-looking string into a vault card. The key itself is never stored: only its last 3 characters.
  Sim.catchKey = function (s, text, where) {
    const m = String(text || "").match(Sim.KEY_RE); if (!m) return null;
    const kind = Sim.keyKind(m[1]);
    return { id: Sim.uid("vc"), type: "vault", kind, title: "Save this " + kind + " key?", tail: m[1].slice(-3), state: "caught", where: where || "chat" };
  };

  // ------------------------------------------------------------------ chat: composer
  on("chat.input", (s, p) => {
    const c = H.chat(s, p.bot); c.draft = String(p.value || "");
    const v = c.draft;
    if (/^\/\S*$/.test(v)) Sim.openOverlay("slash-menu", { bot: p.bot, filter: v.slice(1) });
    else if (Sim.hasOverlay("slash-menu")) Sim.closeOverlay("slash-menu");
    c.intent = /set ?up (my )?phone|pair (my )?phone/i.test(v) ? { label: "Open phone setup card", act: "chat.intentOpen", arg: { bot: p.bot, card: "pair" } } : null;
  });
  on("chat.intentOpen", (s, p) => {
    const c = H.chat(s, p.bot); c.intent = null; c.draft = "";
    Sim.act("pair.start", { kind: "phone", inline: true });
    H.msg(s, p.bot, { from: "bot", kind: "card", card: { type: "pair" } });
  });

  const TEXT_ONLY = ["Mistral Small", "Mistral · Small", "llama3.1"];
  on("chat.attach", (s, p) => {
    const c = H.chat(s, p.bot), kind = p.kind || "image";
    const names = { image: "photo-2041.jpg", camera: "Camera photo.jpg", file: "notes.pdf", paste: "Pasted image.png" };
    c.attachments.push({ id: Sim.uid("at"), kind: kind === "file" ? "file" : "image", name: p.name || names[kind] || "file" });
    c.hint = c.attachments.some((a) => a.kind === "image") && TEXT_ONLY.some((m) => (c.model || "").includes(m))
      ? { text: "Can't see images", fix: "Switch", act: "chat.model", arg: { bot: p.bot, model: "GPT-5" } } : null;
  });
  on("chat.pasteImage", (s, p) => Sim.act("chat.attach", { bot: p.bot || currentBot(s), kind: "paste" }));
  on("chat.removeAttachment", (s, p) => { const c = H.chat(s, p.bot); c.attachments = c.attachments.filter((a) => a.id !== p.id); if (!c.attachments.length) c.hint = null; });
  on("chat.dictate", (s, p) => {
    const c = H.chat(s, p.bot);
    if (s.sim.noMic) { Sim.toast("No microphone found. Plug one in or type instead.", { kind: "warn" }); return; }
    c.dictating = true;
    Sim.later(1700, () => { c.dictating = false; c.draft = (c.draft ? c.draft + " " : "") + "Remind me to call Mom after lunch"; });
  });
  function currentBot(s) { return s.ui.params.bot || ({ "chat-coding": "forge", "chat-coworker": "pilot", "chat-plan": "forge" }[s.ui.screen]) || "cindro"; }
  Sim.currentBot = currentBot;

  // ------------------------------------------------------------------ chat: send and replies
  on("chat.send", (s, p) => {
    const bot = p.bot || currentBot(s), c = H.chat(s, bot);
    const text = String(p.text != null ? p.text : c.draft || "").trim();
    if (!text && !c.attachments.length) return;
    c.draft = ""; c.intent = null;
    if (Sim.hasOverlay("slash-menu")) Sim.closeOverlay("slash-menu");
    const card = Sim.catchKey(s, text, "chat");
    if (card) {
      H.msg(s, bot, { from: "bot", kind: "note", safe: true, text: "Caught a key before it was sent. It never reached " + H.bot(s, bot).name + "." });
      H.msg(s, bot, { from: "bot", kind: "card", card });
      return;
    }
    if (text.startsWith("/") && slash(s, bot, text)) return;
    const attachments = c.attachments.splice(0); c.hint = null;
    const msg = H.msg(s, bot, { from: "me", text, attachments, state: "sending", requestId: Sim.uid("rq") });
    if (s.stop.active) { msg.state = "failed"; msg.error = "emergency_stop"; msg.errorText = "STOP is on"; return; }
    if (s.conn.state !== "online") { msg.state = "waiting"; return; }
    deliver(s, bot, msg);
  });
  function deliver(s, bot, msg) {
    msg.state = "sending";
    Sim.later(160, () => {
      msg.state = "sent";
      const busy = s.jobs.find((j) => j.bot === bot && j.state === "running");
      if (busy) {
        msg.queued = true;
        Sim.later(2600, () => { msg.queued = false; reply(s, bot, "On it. I'll fold that into the current task.", { quick: true }); busy.log.push("You: " + msg.text); busy.lastEventAt = s.clock.now; });
        return;
      }
      respond(s, bot, msg.text, msg.attachments || []);
    });
  }
  Sim.flushOutbox = function (s) {
    let delay = 0;
    Object.values(s.chats).forEach((c) => c.messages.filter((m) => m.state === "waiting").forEach((m) => { delay += 350; Sim.later(delay, () => deliver(s, c.bot, m)); }));
  };
  // After a reconnect: "Caught up · 3 new" marker where the missed messages start (X6).
  Sim.catchUp = function (s) {
    const bot = currentBot(s), c = H.chat(s, bot), b = H.bot(s, bot);
    const missed = [
      { from: "bot", text: "While you were away: Dana replied, Friday is confirmed." },
      { from: "bot", kind: "tool", tool: "Updated your calendar", detail: "calendar.update(event=\"Offsite\")", state: "done" },
      { from: "bot", text: (b ? b.name : "Cindro") + " here: I'm caught up on everything." },
    ];
    H.msg(s, bot, { from: "system", kind: "marker", text: "Caught up · " + missed.length + " new" });
    missed.forEach((m) => H.msg(s, bot, m));
    s.conn.caughtUp = { count: missed.length, bot, until: Date.now() + 6000 };
    setTimeout(Sim.changed, 6100);
  };

  // Intent table for simulated replies. Returns { say, tool?, job?, approval?, card?, chips? }.
  function planReply(s, bot, text, attachments) {
    const t = text.toLowerCase();
    if (attachments.some((a) => a.kind === "image")) return { tool: "Looked at your image", say: "I can see it: a screenshot of a monitor deal, the Dell S2722QC for $279. That's the one Scout liked best.", chips: ["Add it to the list", "Find it cheaper"] };
    if (/approve/.test(t) && s.ui.screen === "voice") return { say: "I can't approve things by voice. Tap Approve on the card when you're ready." };
    if (/why.*(build|fail)|build.*fail|failing|fix the (build|test)/.test(t)) return { say: "Let me look into it. I'll start a task and keep you posted here.", job: { title: /why/.test(t) ? "Investigating the build failure" : "Fix the failing test", kind: bot === "forge" ? "coding" : "task" } };
    if (/remember (.+)/.test(t)) { const what = text.replace(/.*remember( that)?/i, "").trim(); return { say: "Noted. I'll remember it once you OK it in Updates.", review: what } }
    if (bot === "echo" && /call/.test(t)) return { say: "I'll call them for you. Calls need your OK first.", approval: { action: "Call the pharmacy", why: "You asked me to call", rule: "Bot calls ask (quiet hours, 3 per hour)", risk: "low", ifApprove: "Echo makes 1 call to the pharmacy.", command: "phone.call(to=\"+15550193311\")", scopes: ["Once"] } };
    if ((bot === "atlas" || bot === "cindro") && /(send|email|reply to)/.test(t)) return { say: "Here's a draft. I need your OK to send it.", approval: { action: "Send an email to Priya Shah", why: "You asked me to reply", rule: "Sending email always asks", risk: "low", ifApprove: "Atlas sends 1 email to Priya. Only this once.", command: "gmail.send(to=\"priya@northwind.co\")", scopes: ["Once", "For this task", "Always for this"] }, botFor: "atlas" };
    if (/book.*table|table for/.test(t)) return { tool: "Booked a table", detail: "opentable.book(party=2, time=\"19:00\")", say: "Booked a table for 2 at 7 pm at Lucia's. It's in your calendar." };
    if (/weather|snow|rain/.test(t)) return { tool: "Checked the weather", detail: "weather.now(\"Chicago\")", say: "4°C now, snow from 3 pm. Leave 15 minutes early for the dentist.", card: { type: "live", ref: "lc-weather" } };
    if (/monitor/.test(t)) return { tool: "Searched the web", detail: "web.search(\"budget 4K monitor\")", say: "The Dell S2722QC at $279 is still the best value. Want me to watch the price?", chips: ["Watch the price", "Buy it"] };
    if (/hello|hi\b|hey/.test(t)) return { say: "Hi Sam! What can I do for you?", chips: ["What's on today?", "Any news from Dana?"] };
    if (/what'?s on today|today/.test(t)) return { tool: "Read your calendar", detail: "calendar.list(day=\"today\")", say: "Stand-up at 11, lunch with Priya at 12:30 and the dentist at 3:30 pm." };
    if (/thank/.test(t)) return { say: "Any time." };
    const canned = {
      cindro: ["Got it. I'll keep an eye on it and tell you if anything changes.", "Done. Anything else before your stand-up?", "Sure. I've asked the right bot to handle it."],
      forge: ["Sure. I'll take a look at the code and come back with a plan.", "Done. The branch is up to date with main."],
      atlas: ["Your inbox is calm: 2 emails need a reply, nothing urgent.", "Added it to your calendar."],
      echo: ["I can call or text for you. Who should I reach?", "Your phone line is ready."],
      pilot: ["I'll do that on my own desktop so your screen stays yours.", "Done on my desktop."],
      scout: ["I'll research that and bring back a short list.", "Here's what I found: three good options, details in the card."],
      ledger: ["I'm archived. Restore me in Bots to use me again."],
    };
    const list = canned[bot] || canned.cindro;
    const c = H.chat(s, bot); c.cannedIx = ((c.cannedIx || 0) + 1) % list.length;
    return { say: list[c.cannedIx] };
  }

  function respond(s, bot, text, attachments) {
    const b = H.bot(s, bot); if (!b) return;
    if (b.archived) { reply(s, bot, "I'm archived. Restore me in Bots to talk to me again."); return; }
    const plan = planReply(s, bot, text, attachments);
    const turn = Sim.uid("turn"); b.rt.turn = turn;
    b.rt.thinking = true;
    const think = H.msg(s, bot, { from: "bot", kind: "thinking", startedAt: s.clock.now, done: false });
    const alive = () => b.rt.turn === turn;
    Sim.later(1100, () => {
      if (!alive()) return;
      b.rt.thinking = false; think.done = true; think.seconds = Math.max(1, Math.round((s.clock.now - think.startedAt) / 1000));
      const go = () => stream(s, bot, plan.say, { chips: plan.chips, turn, after: () => extras(s, bot, plan) });
      if (plan.tool) {
        b.rt.tool = true;
        const row = H.msg(s, bot, { from: "bot", kind: "tool", tool: plan.tool, detail: plan.detail || "", state: "running" });
        Sim.later(1000, () => { b.rt.tool = false; row.state = "done"; if (alive()) go(); });
      } else go();
    });
  }
  function reply(s, bot, say, o) { stream(s, bot, say, o || {}); }
  // Stream a bot message word by word over ~2 s (talking face while it streams).
  function stream(s, bot, say, o) {
    const b = H.bot(s, bot); o = o || {};
    const turn = o.turn || (b.rt.turn = Sim.uid("turn"));
    const words = String(say).split(" ");
    const m = H.msg(s, bot, { from: "bot", text: "", streaming: true });
    b.rt.streaming = true;
    const step = Math.max(35, Math.min(160, (o.quick ? 900 : 2000) / words.length));
    let i = 0;
    const next = () => {
      if (b.rt.turn !== turn) { m.streaming = false; m.stopped = true; b.rt.streaming = false; return; }
      i++; m.text = words.slice(0, i).join(" ");
      if (i < words.length) Sim.later(step, next);
      else { m.streaming = false; b.rt.streaming = false; if (o.chips) m.chips = o.chips; if (o.after) o.after(); }
    };
    Sim.later(step, next);
    return m;
  }
  Sim.botSay = (bot, text, o) => stream(Sim.state, bot, text, o);
  function extras(s, bot, plan) {
    if (plan.card) H.msg(s, bot, { from: "bot", kind: "card", card: plan.card });
    if (plan.job) Sim.act("job.start", { bot, title: plan.job.title, kind: plan.job.kind });
    if (plan.approval) Sim.act("approval.raise", Object.assign({ bot: plan.botFor || bot, chat: bot }, plan.approval));
    if (plan.review) { s.inbox.updates.unshift({ id: Sim.uid("u"), kind: "review", sub: "memory", bot, at: s.clock.now, title: "Remember: " + plan.review, text: "From your chat with " + H.bot(s, bot).name + "." }); }
  }

  on("chat.chip", (s, p) => {
    const c = H.chat(s, p.bot), m = c.messages.find((x) => x.id === p.msg);
    if (m) m.chips = null;
    Sim.act("chat.send", { bot: p.bot, text: p.text });
  });
  on("chat.copy", (s) => Sim.toast("Copied", { kind: "ok", ms: 1600 }));
  on("chat.readAloud", (s, p) => {
    const v = s.voiceSession; v.queue.push({ bot: p.bot, id: p.id });
    if (!v.reading) nextRead(s); else Sim.toast("Will play after the current one", { ms: 1800 });
  });
  function nextRead(s) {
    const v = s.voiceSession, item = v.queue.shift();
    if (!item) { v.reading = null; return; }
    const m = H.chat(s, item.bot).messages.find((x) => x.id === item.id);
    const ms = Math.min(9000, 600 + String(m ? m.text : "").split(" ").length * 260);
    v.reading = { bot: item.bot, id: item.id, until: s.clock.now + ms };
    Sim.later(ms, () => nextRead(s));
  }
  on("chat.stopReading", (s) => { s.voiceSession.queue = []; s.voiceSession.reading = null; });
  on("chat.stop", (s, p) => {
    const bot = p.bot || currentBot(s), b = H.bot(s, bot); if (!b) return;
    b.rt.turn = null; b.rt.thinking = false; b.rt.tool = false;
    const c = H.chat(s, bot);
    const st = c.messages.filter((m) => m.streaming); st.forEach((m) => { m.streaming = false; m.stopped = true; });
    b.rt.streaming = false;
    c.messages.filter((m) => m.kind === "thinking" && !m.done).forEach((m) => { m.done = true; m.stopped = true; m.seconds = Math.max(1, Math.round((s.clock.now - m.startedAt) / 1000)); });
    if (p.tasks !== false) s.jobs.filter((j) => j.bot === bot && ["running", "starting", "needs-ok"].includes(j.state)).forEach((j) => Sim.act("job.stop", { id: j.id, quiet: true }));
  });
  on("chat.loadEarlier", (s, p) => {
    const c = H.chat(s, p.bot); if (!c.earlier) return;
    const n = Math.min(6, c.earlier), first = c.messages[0] ? c.messages[0].at : s.clock.now;
    const older = [];
    for (let i = n; i > 0; i--) older.push({ id: Sim.uid("m"), from: i % 2 ? "me" : "bot", at: first - i * 7 * 60000, state: "sent", text: i % 2 ? "Earlier question #" + (c.earlier - i + 1) : "Earlier answer about that, kept short." });
    c.messages.unshift(...older); c.earlier -= n;
  });
  on("chat.model", (s, p) => { const c = H.chat(s, p.bot); c.model = p.model; c.modelNote = ""; c.hint = null; Sim.toast("This chat now uses " + p.model, { kind: "ok" }); });
  on("chat.mode", (s, p) => {
    const bot = p.bot || currentBot(s), c = H.chat(s, bot); c.mode = p.mode;
    if (p.mode === "plan" && bot === "forge" && s.ui.screen !== "chat-plan") { Sim.act("nav.go", { screen: "chat-plan", params: { bot } }); return; }
    if (p.mode === "coworker" && bot === "pilot" && s.ui.screen !== "chat-coworker") { Sim.act("nav.go", { screen: "chat-coworker", params: { bot } }); return; }
    H.msg(s, bot, { from: "system", kind: "note", text: { chat: "Chat mode", plan: "Plan only: the bot can read and plan, not change anything.", build: "Build mode: plan, then build.", coworker: "Co-worker mode: works on its own desktop." }[p.mode] || p.mode });
  });
  on("chat.folder", (s, p) => { const c = H.chat(s, p.bot); c.folder = p.folder || "~/Documents"; Sim.toast("This chat works in " + c.folder, { kind: "ok" }); });
  on("chat.startAs", (s, p) => { const c = H.chat(s, p.bot); c.agent = p.agent; H.msg(s, p.bot, { from: "system", kind: "note", text: "Started as " + p.agent }); });
  on("chat.popout", (s, p) => Sim.act("liveCard.popout", { id: p.card }));
  on("chat.openCard", (s, p) => { if (p.card === "pair") Sim.act("chat.intentOpen", { bot: p.bot || "cindro", card: "pair" }); });
  on("chat.vaultSave", (s, p) => {
    const c = H.chat(s, p.bot), m = c.messages.find((x) => x.card && x.card.id === p.card); if (!m) return;
    const card = m.card;
    if (p.v === "discard") { card.state = "discarded"; H.msg(s, p.bot, { from: "bot", kind: "note", text: "Thrown away. It was never sent." }); return; }
    card.state = "saved";
    s.vault.items.unshift({ id: Sim.uid("vk"), name: card.kind + " key", kind: "key", tail: card.tail, usedBy: [], at: s.clock.now });
    H.msg(s, p.bot, { from: "bot", kind: "note", safe: true, text: "What I was told: \"" + card.kind + " key saved (…" + card.tail + ")\". Nothing else." });
  });

  // slash menu
  Sim.slashItems = function (filter) {
    const s = Sim.state, f = String(filter || "").toLowerCase();
    const m = (x) => !f || x.toLowerCase().includes(f);
    const groups = [
      { name: "Commands", items: s.commands.filter((c) => m(c.name)).map((c) => ({ label: c.name, about: c.about, item: c.name })) },
      { name: "Skills", items: s.skills.filter((k) => !k.archived && m(k.name)).map((k) => ({ label: "/" + k.name, about: k.about, item: "skill:" + k.name })) },
      { name: "Bots", items: s.bots.filter((b) => !b.archived && m(b.name)).map((b) => ({ label: "@" + b.name, about: b.role, item: "bot:" + b.id, bot: b.id })) },
      { name: "Brains", items: ["GPT-5", "GPT-5 mini", "Claude Sonnet", "Claude Code", "llama3.1"].filter(m).map((x) => ({ label: x, about: "Use this brain here", item: "brain:" + x })) },
    ].filter((g) => g.items.length);
    return groups;
  };
  function slash(s, bot, text) {
    const cmd = text.split(" ")[0];
    if (cmd === "/stop") { Sim.act("chat.stop", { bot }); return true; }
    if (cmd === "/plan") { Sim.act("chat.mode", { bot, mode: "plan" }); return true; }
    if (cmd === "/build") { Sim.act("chat.mode", { bot, mode: "build" }); return true; }
    if (cmd === "/coworker") { Sim.act("coworker.start", { bot: "pilot" }); return true; }
    if (cmd === "/brain") { Sim.openOverlay("slash-menu", { bot, filter: "" }); return true; }
    return false;
  }
  on("chat.slashPick", (s, p) => {
    const bot = p.bot || currentBot(s), it = String(p.item || "");
    Sim.closeOverlay("slash-menu");
    const c = H.chat(s, bot);
    if (it.startsWith("bot:")) { c.draft = ""; Sim.act("nav.go", { screen: "chat", params: { bot: it.slice(4) } }); return; }
    if (it.startsWith("brain:")) { c.draft = ""; Sim.act("chat.model", { bot, model: it.slice(6) }); return; }
    if (it.startsWith("skill:")) { c.draft = "/" + it.slice(6) + " "; return; }
    if (slash(s, bot, it)) { c.draft = ""; return; }
    c.draft = it + " ";
  });

  // ------------------------------------------------------------------ tasks (jobs)
  const SCRIPTS = {
    "j-build": { rate: 1 / 900, stepAt: [0.08, 0.2, 0.5, 0.75, 0.88, 1], prompt: { at: 0.62, text: "edit 3 files", files: ["core/outbox.ts", "core/outbox.test.ts", "core/retry.ts"] },
      lines: ["PASS core/outbox.test.ts › keeps order", "PASS core/outbox.test.ts › retries in place", "212 passed, 0 failed", "git add -A", "git commit -m \"Keep outbox order after retries\"", "gh pr create --title \"Fix outbox order\"", "Opened pull request #214"],
      result: "Fixed: the outbox keeps its order. Pull request #214 is open.", notify: "Forge finished: build fixed" },
  };
  function stepsFor(title) {
    return [{ text: "Getting started", state: "current", startedAt: Sim.now() }, { text: "Looking into it", state: "next" }, { text: "Doing the work", state: "next" }, { text: "Checking the result", state: "next" }];
  }
  on("job.start", (s, p) => {
    const bot = p.bot || "cindro";
    const j = { id: Sim.uid("j"), bot, chat: bot, title: p.title || "New task", kind: p.kind || "task", state: "starting", startedAt: s.clock.now, progress: 0, steps: [], tail: [], log: [], rate: p.rate || 1 / 36, lastEventAt: s.clock.now };
    if (j.kind === "coding") Object.assign(j, { agent: "Claude Code", repo: "cindro", device: "thinkpad", window: "no window", codingMode: "edit", tail: ["Starting Claude Code on thinkpad…"], log: ["$ claude --task \"" + j.title + "\""] });
    s.jobs.unshift(j);
    H.msg(s, bot, { from: "bot", kind: "card", card: { type: "job", ref: j.id } });
    Sim.later(1400, () => {
      if (j.state !== "starting") return;
      if (s.stop.active) { j.state = "stopped"; j.endedAt = s.clock.now; return; }
      j.state = "running"; j.steps = stepsFor(j.title); j.lastEventAt = s.clock.now;
    });
    return j.id;
  });
  Sim.onTick((s, dt) => {
    const now = s.clock.now;
    if (s.setup && s.setup.active) return; // first run: the sample bots don't exist yet, so their jobs wait
    s.jobs.forEach((j) => {
      if (j.state !== "running") return;
      const sc = SCRIPTS[j.id];
      const rate = sc ? sc.rate : j.rate || 1 / 60;
      j.progress = Math.min(1, (j.progress || 0) + rate * dt / 1000);
      // coding prompt ("Claude Code wants to: edit 3 files")
      if (sc && sc.prompt && !j.promptDone && j.progress >= sc.prompt.at) {
        j.promptDone = true; j.prompt = { text: sc.prompt.text, files: sc.prompt.files, at: now, answered: false }; j.state = "needs-ok"; j.lastEventAt = now;
        H.surprise(s, j.bot);
        Sim.notify({ kind: "approval", channel: "Needs you", bot: j.bot, title: H.bot(s, j.bot).name + " needs your OK", text: j.agent + " wants to " + j.prompt.text, actions: [{ label: "Allow", act: "job.allow", arg: { id: j.id } }, { label: "Deny", act: "job.deny", arg: { id: j.id } }] });
        return;
      }
      // steps
      const at = sc ? sc.stepAt : j.steps.map((x, i) => (i + 1) / j.steps.length);
      let cur = at.findIndex((x) => j.progress < x); if (cur < 0) cur = j.steps.length;
      j.steps.forEach((st, i) => {
        const want = i < cur ? "done" : i === cur ? "current" : "next";
        if (st.state !== want) { if (want === "current") st.startedAt = now; if (want === "done" && st.startedAt) st.took = Math.round((now - st.startedAt) / 1000); st.state = want; j.lastEventAt = now; }
      });
      // terminal lines
      if (j.kind === "coding" && s.clock.ticks % 4 === 0) {
        const pool = sc ? sc.lines : ["Reading files…", "Making the change", "Running tests", "All tests passed"];
        j.lineIx = j.lineIx || 0;
        if (j.lineIx < pool.length && j.progress > (j.lineIx + 1) / (pool.length + 2) + (sc ? 0.55 : 0)) { const l = pool[j.lineIx++]; j.log.push(l); j.tail = j.log.slice(-3); j.lastEventAt = now; }
      }
      (j.helpers || []).forEach((h) => { if (h.state === "running" && now - h.startedAt > 50000) { h.state = "done"; h.result = "All outbox tests pass now"; } });
      if (j.progress >= 1) finishJob(s, j, sc);
    });
    // a long quiet task says "Still working" via the selector; nothing else to do here
  });
  function finishJob(s, j, sc) {
    j.state = "done"; j.endedAt = s.clock.now; j.progress = 1; j.steps.forEach((x) => { if (x.state !== "done") { x.state = "done"; } });
    j.result = j.result || (sc && sc.result) || "Done. Details are in the chat.";
    H.happy(s, j.bot, 30000);
    H.msg(s, j.chat || j.bot, { from: "bot", kind: "card", card: { type: "receipt", ref: j.id } });
    if (j.diff) H.msg(s, j.chat || j.bot, { from: "bot", kind: "card", card: { type: "diff", ref: j.id } });
    stream(s, j.bot, j.result);
    const b = H.bot(s, j.bot);
    Sim.notify({ kind: "done", channel: "Updates", bot: j.bot, title: (sc && sc.notify) || b.name + " finished: " + Sim.fmt.lowerFirst(j.title), text: j.result, actions: [{ label: "Open", act: "nav.go", arg: { screen: "chat", params: { bot: j.bot } } }] });
    const lc = s.liveCards.find((c) => c.id === "lc-ci"); if (j.id === "j-build" && lc) { lc.value = "Passing"; lc.sub = "Fixed by Forge"; lc.updatedAt = s.clock.now; }
  }
  Sim.finishJob = (id) => { const s = Sim.state, j = H.job(s, id); if (j) finishJob(s, j, SCRIPTS[id]); };

  on("job.stop", (s, p) => {
    const j = H.job(s, p.id); if (!j || ["done", "stopped", "failed"].includes(j.state)) { Sim.toast("That task already ended.", { kind: "info" }); return; }
    j.state = "stopping";
    Sim.later(1200, () => { j.state = "stopped"; j.endedAt = s.clock.now; H.msg(s, j.chat || j.bot, { from: "system", kind: "note", text: "The task was stopped." }); });
  });
  on("job.hold", (s, p) => { const j = H.job(s, p.id); if (j && j.state === "queued") j.state = "held"; });
  on("job.resume", (s, p) => { const j = H.job(s, p.id); if (j && j.state === "held") j.state = "queued"; });
  on("job.run", (s, p) => { const j = H.job(s, p.id); if (!j) return; j.state = "running"; j.startedAt = s.clock.now; j.steps = stepsFor(j.title); j.rate = 1 / 36; j.progress = 0; j.lastEventAt = s.clock.now; });
  on("job.retry", (s, p) => { const j = H.job(s, p.id); if (!j) return; Sim.act("job.start", { bot: j.bot, title: j.title, kind: j.kind }); j.retried = true; });
  on("job.reassign", (s, p) => { const j = H.job(s, p.id); if (!j || !p.bot) return; const from = j.bot; j.bot = p.bot; j.chat = p.bot; Sim.toast("Moved from " + H.bot(s, from).name + " to " + H.bot(s, p.bot).name, { kind: "ok" }); });
  on("job.priority", (s, p) => {
    const q = Sim.sel.queue(), i = q.findIndex((j) => j.id === p.id); if (i < 0) return;
    const k = p.dir === "up" ? i - 1 : i + 1; if (k < 0 || k >= q.length) return;
    [q[i], q[k]] = [q[k], q[i]]; q.forEach((j, n) => { j.priority = n + 1; });
  });
  on("job.add", (s, p) => { const j = { id: Sim.uid("j"), bot: p.bot || "cindro", chat: p.bot || "cindro", title: p.title || "New task", kind: "task", state: "queued", priority: 99, queuedAt: s.clock.now, steps: [] }; s.jobs.push(j); Sim.sel.queue().forEach((x, n) => { x.priority = n + 1; }); Sim.toast("Added to the Queue", { kind: "ok" }); });
  on("job.allow", (s, p) => {
    const j = H.job(s, p.id); if (!j || !j.prompt) return;
    if (j.prompt.answered) { Sim.toast("Already done", { kind: "info" }); return; }
    j.prompt.answered = "allowed"; j.prompt.by = H.platform(s) === "android" ? "your phone" : "this PC"; j.state = "running"; j.lastEventAt = s.clock.now;
    j.log.push("You allowed: " + j.prompt.text); H.record(s, "You allowed " + j.agent + " to " + j.prompt.text);
  });
  on("job.deny", (s, p) => {
    const j = H.job(s, p.id); if (!j || !j.prompt) return;
    if (j.prompt.answered) { Sim.toast("Already done", { kind: "info" }); return; }
    j.prompt.answered = "denied"; j.state = "running"; j.log.push("You said no to: " + j.prompt.text + ". Trying another way.");
  });
  on("job.codingMode", (s, p) => { const j = H.job(s, p.id); if (j) { j.codingMode = p.mode; Sim.toast("Coding mode: " + p.mode, { kind: "ok" }); } });
  on("job.commit", (s, p) => { const j = H.job(s, p.id); if (j && j.diff) { j.diff.committed = true; Sim.toast("Committed 3 files to " + j.diff.branch, { kind: "ok" }); } });
  on("job.openPR", (s, p) => { const j = H.job(s, p.id); if (j && j.diff) { j.diff.committed = true; j.diff.pr = "#214"; Sim.toast("Opened pull request #214", { kind: "ok" }); } });
  on("job.steer", (s, p) => {
    const j = H.job(s, p.id); if (!j || !p.text) return;
    j.log.push("You: " + p.text); j.tail = j.log.slice(-3); j.lastEventAt = s.clock.now;
    reply(s, j.bot, "Got it, I'll do that next.", { quick: true });
  });
  on("job.fix", (s, p) => {
    const j = H.job(s, p.id); if (!j || !j.checklist) return;
    const it = j.checklist.find((x) => x.key === p.key); if (!it || it.ok) return;
    it.busy = true;
    Sim.later(1300, () => {
      it.busy = false; it.ok = true;
      if (j.checklist.every((x) => x.ok)) { j.checklist = null; j.state = "running"; j.startedAt = s.clock.now; j.steps = stepsFor(j.title); j.rate = 1 / 40; reply(s, j.bot, "Everything's ready on thinkpad. Starting now."); s.sim.laptopNotReady = false; }
    });
  });
  on("job.open", (s, p) => Sim.act("nav.go", { screen: "stage-code", params: { job: p.id } }));
  on("sim.laptopNotReady", (s) => {
    s.sim.laptopNotReady = true;
    const j = { id: Sim.uid("j"), bot: "forge", chat: "forge", title: "Fix the failing test", kind: "coding", agent: "Claude Code", repo: "cindro", device: "thinkpad", state: "blocked", startedAt: s.clock.now, steps: [], tail: [], log: [],
      checklist: [ { key: "connected", text: "thinkpad is connected", ok: true }, { key: "agent", text: "Claude Code is installed", ok: false, fix: "Install" },
        { key: "sharing", text: "Coding sharing is on", ok: false, fix: "Turn on sharing" }, { key: "paused", text: "Forge isn't paused", ok: true },
        { key: "access", text: "Forge can use ~/code", ok: false, fix: "Give Forge access" } ] };
    s.jobs.unshift(j);
    H.msg(s, "forge", { from: "bot", text: "thinkpad isn't ready for coding yet. Here's what's missing; each one is a tap." });
    H.msg(s, "forge", { from: "bot", kind: "card", card: { type: "checklist", ref: j.id } });
    Sim.act("nav.go", { screen: "chat-coding", params: { bot: "forge" } });
  });
  on("device.laptopOffline", (s, p) => {
    const d = s.devices.find((x) => x.id === "thinkpad"); if (!d) return;
    const off = p.on != null ? !!p.on : d.status !== "offline";
    d.status = off ? "offline" : "online"; d.lastSeen = s.clock.now;
    s.jobs.filter((j) => j.device === "thinkpad").forEach((j) => {
      if (off && ["running", "needs-ok"].includes(j.state)) { j.prev = j.state; j.state = "laptop-offline"; }
      else if (!off && j.state === "laptop-offline") { j.state = j.prev || "running"; j.lastEventAt = s.clock.now; }
    });
    Sim.toast(off ? "thinkpad went offline" : "thinkpad is back", { kind: off ? "warn" : "ok" });
  });

  // ------------------------------------------------------------------ approvals (Needs your OK)
  on("approval.raise", (s, p) => {
    const a = { id: Sim.uid("a"), bot: p.bot, action: p.action, why: p.why || "", rule: p.rule || "Asks first", risk: p.risk || "low", ifApprove: p.ifApprove || "", thisWill: p.thisWill || [p.ifApprove].filter(Boolean),
      command: p.command || "", scopes: p.scopes || ["Once"], scope: (p.scopes || ["Once"])[0], state: "checking", createdAt: s.clock.now, expiresAt: s.clock.now + 30 * 60000, securityClass: !!p.securityClass };
    s.approvals.unshift(a);
    H.msg(s, p.chat || p.bot, { from: "bot", kind: "card", card: { type: "approval", ref: a.id } });
    Sim.later(p.instant ? 0 : 1400, () => {
      if (a.state !== "checking") return;
      a.state = "pending"; H.surprise(s, a.bot);
      Sim.notify({ kind: "approval", channel: "Needs you", bot: a.bot, approval: a.id, title: H.bot(s, a.bot).name + " needs your OK", text: a.action,
        actions: [{ label: "Approve", act: "approval.open", arg: { id: a.id } }, { label: "Deny", act: "approval.deny", arg: { id: a.id, from: "shade" } }] });
    });
    return a.id;
  });
  const POOL = [
    { bot: "forge", action: "Open a pull request for the outbox fix", why: "Tests pass on thinkpad", rule: "Pull requests ask", risk: "low", ifApprove: "Forge opens 1 pull request on cindro. Nothing is merged.", command: "gh pr create --base main --head fix-outbox", scopes: ["Once", "For this task", "Always for this"] },
    { bot: "scout", action: "Buy the Dell S2722QC for $279", why: "It's the best value on your list", rule: "Spending money always asks", risk: "high", ifApprove: "Scout pays $279 with your saved card at Dell. Only this once.", command: "shop.checkout(store=\"dell.com\", total=279.00)", scopes: ["Once"], securityClass: true },
    { bot: "atlas", action: "Accept Priya's lunch invite", why: "You're free at 12:30", rule: "Calendar changes ask", risk: "low", ifApprove: "Atlas accepts 1 invite for today 12:30.", command: "calendar.respond(event=\"Lunch\", answer=\"yes\")", scopes: ["Once", "Always for this"] },
  ];
  on("approval.new", (s) => { const ix = (s.sim.apIx = ((s.sim.apIx || 0) + 1)) - 1; const p = POOL[ix % POOL.length]; Sim.act("approval.raise", Object.assign({}, p)); });
  on("approval.open", (s, p) => { const a = H.approval(s, p.id); if (!a) return; if (["approved", "denied", "withdrawn", "answered-elsewhere", "expired"].includes(a.state)) { Sim.toast("Already done", { kind: "info" }); return; } Sim.openOverlay("approval-sheet", { id: a.id }); });
  on("approval.scope", (s, p) => { const a = H.approval(s, p.id); if (a && a.scopes.includes(p.scope)) a.scope = p.scope; });
  on("approval.approve", (s, p) => {
    const a = H.approval(s, p.id); if (!a) return;
    if (!["pending", "pin-entry"].includes(a.state)) { Sim.toast(a.state === "waiting-phone" ? "Still waiting for your phone" : "Already done", { kind: "info" }); return; }
    if (p.scope) a.scope = p.scope;
    if (H.platform(s) === "android") { Sim.requireProof({ reason: H.bot(s, a.bot).name + ": " + a.action, then: { act: "approval.resolve", arg: { id: a.id, by: "your fingerprint" } } }); return; }
    if (!H.phonePaired(s)) { a.state = "pin-entry"; if (!Sim.hasOverlay("approval-sheet")) Sim.openOverlay("approval-sheet", { id: a.id }); return; }
    a.state = "waiting-phone";
    if (!Sim.hasOverlay("approval-sheet")) Sim.openOverlay("approval-sheet", { id: a.id });
    Sim.later(2600, () => { if (a.state === "waiting-phone") Sim.act("approval.resolve", { id: a.id, by: "your phone" }); });
  });
  on("approval.usePin", (s, p) => { const a = H.approval(s, p.id); if (a && ["pending", "waiting-phone"].includes(a.state)) a.state = "pin-entry"; });
  on("approval.pin", (s, p) => {
    const a = H.approval(s, p.id); if (!a) return;
    if (!s.vault.recoveryPin) { a.pinError = "No recovery PIN yet"; return; }
    if (s.lock.lockedUntil > s.clock.now) { a.pinError = "Locked for 30 minutes. Use your phone."; a.lockedOut = true; return; }
    if (String(p.pin || "") === "0000" || String(p.pin || "").length < 4) {
      a.pinTries = (a.pinTries || 0) + 1;
      if (a.pinTries >= 3) { s.lock.lockedUntil = s.clock.now + 30 * 60000; a.lockedOut = true; a.pinError = "Locked for 30 minutes. Use your phone."; }
      else a.pinError = "Wrong PIN. " + (3 - a.pinTries) + " tries left.";
      return;
    }
    Sim.act("approval.resolve", { id: a.id, by: "recovery PIN" });
  });
  on("approval.resolve", (s, p) => {
    const a = H.approval(s, p.id); if (!a || ["approved", "denied"].includes(a.state)) return;
    a.state = "approved"; a.by = p.by || "this PC"; a.resolvedAt = s.clock.now; a.pinError = null;
    a.receipt = "Approved " + H.scopeWord(a.scope) + " · by " + a.by + " · " + fmt.clock(s.clock.now);
    H.record(s, "You approved: " + H.bot(s, a.bot).name + " " + Sim.fmt.lowerFirst(a.action) + " (" + H.scopeWord(a.scope) + ", " + a.by + ")");
    s.notifications = s.notifications.filter((n) => n.approval !== a.id);
    Sim.later(1200, () => Sim.closeOverlay("approval-sheet"));
    afterApprove(s, a);
  });
  function afterApprove(s, a) {
    const j = a.job && H.job(s, a.job);
    if (a.id === "a-email" && j) { j.state = "running"; j.rate = 1 / 6; j.lastEventAt = s.clock.now; }
    else if (a.id === "a-screen") { s.coworker.label = "On your real screen"; s.computer.realScreen = true; s.driving.active = true; s.driving.bot = "pilot"; s.driving.until = s.clock.now + 45000; Sim.closeOverlay("consent-prompt"); }
    else if (/^Call /.test(a.action)) { Sim.act("call.dial", { bot: a.bot, with: a.action.replace(/^Call (the )?/, "").replace(/^./, (c) => c.toUpperCase()) }); }
    else Sim.later(900, () => stream(s, a.bot, "Thanks. Done: " + Sim.fmt.lowerFirst(a.action) + "."));
  }
  on("approval.deny", (s, p) => {
    const a = H.approval(s, p.id); if (!a) return;
    if (!["pending", "waiting-phone", "pin-entry", "checking"].includes(a.state)) { Sim.toast("Already done", { kind: "info" }); return; }
    a.state = "denied"; a.note = p.note || ""; a.resolvedAt = s.clock.now; a.receipt = "Denied" + (a.note ? " · asked for changes" : "") + " · " + fmt.clock(s.clock.now);
    s.notifications = s.notifications.filter((n) => n.approval !== a.id);
    Sim.closeOverlay("approval-sheet");
    const j = a.job && H.job(s, a.job); if (j && j.state === "needs-ok") { j.state = "running"; j.rate = 1 / 20; }
    stream(s, a.bot, a.note ? "Got it. I'll change it: " + a.note : "Okay, I won't. Tell me if you want something different.");
  });
  on("approval.withdraw", (s, p) => { const a = H.approval(s, p.id || (s.approvals.find((x) => x.state === "pending") || {}).id); if (a) { a.state = "withdrawn"; a.receipt = H.bot(s, a.bot).name + " withdrew this"; } });
  on("approval.answeredElsewhere", (s, p) => { const a = H.approval(s, p.id || (s.approvals.find((x) => x.state === "pending") || {}).id); if (a) { a.state = "answered-elsewhere"; a.receipt = "Answered on your phone · " + fmt.clock(s.clock.now); Sim.closeOverlay("approval-sheet"); } });
  on("approval.applyError", (s, p) => { const a = H.approval(s, p.id); if (a) { a.state = "approved"; a.applyError = "Approved, but Gmail said the address bounced. Fix: check Dana's address."; } });

  // ------------------------------------------------------------------ questions
  on("question.answer", (s, p) => {
    const q = H.question(s, p.id); if (!q) return;
    if (q.state !== "pending") { Sim.toast("Already answered", { kind: "info" }); return; }
    q.state = "answered"; q.answer = String(p.answer || "").trim() || "OK"; q.answeredAt = s.clock.now; q.by = H.platform(s) === "android" ? "your phone" : "this PC";
    if (q.id === "q-size") {
      const j = H.job(s, "j-monitors"); if (j) { j.state = "running"; j.rate = 1 / 25; j.lastEventAt = s.clock.now; j.question = null; }
      H.msg(s, "scout", { from: "me", text: q.answer });
      Sim.later(700, () => stream(s, "scout", "Thanks! Going with " + q.answer + ". Finishing the short list now."));
    } else if (q.id === "q-offsite") {
      H.msg(s, "cindro", { from: "me", text: q.answer });
      Sim.later(700, () => stream(s, "cindro", q.answer + " it is. I booked the Harbor room and told Dana."));
    } else if (q.id === "q-vm104") {
      Sim.act("vm.answer", { vm: "vm-104", option: q.answer });
    } else if (q.bot) {
      H.msg(s, q.bot, { from: "me", text: q.answer });
      Sim.later(600, () => stream(s, q.bot, "Got it: " + q.answer + "."));
    }
  });
  on("question.answeredElsewhere", (s) => { const q = s.questions.find((x) => x.state === "pending"); if (q) { q.state = "answered"; q.answer = q.options[0]; q.by = "your phone"; q.vanish = true; } });
  on("conflict.resolve", (s, p) => {
    const c = s.inbox.conflicts.find((x) => x.id === p.id); if (!c) return;
    c.state = "resolved"; c.choice = p.choice || "keep-both";
    const f = s.folders.find((x) => x.conflict === c.id); if (f) { f.state = "synced"; f.conflict = null; f.lastSync = s.clock.now; }
    const files = s.files[c.bot] || []; const fl = files.find((x) => x.name === c.file); if (fl) fl.conflict = false;
    if (c.choice === "keep-both") files.push({ name: "budget (laptop).xlsx", size: "16 KB", at: s.clock.now });
    Sim.toast(c.choice === "keep-both" ? "Kept both: budget (laptop).xlsx" : "Kept the " + (c.choice === "laptop" ? "laptop's" : "PC's") + " copy", { kind: "ok" });
  });

  // ------------------------------------------------------------------ co-worker, driving, stage: computer / browser / app / canvas / replay
  on("coworker.start", (s, p) => {
    const bot = p.bot || "pilot";
    if (p.brain) s.coworker.brain = p.brain;
    if (H.offSwitch(s, bot) || H.bot(s, bot).paused) {
      s.coworker.state = "blocked";
      H.msg(s, bot, { from: "bot", kind: "card", card: { type: "error", code: "off_switch", title: H.bot(s, bot).name + "'s Off switch is on", text: "Turn it off to let " + H.bot(s, bot).name + " work again.", fix: "Turn it off", act: "coworker.unpause", arg: { bot } } });
      return;
    }
    Sim.act("coworker.startNow", { bot });
  });
  on("coworker.unpause", (s, p) => Sim.requireProof({ reason: "Turn off " + H.bot(s, p.bot || "pilot").name + "'s Off switch", then: { act: "coworker.startNow", arg: { bot: p.bot || "pilot", unpause: true } } }));
  on("coworker.startNow", (s, p) => {
    const bot = p.bot || "pilot", b = H.bot(s, bot);
    const sw = s.security.offSwitches.find((o) => o.bot === bot); if (sw) sw.on = false; b.paused = false;
    s.coworker.state = "starting"; s.coworker.bot = bot; s.coworker.label = "On " + b.name + "'s own desktop";
    H.msg(s, bot, { from: "bot", kind: "card", card: { type: "peek", bot } });
    Sim.later(1800, () => { s.coworker.state = "live"; s.computer.state = "live"; stream(s, bot, "I'm on my own desktop. Tell me what to do; you can watch here."); });
  });
  on("coworker.noFrames", (s) => { s.coworker.state = "no-frames"; s.computer.state = "no-frames"; Sim.later(3000, () => { s.coworker.state = "live"; s.computer.state = "live"; }); });
  on("coworker.askRealScreen", (s) => {
    let a = H.approval(s, "a-screen"); a.state = "pending"; a.createdAt = s.clock.now; a.scope = "Once";
    H.msg(s, "pilot", { from: "bot", text: "To type your shopping list in Notepad I need your real screen. Can I?" });
    H.msg(s, "pilot", { from: "bot", kind: "card", card: { type: "approval", ref: "a-screen" } });
    if (H.platform(s) === "windows") {
      Sim.openOverlay("consent-prompt", { id: "a-screen" });
      Sim.notify({ kind: "consent", channel: "Needs you", bot: "pilot", title: "Pilot wants to use your screen", text: "To type in Notepad. Allow once?", approval: "a-screen", actions: [{ label: "Allow once", act: "consent.allow", arg: {} }, { label: "Deny", act: "consent.deny", arg: {} }] });
    } else Sim.notify({ kind: "approval", channel: "Needs you", bot: "pilot", title: "Pilot needs your OK", text: a.action, approval: "a-screen", actions: [{ label: "Approve", act: "approval.open", arg: { id: "a-screen" } }] });
  });
  on("consent.allow", (s, p) => { const a = H.approval(s, "a-screen"); if (a.state !== "pending") { Sim.toast("Already done", { kind: "info" }); Sim.closeOverlay("consent-prompt"); return; } a.scope = p.remember ? "Always for this" : "Once"; Sim.act("approval.resolve", { id: "a-screen", by: "this PC" }); if (p.remember) a.receipt = "Allowed always for Notepad · on this PC · " + fmt.clock(s.clock.now); });
  on("consent.deny", (s) => { Sim.act("approval.deny", { id: "a-screen" }); Sim.closeOverlay("consent-prompt"); });
  on("coworker.stop", (s) => { s.coworker.state = "stopped"; s.computer.state = "stopped"; s.driving.active = false; s.coworker.label = "On Pilot's own desktop"; s.computer.realScreen = false; });
  on("driving.stop", (s) => { if (!s.driving.active) return; s.driving.active = false; s.driving.demo = false; s.computer.realScreen = false; s.coworker.label = "On Pilot's own desktop"; Sim.toast(s.driving.bot === "pilot" ? "Pilot stopped using your computer" : "Stopped", { kind: "info" }); });
  on("driving.demo", (s) => { s.driving.active = true; s.driving.demo = true; s.driving.bot = "pilot"; s.driving.step = 0; s.driving.until = s.clock.now + 9000 * Sim.speed; });
  Sim.onTick((s, dt) => {
    const c = s.computer;
    if (c.state === "live") { c.frame += c.fps; if (c.driver === "bot" && s.clock.ticks % 2 === 0) { c.pathIx = ((c.pathIx || 0) + 1) % c.path.length; c.cursor = { x: c.path[c.pathIx][0], y: c.path[c.pathIx][1] }; if (c.pathIx % 3 === 0) c.clicks++; } c.budgetUsed = Math.min(c.budget, c.budgetUsed + dt / 60000); }
    if (s.driving.active) { s.driving.step++; if (s.driving.until && s.clock.now > s.driving.until) { s.driving.active = false; s.driving.demo = false; } }
    const r = s.replay; if (r.playing) { r.pos = Math.min(r.steps.length - 1, r.pos + (r.speed * dt) / 2000); if (r.pos >= r.steps.length - 1) r.playing = false; }
  });
  on("stage.takeControl", (s) => { if (H.platform(s) === "android") { Sim.requireProof({ reason: "Control Pilot's desktop", then: { act: "stage.takeControlNow" } }); return; } Sim.act("stage.takeControlNow"); });
  on("stage.takeControlNow", (s) => { s.computer.driver = "you"; Sim.toast("You have the controls. Pilot is waiting.", { kind: "ok" }); });
  on("stage.giveBack", (s) => { s.computer.driver = "bot"; Sim.toast("Pilot has the controls again", { kind: "info" }); });
  on("stage.budget", (s, p) => { s.computer.budget = +p.minutes || 30; });
  on("stage.openApp", (s, p) => { const app = p.app || "Notepad"; s.computer.windows.push({ title: app, x: 20 + s.computer.windows.length * 6, y: 18 + s.computer.windows.length * 5, w: 46, h: 50 }); if (s.computer.windows.length > 4) s.computer.windows.shift(); });
  on("stage.click", (s, p) => { s.computer.cursor = { x: +p.x || 50, y: +p.y || 50 }; s.computer.clicks++; });
  on("stage.switchBot", (s, p) => { s.computer.bot = p.bot || "pilot"; });
  on("browser.go", (s, p) => { const b = s.browser, t = b.tabs[b.active]; const url = String(p.url || "").replace(/^https?:\/\//, "").trim(); if (!url) return; t.history = t.history.slice(0, t.index + 1); t.history.push(url); t.index = t.history.length - 1; t.url = url; t.title = (b.pages[url] || {}).title || url; load(s); });
  on("browser.back", (s) => { const t = s.browser.tabs[s.browser.active]; if (t.index > 0) { t.index--; t.url = t.history[t.index]; t.title = (s.browser.pages[t.url] || {}).title || t.url; load(s); } });
  on("browser.forward", (s) => { const t = s.browser.tabs[s.browser.active]; if (t.index < t.history.length - 1) { t.index++; t.url = t.history[t.index]; t.title = (s.browser.pages[t.url] || {}).title || t.url; load(s); } });
  on("browser.reload", (s) => load(s));
  on("browser.newTab", (s) => { s.browser.tabs.push({ title: "New tab", url: "google.com/search?q=budget+4k+monitor", history: ["google.com/search?q=budget+4k+monitor"], index: 0 }); s.browser.active = s.browser.tabs.length - 1; load(s); });
  on("browser.tab", (s, p) => { s.browser.active = Math.max(0, Math.min(s.browser.tabs.length - 1, +p.i || 0)); });
  on("browser.closeTab", (s, p) => { if (s.browser.tabs.length > 1) { s.browser.tabs.splice(+p.i, 1); s.browser.active = 0; } });
  on("browser.click", (s, p) => { const map = { "Dell S2722QC review": "tomshardware.com/reviews/dell-s2722qc", "The 5 best budget 4K monitors": "rtings.com/monitor/reviews/best/budget-4k" }; Sim.act("browser.go", { url: map[p.link] || "rtings.com/monitor/reviews/best/budget-4k" }); });
  on("browser.screenshot", (s) => { (s.files.scout = s.files.scout || []).unshift({ name: "screenshot-" + fmt.clock24(s.clock.now).replace(":", "") + ".png", size: "240 KB", at: s.clock.now }); Sim.toast("Screenshot saved to Scout's folder", { kind: "ok" }); });
  function load(s) { s.browser.state = "loading"; Sim.later(800, () => { s.browser.state = "live"; }); }
  on("app.reload", (s, p) => { const a = Sim.sel.botApp(p.bot || "scout"); a.state = "loading"; Sim.later(700, () => { a.state = "running"; }); });
  on("app.askChange", (s, p) => { const bot = p.bot || "scout"; H.msg(s, bot, { from: "me", text: p.text || "Add a column for the stand" }); Sim.later(400, () => stream(s, bot, "Sure, I'll add that to the app. Give me a minute.")); Sim.toast("Asked " + H.bot(s, bot).name, { kind: "ok" }); });
  on("app.error", (s, p) => { const a = Sim.sel.botApp(p.bot || "scout"); a.state = "error"; a.error = "The app stopped: it tried to load a page outside its sandbox."; });
  on("replay.play", (s) => { const r = s.replay; if (r.pos >= r.steps.length - 1) r.pos = 0; r.playing = true; });
  on("replay.pause", (s) => { s.replay.playing = false; });
  on("replay.step", (s, p) => { const r = s.replay; r.playing = false; r.pos = Math.max(0, Math.min(r.steps.length - 1, Math.round(r.pos) + (p.dir === "back" ? -1 : 1))); });
  on("replay.seek", (s, p) => { const r = s.replay; r.pos = Math.max(0, Math.min(r.steps.length - 1, +p.pos || 0)); });
  on("replay.speed", (s, p) => { s.replay.speed = +p.x || (s.replay.speed === 1 ? 2 : s.replay.speed === 2 ? 4 : 1); });
  on("replay.end", (s) => { s.replay.pos = s.replay.steps.length - 1; s.replay.playing = false; });

  // ------------------------------------------------------------------ voice
  on("voice.open", (s, p) => { const v = s.voiceSession; v.bot = p.bot || v.bot || "cindro"; v.state = s.sim.noMic ? "no-mic" : "idle"; v.captions = []; v.reply = ""; if (s.ui.screen !== "voice") Sim.act("nav.go", { screen: "voice", params: { bot: v.bot } }); });
  on("voice.holdStart", (s) => { const v = s.voiceSession; if (s.sim.noMic) { v.state = "no-mic"; return; } if (v.state === "speaking") v.reply = ""; v.state = "listening"; v.captions = []; v.heard = ""; });
  on("voice.holdEnd", (s, p) => { const v = s.voiceSession; if (v.state !== "listening") return; heard(s, p.text || "What's next on my calendar?"); });
  on("voice.say", (s, p) => heard(s, p.text || ""));
  function heard(s, text) {
    const v = s.voiceSession; if (!text) return;
    v.heard = text; v.captions.push({ who: "You", text }); v.state = "thinking";
    const approve = /approve|yes do it/i.test(text);
    const say = approve ? "I can't approve by voice. Tap Approve on the card." : /calendar|next/i.test(text) ? "Stand-up at 11, then lunch with Priya at 12:30." : "Sure, I'm on it.";
    Sim.later(1200, () => {
      if (v.state !== "thinking") return;
      v.state = "speaking"; v.reply = ""; const words = say.split(" "); let i = 0;
      const step = () => { if (v.state !== "speaking") return; i++; v.reply = words.slice(0, i).join(" "); if (i < words.length) Sim.later(220, step); else { v.captions.push({ who: H.bot(s, v.bot).name, text: say }); Sim.later(700, () => { if (v.state === "speaking") v.state = v.handsFree ? "listening" : "idle"; }); } };
      Sim.later(220, step);
    });
  }
  on("voice.interrupt", (s) => { const v = s.voiceSession; if (v.state === "speaking") { v.state = "listening"; v.reply = ""; } });
  on("voice.handsFree", (s, p) => { const v = s.voiceSession; v.handsFree = p.on != null ? !!p.on : !v.handsFree; if (v.handsFree && v.state === "idle") v.state = "listening"; if (!v.handsFree && v.state === "listening") v.state = "idle"; });
  on("voice.mute", (s) => { const v = s.voiceSession; v.state = v.state === "muted" ? "idle" : "muted"; });
  on("voice.output", (s, p) => { s.voice.output = p.device || s.voice.outputs[(s.voice.outputs.indexOf(s.voice.output) + 1) % s.voice.outputs.length]; });
  on("voice.switchBot", (s, p) => { s.voiceSession.bot = p.bot || "cindro"; });
  on("voice.close", (s) => { const v = s.voiceSession; v.state = "idle"; v.handsFree = false; Sim.closeOverlay("an-qs-tile"); if (s.ui.screen === "voice") Sim.act("nav.back"); });
  on("voice.noMic", (s, p) => { s.sim.noMic = p.on != null ? !!p.on : !s.sim.noMic; if (s.sim.noMic) s.voiceSession.state = "no-mic"; else if (s.voiceSession.state === "no-mic") s.voiceSession.state = "idle"; });
  on("voice.wakeWord", (s, p) => { s.voice.wakeWord = p.on != null ? !!p.on : !s.voice.wakeWord; });
  on("voice.sayHey", (s) => {
    if (!s.voice.wakeWord) { Sim.toast("\"Hey Cindro\" is off.", { kind: "info", action: { label: "Turn on", act: "voice.wakeWord", arg: { on: true } } }); return; }
    s.voiceSession.state = "listening"; s.voiceSession.bot = "cindro";
    if (H.platform(s) === "android") { Sim.openOverlay("an-qs-tile", { state: "listening", wake: true }); Sim.notify({ key: "hey-" + s.clock.ticks, kind: "info", channel: "Ongoing", bot: "cindro", title: "Listening for Hey Cindro", text: "Say what you need", actions: [{ label: "Stop", act: "voice.close" }] }); }
    else Sim.act("summon.open", { listening: true });
  });
  on("qs.tap", (s) => { Sim.openOverlay("an-qs-tile", { state: "listening" }); s.voiceSession.state = s.sim.noMic ? "no-mic" : "listening"; });
  on("qs.longPress", (s) => { Sim.closeOverlay("an-qs-tile"); Sim.act("voice.open", { bot: "cindro" }); });
  Sim.onTick((s) => { const v = s.voiceSession; v.level = v.state === "listening" ? Math.round(20 + Sim.rand() * 70) : 0; });

  // ------------------------------------------------------------------ calls
  Sim.onTick((s) => {
    const c = s.call;
    if (c && c.state === "live" && c.script && c.script.length && s.clock.ticks % 8 === 0) c.transcript.push(c.script.shift());
    const sc = s.screening;
    if (sc && sc.state === "screening" && sc.script.length && s.clock.ticks % 3 === 0) sc.transcript.push(sc.script.shift());
    const inc = s.incoming;
    if (inc && inc.state === "ringing" && s.clock.now - inc.at > 25000) { inc.state = "missed"; s.callHistory.unshift({ id: Sim.uid("c"), with: inc.from, bot: inc.bot, dir: "missed", at: s.clock.now }); Sim.closeOverlay("an-incoming-call"); }
  });
  on("call.dial", (s, p) => {
    const bot = p.bot || "echo";
    s.call = { id: Sim.uid("call"), bot, with: p.with || "Dr. Lee's office", number: p.number || "", dir: p.dir || "out", state: "dialing", startedAt: s.clock.now, muted: false, takenOver: false, transcript: [], script: [{ who: H.bot(s, bot).name, text: "Hi, I'm calling for Sam." }, { who: "Them", text: "Sure, how can I help?" }] };
    Sim.later(1200, () => { if (s.call && s.call.state === "dialing") s.call.state = "ringing"; });
    Sim.later(2800, () => { if (s.call && s.call.state === "ringing") { s.call.state = "live"; s.call.startedAt = s.clock.now; } });
    if (s.ui.screen !== "call") Sim.act("nav.go", { screen: "call" });
  });
  on("call.bot", (s, p) => { const bot = p.bot || "echo"; Sim.act("call.dial", { bot, with: "You", dir: "in-app" }); s.call.script = [{ who: H.bot(s, bot).name, text: "Hi Sam! What can I do?" }]; });
  on("call.start", (s, p) => { Sim.act("approval.raise", { bot: p.bot || "echo", action: "Call " + (p.to || "the pharmacy"), why: p.why || "You asked me to call", rule: "Bot calls ask (quiet hours, 3 per hour)", risk: "low", ifApprove: (H.bot(s, p.bot || "echo").name) + " makes 1 call.", command: "phone.call(to=\"" + (p.number || "+15550193311") + "\")", scopes: ["Once"] }); });
  on("call.callMe", (s, p) => { Sim.toast(H.bot(s, p.bot || "echo").name + " will call you in a moment", { kind: "ok" }); Sim.later(2000, () => Sim.act("call.incoming", { bot: p.bot || "echo" })); });
  on("call.mute", (s) => { if (s.call) s.call.muted = !s.call.muted; });
  on("call.takeOver", (s) => { if (!s.call || s.call.state !== "live") return; s.call.takenOver = true; s.call.transcript.push({ who: "Note", text: "You took over the call. " + H.bot(s, s.call.bot).name + " is listening." }); });
  on("call.end", (s) => {
    const c = s.call; if (!c || ["ended", "failed"].includes(c.state)) return;
    c.state = "ended"; c.endedAt = s.clock.now; c.duration = fmt.dur((c.endedAt - c.startedAt) / 1000);
    c.summary = c.with === "Dr. Lee's office" ? "Moved your cleaning to Thursday at 4 pm. They'll text a reminder." : "Call with " + c.with + " ended after " + c.duration + ".";
    s.callHistory.unshift({ id: Sim.uid("c"), with: c.with, bot: c.bot, dir: c.dir, at: c.startedAt, duration: c.duration, summary: c.summary, transcript: c.transcript.map((t) => t.who + ": " + t.text) });
    const j = s.jobs.find((x) => x.id === c.job); if (j) { j.state = "done"; j.endedAt = s.clock.now; j.result = c.summary; H.happy(s, c.bot); }
    H.msg(s, c.bot, { from: "bot", kind: "card", card: { type: "call", ref: c.id, ended: true, summary: c.summary, duration: c.duration, with: c.with } });
  });
  on("call.fail", (s) => { if (s.call) { s.call.state = "failed"; s.call.error = "The line is busy. Try again in a few minutes."; } });
  on("call.retry", (s) => { const c = s.call; Sim.act("call.dial", { bot: c ? c.bot : "echo", with: c ? c.with : "Dr. Lee's office" }); });
  on("call.noLine", (s, p) => { s.phoneLine.setUp = p.on != null ? !p.on : !s.phoneLine.setUp; });
  on("call.incoming", (s, p) => {
    const bot = p.bot || "echo";
    s.incoming = { bot, from: p.from || H.bot(s, bot).name, state: "ringing", at: s.clock.now };
    Sim.notify({ kind: "call", channel: "Urgent", bot, title: "Incoming call", text: s.incoming.from + " is calling", actions: [{ label: "Answer", act: "call.accept" }, { label: "Decline", act: "call.decline" }] });
    if (H.platform(s) === "android") Sim.openOverlay("an-incoming-call", {});
    else { s.call = { id: Sim.uid("call"), bot, with: s.incoming.from, dir: "in", state: "ringing", startedAt: s.clock.now, transcript: [], script: [] }; Sim.act("nav.go", { screen: "call" }); }
  });
  on("call.accept", (s) => {
    const inc = s.incoming; Sim.closeOverlay("an-incoming-call");
    if (!inc) { if (s.call && s.call.state === "ringing") { s.call.state = "live"; s.call.startedAt = s.clock.now; } return; }
    inc.state = "answered"; s.incoming = null;
    s.call = { id: Sim.uid("call"), bot: inc.bot, with: "You", dir: "in", state: "live", startedAt: s.clock.now, muted: false, takenOver: false, transcript: [{ who: H.bot(s, inc.bot).name, text: "Hi Sam! Your cleaning moved to Thursday at 4. Want me to add a reminder?" }], script: [{ who: "You", text: "Yes please." }] };
    Sim.act("nav.go", { screen: "call" });
  });
  on("call.decline", (s) => { const inc = s.incoming; Sim.closeOverlay("an-incoming-call"); if (inc) { inc.state = "missed"; s.incoming = null; s.callHistory.unshift({ id: Sim.uid("c"), with: inc.from, bot: inc.bot, dir: "missed", at: s.clock.now }); } else if (s.call && s.call.state === "ringing") { s.call.state = "ended"; } });
  on("call.replyText", (s, p) => { Sim.act("call.decline"); Sim.toast("Sent: " + (p.text || "Can't talk now, text me"), { kind: "ok" }); });
  on("call.screen", (s) => {
    s.screening = { from: "Unknown (555) 013-8842", bot: "echo", state: "screening", startedAt: s.clock.now, transcript: [{ who: "Echo", text: "Hi, this is Sam's assistant. Who's calling, please?" }],
      script: [{ who: "Caller", text: "We've been trying to reach you about your car's extended warranty." }, { who: "Echo", text: "Sam isn't interested, thanks." }, { who: "Caller", text: "It'll only take a minute…" }] };
    Sim.openOverlay("call-screening", {});
    Sim.notify({ kind: "call", channel: "Updates", bot: "echo", title: "Echo is screening a call", text: "Unknown (555) 013-8842", actions: [{ label: "Listen", act: "overlay.open", arg: { id: "call-screening" } }] });
  });
  on("screen.takeOver", (s) => { if (s.screening) { s.screening.state = "you-took-over"; s.screening.transcript.push({ who: "Note", text: "You took over the call." }); } });
  function endScreen(s, note) { const sc = s.screening; if (!sc) return; sc.state = "ended"; s.callHistory.unshift({ id: Sim.uid("c"), with: sc.from, bot: "echo", dir: "screened", at: sc.startedAt, note }); Sim.later(1200, () => Sim.closeOverlay("call-screening")); }
  on("screen.end", (s) => endScreen(s, "Echo screened it: car warranty"));
  on("screen.block", (s) => { endScreen(s, "Blocked"); Sim.toast("Blocked (555) 013-8842", { kind: "ok" }); });

  // ------------------------------------------------------------------ texts and message threads
  on("msg.open", (s, p) => { const t = s.inbox.threads.find((x) => x.id === p.thread); if (t) t.unread = false; s.ui.view.thread = p.thread; });
  on("msg.close", (s) => { s.ui.view.thread = null; });
  on("msg.reply", (s, p) => {
    const t = s.inbox.threads.find((x) => x.id === p.thread); if (!t || !String(p.text || "").trim()) return;
    t.messages.push({ from: "me", text: String(p.text).trim(), at: s.clock.now, state: s.conn.state === "online" ? "sent" : "waiting" }); t.at = s.clock.now; t.unread = false;
    if (t.kind === "bot" && t.bot) Sim.later(900, () => { t.messages.push({ from: "them", text: "Got it, thanks!", at: s.clock.now }); });
  });
  on("msg.quick", (s, p) => {
    const t = s.inbox.threads.find((x) => x.id === p.thread); if (!t) return;
    t.replies = null; t.unread = false; t.messages.push({ from: "me", text: p.reply, at: s.clock.now });
    if (p.thread === "t-echo" && p.reply === "Call them") { Sim.act("call.start", { bot: "echo", to: "Dr. Lee's office", number: "+15550142290" }); return; }
    Sim.later(800, () => { t.messages.push({ from: "them", text: p.thread === "t-echo" ? "Great, it's in your calendar." : "Thanks!", at: s.clock.now }); });
  });
  on("msg.delete", (s, p) => {
    if (s.conn.state !== "online") { const t = s.inbox.threads.find((x) => x.id === p.thread); if (t) t.pendingDelete = true; Sim.toast("Will delete when you're back online", { kind: "info" }); return; }
    s.inbox.threads = s.inbox.threads.filter((x) => x.id !== p.thread); s.ui.view.thread = null; Sim.toast("Deleted", { kind: "ok", action: { label: "Undo", act: "ui.toast", arg: { text: "Restored" } } });
  });
  on("msg.callBack", (s, p) => { const who = p.with || "Mom"; Sim.act("call.dial", { bot: "echo", with: who, dir: "out" }); });
  on("sms.open", (s, p) => { const t = s.sms.threads.find((x) => x.id === p.thread); if (t) t.unread = false; s.ui.view.sms = p.thread; });
  on("sms.close", (s) => { s.ui.view.sms = null; });
  on("sms.reply", (s, p) => {
    const t = s.sms.threads.find((x) => x.id === p.thread); if (!t || !String(p.text || "").trim()) return;
    if (!s.sms.permission) { Sim.toast("Cindro needs permission to send texts", { kind: "warn", action: { label: "Allow", act: "sms.permission" } }); return; }
    t.messages.push({ from: "me", text: String(p.text).trim(), at: s.clock.now }); t.at = s.clock.now;
  });
  on("sms.allowBot", (s, p) => { s.sms.botMaySend = p.on != null ? !!p.on : !s.sms.botMaySend; if (s.sms.botMaySend) { const t = s.sms.threads.find((x) => x.id === "s-mom"); Sim.later(1500, () => t.messages.push({ from: "bot", bot: "echo", text: "Sam's in meetings until 3, will call after!", at: s.clock.now, sentBy: "Echo" })); } });
  on("sms.retry", (s, p) => { const t = s.sms.threads.find((x) => x.id === p.thread); const m = t && t.messages.find((x) => x.failed); if (m) { m.failed = false; m.reason = null; m.at = s.clock.now; Sim.toast("Sent", { kind: "ok" }); } });
  on("sms.permission", (s, p) => { s.sms.permission = p.on != null ? !!p.on : true; });

  // ------------------------------------------------------------------ STOP everything
  on("stop.all", (s) => {
    if (s.stop.active) return;
    s.stop = { active: true, at: s.clock.now, resuming: false, paused: [] };
    s.bots.forEach((b) => { b.rt.turn = null; b.rt.thinking = false; b.rt.streaming = false; b.rt.tool = false; });
    s.jobs.forEach((j) => { if (["running", "starting", "needs-ok", "needs-input"].includes(j.state)) { s.stop.paused.push({ id: j.id, prev: j.state }); j.state = "paused"; } });
    if (s.call && s.call.state === "live") Sim.act("call.end");
    s.voiceSession.state = "idle"; s.driving.active = false;
    H.record(s, "You pressed STOP: everything paused");
    Sim.closeOverlay("stop-everything");
    Sim.notify({ key: "stop-" + s.stop.at, kind: "urgent", channel: "Urgent", bot: "cindro", title: "Everything is stopped", text: "Resume on your phone", actions: [{ label: "Resume", act: "stop.resume" }] });
  });
  on("stop.resume", (s) => {
    if (!s.stop.active) return;
    if (H.platform(s) === "android") { Sim.requireProof({ reason: "Resume everything", then: { act: "stop.resumeNow" } }); return; }
    s.stop.resuming = true;
    Sim.later(3000, () => { if (s.stop.active && s.stop.resuming) Sim.act("stop.resumeNow"); });
  });
  on("stop.resumeNow", (s) => {
    s.stop.paused.forEach((x) => { const j = H.job(s, x.id); if (j && j.state === "paused") j.state = x.prev === "starting" ? "running" : x.prev; });
    s.stop = { active: false, at: 0, resuming: false, paused: [] };
    H.record(s, "You resumed everything"); Sim.toast("Everything is running again", { kind: "ok" });
  });

  // ------------------------------------------------------------------ desktop lock (lock-gate) and unlock from the phone
  on("lock.desktop", (s, p) => {
    const on = p.on != null ? !!p.on : !s.lock.desktop;
    s.lock.desktop = on; s.lock.state = "locked"; s.lock.tries = 0;
    if (on) Sim.openOverlay("lock-gate", {}); else Sim.closeOverlay("lock-gate");
  });
  on("lock.withPhone", (s) => {
    s.lock.state = "waiting-for-phone"; s.lock.expiresAt = s.clock.now + 60000; s.lock.req = Sim.uid("ul");
    Sim.notify({ kind: "unlock", channel: "Needs you", bot: "cindro", title: "Unlock Cindro on WORK-PC?", text: "Someone is at your PC and asked to unlock Cindro.", actions: [{ label: "Approve", act: "unlock.open" }, { label: "Deny", act: "unlock.deny" }] });
    const req = s.lock.req;
    Sim.later(8000, () => { if (s.lock.req === req && s.lock.state === "waiting-for-phone" && H.platform(s) === "windows") Sim.act("unlock.approveNow"); });
  });
  on("lock.newRequest", (s) => Sim.act("lock.withPhone"));
  on("lock.pin", (s, p) => {
    const pin = String(p.pin || "");
    if (pin === "0000" || pin.length < 4) { s.lock.tries++; s.lock.state = "wrong-pin"; return; }
    Sim.act("lock.desktop", { on: false }); Sim.toast("Unlocked", { kind: "ok" });
  });
  on("lock.password", (s, p) => {
    if (!String(p.password || "")) return;
    H.msg(s, "cindro", { from: "system", kind: "note", text: "Password used (not shown)" });
    Sim.act("lock.desktop", { on: false });
  });
  on("unlock.open", (s) => { if (H.platform(s) === "android") Sim.openOverlay("an-unlock-desktop", {}); else Sim.act("unlock.approveNow"); });
  on("unlock.approve", (s) => Sim.requireProof({ reason: "Unlock Cindro on WORK-PC", then: { act: "unlock.approveNow" } }));
  on("unlock.approveNow", (s) => {
    Sim.closeOverlay("an-unlock-desktop");
    if (!s.lock.desktop) { Sim.toast("WORK-PC is already unlocked", { kind: "info" }); return; }
    s.lock.state = "unlocked"; Sim.later(900, () => Sim.act("lock.desktop", { on: false }));
    H.record(s, "You unlocked Cindro on WORK-PC from your phone");
  });
  on("unlock.deny", (s) => { s.lock.state = "denied"; Sim.closeOverlay("an-unlock-desktop"); });
  Sim.onTick((s) => { if (s.lock.state === "waiting-for-phone" && s.clock.now > s.lock.expiresAt) s.lock.state = "expired"; });

  // ------------------------------------------------------------------ war room (red alert + conference)
  on("warroom.start", (s, p) => {
    s.warRoom.state = "confirm"; s.warRoom.reason = p.reason || "The website is down";
    Sim.confirm({ title: "Start a red alert?", thisWill: ["Pull every bot into one group chat", "Pause routines until it's over", "Call you if nobody answers in 5 minutes"], confirm: "Start red alert", danger: true, then: { act: "warroom.go" } });
  });
  on("warroom.go", (s) => {
    const w = s.warRoom; w.state = "live"; w.startedAt = s.clock.now; w.roster = Sim.sel.bots().map((b) => ({ bot: b.id, state: "joined" })); w.messages = [];
    const lines = [["cindro", "Red alert: " + w.reason + ". Everyone report in."], ["forge", "Checking the last deploy now."], ["pilot", "Opening the status page on my desktop."], ["scout", "Searching for outage reports."], ["forge", "Found it: the last deploy broke the login page. Rolling back."]];
    lines.forEach((l, i) => Sim.later(900 * (i + 1), () => { if (w.state === "live" || w.state === "conference") w.messages.push({ bot: l[0], text: l[1], at: s.clock.now }); }));
    const c = H.bot(s, "cindro"); c.rt.alert = true;
  });
  on("warroom.cancel", (s) => { s.warRoom.state = "idle"; Sim.act("confirm.no"); });
  on("warroom.conference", (s) => { if (s.warRoom.state === "live") { s.warRoom.state = "conference"; s.warRoom.roster.forEach((r) => { r.state = "on the call"; }); } });
  on("warroom.leave", (s) => { s.warRoom.state = "ended"; s.warRoom.endedAt = s.clock.now; const c = H.bot(s, "cindro"); c.rt.alert = false; });
  on("warroom.say", (s, p) => { if (p.text) s.warRoom.messages.push({ bot: "me", text: p.text, at: s.clock.now }); });

  // ------------------------------------------------------------------ summon bar (Win+Space)
  on("summon.open", (s, p) => { s.summon.state = p.listening ? "listening" : "open"; s.summon.text = ""; Sim.openOverlay("summon-bar", {}); if (p.listening) Sim.later(1600, () => { if (s.summon.state === "listening") { s.summon.text = "What's next on my calendar?"; s.summon.state = "open"; } }); });
  on("summon.listen", (s) => Sim.act("summon.open", { listening: true }));
  on("summon.input", (s, p) => { s.summon.text = String(p.value || ""); });
  on("summon.send", (s, p) => {
    const text = String(p.text != null ? p.text : s.summon.text || "").trim(); if (!text) return;
    s.summon.state = "sent"; s.summon.text = "";
    Sim.act("chat.send", { bot: s.summon.bot, text });
    Sim.later(1300, () => { Sim.closeOverlay("summon-bar"); s.summon.state = "closed"; Sim.toast("Sent to " + H.bot(s, s.summon.bot).name, { kind: "ok", action: { label: "Open chat", act: "nav.go", arg: { screen: "chat", params: { bot: s.summon.bot } } } }); });
  });
  on("summon.bot", (s, p) => { s.summon.bot = p.bot || "cindro"; });
  on("summon.close", (s) => { s.summon.state = "closed"; Sim.closeOverlay("summon-bar"); });
  on("summon.shortcut", (s) => { s.summon.shortcut = s.summon.shortcut === "Win+Space" ? "Ctrl+Alt+J" : "Win+Space"; Sim.toast("Shortcut is now " + s.summon.shortcut, { kind: "ok" }); });
})();

// Plan mode (chat-plan): "Approve & build", "Request changes" with a note, "Leave plan mode".
// Added because the inventory lists these actions and the states building / changes-requested,
// but no action produced them. Backwards compatible: only registers names nobody registered yet.
(function () {
  "use strict";
  const Sim = window.Sim, H = Sim.helpers;
  const on = (name, fn) => { if (!Sim.actions().includes(name)) Sim.on(name, fn); };
  const me = (p, text) => p.messages.push({ id: Sim.uid("m"), from: "me", at: Sim.now(), state: "sent", text });
  const bot = (p, text) => p.messages.push({ id: Sim.uid("m"), from: "bot", at: Sim.now(), state: "sent", text });
  on("plan.approve", (s) => {
    const p = s.plan; if (!p || p.state === "building") { Sim.toast("Already building", { kind: "info" }); return; }
    p.state = "building"; p.note = ""; me(p, "Approve and build");
    H.chat(s, p.bot).mode = "build";
    p.job = Sim.act("job.start", { bot: p.bot, title: "Build: " + Sim.fmt.lowerFirst(p.proposal.title), kind: "coding" });
    bot(p, "Building it now. You can watch the steps here or in the coding view.");
  });
  on("plan.changes", (s, a) => {
    const p = s.plan; if (!p) return;
    const note = String(a.note || a.text || "").trim(); if (!note) { Sim.toast("Write what to change first", { kind: "info" }); return; }
    p.state = "changes-requested"; p.note = note; me(p, note);
    Sim.later(1600, () => {
      if (p.state !== "changes-requested") return;
      p.proposal.version = (p.proposal.version || 1) + 1;
      p.proposal.steps = p.proposal.steps.concat(["Change: " + note]);
      p.state = "plan-ready"; bot(p, "Updated the plan (version " + p.proposal.version + ") with your note.");
    });
  });
  on("plan.leave", (s) => {
    const p = s.plan; if (!p) return;
    H.chat(s, p.bot).mode = "chat";
    Sim.act("nav.go", { screen: "chat", params: { bot: p.bot } });
    Sim.toast("Left plan mode", { kind: "info" });
  });
})();
