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
  /** The status line's Stop: the whole chat's work (`session.cancel`). */
  stopTasks: (bot: string) => `Stop ${bot}'s tasks`,
  stop: "Stop",
  stopping: "Stopping…",
  /** A tap on the line goes to the task's card. */
  showTask: "Show the task",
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
  side: { title: "Now", empty: "Live work and what each bot is doing show up here.", bots: "What each bot is doing", other: "Other work", tasks: (bot: string) => `${bot}'s other tasks`, show: "Show the side column" },
  /** A bot Core has no name for (never its id). */
  aBot: "A bot",
  working: (n: number) => (n === 1 ? "1 task running" : `${String(n)} tasks running`),
  /** S07: the Now pill's name (its text is the line) and the Now sheet. */
  now: (line: string) => `Now: ${line}`,
  /** The pill away from the bot's page: whose line it is. */
  nowOne: (bot: string, line: string) => `${bot} · ${line}`,
  /** The pill when a bot needs you: who, and what (DESIGN 10.4). */
  nowNeeds: (bot: string, line: string) => `${bot} needs you: ${line}`,
  /** Several bots busy and no more than one task: how many bots. */
  botsWorking: (n: number) => `${String(n)} bots working`,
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
      messages: "Messages from your bots.",
    },
    empty: {
      "needs-you": "Nothing needs you",
      updates: "Nothing new",
      messages: "No messages yet",
    },
    /** Things wait but this frame can't list them yet: Cindro can walk the user through them. */
    waitingBody: "Ask Cindro to go through them with you.",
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
    noStepsEnded: "No steps.",
    /** The page that flips as a job moves on (Core counts steps; it has no total). */
    stepN: (n: number) => `Step ${String(n)}`,
    /** The receipt a finished card collapses into; a tap shows it all again. */
    showAll: "Show what came of it",
    live: "Live",
    laptopOffline: "Laptop offline",
    onDevice: (agent: string, device: string) => (device ? `${agent} on ${device}` : agent),
    tail: "Latest output",
    allow: "Allow",
    deny: "Deny",
    answerFailed: "Couldn't send that answer. Try again.",
    /** The status line while a permission waits on a card in this chat. */
    waitingOnCard: "Waiting for your OK above",
    /** A live job with no status of its own: how long it has run (the chip already says Working). */
    runningFor: (elapsed: string) => `Running for ${elapsed}`,
    stopping: "Stopping…",
    allowing: "Allowing…",
    denying: "Denying…",
    /** Didn't start or failed: ask the bot to start it again, in this chat. */
    tryAgain: "Try again",
    retryMessage: (title: string) => (title ? `Try starting "${title}" again` : "Try starting that task again"),
    retried: "Asked again",
    openConnected: "Open Connected",
    /** Core's known reasons, in plain words (its own text is written for the bot, and shows in Detailed). */
    noLaptop: "No laptop with coding agents is online.",
    /** The coding card's head: agent · repo · laptop · no window · mode. */
    noWindow: "no window",
    mode: { plan: "Plans only", ask: "Asks first", edit: "Edits files", full: "Full access" },
  },
  failed: "Couldn't send that. Try again.",
} as const;
