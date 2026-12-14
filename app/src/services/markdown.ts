/** P08: Markdown read as blocks the app renders itself; nothing is ever injected as HTML. */
export type Block =
  | { type: "heading"; level: number; text: string }
  | { type: "paragraph"; text: string }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "code"; text: string };

export function parseMarkdown(src: string): Block[] {
  throw new Error(`P08 red: not built (${String(src.length)})`);
}
