/**
 * Route params and overlay search params (PLAN F09). Bad values fall back to a sane default or
 * are dropped; nothing here throws, so a stale or hand-typed URL always lands somewhere.
 */
export const SHEETS = ["you", "connected", "safety", "about"] as const;
export type Sheet = (typeof SHEETS)[number];
export const TASK_KINDS = ["computer", "app", "code", "browser", "canvas", "replay"] as const;
export type TaskKind = (typeof TASK_KINDS)[number];
export const INBOX_SEGMENTS = ["needs-you", "updates", "messages"] as const;
export type InboxSegment = (typeof INBOX_SEGMENTS)[number];
/** Why the pill opened Connect (S01): a changed identity, a device to pair again, a refused key. */
export const CONNECT_WHY = ["identity", "pair", "key"] as const;
export type ConnectWhy = (typeof CONNECT_WHY)[number];

/** The How it works parts a Settings row opens, focused (P02): `?row=setup:<part>` on Cindro's page. */
export const SETUP_PARTS = ["brain", "routines", "chief"] as const;
export type SetupPart = (typeof SETUP_PARTS)[number];
export const setupRow = (part: SetupPart): string => `setup:${part}`;

/** What a chat opens to do (S03 Hire a bot → S04 starts the `bots.propose` card). */
export const CHAT_INTENTS = ["hire"] as const;
export type ChatIntent = (typeof CHAT_INTENTS)[number];

export interface AppSearch {
  sheet?: Sheet;
  intent?: ChatIntent;
  ask?: string;
  panel?: string;
  card?: string;
  /** The approval sheet (S06): the approval it is for. */
  approval?: string;
  /** The Now sheet (S07): the side column's contents as a sheet on medium and compact. */
  now?: true;
  unlock?: string;
  voice?: true;
  preview?: string;
  /** A row to scroll to and pulse (#10, S09): `notify:<id>`, `item:<id>`, `thread:<id>`, … */
  row?: string;
  /**
   * Set by an Android deep link whose origin native could not prove (native/deepLinks.ts):
   * whoever acts on `unlock` or `voice` must ask for an in-app OK first.
   */
  confirm?: true;
  /** Connect only (S01): why it was opened. */
  why?: ConnectWhy;
}

const ASK_MAX = 500;
/** An id: starts with a letter or digit (so never `.`, `..` or a leading dash), at most 128. */
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const CHALLENGE = /^[A-Za-z0-9_-]{1,512}$/;

const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined =>
  typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : undefined;
const token = (v: unknown, re = TOKEN): string | undefined => (typeof v === "string" && re.test(v) ? v : undefined);

export function parseSearch(raw: Record<string, unknown>): AppSearch {
  const out: AppSearch = {};
  const sheet = oneOf(SHEETS, raw.sheet);
  if (sheet) out.sheet = sheet;
  // Present (even empty) means Ask is open; its text is the draft.
  if (typeof raw.ask === "string") out.ask = raw.ask.slice(0, ASK_MAX);
  const panel = token(raw.panel);
  if (panel) out.panel = panel;
  const card = token(raw.card);
  if (card) out.card = card;
  const approval = token(raw.approval);
  if (approval) out.approval = approval;
  const unlock = token(raw.unlock, CHALLENGE);
  if (unlock) out.unlock = unlock;
  if (raw.voice === "1" || raw.voice === 1 || raw.voice === true) out.voice = true;
  if (raw.now === "1" || raw.now === 1 || raw.now === true) out.now = true;
  const preview = token(raw.preview);
  if (preview) out.preview = preview;
  const row = token(raw.row);
  if (row) out.row = row;
  const intent = oneOf(CHAT_INTENTS, raw.intent);
  if (intent) out.intent = intent;
  if (raw.confirm === "1" || raw.confirm === 1 || raw.confirm === true) out.confirm = true;
  const why = oneOf(CONNECT_WHY, raw.why);
  if (why) out.why = why;
  return out;
}

export const taskKind = (v: string): TaskKind | undefined => oneOf(TASK_KINDS, v);
export const inboxSegment = (v: string): InboxSegment => oneOf(INBOX_SEGMENTS, v) ?? "needs-you";
export const isId = (v: string): boolean => TOKEN.test(v);
/** The part a `?row=` asks the bot panel to open on, if it names one. */
export const setupPartOf = (row: string | undefined): SetupPart | undefined => (row?.startsWith("setup:") ? oneOf(SETUP_PARTS, row.slice(6)) : undefined);
