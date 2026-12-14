/** The Library's one search: a row matches when any of its words contain what was typed. */
export function matches(q: string, ...words: string[]): boolean {
  return !q || words.some((w) => w.toLowerCase().includes(q));
}

/** The search as the lists use it: trimmed and lower-cased. */
export const searchWords = (query: string) => query.trim().toLowerCase();
