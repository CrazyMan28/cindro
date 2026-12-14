/** One You section: a region named by its heading, reachable from search (`data-row`). */
import { useId, type ReactNode } from "react";
import * as s from "./you.css";

export function Section({
  row,
  title,
  children,
}: {
  row: string;
  title: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      className={s.section}
      aria-labelledby={id}
      data-row={row}
      tabIndex={-1}
    >
      <h4 id={id} className={s.heading}>
        {title}
      </h4>
      {children}
    </section>
  );
}
