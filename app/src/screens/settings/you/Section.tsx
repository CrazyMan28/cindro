/**
 * One You section: a region named by its heading, reachable from search (`data-row`). Until its
 * own read has an answer it shows content-shaped outlines (after 150 ms, never empty controls);
 * with no Core to answer it says "Not connected" instead, never a skeleton promising it will (S12).
 */
import { useId, type ReactNode } from "react";
import { settings } from "../../../copy/strings";
import { useNoCore } from "../../../services/settings";
import { Skeleton } from "../../../ui/Skeleton";
import * as s from "./you.css";

export function Section({
  row,
  title,
  loading = false,
  onRetry,
  lines = 2,
  children,
}: {
  row: string;
  title: string;
  loading?: boolean;
  /** Reads the section's data again after its read failed. */
  onRetry: () => void;
  lines?: number;
  children: ReactNode;
}) {
  const id = useId();
  const noCore = useNoCore();
  return (
    <section className={s.section} aria-labelledby={id} data-row={row} tabIndex={-1}>
      <h4 id={id} className={s.heading}>
        {title}
      </h4>
      {loading && noCore ? (
        <p className={s.note}>{settings.notConnected}</p>
      ) : (
        <Skeleton loading={loading} lines={lines} onRetry={onRetry}>
          {children}
        </Skeleton>
      )}
    </section>
  );
}
