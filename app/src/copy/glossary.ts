/**
 * The plain-words glossary (DESIGN.md §9): internal words never shown to the user, the word
 * shown instead, and the few fixed phrases that may keep an internal word. The table lives in
 * `glossary.json`, the one source read by this module and by the copy lint
 * (`tools/lint-rules/glossary-copy.js`), which bans these words in user-facing strings outside
 * Detailed-only places.
 */
import data from "./glossary.json";

export interface GlossaryRow {
  /** Internal words, singular. Matched as whole words, any case, plural too. */
  banned: readonly string[];
  /** What the user sees instead. */
  shown: string;
}

export interface AllowedPhrase {
  /** The phrase as DESIGN.md §9 lists it. */
  phrase: string;
  /** A regular expression (flags `iu`) for the phrase. */
  pattern: string;
  examples: readonly string[];
  why: string;
}

export const glossary: readonly GlossaryRow[] = data.rows;
export const allowed: readonly AllowedPhrase[] = data.allow;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The pattern for one banned word: words joined by spaces or hyphens, the last one plural too. */
function termPattern(term: string): string {
  const words = term.split(/[\s-]+/).map(escape);
  const last = words.pop() ?? "";
  const plural = /y$/.test(last) ? `${last.slice(0, -1)}(?:y|ies)` : /(s|x|ch|sh)$/.test(last) ? `${last}(?:es)?` : `${last}s?`;
  return [...words, plural].join("[\\s-]+");
}

const rows = glossary.map((g) => ({ shown: g.shown, re: new RegExp(`^(?:${g.banned.map(termPattern).join("|")})$`, "iu") }));

/** The word to show for an internal word (any case, plural too), or undefined when it is not in the glossary. */
export function plainWord(internal: string): string | undefined {
  const key = internal.trim();
  return rows.find((r) => r.re.test(key))?.shown;
}
