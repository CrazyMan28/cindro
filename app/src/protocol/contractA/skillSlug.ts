/**
 * P08: where Core keeps a skill (SkillStore::slug over FrontmatterUtil's slugComponent), so the
 * app can tell when a save would overwrite another skill or make a copy, without keeping paths.
 */

/**
 * The folder name Core gives a skill: letters and digits lower-cased, `-` and `_` kept, spaces and
 * `/` as `-`, the rest dropped, runs of `-` collapsed; a name with nothing usable is "skill". Two
 * names with one slug are one skill to Core.
 */
export function skillSlug(name: string): string {
  let out = "";
  for (const ch of name) {
    if (/[\p{L}\p{N}]/u.test(ch)) out += ch.toLowerCase();
    else if (ch === "-" || ch === "_") out += ch;
    else if (/\s/u.test(ch) || ch === "/") out += "-";
  }
  out = out.replace(/-{2,}/g, "-");
  return out || "skill";
}

/** A skill kept with the Claude Code or Codex CLI's own skills: Core reads it, can't pin or edit it. */
export const isCliSkillPath = (path: string): boolean => /[\\/]\.(claude|codex)[\\/]skills[\\/]/.test(path);

/**
 * Whether `skills.create` (Core's only save) would write somewhere else than where the skill is:
 * a CLI skill, or one whose folders aren't `<slug(group)>/<slug(name)>`. Then a save makes a copy.
 */
export function saveMakesCopy(path: string, name: string, group: string): boolean {
  if (!path) return false;
  if (isCliSkillPath(path)) return true;
  const parts = path.split(/[\\/]/).filter(Boolean);
  const dir = parts.at(-1)?.toLowerCase().endsWith(".md") ? parts.slice(0, -1) : parts;
  return dir.at(-1) !== skillSlug(name) || dir.at(-2) !== skillSlug(group);
}
