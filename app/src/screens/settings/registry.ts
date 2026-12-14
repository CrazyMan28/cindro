/**
 * Settings rows and setup cards are one map (S12, FEATURES P.settings-grok): each row stands for
 * the setup card kind that changes it (S11), so the same change can be made in a chat or here.
 * Per-item kinds have no row: they are about one memory, one bot or one step, not a setting.
 */
import { settings } from "../../copy/strings";
import type { LinkRole } from "../../protocol/contractA/errors";
import type { Sheet } from "../../routes/search";

type RowId = keyof typeof settings.rows;

export interface SettingsRow {
  id: RowId;
  tile: Sheet;
  /** The setup card kind this row stands for; null where Core has none (see NO_CARD). */
  card: string | null;
  /** P-units: the row is a section with real controls instead of an ask. */
  section?: true;
  /** Its method only works on Core's own computer (X8): hidden on a client or a phone. */
  hostOnly?: boolean;
  /** P04: the row lives inside another row's section; search opens that one. */
  in?: RowId;
  /** A switch in the row itself (X5) instead of asking Cindro. */
  toggle?: "computer";
  /** Core answers its methods only to computers (P07): hidden on a phone with the same note. */
  notOnPhone?: true;
}

export const SETTINGS_ROWS: readonly SettingsRow[] = [
  { id: "names", tile: "you", card: "identity", section: true },
  { id: "look", tile: "you", card: null, section: true },
  { id: "voice", tile: "you", card: "voice", section: true },
  { id: "quiet", tile: "you", card: null, section: true },
  { id: "notifications", tile: "you", card: null, section: true },
  { id: "lock", tile: "you", card: null, section: true },
  { id: "brain", tile: "you", card: "model" },
  { id: "team", tile: "you", card: "bot" },
  { id: "remember", tile: "you", card: "memory" },
  { id: "memories", tile: "you", card: "memory_review" },
  { id: "briefing", tile: "you", card: "briefing" },
  { id: "routines", tile: "you", card: "automation" },
  { id: "accounts", tile: "connected", card: "connections", section: true },
  { id: "tools", tile: "connected", card: null, section: true },
  { id: "devices", tile: "connected", card: "device", section: true },
  { id: "pair", tile: "connected", card: "pair", section: true, in: "devices" },
  { id: "extension", tile: "connected", card: "device", section: true, in: "devices", hostOnly: true },
  { id: "coding", tile: "connected", card: null, section: true },
  { id: "calls", tile: "connected", card: "calls" },
  { id: "folders", tile: "connected", card: "workspace", section: true },
  { id: "machines", tile: "connected", card: null, section: true },
  { id: "vms", tile: "connected", card: null, section: true, in: "machines" },
  { id: "computer", tile: "safety", card: "permissions", toggle: "computer" },
  { id: "safetyCheck", tile: "safety", card: null, section: true },
  { id: "botPermissions", tile: "safety", card: "bot_permission", section: true },
  { id: "reviewer", tile: "safety", card: null, section: true },
  { id: "houseRules", tile: "safety", card: null, section: true },
  { id: "standingOks", tile: "safety", card: null, section: true },
  { id: "offSwitches", tile: "safety", card: null, section: true },
  { id: "restorePoints", tile: "safety", card: null, section: true },
  { id: "record", tile: "safety", card: null, section: true },
  { id: "vault", tile: "safety", card: null, section: true },
  { id: "accountAccess", tile: "safety", card: "connector_access" },
  { id: "usage", tile: "about", card: null, section: true },
  { id: "updates", tile: "about", card: null, section: true, notOnPhone: true },
  { id: "advanced", tile: "about", card: null, section: true },
  { id: "capacity", tile: "about", card: null, section: true, in: "advanced" },
  { id: "hooks", tile: "about", card: null, section: true, hostOnly: true, in: "advanced" },
];

/**
 * Rows Core has no setup card for (P01), and why: their chat counterpart is asking Cindro, which
 * can explain them, while the change itself is only yours to make here.
 */
export const NO_CARD: Readonly<Record<string, string>> = {
  look: "ui.prefs.set takes only a person's call (ControlServerUi), so no card can change the look.",
  quiet: "Core's mode.* calls take only a person's call, outside an attended chat (ControlServerModes).",
  notifications: "Core has no notifications card; wake_notify and this device's own switch are set here.",
  lock: "auth_lock_enabled is a security key: turning it off needs a second OK, never a card.",
  tools: "Core has no setup card for tool connections or add-ons (P03): adding one is a host-security change made here.",
  coding: "Core has no setup card for coding agents (P04): installing and signing in are coding.install/coding.login, made here.",
  machines: "Core has no setup card for remote machines (P05): pairing one runs an install command on that machine, made here.",
  safetyCheck: "Core has no setup card for the Safety check (P06): it reads security.overview and each fix opens its own section here.",
  reviewer: "Core has no setup card for the Safety reviewer (P06): choosing its brain is a held security change made here.",
  houseRules: "House rules change through a held security change made here, or a bot's proposal you OK in chat (P06).",
  standingOks: "Standing OKs come from choosing Always on an ask; here they are only listed and revoked (P06).",
  offSwitches: "Off switches act at once (P06): a card would add a step to stopping something.",
  restorePoints: "Core takes restore points itself before a write; putting one back is made here (P06).",
  record: "The activity record is read-only (P06): checking and saving a copy need no card.",
  vault: "Secrets never go through a chat card's words (P07): keys, passwords and the PIN are typed here, or in a vault card Core shows.",
  usage: "Usage is read-only (P07): Core has no card for it.",
  capacity: "Core has no setup card for how much runs at once (P07); it is a held change made here.",
  updates: "Updating is Core's own job (P07): checking and updating need no card.",
  hooks: "Hooks run your own commands on Core's computer (P07): a held change made only here, never from a chat.",
  advanced: "Advanced only holds How much at once and Hooks (P07): it changes nothing itself.",
  vms: "Core has no setup card for virtual machines (P05): they live inside a remote machine that runs Proxmox, set here.",
};

/** Card kinds about one item, which no Settings row stands for. */
export const ITEM_KINDS: ReadonlySet<string> = new Set(["memory_edit", "memory_remove", "bot_update", "objective", "progress"]);

export const rowLabel = (r: SettingsRow): string => settings.rows[r.id].label;

const isHost = (role: LinkRole) => role === "admin";

/**
 * A tile's rows on this device, and how many host-only rows it hides here (the note says they're
 * on Core's own computer, so rows the phone lacks for other reasons don't count).
 */
export function visibleRows(tile: Sheet, role: LinkRole): { rows: SettingsRow[]; hidden: number } {
  const all = SETTINGS_ROWS.filter((r) => r.tile === tile);
  const rows = all.filter((r) => (isHost(role) || !r.hostOnly) && !(role === "phone" && r.notOnPhone));
  return { rows, hidden: all.filter((r) => r.hostOnly && !isHost(role)).length };
}

export interface LabelPart {
  text: string;
  match: boolean;
}

export interface SearchHit {
  row: SettingsRow;
  /** The label split around the matched words, to highlight. */
  parts: LabelPart[];
}

function split(label: string, q: string): LabelPart[] {
  const at = label.toLowerCase().indexOf(q);
  if (at < 0) return [{ text: label, match: false }];
  const parts: LabelPart[] = [];
  if (at > 0) parts.push({ text: label.slice(0, at), match: false });
  parts.push({ text: label.slice(at, at + q.length), match: true });
  if (at + q.length < label.length) parts.push({ text: label.slice(at + q.length), match: false });
  return parts;
}

/** Rows whose label or words hold the query, on this device, labels first. */
export function searchRows(query: string, role: LinkRole): SearchHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: (SearchHit & { rank: number })[] = [];
  for (const row of SETTINGS_ROWS) {
    if (row.hostOnly && !isHost(role)) continue;
    const { label, words } = settings.rows[row.id];
    const inLabel = label.toLowerCase().includes(q);
    if (!inLabel && !words.includes(q)) continue;
    hits.push({ row, parts: split(label, q), rank: inLabel ? 0 : 1 });
  }
  return hits.sort((a, b) => a.rank - b.rank).map(({ row, parts }) => ({ row, parts }));
}
