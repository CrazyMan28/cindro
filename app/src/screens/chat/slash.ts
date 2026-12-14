/** S05 `/` menu model. Built in the green step. */
export interface ManifestCommand { name: string; kind: string; description?: string; target?: string }
export interface Named { name: string; description?: string }
export interface SlashSources {
  manifest: readonly ManifestCommand[];
  commands: readonly Named[];
  skills: readonly Named[];
  agents: readonly Named[];
  bots: readonly { id: string; name: string; role?: string }[];
  brains: { brain: string; models: readonly string[] } | undefined;
}
export type SlashPick =
  | { kind: "insert"; text: string }
  | { kind: "navigate"; to: string }
  | { kind: "bot"; id: string }
  | { kind: "brain"; brain: string; model: string };
export interface SlashItem { key: string; label: string; about: string; pick: SlashPick }
export interface SlashGroup { name: string; items: SlashItem[] }
export type SlashAction =
  | { kind: "text" }
  | { kind: "stop" }
  | { kind: "goal"; args: string }
  | { kind: "command" | "skill" | "agent"; name: string; args: string };

export function slashGroups(src: SlashSources, filter: string): SlashGroup[] {
  void src;
  void filter;
  return [];
}

export function parseSlash(text: string, src: SlashSources): SlashAction {
  void text;
  void src;
  return { kind: "text" };
}
