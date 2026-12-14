/**
 * Pick a brain (S11, P.pick-brain-signin, BRIEF §6.5): big tiles, ready ones first, each with its
 * state in plain words. Every API brain folds into one "API key" tile (BRIEF rule 4: extras
 * hidden); picking it shows the vendors as chips. A brain that isn't ready can still be picked,
 * and the page then shows its one fix. Pure: props in, `onPick(providerId)` out.
 */
import { type KeyboardEvent, type Ref, useId, useRef } from "react";
import { setup } from "../copy/strings";
import type { Provider } from "../protocol/contractA/methods/onboarding";
import { brainName, brainStatus, vendorName } from "../services/onboarding";
import * as s from "./SetupCard/setup.css";

const API = "api";
const isApi = (id: string) => id.startsWith("api:");

interface Tile {
  id: string;
  name: string;
  status: string;
  ready: boolean;
}

function tilesOf(providers: readonly Provider[]): Tile[] {
  const apis = providers.filter((p) => isApi(p.id));
  const out: Tile[] = [];
  let apiAt = -1;
  for (const p of providers) {
    if (isApi(p.id)) {
      if (apiAt < 0) apiAt = out.length;
      continue;
    }
    out.push({ id: p.id, name: brainName(p), status: brainStatus(p).short, ready: p.available });
  }
  if (apis.length > 0) {
    const ready = apis.some((p) => p.available);
    const first = apis[0];
    const tile = { id: API, name: setup.apiTile, status: ready || !first ? setup.status.ready : brainStatus(first).short, ready };
    out.splice(apiAt, 0, tile);
  }
  // Ready ones first; otherwise Core's order.
  return [...out.filter((t) => t.ready), ...out.filter((t) => !t.ready)];
}

/** The API brain a tap on the API tile picks: the one picked, else a ready one, else the first. */
function apiDefault(providers: readonly Provider[], picked: string | undefined): string | undefined {
  if (picked && isApi(picked)) return picked;
  const apis = providers.filter((p) => isApi(p.id));
  return (apis.find((p) => p.available) ?? apis[0])?.id;
}

/** Arrow keys, Home and End move the choice and the focus together (a radio group). */
function radioKeys(e: KeyboardEvent, i: number, count: number, go: (to: number) => void) {
  const to = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: count - 1 }[e.key];
  if (to === undefined) return;
  e.preventDefault();
  go((to + count) % count);
}

export function BrainPickerCard({ providers, picked, onPick, onRecheck, groupRef }: {
  providers: readonly Provider[];
  picked: string | undefined;
  onPick: (id: string) => void;
  /** Asks Core for its list again (the empty state's way on). */
  onRecheck: () => void;
  /** The tiles' group, so "Pick another brain" can bring the focus back to it. */
  groupRef?: Ref<HTMLDivElement>;
}) {
  const tiles = useRef<(HTMLButtonElement | null)[]>([]);
  const chips = useRef<(HTMLButtonElement | null)[]>([]);
  const ids = useId();
  if (providers.length === 0) {
    return (
      <div className={s.empty}>
        <p className={s.why}>{setup.noBrains}</p>
        <button type="button" className={s.quiet} onClick={onRecheck}>{setup.checkAgain}</button>
      </div>
    );
  }
  const list = tilesOf(providers);
  const current = picked ? (isApi(picked) ? API : picked) : undefined;
  const at = Math.max(0, list.findIndex((t) => t.id === current));
  const choose = (t: Tile) => {
    const id = t.id === API ? apiDefault(providers, picked) : t.id;
    if (id) onPick(id);
  };
  const apis = providers.filter((p) => isApi(p.id));
  const vendorAt = Math.max(0, apis.findIndex((p) => p.id === picked));
  return (
    <div className={s.brainPick}>
      <div ref={groupRef} role="radiogroup" aria-label={setup.brain} className={s.brains}>
        {list.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => { tiles.current[i] = el; }}
            type="button"
            role="radio"
            aria-checked={t.id === current}
            aria-labelledby={`${ids}-n-${String(i)}`}
            aria-describedby={`${ids}-s-${String(i)}`}
            tabIndex={i === at ? 0 : -1}
            className={s.brainTile}
            data-ready={t.ready}
            onClick={() => { choose(t); }}
            onKeyDown={(e) => {
              radioKeys(e, i, list.length, (to) => {
                const next = list[to];
                if (next) choose(next);
                tiles.current[to]?.focus();
              });
            }}
          >
            <span id={`${ids}-n-${String(i)}`} className={s.brainName}>{t.name}</span>
            <span id={`${ids}-s-${String(i)}`} className={s.brainStatus}>{t.status}</span>
          </button>
        ))}
      </div>
      {current === API && apis.length > 0 && (
        <div role="radiogroup" aria-label={setup.apiWhich} className={s.vendors}>
          {apis.map((p, i) => (
            <button
              key={p.id}
              ref={(el) => { chips.current[i] = el; }}
              type="button"
              role="radio"
              aria-checked={p.id === picked}
              aria-labelledby={`${ids}-vn-${String(i)}`}
              aria-describedby={`${ids}-v-${String(i)}`}
              tabIndex={i === vendorAt ? 0 : -1}
              className={s.vendor}
              data-ready={p.available}
              onClick={() => { onPick(p.id); }}
              onKeyDown={(e) => {
                radioKeys(e, i, apis.length, (to) => {
                  const next = apis[to];
                  if (next) onPick(next.id);
                  chips.current[to]?.focus();
                });
              }}
            >
              <span id={`${ids}-vn-${String(i)}`}>{vendorName(p)}</span>
              <span id={`${ids}-v-${String(i)}`} className={s.srOnly}>{brainStatus(p).short}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
