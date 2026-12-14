/**
 * Query keys (ARCHITECTURE 5.2): one place, so an event can name exactly what it changed.
 * Each key is a fresh tuple; compare with toEqual, not identity.
 */
export const qk = {
  bots: () => ["bots"] as const,
  /** Warmed bot panels; `bots.changed` refetches them. Not saved: a panel holds live task state (X9). */
  panels: () => ["panel"] as const,
  botPanel: (id: string) => ["panel", id] as const,
  /** The live subagents (`agents.running`); polled while shown, as Core sends no event for them (S03). */
  agents: () => ["agents"] as const,
  /** A bot's one chat (`bots.standing`); under `bots`, kept for offline opens (S04). */
  standing: (id: string) => ["bots", id, "standing"] as const,
  history: (sid: string) => ["history", sid] as const,
  /** An image attachment's bytes (S04); memory only. */
  attachment: (sid: string, fileId: string) => ["attachment", sid, fileId] as const,
  devices: () => ["devices"] as const,
  /** What bots may use on one device (P04); under devices, so devices.changed reads it again. */
  lend: (id: string) => ["devices", "lend", id] as const,
  /** Sharing on this computer (P04). */
  sharing: () => ["devices", "sharing"] as const,
  policy: () => ["policy"] as const,
  /**
   * Settings › Safety (P06): what Core says now, never restored from the saved cache (a saved
   * "Everything is on", step or Standing OK could hide what is really set). `policy.changed`
   * reads them all again.
   */
  safety: () => ["safety"] as const,
  policyMode: () => ["safety", "mode"] as const,
  judge: () => ["safety", "judge"] as const,
  houseRules: () => ["safety", "rules"] as const,
  standingOks: () => ["safety", "grants"] as const,
  safetyCheck: () => ["safety", "check"] as const,
  switches: () => ["safety", "switches"] as const,
  restorePoints: () => ["safety", "restore"] as const,
  incidents: () => ["safety", "incidents"] as const,
  record: () => ["safety", "record"] as const,
  /** The phones that OK held changes (`recovery_pin.status`), for the Off switches' warning. */
  approvers: () => ["safety", "approvers"] as const,
  /** Which bots may hand work to which (`team.links.list`). */
  teamLinks: () => ["safety", "teammates"] as const,
  models: () => ["models"] as const,
  /** The default brain's models (`model.list`) for the / menu's Brains (S05). */
  brains: () => ["models", "list"] as const,
  /** What each model can do (`models.capabilities`): the "can't see images" hint (S05). */
  capabilities: () => ["models", "capabilities"] as const,
  /** One brain's models (`model.list {brain}`), for a Brain's model list (P02); under `models`. */
  modelsFor: (brain: string) => ["models", "list", brain] as const,
  /** Custom commands (`command.list`) for the / menu (S05). */
  commands: () => ["commands"] as const,
  /** Skills (`skills.list`) for the / menu (S05). */
  skills: () => ["skills"] as const,
  /** Custom agent definitions (`agents.list`) for the / menu (S05); not the running subagents. */
  agentDefs: () => ["agentDefs"] as const,
  /** A chat's plan mode (`plan.status`) for the mode pill (S05). */
  plan: (sid: string) => ["plan", sid] as const,
  memory: () => ["memory"] as const,
  notes: () => ["notes"] as const,
  prefs: () => ["prefs"] as const,
  profile: () => ["profile"] as const,
  /** The Connected tile (P03): accounts, tool connections, add-ons. Core sends no event for them. */
  connected: () => ["connected"] as const,
  accounts: () => ["connected", "accounts"] as const,
  mailWatch: () => ["connected", "mail"] as const,
  tools: () => ["connected", "tools"] as const,
  toolPins: () => ["connected", "pins"] as const,
  addOns: () => ["connected", "addons"] as const,
  brainTools: () => ["connected", "brainTools"] as const,
  gateway: () => ["connected", "gateway"] as const,
  oldLinks: () => ["connected", "oldLinks"] as const,
  /** Every Brain, the services and their efforts (`profile.list`, P02); under `profile`, so `profile.changed` refreshes it. */
  profileList: () => ["profile", "list"] as const,
  /** How a bot answers (`bots.architecture.get`, P02); under `bots`. */
  architecture: (id: string) => ["bots", id, "architecture"] as const,
  mode: () => ["mode"] as const,
  /** Your modes and their times (`mode.list`, P01); under `mode`, so `mode.changed` refreshes it. */
  modeList: () => ["mode", "list"] as const,
  /** The voice library (`voice.list_voices`, P01). */
  voices: () => ["voices"] as const,
  proactive: () => ["proactive"] as const,
  /**
   * Under `proactive`, so a `proactive.changed` (Core's chief-of-staff items) refetches them too. Core
   * sends no event when a routine is added, changed or fires, so Home also refetches on a timer (S02).
   */
  schedules: () => ["proactive", "schedules"] as const,
  /** Chief of staff (P02): its settings, open loops, sorting rules and standing orders; under `proactive`. */
  chief: () => ["proactive", "settings"] as const,
  loops: () => ["proactive", "loops"] as const,
  rules: () => ["proactive", "rules"] as const,
  orders: () => ["proactive", "orders"] as const,
  homeSummary: () => ["proactive", "home"] as const,
  workspace: () => ["workspace"] as const,
  /**
   * File listings (S08): a bot's folders and their whole tree on the desktop, the phone's folders
   * and one folder's pages. Their own root, never saved (a manifest is up to 5000 rows); the
   * `workspace.*` events read them again.
   */
  files: () => ["files"] as const,
  workspaceRoots: (bot: string) => ["files", bot, "roots"] as const,
  workspaceManifest: (bot: string) => ["files", bot, "manifest"] as const,
  mobileRoots: () => ["files", "mobile", "roots"] as const,
  mobileEntries: (root: string, dir: string) => ["files", "mobile", root, dir] as const,
  /**
   * Settings › Folders (P05): the list (`workspace.list`, read again on every `workspace.*` event)
   * and one root's sync, conflicts and removed files, each under its own root: a file write
   * (`workspace.changed`) must not re-scan every folder's conflicts, and none of these is saved.
   */
  folders: () => ["folders"] as const,
  folderSyncAll: () => ["folder-sync"] as const,
  folderSync: (root: string) => ["folder-sync", root] as const,
  /** Every folder's conflicts: `workspace.conflict.detected` and `workspace.roots.changed` read them again. */
  conflicts: () => ["conflicts"] as const,
  folderConflicts: (root: string) => ["conflicts", root] as const,
  folderRemoved: (root: string) => ["folder-removed", root] as const,
  /**
   * Remote machines (P05, outpost.*) and a machine's Virtual machines (proxmox.*). Core sends no
   * event: the list is read again while shown and on every open; each change reads again.
   */
  machines: () => ["machines"] as const,
  vms: (machine: string) => ["machines", machine, "vms"] as const,
  vmQuestions: (machine: string) => ["machines", machine, "questions"] as const,
  pinged: (machine: string) => ["machines", machine, "pinged"] as const,
  /** A chat's action history (`action.list`, S08); `action.updated` reads it again. */
  actions: () => ["actions"] as const,
  actionList: (sid: string) => ["actions", sid] as const,
  /** The task fabric (`task.list`, S08); Core sends no event, so it is read again while shown. */
  tasks: () => ["tasks"] as const,
  /** A bot's holds (`ledger.list`, S08). */
  holds: (bot: string) => ["bots", bot, "holds"] as const,
  /** A bot's own memories (`memory.list {owner}`, S08); under `memory`. */
  botMemory: (bot: string) => ["memory", "bot", bot] as const,
  jobs: () => ["jobs"] as const,
  /** One job as `jobs.get` gives it (S07): a job the store no longer holds, and its steps. */
  job: (id: string) => ["job", id] as const,
  /** One key per job: read again (in place) as the job moves, so the list never blinks. */
  jobSteps: (id: string) => ["job", id, "steps"] as const,
  coding: () => ["coding"] as const,
  desktop: () => ["desktop"] as const,
  onboarding: () => ["onboarding"] as const,
  /** Core's settings (`settings.get`, S12); a security change applied reads them again. */
  coreSettings: () => ["settings"] as const,
  /** Core's status (`status.get`, S12): its version for About. */
  coreStatus: () => ["status"] as const,
  auth: () => ["auth"] as const,
  /** Sign-ins (P07): under `auth`, never saved; `auth.health` and the sign-in events read them again. */
  chatgpt: () => ["auth", "chatgpt"] as const,
  chatgptLimits: () => ["auth", "limits"] as const,
  claude: () => ["auth", "claude"] as const,
  health: () => ["auth", "health"] as const,
  /** The Vault (P07): passwords, browser profiles and the recovery PIN; never saved. */
  vault: () => ["vault"] as const,
  passwords: () => ["vault", "passwords"] as const,
  browserProfiles: () => ["vault", "browser"] as const,
  recoveryPin: () => ["vault", "pin"] as const,
  /** About (P07): usage (no event: read every 30 s while open), Core's update check and hooks. */
  usageAll: () => ["usage"] as const,
  usage: (by: string, hours: number) => ["usage", by, hours] as const,
  capacity: () => ["models", "capacity"] as const,
  update: () => ["update"] as const,
  hooks: () => ["hooks"] as const,
  phoneSettings: () => ["phone", "settings"] as const,
  /**
   * The Inbox (S09). Each is its own root and is never saved: transcripts, email snippets,
   * message bodies and proposals are content, not lists of names.
   */
  /** Recent calls (`phone.calls.list`); `phone.call.changed` reads them again. */
  calls: () => ["calls"] as const,
  /** Briefs and alerts (`notify.list`); `notify.event` reads them again. */
  notify: () => ["notify"] as const,
  /** What Cindro told you about (`proactive.items.list`); `proactive.changed` reads them again. */
  items: () => ["items"] as const,
  /** What bots want to keep (`review.list`); read again on `proactive.changed`, on open and while shown. */
  reviews: () => ["review"] as const,
  /** Bots' messages to you (`inbox.list`), the team's threads and one thread; `inbox.message` and `inbox.delivered` read them again. */
  inbox: () => ["inbox"] as const,
  inboxThreads: (agent: string) => ["inbox", "threads", agent] as const,
  inboxThread: (thread: string) => ["inbox", "thread", thread] as const,
  manifest: () => ["manifest"] as const,
  /** Every chat with its title and standing bot (`session.list`, S10 Ask). */
  sessions: () => ["sessions"] as const,
  /** Ask's remote searches (S10), one entry per settled query; `memory.changed` reads them again. */
  search: () => ["search"] as const,
  searchChats: (q: string) => ["search", "chats", q] as const,
  searchMemories: (q: string) => ["search", "memories", q] as const,
  tuiLayout: () => ["tui", "layout"] as const,
} as const;

export type QueryKeyName = keyof typeof qk;
