/**
 * Markdown drawn as the app's own elements (P08: a skill's page). Every block is plain text in
 * React nodes: no HTML from the source ever reaches the page.
 */
import { useMemo } from "react";
import { parseMarkdown } from "../services/markdown";
import * as s from "./markdown.css";

/** `folded` shows only the top of a long page, fading out; the caller offers Show all. */
export function Markdown({ source, className, label, folded }: { source: string; className?: string; label: string; folded?: boolean | undefined }) {
  const blocks = useMemo(() => parseMarkdown(source), [source]);
  return (
    <article className={[s.doc, className].filter(Boolean).join(" ")} aria-label={label} data-folded={folded === undefined ? undefined : String(folded)}>
      {blocks.map((b, i) => {
        const key = `${String(i)}-${b.type}`;
        switch (b.type) {
          case "heading": {
            // A skill's own headings sit under the Library's: they start at level 4.
            const level = Math.min(6, b.level + 3);
            const Tag = `h${String(level)}` as "h4" | "h5" | "h6";
            return <Tag key={key}>{b.text}</Tag>;
          }
          case "list":
            return b.ordered
              ? <ol key={key}>{b.items.map((it, j) => <li key={`${String(j)}-${it}`}>{it}</li>)}</ol>
              : <ul key={key}>{b.items.map((it, j) => <li key={`${String(j)}-${it}`}>{it}</li>)}</ul>;
          case "code":
            return <pre key={key}><code>{b.text}</code></pre>;
          case "paragraph":
            return <p key={key}>{b.text}</p>;
          case "rule":
            return <hr key={key} />;
        }
      })}
    </article>
  );
}
