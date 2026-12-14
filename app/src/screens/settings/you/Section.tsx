/**
 * One You section: a region named by its heading, reachable from search (`data-row`). An `inner`
 * section (P09: a fold inside another section) drops the card and uses a smaller heading, so it
 * never looks like its parent.
 */
import { type Ref, useId, type ReactNode } from "react";
import * as s from "./you.css";

export function Section({
  row,
  title,
  variant = "card",
  ref,
  children,
}: {
  row: string;
  title: string;
  variant?: "card" | "inner";
  ref?: Ref<HTMLElement>;
  children: ReactNode;
}) {
  const id = useId();
  const inner = variant === "inner";
  return (
    <section
      ref={ref}
      className={inner ? s.sectionInner : s.section}
      aria-labelledby={id}
      data-row={row}
      tabIndex={-1}
    >
      {inner ? (
        <h5 id={id} className={s.headingInner}>
          {title}
        </h5>
      ) : (
        <h4 id={id} className={s.heading}>
          {title}
        </h4>
      )}
      {children}
    </section>
  );
}
