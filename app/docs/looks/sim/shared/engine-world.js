// Engine part 3: bots, home, inbox, routines, modes, memory, skills, accounts, tools, devices, pairing,
// settings sections, security, vault, usage, updates, custom page, window and phone states, random events.
(function () {
  "use strict";
  const Sim = window.Sim, H = Sim.helpers, on = Sim.on, fmt = Sim.fmt;
  const toast = (t, k) => Sim.toast(t, { kind: k || "ok" });
  const byId = (arr, id) => arr.find((x) => x.id === id);

  // ------------------------------------------------------------------ settings (generic)
  // settings.set { key, value }: plain preferences (theme, level, reducedMotion, wake, startWithWindows,
  // notifications, homeSummary, sounds). Security keys go through Sim.secureChange (X5) instead.
  on("settings.set", (s, p) => {
    if (!(p.key in s.settings)) { console.warn("Sim: unknown setting", p.key); return; }
    s.settings[p.key] = p.value;
    if (p.key === "theme" && Sim.applyTheme) Sim.applyTheme();
    if (p.key === "reducedMotion" && Sim.applyMotion) Sim.applyMotion();
  });
  on("settings.toggle", (s, p) => Sim.act("settings.set", { key: p.key, value: !s.settings[p.key] }));
  on("settings.saveFail", (s, p) => { const k = p.key || "notifications"; const was = s.settings[k]; s.settings[k] = !was; Sim.later(700, () => { s.settings[k] = was; Sim.toast("Couldn't save that. Changed it back.", { kind: "error", action: { label: "Try again", act: "settings.toggle", arg: { key: k } } }); }); });
  on("settings.askCindro", (s, p) => { const c = H.chat(s, "cindro"); c.draft = p.text || "Can you change this for me?"; Sim.act("nav.go", { screen: "chat", params: { bot: "cindro" } }); });

  // ------------------------------------------------------------------ bots
  on("bot.pin", (s, p) => { const b = H.bot(s, p.bot); if (b) { b.pinned = p.on != null ? !!p.on : !b.pinned; toast(b.name + (b.pinned ? " pinned" : " unpinned")); } });
  on("bot.trick", (s, p) => { const b = H.bot(s, p.bot); if (!b) return; const tricks = ["hop", "spin", "squish", "wiggle", "love", "dizzy", "wink", "bigjump", "zoom", "blush", "hop2"]; b.rt.trick = p.trick || tricks[Math.floor(Sim.rand() * tricks.length)]; b.rt.trickAt = Date.now(); setTimeout(() => { if (Date.now() - b.rt.trickAt >= 1150) { b.rt.trick = null; Sim.changed(); } }, 1250); });
  on("bot.archive", (s, p) => { const b = H.bot(s, p.bot); if (!b || b.executive) return; Sim.confirm({ title: "Archive " + b.name + "?", thisWill: ["Stop " + b.name + "'s routines", "Keep its chat, memory and files", "You can restore it any time"], confirm: "Archive", then: { act: "bot.archiveNow", arg: { bot: b.id } } }); });
  on("bot.archiveNow", (s, p) => { const b = H.bot(s, p.bot); if (b) { b.archived = true; b.pinned = false; } });
  on("bot.restore", (s, p) => { const b = H.bot(s, p.bot); if (b) { b.archived = false; b.rt.happyUntil = s.clock.now + 6000; toast(b.name + " is back"); } });
  on("bot.brain", (s, p) => { const b = H.bot(s, p.bot); if (!b) return; b.brain[p.slot || "chat"] = p.value; b.brainTest = null; toast(b.name + "'s " + (p.slot || "chat") + " brain: " + p.value); });
  on("bot.brainDefault", (s, p) => { const b = H.bot(s, p.bot); if (b) { b.brain = { chat: "ChatGPT · GPT-5 mini", work: "Codex · GPT-5", phone: "Mistral · Small" }; toast("Using the default brains"); } });
  on("bot.brainEffort", (s, p) => { const b = H.bot(s, p.bot); if (b) b.effort = p.value; });
  on("bot.brainFallback", (s, p) => { const b = H.bot(s, p.bot); if (b) { b.fallback = p.value || "ChatGPT · GPT-5 mini"; toast("Fallback: " + b.fallback); } });
  on("bot.brainTest", (s, p) => {
    const b = H.bot(s, p.bot); if (!b) return;
    b.brainTest = { state: "testing" };
    Sim.later(1400, () => { b.brainTest = b.id === "scout" ? { state: "failed", text: "Claude said: weekly limit reached. It resets Thursday.", fix: "Use the fallback", act: "bot.brainFallback", arg: { bot: b.id } } : { state: "ok", text: "Asked \"Say hi in five words\": \"Hi Sam, ready to help!\"" }; });
  });
  on("bot.stage", (s, p) => {
    const b = H.bot(s, p.bot); if (!b) return;
    const order = ["Watch", "Assist", "Trusted"], i = order.indexOf(b.stage), j = Math.max(0, Math.min(2, i + (p.dir === "down" ? -1 : 1)));
    if (j === i) return;
    if (j > i) { Sim.secureChange("stage:" + b.id, order[j], "Raise " + b.name + " to " + order[j]); return; }
    b.stage = order[j]; toast(b.name + " is now " + order[j]);
  });
  Sim.secureApplier("stage", (s, v, key) => { const b = H.bot(s, key.split(":")[1]); if (b) b.stage = v; });
  on("bot.release", (s, p) => { s.settings.bots.holds = s.settings.bots.holds.filter((h) => h.id !== p.id); toast("Released"); });
  on("bot.link", (s, p) => { s.settings.bots.links.push({ a: p.a || "atlas", b: p.b || "echo", text: H.bot(s, p.a || "atlas").name + " can ask " + H.bot(s, p.b || "echo").name + " for help" }); toast("Linked"); });
  on("suggestion.hide", (s, p) => { s.suggestions = s.suggestions.filter((x) => x.id !== p.id); });

  // hire a bot
  on("hire.open", (s, p) => { const sg = byId(s.suggestions, p.id) || s.suggestions[0]; const base = sg ? sg.proposal : { name: "Penny", body: "circle", color: "#a855f7", personality: "steady", role: "Bills and receipts", brain: "ChatGPT · GPT-5 mini" }; s.hire = { state: "proposal", from: sg ? sg.id : null, why: sg ? sg.why : "", draft: Object.assign({}, base) }; Sim.openOverlay("hire-sheet", {}); });
  on("hire.edit", (s, p) => { if (s.hire) s.hire.draft[p.field] = p.value; });
  on("hire.confirm", (s) => {
    if (!s.hire) return;
    if (H.platform(s) === "android") { s.hire.state = "waiting-for-fingerprint"; Sim.requireProof({ reason: "Hire " + s.hire.draft.name, then: { act: "hire.born" }, cancel: { act: "hire.back" } }); return; }
    Sim.act("hire.born");
  });
  on("hire.back", (s) => { if (s.hire) s.hire.state = "proposal"; });
  on("hire.born", (s) => {
    const d = s.hire.draft, id = d.name.toLowerCase().replace(/[^a-z0-9]/g, "") || Sim.uid("bot");
    if (!H.bot(s, id)) s.bots.push({ id, name: d.name, color: d.color, body: d.body, personality: d.personality, role: d.role, pinned: false, stage: "Watch", voice: "Nova", brain: { chat: d.brain, work: d.brain, phone: "Mistral · Small" }, folder: "~/Cindro/" + d.name, mode: "Ask", rt: { thinking: false, streaming: false, tool: false, alert: false, happyUntil: s.clock.now + 30000, surprisedUntil: 0 }, born: s.clock.now });
    s.hire.state = "born"; s.hire.bot = id;
    if (s.hire.from) s.suggestions = s.suggestions.filter((x) => x.id !== s.hire.from);
    H.msg(s, id, { from: "bot", text: "Hi Sam, I'm " + d.name + ". I'll look after your " + Sim.fmt.lowerFirst(d.role) + "." });
    Sim.later(1800, () => { Sim.closeOverlay("hire-sheet"); });
  });
  on("hire.dismiss", (s) => { s.hire = null; Sim.closeOverlay("hire-sheet"); });

  // bot studio (edits a draft, Save applies it)
  on("studio.open", (s, p) => { const b = H.bot(s, p.bot || "forge"); s.studio = { bot: b.id, state: "editing", draft: { name: b.name, body: b.body, color: b.color, personality: b.personality, voice: b.voice, folder: b.folder } }; Sim.act("nav.go", { screen: "bot-studio", params: { bot: b.id } }); });
  on("studio.edit", (s, p) => { if (!s.studio || s.studio.bot !== (p.bot || s.studio.bot)) { const b = H.bot(s, p.bot || "forge"); s.studio = { bot: b.id, state: "editing", draft: { name: b.name, body: b.body, color: b.color, personality: b.personality, voice: b.voice, folder: b.folder } }; } s.studio.draft[p.field] = p.value; s.studio.state = "editing"; });
  on("studio.previewVoice", (s) => toast("Playing a sample of " + ((s.studio && s.studio.draft.voice) || "Nova"), "info"));
  on("studio.save", (s) => {
    const st = s.studio; if (!st) return; st.state = "saving";
    Sim.later(700, () => { const b = H.bot(s, st.bot); Object.assign(b, { name: st.draft.name || b.name, body: st.draft.body, color: st.draft.color, personality: st.draft.personality, voice: st.draft.voice, folder: st.draft.folder }); st.state = "saved"; b.rt.happyUntil = s.clock.now + 6000; });
  });

  // ------------------------------------------------------------------ home, live cards, canvas, pop-outs
  on("liveCard.save", (s, p) => { const c = Sim.sel.liveCard(p.id); if (c) { c.onHome = true; c.order = 99; Sim.sel.homeCards().forEach((x, i) => { x.order = i + 1; }); toast("Saved to Home"); } });
  on("liveCard.remove", (s, p) => { const c = Sim.sel.liveCard(p.id); if (c) { if (s.ui.screen === "stage-canvas") s.liveCards = s.liveCards.filter((x) => x.id !== p.id); else c.onHome = false; } });
  on("liveCard.move", (s, p) => { const list = Sim.sel.homeCards(), i = list.findIndex((c) => c.id === p.id), k = i + (p.dir === "up" ? -1 : 1); if (i < 0 || k < 0 || k >= list.length) return; [list[i], list[k]] = [list[k], list[i]]; list.forEach((c, n) => { c.order = n + 1; }); });
  on("liveCard.popout", (s, p) => { const id = p.id || "lc-bh"; if (!s.ui.popouts.includes(id)) s.ui.popouts.push(id); Sim.openOverlay("popout-card", { id }); });
  on("liveCard.closePopout", (s, p) => { s.ui.popouts = s.ui.popouts.filter((x) => x !== p.id); Sim.closeOverlay("popout-card"); });
  on("liveCard.stale", (s, p) => { const c = Sim.sel.liveCard(p.id || "lc-bh"); if (c) c.updatedAt = s.clock.now - 3600000; });
  on("canvas.clear", (s) => Sim.confirm({ title: "Clear the canvas?", thisWill: ["Remove all Live cards from this chat's canvas", "Cards saved to Home stay"], confirm: "Clear", then: { act: "canvas.clearNow" } }));
  on("canvas.clearNow", (s) => { s.liveCards = s.liveCards.filter((c) => c.onHome); });
  on("brief.play", (s) => { const b = byId(s.inbox.updates, "u-brief"); if (b) b.played = true; s.voiceSession.bot = "cindro"; s.voiceSession.state = "speaking"; s.voiceSession.reply = b ? b.items.join(". ") : ""; Sim.later(6000, () => { if (s.voiceSession.state === "speaking") s.voiceSession.state = "idle"; }); toast("Playing your brief", "info"); });
  on("brief.runNow", (s) => { const b = byId(s.inbox.updates, "u-brief"); if (b) { b.at = s.clock.now; b.items = ["Stand-up in a few minutes", "Forge is fixing the build", "Snow from 3 pm: leave early for the dentist"]; b.played = false; } toast("New brief ready"); });
  on("home.reorder", (s, p) => Sim.act("liveCard.move", p));

  // ------------------------------------------------------------------ inbox: updates, captures, files
  on("update.mark", (s, p) => {
    const u = byId(s.inbox.updates, p.id); if (!u) return;
    if (p.as === "later") u.later = true; else if (p.as === "done") u.done = true; else if (p.as === "not-important") { u.done = true; u.muted = true; } else if (p.as === "always") u.always = true;
    toast({ later: "Moved to Later", done: "Marked done", "not-important": "Got it. Less like this.", always: "I'll always tell you about this" }[p.as] || "Done");
  });
  on("update.mute", (s, p) => { s.inbox.updates.filter((u) => u.from === p.from).forEach((u) => { u.done = true; u.muted = true; }); toast("Muted " + p.from); });
  on("update.seen", (s) => { s.inbox.seenUpdatesAt = s.clock.now; });
  on("review.approve", (s, p) => {
    const u = byId(s.inbox.updates, p.id); if (!u || u.resolved) { Sim.toast("Already done", { kind: "info" }); return; }
    u.resolved = "approved"; u.done = true;
    if (u.sub === "memory") s.memories.unshift({ id: Sim.uid("mem"), text: u.title.replace(/^Remember: /, ""), bot: u.bot, source: "Approved review · today", at: s.clock.now });
    if (u.sub === "skill") { const k = s.skills.find((x) => x.name === "pr-triage"); if (k) k.version = 3; }
    toast(u.sub === "skill" ? "Skill saved" : "Remembered");
  });
  on("review.reject", (s, p) => { const u = byId(s.inbox.updates, p.id); if (u) { u.resolved = "rejected"; u.done = true; toast("Not saved"); } });
  on("capture.reroute", (s, p) => { const c = byId(s.inbox.captures, p.id); if (c) { c.to = p.bot || "atlas"; c.status = "Sent to " + H.bot(s, c.to).name; toast(c.status); } });
  on("capture.delete", (s, p) => { s.inbox.captures = s.inbox.captures.filter((c) => c.id !== p.id); });
  on("capture.drop", (s, p) => {
    const name = p.name || "receipt-coffee-beans.pdf";
    const c = { id: Sim.uid("cap"), from: "Dropped on PC", what: name, kind: /\.pdf$/.test(name) ? "pdf" : "image", to: "atlas", status: "Reading it…", extracted: "", at: s.clock.now };
    s.inbox.captures.unshift(c);
    Sim.later(1500, () => { c.status = "Filed in Drive"; c.extracted = "Coffee beans · $18.40 · 14 Dec"; });
    toast("Captured " + name, "info");
  });
  on("share.send", (s, p) => {
    const bot = p.bot || "scout";
    const c = { id: Sim.uid("cap"), from: "Phone share", what: p.what || "Screenshot from Chrome", kind: "image", to: bot, status: s.conn.state === "online" ? "Sent to " + H.bot(s, bot).name : "Waiting to send", note: p.note || "", extracted: "", at: s.clock.now, queued: s.conn.state !== "online" };
    s.inbox.captures.unshift(c);
    Sim.closeOverlay("an-share-target");
    toast(c.queued ? "Will send when you're back online" : "Sent to " + H.bot(s, bot).name);
  });
  on("share.open", (s) => Sim.openOverlay("an-share-target", { what: "Screenshot from Chrome" }));
  on("file.offer", (s, p) => { s.fileOffer = { id: Sim.uid("fo"), bot: p.bot || "forge", name: p.name || "build-report.pdf", size: p.size || "182 KB", state: p.tooBig ? "too-big" : "offered" }; Sim.openOverlay("file-offer", {}); });
  on("file.offerAction", (s, p) => {
    const f = s.fileOffer; if (!f) return;
    if (p.v === "dismiss") { s.fileOffer = null; Sim.closeOverlay("file-offer"); return; }
    f.state = p.v === "save" ? "saved" : p.v === "share" ? "shared" : "opened";
    toast({ save: "Saved to Downloads", share: "Shared", open: "Opened " + f.name }[p.v] || "Done");
    Sim.later(1200, () => { if (s.fileOffer === f) { s.fileOffer = null; Sim.closeOverlay("file-offer"); } });
  });
  on("file.upload", (s, p) => { const bot = p.bot || "forge"; (s.files[bot] = s.files[bot] || []).unshift({ name: p.name || "photo-2041.jpg", size: "1.2 MB", at: s.clock.now }); toast("Uploaded to " + H.bot(s, bot).name + "'s folder"); });
  on("file.download", (s, p) => toast("Downloaded " + (p.name || "file")));
  on("file.rename", (s, p) => { const f = (s.files[p.bot] || []).find((x) => x.name === p.name); if (f && p.to) { f.name = p.to; toast("Renamed"); } });
  on("file.delete", (s, p) => { s.files[p.bot] = (s.files[p.bot] || []).filter((x) => x.name !== p.name); toast("Deleted"); });
  on("note.add", (s, p) => { s.notes.unshift({ id: Sim.uid("n"), bot: p.bot || "atlas", title: p.title || "New note", text: p.text || "", at: s.clock.now }); toast("Note added"); });
  on("note.edit", (s, p) => { const n = byId(s.notes, p.id); if (n) { if (p.title != null) n.title = p.title; if (p.text != null) n.text = p.text; n.at = s.clock.now; } });
  on("note.remove", (s, p) => { s.notes = s.notes.filter((n) => n.id !== p.id); });
  on("action.cancel", (s, p) => { const a = byId(s.actionHistory, p.id); if (a && a.cancellable) { a.state = "cancelled"; a.cancellable = false; toast("Cancelled"); } });

  // ------------------------------------------------------------------ routines, modes
  on("routine.toggle", (s, p) => { const r = byId(s.routines, p.id); if (!r) return; if (H.platform(s) === "android" && !p.ok) { Sim.requireProof({ reason: (r.on ? "Turn off " : "Turn on ") + r.name, then: { act: "routine.toggle", arg: { id: r.id, ok: true } } }); return; } r.on = !r.on; toast(r.name + (r.on ? " is on" : " is off")); });
  on("routine.runNow", (s, p) => { const r = byId(s.routines, p.id); if (!r) return; r.lastRun = s.clock.now; Sim.act("job.start", { bot: r.bot, title: r.name }); toast("Running " + r.name + " now"); });
  on("routine.snooze", (s, p) => { const r = byId(s.routines, p.id); if (r) { r.nextAt += (p.minutes || 60) * 60000; toast(r.name + " snoozed " + (p.minutes || 60) + " min"); } });
  on("routine.add", (s, p) => {
    if (H.platform(s) === "android" && !p.ok) { Sim.requireProof({ reason: "Add a routine", then: { act: "routine.add", arg: Object.assign({}, p, { ok: true }) } }); return; }
    s.routines.push({ id: Sim.uid("r"), name: p.name || "Check the weather", when: p.when || "Daily 8:00 am", bot: p.bot || "cindro", kind: "routine", on: true, nextAt: s.clock.now + 21 * 3600000 + 18 * 60000 });
    toast("Routine added");
  });
  on("routine.edit", (s, p) => { const r = byId(s.routines, p.id); if (!r) return; if (H.platform(s) === "android" && !p.ok) { Sim.requireProof({ reason: "Edit " + r.name, then: { act: "routine.edit", arg: Object.assign({}, p, { ok: true }) } }); return; } if (p.when) r.when = p.when; if (p.name) r.name = p.name; toast("Saved"); });
  on("routine.remove", (s, p) => { const r = byId(s.routines, p.id); if (r) Sim.confirm({ title: "Remove " + r.name + "?", thisWill: ["Stop this routine for good", "Past runs stay in the Activity record"], confirm: "Remove", then: { act: "routine.removeNow", arg: { id: r.id } } }); });
  on("routine.removeNow", (s, p) => { s.routines = s.routines.filter((r) => r.id !== p.id); });
  on("routine.webhook", (s, p) => { const r = byId(s.routines, p.id || "r-prices"); if (!r || !r.webhook) return; if (r.webhook.shown) { Sim.toast("The address was shown once. Make a new one to see it again.", { kind: "info", action: { label: "Make a new one", act: "routine.webhookNew", arg: { id: r.id } } }); return; } r.webhook.shown = true; r.webhook.reveal = { url: "https://cindro.local/hooks/w/8f2c91d4", token: "whk_" + "7Qx2Lm9Pa3Rt" }; Sim.later(60000, () => { r.webhook.reveal = null; }); });
  on("routine.webhookNew", (s, p) => { const r = byId(s.routines, p.id); if (r && r.webhook) { r.webhook.shown = false; Sim.act("routine.webhook", { id: r.id }); } });
  Sim.onTick((s) => {
    s.routines.forEach((r) => {
      if (!r.on || s.clock.now < r.nextAt) return;
      r.lastRun = s.clock.now; r.nextAt += r.kind === "check-in" ? 7 * 86400000 : 86400000;
      if (r.kind === "reminder" || r.kind === "check-in") Sim.notify({ key: "rem-" + r.id + "-" + r.lastRun, kind: "reminder", channel: "Updates", bot: r.bot, title: r.name, text: r.kind === "check-in" ? "Time for your check-in" : "Stand-up in 5 minutes", actions: [{ label: "Snooze", act: "routine.snooze", arg: { id: r.id, minutes: 10 } }] });
    });
  });
  on("sim.reminder", (s) => { const r = byId(s.routines, "r-plants"); Sim.notify({ key: "rem-plants-" + s.clock.now, kind: "reminder", channel: "Updates", bot: "cindro", title: "Water the plants", text: "Your Sunday check-in", actions: [{ label: "Done", act: "ui.dismissOsToast" }, { label: "Snooze", act: "routine.snooze", arg: { id: "r-plants", minutes: 60 } }] }); if (r) r.lastRun = s.clock.now; });
  on("mode.switch", (s, p) => { const m = s.modes.list.find((x) => x.id === p.id || x.name === p.name); if (!m) return; s.modes.override = { name: m.name, until: s.clock.now + (p.minutes || 60) * 60000 }; toast(m.name + " for " + (p.minutes || 60) + " min"); Sim.closeOverlay("mode-chip"); });
  on("mode.override", (s, p) => Sim.act("mode.switch", p));
  on("mode.clearOverride", (s) => { s.modes.override = null; toast("Back to your schedule"); });
  on("mode.end", (s) => { const w = s.modes.waited; s.modes.override = null; s.modes.active = "Free"; s.modes.until = null; Sim.closeOverlay("mode-chip"); Sim.toast(w + " things waited for you", { kind: "info", action: { label: "Show me", act: "nav.go", arg: { screen: "inbox-needs-you" } } }); });
  on("mode.add", (s, p) => { s.modes.list.push({ id: Sim.uid("mode"), name: p.name || "Driving", when: p.when || "Phone says you are driving", rules: ["Calls read out loud"] }); toast("Mode added"); });
  on("mode.edit", (s, p) => { const m = s.modes.list.find((x) => x.id === p.id); if (m) { if (p.when) m.when = p.when; if (p.rule) m.rules.push(p.rule); toast("Saved"); } });
  on("mode.phoneSignals", (s, p) => { s.modes.phoneSignals = p.on != null ? !!p.on : !s.modes.phoneSignals; });
  Sim.onTick((s) => { const o = s.modes.override; if (o && s.clock.now > o.until) s.modes.override = null; });

  // ------------------------------------------------------------------ memory, skills, commands
  on("memory.add", (s, p) => { if (!String(p.text || "").trim()) return; s.memories.unshift({ id: Sim.uid("mem"), text: String(p.text).trim(), bot: p.bot || "shared", source: "You said it · today", at: s.clock.now }); toast("Remembered"); });
  on("memory.forget", (s, p) => { const m = byId(s.memories, p.id); if (!m) return; s.memories = s.memories.filter((x) => x.id !== p.id); Sim.toast("Forgotten", { kind: "ok", action: { label: "Undo", act: "memory.restore", arg: { m } } }); });
  on("memory.restore", (s, p) => { if (p.m) s.memories.unshift(p.m); });
  on("memory.pin", (s, p) => { const m = byId(s.memories, p.id); if (m) m.pinned = !m.pinned; });
  on("memory.edit", (s, p) => { const m = byId(s.memories, p.id); if (m && p.text) { m.text = p.text; toast("Saved"); } });
  on("memory.share", (s, p) => { const m = byId(s.memories, p.id); if (m) { m.bot = p.bot || "shared"; toast("Shared with " + (m.bot === "shared" ? "every bot" : H.bot(s, m.bot).name)); } });
  on("memory.export", (s, p) => { if (H.platform(s) === "android" && !p.ok) { Sim.requireProof({ reason: "Export your memory", then: { act: "memory.export", arg: { ok: true } } }); return; } s.memoryStats.exporting = true; Sim.later(1500, () => { s.memoryStats.exporting = false; toast("Exported " + s.memories.length + " memories to Downloads"); }); });
  on("memory.dreaming", (s, p) => { s.memoryStats.dreaming.on = p.on != null ? !!p.on : !s.memoryStats.dreaming.on; });
  on("skill.install", (s, p) => { s.skills.push({ id: Sim.uid("sk"), name: p.name || "notion-sync", bots: [p.bot || "atlas"], origin: "Add-on", version: 1, active: true, about: p.about || "Keep Notion pages in sync" }); toast("Skill installed"); });
  on("skill.assign", (s, p) => { const k = byId(s.skills, p.id); if (k && p.bot && !k.bots.includes(p.bot)) { k.bots.push(p.bot); toast(k.name + " assigned to " + H.bot(s, p.bot).name); } });
  on("skill.activate", (s, p) => { const k = byId(s.skills, p.id); if (k) { k.active = !k.active; toast(k.name + (k.active ? " is on" : " is off")); } });
  on("skill.edit", (s, p) => { const k = byId(s.skills, p.id); if (!k) return; if (p.body != null) k.body = p.body; k.version++; (k.history = k.history || []).unshift({ version: k.version, at: "Today", by: "You" }); toast("Saved version " + k.version); });
  on("skill.rollback", (s, p) => { const k = byId(s.skills, p.id); if (k && k.version > 1) { k.version = p.version || k.version - 1; toast("Rolled back to version " + k.version); } });
  on("skill.unarchive", (s, p) => { const k = byId(s.skills, p.id); if (k) { k.archived = false; k.active = true; toast(k.name + " is back"); } });
  on("skill.improve", (s, p) => { const k = byId(s.skills, p.id) || s.skills[0]; const c = H.chat(s, k.bots[0] || "cindro"); c.draft = "Improve the " + k.name + " skill: "; Sim.act("nav.go", { screen: "chat", params: { bot: k.bots[0] || "cindro" } }); });
  on("command.create", (s, p) => { const name = "/" + String(p.name || "standup").replace(/^\//, ""); if (s.commands.some((c) => c.name === name)) { Sim.toast(name + " already exists", { kind: "warn" }); return; } s.commands.push({ name, about: p.about || "Your command", by: "you" }); toast(name + " created"); });

  // ------------------------------------------------------------------ accounts, browser sign-in, tool connections, add-ons
  on("account.connect", (s, p) => { const a = byId(s.accounts, p.id) || { name: p.id }; s.browserSignin = { service: a.name || p.service || "Google", id: p.id, from: p.from || "settings", state: "waiting", startedAt: s.clock.now, expiresAt: s.clock.now + 5 * 60000 }; Sim.openOverlay("browser-signin", {}); });
  on("browser.approve", (s) => {
    const b = s.browserSignin; if (!b || b.state !== "waiting") return;
    b.state = "connected";
    const a = byId(s.accounts, b.id); if (a) { a.status = "connected"; a.as = a.as || "sam.k@gmail.com"; if (a.id === "canvas") { a.as = "Northwind High"; a.grants = [{ bot: "scout", part: "Courses", read: "on", write: "off" }]; } }
    if (Sim.onBrowserSignin) Sim.onBrowserSignin(b);
    Sim.later(1100, () => { Sim.closeOverlay("browser-signin"); });
  });
  on("browser.cancel", (s) => { const b = s.browserSignin; if (!b) return; b.state = "cancelled"; if (Sim.onBrowserSignin) Sim.onBrowserSignin(b); });
  on("browser.retry", (s) => { const b = s.browserSignin; if (b) { b.state = "waiting"; b.expiresAt = s.clock.now + 5 * 60000; } });
  Sim.onTick((s) => { const b = s.browserSignin; if (b && b.state === "waiting" && s.clock.now > b.expiresAt) { b.state = "timed-out"; if (Sim.onBrowserSignin) Sim.onBrowserSignin(b); } });
  on("account.remove", (s, p) => { const a = byId(s.accounts, p.id); if (a) Sim.confirm({ title: "Remove " + a.name + "?", thisWill: ["Sign Cindro out of " + a.name, "Bots lose access to " + a.parts.join(", "), "Nothing in " + a.name + " is deleted"], confirm: "Remove", then: { act: "account.removeNow", arg: { id: a.id } } }); });
  on("account.removeNow", (s, p) => { const a = byId(s.accounts, p.id); if (a) { a.status = "not-connected"; a.grants = []; a.as = null; } });
  on("account.grant", (s, p) => {
    const a = byId(s.accounts, p.id); if (!a) return;
    let g = a.grants.find((x) => x.bot === p.bot && x.part === p.part);
    if (!g) { g = { bot: p.bot, part: p.part, read: "off", write: "off" }; a.grants.push(g); }
    const widen = p.value === "on" && g[p.field] !== "on";
    if (widen && !p.ok) { Sim.secureChange("grant:" + a.id + ":" + p.bot + ":" + p.part + ":" + p.field, p.value, "Let " + H.bot(s, p.bot).name + " " + p.field + " " + p.part); return; }
    g[p.field] = p.value;
  });
  Sim.secureApplier("grant", (s, v, key) => { const [, id, bot, part, field] = key.split(":"); const a = byId(s.accounts, id); const g = a && a.grants.find((x) => x.bot === bot && x.part === part); if (g) g[field] = v; });
  on("account.mailWatch", (s, p) => { const a = byId(s.accounts, "google"); if (a) a.mailWatch = p.on != null ? !!p.on : !a.mailWatch; });
  on("account.saveDrafts", (s, p) => { const a = byId(s.accounts, "google"); if (a) a.saveDrafts = p.on != null ? !!p.on : !a.saveDrafts; });
  on("github.app", (s) => { s.ui.view.filePicker = { kind: "pem", files: ["cindro-bot.2026-12-14.private-key.pem", "id_ed25519.pub"] }; });
  on("github.pickFile", (s, p) => { s.ui.view.filePicker = null; const a = byId(s.accounts, "github"); if (!/\.pem$/.test(p.name || "")) { Sim.toast("That isn't a GitHub app key. Pick the .pem file.", { kind: "error" }); return; } a.app = { as: "cindro-bot", file: p.name }; a.as = "cindro-bot (app)"; toast("Connected as cindro-bot"); });
  on("canvas.token", (s, p) => { const t = String(p.token || "").trim(); if (!t) return; const a = byId(s.accounts, "canvas"); a.status = "connected"; a.as = "token …" + t.slice(-3); s.vault.items.unshift({ id: Sim.uid("vk"), name: "Canvas token", kind: "key", tail: t.slice(-3), usedBy: ["scout"], at: s.clock.now }); toast("Saved to the vault · Canvas …" + t.slice(-3)); });
  on("tool.add", (s, p) => { const t = { id: Sim.uid("tc"), name: p.name || "Notion", by: "you", owner: "Cindro", status: "new", on: false, count: 0 }; s.tools.push(t); Sim.act("tool.test", { id: t.id }); });
  on("tool.test", (s, p) => { const t = byId(s.tools, p.id); if (!t) return; t.status = "testing"; Sim.later(1300, () => { if (t.name === "Home Assistant" && t.change) { t.status = "changed"; t.test = "Works, but 2 tools changed. Approve the change to keep using them."; } else { t.status = "working"; t.count = t.count || 5; t.test = "Connected · " + t.count + " tools"; if (!t.on) Sim.act("tool.toggle", { id: t.id }); } }); });
  on("tool.fail", (s, p) => { const t = byId(s.tools, p.id || "tc-ha"); if (t) { t.status = "failed"; t.test = "Couldn't reach it: connection refused at 192.168.1.20:8123. Fix: check Home Assistant is running."; } });
  on("tool.toggle", (s, p) => { const t = byId(s.tools, p.id); if (!t) return; if (!t.on) { Sim.secureChange("tool:" + t.id, true, "Turn on " + t.name); return; } t.on = false; });
  Sim.secureApplier("tool", (s, v, key) => { const t = byId(s.tools, key.split(":")[1]); if (t) t.on = v; });
  on("tool.remove", (s, p) => { const t = byId(s.tools, p.id); if (t) Sim.confirm({ title: "Remove " + t.name + "?", thisWill: ["Bots lose its " + t.count + " tools", "You can add it again later"], confirm: "Remove", then: { act: "tool.removeNow", arg: { id: t.id } } }); });
  on("tool.removeNow", (s, p) => { s.tools = s.tools.filter((t) => t.id !== p.id); });
  on("tool.approveChange", (s, p) => { const t = byId(s.tools, p.id || "tc-ha"); if (t) { t.change = null; t.status = "working"; t.test = null; toast("Change approved"); } });
  on("addon.install", (s, p) => { const a = byId(s.addons, p.id); if (a && !a.installed) Sim.secureChange("addon:" + a.id, true, "Install " + a.name); });
  Sim.secureApplier("addon", (s, v, key) => { const a = byId(s.addons, key.split(":")[1]); if (a) a.installed = v; });
  on("addon.remove", (s, p) => { const a = byId(s.addons, p.id); if (a) a.installed = false; });

  // ------------------------------------------------------------------ devices, pairing, this device, folders
  on("pair.start", (s, p) => {
    const kind = p.kind || "phone";
    s.pair = { id: Sim.uid("pair"), kind, code: kind === "browser" ? "BX-7Q4M" : "482 913", expiresAt: s.clock.now + 5 * 60000, state: "waiting", mirror: [], startedAt: s.clock.now };
    if (!p.inline) Sim.openOverlay("pair-sheet", { kind });
  });
  on("pair.kind", (s, p) => Sim.act("pair.start", { kind: p.kind, inline: true }));
  on("pair.newCode", (s) => { if (!s.pair) return; s.pair.code = String(100000 + Math.floor(Sim.rand() * 899999)).replace(/(\d{3})(\d{3})/, "$1 $2"); s.pair.expiresAt = s.clock.now + 5 * 60000; s.pair.state = "waiting"; });
  on("pair.simulateJoin", (s) => {
    const pr = s.pair; if (!pr) return;
    pr.state = "paired"; s.phone.unpaired = false;
    if (pr.kind === "phone") {
      if (!s.devices.some((d) => d.id === "pixel")) s.devices.push({ id: "pixel", name: "Pixel 8", kind: "Android phone", icon: "phone", status: "online", battery: 81, network: "Wi-Fi", approvals: "Fingerprint", lastSeen: s.clock.now, missed: 0 });
      ["Notifications", "Stay connected", "Fingerprint approvals", "Recovery PIN", "What bots may use"].forEach((t, i) => Sim.later(900 * (i + 1), () => { if (s.pair === pr) pr.mirror.push(t); }));
    } else if (pr.kind === "computer") { if (!s.devices.some((d) => d.id === "laptop2")) s.devices.push({ id: "laptop2", name: "studio-mac", kind: "Laptop", icon: "laptop", status: "online", lastSeen: s.clock.now }); }
    else toast("Chrome is connected");
  });
  on("pair.copyCode", () => toast("Code copied"));
  on("pair.openExtensions", () => toast("Address copied: chrome://extensions. Paste it in Chrome.", "info"));
  on("pair.openFolder", () => toast("Opened the extension folder", "info"));
  on("pair.close", (s) => { Sim.closeOverlay("pair-sheet"); });
  Sim.onTick((s) => { const pr = s.pair; if (pr && pr.state === "waiting" && s.clock.now > pr.expiresAt) pr.state = "expired"; });
  on("device.remove", (s, p) => {
    const d = byId(s.devices, p.id); if (!d) return;
    const phone = d.id === "pixel";
    Sim.confirm({ title: (phone && H.platform(s) === "android" ? "Unpair this phone?" : "Remove " + d.name + "?"), thisWill: phone ? ["Remove only this phone", "Approvals will need a recovery PIN until you pair a phone again", "Saved card previews are wiped"] : ["Remove only " + d.name, "Bots stop using it right away"], confirm: phone ? "Unpair" : "Remove", danger: true, then: { act: phone ? "device.unpairPhone" : "device.removeNow", arg: { id: d.id } } });
  });
  on("device.removeNow", (s, p) => { s.devices = s.devices.filter((d) => d.id !== p.id); });
  on("device.unpairPhone", (s) => { s.phone.unpaired = true; s.phone.previewsWiped = true; s.devices = s.devices.filter((d) => d.id !== "pixel"); toast("Phone unpaired. Previews wiped."); });
  on("device.install", (s, p) => {
    const d = byId(s.devices, p.device || "thinkpad"); const a = d && d.coding.find((x) => x.name === p.agent); if (!a) return;
    a.state = "installing"; a.lines = []; a.text = "Installing…";
    const lines = ["Downloading " + a.name + " 1.8.2 (64 MB)", "Checking the signature", "Installing to ~/.local/bin", "Done: " + a.name + " is installed"];
    lines.forEach((l, i) => Sim.later(700 * (i + 1), () => { a.lines.push(l); a.progress = (i + 1) / lines.length; if (i === lines.length - 1) { a.state = "signin"; a.text = "Installed · Sign in"; } }));
  });
  on("device.signin", (s, p) => { const d = byId(s.devices, p.device || "thinkpad"); const a = d && d.coding.find((x) => x.name === p.agent); if (!a) return; a.state = "signing-in"; a.text = "Signing in…"; Sim.later(1600, () => { a.state = "ready"; a.text = "Installed & signed in"; }); });
  on("device.sharing", (s, p) => { const d = byId(s.devices, p.device || "thinkpad"); if (!d) return; const v = p.on != null ? !!p.on : !d.sharing; if (v && !d.sharing) { Sim.secureChange("sharing:" + d.id, true, "Turn on sharing for " + d.name); return; } d.sharing = v; });
  Sim.secureApplier("sharing", (s, v, key) => { const d = byId(s.devices, key.split(":")[1]); if (d) d.sharing = v; });
  on("device.addFolder", (s, p) => { const d = byId(s.devices, p.device || "thinkpad"); if (d) { d.sharedFolders.push(p.path || "~/Documents/work"); toast("Shared " + (p.path || "~/Documents/work")); } });
  on("device.lend", (s, p) => { const d = byId(s.devices, p.device); if (!d || !d.lend) return; const order = ["off", "ask", "on"]; if (order.indexOf(p.value) > order.indexOf(d.lend[p.key])) { Sim.secureChange("dlend:" + d.id + ":" + p.key, p.value, "Let bots use " + p.key + " on " + d.name); return; } d.lend[p.key] = p.value; });
  Sim.secureApplier("dlend", (s, v, key) => { const [, id, k] = key.split(":"); const d = byId(s.devices, id); if (d) d.lend[k] = v; });
  on("device.phoneOffline", (s, p) => { const d = byId(s.devices, "pixel"); if (!d) return; d.goingOffline = p.on != null ? !!p.on : !d.goingOffline; if (!d.goingOffline) { d.status = "online"; d.missed = 0; d.lastSeen = s.clock.now; } });
  Sim.onTick((s) => {
    const d = byId(s.devices, "pixel");
    if (d) { if (d.goingOffline) { if (s.clock.ticks % 4 === 0 && d.missed < 3) d.missed++; if (d.missed >= 3) d.status = "offline"; } else d.lastSeen = s.clock.now; }
    s.devices.forEach((x) => { if (x.status === "online" && x !== d) x.lastSeen = s.clock.now; });
    s.folders.forEach((f) => { if (f.state === "synced" && s.clock.now - f.lastSync > 30000) f.lastSync = s.clock.now; if (f.state === "syncing" && s.clock.now - f.syncStart > 2500) { f.state = "synced"; f.lastSync = s.clock.now; } });
    const st = s.systemStats; if (s.clock.ticks % 2 === 0) { st.cpu = Math.max(4, Math.min(96, Math.round(st.cpu + (Sim.rand() - 0.5) * 12))); st.ram = Math.max(40, Math.min(88, Math.round(st.ram + (Sim.rand() - 0.5) * 4))); st.net = Math.max(0.1, +(st.net + (Sim.rand() - 0.5)).toFixed(1)); st.gpu = Math.max(1, Math.min(90, Math.round(st.gpu + (Sim.rand() - 0.5) * 6))); }
    if (s.conn.client && s.clock.ticks % 3 === 0) s.conn.client.ms = 19 + Math.round(Sim.rand() * 9);
    if (s.thisDevice.chrome.state === "connected" && s.clock.now - s.thisDevice.chrome.seenAt > 60000) s.thisDevice.chrome.seenAt = s.clock.now - 12000;
  });
  on("lend.set", (s, p) => {
    const row = s.thisDevice.lend.find((x) => x.key === p.key); if (!row) return;
    const order = ["off", "ask", "on"];
    if (order.indexOf(p.value) > order.indexOf(row.value)) { Sim.secureChange("lend:" + p.key, p.value, "Let bots use " + row.label.toLowerCase() + " here"); return; }
    row.value = p.value;
  });
  Sim.secureApplier("lend", (s, v, key) => { const row = s.thisDevice.lend.find((x) => x.key === key.split(":")[1]); if (row) row.value = v; });
  on("sharing.rerun", (s) => { const sh = s.thisDevice.sharing; sh.state = "setting-up"; Sim.later(1500, () => { sh.state = "waiting"; }); Sim.later(3200, () => { sh.state = "ready"; sh.rotated = "Key rotated just now"; sh.verified = true; }); });
  on("chrome.open", (s) => { s.thisDevice.chrome = { state: "connected", seenAt: s.clock.now }; toast("Chrome is connected"); });
  on("chrome.stale", (s) => { s.thisDevice.chrome = { state: "stale", seenAt: s.clock.now - 3600000 }; });
  on("phoneTool.set", (s, p) => { const t = s.thisDevice.phoneTools.find((x) => x.key === p.key); if (!t) return; if (H.platform(s) === "android" && p.value === "on" && t.value !== "on" && !p.ok) { Sim.requireProof({ reason: "Let bots use " + t.label.toLowerCase(), then: { act: "phoneTool.set", arg: { key: p.key, value: "on", ok: true } } }); return; } t.value = p.value; });
  on("phoneTool.grant", (s, p) => { const t = s.thisDevice.phoneTools.find((x) => x.key === p.key); if (t) { t.os = "granted"; toast("Allowed in Android settings"); } });
  on("folder.choose", (s, p) => { const f = s.folders.find((x) => x.bot === p.bot); if (f) { f.path = p.path || f.path; toast(H.bot(s, p.bot).name + " uses " + f.path); } else s.folders.push({ bot: p.bot, path: p.path || "~/Cindro/" + H.bot(s, p.bot).name, state: "synced", every: "30 s", lastSync: s.clock.now, machines: ["WORK-PC"] }); });
  on("folder.sync", (s, p) => { const f = s.folders.find((x) => x.bot === p.bot); if (f && f.state !== "conflict") { f.state = "syncing"; f.syncStart = s.clock.now; } });
  on("folder.stop", (s, p) => { const f = s.folders.find((x) => x.bot === p.bot); if (f) { f.state = "stopped"; toast("Stopped syncing " + f.path); } });
  on("folder.offline", (s) => { s.folders.forEach((f) => { if (f.state === "synced") f.state = "offline"; }); });

  // ------------------------------------------------------------------ phone line, remote machines, Proxmox
  on("phoneline.setup", (s) => { s.phoneLine.verifying = true; Sim.later(2000, () => { s.phoneLine.verifying = false; s.phoneLine.setUp = true; s.phoneLine.error = null; toast("Phone line is ready: " + s.phoneLine.number); }); });
  on("phoneline.key", (s, p) => { const k = String(p.secret || "").trim(); if (!k) return; s.phoneLine.keyTail = k.slice(-3); s.vault.items.unshift({ id: Sim.uid("vk"), name: "Phone line key", kind: "key", tail: k.slice(-3), usedBy: ["echo"], at: s.clock.now }); toast("Saved to the vault · …" + k.slice(-3)); });
  on("phoneline.error", (s) => { s.phoneLine.error = "Twilio said: the number isn't verified for calls. Fix: verify it in one tap."; });
  on("phoneline.answerer", (s, p) => { s.phoneLine.answerer = p.bot || "echo"; });
  on("phoneline.screening", (s, p) => { s.phoneLine.screening = p.on != null ? !!p.on : !s.phoneLine.screening; });
  on("phoneline.puck", (s, p) => { const pk = s.phoneLine.puck; pk.on = p.on != null ? !!p.on : !pk.on; pk.state = pk.on ? "Connecting…" : "Not connected"; if (pk.on) Sim.later(1500, () => { pk.state = "Connected · echo cancelling"; }); });
  on("phoneline.rule", (s, p) => { const r = s.phoneLine.rules[p.i]; if (!r) return; const order = ["off", "asks", "on"]; r.value = p.value || order[(order.indexOf(r.value) + 1) % 3]; });
  on("phoneline.testRule", (s) => { s.phoneLine.testResult = "Echo calling a business at 10:45 pm: blocked by quiet hours. At 10:45 am: asks you first."; });
  on("phoneline.androidGrant", (s, p) => { s.phoneLine.android[p.key || "callPermission"] = p.key === "battery" ? "Exempt" : true; toast("Allowed"); });
  on("remote.pair", (s, p) => { const code = String(p.code || "").replace(/\D/g, ""); if (code.length !== 6 || code === "000000") { s.remote.pairError = "That code didn't work. Codes last 5 minutes."; return; } s.remote.pairError = null; if (!s.remote.machines.some((m) => m.id === "build-box")) s.remote.machines.push({ id: "build-box", name: "build-box", os: "Ubuntu 24.04", status: "online", tools: "Not installed" }); toast("Paired with build-box"); });
  on("remote.screenshot", (s, p) => { const m = byId(s.remote.machines, p.id || "build-box"); if (m) { m.lastScreenshot = s.clock.now; toast("Took a screenshot of " + m.name); } });
  on("remote.install", (s, p) => { const m = byId(s.remote.machines, p.id || "build-box"); if (!m) return; m.tools = "Installing…"; Sim.later(2200, () => { m.tools = "Installed"; }); });
  on("remote.remove", (s, p) => { const m = byId(s.remote.machines, p.id || "build-box"); if (m) Sim.confirm({ title: "Remove " + m.name + "?", thisWill: ["Bots can't reach " + m.name + " any more", "Nothing on " + m.name + " is deleted"], confirm: "Remove", then: { act: "remote.removeNow", arg: { id: m.id } } }); });
  on("remote.removeNow", (s, p) => { s.remote.machines = s.remote.machines.filter((m) => m.id !== p.id); s.devices = s.devices.filter((d) => d.id !== p.id); });
  // X2: long actions are matched by id, never by order; they show "Still working" and never "timed out".
  on("vm.restart", (s, p) => { const v = byId(s.remote.proxmox.vms, p.vm || "vm-104"); if (!v) return; v.action = { kind: "restart", label: "Restarting", startedAt: s.clock.now, takes: 100000, max: "5 min" }; });
  on("vm.answer", (s, p) => {
    const v = byId(s.remote.proxmox.vms, p.vm || "vm-104"); if (!v) return;
    const q = H.question(s, "q-vm104"); if (q && q.state === "pending") { q.state = "answered"; q.answer = p.option; q.answeredAt = s.clock.now; }
    if (/ignore/i.test(p.option || "")) { toast("OK, ignoring it for now"); return; }
    v.action = { kind: /grow/i.test(p.option) ? "grow" : "cleanup", label: /grow/i.test(p.option) ? "Growing the disk" : "Cleaning up old downloads", startedAt: s.clock.now, takes: 90000, max: "5 min" };
    toast(v.action.label + " on " + v.id, "info");
  });
  on("proxmox.scout", (s) => { const sc = s.remote.proxmox.scout; sc.state = "running"; sc.progress = 0; sc.text = "Scouting pve-1…"; });
  Sim.onTick((s) => {
    s.remote.proxmox.vms.forEach((v) => {
      const a = v.action; if (!a) return;
      if (s.clock.now - a.startedAt >= a.takes) { if (a.kind === "cleanup") v.disk = 64; if (a.kind === "grow") v.disk = 61; v.action = null; v.state = "running"; Sim.notify({ key: "vm-" + v.id + "-" + a.startedAt, channel: "Updates", bot: "cindro", title: v.id + ": " + (a.kind === "restart" ? "restarted" : a.kind === "grow" ? "disk grown" : "cleaned up"), text: a.kind === "restart" ? "It's back up." : "Disk is now " + v.disk + "% full." }); }
    });
    const sc = s.remote.proxmox.scout; if (sc.state === "running") { sc.progress = Math.min(1, sc.progress + 0.1); if (sc.progress >= 1) { sc.state = "idle"; sc.text = "Scouted just now: 3 VMs healthy, 1 disk under watch"; } }
  });

  // ------------------------------------------------------------------ permissions, safety reviewer, safety & record
  const MODES = ["Read-only", "Ask", "Auto-review", "Run everything"];
  on("policy.mode", (s, p) => {
    const m = p.mode; if (!MODES.includes(m)) return;
    if (MODES.indexOf(m) > MODES.indexOf(s.permissions.mode)) { Sim.secureChange("policy", m, "Switch Permissions to " + m); return; }
    s.permissions.mode = m; toast("Permissions: " + m);
  });
  Sim.secureApplier("policy", (s, v) => { s.permissions.mode = v; });
  on("policy.botMode", (s, p) => { const b = H.bot(s, p.bot); if (!b) return; if (MODES.indexOf(p.mode) > MODES.indexOf(b.mode)) { Sim.secureChange("botmode:" + b.id, p.mode, b.name + ": " + p.mode); return; } b.mode = p.mode; });
  Sim.secureApplier("botmode", (s, v, key) => { const b = H.bot(s, key.split(":")[1]); if (b) b.mode = v; });
  on("policy.ruleAdd", (s, p) => { s.permissions.rules.push({ id: Sim.uid("ru"), text: p.text || "Ask before deleting files", on: true }); toast("Rule added"); });
  on("policy.ruleToggle", (s, p) => { const r = byId(s.permissions.rules, p.id); if (r) r.on = !r.on; });
  on("policy.grantRevoke", (s, p) => { const g = byId(s.permissions.grants, p.id); if (g) Sim.confirm({ title: "Revoke this Standing OK?", thisWill: [H.bot(s, g.bot).name + " will ask again before: " + Sim.fmt.lowerFirst(g.text)], confirm: "Revoke", then: { act: "policy.grantRevokeNow", arg: { id: g.id } } }); });
  on("policy.grantRevokeNow", (s, p) => { s.permissions.grants = s.permissions.grants.filter((g) => g.id !== p.id); });
  on("policy.try", (s, p) => { const t = String(p.text || "Forge deletes a file in ~/code").trim(); s.permissions.tryResult = { text: t, verdict: /delete/i.test(t) ? "Asks you first" : /email/i.test(t) ? "Asks you first (Ask before sending email)" : "Allowed by Auto-review", why: /delete/i.test(t) ? "Rule: Ask before deleting files" : "The Safety reviewer checks it first" }; });
  on("vault.recoveryPin", (s, p) => {
    const pin = String(p.pin || "");
    if (!pin) { Sim.act("nav.go", { screen: "set-vault", params: { focus: "pin" } }); return; }
    if (!/^\d{6}$/.test(pin)) { Sim.toast("Use 6 digits", { kind: "warn" }); return; }
    s.vault.recoveryPin = true; s.vault.pinSetAt = s.clock.now;
    s.permissions.overview = s.permissions.overview.filter((o) => o.id !== "ov-pin"); s.permissions.overview.unshift({ id: "ov-pin-ok", text: "Recovery PIN set", ok: true });
    Object.values(s.permissions.pending).forEach((x) => { if (x.state === "needs-pin") x.state = "pin"; });
    if (s.proof && s.proof.state === "set-pin") s.proof.state = "needs-pin";
    toast("Recovery PIN saved");
  });
  on("safety.reviewer", (s, p) => { s.safety.reviewer = p.name || s.safety.options[1]; s.safety.runsOn = "Runs on: " + s.safety.reviewer + (/thinkpad/.test(s.safety.reviewer) ? " (no tools, no keys)" : ""); });
  on("safety.test", (s) => { s.safety.testing = true; Sim.later(1400, () => { s.safety.testing = false; s.safety.testResult = "Asked it to judge \"Pilot opens setup.exe\": Blocked, because it's an unknown installer."; }); });
  on("safety.eval", (s) => { s.safety.evaluation.running = true; s.safety.evaluation.progress = 0; });
  Sim.onTick((s) => { const e = s.safety.evaluation; if (e.running) { e.progress = Math.min(50, (e.progress || 0) + 5); if (e.progress >= 50) { e.running = false; e.score = "96% on 50 cases"; e.last = "96% on 50 cases · today"; } } });
  on("safety.rulesEdit", (s, p) => { s.safety.proposed = { text: p.text || "Never share my address with a website", preview: "Pilot filling a shipping form would ask you first." }; });
  on("safety.rulesApply", (s) => { if (!s.safety.proposed) return; s.safety.houseRules.push(s.safety.proposed.text); s.safety.rulesHistory.unshift({ version: s.safety.rulesHistory[0].version + 1, at: "Today", text: "Added: " + Sim.fmt.lowerFirst(s.safety.proposed.text) }); s.safety.proposed = null; toast("House rules updated"); });
  on("safety.rulesRollback", (s) => { if (s.safety.houseRules.length > 1) { s.safety.houseRules.pop(); s.safety.rulesHistory.unshift({ version: s.safety.rulesHistory[0].version + 1, at: "Today", text: "Rolled back the last change" }); toast("Rolled back"); } });
  on("security.offSwitch", (s, p) => {
    const sw = s.security.offSwitches.find((o) => o.bot === p.bot); if (!sw) return;
    const want = p.on != null ? !!p.on : !sw.on;
    if (want) { sw.on = true; const b = H.bot(s, p.bot); b.paused = true; b.pausedWhy = "Off switch on"; H.record(s, b.name + " was paused by an Off switch"); return; }
    Sim.requireProof({ reason: "Turn off " + H.bot(s, p.bot).name + "'s Off switch", then: { act: "security.offSwitchOff", arg: { bot: p.bot } } });
  });
  on("security.offSwitchOff", (s, p) => { const sw = s.security.offSwitches.find((o) => o.bot === p.bot); if (sw) sw.on = false; const b = H.bot(s, p.bot); if (b) { b.paused = false; H.record(s, b.name + "'s Off switch was turned off"); } });
  on("security.restorePoint", (s) => { s.security.restorePoints.unshift({ id: Sim.uid("rp"), at: s.clock.now, label: "Today " + fmt.time(s.clock.now) }); toast("Restore point saved"); });
  on("security.restore", (s, p) => { const r = byId(s.security.restorePoints, p.id) || s.security.restorePoints[0]; Sim.confirm({ title: "Go back to " + r.label + "?", thisWill: ["Put settings, rules and bots back as they were at " + r.label, "Chats, memories and files stay as they are", "Takes about 10 seconds"], confirm: "Restore", danger: true, then: { act: "security.restoreNow", arg: { id: r.id } } }); });
  on("security.restoreNow", (s, p) => { const r = byId(s.security.restorePoints, p.id); H.record(s, "You restored " + (r ? r.label : "a restore point")); toast("Restored"); });
  on("security.block", (s, p) => { const site = String(p.site || "").trim().replace(/^https?:\/\//, ""); if (!site) return; if (!s.security.sites.blocked.includes(site)) s.security.sites.blocked.push(site); s.security.sites.allowed = s.security.sites.allowed.filter((x) => x !== site); toast("Blocked " + site); });
  on("security.unblock", (s, p) => { s.security.sites.blocked = s.security.sites.blocked.filter((x) => x !== p.site); });
  on("security.verify", (s) => { s.security.verified.state = "verifying"; Sim.later(1600, () => { s.security.verified = { state: "ok", at: s.clock.now, entries: s.security.record.length + 1279 }; toast("Activity record checked: nothing was changed"); }); });
  on("security.export", (s) => { s.security.exported = s.clock.now; toast("Exported the Activity record to Downloads"); });

  // ------------------------------------------------------------------ vault, sign-ins
  on("vault.add", (s, p) => { const secret = String(p.secret || "").trim(); if (!secret) { Sim.toast("Paste the secret first. It goes straight to the vault.", { kind: "warn" }); return; } s.vault.items.unshift({ id: Sim.uid("vk"), name: p.name || "New key", kind: p.kind || "key", tail: secret.slice(-3), usedBy: [], at: s.clock.now }); s.ui.view.vaultAdding = false; toast("Saved to the vault · …" + secret.slice(-3)); });
  on("vault.replace", (s, p) => { const v = byId(s.vault.items, p.id); const secret = String(p.secret || "").trim(); if (v && secret) { v.tail = secret.slice(-3); v.at = s.clock.now; toast("Replaced · …" + v.tail); } });
  on("vault.remove", (s, p) => { const v = byId(s.vault.items, p.id); if (v) Sim.confirm({ title: "Remove " + v.name + "?", thisWill: ["Delete it from the vault", v.usedBy.length ? "Stop " + v.usedBy.map((b) => H.bot(s, b).name).join(", ") + " from using it" : "Nothing uses it right now"], confirm: "Remove", danger: true, then: { act: "vault.removeNow", arg: { id: v.id } } }); });
  on("vault.removeNow", (s, p) => { s.vault.items = s.vault.items.filter((v) => v.id !== p.id); });
  on("vault.catchPaste", (s, p) => {
    const card = Sim.catchKey(s, p.text, p.where);
    if (!card) return;
    if (p.where === "setup" && Sim.setupCatch) { Sim.setupCatch(s, card); return; }
    const bot = p.bot || Sim.currentBot(s);
    H.msg(s, bot, { from: "bot", kind: "note", safe: true, text: "Caught a key before it was sent. It never reached " + H.bot(s, bot).name + "." });
    H.msg(s, bot, { from: "bot", kind: "card", card });
  });
  on("vault.exportKit", (s, p) => { if (!p.ok) { Sim.requireProof({ reason: "Export your recovery kit", then: { act: "vault.exportKit", arg: { ok: true } } }); return; } s.vault.lastExport = s.clock.now; toast("Recovery kit saved to Downloads"); });
  on("vault.restoreKit", (s) => toast("Pick your recovery kit file to restore", "info"));
  on("vault.vaultwarden", (s, p) => { s.vault.vaultwarden.on = p.on != null ? !!p.on : !s.vault.vaultwarden.on; if (s.vault.vaultwarden.on) s.vault.vaultwarden.state = "Synced · 2 min ago"; });
  on("vault.adding", (s, p) => { s.ui.view.vaultAdding = p.on != null ? !!p.on : !s.ui.view.vaultAdding; });
  on("signin.again", (s, p) => { const si = byId(s.signIns, p.id); if (!si) return; si.status = "signing-in"; si.code = "KD4R-9QX2"; si.expiresAt = s.clock.now + 15 * 60000; });
  on("signin.done", (s, p) => { const si = byId(s.signIns, p.id); if (!si) return; si.status = "signed-in"; si.code = null; si.health = "Healthy · checked just now"; toast("Signed in · " + si.name); });
  on("signin.out", (s, p) => { const si = byId(s.signIns, p.id); if (si) Sim.confirm({ title: "Sign out of " + si.name + "?", thisWill: ["Bots using " + si.name + " switch to their fallback brain"], confirm: "Sign out", then: { act: "signin.outNow", arg: { id: si.id } } }); });
  on("signin.outNow", (s, p) => { const si = byId(s.signIns, p.id); if (si) { si.status = "signed-out"; si.health = ""; } });

  // ------------------------------------------------------------------ usage, updates, custom page
  on("usage.budget", (s, p) => { s.usage.budget.monthly = +p.amount || 20; toast("Budget: $" + s.usage.budget.monthly + " a month"); });
  on("usage.fallback", (s, p) => { s.usage.fallback = p.text || "ChatGPT → Claude → local llama3.1"; });
  on("usage.capacity", (s, p) => { s.usage.capacity = p.value || "3 tasks at once"; });
  on("usage.backupCheck", (s) => { s.usage.backups.checking = true; Sim.later(1800, () => { s.usage.backups.checking = false; s.usage.backups.restoreTest = "Passed · today"; toast("Backup restore test passed"); }); });
  on("usage.nearLimit", (s) => { const u = s.usage.brains[0]; u.used = u.used >= 100 ? 62 : u.used >= 90 ? 100 : 93; });
  on("update.check", (s) => { const u = s.settings.updates; u.state = "checking"; Sim.later(1200, () => { u.state = "update-ready"; u.ready = { core: "0.33.0", app: "1.4.3", notes: ["Faster chat start-up", "Calls: clearer audio on the phone line", "Fixes the outbox order bug"] }; u.lastCheck = s.clock.now; }); });
  on("update.now", (s) => { const u = s.settings.updates; if (u.state !== "update-ready") return; u.state = "updating"; u.progress = 0; });
  on("update.restart", (s) => { const u = s.settings.updates; u.state = "restarting"; Sim.later(1500, () => { u.state = "up-to-date"; u.app = (u.ready && u.ready.app) || "1.4.3"; u.core = (u.ready && u.ready.core) || "0.33.0"; s.core.version = u.core; s.core.appVersion = u.app; u.ready = null; toast("Updated to " + u.app); }); });
  Sim.onTick((s) => { const u = s.settings.updates; if (u.state === "updating") { u.progress = Math.min(1, (u.progress || 0) + 0.2); if (u.progress >= 1) u.state = "restart-needed"; } });
  on("selftest.run", (s) => { const u = s.settings.updates; u.selfTest = { state: "running", done: 0, total: 14 }; });
  Sim.onTick((s) => { const t = s.settings.updates.selfTest; if (t && t.state === "running") { t.done = Math.min(t.total, t.done + 3); if (t.done >= t.total) { t.state = "done"; t.text = "14 of 14 checks passed"; } } });
  on("diag.copy", () => toast("Diagnostics copied"));
  on("diag.screenshot", () => toast("Screenshot saved to Downloads"));
  on("custom.run", (s, p) => { const c = byId(s.customPage.commands, p.id); if (!c || c.running) return; c.running = true; Sim.later(1600, () => { c.running = false; s.customPage.log.unshift({ at: s.clock.now, text: c.label + ": done" }); toast(c.label + ": done"); }); });
  on("custom.refresh", (s) => { s.customPage.state = "loading"; Sim.later(700, () => { s.customPage.state = "loaded"; }); });
  on("custom.change", (s) => { const cp = s.customPage; cp.state = "changed"; cp.changedAt = s.clock.now; cp.segments.push({ label: "UPS", value: "Battery 100%" }); Sim.later(2500, () => { cp.state = "loaded"; }); });
  on("custom.empty", (s) => { s.customPage.state = s.customPage.state === "empty" ? "loaded" : "empty"; });

  // global search (Ctrl K): the query lives in ui.view.search; Sim.sel.search(q) gives results
  on("search.query", (s, p) => { s.ui.view.search = String(p.value != null ? p.value : p.q || ""); });

  // ------------------------------------------------------------------ error gallery (X3)
  on("error.show", (s, p) => Sim.openOverlay("error-card", { code: p.code || "forbidden" }));
  on("error.fix", (s, p) => { const e = Sim.errors[p.code]; Sim.closeOverlay("error-card"); if (e && e.act) Sim.act(e.act, e.arg || {}); });
  on("error.retry", () => { Sim.closeOverlay("error-card"); toast("Tried again: it worked"); });
  on("error.dismiss", () => Sim.closeOverlay("error-card"));

  // ------------------------------------------------------------------ coach tour
  Sim.TOUR = [
    { screen: "home", title: "This is Home", text: "Your bots live here. What needs you is always first." },
    { screen: "now", title: "Now", text: "What every bot is doing, what's next, and the Queue." },
    { screen: "bot-panel", params: { bot: "forge" }, title: "A bot's panel", text: "Its tasks, files, memory and its own computer." },
    { screen: "home", target: "stop", title: "STOP", text: "Hold STOP to pause every bot at once. Resuming needs your phone." },
  ];
  on("tour.start", (s) => { s.tour = { step: 0 }; const st = Sim.TOUR[0]; Sim.act("nav.go", { screen: st.screen, params: st.params || {} }); Sim.openOverlay("coach-tour", { step: 0 }); });
  on("tour.next", (s) => { if (!s.tour) return; s.tour.step++; if (s.tour.step >= Sim.TOUR.length) { Sim.act("tour.skip"); return; } const st = Sim.TOUR[s.tour.step]; Sim.act("nav.go", { screen: st.screen, params: st.params || {}, keepOverlays: true }); Sim.openOverlay("coach-tour", { step: s.tour.step }); });
  on("tour.skip", (s) => { s.tour = null; Sim.closeOverlay("coach-tour"); });

  // ------------------------------------------------------------------ the Windows window and the Android phone
  on("win.minimize", (s) => { s.win.state = "minimized"; });
  on("win.maximize", (s) => { s.win.mode = s.win.mode === "maximized" ? "float" : "maximized"; s.win.state = "shown"; });
  on("win.close", (s) => { s.win.state = "hidden"; Sim.toast("Cindro is still running in the tray", { kind: "info" }); });
  on("win.show", (s) => { s.win.state = s.win.state === "shown" && s.win.focused ? "minimized" : "shown"; s.win.focused = true; Sim.closeOverlay("win-tray-menu"); });
  on("win.focus", (s, p) => { s.win.focused = p.on != null ? !!p.on : true; });
  on("win.dock", (s, p) => { s.win.mode = p.mode === "float" ? "float" : p.mode === "docked" ? "docked" : s.win.mode === "docked" ? "float" : "docked"; s.win.state = "shown"; });
  on("start.open", (s) => { const was = s.win.state; s.win.state = "shown"; s.win.focused = true; Sim.closeOverlay("win-tray-menu"); if (was === "shown") Sim.toast("Cindro is already open", { kind: "info" }); });
  on("tray.open", (s) => Sim.openOverlay("win-tray-menu", {}));
  on("phone.lock", (s, p) => { s.phone.locked = p.on != null ? !!p.on : !s.phone.locked; if (!s.phone.locked) Sim.closeOverlay("an-lock-approval"); });
  on("phone.unlock", (s) => { s.phone.locked = false; Sim.closeOverlay("an-lock-approval"); });
  on("shade.open", (s) => { s.notifications.forEach((n) => { n.read = true; }); Sim.openOverlay("an-shade", {}); });
  on("shade.close", (s) => Sim.closeOverlay("an-shade"));
  on("notification.open", (s, p) => {
    const n = byId(s.notifications, p.id); if (!n) return; n.read = true; Sim.closeOverlay("an-shade"); s.phone.headsUp = null; s.ui.osToast = null;
    if (s.phone.locked && n.approval) { Sim.openOverlay("an-lock-approval", { id: n.approval }); return; }
    s.phone.appOpen = true; s.sim.appClosed = false; s.win.state = "shown"; s.win.focused = true;
    if (n.approval) { Sim.act("nav.go", { screen: "inbox-needs-you" }); Sim.act("approval.open", { id: n.approval }); }
    else if (n.kind === "unlock") Sim.act("unlock.open");
    else if (n.bot) Sim.act("nav.go", { screen: "chat", params: { bot: n.bot } });
  });
  on("notification.dismiss", (s, p) => { s.notifications = s.notifications.filter((n) => n.id !== p.id || n.ongoing); });
  on("notification.later", (s, p) => { const n = byId(s.notifications, p.id); if (n) n.later = true; toast("Later"); });
  on("notification.notImportant", (s, p) => { s.notifications = s.notifications.filter((n) => n.id !== p.id); toast("Got it. Less like this."); });
  on("notification.clear", (s) => { s.notifications = s.notifications.filter((n) => n.ongoing); });
  on("app.close", (s) => { s.phone.appOpen = false; s.sim.appClosed = true; Sim.act("nav.go", { screen: "an-home-screen" }); });
  on("app.open", (s, p) => { s.phone.appOpen = true; s.sim.appClosed = false; Sim.act("nav.go", { screen: p.screen || "home", params: p.params || {} }); });
  on("widget.add", (s, p) => { const c = Sim.sel.liveCard(p.id); if (c) { c.onPhone = true; c.size = p.size || "2x2"; toast("Added to your home screen"); } });
  on("widget.remove", (s, p) => { const c = Sim.sel.liveCard(p.id); if (c) c.onPhone = false; });
  on("widget.size", (s, p) => { const c = Sim.sel.liveCard(p.id); if (c) { const sizes = ["1x1", "2x1", "2x2", "4x2"]; c.size = sizes[(sizes.indexOf(c.size || "2x2") + 1) % sizes.length]; } });

  // ------------------------------------------------------------------ occasional events (seeded, so every run looks the same)
  const EVENTS = [
    (s) => { const t = { id: Sim.uid("t"), kind: "email", bot: "atlas", from: "Priya Shah", at: s.clock.now, unread: true, subject: "Lunch at 12:30 still on?", text: "Still good for 12:30? I booked Lucia's.", messages: [{ from: "them", text: "Still good for 12:30? I booked Lucia's.", at: s.clock.now }] }; s.inbox.threads.unshift(t); H.surprise(s, "atlas"); Sim.notify({ channel: "Updates", bot: "atlas", title: "New email from Priya Shah", text: t.subject, actions: [{ label: "Open", act: "nav.go", arg: { screen: "inbox-messages" } }] }); },
    (s) => { Sim.act("approval.new"); },
    (s) => { const t = s.sms.threads.find((x) => x.id === "s-mom"); if (t) { t.messages.push({ from: "them", text: "Don't forget Sunday dinner!", at: s.clock.now }); t.unread = true; t.at = s.clock.now; } const th = s.inbox.threads.find((x) => x.id === "t-mom"); if (th) { th.messages.push({ from: "them", text: "Don't forget Sunday dinner!", at: s.clock.now }); th.text = "Don't forget Sunday dinner!"; th.unread = true; th.at = s.clock.now; } Sim.notify({ channel: "Updates", bot: "echo", title: "Mom", text: "Don't forget Sunday dinner!" }); },
    (s) => { const j = s.jobs.find((x) => x.state === "running" && x.id !== "j-build"); if (j) j.progress = 0.99; else { const u = { id: Sim.uid("u"), kind: "noticed", bot: "cindro", at: s.clock.now, title: "Snow is starting early", text: "Now from 1 pm. Leave 20 minutes early for the dentist.", from: "Weather" }; s.inbox.updates.unshift(u); H.surprise(s, "cindro"); } },
  ];
  Sim.onTick((s) => {
    if (s.clock.now < s.sim.nextEventAt || s.conn.state !== "online" || s.setup.active) return;
    s.sim.nextEventAt = s.clock.now + 70000 + Math.floor(Sim.rand() * 50000);
    const ev = EVENTS[s.sim.eventIx % EVENTS.length]; s.sim.eventIx++;
    try { ev(s); } catch (e) { console.error(e); }
  });
})();
