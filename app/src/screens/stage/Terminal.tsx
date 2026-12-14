/**
 * L02 the Code stage's terminal: xterm, read-only, drawing the lines the job's steps make (Core
 * sends no byte stream). Loaded lazily by CodeView only, so xterm stays out of the main bundle.
 * New lines are appended; anything else (another session, Detailed switched) redraws.
 */
import { FitAddon } from "@xterm/addon-fit";
import { Terminal as XTerm } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef } from "react";
import { tokens } from "../../design/tokens";
import * as s from "./stage.css";

/** The glass's colours and type, read from the box (so light and dark both come from the tokens). */
function themeOf(el: HTMLElement) {
  const cs = getComputedStyle(el);
  return {
    theme: { background: cs.backgroundColor, foreground: cs.color, cursor: cs.backgroundColor, selectionBackground: cs.outlineColor },
    fontFamily: cs.fontFamily,
  };
}

export default function Terminal({ lines }: { lines: readonly string[] }) {
  const box = useRef<HTMLDivElement>(null);
  const term = useRef<XTerm | null>(null);
  const drawn = useRef<readonly string[]>([]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const look = themeOf(el);
    const x = new XTerm({
      disableStdin: true,
      convertEol: true,
      cursorBlink: false,
      cursorInactiveStyle: "none",
      scrollback: 5000,
      fontSize: tokens.type.mono.size,
      lineHeight: tokens.type.mono.line,
      fontFamily: look.fontFamily,
      theme: look.theme,
      // A link a tool's output wrote (OSC 8) is never opened: the terminal only shows text.
      linkHandler: { activate: () => undefined, allowNonHttpProtocols: false },
    });
    const fit = new FitAddon();
    x.loadAddon(fit);
    x.open(el);
    term.current = x;
    drawn.current = [];
    const refit = () => {
      try {
        fit.fit();
      } catch {
        // Not laid out yet; the next resize fits it.
      }
    };
    refit();
    const ro = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(refit);
    ro?.observe(el);
    return () => {
      ro?.disconnect();
      x.dispose();
      term.current = null;
    };
  }, []);

  useEffect(() => {
    const x = term.current;
    if (!x) return;
    const old = drawn.current;
    const appends = old.length <= lines.length && old.every((l, i) => l === lines[i]);
    if (!appends) x.reset();
    for (const l of appends ? lines.slice(old.length) : lines) x.writeln(l);
    drawn.current = lines;
  }, [lines]);

  return <div ref={box} className={s.xterm} aria-hidden="true" />;
}
