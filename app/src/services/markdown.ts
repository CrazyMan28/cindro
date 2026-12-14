/**
 * P08: Markdown read as blocks the app renders itself (a skill's page). Only headings,
 * paragraphs, lists and code blocks; HTML stays text, and nothing is ever injected as HTML.
 */
export type Block =
  | { type: "heading"; level: number; text: string }
  | { type: "paragraph"; text: string }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "code"; text: string };

const HEADING = /^(#{1,6})\s+(.*)$/;
const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;
const FENCE = /^\s*(```|~~~)/;

/** Drops a leading `---` frontmatter block: it is the skill's settings, not its page. */
function withoutFrontmatter(lines: string[]): string[] {
  if (lines[0]?.trim() !== "---") return lines;
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
  return end < 0 ? lines : lines.slice(end + 1);
}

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
    if (FENCE.test(line)) {
      flush();
      const code: string[] = [];
      for (i++; i < lines.length && !FENCE.test(lines[i] ?? ""); i++) code.push(lines[i] ?? "");
      out.push({ type: "code", text: code.join("\n") });
      continue;
    }
    if (!line.trim()) {
      flush();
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
