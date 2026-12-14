/**
 * The `/` menu (S05, M.slash-palette-quick-switcher): its groups from Core's sources, and what
 * a sent `/word …` does. Pure, so the menu and the send path agree.
 */
import { pages } from "../copy/strings";

export interface ManifestCommand { name: string; kind: string; description?: string | undefined; target?: string | undefined; alias_of?: string | undefined }
export interface Named { name: string; description?: string | undefined }
export interface SlashSources {
  manifest: readonly ManifestCommand[];
  commands: readonly Named[];
  skills: readonly Named[];
  agents: readonly Named[];
  bots: readonly { id: string; name: string; role?: string | undefined }[];
  brains: { brain: string; models: readonly string[] } | undefined;
}
export type SlashPick =
  | { kind: "insert"; text: string }
  | { kind: "navigate"; to: string }
  | { kind: "bot"; id: string }
  | { kind: "brain"; brain: string; model: string };
/** Which source a picked `/name` runs from (a skill and a command may share a name). */
export interface SlashSource { kind: "command" | "skill" | "agent"; name: string }
export interface SlashItem {
  key: string;
  label: string;
  about: string;
  pick: SlashPick;
  /** Where the inserted `/name` runs from when sent. */
  from?: SlashSource;
  /** Typed in full, Enter runs it at once (it needs no words after it). */
  runsAlone?: boolean;
}
export interface SlashGroup { name: string; items: SlashItem[] }
export type SlashAction =
  | { kind: "text" }
  | { kind: "stop" }
  | { kind: "goal"; args: string }
  | { kind: "command" | "skill" | "agent"; name: string; args: string };

/** Session commands this app runs: one chat per bot (no new/clear), `/y` and `/n` come from the chat, not the manifest (S06). */
const SESSION_COMMANDS: ReadonlySet<string> = new Set(["stop", "goal"]);
/** Manifest navigate targets that are pages in this app. */
const PLACES: Readonly<Record<string, string>> = { home: "/home", chat: "/team/exec", team: "/team", bots: "/team", inbox: "/inbox" };

/**
 * An Enter that belongs to an IME (it picks a candidate, it doesn't send): composing now, or the
 * key event WebKit and Android keyboards send as code 229 right after composition ends. keyCode is
 * deprecated but it is the only signal for that last case, so it is read by name.
 */
export const isImeEnter = (e: KeyboardEvent): boolean => e.isComposing || e.key === "Process" || Reflect.get(e, "keyCode") === 229;

/** A `/word` alone in the field (what opens the menu by typing). */
export const SLASH_WORD = /^\/(\S*)$/;

/** Puts a picked `/name ` in front of the draft, in place of a `/word` it starts with. */
export const withPick = (draft: string, insert: string): string => (draft.startsWith("/") ? draft.replace(/^\/\S*\s*/, insert) : insert + draft);

/** The DOM id of a menu option, for the field's aria-activedescendant. */
export const slashOptionId = (menuId: string, key: string) => `${menuId}-${key.replace(/[^A-Za-z0-9_-]/g, "_")}`;

const has = (s: string, f: string) => s.toLowerCase().includes(f);
const insert = (name: string): SlashPick => ({ kind: "insert", text: `/${name} ` });

/** `/y` and `/n` (S06): approve or deny the chat's newest live approval. Only when it has one. */
export function yesNoWord(text: string): "yes" | "no" | undefined {
  if (text === "/y") return "yes";
  if (text === "/n") return "no";
  return undefined;
}

/** What the Brains group says of each model: the one running now, and whether it sees images. */
export interface BrainInfo {
  now?: string | undefined;
  sees?: (model: string) => boolean | undefined;
  /** Opened from "can't see images": the models that see images come first. */
  visionFirst?: boolean;
}

/** What the menu lists besides Core's: the Brains group's notes, and `/y` `/n` while an approval waits (S06). */
export interface SlashOpts extends BrainInfo {
  approving?: boolean;
}

function brainAbout(model: string, info: BrainInfo): string {
  const words = pages.chat.slash;
  const sees = info.sees?.(model);
  const parts = [model === info.now ? words.now : "", sees === true ? words.seesImages : sees === false ? words.noImages : ""].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : words.useBrain;
}

export function slashGroups(src: SlashSources, filter: string, info: SlashOpts = {}): SlashGroup[] {
  const f = filter.trim().toLowerCase();
  const ok = (name: string) => !f || has(name, f);
  const words = pages.chat.slash;
  const commands: SlashItem[] = [];
  if (info.approving === true) {
    if (ok("y")) commands.push({ key: "y", label: "/y", about: words.yes, pick: insert("y") });
    if (ok("n")) commands.push({ key: "n", label: "/n", about: words.no, pick: insert("n") });
  }
  for (const c of src.manifest) {
    if (c.alias_of || !ok(c.name)) continue;
    if (c.kind === "session" && SESSION_COMMANDS.has(c.name)) {
      commands.push({ key: `m:${c.name}`, label: `/${c.name}`, about: c.description ?? "", pick: insert(c.name), ...(c.name === "stop" ? { runsAlone: true } : {}) });
    } else if (c.kind === "navigate") {
      const to = PLACES[c.target ?? c.name];
      if (to) commands.push({ key: `m:${c.name}`, label: `/${c.name}`, about: c.description ?? "", pick: { kind: "navigate", to } });
    }
  }
  for (const c of src.commands) {
    if (ok(c.name)) commands.push({ key: `c:${c.name}`, label: `/${c.name}`, about: c.description ?? "", pick: insert(c.name), from: { kind: "command", name: c.name }, runsAlone: true });
  }
  const groups: SlashGroup[] = [
    { name: words.commands, items: commands },
    { name: words.skills, items: src.skills.filter((s) => ok(s.name)).map((s) => ({ key: `s:${s.name}`, label: `/${s.name}`, about: s.description ?? "", pick: insert(s.name), from: { kind: "skill" as const, name: s.name } })) },
    { name: words.agents, items: src.agents.filter((a) => ok(a.name)).map((a) => ({ key: `a:${a.name}`, label: `/${a.name}`, about: a.description ?? "", pick: insert(a.name), from: { kind: "agent" as const, name: a.name } })) },
    { name: words.bots, items: src.bots.filter((b) => ok(b.name)).map((b) => ({ key: `b:${b.id}`, label: `@${b.name}`, about: b.role ?? "", pick: { kind: "bot" as const, id: b.id } })) },
    {
      name: words.brains,
      items: src.brains
        ? brainOrder(src.brains.models.filter(ok), info).map((m) => ({ key: `r:${m}`, label: m, about: brainAbout(m, info), pick: { kind: "brain" as const, brain: src.brains?.brain ?? "", model: m } }))
        : [],
    },
  ];
  return groups.filter((g) => g.items.length > 0);
}

/** Models in Core's order; from the hint, those that see images first (stable otherwise). */
function brainOrder(models: readonly string[], info: BrainInfo): string[] {
  if (!info.visionFirst) return [...models];
  const rank = (m: string) => (info.sees?.(m) === true ? 0 : 1);
  return [...models].sort((a, b) => rank(a) - rank(b));
}

/** What sending `text` does: a known `/word` runs, anything else is a message. `from` is the menu pick, which wins. */
export function parseSlash(text: string, src: SlashSources, from?: SlashSource): SlashAction {
  const m = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!m) return { kind: "text" };
  const name = m[1] ?? "";
  const args = (m[2] ?? "").trim();
  const manifest = (n: string) => src.manifest.some((c) => c.kind === "session" && c.name === n);
  if (name === "stop" && manifest("stop")) return { kind: "stop" };
  if (name === "goal" && manifest("goal")) return { kind: "goal", args };
  if (from?.name === name) return { kind: from.kind, name, args };
  if (src.commands.some((c) => c.name === name)) return { kind: "command", name, args };
  if (src.skills.some((s) => s.name === name)) return { kind: "skill", name, args };
  if (src.agents.some((a) => a.name === name)) return { kind: "agent", name, args };
  return { kind: "text" };
}
