/**
 * P08: Markdown read as blocks the app renders itself (a skill's page). Only headings,
 * paragraphs, lists and code blocks; HTML stays text, and nothing is ever injected as HTML.
 */
export type Block =
  | { type: "heading"; level: number; text: string }
  | { type: "paragraph"; text: string }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "code"; text: string }
  | { type: "rule" };

const HEADING = /^(#{1,6})\s+(.*)$/;
const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;
const FENCE = /^\s*(`{3,}|~{3,})/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const FRONT_KEY = /^[\w-]+\s*:/;

/**
 * Drops a leading frontmatter block: `---`, then only `key: value` lines (and blanks), then `---`.
 * Anything else that opens with `---` is a rule on the page, and stays.
 */
function withoutFrontmatter(lines: string[]): string[] {
  if (lines[0]?.trim() !== "---") return lines;
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
  if (end < 0) return lines;
  const inside = lines.slice(1, end).filter((l) => l.trim());
  return inside.length > 0 && inside.every((l) => FRONT_KEY.test(l.trim()) || /^\s+/.test(l)) ? lines.slice(end + 1) : lines;
}

/** Whether `line` closes a code block opened with `open` (same character, at least as long). */
const closes = (line: string, open: string) => {
  const t = line.trim();
  return t.length >= open.length && t === (open[0] ?? "`").repeat(t.length);
};

export function parseMarkdown(src: string): Block[] {
  const lines = withoutFrontmatter(src.replace(/\r\n?/g, "\n").split("\n"));
  const out: Block[] = [];
  let para: string[] = [];
  let list: { ordered: boolean; items: string[] } | undefined;
  const flush = () => {
    if (para.length > 0) out.push({ type: "paragraph", text: para.join(" ") });
    para = [];
    if (list) out.push({ type: "list", ...list });
    list = undefined;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const open = fence[1] ?? "```";
      const code: string[] = [];
      for (i++; i < lines.length && !closes(lines[i] ?? "", open); i++) code.push(lines[i] ?? "");
      out.push({ type: "code", text: code.join("\n") });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    if (RULE.test(line)) {
      flush();
      out.push({ type: "rule" });
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      flush();
      out.push({ type: "heading", level: (h[1] ?? "#").length, text: (h[2] ?? "").trim() });
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    const item = bullet ?? numbered;
    if (item) {
      const ordered = !bullet;
      if (para.length > 0 || (list && list.ordered !== ordered)) flush();
      list ??= { ordered, items: [] };
      list.items.push((item[1] ?? "").trim());
      continue;
    }
    if (list) flush();
    para.push(line.trim());
  }
  flush();
  return out;
}
