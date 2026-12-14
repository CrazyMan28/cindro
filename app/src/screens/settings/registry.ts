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
  /** The setup card kind this row stands for. */
  card: string;
  /** Its method only works on Core's own computer (X8): hidden on a client or a phone. */
  hostOnly?: boolean;
  /** A switch in the row itself (X5) instead of asking Cindro. */
  toggle?: "computer";
}

export const SETTINGS_ROWS: readonly SettingsRow[] = [
  { id: "names", tile: "you", card: "identity" },
  { id: "brain", tile: "you", card: "model" },
  { id: "voice", tile: "you", card: "voice" },
  { id: "team", tile: "you", card: "bot" },
  { id: "remember", tile: "you", card: "memory" },
  { id: "memories", tile: "you", card: "memory_review" },
  { id: "briefing", tile: "you", card: "briefing" },
  { id: "routines", tile: "you", card: "automation" },
  { id: "accounts", tile: "connected", card: "connections" },
  { id: "pair", tile: "connected", card: "pair" },
  { id: "devices", tile: "connected", card: "device" },
  { id: "extension", tile: "connected", card: "device", hostOnly: true },
  { id: "calls", tile: "connected", card: "calls" },
  { id: "folders", tile: "connected", card: "workspace" },
  { id: "computer", tile: "safety", card: "permissions", toggle: "computer" },
  { id: "botPermissions", tile: "safety", card: "bot_permission" },
  { id: "accountAccess", tile: "safety", card: "connector_access" },
];

/** Card kinds about one item, which no Settings row stands for. */
export const ITEM_KINDS: ReadonlySet<string> = new Set(["memory_edit", "memory_remove", "bot_update", "objective", "progress"]);

export const rowLabel = (r: SettingsRow): string => settings.rows[r.id].label;

const isHost = (role: LinkRole) => role === "admin";

/** A tile's rows on this device, and how many host-only rows it hides here. */
export function visibleRows(tile: Sheet, role: LinkRole): { rows: SettingsRow[]; hidden: number } {
  const all = SETTINGS_ROWS.filter((r) => r.tile === tile);
  const rows = all.filter((r) => isHost(role) || !r.hostOnly);
  return { rows, hidden: all.length - rows.length };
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
