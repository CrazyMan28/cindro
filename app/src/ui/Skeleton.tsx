import { type ReactNode, useEffect, useRef, useState } from "react";
import { ui } from "../copy/strings";
import { ms } from "../design/motion";
import { Button } from "./Button";
import * as s from "./ui.css";

export interface SkeletonProps {
  loading: boolean;
  onRetry: () => void;
  /** Bars that copy the final shape. */
  lines?: number;
  children: ReactNode;
}

/**
 * Appears only after `skeletonDelay` (150 ms), stays at least `skeletonMin` (300 ms) once shown,
 * and after `skeletonSlow` (8 s) says Core is slow with Retry. Never shows sample data.
 */
export function Skeleton({ loading, onRetry, lines = 3, children }: SkeletonProps) {
  const [shown, setShown] = useState(false);
  const [held, setHeld] = useState(false);
  const [slow, setSlow] = useState(false);
  const shownAt = useRef(0);

  useEffect(() => {
    if (!loading) return;
    const show = setTimeout(() => {
      shownAt.current = Date.now();
      setShown(true);
      setHeld(true);
    }, ms("skeletonDelay"));
    const late = setTimeout(() => { setSlow(true); }, ms("skeletonSlow"));
    return () => {
      clearTimeout(show);
      clearTimeout(late);
    };
  }, [loading]);

  useEffect(() => {
    if (loading || !held) return;
    const left = Math.max(0, shownAt.current + ms("skeletonMin") - Date.now());
    const t = setTimeout(() => {
      setHeld(false);
      setShown(false);
      setSlow(false);
    }, left);
    return () => { clearTimeout(t); };
  }, [loading, held]);

  if (!loading && !held) return <>{children}</>;
  if (!shown) return null;
  return (
    <div className={s.skeleton} role="status" aria-label={ui.loading}>
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className={i === lines - 1 ? s.skeletonBarLast : s.skeletonBar} />
      ))}
      {slow && (
        <div className={s.note}>
          <span>{ui.stillLoading}</span>
          <Button onClick={onRetry}>{ui.retry}</Button>
        </div>
      )}
    </div>
  );
}
