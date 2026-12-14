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
  /** BRIEF §4: a security change on a computer waits for the phone (or the recovery PIN). */
  waitingForPhone: "Waiting for your phone",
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
  /** The key that opens an intent chip from the composer. */
  intentKey: "Tab",
} as const;

/** Connect (S01): pairing this app with Cindro Core. Every problem names its fix. */
export const connect = {
  looking: "Looking for Cindro Core…",
  finding: "Looking on your tailnet…",
  pairing: (name: string) => `Pairing with ${name}…`,
  where: "Where does Cindro Core run?",
  here: { title: "On this PC", hint: "Cindro Core runs on this computer." },
  remote: { title: "Another computer", hint: "Pair with Cindro Core over Tailscale." },
  found: "Pick your Cindro Core",
  unreachable: "Not answering",
  offlineChip: "Offline",
  addressTitle: "Type its address",
  address: "Address",
  addressPlaceholder: "cindro-core:8796",
  addressHint: "Its Tailscale name or IP. The port is 8796 unless you changed it.",
  next: "Next",
  back: "Back",
  codeTitle: (name: string) => `Pair with ${name}`,
  codeHint: "On that computer, open Cindro and choose Add a device. Type the 6-digit code it shows.",
  code: "Pairing code",
  pair: "Pair",
  lendTitle: "What can bots use on this computer?",
  lendHint: "You can change this any time in the Cindro sheet, under Connected.",
  lend: {
    files: { label: "Files", will: "This will: let bots read and write the files you share from this computer." },
    desktop: { label: "An isolated desktop", will: "This will: give bots a separate desktop here, never your own screen." },
    claude: { label: "Claude Code", will: "This will: let bots run coding tasks with Claude Code on this computer." },
  },
  real: "Your real screen",
  realAsk: "Ask me first",
  realNever: "Never",
  realWill: { ask: "This will: ask you every time before a bot uses your real screen.", never: "This will: never let a bot use your real screen." },
  save: "Save",
  saveFailedWhat: "Not saved",
  saveFailed: "Your choices weren't saved. Check the connection, then save again.",
  notes: {
    tailscale: "This version can't open Tailscale yet. Open or install it yourself, then choose Retry.",
    install: "This version can't set Cindro Core up here yet. Install Cindro Core on this PC, then choose Retry.",
  },
  actions: {
    retry: "Retry",
    open_tailscale: "Open Tailscale",
    get_tailscale: "Get Tailscale",
    type_address: "Type the address",
    pair_again: "Pair again",
    use_local: "Use this PC",
    another: "Another computer",
    set_up_here: "Set up this PC",
  },
  errors: {
    none: { what: "No Cindro Core on your tailnet", why: "Check that cindro-core is on and signed in to the same Tailscale." },
    tailscale_missing: { what: "Tailscale isn't installed", why: "This app finds Cindro Core over Tailscale. Install it, sign in, then retry." },
    tailscale_signed_out: { what: "Tailscale is signed out", why: "Sign in to Tailscale, then retry." },
    no_local: { what: "No Cindro Core on this PC", why: "It isn't running here, or isn't installed yet. Start it and retry, or pair with another computer." },
    key_refused: { what: "Cindro Core didn't accept this app", why: "Its key on this PC changed or can't be read. Restart Cindro Core, then retry." },
    bad_address: { what: "That address doesn't look right", why: "Type a name or IP, like" },
    bad_code: { what: "The code is 6 digits", why: "Type the 6 digits Cindro Core shows." },
    unreachable: (name: string) => ({ what: `Couldn't reach ${name}`, why: "Your code is kept. Check it's on, then retry." }),
    refused: (name: string) => ({ what: "That code didn't work", why: `It may have expired. Get a new code on ${name} and type it here.` }),
    identity: (name: string) => ({
      what: `This isn't the ${name} you paired with`,
      why: "Its identity changed, so this app won't connect until you pair again.",
    }),
    local: {
      what: "This app couldn't pair",
      unsupported: "Pairing needs the Cindro app for Windows, Linux or Android.",
      keychain: "It couldn't reach this computer's key store. Unlock it, then retry.",
      other: "Something went wrong on this computer. Try again.",
    },
    failed: { what: "Pairing didn't finish", why: "Cindro Core didn't take this pairing. Try again with a new code." },
  },
} as const;

/** The wake (BRIEF §6.1): only what Core reported at boot, in plain words. */
export const wake = {
  botsAwake: (n: number) => `${String(n)} ${n === 1 ? "bot" : "bots"} awake`,
  devicesOnline: (n: number) => `${String(n)} ${n === 1 ? "device" : "devices"} online`,
  needsYou: (n: number) => (n === 1 ? "1 thing needs you" : `${String(n)} things need you`),
  skipHint: "Press any key to skip",
  skipHintTouch: "Tap to skip",
  noCore: "No Cindro Core on this computer yet",
  label: "Cindro is waking up",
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
  /** The chip's short form (medium widths, the phone strip). */
  modeMinutesShort: (label: string, n: number) => `${label} · ${String(n)}m`,
  modeUntilShort: (label: string, time: string) => `${label} · ${time}`,
  modeChip: (text: string) => `Mode: ${text}`,
  /** The popover's first line. */
  modeUntilTitle: (label: string, time: string) => `${label} until ${time}`,
  /** A mode a rule or a signal turned on, with no reason given: it isn't yours to end. */
  modeAuto: "Cindro Core turned this on. It ends by itself.",
  modeEndNow: "End now",
  modeEnded: (label: string) => `${label} ended`,
  undo: "Undo",
  devices: "Devices",
  noDevices: "No other devices paired yet.",
  devicesOpen: (online: number, total: number) => `Devices: ${String(online)} of ${String(total)} online`,
  deviceDot: (name: string, online: boolean) => `${name} · ${online ? "online" : "offline"}`,
  /** Before the paired Core's name in the pill, for screen readers. */
  connectedTo: "Connected to ",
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
  /** The activity rail (S02): live work, what's next and the devices; on Home, the team and the devices. S07: each bot's line and its tasks, the folded column. */
  side: { title: "Now", team: "Team", pairPhone: "Pair your phone", bots: "What each bot is doing", other: "Other work", tasks: (bot: string) => `${bot}'s other tasks`, show: "Show the side column" },
  /** A bot Core has no name for (never its id). */
  aBot: "A bot",
  working: (n: number) => (n === 1 ? "1 task running" : `${String(n)} tasks running`),
  /** Nothing runs, but bots wait on you (S09 m14). */
  waitingOnYou: (n: number) => `${String(n)} waiting on you`,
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
  justNow: "Updated just now",
  minutes: (n: number) => `Updated ${String(n)} min ago`,
  hours: (n: number) => `Updated ${String(n)} h ago`,
  days: (n: number) => (n === 1 ? "Updated 1 day ago" : `Updated ${String(n)} days ago`),
  /** Offline over a view loaded before (Ready `kept`): what it is and how old. */
  offline: (age: string) => `Offline · ${age}`,
} as const;

/** A count in a few characters: 912, 18.2k, 1.3M. */
const short = (n: number): string => {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${String(Math.round(n / 100) / 10)}k`;
  return `${String(Math.round(n / 100_000) / 10)}M`;
};

/**
 * The places (PLAN F09): frames M1 fills in. A page claims nothing before Core has said it (X9),
 * and every empty state has one next step (DESIGN §0 rule 4).
 */
export const pages = {
  home: {
    title: "Today",
    lede: "What needs you, what's happening and what's next.",
    needsYou: {
      title: "Needs you",
      empty: "Nothing needs you right now.",
      handled: "See what was handled",
      /** A resolved ask, a moment before it goes (MOTION §3.8). */
      handledNow: "Handled",
      /** Offline: what was waiting when Core went away (UI 14). */
      wereWaiting: (n: number) =>
        n === 1 ? "1 thing was waiting when cindro-core went away" : `${String(n)} things were waiting when cindro-core went away`,
    },
    happening: { title: "Happening now", empty: "No work running." },
    comingUp: {
      title: "Coming up",
      empty: "Routines, reminders and briefings show here.",
      failed: "Couldn't read what's coming up",
      failedWhy: "cindro-core didn't answer the question.",
      setUp: "Set up a routine",
      /** What the Ask layer opens with for "Set up a routine". */
      setUpDraft: "Every weekday at 7:30, brief me on my day",
    },
    briefing: { title: "Briefing", open: "Open" },
    /** The header (plan 4, UI 21). */
    morning: "Good morning",
    afternoon: "Good afternoon",
    evening: "Good evening",
    openBot: (name: string) => `Open ${name}`,
    running: (n: number) => (n === 1 ? "1 task running" : `${String(n)} tasks running`),
    next: (name: string, when: string) => `Next: ${name} ${when}`,
    allQuiet: "All quiet. Nothing needs you.",
    /** A Needs you row's second line: who asks, how long ago, when it runs out. */
    justNow: "just now",
    minAgo: (n: number) => `${String(n)} min ago`,
    hoursAgo: (n: number) => `${String(n)} h ago`,
    daysAgo: (n: number) => (n === 1 ? "1 day ago" : `${String(n)} days ago`),
    expiresIn: (when: string) => `expires ${when}`,
    forTime: (mins: number) => (mins < 60 ? `for ${String(mins)} min` : `for ${String(Math.floor(mins / 60))} h ${String(mins % 60)} min`),
    problemKind: "Needs fixing",
    reviewKind: "For your review",
    fix: "Fix",
    review: "Review",
    signIn: (name: string) => `Your ${name} sign-in needs fixing`,
    remember: (text: string) => `Remember \u201c${text}\u201d?`,
    addSkill: (name: string) => `Add the skill \u201c${name}\u201d?`,
    addEvent: (name: string) => `Add \u201c${name}\u201d to your calendar?`,
    suggestion: "A suggestion waits for your review",
    /** Coming up kinds: Core's briefing, recap and prep rows; everything else is a routine. */
    kinds: { briefing: "Briefing", recap: "Recap", prep: "Prep", routine: "Routine" },
    /** Countdowns (S02). */
    soon: "in under a minute",
    inMin: (n: number) => `in ${String(n)} min`,
    inHours: (h: number, m: number) => (m > 0 ? `in ${String(h)} h ${String(m)} min` : `in ${String(h)} h`),
    setupLeft: (n: number) => `Finish setting up · ${String(n)} left`,
    open: "Open",
    approvalKind: "Needs your OK",
    questionKind: "Asks you",
    waitingFor: "Waiting for you",
    /** Sign-in names (auth.health keys) in plain words. */
    signIns: { codex: "ChatGPT", claude: "Claude", server_claude: "Claude", gemini: "Gemini" } as Record<string, string>,
    waiting: (n: number) => (n === 1 ? "1 thing needs you" : `${String(n)} things need you`),
  },
  team: {
    title: "Team",
    lede: "Your bots, what each one is doing, and their chats.",
    pinned: "Pinned bots",
    chats: "Chats",
    subagents: "Helpers",
    /** Subagents whose bot this app doesn't know (their own group, after the bots). */
    otherHelpers: "Other helpers",
    /** The ✦ badge's number (the sparkle is drawn, not typed). */
    helpers: (n: number) => String(n),
    helpersLabel: (n: number) => `${String(n)} ${n === 1 ? "helper" : "helpers"} working`,
    open: (name: string) => `Open ${name}`,
    /** A row's link: the name, its line, its helpers and whether it needs you, in that order. */
    rowLabel: (parts: readonly string[]) => parts.filter((p) => p !== "").join(", "),
    pin: (name: string) => `Pin ${name}`,
    pinFull: "You can pin up to 24 bots.",
    moveKeys: "Alt+ArrowLeft Alt+ArrowRight",
    moved: (name: string, at: number, of: number) => `${name} moved to ${String(at)} of ${String(of)}`,
    needsYou: "Needs you",
    hire: "Hire a bot",
    hireHint: "Cindro will suggest one",
    hireFailed: (exec: string) => `Couldn't open ${exec}'s chat. Press Hire a bot to try again.`,
    onlyExec: "Only your executive so far",
    onlyExecBody: "Hire a bot to take on a kind of work: research, email, coding, your phone.",
    pinsFailed: "Couldn't save your pins",
    /** The plain reason after it, from Core's error. */
    because: (why: string) => ` · ${why}`,
    loadFailed: "Couldn't load your team",
    loadFailedWhy: "Cindro Core didn't answer with your bots.",
    pinsLoadFailed: "Couldn't load your pins",
    tryAgain: "Try again",
    pinHint: "Pin a bot to keep its face up here.",
    noOne: "No bots yet.",
    /** A row's time, short. */
    ago: {
      now: "now",
      minutes: (n: number) => `${String(n)} min`,
      hours: (n: number) => `${String(n)} h`,
      days: (n: number) => `${String(n)} d`,
    },
  },
  chat: {
    title: "Chat",
    /** The header's line on a side chat (`/s/$sessionId`) while the bot is quiet. */
    lede: "A side chat with this bot.",
    /** The header while the bot waits on an approval or question (the card says what for). */
    waitingOk: "Waiting for your OK",
    log: (name: string) => `Chat with ${name}`,
    empty: {
      title: "Nothing here yet",
      body: (name: string) => `${name} will show its work here.`,
    },
    /** Offline with no page of this chat on hand: Core hasn't said what's in it. */
    offline: {
      title: "Can't load this chat",
      body: "Cindro Core isn't reachable. The chat shows once it's back.",
    },
    standingFailed: {
      title: "Couldn't open this chat",
      body: "Cindro Core didn't give this bot's chat.",
    },
    loadEarlier: "Load earlier",
    loadingEarlier: "Loading earlier…",
    stop: "Stop",
    /** The chat's Stop, named apart from the top bar's STOP (which stops everything). */
    stopReply: "Stop this reply",
    stopping: "Stopping…",
    stopped: "Stopped",
    stoppedHere: "Stopped here",
    stopFailed: "Couldn't stop it.",
    sendFailed: "Couldn't send that.",
    saveFailed: "Couldn't get that file.",
    tryAgain: "Try again",
    sending: "Sending…",
    imageLoading: "Image loading",
    cut: "Showing the first 12,000 characters. Copy gets all of it.",
    you: "You",
    simple: "Simple",
    detailed: "Detailed",
    detail: "Detail level",
    replies: "Suggested replies",
    model: "Model",
    instead: (running: string, asked: string) => `Running ${running} instead of ${asked}`,
    /** The chip's tap: why it isn't the model asked for (Core sends no reason yet). */
    insteadWhy: (running: string, asked: string) => `Running ${running} instead of ${asked}. Cindro Core doesn't say why yet.`,
    thinking: (secs: number) => `Thinking… ${String(secs)}s`,
    thought: (secs: number) => `Thought for ${String(secs)}s`,
    tool: { ok: "Done", failed: "Failed", running: "Running", args: "Args", output: "Output" },
    usage: (input: number, output: number) => `${short(input)} in · ${short(output)} out`,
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
      planEverywhere: "Plan mode is on for every chat",
      planParent: "Plan mode comes from the chat that started this one",
      openSafety: "Open Safety",
      switchBusy: "Switch the brain after this step, or stop it first.",
      modeFailed: "Couldn't change the mode. Try again.",
      coworkerFailed: "Couldn't start a co-worker. Try again.",
      actionFailed: "Couldn't do that. Try again.",
      adding: "Adding image…",
      needsCore: (cmd: string) => `Connect to cindro-core to run ${cmd}.`,
      agentTask: (cmd: string) => `Say what ${cmd} should do after its name.`,
    },
    bubble: {
      sending: "Sending…",
      sent: "Sent",
      queued: "Will send after this step",
      waiting: "Waiting to send · will send when cindro-core is back",
      failed: (why: string) => `Didn't send · ${why}`,
      stopped: "Not sent · you stopped this turn",
      onlyOne: "Only one message can wait while a turn runs. Retry after it.",
      retry: "Retry",
      delete: "Delete",
      hide: "Hide",
      image: "Image",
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
      now: "Now",
      seesImages: "Sees images",
      noImages: "No images",
      none: (filter: string) => `No command matches /${filter}. Press Enter to send it as a message.`,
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
    /** The card's header: Core's question is a whole sentence, so "wants to" would not read. */
    needsOk: "needs your OK",
    why: "Why",
    risk: { low: "Low risk", medium: "Medium risk", high: "High risk" },
    ifApprove: "If you approve",
    standing: (bot: string) => `${bot} starts this on its own, each time it's due, until you pause it.`,
    safer: (way: string) => `A safer way: ${way}`,
    details: "Technical details",
    tool: "Tool",
    target: "Target",
    rules: "Rules",
    scopes: "How long",
    scope: { once: "Once", task: "For this task", standing: "Always for this" },
    approve: "Approve",
    sending: "Sending…",
    sent: "Sent",
    approveOnce: "Approve once",
    overBy: (n: number) => `${String(n)} over the limit`,
    denyOpen: "Deny…",
    deny: "Deny",
    keep: "Keep it",
    note: (bot: string) => `Tell ${bot} what to change`,
    count: (n: number, max: number) => `${String(n)} / ${String(max)}`,
    phoneSigns: "Your phone will ask for your fingerprint",
    waitingPhone: "Waiting for your phone",
    ghost: "Checking if this needs your OK…",
  },
  every: {
    day: "every day",
    days: (n: number) => `every ${String(n)} days`,
    hour: "every hour",
    hours: (n: number) => `every ${String(n)} hours`,
    minutes: (n: number) => `every ${String(n)} minutes`,
  },
  /** Why an answer didn't go, and its one fix (FEATURES X3). */
  refused: {
    onlyOnce: "This one can only be approved once.",
    notOffered: "That choice isn't offered for this request.",
    stopped: "Cindro is stopped. Resume it, then approve again.",
    changed: "The request changed since it was asked.",
    gone: "This request is no longer waiting.",
    notSaved: "Cindro Core couldn't save your answer.",
    noApprover: "No phone or recovery PIN can approve on this computer yet. Pair your phone to approve from it.",
    pinWaits: "Saving a new PIN needs your OK first. Approve that request, then come back to this one.",
    pinExists: "You already have a recovery PIN. Use it here.",
    failed: "Couldn't send that.",
    retry: "Try again",
    refresh: "Check again",
    pair: "Pair a phone",
  },
  gone: "That request is no longer waiting",
  /** `/y` or `/n` in a chat with no live approval. */
  nothingWaiting: "Nothing is waiting for your OK here",
  newCard: "Needs your OK ↓",
  history: {
    asked: (bot: string) => `${bot} asked for your OK`,
    question: (bot: string) => `${bot} asked you something`,
  },
  receipt: {
    approved: { once: "Approved once", task: "Approved for this task", standing: "Approved always for this" },
    denied: "Denied",
    elsewhere: "Answered on another device",
    onPhone: "on your phone",
    stoppedBy: "Denied by STOP",
    notApplied: "Approved, but it didn't apply",
    applyFix: (bot: string) => `Ask ${bot} to try it again.`,
    answeredPlain: "Answered",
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
    expires: (min: number) => `Runs out in ${String(min)} min`,
    expiresBeforeLock: (at: string) => `It runs out at ${at}, before the lock ends.`,
    deny: "Deny",
    close: "Close",
  },
  question: {
    asks: (bot: string) => `${bot} asks`,
    fromTask: (bot: string, title: string) => `From ${bot}'s task: ${title}`,
    answer: "Your answer",
    send: "Send",
    ghost: "Getting the question ready…",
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

/** S08: a bot's panel (DESIGN §6.6): its head, Activity, Tasks and Library. */
const KiB = 1024;
/** A file's size in a few words (binary units, said the usual way). */
const fileSize = (n: number) =>
  n < KiB ? `${String(n)} B` : n < KiB * KiB ? `${String(Math.round(n / KiB))} KB` : `${String(Math.round(n / KiB / KiB))} MB`;

export const panel = {
  label: (bot: string) => `${bot}'s panel`,
  open: (bot: string) => `Open ${bot}'s panel`,
  taller: "Make taller",
  shorter: "Make shorter",
  team: "Your team",
  pin: "Pin",
  unpin: "Unpin",
  pinFailed: "Couldn't pin that.",
  sayHi: (bot: string) => `Say hi to ${bot}`,
  undo: "Undo",
  tryAgain: "Try again",
  loadFailed: (what: string) => `Couldn't load ${what}`,
  loadFailedWhy: "cindro-core didn't answer.",
  tabs: { activity: "Activity", tasks: "Tasks", library: "Library" },
  activity: {
    suggestions: "Suggestions",
    hide: (text: string) => `Hide: ${text}`,
    hidden: "Suggestion hidden",
    hideFailed: "Couldn't hide that suggestion. It's back.",
    computer: (bot: string) => `${bot}'s computer`,
    computerName: "Computer",
    computerState: { asleep: "Asleep", awake: "Awake", working: "Working" },
    computerHint: { asleep: "It wakes when there's work for it.", awake: "Ready to work.", working: "Working on it now." },
    now: "Now",
    idle: (bot: string) => `${bot} is free.`,
    brain: (model: string) => `Thinks with ${model} on cindro-core`,
    work: (bot: string) => `What ${bot} is working on`,
    workState: { queued: "Queued", running: "Working", needs_input: "Waiting for you" } as Record<string, string>,
    workStateOther: "Working",
    coding: "Coding on your laptop",
    codingCount: (running: number, all: number) => `${String(running)}/${String(all)} running`,
    history: (bot: string) => `What ${bot} did`,
    historyEmpty: (bot: string) => `${bot} hasn't done anything yet`,
    historyAction: "Give it a task",
    cancel: (label: string) => `Cancel: ${label}`,
    cancelFailed: "Couldn't cancel that. Try again.",
    stopAsked: "Asked it to stop. It may still be finishing.",
    alreadyEnded: "That already ended.",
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
    statusOther: "Working on it",
  },
  tasks: {
    give: (bot: string) => `Give ${bot} a task`,
    given: (bot: string) => `Gave ${bot} a task`,
    placeholder: "What should it do?",
    now: "Start now",
    later: "Later",
    when: { hour: "In an hour", evening: "This evening", morning: "Tomorrow morning" },
    list: (bot: string) => `${bot}'s tasks`,
    empty: (bot: string) => `${bot} has no tasks`,
    emptyBody: "Give it one above, now or for later.",
    emptyAction: "Write a task",
    state: {
      pending: "Waiting",
      claimed: "Starting",
      running: "Working",
      waiting: "Waiting",
      held: "On hold",
      blocked: "Blocked",
      done: "Done",
      error: "Failed",
      failed: "Failed",
      cancelled: "Stopped",
      canceled: "Stopped",
    } as Record<string, string>,
    stateOther: "Waiting",
    starts: (time: string) => `Starts ${time}`,
    cancel: (title: string) => `Cancel: ${title}`,
    failed: "Couldn't give it that task.",
    cancelFailed: "Couldn't cancel that task. Try again.",
    holds: "On hold",
    holdUntil: (time: string) => `until ${time}`,
    tasksWhat: "the tasks",
  },
  library: {
    search: (bot: string) => `Search ${bot}'s library`,
    noMatch: (q: string) => `Nothing matches “${q}”`,
    clear: "Clear search",
    files: "Files",
    memory: "Memory",
    skills: "Skills",
    notes: "Notes",
    filesWhat: "the files",
    memoryWhat: "what it remembers",
    skillsWhat: "the skills",
    notesWhat: "the notes",
    filesEmpty: "No files yet",
    filesEmptyBody: "Upload one, or ask it to save one here.",
    upload: "Upload a file",
    uploading: "Uploading…",
    folder: "Folder",
    openFolder: (name: string) => `Open folder ${name}`,
    download: (name: string) => `Download ${name}`,
    more: "Show more",
    size: fileSize,
    tooBig: (limit: number) => `That file is too big. Files can be up to ${fileSize(limit)}.`,
    uploadFailed: "Couldn't upload that file. Try again.",
    exists: "A file with that name is already there. Rename it and try again.",
    changed: "The file changed on the way, so it wasn't saved. Try again.",
    downloadFailed: "Couldn't download that file. Try again.",
    noFolder: (bot: string) => `${bot} has no folder yet`,
    noFolderBody: "Cindro can make one.",
    noFolderAction: "Ask Cindro to make one",
    noFolderAsk: (bot: string) => `Make a folder for ${bot} `,
    truncated: "Some files aren't shown here",
    truncatedAction: (bot: string) => `Ask ${bot} for a file`,
    truncatedAsk: "Find the file ",
    synced: "This folder is synced to this computer",
    syncedBody: "Its files are in the synced folder here.",
    searchLoaded: "Search covers the files shown here.",
    memoryEmpty: (bot: string) => `${bot} hasn't remembered anything yet`,
    memoryAction: (bot: string) => `Tell ${bot} something`,
    remember: "Remember that ",
    skillsEmpty: "No skills yet",
    skillsAction: "Ask Cindro for one",
    skillsAsk: "Make a skill that ",
    notesEmpty: "No notes yet",
    notesEmptyBody: "Notes are shared by every bot.",
    addNote: "Add a note",
    title: "Title",
    note: "Note",
    needsBody: "Write the note too, then Save.",
    save: "Save",
    cancel: "Cancel",
    edit: (title: string) => `Edit ${title}`,
    remove: (title: string) => `Remove ${title}`,
    removed: (title: string) => `Removed “${title}”`,
    saved: (title: string) => `Saved “${title}”`,
    noteFailed: "Couldn't save that note. Try again.",
    removeFailed: "Couldn't remove that note. It's back.",
  },
} as const;

const NEEDS_YOU = "Needs you";

/** The Inbox (S09, DESIGN §6.8): three segments, each with its filters; rows act in place. */
export const inbox = {
  nav: "Inbox",
  segment: { "needs-you": NEEDS_YOU, updates: "Updates", messages: "Messages & calls" },
  filter: "Filter",
  all: "All",
  filters: {
    briefs: "Briefs",
    alerts: "Alerts",
    reviews: "Reviews",
    handled: "Handled",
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
  markedDone: "Marked done.",
  notImportant: "Got it. Not important.",
  willRemember: "I'll remember that.",
  willLearn: "I'll learn that skill.",
  wontKeep: "I won't keep it.",
  undo: "Undo",
  more: "More",
  checking: "Checking…",
  /** Where an item came from, in plain words (Core's `source`); anything else is an Update. */
  sources: { email: "Email", gmail: "Email", github: "GitHub", calendar: "Calendar", slack: "Slack", sms: "Text message", phone: "Phone" },
  /** What kind of item it is (Core's `kind`), when no sender names it; anything else says nothing. */
  kinds: { "github.check.failed": "Build failed", "github.issue.assigned": "Assigned to you", "github.pr.review_requested": "Review requested", "github.pr.merged": "Merged", event: "Event" },
  failed: "That didn't go through. Try again.",
  tryAgain: "Try again",
  done: "Done",
  nothingHere: "Nothing here",
  showAll: "Show all",
  updatesFailed: "Couldn't load Updates",
  messagesFailed: "Couldn't load your messages",
  callsFailed: "Couldn't load your calls",
  handled: "See what was handled",
  handledToday: (n: number) => `${String(n)} handled today`,
  handledWord: "Handled",
  answered: "Answered",
  decisions: { approved: "Approved", approve: "Approved", denied: "Denied", deny: "Denied", cancelled: "Withdrawn", expired: "Ran out" },
  waiting: (n: number) => `${NEEDS_YOU}, ${String(n)} waiting`,
  thread: (bot: string) => `Thread with ${bot}`,
  between: (from: string, to: string) => `${from} → ${to}`,
  reply: (bot: string) => `Reply to ${bot}`,
  send: "Send",
  you: "You",
  callsEmpty: "No calls yet",
  callsSetupBody: "Bots can call and answer for you once phone calls are set up.",
  callsSetup: "Set up phone calls",
  transcript: "Transcript",
  caller: "Caller",
  callWith: (who: string) => `Call with ${who}`,
  callFor: (length: string) => `Call · ${length}`,
  outcomes: { completed: "Finished", answered: "Finished", no_answer: "No answer", busy: "Line busy", failed: "Didn't connect", missed: "Missed", declined: "Declined", voicemail: "Left a voicemail" },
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
  cantSendType: "Only pictures and text files can be sent from here for now.",
  didntSend: (why: string) => `Didn't send: ${why}`,
  retry: "Retry",
  discard: "Discard",
  archived: "Archived.",
  working: (title: string) => `Working on it: ${title}`,
  via: { drop: "Dropped", picker: "Added", share: "Shared" },
  dropHintTouch: "Add a file and send it to a bot.",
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
        { caps: ["]"], does: "Folds or unfolds the side column (Now on a smaller window)" },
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

/** S11 the setup page and setup cards (BRIEF §6, SETUP-CHAT §3). */
/** What "Do it now" and a glance item ask for, per objective, in the user's words ("my team"); an unknown one by its own name. */
const setupPhrase = (objective: string): string =>
  ({ identity: "who I am", preferences: "how I like things", routines: "my routines", goals: "my goals", connections: "my accounts", devices: "my devices", team: "my team", memory: "what you remember about me", proactivity: "when you reach out to me" } as Readonly<Record<string, string>>)[objective] ?? objective.replace(/_/g, " ");

export const setup = {
  /** The executive's name until it has its own. */
  cindro: "Cindro",
  /** Marks read with their row (aria-hidden): done, skipped, and "there's more this way". */
  marks: { done: "✓", skipped: "–", more: "›" },
  wakeTitle: "Wake your Cindro",
  wakeLede: "Pick a look and a brain. You can change both later.",
  body: "Body",
  bodies: { blob: "Blob", circle: "Circle", drop: "Drop", star: "Star", flower: "Flower", cloud: "Cloud", clover: "Clover" } as Record<string, string>,
  colour: "Colour",
  colours: ["Terra", "Blue", "Green", "Violet", "Teal", "Gold", "Rose", "Slate", "Olive", "Sand"],
  personality: "Personality",
  personalityHint: "Warm, calm, playful… in your own words.",
  brain: "Brain",
  brainLede: "Cindro thinks with one of these.",
  ready: "Ready",
  wake: (name: string) => `Wake ${name}`,
  waking: "Waking…",
  noBrains: "No brains are listed yet. Cindro may still be starting.",
  checkAgain: "Check again",
  anotherBrain: "Pick another brain",
  wakeHint: "Pick a brain that says Ready, or sign one in above.",
  /** A brain Core lists, by its id: never the raw id (S11). Core calls ChatGPT sign-in `chatgpt` (or `codex`). */
  brainNames: { chatgpt: "ChatGPT", codex: "ChatGPT", claude: "Claude Code", server_claude: "Claude Code", local: "On this PC" } as Readonly<Record<string, string>>,
  otherBrain: "Another brain",
  /** API brains (`api:<vendor>`): Core labels them with the bare vendor word. */
  apiVendors: { openai: "OpenAI", anthropic: "Anthropic", gemini: "Gemini", mistral: "Mistral", ollama: "Ollama", openrouter: "OpenRouter", xai: "xAI", groq: "Groq", deepseek: "DeepSeek" } as Readonly<Record<string, string>>,
  apiBrain: (vendor: string) => `${vendor} API`,
  /** Every `api:*` brain folds into one tile; picking it shows the vendors. */
  apiTile: "API key",
  apiWhich: "Which one",
  /** Core's status lines in plain words (its own words stay under "Details"). */
  status: {
    ready: "Ready",
    needsKey: "Needs a key",
    signIn: "Not signed in",
    notInstalled: "Not installed",
    checking: "Checking…",
    noModel: "No model checked yet",
    notReady: "Not ready yet",
    codexMissing: "Codex isn't installed on the computer that runs Cindro.",
    checkingLong: "Cindro is still checking this brain.",
    noModelLong: "Cindro hasn't checked a model for this brain yet.",
    keyNoModel: "Key saved. Cindro still has to check a model for it.",
    notReadyLong: "This brain isn't ready yet.",
    claudeHere: "Claude Code isn't signed in on the computer that runs Cindro. Sign in there, or pick another brain.",
  },
  coreSaid: "Details",
  // device code
  chatgptTitle: "Sign in with ChatGPT",
  chatgptWhy: "Enter this code on ChatGPT's page. It works for 15 minutes.",
  gettingCode: "Getting a code…",
  copyOpen: "Copy and open",
  copied: "Copied · opened ChatGPT",
  waitingOnChatgpt: "Waiting for you on ChatGPT…",
  newCode: "Get a new code",
  signedIn: (who: string) => `Signed in · ${who}`,
  expired: "That code ran out. Get a new one.",
  codeLeft: (left: string) => `Code works for ${left}`,
  // vault card
  keyTitle: (label: string) => `Add your ${label} key`,
  keyLabel: (label: string) => `${label} key`,
  keySaved: (label: string) => `${label} key saved`,
  keyHint: "Paste your key",
  keyWaiting: "Waiting for your OK on your phone",
  keyRefused: "The key wasn't saved: it wasn't allowed.",
  vaultLine: "Goes straight to Cindro's vault. I never see it.",
  save: "Save",
  saving: "Saving…",
  saved: (label: string) => `Saved to the vault · ${label}`,
  // the chat
  finishLater: "Finish later",
  done: "I'm done",
  glance: "Set up so far",
  glanceAll: "Everything to set up",
  toGo: (n: number) => `${String(n)} to go`,
  allDone: "All set",
  chatLede: "Setting things up with you",
  settingUp: "Setting up",
  objectives: {
    identity: "About you", preferences: "How you like things", routines: "Routines", goals: "Goals", connections: "Accounts",
    devices: "Devices", team: "Your team", memory: "Memory", proactivity: "Reaching out",
  } as Record<string, string>,
  objectiveOrder: ["identity", "preferences", "routines", "goals", "connections", "devices", "team", "memory", "proactivity"],
  state: { addressed: "Done", skipped: "Skipped", open: "Open" } as Record<string, string>,
  retry: "Try the first message again",
  // paused and done
  pausedTitle: "Setup is paused",
  pausedLede: "Pick it up where you left off, any time.",
  resume: "Resume setup",
  goHome: "Go Home",
  setTitle: "You're set",
  setLede: (name: string) => `Here's what ${name} knows. Anything else can be done now or later.`,
  setNone: "Nothing's set up yet. Pick anything to do now, or later.",
  setList: "What's set up",
  progress: (done: number, all: number) => `${String(done)} of ${String(all)} set up`,
  doItNow: "Do it now",
  doItNowFor: (label: string) => `Do it now: ${label}`,
  helpMe: (objective: string) => `Help me set up ${setupPhrase(objective)}`,
  letsSetUp: (objective: string) => `Let's set up ${setupPhrase(objective)}`,
  showAround: "Show me around",
  startTask: "Start a task",
  // cards
  skip: "Skip",
  card: {
    use: "Use this",
    waiting: "Waiting for your OK",
    refused: "That wasn't allowed.",
    doneAs: (title: string) => `Done · ${title}`,
    skippedAs: (title: string) => `Skipped · ${title}`,
    leftOver: (title: string) => `${title} · left from setup`,
    coming: "A setup card is on its way",
    resume: "Resume setup",
    fallback: "A setup step",
    changes: "What this changes",
    /** The place a card opens when Core can't apply it itself, by place. */
    open: {
      phone: "Open phone setup", device: "Open device setup", connections: "Open Connected", folder: "Open folders",
      permissions: "Open Safety", voice: "Open voice setup", routine: "Open routines", memory: "Open what I remember", progress: "See what's set up",
    } as Readonly<Record<string, string>>,
    openPlace: "Open its setup",
    fields: {
      name: "My name", user_name: "Your name", personality: "Personality", text: "What to keep", reason: "Why",
      time: "Time", days: "Days", tz: "Time zone", responsibilities: "What it does", purpose: "What for",
    } as Record<string, string>,
    detail: { provider: "Brain", model: "Model", effort: "Effort" } as Readonly<Record<string, string>>,
    rule: (what: string, decision: string) => `${what} → ${decision}`,
    otherTime: "Other",
    otherTimeLabel: "Other time",
    times: ["07:00", "07:30", "08:00"],
    read: "Read",
    write: "Write",
    scopes: (bot: string, service: string) => `What ${bot} may do in ${service}`,
    connect: (service: string) => `Connect ${service}`,
    services: { calendar: "Calendar", gmail: "Gmail", drive: "Drive", github: "GitHub", canvas: "Canvas" } as Record<string, string>,
    /** Each kind's title and why (Core's `cleanCard` kinds). A card's own `reason` wins over the why. */
    kinds: {
      identity: "Who we are",
      identityWhy: "What I'm called, and what I call you.",
      model: "Pick the brain",
      modelWhy: "The model I think with.",
      bot: (name: string) => `Meet ${name}`,
      aNewBot: "a new bot",
      botUpdate: (name: string) => `Change ${name}`,
      botPermission: (name: string) => `A permission for ${name}`,
      connectorAccess: (name: string) => `Account access for ${name}`,
      aBot: "a bot",
      memory: "Keep this in mind",
      memoryEdit: "Change a memory",
      memoryRemove: "Forget this",
      briefing: "A morning briefing",
      briefingWhy: "A short summary of your day, every morning.",
      objective: "Mark a step",
      anAccount: "an account",
      pair: "Pair your phone",
      device: "Add a device",
      voice: "Pick a voice",
      calls: "Turn on phone calls",
      workspace: "Pick a folder",
      permissions: "What I can do on this PC",
      automation: "A routine",
      memoryReview: "Look over what I remember",
      progress: "Where we are",
    },
    pairWhy: "Scan a code with the Cindro app on your phone.",
  },
} as const;

/** Settings in the Cindro sheet (S12): rows, tile summaries, search and the computer toggle. */
export const settings = {
  /**
   * Each row: its label, the words search also takes, one line on what it is, and the sentence it
   * asks Cindro (the composer is pre-filled with it, ready to send).
   */
  rows: {
    names: { label: "Names", words: "name call me identity who", line: "What Cindro calls you, and its own name", ask: "Help me change our names" },
    brain: { label: "Brain", words: "model brain ai key api openai claude chatgpt", line: "The AI Cindro thinks with", ask: "Help me pick the brain you think with" },
    voice: { label: "Voice", words: "voice speak sound tts", line: "How Cindro sounds", ask: "Help me change your voice" },
    team: { label: "Team", words: "bots team hire coworker", line: "Hire a bot and see your bots", ask: "" },
    briefing: { label: "Morning briefing", words: "briefing morning summary day", line: "A short summary of your day", ask: "Help me set up my morning briefing" },
    routines: { label: "Routines", words: "routine automation every daily weekly", line: "What Cindro does for you every day or week", ask: "Help me set up a routine" },
    accounts: { label: "Accounts", words: "accounts gmail google calendar email github connect", line: "Email, calendar, GitHub and more", ask: "Help me connect an account" },
    pair: { label: "Pair a phone", words: "phone pair android mobile", line: "OK things from your phone", ask: "Help me pair my phone" },
    devices: { label: "Devices", words: "devices computers laptop pc add", line: "Other computers Cindro can work on", ask: "Help me add a device" },
    extension: { label: "Browser extension", words: "browser chrome extension pair", line: "Let Cindro use Chrome on this computer", ask: "Help me set up the browser extension" },
    calls: { label: "Phone calls", words: "calls phone ring twilio", line: "Cindro answers and makes calls", ask: "Help me set up phone calls" },
    folders: { label: "Folders", words: "folders files workspace sync", line: "Folders Cindro can read and keep in sync", ask: "Help me share a folder with you" },
    computer: { label: "Use of this computer", words: "computer pc screen control desktop permission fingerprint recovery pin", line: "", ask: "" },
    botPermissions: { label: "What bots can do alone", words: "bots permission allowed alone", line: "Without asking you first", ask: "Help me choose what bots can do on their own" },
    accountAccess: { label: "Account access", words: "accounts access permission read write", line: "Which bots can use your accounts", ask: "Help me choose which bots can use my accounts" },
  },
  /** Ask Cindro instead, at the end of each tile's panel. */
  tileAsk: {
    you: "Help me with my settings",
    connected: "Help me connect something",
    safety: "Help me with my Safety settings",
    about: "Tell me about my Cindro",
  },
  asksCindro: "Opens a chat with Cindro",
  opensTeam: "Opens Team",
  setUp: "Set up",
  search: "Search settings",
  clearSearch: "Clear search",
  hits: (n: number) => (n === 1 ? "1 setting" : `${String(n)} settings`),
  noMatch: (q: string) => `Nothing here matches “${q}”.`,
  toSetUp: (n: number) => `${String(n)} to set up`,
  allConnected: "All connected",
  notConnected: "Not connected",
  couldNotRead: "Couldn't read Cindro Core's version.",
  tryAgain: "Try again",
  canUsePc: "Can use this computer",
  cantUsePc: "Can't use this computer",
  /** The Safety tile while a change waits for an independent OK. */
  waitingOk: "Waiting for your OK",
  coreVersion: (v: string) => `Cindro Core ${v}`,
  aboutCore: (v: string) => `Cindro Core ${v} is running.`,
  computerToggle: "Let Cindro use this computer",
  needsPin: "Set a recovery PIN first, so you can OK this from here.",
  setPin: "Set a recovery PIN",
  savePin: (on: boolean) => (on ? "Save and turn on" : "Save and turn off"),
  refused: (on: boolean) => (on ? "It didn't turn on." : "It didn't turn off."),
  /** How a held change ended, when Core said no words of its own. */
  refusedWhy: { deny: "You said no.", expired: "The ask ran out.", cancelled: "It was cancelled.", unknown: "Cindro Core lost track of it." } as Readonly<Record<string, string>>,
  askAgain: "Ask again",
  /** Core's refusals of a security change that the app has its own words for. */
  errorWhy: {
    too_many_pending: "Too many changes are waiting for your OK. Answer those first.",
    approval_unavailable: "Couldn't save the ask for your OK. Try again.",
  } as Readonly<Record<string, string>>,
} as const;
