/**
 * Settings rows and setup cards are one map (S12, FEATURES P.settings-grok): each row stands for
 * the setup card kind that changes it (S11), so the same change can be made in a chat or here.
 * Per-item kinds have no row: they are about one memory, one bot or one step, not a setting. A
 * bot's own memory lives on its page (BRIEF §2 rule 2), not in the sheet.
 */
import { settings } from "../../copy/strings";
import type { LinkRole } from "../../protocol/contractA/errors";
import type { Sheet, SetupPart } from "../../routes/search";

export type RowId = keyof typeof settings.rows;

export interface SettingsRow {
  id: RowId;
  tile: Sheet;
  /** The setup card kind this row stands for (its icon, and its chat counterpart); null where Core has none (see NO_CARD). */
  card: string | null;
  /** P-units: the row is a section with real controls instead of an ask. */
  section?: true;
  /**
   * Where its method is refused (X8): host-only methods on a client and a phone, and
   * `channel_not_allowed` ones on a phone only. Hidden there, not disabled, with one note.
   */
  hiddenOn?: readonly LinkRole[];
  /** P04: the row lives inside another row's section; search opens that one. */
  in?: RowId;
  /** A security switch in the row itself (X5) instead of asking Cindro. */
  toggle?: "computer" | "lock";
  /** The row opens this place instead of asking Cindro (BRIEF §3: bots are hired on Team). */
  place?: "/team";
  /** Core's onboarding objective it stands for: open means the row needs setting up. */
  objective?: string;
  /** Set on Cindro's page instead (P02): the part of its How it works tab the row opens, focused. */
  opens?: SetupPart;
}

const REMOTE: readonly LinkRole[] = ["client", "phone"];

export const SETTINGS_ROWS: readonly SettingsRow[] = [
  { id: "names", tile: "you", card: "identity", section: true, objective: "identity" },
  { id: "look", tile: "you", card: null, section: true },
  { id: "voice", tile: "you", card: "voice", section: true },
  { id: "quiet", tile: "you", card: null, section: true },
  { id: "notifications", tile: "you", card: null, section: true },
  { id: "brain", tile: "you", card: "model", opens: "brain" },
  { id: "team", tile: "you", card: "bot", place: "/team", objective: "team" },
  { id: "briefing", tile: "you", card: "briefing", opens: "chief" },
  { id: "routines", tile: "you", card: "automation", objective: "routines", opens: "routines" },
  { id: "accounts", tile: "connected", card: "connections", section: true, objective: "connections" },
  { id: "tools", tile: "connected", card: null, section: true },
  { id: "devices", tile: "connected", card: "device", section: true, objective: "devices" },
  { id: "pair", tile: "connected", card: "pair", section: true, in: "devices" },
  { id: "extension", tile: "connected", card: "device", section: true, in: "devices", hiddenOn: REMOTE },
  { id: "coding", tile: "connected", card: null, section: true },
  { id: "calls", tile: "connected", card: "calls" },
  { id: "folders", tile: "connected", card: "workspace", section: true },
  { id: "machines", tile: "connected", card: null, section: true },
  { id: "vms", tile: "connected", card: null, section: true, in: "machines" },
  { id: "computer", tile: "safety", card: "permissions", toggle: "computer" },
  { id: "lock", tile: "safety", card: null, toggle: "lock" },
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
  // Core answers its update methods only to computers (P07): hidden on a phone, without the host-only note.
  { id: "updates", tile: "about", card: null, section: true, hiddenOn: ["phone"] },
  { id: "advanced", tile: "about", card: null, section: true },
  { id: "capacity", tile: "about", card: null, section: true, in: "advanced" },
  { id: "hooks", tile: "about", card: null, section: true, hiddenOn: REMOTE, in: "advanced" },
];

/** Why a row has no setup card, and who owns closing the gap: a PLAN unit, or "Core gap". */
export interface NoCard {
  why: string;
  owner: string;
}

/**
 * Rows Core has no setup card for (P01). Their chat counterpart is asking Cindro, which can explain
 * them; a Done card with Undo needs a card kind Core doesn't have yet (FEATURES "Core gaps").
 */
export const NO_CARD: Readonly<Record<string, NoCard>> = {
  look: { why: "Core has no look card kind, and Cindro has no tool to propose one.", owner: "Core gap" },
  quiet: { why: "Core has no modes card kind (quiet hours as a Done card with Undo).", owner: "Core gap" },
  notifications: { why: "Core has no notifications card kind; wake_notify is set here.", owner: "Core gap" },
  lock: {
    why: "auth_lock_enabled is a security key: turning it off may need a second OK, so its chat counterpart is the approval flow, never a card.",
    owner: "S06",
  },
  tools: { why: "Core has no tools card kind: adding a tool connection or an add-on is a host-security change made here (P03).", owner: "Core gap" },
  coding: { why: "Core has no coding agents card kind: installing and signing in are coding.install and coding.login, made here (P04).", owner: "Core gap" },
  machines: { why: "Core has no remote machines card kind: pairing one runs an install command on that machine, made here (P05).", owner: "Core gap" },
  safetyCheck: { why: "Core has no Safety check card kind: it reads security.overview and each fix opens its own section here (P06).", owner: "Core gap" },
  reviewer: { why: "Core has no Safety reviewer card kind: choosing its brain is a held security change made here (P06).", owner: "Core gap" },
  houseRules: { why: "House rules change through a held security change made here, or a bot's proposal you OK in chat as an S06 card (P06).", owner: "S06" },
  standingOks: { why: "Standing OKs come from choosing Always on an ask; here they are only listed and revoked (P06).", owner: "P06" },
  offSwitches: { why: "Off switches act at once (P06): a card would add a step to stopping something.", owner: "P06" },
  restorePoints: { why: "Core takes restore points itself before a write; putting one back is made here (P06).", owner: "P06" },
  record: { why: "The activity record is read-only (P06): checking and saving a copy need no card.", owner: "P06" },
  vault: { why: "Secrets never go through a chat card's words (P07): keys, passwords and the PIN are typed here, or in a vault card Core shows.", owner: "P07" },
  usage: { why: "Usage is read-only (P07): Core has no card for it.", owner: "P07" },
  capacity: { why: "Core has no capacity card kind: how much runs at once is a held change made here (P07).", owner: "Core gap" },
  updates: { why: "Updating is Core's own job (P07): checking and updating need no card.", owner: "P07" },
  hooks: { why: "Hooks run your own commands on Core's computer (P07): a held change made only here, never from a chat.", owner: "P07" },
  advanced: { why: "Advanced only holds How much at once and Hooks (P07): it changes nothing itself.", owner: "P07" },
  vms: { why: "Core has no virtual machines card kind: they live inside a remote machine that runs Proxmox, set here (P05).", owner: "Core gap" },
};

/** Card kinds about one item, which no Settings row stands for. */
export const ITEM_KINDS: ReadonlySet<string> = new Set(["memory_edit", "memory_remove", "bot_update", "objective", "progress"]);

/** Card kinds whose home is a bot's own page (S08's panel, Library › Memory; P08 the library). */
export const BOT_PAGE_KINDS: ReadonlySet<string> = new Set(["memory", "memory_review"]);

export const rowLabel = (r: SettingsRow): string => settings.rows[r.id].label;

/** Whether a row is hidden for this role (X8). */
export const hiddenHere = (r: Pick<SettingsRow, "hiddenOn">, role: LinkRole): boolean => r.hiddenOn?.includes(role) === true;

/** Hidden on every device but Core's own computer: what the host-only note speaks for. */
const hostOnly = (r: Pick<SettingsRow, "hiddenOn">): boolean => r.hiddenOn?.includes("client") === true;

/**
 * A tile's rows on this device, and how many host-only rows it hides here (the note says they're
 * on Core's own computer, so rows only a phone lacks, P07's Updates, don't count).
 */
export function visibleRows(tile: Sheet, role: LinkRole): { rows: SettingsRow[]; hidden: number } {
  const all = SETTINGS_ROWS.filter((r) => r.tile === tile);
  const rows = all.filter((r) => !hiddenHere(r, role));
  return { rows, hidden: all.filter((r) => hiddenHere(r, role) && hostOnly(r)).length };
}

export interface LabelPart {
  text: string;
  match: boolean;
}

export interface SearchHit {
  row: SettingsRow;
  /** The label split around the words the query starts, to highlight. */
  parts: LabelPart[];
  /** When the label holds none of the query: the row's word that matched, to show why. */
  matched?: string;
}

const terms = (q: string) => q.toLowerCase().split(/\s+/).filter(Boolean);
/** Whether `word` starts with `term`, compared on the word's own first characters (no index shift). */
const starts = (word: string, term: string) => word.slice(0, term.length).toLowerCase() === term;

/** The label cut into words and the gaps between them, each word split at a matching start. */
function split(label: string, qs: readonly string[]): LabelPart[] {
  const parts: LabelPart[] = [];
  for (const piece of label.split(/(\s+)/)) {
    if (!piece) continue;
    const term = qs.filter((t) => starts(piece, t)).sort((a, b) => b.length - a.length)[0];
    if (!term) {
      parts.push({ text: piece, match: false });
      continue;
    }
    parts.push({ text: piece.slice(0, term.length), match: true });
    if (piece.length > term.length) parts.push({ text: piece.slice(term.length), match: false });
  }
  // Neighbouring plain pieces read as one.
  return parts.reduce<LabelPart[]>((out, p) => {
    const last = out.at(-1);
    if (last && !last.match && !p.match) last.text += p.text;
    else out.push({ ...p });
    return out;
  }, []);
}

/**
 * Rows whose label words or search words start with every query term, on this device. A label
 * that starts with the first term comes first, then a label word, then the row's own words.
 */
export function searchRows(query: string, role: LinkRole): SearchHit[] {
  const qs = terms(query);
  if (qs.length === 0) return [];
  const hits: (SearchHit & { rank: number })[] = [];
  for (const row of SETTINGS_ROWS) {
    if (hiddenHere(row, role)) continue;
    const { label, words } = settings.rows[row.id];
    const labelWords = label.split(/\s+/);
    const extra = words.split(/\s+/);
    const all = [...labelWords, ...extra];
    if (!qs.every((t) => all.some((w) => starts(w, t)))) continue;
    const inLabel = qs.some((t) => labelWords.some((w) => starts(w, t)));
    const first = qs[0] ?? "";
    const rank = starts(label, first) ? 0 : inLabel ? 1 : 2;
    const hit: SearchHit & { rank: number } = { row, parts: split(label, qs), rank };
    if (!inLabel) {
      const word = extra.find((w) => qs.some((t) => starts(w, t)));
      if (word) hit.matched = word;
    }
    hits.push(hit);
  }
  return hits.sort((a, b) => a.rank - b.rank).map((h) => (h.matched ? { row: h.row, parts: h.parts, matched: h.matched } : { row: h.row, parts: h.parts }));
}
