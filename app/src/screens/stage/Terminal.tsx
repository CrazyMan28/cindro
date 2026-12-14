/**
 * L02 the Code stage's terminal: xterm, read-only, drawing the rows the job's steps make (Core
 * sends no byte stream). Loaded lazily by CodeView only, so xterm stays out of the main bundle.
 * Rows are keyed by step, so a new step (or a sliding 200-step window) is appended; anything else
 * (another session, Detailed switched, a new width) redraws. Lines are word-wrapped to the width
 * and coloured by kind from the tokens; the box is `inert` (xterm's own textarea would trap Tab)
 * and the same rows sit in a hidden list for screen readers.
 */
import { FitAddon } from "@xterm/addon-fit";
import { Terminal as XTerm, type ITheme } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef } from "react";
import { vars } from "../../design/theme.css";
import { tokens } from "../../design/tokens";
import { wrapLine, type TermRow, type TermTone } from "../../services/code";
import * as s from "./stage.css";
import { TermList } from "./TermList";

/** A token's CSS custom property name, from `var(--name)`. */
const prop = (v: string) => /^var\((--[^,)]+)/.exec(v)?.[1] ?? "";

/** The glass's colours, read from the box (so light and dark both come from the tokens). */
function themeOf(el: HTMLElement): ITheme {
  const cs = getComputedStyle(el);
  const tok = (v: string) => cs.getPropertyValue(prop(v)).trim() || undefined;
  const pick = (name: keyof ITheme, v: string | undefined): ITheme => (v ? { [name]: v } : {});
  return {
    background: cs.backgroundColor,
    foreground: cs.color,
    cursor: cs.backgroundColor,
    selectionBackground: cs.outlineColor,
    ...pick("brightBlack", tok(vars.color.termDim)),
    ...pick("green", tok(vars.color.termOk)),
    ...pick("blue", tok(vars.color.termBlue)),
  };
}

/** Each kind of line's colour, as SGR (the text itself never carries an escape: it was cleaned). */
const SGR: Record<TermTone, string> = {
  say: "",
  tool: "\x1b[34m",
  input: "\x1b[90m",
  out: "\x1b[90m",
  you: "\x1b[32m",
  pending: "\x1b[2;3;32m",
};
const RESET = "\x1b[0m";

function write(x: XTerm, rows: readonly TermRow[]) {
  for (const r of rows) {
    for (const line of wrapLine(r.text, x.cols)) x.writeln(SGR[r.tone] ? `${SGR[r.tone]}${line}${RESET}` : line);
  }
}

/** The rows to append when the drawn ones (less those that slid off the front) start the new ones, else undefined (redraw). */
function appended(old: readonly TermRow[], rows: readonly TermRow[]): readonly TermRow[] | undefined {
  const keys = new Set(rows.map((r) => r.key));
  const start = old.findIndex((r) => keys.has(r.key));
  const kept = start === -1 ? [] : old.slice(start);
  if (old.length > 0 && kept.length === 0) return undefined;
  const same = kept.length <= rows.length && kept.every((r, i) => {
    const n = rows[i];
    return n?.key === r.key && n.text === r.text && n.tone === r.tone;
  });
  return same ? rows.slice(kept.length) : undefined;
}

export default function Terminal({ rows, label }: { rows: readonly TermRow[]; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const term = useRef<XTerm | null>(null);
  const drawn = useRef<{ rows: readonly TermRow[]; cols: number }>({ rows: [], cols: 0 });
  const latest = useRef(rows);

  useEffect(() => {
    latest.current = rows;
  });

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const x = new XTerm({
      disableStdin: true,
      convertEol: true,
      cursorBlink: false,
      cursorInactiveStyle: "none",
      scrollback: 5000,
      fontSize: tokens.type.term.size,
      lineHeight: tokens.type.term.line,
      fontFamily: getComputedStyle(el).fontFamily,
      theme: themeOf(el),
      // A link a tool's output wrote (OSC 8) is never opened: the terminal only shows text.
      linkHandler: { activate: () => undefined, allowNonHttpProtocols: false },
    });
    const fit = new FitAddon();
    x.loadAddon(fit);
    x.open(el);
    term.current = x;
    drawn.current = { rows: [], cols: x.cols };
    const refit = () => {
      try {
        fit.fit();
      } catch {
        // Not laid out yet; the next resize fits it.
      }
      if (x.cols !== drawn.current.cols) {
        x.reset();
        write(x, latest.current);
        drawn.current = { rows: latest.current, cols: x.cols };
      }
    };
    refit();
    const ro = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(refit);
    ro?.observe(el);
    // Light ↔ dark while it's open: read the glass's colours again.
    const retheme = () => { x.options.theme = themeOf(el); };
    const mo = typeof MutationObserver === "undefined" ? undefined : new MutationObserver(retheme);
    mo?.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class", "style"] });
    const mq = typeof matchMedia === "undefined" ? undefined : matchMedia("(prefers-color-scheme: dark)");
    mq?.addEventListener("change", retheme);
    return () => {
      ro?.disconnect();
      mo?.disconnect();
      mq?.removeEventListener("change", retheme);
      x.dispose();
      term.current = null;
    };
  }, []);

  useEffect(() => {
    const x = term.current;
    if (!x) return;
    const more = appended(drawn.current.rows, rows);
    if (more) write(x, more);
    else {
      x.reset();
      write(x, rows);
    }
    drawn.current = { rows, cols: x.cols };
  }, [rows]);

  return (
    <>
      <div ref={box} className={s.xterm} aria-hidden="true" inert />
      <TermList rows={rows} label={label} shown={false} />
    </>
  );
}
