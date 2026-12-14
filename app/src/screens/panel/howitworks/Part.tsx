/**
 * The How it works tab's shared pieces (P02): a part (a region named by its heading, its one
 * line, its opener and the editor that unfolds under it), the fold that keeps the focus, a row's
 * ⋯ menu, and the note for a change that waits for your OK.
 */
import { motion as m } from "motion/react";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { howItWorks as copy } from "../../../copy/strings";
import { growFrom, motion } from "../../../design/motion";
import { type SetupPart, setupRow } from "../../../routes/search";
import { type HeldAsk, useOpenNeedsYou } from "../../../services/howitworks";
import * as p from "../panel.css";
import * as s from "./howitworks.css";

/** `row`: a Settings row opens Cindro's page with this part focused (`?row=setup:<part>`). */
export function Part({ title, row, children }: { title: string; row?: SetupPart; children: ReactNode }) {
  const id = useId();
  return (
    <section className={s.part} aria-labelledby={id} {...(row ? { "data-row": setupRow(row), tabIndex: -1 } : {})}>
      <h3 id={id} className={s.partTitle}>
        {title}
      </h3>
      {children}
    </section>
  );
}

/** What unfolds under its opener, growing from its top edge (a fade under reduced motion). */
export function Unfold({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <m.div className={className ? `${s.unfold} ${className}` : s.unfold} initial={growFrom} animate={{ opacity: 1, scale: 1 }} transition={motion.card}>
      {children}
    </m.div>
  );
}

export interface MenuItem {
  label: string;
  run: () => void;
  danger?: boolean;
}

/** A row's ⋯: a real menu (arrows, Home, End, Esc gives the focus back), named by the row. */
export function RowMenu({ name, label, items, openerId }: { name: string; label: string; items: readonly MenuItem[]; openerId?: string }) {
  const [open, setOpen] = useState(false);
  const own = useId();
  // An editor opened from the menu gives the focus back to this button (its fold's opener id).
  const buttonId = openerId ?? own;
  const menu = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>("[role='menuitem']")?.focus();
    const away = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => { document.removeEventListener("pointerdown", away); };
  }, [open]);
  const close = () => {
    setOpen(false);
    document.getElementById(buttonId)?.focus();
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const all = [...(menu.current?.querySelectorAll<HTMLElement>("[role='menuitem']") ?? [])];
    const at = all.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => {
      e.preventDefault();
      all[(i + all.length) % all.length]?.focus();
    };
    if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(all.length - 1);
    else if (e.key === "Escape") {
      e.stopPropagation();
      close();
    } else if (e.key === "Tab") setOpen(false);
  };
  return (
    <div ref={wrap} className={s.menuWrap}>
      <button
        id={buttonId}
        type="button"
        className={s.dots}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => { setOpen((o) => !o); }}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="2" />
          <circle cx="12" cy="12" r="2" />
          <circle cx="19" cy="12" r="2" />
        </svg>
      </button>
      {open && (
        <div ref={menu} id={id} role="menu" aria-label={name} className={p.menu} onKeyDown={onKey}>
          {items.map((it) => (
            <button
              key={it.label}
              type="button"
              role="menuitem"
              tabIndex={-1}
              className={it.danger ? `${p.menuItem} ${s.menuLine} ${s.menuDanger}` : `${p.menuItem} ${s.menuLine}`}
              onClick={() => {
                close();
                it.run();
              }}
            >
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** "Waiting for your OK to …", with Open (Needs you) and Cancel the ask. Always mounted, so it is heard. */
export function HeldNote({ held, onCancel }: { held: HeldAsk | undefined; onCancel: () => void }) {
  const open = useOpenNeedsYou();
  return (
    <div aria-live="polite">
      {held && (
        <div className={s.held}>
          <div className={s.heldWords}>
            <span className={s.heldDot} aria-hidden="true" />
            <strong>{copy.held.waiting}</strong>
            {held.what && <span>{held.what}</span>}
          </div>
          <div className={s.buttons}>
            <button type="button" className={p.small} onClick={open}>
              {copy.held.open}
            </button>
            <button type="button" className={p.small} onClick={onCancel}>
              {copy.held.cancel}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Core's refusal, said where the change was made. */
export function Refusal({ error }: { error: string | undefined }) {
  return error ? (
    <p className={s.error} role="alert">
      {error}
    </p>
  ) : null;
}
