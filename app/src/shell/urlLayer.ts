/**
 * Overlays that live in the URL (ARCHITECTURE 5.3): `?sheet=` (the Cindro sheet), `?ask=` and
 * `?approval=` (S06), `?now=` (S07, the Now sheet; any value opens it), `?panel=` (S08: a bot's
 * panel as a sheet).
 * Opening one pushes a history entry marked as that layer's, so closing it goes back and Back
 * afterwards never reopens it. Changing what an open layer shows (a sheet tile) replaces the
 * entry. A layer that arrived with the URL (a link, a reload) has no entry of its own and closes
 * in place.
 */
import { useNavigate, useRouter, useRouterState, useSearch } from "@tanstack/react-router";
import { useCallback, useEffect, useRef } from "react";
import type { AppSearch } from "../routes/search";

declare module "@tanstack/history" {
  interface HistoryState {
    /** The URL layer this entry was pushed for. */
    layer?: string | undefined;
    /** A Settings row to focus when the Cindro sheet opens on this entry (Ask's pick, S12). */
    row?: string | undefined;
  }
}

type LayerKey = "sheet" | "ask" | "approval" | "now" | "panel";

export interface UrlLayer<K extends LayerKey> {
  value: AppSearch[K];
  /** Open (push an entry), or show something else while open (replace it). */
  open: (next: NonNullable<AppSearch[K]>) => void;
  /** Change the open layer's value in place. */
  replace: (next: NonNullable<AppSearch[K]>) => void;
  /** Stable across renders, and once per open: a second call before the URL changes does nothing. */
  close: () => void;
}

export function useUrlLayer<K extends LayerKey>(key: K): UrlLayer<K> {
  const search: AppSearch = useSearch({ strict: false });
  const value = search[key];
  const ownEntry = useRouterState({ select: (st) => st.location.state.layer === key });
  const navigate = useNavigate();
  const router = useRouter();

  const go = (next: AppSearch[K] | undefined, push: boolean) => {
    void navigate({
      to: ".",
      replace: !push,
      search: (prev) => {
        const rest = Object.fromEntries(Object.entries(prev).filter(([k]) => k !== key));
        return next === undefined ? rest : { ...rest, [key]: next };
      },
      // A row to focus belongs to the pick that set it; this layer's own moves drop it.
      state: (prev) => (push ? { ...prev, layer: key, row: undefined } : next === undefined ? { ...prev, layer: undefined, row: undefined } : prev),
    });
  };

  // `close` reads these when it runs, so it can stay one function for the layer's whole life.
  const latest = useRef({ value, ownEntry, go });
  const closing = useRef(false);
  useEffect(() => {
    latest.current = { value, ownEntry, go };
  });
  useEffect(() => {
    closing.current = false;
  }, [value]);
  const close = useCallback(() => {
    const { value: open, ownEntry: own, go: move } = latest.current;
    if (open === undefined || closing.current) return;
    closing.current = true;
    if (own) router.history.back();
    else move(undefined, false);
  }, [router]);

  return {
    value,
    open: (next) => { go(next, value === undefined); },
    replace: (next) => { go(next, false); },
    close,
  };
}
