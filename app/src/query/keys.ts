/**
 * Query keys (ARCHITECTURE 5.2): one place, so an event can name exactly what it changed.
 * Each key is a fresh tuple; compare with toEqual, not identity.
 */
export const qk = {
  bots: () => ["bots"] as const,
  /** Under `bots`, so `bots.changed` refetches a warmed panel (S03). */
  botPanel: (id: string) => ["bots", id, "panel"] as const,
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
  /** Settings › Safety (P06): under `policy`, so `policy.changed` reads them again. */
  policyMode: () => ["policy", "mode"] as const,
  judge: () => ["policy", "judge"] as const,
  houseRules: () => ["policy", "rules"] as const,
  standingOks: () => ["policy", "grants"] as const,
  /** What Safety shows of right now (P06): Safety check, Off switches, Restore points, the record. Never saved. */
  safety: () => ["safety"] as const,
  safetyCheck: () => ["safety", "check"] as const,
  switches: () => ["safety", "switches"] as const,
  restorePoints: () => ["safety", "restore"] as const,
  incidents: () => ["safety", "incidents"] as const,
  record: () => ["safety", "record"] as const,
  models: () => ["models"] as const,
  /** The default brain's models (`model.list`) for the / menu's Brains (S05). */
  brains: () => ["models", "list"] as const,
  /** What each model can do (`models.capabilities`): the "can't see images" hint (S05). */
  capabilities: () => ["models", "capabilities"] as const,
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
  /** Under `proactive`, so `proactive.changed` refetches them (S02). */
  schedules: () => ["proactive", "schedules"] as const,
  checkins: () => ["proactive", "checkins"] as const,
  /** Chief of staff (P02): its settings, open loops, sorting rules and standing orders; under `proactive`. */
  chief: () => ["proactive", "settings"] as const,
  loops: () => ["proactive", "loops"] as const,
  rules: () => ["proactive", "rules"] as const,
  orders: () => ["proactive", "orders"] as const,
  briefings: () => ["proactive", "briefings"] as const,
  workspace: () => ["workspace"] as const,
  /** A bot's folders and their files on the desktop (S08); under `workspace`, so `workspace.changed` reads them again. */
  workspaceRoots: (bot: string) => ["workspace", bot, "roots"] as const,
  workspaceManifest: (bot: string) => ["workspace", bot, "manifest"] as const,
  /** The phone's folders and one folder's pages (S08). */
  mobileRoots: () => ["workspace", "mobile", "roots"] as const,
  mobileEntries: (root: string, dir: string) => ["workspace", "mobile", root, dir] as const,
  /** Settings › Folders (P05): every root, and one root's sync, conflicts and removed files; under `workspace`. */
  folders: () => ["workspace", "folders"] as const,
  folderSync: (root: string) => ["workspace", "folders", root, "sync"] as const,
  folderConflicts: (root: string) => ["workspace", "folders", root, "conflicts"] as const,
  folderRemoved: (root: string) => ["workspace", "folders", root, "removed"] as const,
  /** Remote machines (P05, outpost.*) and a machine's Virtual machines (proxmox.*). Core sends no event: each change reads again. */
  machines: () => ["machines"] as const,
  vms: (machine: string) => ["machines", machine, "vms"] as const,
  vmQuestions: (machine: string) => ["machines", machine, "questions"] as const,
  pinged: (machine: string) => ["machines", machine, "pinged"] as const,
  scout: (machine: string) => ["machines", machine, "scout"] as const,
  /** Whether a new machine has paired yet (`outpost.pair_status`, polled while the code shows). */
  pairStatus: (bootstrap: string) => ["machines", "pair", bootstrap] as const,
  /** A chat's action history (`action.list`, S08); `action.updated` reads it again. */
  actions: () => ["actions"] as const,
  actionList: (sid: string) => ["actions", sid] as const,
  /** The task fabric (`task.list`, S08); Core sends no event, so it is read again while shown. */
  tasks: () => ["tasks"] as const,
  /** Tasks given here that Core's list has not shown yet (S08): kept beside it, never fetched. */
  freshTasks: () => ["fresh-tasks"] as const,
  /** A bot's holds (`ledger.list`, S08). */
  holds: (bot: string) => ["bots", bot, "holds"] as const,
  /** A bot's own memories (`memory.list {owner}`, S08); under `memory`. */
  botMemory: (bot: string) => ["memory", "bot", bot] as const,
  /** P08: memory reads never saved to disk: searches, earlier versions, the life profile, settings. */
  memoryMore: () => ["memoryMore"] as const,
  memoryFind: (bot: string, q: string) => ["memoryMore", "find", bot, q] as const,
  memoryVersions: (id: string) => ["memoryMore", "versions", id] as const,
  memoryOne: (id: string) => ["memoryMore", "one", id] as const,
  memoryLife: () => ["memoryMore", "life"] as const,
  memorySettings: () => ["memoryMore", "settings"] as const,
  /** P08: a chat's memory (what a turn used, how full, squeezes, episodes); `context.meter` reads it again. */
  memoryChatAll: () => ["memoryChat"] as const,
  memoryChat: (sid: string) => ["memoryChat", sid] as const,
  /** P08: one skill's page (`skills.get`) and the tidied-away skills. */
  skillPage: (name: string) => ["skillPage", name] as const,
  skillsArchived: () => ["skills", "archived"] as const,
  jobs: () => ["jobs"] as const,
  /** One job as `jobs.get` gives it (S07): a job the store no longer holds, and its steps. */
  job: (id: string) => ["job", id] as const,
  jobSteps: (id: string, count: number) => ["job", id, "steps", count] as const,
  /** L02 the Code stage's terminal: the job's last 200 steps at a terminal mark (step count, output, state). */
  jobTerm: (id: string, mark: string) => ["job", id, "term", mark] as const,
  coding: () => ["coding"] as const,
  desktop: () => ["desktop"] as const,
  /** The Stage (L01): where a computer runs, who holds its controls, its apps and limits. Never saved; desktop.changed reads it again. */
  stage: () => ["stage"] as const,
  stageInfo: (botId: string) => ["stage", "info", botId] as const,
  takeover: (botId: string) => ["stage", "takeover", botId] as const,
  /** Every bot's: what desktop.changed reads again (not the apps or the limits). */
  stageInfos: () => ["stage", "info"] as const,
  takeovers: () => ["stage", "takeover"] as const,
  desktopApps: (botId: string) => ["stage", "apps", botId] as const,
  desktopBudget: () => ["stage", "budget"] as const,
  /** L02 a bot's chat's jobs (`jobs.list {session_id}`), and its browser's tabs. */
  botJobs: (sid: string) => ["stage", "jobs", sid] as const,
  browserTabs: (botId: string) => ["stage", "browserTabs", botId] as const,
  /** L02 the Browser stage: its page (status and a screenshot), read every 2 s while shown. */
  browserView: (botId: string) => ["stage", "browser", botId] as const,
  /** L02 the Page drawer: what on the page can be clicked or typed into. */
  browserPage: (botId: string) => ["stage", "browserPage", botId] as const,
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
  /** Recent calls (`phone.calls.list`, S09); `phone.call.changed` reads them again. */
  calls: () => ["phone", "calls"] as const,
  /** Phone calls settings (P09): never persisted (caller ids are personal, addresses may hold credentials). */
  phoneSet: () => ["phoneSet"] as const,
  phoneSetup: () => ["phoneSet", "setup"] as const,
  phoneConfig: () => ["phoneSet", "config"] as const,
  callerIds: () => ["phoneSet", "callerIds"] as const,
  phonePolicy: () => ["phoneSet", "policy"] as const,
  /** One phone server setting read through `phone.http` (only the paths `services/phone.ts` allows). */
  phoneApi: (path: string) => ["phoneSet", "api", path] as const,
  /** Briefs and alerts (`notify.list`, S09); `notify.event` reads them again. */
  notify: () => ["notify"] as const,
  /** What Cindro told you about (`proactive.items.list`, S09); under `proactive`. */
  items: () => ["proactive", "items"] as const,
  /** What bots want to keep (`review.list`, S09); Core sends no event, so it is read again while shown. */
  reviews: () => ["review"] as const,
  /** Bots' messages to you (`inbox.list`, S09) and one thread; `inbox.message` reads them again. */
  inbox: () => ["inbox"] as const,
  inboxThread: (thread: string) => ["inbox", "thread", thread] as const,
  manifest: () => ["manifest"] as const,
  /** Every chat with its title and standing bot (`session.list`, S10 Ask). */
  sessions: () => ["sessions"] as const,
  /** Ask's remote searches (S10), one entry per settled query. */
  searchChats: (q: string) => ["search", "chats", q] as const,
  searchMemories: (q: string) => ["search", "memories", q] as const,
  tuiLayout: () => ["tui", "layout"] as const,
} as const;

export type QueryKeyName = keyof typeof qk;
