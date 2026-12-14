/** One part of the How it works tab (P02): a region named by its heading, its line, its editor. */
import { useId, type ReactNode } from "react";
import * as s from "./howitworks.css";

export function Part({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  const id = useId();
  return (
    <section className={s.part} aria-labelledby={id}>
      <div className={s.partHead}>
        <h3 id={id} className={s.partTitle}>
          {title}
        </h3>
        {action}
      </div>
      {children}
    </section>
  );
}
