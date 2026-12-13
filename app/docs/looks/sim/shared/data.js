// Shared sample world for every Cindro look prototype.
// Sim.makeWorld(now) returns a fresh deep object. Times are numbers (ms) relative to `now`
// (Monday 14 December 2026, 10:42 am). The engine copies this into Sim.state on start and reset.
// Everything here is simulated sample data; the prototype toolbar says so once.
(function () {
  "use strict";
  const Sim = (window.Sim = window.Sim || {});

  Sim.NOW0 = new Date(2026, 11, 14, 10, 42, 0).getTime();

  Sim.makeWorld = function makeWorld(now) {
    now = now || Sim.NOW0;
    const ago = (min) => now - min * 60000; // minutes ago
    const ahead = (min) => now + min * 60000; // minutes from now
    const sec = (s) => now - s * 1000;
    let n = 0;
    const id = (p) => p + "-" + ++n;

    // ---------------------------------------------------------------- bots
    const bots = [
      { id: "cindro", name: "Cindro", executive: true, color: "#f4f4f5", body: "blob", personality: "calm",
        role: "Your executive: runs the team", pinned: true, stage: "Trusted", voice: "Sage",
        brain: { chat: "ChatGPT · GPT-5", work: "Codex · GPT-5", phone: "Mistral · Small" },
        folder: "~/Cindro/Cindro", mode: "Auto-review", base: "idle" },
      { id: "forge", name: "Forge", color: "#ff9f1c", body: "star", personality: "zippy",
        role: "Code and pull requests", pinned: true, stage: "Trusted", voice: "Ember",
        brain: { chat: "ChatGPT · GPT-5 mini", work: "Claude Code · on thinkpad", phone: "Mistral · Small" },
        folder: "~/Cindro/Forge", mode: "Auto-review", base: "working" },
      { id: "atlas", name: "Atlas", color: "#3b82f6", body: "drop", personality: "steady",
        role: "Inbox and calendar", pinned: true, stage: "Assist", voice: "Sage",
        brain: { chat: "ChatGPT · GPT-5 mini", work: "ChatGPT · GPT-5 mini", phone: "Mistral · Small" },
        folder: "~/Cindro/Atlas", mode: "Ask", base: "approval" },
      { id: "echo", name: "Echo", color: "#f472b6", body: "flower", personality: "bouncy",
        role: "Phone calls and texts", pinned: false, stage: "Assist", voice: "Nova",
        brain: { chat: "ChatGPT · GPT-5 mini", work: "ChatGPT · GPT-5 mini", phone: "Mistral · Small (phone)" },
        folder: "~/Cindro/Echo", mode: "Ask", base: "talking" },
      { id: "pilot", name: "Pilot", color: "#2dd4bf", body: "cloud", personality: "curious",
        role: "This PC and its apps", pinned: false, stage: "Watch", voice: "Nova",
        brain: { chat: "ChatGPT · GPT-5", work: "ChatGPT · computer use", phone: "Mistral · Small" },
        folder: "~/Cindro/Pilot", mode: "Ask", base: "sleeping", paused: true, pausedWhy: "Off switch on" },
      { id: "scout", name: "Scout", color: "#22c55e", body: "clover", personality: "shy",
        role: "Research", pinned: false, stage: "Assist", voice: "Nova",
        brain: { chat: "Claude · Sonnet", work: "Claude · Sonnet", phone: "Mistral · Small" },
        folder: "~/Cindro/Scout", mode: "Auto-review", base: "blocked" },
      { id: "ledger", name: "Ledger", color: "#a855f7", body: "circle", personality: "dramatic",
        role: "Bills and receipts", pinned: false, archived: true, stage: "Watch", voice: "Ember",
        brain: { chat: "ChatGPT · GPT-5 mini", work: "ChatGPT · GPT-5 mini", phone: "Mistral · Small" },
        folder: "~/Cindro/Ledger", mode: "Ask", base: "offline" },
    ];

    // ---------------------------------------------------------------- jobs (tasks)
    const jobs = [
      { id: "j-build", bot: "forge", chat: "forge", title: "Fix the failing build in cindro", kind: "coding",
        agent: "Claude Code", repo: "cindro", device: "thinkpad", window: "no window", state: "running",
        codingMode: "edit", startedAt: ago(14), progress: 0.55, priority: 1,
        steps: [
          { text: "Read the CI logs", state: "done", took: 22 },
          { text: "Find the failing test", state: "done", took: 41 },
          { text: "Fix the outbox ordering", state: "done", took: 260 },
          { text: "Running tests", state: "current", startedAt: sec(72) },
          { text: "Commit the fix", state: "next" },
          { text: "Open a pull request", state: "next" },
        ],
        tail: ["PASS core/session.test.ts", "FAIL core/outbox.test.ts › keeps order", "Re-running 1 failed test…"],
        log: [
          "$ claude --task \"Fix the failing build\" --repo ~/code/cindro",
          "Reading .github/workflows/ci.yml",
          "Reading CI run #4182: 1 failed, 211 passed",
          "core/outbox.test.ts › keeps order: expected [a,b,c] got [a,c,b]",
          "Opening core/outbox.ts",
          "Found it: retries are pushed to the end of the queue",
          "Editing core/outbox.ts (+12 −4)",
          "Editing core/outbox.test.ts (+18 −0)",
          "Editing core/retry.ts (+3 −3)",
          "$ npm test",
          "PASS core/session.test.ts",
          "PASS core/memory.test.ts",
          "FAIL core/outbox.test.ts › keeps order",
          "Re-running 1 failed test…",
        ],
        helpers: [
          { id: "h-tests", name: "Test runner", state: "running", step: "Re-running the outbox tests", startedAt: sec(40) },
          { id: "h-logs", name: "Log reader", state: "done", result: "Found the failing check in run #4182" },
        ],
        prompt: null,
        diff: {
          branch: "fix-outbox", committed: false, pr: null,
          files: [
            { path: "core/outbox.ts", adds: 12, dels: 4, lines: [
              { t: " ", s: "export function enqueue(item: Item) {" },
              { t: "-", s: "  if (item.retry) queue.push(item);" },
              { t: "+", s: "  if (item.retry) {" },
              { t: "+", s: "    // keep retries in their original order" },
              { t: "+", s: "    queue.splice(indexOf(item.seq), 0, item);" },
              { t: "+", s: "  }" },
              { t: " ", s: "  else queue.push(item);" },
              { t: " ", s: "}" } ] },
            { path: "core/outbox.test.ts", adds: 18, dels: 0, lines: [
              { t: "+", s: "it(\"keeps order after a retry\", () => {" },
              { t: "+", s: "  send(a); send(b); fail(b); send(c);" },
              { t: "+", s: "  expect(sent()).toEqual([a, b, c]);" },
              { t: "+", s: "});" } ] },
            { path: "core/retry.ts", adds: 3, dels: 3, lines: [
              { t: "-", s: "const BACKOFF = [1, 2, 4];" },
              { t: "+", s: "const BACKOFF = [1, 2, 4, 8];" } ] },
          ],
        },
        checklist: null },
      { id: "j-pr212", bot: "forge", chat: "forge", title: "Review pull request #212", kind: "coding", agent: "Codex",
        repo: "dotfiles", device: "WORK-PC", window: "no window", state: "queued", priority: 2, queuedAt: ago(9), steps: [] },
      { id: "j-dana", bot: "atlas", chat: "atlas", title: "Reply to Dana about Friday's offsite", kind: "task",
        state: "needs-ok", approval: "a-email", startedAt: ago(3), progress: 0.7,
        steps: [ { text: "Read Dana's email", state: "done", took: 4 }, { text: "Check your calendar", state: "done", took: 6 },
          { text: "Draft the reply", state: "done", took: 12 }, { text: "Send it", state: "current", startedAt: sec(70) } ] },
      { id: "j-monitors", bot: "scout", chat: "scout", title: "Compare budget 4K monitors", kind: "task", state: "needs-input",
        question: "q-size", startedAt: sec(245), progress: 0.5,
        steps: [ { text: "Search the web", state: "done", took: 18 }, { text: "Reading 6 reviews", state: "current", startedAt: sec(150) },
          { text: "Make a short list", state: "next" } ] },
      { id: "j-dental", bot: "echo", chat: "echo", title: "Reschedule the dental cleaning", kind: "call", state: "on-call",
        startedAt: sec(102), steps: [ { text: "Call Dr. Lee's office", state: "current", startedAt: sec(102) } ] },
      { id: "j-tidy", bot: "pilot", chat: "pilot", title: "Tidy the Downloads folder", kind: "task", state: "done",
        result: "Moved 48 files into 6 folders", startedAt: ago(52), endedAt: ago(40),
        steps: [ { text: "List the Downloads folder", state: "done", took: 3 }, { text: "Sort files into folders", state: "done", took: 640 } ] },
      { id: "j-receipts", bot: "atlas", chat: "atlas", title: "File last month's receipts", kind: "task", state: "held", priority: 3,
        queuedAt: ago(30), steps: [] },
      { id: "j-standup", bot: "cindro", chat: "cindro", title: "Draft today's stand-up notes", kind: "task", state: "done",
        result: "Notes are in your Drive", startedAt: ago(70), endedAt: ago(66), steps: [] },
      { id: "j-flights", bot: "scout", chat: "scout", title: "Check flight prices to Denver", kind: "task", state: "failed",
        error: "The airline site blocked automated visits.", fix: "Try with your browser profile", startedAt: ago(95), endedAt: ago(93), steps: [] },
    ];

    // ---------------------------------------------------------------- approvals (Needs your OK)
    const approvals = [
      { id: "a-email", bot: "atlas", job: "j-dana", action: "Send an email to Dana Ruiz", why: "You asked me to confirm Friday",
        rule: "Sending email always asks", risk: "low", ifApprove: "Atlas sends 1 email to Dana. Only this once.",
        thisWill: ["Send 1 email to dana.ruiz@northwind.co", "Subject: Re: Friday offsite", "Nothing else is sent"],
        command: "gmail.send(to=\"dana.ruiz@northwind.co\", subject=\"Re: Friday offsite\", body=412 chars)",
        preview: "Hi Dana, Friday works for me. See you at 9 in the Harbor room. Sam",
        safer: ["Save it as a draft instead"], scopes: ["Once", "For this task", "Always for this"], scope: "Once",
        state: "pending", createdAt: sec(70), expiresAt: ahead(28) },
      { id: "a-push", bot: "forge", job: "j-build", action: "Push 3 commits to cindro", why: "The fix passed all tests",
        rule: "Pushing code asks", risk: "medium", ifApprove: "Forge pushes to the fix-outbox branch, not main.",
        thisWill: ["Push 3 commits to the fix-outbox branch", "main is not touched"],
        command: "git push origin fix-outbox", scopes: ["Once", "For this task"], scope: "Once",
        state: "approved", by: "your phone", resolvedAt: ago(44), createdAt: ago(45), receipt: "Approved once · by your phone · 9:58" },
      { id: "a-call", bot: "echo", job: "j-dental", action: "Call Dr. Lee's office", why: "To move your cleaning",
        rule: "Bot calls ask (quiet hours, 3 per hour)", risk: "low", ifApprove: "Echo makes 1 call to (555) 014-2290.",
        thisWill: ["Call (555) 014-2290 once", "Echo speaks for you and can't pay or share card numbers"],
        command: "phone.call(to=\"+15550142290\", purpose=\"reschedule cleaning\")", scopes: ["Once"], scope: "Once",
        state: "approved", by: "this PC", resolvedAt: ago(2), createdAt: ago(3), receipt: "Approved once · on this PC · 10:40" },
      { id: "a-screen", bot: "pilot", action: "Use your real screen to type in Notepad", why: "You asked for a shopping list in Notepad",
        rule: "Real screen always asks", risk: "high", securityClass: true,
        ifApprove: "Pilot moves your mouse and types in Notepad until you press Esc. Only this once.",
        thisWill: ["Pilot controls your mouse and keyboard", "Only Notepad, only this once", "Press Esc any time to stop"],
        command: "desktop.control(target=\"real\", app=\"notepad.exe\")", scopes: ["Once"], scope: "Once",
        state: "idle", createdAt: null },
    ];

    // ---------------------------------------------------------------- questions
    const questions = [
      { id: "q-size", bot: "scout", job: "j-monitors", text: "Which size do you want?", options: ["27 inch", "32 inch", "Either", "Show me both"],
        why: "27 inch fits your desk; 32 inch is easier on the eyes.", blocking: true, state: "pending", askedAt: sec(150) },
      { id: "q-offsite", bot: "cindro", text: "Which day works for the offsite?", options: ["Thursday", "Friday", "Next week"],
        why: "No rush. Dana is holding both days until tomorrow.", blocking: false, state: "pending", askedAt: ago(12) },
      { id: "q-vm104", source: "Proxmox · pve-1", machine: "pve-1", text: "vm-104 (media) disk is 92% full. Grow it or clean up?",
        options: ["Grow by 50 GB", "Clean up old downloads", "Ignore for now"], free: true, blocking: false, state: "pending", askedAt: ago(25) },
    ];

    // ---------------------------------------------------------------- chats (one standing chat per bot)
    const M = (o) => Object.assign({ id: id("m"), state: "sent" }, o);
    const chats = {
      cindro: { bot: "cindro", mode: "chat", model: "GPT-5", modelNote: "", folder: "", earlier: 24, draft: "", attachments: [], outbox: [],
        messages: [
          M({ from: "me", at: ago(44), text: "Morning! What's on today?" }),
          M({ from: "bot", kind: "thinking", at: ago(44), seconds: 6, done: true }),
          M({ from: "bot", kind: "tool", at: ago(44), tool: "Read your calendar", detail: "calendar.list(day=\"today\") → 3 events", state: "done" }),
          M({ from: "bot", at: ago(44), text: "Three things today: stand-up at 11, lunch with Priya at 12:30, and the dentist at 3:30 pm. It's snowing from 3, so leave 15 minutes early.",
            aside: "I checked your work and personal calendars." }),
          M({ from: "bot", kind: "card", at: ago(43), card: { type: "live", ref: "lc-weather" } }),
          M({ from: "bot", kind: "card", at: ago(30), card: { type: "worker", job: "j-build", text: "From Forge's task: Fix the build" } }),
          M({ from: "me", at: ago(14), text: "Can you plan the offsite agenda?" }),
          M({ from: "bot", kind: "thinking", at: ago(14), seconds: 9, done: true }),
          M({ from: "bot", at: ago(13), long: true,
            text: "Here's a first agenda for the offsite.\n\n9:00 Coffee and a quick round of wins from the quarter.\n9:30 Where we are: Dana walks through the numbers, 20 minutes, then questions.\n10:15 Break.\n10:30 Three working groups: onboarding, the support backlog, and next quarter's launches. Each group writes down one problem, one bet and one owner.\n11:45 Groups share back, 10 minutes each.\n12:30 Lunch at the Harbor room.\n13:30 Pick the three bets we fund, vote with dots.\n14:15 Owners and dates for each bet.\n15:00 Wrap up and drinks.\n\nI kept the afternoon light because people travel back on Friday evening. If you want a longer working session I can move lunch to 13:00 and fold the bets into one block. I also left room for a guest speaker at 9:30 if Dana wants one; she mentioned Priya from the platform team last month. Tell me what to change and I'll send it to Dana with the room booking." }),
          M({ from: "bot", kind: "card", at: ago(12), card: { type: "question", ref: "q-offsite" } }),
          M({ from: "bot", at: ago(12), text: "Once you pick a day I'll book the room and tell Dana.", chips: ["Thursday works", "Friday is better", "Let me check"] }),
        ] },
      forge: { bot: "forge", mode: "build", model: "Claude Code", modelNote: "", folder: "~/code/cindro", earlier: 61, draft: "", attachments: [], outbox: [],
        messages: [
          M({ from: "me", at: ago(15), text: "The build is red again. Can you fix it?" }),
          M({ from: "bot", kind: "thinking", at: ago(15), seconds: 3, done: true }),
          M({ from: "bot", at: ago(15), text: "On it. I'll use Claude Code on thinkpad, in the cindro repo. You can keep talking to me while it works." }),
          M({ from: "bot", kind: "tool", at: ago(15), tool: "Started a coding task", detail: "jobs.start(agent=\"claude-code\", host=\"thinkpad\", cwd=\"~/code/cindro\")", state: "done" }),
          M({ from: "bot", kind: "card", at: ago(14), card: { type: "job", ref: "j-build" } }),
          M({ from: "me", at: ago(6), text: "Is it the outbox thing again?" }),
          M({ from: "bot", at: ago(6), text: "Yes. Retries jump to the end of the queue, so messages arrive out of order. The fix keeps them in place. Tests are running now.", chips: ["Nice", "Open a PR when done"] }),
          M({ from: "bot", kind: "card", at: ago(44), card: { type: "approval", ref: "a-push" }, hiddenEarlier: true }),
        ] },
      atlas: { bot: "atlas", mode: "chat", model: "GPT-5 mini", modelNote: "", folder: "", earlier: 18, draft: "", attachments: [], outbox: [],
        messages: [
          M({ from: "me", at: ago(4), text: "Tell Dana Friday works for the offsite" }),
          M({ from: "bot", kind: "tool", at: ago(4), tool: "Read Dana's email", detail: "gmail.read(thread=\"Friday offsite: room is booked\")", state: "done" }),
          M({ from: "bot", kind: "tool", at: ago(3), tool: "Checked your calendar for Friday", detail: "calendar.free(day=\"2026-12-18\") → free 9-17", state: "done" }),
          M({ from: "bot", at: ago(2), text: "You're free all Friday. Here's my reply to Dana. I need your OK to send it." }),
          M({ from: "bot", kind: "card", at: ago(1), card: { type: "approval", ref: "a-email" } }),
        ] },
      echo: { bot: "echo", mode: "chat", model: "Mistral Small", modelNote: "", folder: "", earlier: 9, draft: "", attachments: [], outbox: [],
        messages: [
          M({ from: "me", at: ago(5), text: "Can you move my dental cleaning to later this week?" }),
          M({ from: "bot", at: ago(4), text: "Sure. I'll call Dr. Lee's office. Calls need your OK first." }),
          M({ from: "bot", kind: "card", at: ago(3), card: { type: "approval", ref: "a-call" } }),
          M({ from: "bot", kind: "card", at: sec(102), card: { type: "call", ref: "call" } }),
          M({ from: "bot", at: sec(20), text: "Dentist moved you to Thu 4 pm. OK?", priority: "high", chips: ["OK", "Call them"] }),
        ] },
      pilot: { bot: "pilot", mode: "coworker", model: "GPT-5 · computer use", modelNote: "", folder: "", earlier: 12, draft: "", attachments: [], outbox: [],
        messages: [
          M({ from: "me", at: ago(53), text: "Tidy my Downloads folder" }),
          M({ from: "bot", kind: "card", at: ago(52), card: { type: "job", ref: "j-tidy" } }),
          M({ from: "bot", at: ago(40), text: "Done. I moved 48 files into 6 folders: Invoices, Photos, Installers, Docs, Music and Old." }),
          M({ from: "bot", kind: "note", at: ago(40), text: "Pilot was paused by an Off switch at 10:02." }),
        ] },
      scout: { bot: "scout", mode: "chat", model: "Claude Sonnet", modelNote: "", folder: "", earlier: 33, draft: "", attachments: [], outbox: [],
        messages: [
          M({ from: "me", at: sec(260), text: "Find me a good budget 4K monitor, under $350" }),
          M({ from: "bot", kind: "tool", at: sec(250), tool: "Searched the web", detail: "web.search(\"best budget 4K monitor 2026\") → 10 results", state: "done" }),
          M({ from: "bot", kind: "tool", at: sec(200), tool: "Reading 6 reviews", detail: "browser.read ×6 (rtings, tomshardware, …)", state: "running" }),
          M({ from: "bot", kind: "card", at: sec(245), card: { type: "job", ref: "j-monitors" } }),
          M({ from: "bot", kind: "card", at: sec(150), card: { type: "question", ref: "q-size" } }),
        ] },
      ledger: { bot: "ledger", mode: "chat", model: "GPT-5 mini", modelNote: "", folder: "", earlier: 40, draft: "", attachments: [], outbox: [],
        messages: [ M({ from: "bot", at: ago(60 * 24 * 21), text: "I filed November's bills. I'm archived now; restore me any time." }) ] },
    };

    // ---------------------------------------------------------------- plan mode chat (Forge)
    const plan = {
      bot: "forge", state: "plan-ready", note: "",
      messages: [
        M({ from: "me", at: ago(8), text: "Add dark mode to the settings page" }),
        M({ from: "bot", kind: "note", at: ago(8), text: "Plan only: Forge can read and plan, not change anything." }),
        M({ from: "bot", kind: "tool", at: ago(8), tool: "Read the settings page", detail: "fs.read(web/src/pages/Settings.tsx)", state: "done" }),
      ],
      todo: [
        { text: "Read how colours are set today", state: "done" },
        { text: "List every hard-coded colour", state: "done" },
        { text: "Write the plan", state: "done" },
        { text: "Swap colours for tokens", state: "next" },
        { text: "Add the theme switch", state: "next" },
        { text: "Check contrast in both themes", state: "next" },
      ],
      proposal: { title: "Dark mode for Settings", version: 1, steps: [
        "Move the 14 hard-coded colours into theme tokens",
        "Add Dark / Light / Follow system to Settings › You",
        "Save the choice and apply it before the first paint",
        "Check every text colour reaches 4.5:1 in both themes",
      ], files: 6, risk: "low" },
    };

    // ---------------------------------------------------------------- the live call and call history
    const call = {
      id: "call", bot: "echo", with: "Dr. Lee's office", number: "(555) 014-2290", dir: "out", state: "live",
      startedAt: sec(102), muted: false, takenOver: false, job: "j-dental",
      transcript: [
        { who: "Echo", text: "Hi, I'm calling for Sam to move a cleaning." },
        { who: "Office", text: "Sure, we have Thursday at 4." },
        { who: "Echo", text: "Thursday at 4 works, thank you." },
      ],
      script: [
        { who: "Office", text: "Great, you're booked. Anything else?" },
        { who: "Echo", text: "That's all. Have a good day!" },
      ],
    };
    const callHistory = [
      { id: "c1", with: "Dr. Lee's office", bot: "echo", dir: "missed", at: ago(95), note: "Left a voicemail", voicemail: "Hi Sam, this is Dr. Lee's office calling about your cleaning on Wednesday. Please call us back." },
      { id: "c2", with: "Unknown (555) 013-8842", bot: "echo", dir: "screened", at: ago(130), note: "Echo screened it: car warranty", summary: "A sales call about a car warranty. Echo said no thanks and blocked the number.",
        transcript: ["Caller: We've been trying to reach you about your car's extended warranty.", "Echo: Sam isn't interested, thanks. Please take this number off your list."] },
      { id: "c3", with: "Mom", bot: null, dir: "in", at: ago(60 * 20), duration: "12:04" },
      { id: "c4", with: "Echo", bot: "echo", dir: "out", at: ago(60 * 26), duration: "1:10", summary: "Echo read you the morning brief." },
    ];

    // ---------------------------------------------------------------- inbox
    const inbox = {
      seenUpdatesAt: ago(30),
      updates: [
        { id: "u-brief", kind: "brief", bot: "cindro", at: ago(192), title: "Morning brief", played: false,
          items: ["3 events today; next is Dentist at 3:30 pm", "Dana confirmed Friday's offsite", "Package from B&H arrives today"] },
        { id: "u-ci", kind: "alert", bot: "forge", at: ago(16), urgent: true, title: "CI failed on cindro main", text: "1 test failed: outbox keeps order. Forge is fixing it.", from: "GitHub" },
        { id: "u-passport", kind: "noticed", bot: "cindro", at: ago(60), title: "Your passport expires in March", text: "You fly to Lisbon in April. Renewing takes 6 to 8 weeks.", from: "Gmail" },
        { id: "u-chase", kind: "noticed", bot: "atlas", at: ago(75), title: "Chase statement is ready", text: "Nothing unusual. Card balance is $1,284.", from: "Chase" },
        { id: "u-bh", kind: "noticed", bot: "atlas", at: ago(110), title: "Package from B&H arrives today", text: "Out for delivery, before 6 pm.", from: "B&H" },
        { id: "u-r1", kind: "review", bot: "scout", sub: "memory", at: ago(20), title: "Remember: You prefer 27-inch screens", text: "From your chat with Scout today." },
        { id: "u-r2", kind: "review", bot: "forge", sub: "skill", at: ago(35), title: "New skill: pr-triage", text: "Forge wants to save how it triages pull requests (version 3)." },
        { id: "u-h1", kind: "handled", bot: "pilot", at: ago(40), title: "Pilot tidied Downloads", text: "48 files into 6 folders" },
        { id: "u-h2", kind: "handled", bot: "atlas", at: ago(150), title: "Atlas filed 3 receipts", text: "In Drive › Receipts › December" },
      ],
      threads: [
        { id: "t-echo", kind: "bot", bot: "echo", from: "Echo", at: sec(20), priority: "high", unread: true, text: "Dentist moved you to Thu 4 pm. OK?", replies: ["OK", "Call them"],
          messages: [ { from: "them", text: "Dentist moved you to Thu 4 pm. OK?", at: sec(20) } ] },
        { id: "t-dana", kind: "email", bot: "atlas", from: "Dana Ruiz", vip: true, at: ago(48), unread: true, subject: "Friday offsite: room is booked", text: "The Harbor room is ours from 9. Can you confirm Friday?",
          messages: [ { from: "them", text: "Hi Sam, the Harbor room is ours from 9 on Friday. Can you confirm you're in? Dana", at: ago(48) } ] },
        { id: "t-chase", kind: "email", bot: "atlas", from: "Chase", at: ago(75), subject: "Your statement is ready", text: "Your December statement is ready to view.", messages: [ { from: "them", text: "Your December statement is ready to view.", at: ago(75) } ] },
        { id: "t-github", kind: "email", bot: "forge", from: "GitHub", urgent: true, at: ago(16), subject: "CI failed on cindro main", text: "Run #4182 failed: 1 test.", messages: [ { from: "them", text: "Run #4182 failed: core/outbox.test.ts › keeps order", at: ago(16) } ] },
        { id: "t-mom", kind: "text", from: "Mom", at: ago(33), unread: true, text: "Call me when you're free", messages: [ { from: "them", text: "Call me when you're free", at: ago(33) } ] },
        { id: "t-pharmacy", kind: "text", from: "Pharmacy", at: ago(80), text: "Your prescription is ready", messages: [ { from: "them", text: "Your prescription is ready for pickup at the Elm St store.", at: ago(80) } ] },
      ],
      captures: [
        { id: "cap-1", from: "Phone share", what: "Screenshot of a monitor deal", kind: "image", to: "scout", status: "Sent to Scout", extracted: "Dell S2722QC · $279", at: ago(22) },
        { id: "cap-2", from: "Dropped on PC", what: "receipt-hardware-store.pdf", kind: "pdf", to: "atlas", status: "Filed in Drive", extracted: "Hardware store · $42.18 · 12 Dec", at: ago(140) },
      ],
      conflicts: [
        { id: "cf-budget", kind: "conflict", bot: "scout", file: "budget.xlsx", folder: "~/Cindro/Scout", text: "budget.xlsx changed on thinkpad and on this PC", state: "pending", at: ago(18) },
      ],
    };

    // ---------------------------------------------------------------- texts on the phone (Android SMS)
    const sms = {
      permission: true, botMaySend: true,
      threads: [
        { id: "s-mom", with: "Mom", at: ago(33), unread: true, messages: [ { from: "them", text: "Call me when you're free", at: ago(33) } ] },
        { id: "s-lee", with: "Dr. Lee's office", at: ago(1), messages: [
          { from: "them", text: "Reminder: cleaning Wed 9:30 am. Reply C to confirm.", at: ago(60 * 26) },
          { from: "bot", bot: "echo", text: "Hi, Sam needs to move this. We'll call you shortly.", at: ago(4), sentBy: "Echo" },
          { from: "them", text: "You're now booked Thu 4:00 pm. See you then!", at: ago(1) } ] },
        { id: "s-dana", with: "Dana Ruiz", at: ago(200), messages: [
          { from: "me", text: "Running 5 min late", at: ago(200) },
          { from: "bot", bot: "echo", text: "Sam is on the way, about 5 minutes out.", at: ago(199), sentBy: "Echo", failed: true, reason: "No signal at the time. Tap to try again." } ] },
        { id: "s-pharmacy", with: "Pharmacy", at: ago(80), messages: [ { from: "them", text: "Your prescription is ready for pickup.", at: ago(80) } ] },
      ],
    };

    // ---------------------------------------------------------------- routines, modes
    const routines = [
      { id: "r-brief", name: "Morning brief", when: "Weekdays 7:30 am", bot: "cindro", kind: "routine", on: true, nextAt: ahead(20 * 60 + 48), lastRun: ago(192) },
      { id: "r-prs", name: "Check open pull requests", when: "Every 2 hours", bot: "forge", kind: "routine", on: true, nextAt: ahead(78), lastRun: ago(42) },
      { id: "r-sweep", name: "Inbox sweep", when: "9 am, 1 pm, 5 pm", bot: "atlas", kind: "routine", on: true, nextAt: ahead(138), lastRun: ago(102) },
      { id: "r-prices", name: "Watch monitor prices", when: "Daily · only report if it changed", bot: "scout", kind: "workflow", on: true, nextAt: ahead(360),
        trigger: "webhook", webhook: { url: "https://cindro.local/hooks/w/8f2c…", shown: false } },
      { id: "r-plants", name: "Water the plants", when: "Sundays 10:00 am", bot: "cindro", kind: "check-in", on: true, nextAt: ahead(6 * 24 * 60 - 42), lastRun: ago(7 * 24 * 60) },
      { id: "r-standup", name: "Stand-up reminder", when: "Weekdays 10:55 am", bot: "cindro", kind: "reminder", on: true, nextAt: ahead(13), lastRun: ago(60 * 24 * 3) },
    ];
    const modes = {
      active: "Focus", until: new Date(2026, 11, 14, 15, 10).getTime(), next: "Free", reason: "From your calendar: Deep work",
      override: null, waited: 3, phoneSignals: true,
      list: [
        { id: "focus", name: "Focus", when: "From your calendar (Deep work)", rules: ["Only VIPs and Urgent get through", "Bots keep working quietly"] },
        { id: "work", name: "Work", when: "Weekdays 9-5", rules: ["Work accounts only", "Briefs at 9 and 1"] },
        { id: "driving", name: "Driving", when: "Phone says you are driving", rules: ["Calls read out loud", "No screens"] },
        { id: "sleep", name: "Sleep", when: "11 pm - 7 am", rules: ["Quiet hours: nothing but Urgent", "No bot calls"] },
      ],
    };

    // ---------------------------------------------------------------- memory, skills, commands, notes, files
    const memories = [
      { id: "mem-1", text: "Sam likes short answers", bot: "shared", pinned: true, source: "You said it · 2 Nov", at: ago(60 * 24 * 42) },
      { id: "mem-2", text: "Mock trial practice is Tuesdays at 4 pm", bot: "shared", source: "Calendar · 9 Oct", at: ago(60 * 24 * 66) },
      { id: "mem-3", text: "Dentist is Dr. Lee (555) 014-2290", bot: "echo", source: "Phone call · 1 Dec", at: ago(60 * 24 * 13) },
      { id: "mem-4", text: "The cindro repo lives on thinkpad in ~/code/cindro", bot: "forge", source: "Coding task · 3 Dec", at: ago(60 * 24 * 11) },
      { id: "mem-5", text: "Dana Ruiz is Sam's manager", bot: "atlas", pinned: true, source: "Email · 20 Oct", at: ago(60 * 24 * 55) },
      { id: "mem-6", text: "Sam's desk is 120 cm wide", bot: "scout", source: "You said it · today", at: ago(25) },
      { id: "mem-7", text: "Never book meetings before 9 am", bot: "atlas", source: "You said it · 14 Nov", at: ago(60 * 24 * 30) },
      { id: "mem-8", text: "Sam's partner is Jordan; anniversary is 3 May", bot: "shared", source: "You said it · 5 Sep", at: ago(60 * 24 * 100) },
      { id: "mem-9", text: "Use the fix-* branch naming for bug fixes", bot: "forge", source: "Learned from your PRs", at: ago(60 * 24 * 20) },
    ];
    const memoryStats = { context: { used: 18, of: "200k", compactions: 2 }, dreaming: { on: true, when: "Nightly at 3 am", lastRun: "Last night: merged 4, removed 2" }, shareWith: ["shared"] };
    const skills = [
      { id: "sk-weekly", name: "weekly-review", bots: ["cindro"], origin: "built in", version: 1, active: true, about: "Every Friday: what got done, what slipped, what's next." },
      { id: "sk-pr", name: "pr-triage", bots: ["forge"], origin: "made by Forge", version: 3, active: true, about: "Sort open pull requests by risk and who is waiting.",
        body: "# PR triage\n\n1. List open pull requests in your repos.\n2. For each one: failing checks first, then oldest waiting review.\n3. Write one line per PR: what it does, what blocks it.\n4. Ask before commenting on anyone else's PR.",
        history: [ { version: 3, at: "Today", by: "Forge" }, { version: 2, at: "2 Dec", by: "You" }, { version: 1, at: "18 Nov", by: "Forge" } ] },
      { id: "sk-receipts", name: "receipt-filing", bots: ["atlas"], origin: "you", version: 2, active: true, about: "Find receipts in Gmail and file them in Drive by month." },
      { id: "sk-trip", name: "trip-planner", bots: ["scout"], origin: "Add-on", version: 1, active: true, about: "Plan trips with flights, stays and a day-by-day list." },
      { id: "sk-old", name: "bill-reminders", bots: ["ledger"], origin: "made by Ledger", version: 4, active: false, archived: true, about: "Remind you a week before bills are due." },
    ];
    const commands = [
      { name: "/standup", about: "Write today's stand-up from your tasks", by: "you" },
      { name: "/tidy", about: "Tidy a folder", by: "Pilot" },
      { name: "/plan", about: "Plan only, no changes", by: "built in" },
      { name: "/build", about: "Plan, then build", by: "built in" },
      { name: "/coworker", about: "Start a co-worker on its own desktop", by: "built in" },
      { name: "/brain", about: "Switch this chat's brain", by: "built in" },
      { name: "/stop", about: "Stop this chat's tasks", by: "built in" },
    ];
    const notes = [
      { id: "n-1", bot: "atlas", title: "Offsite ideas", text: "Harbor room, 9-3. Ask Priya to speak? Dot voting for bets.", at: ago(60 * 26) },
      { id: "n-2", bot: "forge", title: "Release checklist", text: "Bump version, changelog, tag after CI is green.", at: ago(60 * 24 * 4) },
      { id: "n-3", bot: "scout", title: "Monitor short list", text: "Dell S2722QC $279 · LG 27UP650 $299 · Asus PA279CV $329", at: ago(20) },
    ];
    const files = {
      forge: [ { name: "build-report.pdf", size: "182 KB", at: ago(9) }, { name: "outbox-fix.patch", size: "4 KB", at: ago(7) }, { name: "notes", folder: true, at: ago(60 * 24) } ],
      atlas: [ { name: "Offsite agenda.docx", size: "24 KB", at: ago(13) }, { name: "Receipts", folder: true, at: ago(150) } ],
      scout: [ { name: "monitors.xlsx", size: "11 KB", at: ago(20) }, { name: "budget.xlsx", size: "16 KB", at: ago(18), conflict: true } ],
      cindro: [ { name: "Stand-up 14 Dec.md", size: "2 KB", at: ago(66) } ], echo: [ { name: "Call notes.md", size: "1 KB", at: ago(1) } ],
      pilot: [ { name: "downloads-before.txt", size: "3 KB", at: ago(52) } ], ledger: [],
    };
    const actionHistory = [
      { id: "ah-1", bot: "atlas", text: "Send an email to Dana Ruiz", state: "waiting for your OK", at: sec(70) },
      { id: "ah-2", bot: "atlas", text: "Check your calendar for Friday", state: "done", at: ago(3) },
      { id: "ah-3", bot: "atlas", text: "File last month's receipts", state: "queued", at: ago(30), cancellable: true },
      { id: "ah-4", bot: "atlas", text: "Read Dana's email", state: "done", at: ago(4) },
      { id: "ah-5", bot: "atlas", text: "Delete 120 promo emails", state: "denied", at: ago(60 * 5) },
      { id: "ah-6", bot: "atlas", text: "Accept the dentist invite", state: "expired", at: ago(60 * 26) },
      { id: "ah-7", bot: "forge", text: "Run tests on thinkpad", state: "running", at: ago(1) },
      { id: "ah-8", bot: "forge", text: "Push 3 commits to cindro", state: "done", at: ago(44) },
      { id: "ah-9", bot: "forge", text: "Edit 3 files in cindro", state: "checking permissions", at: sec(10) },
    ];

    // ---------------------------------------------------------------- accounts, tool connections, add-ons
    const accounts = [
      { id: "google", name: "Google", status: "connected", as: "sam.k@gmail.com", parts: ["Gmail", "Calendar", "Drive"], mailWatch: true, saveDrafts: true,
        grants: [ { bot: "atlas", part: "Gmail", read: "on", write: "asks" }, { bot: "atlas", part: "Calendar", read: "on", write: "on" },
          { bot: "cindro", part: "Calendar", read: "on", write: "asks" }, { bot: "atlas", part: "Drive", read: "on", write: "on" } ] },
      { id: "github", name: "GitHub", status: "connected", as: "sam-k", parts: ["Repos", "Pull requests"], grants: [ { bot: "forge", part: "Repos", read: "on", write: "asks" } ], app: null },
      { id: "canvas", name: "Canvas", status: "not-connected", parts: ["Courses", "Assignments"], grants: [] },
    ];
    const tools = [
      { id: "tc-computer", name: "Computer use", by: "built in", owner: "Cindro", status: "working", on: true, count: 12 },
      { id: "tc-remote", name: "Remote machines", by: "built in", owner: "Cindro", status: "working", on: true, count: 9 },
      { id: "tc-files", name: "Files", by: "built in", owner: "Cindro", status: "working", on: true, count: 7 },
      { id: "tc-ha", name: "Home Assistant", by: "you", owner: "Cindro", status: "changed", on: true, count: 14, change: "2 tools changed: lights.set now also sets colour" },
      { id: "tc-cc-git", name: "Git (Claude Code's own)", by: "Claude Code", owner: "Claude Code", status: "working", on: true, count: 6 },
      { id: "tc-codex-web", name: "Web search (Codex's own)", by: "Codex", owner: "Codex", status: "working", on: false, count: 1 },
    ];
    const addons = [
      { id: "ad-spotify", name: "Spotify", about: "Play music and podcasts", installed: true },
      { id: "ad-weather", name: "Weather", about: "Forecasts and alerts", installed: true },
      { id: "ad-notion", name: "Notion", about: "Read and write your Notion pages", installed: false },
      { id: "ad-todoist", name: "Todoist", about: "Your to-do lists", installed: false },
      { id: "ad-hue", name: "Philips Hue", about: "Lights in your home", installed: false },
    ];

    // ---------------------------------------------------------------- devices, this device, folders, remote machines
    const devices = [
      { id: "work-pc", name: "WORK-PC", kind: "Windows PC", icon: "desktop", note: "This PC · Cindro Core runs here", status: "online", thisDevice: true, lastSeen: now },
      { id: "thinkpad", name: "thinkpad", kind: "Linux laptop", icon: "laptop", status: "online", latency: 23, lastSeen: now, sharing: true,
        coding: [ { name: "Claude Code", state: "ready", text: "Installed & signed in" }, { name: "Codex", state: "signin", text: "Installed · Sign in" },
          { name: "Cursor", state: "missing", text: "Not installed" } ],
        sharedFolders: ["~/code"], lend: { files: "on", desktop: "ask", coding: "on", realScreen: "ask" } },
      { id: "pixel", name: "Pixel 8", kind: "Android phone", icon: "phone", status: "online", battery: 81, network: "Wi-Fi", approvals: "Fingerprint", lastSeen: now, missed: 0 },
      { id: "build-box", name: "build-box", kind: "Remote machine (Ubuntu)", icon: "server", status: "online", lastSeen: now },
    ];
    const thisDevice = {
      lend: [
        { key: "files", label: "Files in Documents and Downloads", value: "on" },
        { key: "desktop", label: "Pilot's own desktop", value: "on" },
        { key: "coding", label: "Claude Code and Codex", value: "on" },
        { key: "realScreen", label: "Your real screen", value: "ask" },
        { key: "chrome", label: "Chrome", value: "on" },
      ],
      sharing: { state: "ready", verified: true, rotated: "Key rotated 3 days ago", steps: ["Setting up", "Waiting for you", "Ready"] },
      chrome: { state: "connected", seenAt: sec(12) },
      phoneTools: [
        { key: "torch", label: "Torch", value: "on", os: "granted" }, { key: "battery", label: "Battery", value: "on", os: "granted" },
        { key: "volume", label: "Volume", value: "ask", os: "granted" }, { key: "timers", label: "Timers and alarms", value: "on", os: "granted" },
        { key: "apps", label: "Open apps", value: "ask", os: "granted" }, { key: "location", label: "Location", value: "ask", os: "needed" },
        { key: "share", label: "Share sheet", value: "on", os: "granted" }, { key: "dial", label: "Dial numbers", value: "ask", os: "granted" },
        { key: "notifications", label: "Read notifications", value: "off", os: "needed" }, { key: "files", label: "Files", value: "ask", os: "granted" },
        { key: "screen", label: "Screen capture", value: "off", os: "asks each time" },
      ],
    };
    const folders = [
      { bot: "forge", path: "~/Cindro/Forge", state: "synced", every: "30 s", lastSync: sec(14), machines: ["WORK-PC", "thinkpad"] },
      { bot: "atlas", path: "~/Cindro/Atlas", state: "synced", every: "30 s", lastSync: sec(25), machines: ["WORK-PC"] },
      { bot: "scout", path: "~/Cindro/Scout", state: "conflict", every: "30 s", lastSync: ago(18), machines: ["WORK-PC", "thinkpad"], conflict: "cf-budget" },
      { bot: "echo", path: "~/Cindro/Echo", state: "synced", every: "30 s", lastSync: sec(8), machines: ["WORK-PC", "Pixel 8"] },
    ];
    const remote = {
      machines: [ { id: "build-box", name: "build-box", os: "Ubuntu 24.04", status: "online", tools: "Installed", lastScreenshot: null } ],
      proxmox: {
        host: "pve-1", status: "online", report: "3 VMs running · CPU 22% · 41 of 64 GB memory",
        vms: [
          { id: "vm-101", name: "home-assistant", state: "running", disk: 38, action: null },
          { id: "vm-104", name: "media", state: "running", disk: 92, action: null },
          { id: "vm-110", name: "ci-runner", state: "running", disk: 61, action: null },
        ],
        rules: [ { text: "Ping me when a disk is over 90%", hits: 1 }, { text: "Restart vm-101 if it stops answering", hits: 0 } ],
        scout: { state: "idle", progress: 0, text: "Last scout: 2 days ago, nothing new" },
        profiles: ["Small (2 CPU, 4 GB)", "Media (4 CPU, 8 GB)", "Runner (8 CPU, 16 GB)"],
      },
    };

    // ---------------------------------------------------------------- phone line, voice
    const phoneLine = { setUp: true, number: "+1 (555) 019-4471", provider: "Twilio", keyTail: "9c2", answerer: "echo", screening: true, puck: { on: false, state: "Not connected" },
      rules: [ { text: "Bots may call businesses for you", value: "asks" }, { text: "Bots may call people in your contacts", value: "asks" },
        { text: "No calls in quiet hours", value: "on" }, { text: "At most 3 bot calls per hour", value: "on" } ],
      android: { callPermission: true, smsPermission: true, battery: "Exempt" } };
    const voice = {
      library: [
        { id: "v-nova", name: "Nova", tone: "bright", kind: "built in" }, { id: "v-ember", name: "Ember", tone: "warm", kind: "built in" },
        { id: "v-sage", name: "Sage", tone: "calm", kind: "built in" }, { id: "v-sam", name: "Sam's voice", tone: "you", kind: "clone", at: ago(60 * 24 * 9) },
      ],
      default: "Sage", wakeWord: false, output: "Speakers (Realtek)", outputs: ["Speakers (Realtek)", "Headphones (Jabra Evolve2)", "Monitor speakers"],
      callVoices: [ { line: "+1 (555) 019-4471", voice: "Nova", speed: 1.0 } ], chattiness: "Balanced",
    };

    // ---------------------------------------------------------------- vault, sign-ins, usage, security, permissions
    const vault = {
      recoveryPin: false, lastExport: null, vaultwarden: { on: false },
      items: [
        { id: "vk-openai", name: "OpenAI key", kind: "key", tail: "a3f", usedBy: ["cindro"], at: ago(60 * 24 * 30) },
        { id: "vk-phone", name: "Phone line key", kind: "key", tail: "9c2", usedBy: ["echo"], at: ago(60 * 24 * 12) },
        { id: "vk-mistral", name: "Mistral key", kind: "key", tail: "71d", usedBy: ["echo"], at: ago(60 * 24 * 12) },
        { id: "vk-github", name: "GitHub token", kind: "key", tail: "k2p", usedBy: ["forge"], at: ago(60 * 24 * 40) },
        { id: "vk-wifi", name: "Office Wi-Fi password", kind: "password", tail: "x7!", usedBy: [], at: ago(60 * 24 * 60) },
      ],
      profiles: [ { id: "bp-scout", bot: "scout", name: "Scout · research", sites: 4 }, { id: "bp-atlas", bot: "atlas", name: "Atlas · Google", sites: 2 } ],
    };
    const signIns = [
      { id: "si-chatgpt", name: "ChatGPT", plan: "Plus", status: "signed-in", health: "Healthy · checked 2 min ago" },
      { id: "si-claude", name: "Claude", plan: "Max", status: "signed-in", health: "Healthy · checked 2 min ago" },
    ];
    const usage = {
      brains: [
        { id: "u-chatgpt", name: "ChatGPT Plus", used: 62, of: "5-hour limit", resetsAt: ahead(134), source: "reported" },
        { id: "u-claude", name: "Claude Max", used: 38, of: "weekly", resetsAt: ahead(60 * 24 * 3 + 200), source: "estimated" },
        { id: "u-mistral", name: "Mistral (key)", used: 12, of: "$20 budget this month", source: "reported" },
      ],
      byBot: [ { bot: "forge", share: 41 }, { bot: "cindro", share: 22 }, { bot: "scout", share: 17 }, { bot: "atlas", share: 12 }, { bot: "echo", share: 8 } ],
      budget: { monthly: 20, spent: 2.4 }, fallback: "ChatGPT → Claude → local llama3.1", capacity: "3 tasks at once",
      backups: { last: ago(60 * 7), restoreTest: "Passed · 9 Dec", where: "thinkpad + Google Drive" },
    };
    const security = {
      offSwitches: bots.filter((b) => !b.archived).map((b) => ({ bot: b.id, on: b.id === "pilot" })),
      restorePoints: [ { id: "rp-1", at: new Date(2026, 11, 14, 9, 0).getTime(), label: "Today 9:00 am" }, { id: "rp-2", at: new Date(2026, 11, 13, 18, 12).getTime(), label: "Yesterday 6:12 pm" } ],
      sites: { allowed: ["github.com", "google.com", "rtings.com"], blocked: ["casino-deals.example"] },
      incidents: [ { id: "inc-1", title: "Pilot tried to open an unknown installer", at: ago(60 * 24 * 2), state: "Blocked by House rules" } ],
      record: [
        { at: sec(70), text: "Atlas asked to send an email (waiting)" }, { at: ago(12), text: "Forge ran tests on thinkpad" },
        { at: ago(40), text: "Pilot was paused by an Off switch" }, { at: ago(44), text: "You approved: Forge push (once, by phone)" },
        { at: ago(2), text: "You approved: Echo call (once, on this PC)" },
      ],
      verified: { state: "ok", at: ago(60), entries: 1284 }, exported: null,
    };
    const permissions = {
      mode: "Auto-review", modes: ["Read-only", "Ask", "Auto-review", "Run everything"],
      overview: [ { id: "ov-pin", text: "No recovery PIN", fix: "Set one", act: "vault.recoveryPin" }, { id: "ov-ok", text: "Phone approvals on (Pixel 8)", ok: true } ],
      rules: [ { id: "ru-1", text: "Ask before sending email", on: true }, { id: "ru-2", text: "Ask before spending money", on: true }, { id: "ru-3", text: "Never touch main branches", on: true } ],
      grants: [ { id: "g-1", bot: "forge", text: "Run tests on thinkpad", scope: "Always", at: ago(60 * 24 * 6) }, { id: "g-2", bot: "atlas", text: "Read your calendar", scope: "Always", at: ago(60 * 24 * 20) } ],
      pending: {},
    };
    const safety = {
      reviewer: "thinkpad's Claude Code", runsOn: "Runs on: thinkpad's Claude Code (no tools, no keys)", options: ["thinkpad's Claude Code", "ChatGPT · GPT-5 mini", "Local llama3.1"],
      recent: [ { text: "Forge: push to fix-outbox", verdict: "Fine" }, { text: "Pilot: open setup.exe", verdict: "Blocked" }, { text: "Atlas: delete 120 emails", verdict: "Asked you" } ],
      evaluation: { score: null, last: "94% on 50 cases · 2 Dec" },
      houseRules: ["Never spend money without asking", "Never email anyone new without asking", "Keep work and personal accounts apart"],
      rulesHistory: [ { version: 4, at: "Today", text: "Added: keep work and personal apart" }, { version: 3, at: "2 Dec", text: "Changed: email rule" } ],
      proposed: null,
    };

    // ---------------------------------------------------------------- settings sections
    const settings = {
      theme: "system", level: "simple", reducedMotion: "system", wake: true, startWithWindows: true, notifications: true,
      homeSummary: true, sounds: false, language: "English",
      bots: { links: [ { a: "forge", b: "scout", text: "Forge can ask Scout for research" } ], holds: [ { id: "hold-1", bot: "forge", what: "thinkpad desktop" } ], threads: [ { a: "cindro", b: "atlas", text: "Cindro asked Atlas to book the offsite room" } ] },
      chief: { on: true, paused: false, vips: ["Dana Ruiz", "Mom"], levels: { Email: "Important only", Texts: "Everything", Calendar: "Changes only", News: "Off" },
        orders: [ { id: "so-1", text: "Tell me when a bill is due within 3 days", state: "active" } ], loops: [ { id: "lp-1", text: "Reply to Priya about lunch" }, { id: "lp-2", text: "Renew passport" } ], lastCheckIn: ago(110) },
      updates: { app: "1.4.2", core: "0.32.0", state: "up-to-date", channel: "Stable", lastCheck: ago(300), selfTest: null },
    };

    // ---------------------------------------------------------------- live cards, apps, browser, computer, replay, custom page
    const liveCards = [
      { id: "lc-bh", title: "Package from B&H", value: "Out for delivery", sub: "Before 6 pm", bot: "atlas", kind: "package", onHome: true, order: 1, updatedAt: ago(4) },
      { id: "lc-ci", title: "cindro CI", value: "1 failing", sub: "Forge is fixing it", bot: "forge", kind: "ci", onHome: true, order: 2, updatedAt: ago(1) },
      { id: "lc-weather", title: "Weather", value: "4°C", sub: "Snow at 3 pm", bot: "cindro", kind: "weather", onHome: true, order: 3, updatedAt: ago(10) },
      { id: "lc-todo", title: "Forge to-do", value: "4 of 6", sub: "Running tests", bot: "forge", kind: "todo", onHome: false, order: 4, updatedAt: ago(1) },
    ];
    const apps = [
      { bot: "scout", id: "app-monitors", name: "Monitor tracker", state: "running",
        rows: [ { name: "Dell S2722QC", size: "27 inch", price: "$279", note: "Best value" }, { name: "LG 27UP650", size: "27 inch", price: "$299", note: "Brightest" },
          { name: "Asus PA279CV", size: "27 inch", price: "$329", note: "Best colour" }, { name: "Samsung M7 32", size: "32 inch", price: "$349", note: "Smart TV apps" } ] },
      { bot: "forge", id: "app-prs", name: "PR board", state: "running",
        rows: [ { name: "#214 Fix outbox order", size: "cindro", price: "Checks running", note: "Yours" }, { name: "#212 Shell aliases", size: "dotfiles", price: "Review", note: "Queued" } ] },
      { bot: "atlas", id: null, name: null, state: "none" },
    ];
    const browser = {
      bot: "scout", state: "live", active: 0,
      tabs: [
        { title: "Best 4K monitors under $350", url: "rtings.com/monitor/reviews/best/budget-4k", history: ["google.com/search?q=budget+4k+monitor", "rtings.com/monitor/reviews/best/budget-4k"], index: 1 },
        { title: "Dell S2722QC review", url: "tomshardware.com/reviews/dell-s2722qc", history: ["tomshardware.com/reviews/dell-s2722qc"], index: 0 },
      ],
      pages: {
        "rtings.com/monitor/reviews/best/budget-4k": { title: "The 5 best budget 4K monitors", text: "Our picks after testing 41 monitors. The Dell S2722QC is the best value: sharp text, USB-C charging, a stand that adjusts.", links: ["Dell S2722QC review", "LG 27UP650 review", "How we test"] },
        "tomshardware.com/reviews/dell-s2722qc": { title: "Dell S2722QC review", text: "A sharp 27-inch 4K screen with USB-C and good colour for the price. Speakers are weak.", links: ["Specs", "Where to buy"] },
        "google.com/search?q=budget+4k+monitor": { title: "budget 4k monitor - Search", text: "About 41,000,000 results.", links: ["The 5 best budget 4K monitors"] },
      },
    };
    const computer = {
      bot: "pilot", state: "live", driver: "bot", fps: 4, width: 960, frame: 0, budget: 30, budgetUsed: 12, realScreen: false,
      windows: [ { title: "File Explorer · Downloads", x: 8, y: 10, w: 52, h: 58 }, { title: "Notepad · shopping list.txt", x: 44, y: 34, w: 48, h: 52 } ],
      cursor: { x: 52, y: 48 }, clicks: 0,
      apps: ["Notepad", "File Explorer", "Chrome", "Calculator", "Paint"],
      path: [ [52, 48], [58, 44], [63, 52], [70, 58], [66, 64], [57, 60], [50, 54] ],
    };
    const coworker = { bot: "pilot", state: "idle", brain: "ChatGPT · computer use", label: "On Pilot's own desktop", frameAt: 0 };
    const replay = {
      job: "j-tidy-replay", bot: "forge", title: "Forge fixed the login redirect", pos: 0, playing: false, speed: 1,
      steps: [
        { at: "0:00", text: "You asked: \"Login sends people to a 404\"" }, { at: "0:04", text: "Forge read the router config" },
        { at: "0:19", text: "Found the redirect pointed to /signin" }, { at: "0:31", text: "Changed it to /login" },
        { at: "0:52", text: "Ran 212 tests · all passed" }, { at: "1:10", text: "Opened pull request #209" }, { at: "1:14", text: "Done" },
      ],
    };
    const customPage = {
      id: "homelab", title: "Homelab", by: "Cindro Core", state: "loaded", changedAt: ago(60),
      segments: [ { label: "VMs", value: "3 running" }, { label: "Backups", value: "Last night, OK" }, { label: "Power", value: "142 W" } ],
      commands: [ { id: "cmd-backup", label: "Back up now", running: false }, { id: "cmd-update", label: "Update all VMs", running: false }, { id: "cmd-report", label: "Send me a report", running: false } ],
      log: [],
    };
    const warRoom = { state: "idle", reason: "", roster: [], messages: [] };

    // ---------------------------------------------------------------- notifications (OS level: Windows toasts, Android shade)
    const notifications = [
      { id: "nt-ongoing", channel: "Ongoing", bot: "forge", title: "Cindro connected", text: "Forge running tests", at: ago(14), ongoing: true, actions: [ { label: "Stop all", act: "stop.all" } ] },
      { id: "nt-1", channel: "Needs you", bot: "atlas", title: "Atlas needs your OK", text: "Send an email to Dana Ruiz", at: sec(70), approval: "a-email",
        actions: [ { label: "Approve", act: "approval.open", arg: { id: "a-email" } }, { label: "Deny", act: "approval.deny", arg: { id: "a-email", from: "shade" } } ] },
      { id: "nt-2", channel: "Updates", bot: "echo", title: "Echo", text: "Dentist moved you to Thu 4 pm. OK?", at: sec(20), actions: [ { label: "Later", act: "notification.later" }, { label: "Not important", act: "notification.notImportant" } ] },
      { id: "nt-3", channel: "Urgent", bot: "forge", title: "CI failed on cindro main", text: "Forge is fixing it", at: ago(16), actions: [] },
      { id: "nt-4", channel: "Briefs", bot: "cindro", title: "Morning brief", text: "3 events today; next is Dentist at 3:30 pm", at: ago(192), actions: [ { label: "Play", act: "brief.play" } ] },
    ];

    // ---------------------------------------------------------------- setup samples
    const setupDetect = {
      found: [ ["Codex", "installed, signed in to ChatGPT", 1], ["Claude Code", "installed, signed in", 1], ["Tailscale", "on · this PC is WORK-PC", 1], ["GitHub", "signed in on this PC", 1] ],
      fresh: [ ["Codex", "not installed", 0], ["Claude Code", "not installed", 0], ["Tailscale", "not found", 0], ["GitHub", "not signed in", 0] ],
      deviceCode: "KD4R-9QX2", pairCode: "482 913",
    };
    const servers = [ { name: "homebox", ip: "100.84.12.7", ms: 23, reachable: true, core: true }, { name: "thinkpad", ip: "100.84.12.9", ms: 31, reachable: true, core: false }, { name: "old-nas", ip: "100.84.12.2", ms: null, reachable: false, core: false } ];

    const searchRecent = ["monitor", "offsite agenda", "pr-triage", "Dana"];

    const systemStats = { cpu: 23, ram: 61, net: 1.2, gpu: 8 };

    const suggestions = [ { id: "sg-bills", kind: "hire", text: "A bot for your bills?", why: "Ledger is archived and 3 bills are due this month.",
      proposal: { name: "Penny", body: "circle", color: "#a855f7", personality: "steady", role: "Bills and receipts", brain: "ChatGPT · GPT-5 mini" } } ];

    return {
      user: { name: "Sam", timeZone: "America/Chicago" },
      core: { name: "cindro-core", host: "WORK-PC", version: "0.32.0", appVersion: "1.4.2", brain: "ChatGPT", toolCount: 6 },
      bots, jobs, approvals, questions, chats, plan, call, callHistory, inbox, sms, routines, modes, memories, memoryStats,
      skills, commands, notes, files, actionHistory, accounts, tools, addons, devices, thisDevice, folders, remote, phoneLine,
      voice, vault, signIns, usage, security, permissions, safety, settings, liveCards, apps, browser, computer, coworker,
      replay, customPage, warRoom, notifications, setupDetect, servers, searchRecent, systemStats, suggestions,
    };
  };

  // Plain-words error gallery (X3). Each code becomes one sentence and one fix.
  Sim.errors = {
    forbidden: { title: "That's not allowed", text: "Your Permissions don't let a bot do this.", fix: "Open Permissions", act: "nav.go", arg: { screen: "set-permissions" } },
    bad_request: { title: "Core sent a reply I couldn't read", text: "Something got garbled on the way.", fix: "Try again", act: "error.retry" },
    unknown_method: { title: "This needs a newer Cindro Core", text: "Your Core is out of date for this button.", fix: "Update Core", act: "nav.go", arg: { screen: "set-updates" } },
    not_found: { title: "That's gone", text: "It was removed or finished somewhere else.", fix: "Refresh", act: "error.retry" },
    unavailable: { title: "Cindro Core is busy or restarting", text: "It will be back in a moment.", fix: "Try again", act: "conn.retry" },
    no_session: { title: "That chat isn't open any more", text: "It was closed on another device.", fix: "Open the chat", act: "nav.go", arg: { screen: "chat" } },
    stale: { title: "This is out of date", text: "Someone changed it while you were looking.", fix: "Load the latest", act: "error.retry" },
    in_progress: { title: "Already working on it", text: "The same request is still running. No need to press again.", fix: "Wait", act: "error.dismiss" },
    proof_required: { title: "This needs your fingerprint", text: "Big changes are signed by your phone.", fix: "Approve on my phone", act: "proof.request", arg: { reason: "Approve a change" } },
    bad_proof: { title: "Your phone's approval didn't match", text: "The fingerprint key may have changed.", fix: "Set up fingerprint again", act: "nav.go", arg: { screen: "phone-setup" } },
    bad_pin: { title: "Wrong recovery PIN", text: "You have 2 tries left before a 30-minute lock.", fix: "Try again", act: "error.dismiss" },
    locked_out: { title: "Locked for 30 minutes", text: "Too many wrong PINs. Your phone can still approve.", fix: "Use my phone", act: "proof.request", arg: { reason: "Unlock with your phone" } },
    independent_authorization_required: { title: "This needs a second way to approve", text: "Set a recovery PIN so a lost phone can't lock you out.", fix: "Set a recovery PIN", act: "vault.recoveryPin" },
    channel_not_allowed: { title: "Only on your PC", text: "Phones can't change this, to keep it safe.", fix: "Why?", act: "overlay.open", arg: { id: "about-device" } },
    emergency_stop: { title: "STOP is on", text: "Everything is paused until you resume.", fix: "Resume", act: "stop.resume" },
  };
  Sim.errorOrder = Object.keys(Sim.errors);
})();
