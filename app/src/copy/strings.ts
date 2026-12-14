/**
 * Every user-facing string lives here (DESIGN.md §9 plain words). Components import these;
 * the glossary lint (F10) checks this file.
 */
export const ui = {
  thisWill: (effect: string) => `This will: ${effect}`,
  holdToConfirm: "Hold to confirm",
  holdCountdown: (seconds: string) => `Hold · ${seconds} s`,
  /** STOP's count while held under reduced motion, in the word's place. */
  holdSeconds: (seconds: string) => `${seconds} s`,
  waitingForFingerprint: "Waiting for your fingerprint",
  loading: "Loading",
  stillLoading: "Still loading · cindro-core is slow",
  retry: "Retry",
  copy: "Copy",
  copied: "Copied",
  copyFailed: "Couldn't copy",
  stepDone: "Done",
  stepNow: "Now",
  stepNext: "Next",
  hostOnly: "Some options are only on cindro-core itself",
  aboutThisDevice: "About this device",
  hostOnlyWhy:
    "This app connects to cindro-core from another device. Options that change cindro-core's own computer are set on cindro-core itself.",
  askCindro: "Ask Cindro instead",
  askCindroPrefill: (panel: string) => `Help me with ${panel}: `,
} as const;

/** Connect (S01): pairing this app with Cindro Core. Every problem names its fix. */
export const connect = {
  looking: "Looking for Cindro Core…",
  finding: "Looking on your tailnet…",
  pairing: (name: string) => `Pairing with ${name}…`,
  here: { title: "On this PC", hint: "Cindro Core runs on this computer." },
  remote: { title: "Another computer", hint: "Pair with Cindro Core over Tailscale." },
  found: "Pick your Cindro Core",
  unreachable: "Not answering",
  address: "Address",
  addressHint: "Its Tailscale name or IP, like cindro-core:8796.",
  next: "Next",
  codeTitle: (name: string) => `Pair with ${name}`,
  codeHint: "On that computer, open Cindro and choose Add a device. Type the 6-digit code it shows.",
  code: "Pairing code",
  pair: "Pair",
  lendTitle: "What can bots use on this computer?",
  lendHint: "You can change this any time in Devices.",
  lend: {
    files: { label: "Files", hint: "Read and write files you share with them." },
    desktop: { label: "Desktop", hint: "See the screen and use the mouse and keys." },
    claude: { label: "Claude Code", hint: "Run coding tasks with Claude Code here." },
  },
  real: "Real-world actions",
  realAsk: "Ask me first",
  realNever: "Never",
  save: "Save",
  saveFailed: "Couldn't save that. Try again.",
  actions: {
    retry: "Retry",
    open_tailscale: "Open Tailscale",
    type_address: "Type the address",
    pair_again: "Pair again",
    use_local: "Use this PC",
  },
  errors: {
    none: { what: "No Cindro Core on your tailnet", why: "Check that cindro-core is on and signed in to the same Tailscale." },
    tailscale_missing: { what: "Tailscale isn't installed", why: "This app finds Cindro Core over Tailscale. Install it, sign in, then retry." },
    tailscale_signed_out: { what: "Tailscale is signed out", why: "Sign in to Tailscale, then retry." },
    bad_address: { what: "That address doesn't look right", why: "Type a name or IP with an optional port, like cindro-core:8796." },
    bad_code: { what: "The code is 6 digits", why: "Type the 6 digits Cindro Core shows." },
    unreachable: (name: string) => ({ what: `Couldn't reach ${name}`, why: "Your code is kept. Check it's on, then retry." }),
    refused: { what: "That code didn't work", why: "It may have expired. Get a new code on that computer." },
    identity: (name: string) => ({
      what: `This isn't the ${name} you paired with`,
      why: "Its identity changed, so this app won't connect until you pair again.",
    }),
    failed: (code: string) => ({ what: "Pairing didn't finish", why: `Cindro Core said: ${code}.` }),
  },
} as const;

/** The wake (BRIEF §6.1): only what Core reported at boot, in plain words. */
export const wake = {
  botsAwake: (n: number) => `${String(n)} ${n === 1 ? "bot" : "bots"} awake`,
  devicesOnline: (n: number) => `${String(n)} ${n === 1 ? "device" : "devices"} online`,
  needsYou: (n: number) => (n === 1 ? "1 thing needs you" : `${String(n)} things need you`),
  skipHint: "Press any key to skip",
} as const;

/** The bot's one-line activity (FEATURES P.activity-status-line). */
export const activity = {
  /** The status line above the composer (S07). */
  statusLine: (bot: string) => `What ${bot} is doing`,
  thinking: "Thinking",
  starting: "Starting",
  /** A working line with the time since the work started: "Reading CI logs · 0:12". */
  timed: (what: string, elapsed: string) => `${what} · ${elapsed}`,
  stillWorking: (elapsed: string) => `Still working · ${elapsed}`,
  /** What a screen reader hears for "Still working · m:ss" (no ticking seconds). */
  stillWorkingSpoken: "Still working",
  onCall: "On a call",
  ringing: "Phone ringing",
  done: "Done",
  stopped: "Stopped",
} as const;

/** The frame (PLAN F09, BRIEF §3): the bars, the ask bar, STOP, the Cindro face and the pill. */
export const shell = {
  modeMinutesLeft: (label: string, n: number) => `${label} · ${String(n)} min left`,
  modeUntil: (label: string, time: string) => `${label} · until ${time}`,
  modeChip: (text: string) => `Mode: ${text}`,
  modeEndNow: "End now",
  devices: "Devices",
  noDevices: "No other devices paired yet.",
  deviceDot: (name: string, online: boolean) => `${name} · ${online ? "online" : "offline"}`,
  latencyUnder1: "<1 ms",
  latencyMs: (n: number) => `${String(n)} ms`,
  mainNav: "Main",
  home: "Home",
  team: "Team",
  inbox: "Inbox",
  inboxNeedsYou: (n: number) => `Inbox, ${String(n)} needs you`,
  ask: "Ask",
  askPlaceholder: "Ask or tell Cindro anything",
  /** The top bar's ask on medium widths. */
  askShort: "Ask Cindro",
  stop: "STOP",
  cindro: "Cindro",
  close: "Close",
  connection: "Connection",
  connected: "Connected",
  connecting: "Connecting…",
  reconnecting: "Reconnecting…",
  reconnectingIn: (s: number) => `Reconnecting in ${String(s)} s`,
  /** The phone strip's shorter line. */
  reconnectingShort: (s: number) => `Reconnecting · ${String(s)} s`,
  waiting: (n: number) => ` · ${String(n)} waiting`,
  retryNow: "Retry now",
  keyRefused: "Key not accepted",
  repair: "Repair",
  blocked: "Blocked by Cindro Core",
  pairAgain: "Pair again",
  notConnected: "Not connected",
  connect: "Connect",
  stopped: "Stopped everything",
  stopFailed: "Couldn't stop. Try again.",
  side: { title: "Now", empty: "Live work and what each bot is doing show up here.", bots: "What each bot is doing" },
  working: (n: number) => (n === 1 ? "1 task running" : `${String(n)} tasks running`),
  /** S07: the Now pill's name (its text is the line) and the Now sheet. */
  now: (line: string) => `Now: ${line}`,
  nowSheet: "Now",
  sheetTiles: {
    you: { title: "You", hint: "Name, voice, theme, quiet hours" },
    connected: { title: "Connected", hint: "Accounts, tools, devices, phone" },
    safety: { title: "Safety", hint: "What bots can do alone, the vault, STOP" },
    about: { title: "About", hint: "Usage, updates, backups" },
  },
} as const;

/** How old a view restored from the saved cache is (PLAN F09). */
export const freshness = {
  justNow: "From just now",
  minutes: (n: number) => `From ${String(n)} min ago`,
  hours: (n: number) => `From ${String(n)} h ago`,
  days: (n: number) => (n === 1 ? "From 1 day ago" : `From ${String(n)} days ago`),
} as const;

/**
 * The places (PLAN F09): frames M1 fills in. A page claims nothing before Core has said it (X9),
 * and every empty state has one next step (DESIGN §0 rule 4).
 */
export const pages = {
  home: {
    title: "Today",
    lede: "What needs you, what's happening and what's next.",
    needsYou: { title: "Needs you", empty: "Nothing needs you right now." },
    happening: { title: "Happening now", empty: "No work running." },
    comingUp: { title: "Coming up", empty: "Routines, reminders and briefings show here." },
    /** Countdowns (S02). */
    soon: "in under a minute",
    inMin: (n: number) => `in ${String(n)} min`,
    inHours: (h: number, m: number) => (m > 0 ? `in ${String(h)} h ${String(m)} min` : `in ${String(h)} h`),
    setupLeft: (n: number) => `Finish setting up · ${String(n)} left`,
    open: "Open",
    approvalKind: "Needs your OK",
    questionKind: "Asks you",
    waitingFor: "Waiting for you",
    waiting: (n: number) => (n === 1 ? "1 thing needs you" : `${String(n)} things need you`),
  },
  team: {
    title: "Team",
    lede: "Your bots, what each one is doing, and their chats.",
    empty: { title: "Meet your team", body: "Ask Cindro to add a bot or change what one does." },
    pinned: "Pinned bots",
    chats: "Chats",
    subagents: "Subagents",
    /** The ✦ badge: subagents working under this bot. */
    helpers: (n: number) => `✦ ${String(n)}`,
    helpersLabel: (n: number) => `${String(n)} ${n === 1 ? "helper" : "helpers"} working`,
    open: (name: string) => `Open ${name}`,
    openDoing: (name: string, doing: string) => `Open ${name} · ${doing}`,
    pin: (name: string) => `Pin ${name}`,
    needsYou: "Needs you",
    idle: "Idle",
    hire: "Hire a bot",
    hireFailed: "Couldn't open Cindro's chat. Try again.",
    onlyExec: "Only your executive so far",
    onlyExecBody: "Hire a bot to take on a kind of work: research, email, coding, your phone.",
    pinsFailed: "Couldn't save your pins",
    tryAgain: "Try again",
    pinHint: "Pin a bot to keep its face up here.",
    noOne: "No bots yet.",
  },
  bot: { title: "Bot", lede: "This bot's chat, its work and its settings." },
  chat: {
    title: "Chat",
    lede: "A side chat with this bot.",
    log: (name: string) => `Chat with ${name}`,
    empty: (name: string) => `Nothing here yet. ${name} will show its work here.`,
    loadEarlier: "Load earlier",
    loadingEarlier: "Loading earlier…",
    stop: "Stop",
    stopped: "Stopped",
    stopFailed: "Couldn't stop it. Try again.",
    sendFailed: "Couldn't send that. It's waiting to go.",
    saveFailed: "Couldn't get that file.",
    cut: "Showing the first 12,000 characters. Copy gets all of it.",
    you: "You",
    detailed: "Detailed",
    replies: "Suggested replies",
    model: "Model",
    instead: (running: string, asked: string) => `Running ${running} instead of ${asked}`,
    thinking: (secs: number) => `Thinking… ${String(secs)}s`,
    thought: (secs: number) => `Thought for ${String(secs)}s`,
    tool: { ok: "Done", failed: "Failed", running: "Running" },
    usage: (input: number, output: number) => `${String(input)} in · ${String(output)} out`,
    caughtUp: (n: number) => `Caught up · ${String(n)} new`,
    save: "Save",
    card: "Card",
    diffLabel: (path: string, added: number, removed: number) => `${path}, ${String(added)} added, ${String(removed)} removed`,
    today: {
      title: "Today",
      needsYou: (n: number) => `${String(n)} needs you`,
      running: (n: number) => `${String(n)} ${n === 1 ? "task" : "tasks"} running`,
      next: (at: string) => `next routine at ${at}`,
      hide: "Hide today",
      show: "Show today",
    },
    size: { b: (n: number) => `${String(n)} B`, kb: (n: number) => `${String(n)} KB`, mb: (n: string) => `${n} MB` },
    composer: {
      label: (name: string) => `Message ${name}`,
      placeholder: (name: string) => `Message ${name}…`,
      send: "Send",
      queue: "Queue",
      attach: "Attach images",
      addImage: "Add an image",
      commands: "Commands",
      remove: (name: string) => `Remove ${name}`,
      tooMany: (n: number) => `Up to ${String(n)} images a message.`,
      imageFailed: (name: string) => `Couldn't read ${name}.`,
      blind: (name: string) => `${name}'s brain can't see images`,
      switchBrain: "Switch",
      modes: "Chat mode",
      chat: "Chat",
      plan: "Plan",
      coworker: "Co-worker",
      planEverywhere: "Plan mode is on for every chat in Settings",
      modeFailed: "Couldn't change the mode. Try again.",
      coworkerFailed: "Couldn't start a co-worker. Try again.",
      actionFailed: "Couldn't do that. Try again.",
    },
    bubble: {
      sending: "Sending…",
      queued: "Will send after this step",
      waiting: "Waiting to send · will send when cindro-core is back",
      failed: (why: string) => `Didn't send · ${why}`,
      retry: "Retry",
      delete: "Delete",
    },
    slash: {
      label: "Commands",
      commands: "Commands",
      skills: "Skills",
      agents: "Agents",
      bots: "Bots",
      brains: "Brains",
      useBrain: "Use this brain here",
      yes: "Approve the newest request, once",
      no: "Deny the newest request",
      none: (filter: string) => `Nothing starts with /${filter}. Keep typing to send it as a message.`,
      close: "Close",
    },
  },
  task: { title: "Task", lede: "Watch the work up close." },
  inbox: {
    title: "Inbox",
    segments: {
      "needs-you": "What is waiting for your OK or an answer.",
      updates: "What finished and what changed.",
      messages: "Messages, calls and what you captured.",
    },
    empty: {
      "needs-you": "Nothing needs you",
      updates: "Nothing new",
      messages: "No messages yet",
    },
  },
  setup: { title: "Set up Cindro", lede: "Let's get Cindro ready." },
  connect: { title: "Connect to Cindro Core", lede: "Pair this app with Cindro Core on your computer." },
  actions: {
    ask: "Ask Cindro",
    giveTask: "Give Cindro a task",
    openInbox: "Open Inbox",
    backToToday: "Back to Today",
  },
} as const;

/**
 * Contract A error codes in plain words (FEATURES X3, DESIGN §5): what happened, why, and the
 * one fix the user can take. `ErrorState` shows `what` / `why` / `fix`.
 */
export const errors = {
  forbidden: {
    what: "This app needs Cindro's admin key",
    why: "It is connected with a key that can't make this change.",
    fix: "Repair",
  },
  /** `forbidden` for a paired client device (F05): it has no admin key to repair. */
  forbidden_client: {
    what: "This device can't do that",
    why: "Only cindro-core itself or the admin app can make this change.",
    fix: "Go back",
  },
  bad_request: {
    what: "Cindro Core couldn't read that request",
    why: "This app sent something Cindro Core doesn't understand.",
    fix: "Go back",
  },
  /** ARCHITECTURE §11: a protocol mismatch means Core is older than this app. */
  unknown_method: {
    what: "This app is newer than your Cindro Core",
    why: "Cindro Core doesn't know this action yet.",
    fix: "Update Cindro Core",
  },
  not_found: {
    what: "That isn't there any more",
    why: "It was removed or renamed since this page loaded.",
    fix: "Go back",
  },
  unavailable: {
    what: "Cindro Core is restarting",
    why: "It can't take requests for a moment.",
    fix: "Retry",
  },
  no_session: {
    what: "That chat isn't open any more",
    why: "It was closed or removed.",
    fix: "Go back",
  },
  stale: {
    what: "Something changed meanwhile",
    why: "Another device changed it after this page loaded.",
    fix: "Refresh",
  },
  in_progress: {
    what: "Still working on it",
    why: "Cindro Core is still finishing the same request.",
    fix: "Retry",
  },
  proof_required: {
    what: "Confirm it's you first",
    why: "This change needs your fingerprint or PIN.",
    fix: "Confirm",
  },
  bad_proof: {
    what: "That confirmation didn't match",
    why: "It expired or came from another request.",
    fix: "Try again",
  },
  bad_pin: {
    what: "That PIN isn't right",
    why: "It doesn't match your recovery PIN.",
    fix: "Try again",
  },
  locked_out: {
    what: "Too many tries · wait a moment",
    why: "Cindro Core pauses tries after several wrong ones.",
    fix: "Retry",
  },
  independent_authorization_required: {
    what: "This needs a second way to confirm",
    why: "No phone or recovery PIN is set up to approve it.",
    fix: "Set a recovery PIN",
  },
  channel_not_allowed: {
    what: "This device can't do that",
    why: "This kind of device isn't allowed to approve it.",
    fix: "Open settings",
  },
  /** App-only (F05 TierGate): the phone's fingerprint prompt was declined or failed. */
  not_confirmed: {
    what: "You didn't confirm it",
    why: "This needs your fingerprint, and it wasn't given.",
    fix: "Try again",
  },
  /** App-only (F05 WsLink device mode): Cindro Core presented a key other than the paired one. */
  fp_mismatch: {
    what: "Cindro Core's key changed",
    why: "This isn't the Cindro Core this device paired with, so it won't connect.",
    fix: "Pair again",
  },
  /** App-only (F05): Cindro Core could not prove it holds its key. */
  bad_server_sig: {
    what: "Cindro Core couldn't prove who it is",
    why: "Its answer wasn't signed by the key this device paired with.",
    fix: "Pair again",
  },
  no_server_proof: {
    what: "Cindro Core didn't prove who it is",
    why: "It answered without the signed proof this device needs.",
    fix: "Pair again",
  },
  /** Contract C refusals: the device is no longer paired, or its key was not accepted. */
  not_paired: {
    what: "This device isn't paired any more",
    why: "It was removed from Cindro Core, or never finished pairing.",
    fix: "Pair again",
  },
  bad_signature: {
    what: "Cindro Core didn't accept this device",
    why: "This device's key didn't match the one it paired with.",
    fix: "Pair again",
  },
  emergency_stop: {
    what: "Everything is stopped",
    why: "STOP is on.",
    fix: "Resume",
  },
  timeout: {
    what: "Cindro Core didn't answer",
    why: "It took too long to reply.",
    fix: "Retry",
  },
  /** X9: no sample data; an unreachable Core says so, with an action. */
  offline: {
    what: "cindro-core isn't reachable",
    why: "This app isn't connected to it right now.",
    fix: "Retry",
  },
  offline_secure: {
    what: "Connect to Cindro Core first",
    why: "Secrets go straight to Cindro Core and are never kept on this device, so this can't wait to send.",
    fix: "Retry",
  },
  /** Core refused the key this app holds (close 1008 "unauthorized"). */
  no_token: {
    what: "Cindro Core didn't accept this app's key",
    why: "The key changed or belongs to another Cindro Core.",
    fix: "Repair",
  },
  /** No admin key on this computer for the app to read. */
  no_admin_key: {
    what: "Cindro's admin key isn't on this computer",
    why: "Cindro Core isn't set up here yet, or its key was removed.",
    fix: "Repair",
  },
  unknown: {
    what: "Something went wrong",
    why: "Cindro Core sent an error this app doesn't know.",
    fix: "Retry",
  },
} as const;

/** S06 cards: approvals, questions, receipts, the approval sheet and the fallback notice. */
export const cards = {
  approval: {
    wants: (bot: string) => `${bot} wants to`,
    why: "Why",
    risk: { low: "Low risk", medium: "Medium risk", high: "High risk" },
    ifApprove: "If you approve",
    standing: (bot: string) => `${bot} starts this on its own, each time it's due, until you pause it.`,
    proceeds: (bot: string) => `${bot} goes ahead with this.`,
    safer: (way: string) => `A safer way: ${way}`,
    details: "Technical details",
    tool: "Tool",
    target: "Target",
    rules: "Rules",
    scopes: "How long",
    scope: { once: "Once", task: "For this task", standing: "Always for this" },
    approve: "Approve",
    denyOpen: "Deny…",
    deny: "Deny",
    keep: "Keep it",
    note: (bot: string) => `Tell ${bot} what to change`,
    count: (n: number, max: number) => `${String(n)} / ${String(max)}`,
    phoneSigns: "Your phone will ask for your fingerprint",
    waitingPhone: "Waiting for your phone",
    ghost: "Getting the details…",
  },
  receipt: {
    approved: { once: "Approved once", task: "Approved for this task", standing: "Approved always for this" },
    denied: "Denied",
    elsewhere: "Answered on another device",
    withdrawn: "Withdrawn · your rules changed",
    cancelled: "Cancelled",
    expired: "Ran out of time",
    rules: "Allowed by your rules",
    answered: (answer: string) => `Answered · ${answer}`,
    answeredElsewhere: "Answered elsewhere",
  },
  sheet: {
    phone: "Confirm on your phone",
    phoneBody: "Open Cindro on your phone and approve with your fingerprint.",
    pin: "Use recovery PIN",
    pinBody: "No phone can approve this right now. Your recovery PIN works instead.",
    pinLabel: "Recovery PIN",
    wrongPin: "Wrong PIN",
    locked: (at: string) => `Locked until ${at}`,
    setPin: "Set a recovery PIN",
    setPinBody: "No phone can approve yet. A recovery PIN lets you approve from here. Use 6 to 12 digits.",
    newPin: "New recovery PIN",
    again: "The same PIN again",
    mismatch: "The PINs don't match",
    saveApprove: "Save and approve",
    expires: (left: string) => `Runs out in ${left}`,
    close: "Close",
  },
  question: {
    asks: (bot: string) => `${bot} asks`,
    fromTask: (bot: string, title: string) => `From ${bot}'s task: ${title}`,
    answer: "Your answer",
    send: "Send answer",
  },
  notice: {
    unknown: (bot: string) => `${bot} sent something this app can't show yet`,
  },
  /** S07: a task a bot started (`start_job`), from the ghost to its end. */
  job: {
    task: "Task",
    starting: "Starting",
    didntStart: "Didn't start",
    state: { queued: "Waiting", running: "Working", needs_input: "Needs you", done: "Done", failed: "Failed", cancelled: "Stopped" },
    stop: "Stop",
    stopped: "The task was stopped.",
    stopFailed: "Couldn't stop that task. Try again.",
    steps: "Steps",
    noSteps: "No steps yet.",
    live: "Live",
    laptopOffline: "Laptop offline",
    onDevice: (agent: string, device: string) => (device ? `${agent} on ${device}` : agent),
    tail: "Latest output",
    allow: "Allow",
    deny: "Deny",
    answerFailed: "Couldn't send that answer. Try again.",
  },
  failed: "Couldn't send that. Try again.",
} as const;

/** S08: a bot's panel (DESIGN §6.6): its head, Activity, Tasks and Library. */
export const panel = {
  label: (bot: string) => `${bot}'s panel`,
  open: (bot: string) => `Open ${bot}'s panel`,
  taller: "Make taller",
  shorter: "Make shorter",
  team: "Your team",
  pin: "Pin",
  pinFailed: "Couldn't pin that. Try again.",
  tabs: { activity: "Activity", tasks: "Tasks", library: "Library" },
  activity: {
    suggestions: "Suggestions",
    hide: (text: string) => `Hide: ${text}`,
    hideFailed: "Couldn't hide that suggestion. It's back.",
    computer: (bot: string) => `${bot}'s computer`,
    computerState: { asleep: "Asleep", awake: "Awake", working: "Working" },
    computerHint: { asleep: "It wakes when there's work for it.", awake: "Ready to work.", working: "Working on it now." },
    now: "Now",
    idle: (bot: string) => `${bot} is free.`,
    brain: (model: string) => `Thinks with ${model}`,
    coding: "Coding on your laptop",
    codingCount: (running: number, all: number) => `${String(running)}/${String(all)} running`,
    history: (bot: string) => `What ${bot} did`,
    historyEmpty: (bot: string) => `${bot} hasn't done anything yet`,
    historyAction: "Give it a task",
    cancel: (label: string) => `Cancel: ${label}`,
    cancelFailed: "Couldn't cancel that. Try again.",
    status: {
      requested: "Asked",
      checking: "Checking",
      awaiting_approval: "Waiting for your OK",
      queued: "Queued",
      authorized: "OK'd",
      executing: "Working on it",
      completed: "Done",
      denied: "Not allowed",
      expired: "Timed out",
      canceled: "Cancelled",
      failed: "Failed",
      uncertain: "Not sure it finished",
    } as Record<string, string>,
  },
  tasks: {
    give: (bot: string) => `Give ${bot} a task`,
    placeholder: "What should it do?",
    now: "Start now",
    later: "Later",
    when: { hour: "In an hour", evening: "This evening", morning: "Tomorrow morning" },
    list: (bot: string) => `${bot}'s tasks`,
    empty: (bot: string) => `${bot} has no tasks`,
    emptyBody: "Give it one above, now or for later.",
    emptyAction: "Write a task",
    state: { pending: "Waiting", running: "Working", waiting: "Waiting", held: "On hold", done: "Done", failed: "Failed", cancelled: "Stopped" } as Record<string, string>,
    starts: (time: string) => `Starts ${time}`,
    cancel: (title: string) => `Cancel: ${title}`,
    failed: "Couldn't give it that task. Try again.",
    cancelFailed: "Couldn't cancel that task. Try again.",
    holds: "On hold",
    holdUntil: (time: string) => `until ${time}`,
  },
  library: {
    search: (bot: string) => `Search ${bot}'s library`,
    noMatch: (q: string) => `Nothing matches “${q}”`,
    clear: "Clear search",
    files: "Files",
    memory: "Memory",
    skills: "Skills",
    notes: "Notes",
    filesEmpty: "No files yet",
    upload: "Upload a file",
    folder: "Folder",
    openFolder: (name: string) => `Open folder ${name}`,
    download: (name: string) => `Download ${name}`,
    more: "Show more",
    tooBig: (limit: string) => `That file is too big. Files can be up to ${limit}.`,
    uploadFailed: "Couldn't upload that file. Try again.",
    exists: "A file with that name is already there. Rename it and try again.",
    changed: "The file changed on the way, so it wasn't saved. Try again.",
    downloadFailed: "Couldn't download that file. Try again.",
    noFolder: (bot: string) => `${bot} has no folder yet`,
    memoryEmpty: (bot: string) => `${bot} hasn't remembered anything yet`,
    memoryAction: (bot: string) => `Tell ${bot} something`,
    remember: "Remember that ",
    skillsEmpty: "No skills yet",
    skillsAction: "Ask Cindro for one",
    skillsAsk: "Make a skill that ",
    notesEmpty: "No notes yet",
    addNote: "Add a note",
    title: "Title",
    note: "Note",
    save: "Save",
    cancel: "Cancel",
    edit: (title: string) => `Edit ${title}`,
    remove: (title: string) => `Remove ${title}`,
    removed: (title: string) => `Removed “${title}”`,
    undo: "Undo",
    noteFailed: "Couldn't save that note. Try again.",
    removeFailed: "Couldn't remove that note. It's back.",
  },
} as const;

/** The Inbox (S09, DESIGN §6.8): three segments, each with its filters; rows act in place. */
export const inbox = {
  nav: "Inbox",
  segment: { "needs-you": "Needs you", updates: "Updates", messages: "Messages & calls" },
  filter: "Filter",
  all: "All",
  filters: {
    briefs: "Briefs",
    alerts: "Alerts",
    reviews: "Reviews",
    messages: "Messages",
    calls: "Calls",
    captures: "Captures",
  },
  waitsOnYou: "Waits on you",
  isNew: "New",
  approval: "Needs your OK",
  question: "Question",
  brief: "Brief",
  alert: "Alert",
  reminder: "Reminder",
  update: "Update",
  call: "Call",
  message: "Message",
  source: (who: string, what: string) => `${who} · ${what}`,
  review: { memory: "Wants to remember", skill: "Wants to learn a skill", calendar: "Wants to add to your calendar", other: "Wants your OK" },
  approve: "Approve",
  reject: "Reject",
  chips: { later: "Later", done: "Done", not_important: "Not important", important_sender: "Always tell me", mute_sender: "Mute sender" },
  alwaysTell: (who: string) => `I'll always tell you about ${who}.`,
  muted: (who: string) => `Muted ${who}.`,
  later: "I'll bring it back later.",
  failed: "That didn't go through. Try again.",
  handled: "See what was handled",
  thread: (bot: string) => `Thread with ${bot}`,
  reply: (bot: string) => `Reply to ${bot}`,
  send: "Send",
  you: "You",
  closeThread: "Close",
  callsEmpty: "No calls yet",
  callsSetupBody: "Bots can call and answer for you once phone calls are set up.",
  callsSetup: "Set up phone calls",
  transcript: "Transcript",
  noTranscript: "No transcript for this call.",
  minutes: (s: number) => (s < 60 ? `${String(s)} s` : `${String(Math.round(s / 60))} min`),
  captures: "Captures",
  capture: "Capture",
  addCapture: "Add a capture",
  dropHint: "Drop a file here, or add one, and send it to a bot.",
  sendTo: (bot: string) => `Send to ${bot}`,
  sendToMenu: "Send to…",
  sendAgain: "Send again",
  archive: "Archive",
  sent: "Sent",
  sending: "Waiting",
  capturedText: (name: string) => `Here's something I saved: ${name}`,
  tooBig: "That file is too big to send from here.",
  capturesEmpty: "Nothing captured yet",
  ago: (mins: number) => (mins < 1 ? "now" : mins < 60 ? `${String(mins)} min` : mins < 1440 ? `${String(Math.floor(mins / 60))} h` : `${String(Math.floor(mins / 1440))} d`),
} as const;

/** The Ask dialog's results (S10, DESIGN §6.9). */
const listOf = (words: readonly string[], join: string) =>
  words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} ${join} ${words.at(-1) ?? ""}`;
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** What Ask looks in, in the order the coverage line names them. */
export const ASK_SOURCES = ["chats", "memories", "bots", "skills", "tasks", "notes", "commands", "places"] as const;
export type AskSource = (typeof ASK_SOURCES)[number];
/** How a source fared: searched, still coming, failed, waiting for two letters, or offline. */
export type AskCoverage = Partial<Record<AskSource, "searched" | "pending" | "failed" | "short" | "offline">>;

/** One key in the `?` table: its keycaps, pressed together, or one after the other with `then`. */
export interface AskKey {
  caps: readonly string[];
  then?: boolean;
  does: string;
  /** Needs Ctrl, so it isn't shown on a phone. */
  ctrl?: boolean;
}

export const ask = {
  results: "Results",
  groups: {
    recent: "Recent",
    goTo: "Go to",
    chats: "Chats",
    bots: "Bots",
    memories: "Memories",
    skills: "Skills",
    tasks: "Tasks",
    notes: "Notes",
    pages: "Pages",
    commands: "Commands",
    settings: "Settings",
  },
  askCindro: "Ask Cindro",
  /** The words Ask Cindro will send, quoted. */
  quoted: (words: string) => `“${words}”`,
  notReady: "Cindro's chat isn't ready yet. Your words are still here.",
  places: {
    home: "Home",
    team: "Team",
    inbox: "Inbox",
    needsYou: "Needs you",
    updates: "Updates",
    messages: "Messages, calls and captures",
  },
  showPage: (title: string) => `Show me the ${title} page`,
  /** Which sources this search covered, honestly (the `search.*` Core gap). */
  coverage: (c: AskCoverage) => {
    const of = (state: string) => ASK_SOURCES.filter((k) => c[k] === state);
    const searched = of("searched");
    const pending = of("pending");
    const short = of("short");
    const offline = of("offline");
    const failed = of("failed");
    return [
      searched.length > 0 ? `Searched ${listOf(searched, "and")}.` : "",
      pending.length > 0 ? `Still looking in ${listOf(pending, "and")}…` : "",
      short.length > 0 ? `${capital(listOf(short, "and"))} weren't searched: type two letters.` : "",
      offline.length > 0 ? `Offline: ${listOf(offline, "and")} weren't searched.` : "",
      failed.length > 0 ? `Couldn't search ${listOf(failed, "or")}.` : "",
      "Inbox and files aren't searchable yet.",
    ]
      .filter(Boolean)
      .join(" ");
  },
  hint: "Arrow keys to move, Enter to open, ? for keys",
  /** Shown on the active row: Enter opens it. */
  enterKey: "↵",
  keysTitle: "Keys",
  then: "then",
  /** DESIGN §3.5, only the keys the app has. The rest have owners in PLAN (S10 Outcome). */
  keys: [
    {
      title: "Anywhere",
      keys: [
        { caps: ["Ctrl", "K"], does: "Opens Ask", ctrl: true },
        { caps: ["G", "H"], then: true, does: "Home (not while typing)" },
        { caps: ["G", "T"], then: true, does: "Team" },
        { caps: ["G", "I"], then: true, does: "Inbox" },
        { caps: ["Esc"], does: "Closes the top layer. Never stops a turn." },
      ],
    },
    {
      title: "In a chat",
      keys: [
        { caps: ["/"], does: "The slash menu, in a message" },
        { caps: ["Tab"], does: "Opens a suggested card" },
        { caps: ["Ctrl", "."], does: "Stops the current reply", ctrl: true },
      ],
    },
    {
      title: "In Ask",
      keys: [
        { caps: ["↑", "↓"], does: "Moves between rows" },
        { caps: ["↵"], does: "Opens the row" },
        { caps: ["?"], does: "These keys" },
      ],
    },
  ] as readonly { title: string; keys: readonly AskKey[] }[],
} as const;
