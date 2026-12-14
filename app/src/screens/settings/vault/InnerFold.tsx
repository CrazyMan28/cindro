/**
 * A fold inside a section (P07: the Vault's five, About's Advanced two): the whole head is one
 * button with the title, its one line and a chevron; the body opens and closes in place. A read
 * that failed says so under the head with Try again, so it shows while the fold is closed.
 */
import { ChevronDown } from "lucide-react";
import { AnimatePresence, motion as m } from "motion/react";
import { type ReactNode, useId } from "react";
import { connected as common, vault as copy } from "../../../copy/strings";
import { motion } from "../../../design/motion";
import * as c from "../connected/connected.css";
import * as v from "./vault.css";

export function InnerFold({
  row,
  title,
  line,
  failed,
  onRetry,
  open,
  onToggle,
  children,
}: {
  row: string;
  title: string;
  /** Undefined while Core hasn't said. */
  line: string | undefined;
  /** The read failed: these words, with Try again. */
  failed?: string | undefined;
  onRetry?: () => void;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const id = useId();
  const body = `${id}-body`;
  const said = failed ?? line;
  return (
    <section className={v.fold} aria-labelledby={id} data-row={row} tabIndex={-1}>
      <h5 className={v.foldHead}>
        <button
          type="button"
          className={v.foldButton}
          aria-expanded={open}
          aria-controls={body}
          aria-label={open ? common.closeThing(title) : common.openThing(title)}
          onClick={onToggle}
        >
          <span id={id} className={v.foldTitle}>
            {title}
          </span>
          <span className={failed ? `${v.foldLine} ${c.error}` : v.foldLine}>{said ?? " "}</span>
          <ChevronDown className={v.chevron} aria-hidden="true" />
        </button>
      </h5>
      {failed && onRetry && (
        <div className={c.buttons}>
          <button type="button" className={c.small} onClick={onRetry}>
            {copy.tryAgain}
          </button>
        </div>
      )}
      <AnimatePresence initial={false}>
        {open && said !== undefined && (
          <m.div
            id={body}
            key="body"
            className={v.foldBody}
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={motion.card}
          >
            <div className={v.foldInner}>{children}</div>
          </m.div>
        )}
      </AnimatePresence>
    </section>
  );
}
