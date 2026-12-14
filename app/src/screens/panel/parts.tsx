/**
 * The panel's shared pieces (S08): a titled group with its action in the title row, a list whose
 * rows arrive, leave and move with motion (DESIGN §7.3), an empty block that always has an action
 * (DESIGN rule 4), and a read that shows outlines while it comes and Try again if it fails.
 */
import { AnimatePresence, motion as m } from "motion/react";
import type { ReactNode } from "react";
import { panel as t } from "../../copy/strings";
import { motion, stagger } from "../../design/motion";
import { tokens } from "../../design/tokens";
import type { ReadState } from "../../services/panel";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { Skeleton } from "../../ui/Skeleton";
import * as s from "./panel.css";

/** A titled group; `action` sits at the right of the title row. */
export function Group({ id, title, action, children }: { id: string; title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className={s.group} aria-labelledby={id}>
      <div className={s.groupHead}>
        <h3 id={id} className={s.groupTitle}>{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

/** One paper card of rows (`cards`: each row its own card, for one-tap suggestions). */
export function PanelList({ label, cards = false, children }: { label: string; cards?: boolean; children: ReactNode }) {
  return (
    <ul className={cards ? s.cards : s.list} aria-label={label}>
      <AnimatePresence initial>{children}</AnimatePresence>
    </ul>
  );
}

/** A row that lands (staggered on first show), fades out, and lets the rows around it glide. */
export function PanelRow({ i, className = s.row, children }: { i: number; className?: string; children: ReactNode }) {
  const reduced = useReducedMotion();
  return (
    <m.li
      layout={reduced ? false : "position"}
      className={className}
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: tokens.space.s4, scale: tokens.motion.pressScale }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0 }}
      transition={reduced ? motion.fade : { ...motion.land, delay: stagger(i) }}
    >
      {children}
    </m.li>
  );
}

export interface BlockAction {
  label: string;
  onClick: () => void;
  disabled?: boolean;
}

/** Nothing here yet, with the one thing to do about it. */
export function PanelEmpty({ title, body, action }: { title: string; body?: string; action: BlockAction }) {
  return (
    <div className={s.empty}>
      <p className={s.emptyTitle}>{title}</p>
      {body && <p className={s.quiet}>{body}</p>}
      <button type="button" className={s.small} disabled={action.disabled === true} onClick={action.onClick}>{action.label}</button>
    </div>
  );
}

/** Outlines while a read comes (after 150 ms), Try again if it failed, else what it holds. */
export function Loadable({ read, what, lines = 2, children }: { read: ReadState; what: string; lines?: number; children: ReactNode }) {
  if (read.failed) {
    return (
      <div className={s.empty} role="alert">
        <p className={s.emptyTitle}>{t.loadFailed(what)}</p>
        <p className={s.quiet}>{t.loadFailedWhy}</p>
        <button type="button" className={s.small} onClick={read.retry}>{t.tryAgain}</button>
      </div>
    );
  }
  return <Skeleton loading={read.loading} onRetry={read.retry} lines={lines}>{children}</Skeleton>;
}

/** Nothing matches the Library search, with Clear. */
export function NoMatch({ query, onClear }: { query: string; onClear: () => void }) {
  return <PanelEmpty title={t.library.noMatch(query)} action={{ label: t.library.clear, onClick: onClear }} />;
}
