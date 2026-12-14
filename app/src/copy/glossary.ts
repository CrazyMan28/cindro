/**
 * The plain-words glossary (DESIGN.md §9): internal words never shown to the user, and the
 * word shown instead. The copy lint (`cindro/glossary-copy`) bans exactly these words in
 * user-facing strings outside Detailed-only places; a test keeps the two lists equal.
 */
export interface GlossaryRow {
  /** Internal words, matched as whole words, any case. */
  banned: readonly string[];
  /** What the user sees instead. */
  shown: string;
}

export const glossary: readonly GlossaryRow[] = [
  { banned: ["session", "sessions"], shown: "chat" },
  { banned: ["job", "jobs", "worker", "workers"], shown: "task" },
  { banned: ["task queue"], shown: "Queue" },
  { banned: ["daemon", "jarvisd"], shown: "Cindro Core" },
  { banned: ["mcp server", "mcp"], shown: "Tool connection" },
  { banned: ["plugin", "plugins"], shown: "Add-on" },
  { banned: ["connector", "connectors"], shown: "Account" },
  { banned: ["approval", "approvals"], shown: "Needs your OK" },
  { banned: ["policy", "policies"], shown: "Permissions" },
  // "reviewer" stays allowed: the shown word is "Safety reviewer".
  { banned: ["judge"], shown: "Safety reviewer" },
  { banned: ["constitution"], shown: "House rules" },
  { banned: ["grant", "grants"], shown: "Standing OK" },
  { banned: ["kill switch"], shown: "Off switch" },
  { banned: ["snapshot", "snapshots"], shown: "Restore point" },
  { banned: ["audit log"], shown: "Activity record" },
  { banned: ["lend", "lending"], shown: "What bots may use here" },
  { banned: ["provider", "providers"], shown: "Sharing" },
  { banned: ["outpost", "outposts"], shown: "Remote machine" },
  { banned: ["widget", "widgets"], shown: "Live card" },
  { banned: ["emergency.stop", "emergency stop"], shown: "STOP" },
  { banned: ["profile"], shown: "Brain" },
  { banned: ["schedule", "schedules", "check-in", "check-ins"], shown: "Routine" },
];

/** The word to show for an internal word, or undefined when it is not in the glossary. */
export function plainWord(internal: string): string | undefined {
  const key = internal.toLowerCase();
  return glossary.find((g) => g.banned.includes(key))?.shown;
}
